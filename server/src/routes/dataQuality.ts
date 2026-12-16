/**
 * Bericht „Datenqualität“ (GET /api/reports/data-quality): Prüfungen aus src/lib/dataQuality.ts auf denselben
 * Zeilen wie die Übersichten, nur für Bereiche mit Leserecht. Kundennamen werden nur mit Leserecht Kunden geprüft.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS } from "@/lib/areas";
import { ACK_NOTE_MAX, ACK_PROBLEM_MAX, QUALITY_CHECKS, dataQualityFindings, todayIso, withAcks, type DataQualityResponse, type QualityAck } from "@/lib/dataQuality";
import { can } from "@/lib/permissions";
import { permissionsFor } from "../admin";
import { DbError, deleteQualityAck, listQualityAcks, saveQualityAck } from "../db";
import { ENV } from "../env";
import { log } from "../log";
import { cachedCustomers, clearReadCache, inAreaOrder, readAreas } from "../readCache";
import { sessionFromRequest } from "../session";
import { allowed } from "./auth";
import { fail, json, readJson } from "./http";
import { testQualityAcks } from "./testState";

/** Alle Vermerke „geprüft“; nicht lesbar (z. B. vor der Migration): keine, mit Eintrag im Protokoll */
export async function loadAcks(): Promise<QualityAck[]> {
  if (ENV.testMode) return [...testQualityAcks.values()];
  try {
    return await listQualityAcks();
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Datenqualität: Vermerke nicht lesbar (${e.message})`);
    return [];
  }
}

/**
 * POST /api/reports/data-quality/ack {area, id, check, problem, note}: Befund als geprüft markieren.
 * DELETE (gleiche Adresse) {area, id, check}: Vermerk entfernen. Recht: Bearbeiten des Bereichs.
 */
async function changeAck(req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
  const body = await readJson(req);
  const area = typeof body.area === "string" && Object.hasOwn(AREAS, body.area) ? body.area : null;
  const id = Number(body.id);
  const check = QUALITY_CHECKS.find((c) => c.id === body.check)?.id;
  if (!area || !Number.isInteger(id) || !check) return fail(res, 400, "Ungültige Anfrage.");
  const user = await allowed(req, res, area, "edit");
  if (!user) return;
  const key = `${area}:${id}:${check}`;
  try {
    if (method === "DELETE") {
      if (ENV.testMode) testQualityAcks.delete(key);
      else await deleteQualityAck(area, id, check);
      log(`Datenqualität: Vermerk entfernt (${key}) von ${user.username}`);
      return json(res, 200, { ok: true });
    }
    const problem = typeof body.problem === "string" ? body.problem : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (!problem || problem.length > ACK_PROBLEM_MAX) return fail(res, 400, "Ungültige Anfrage.");
    if (note.length > ACK_NOTE_MAX) return fail(res, 400, `Bemerkung: höchstens ${ACK_NOTE_MAX} Zeichen.`);
    const ack = { area, id, check, problem, note, by: user.username };
    if (ENV.testMode) testQualityAcks.set(key, { ...ack, at: new Date().toISOString() });
    else await saveQualityAck(ack);
    log(`Datenqualität: als geprüft markiert (${key}) von ${user.username}`);
    json(res, 200, { ok: true });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function dataQualityRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/reports/data-quality/ack" && (method === "POST" || method === "DELETE")) {
    await changeAck(req, res, method);
    return true;
  }
  if (path !== "/api/reports/data-quality" || method !== "GET") return false;
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return true;
  }
  const permissions = await permissionsFor(user);
  // ?area=<id>&id=<nr>: nur die Befunde eines Eintrags (Hinweis in der Detailansicht)
  const params = new URL(req.url ?? "/", "http://localhost").searchParams;
  const only = params.get("area");
  const onlyId = params.has("id") ? Number(params.get("id")) : null;
  if (only !== null && !Object.hasOwn(AREAS, only)) {
    fail(res, 400, "Unbekannter Bereich.");
    return true;
  }
  if (onlyId !== null && !Number.isInteger(onlyId)) {
    fail(res, 400, "Ungültige ID.");
    return true;
  }
  if (only !== null && !can(permissions, only, "read")) {
    fail(res, 403, "Keine Berechtigung für diesen Bereich.");
    return true;
  }
  const areas = (only !== null ? [AREAS[only]] : Object.values(AREAS)).filter((a) => can(permissions, a.id, "read"));
  if (!areas.length) {
    fail(res, 403, "Keine Berechtigung (kein Bereich mit Leserecht).");
    return true;
  }

  // „Jetzt prüfen“ (?fresh=1): ohne Zwischenspeicher
  if (params.get("fresh") === "1") clearReadCache();
  const { rows, errors } = await readAreas(areas);
  let customers: string[] | null = null;
  if (can(permissions, "kunden", "read")) {
    try {
      customers = (await cachedCustomers()).map((c) => c.name);
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors.kunden = e.message;
    }
  }
  const input = inAreaOrder(rows);

  const today = todayIso();
  json(res, 200, {
    source: ENV.testMode ? "test" : "db",
    today,
    findings: withAcks(dataQualityFindings(input, customers, today), await loadAcks()).filter((f) => onlyId === null || f.id === onlyId),
    areas: input.map((i) => i.area.id),
    customersChecked: customers !== null,
    errors,
  } satisfies DataQualityResponse);
  return true;
}
