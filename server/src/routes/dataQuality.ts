/**
 * Bericht „Datenqualität“ (GET /api/reports/data-quality): Prüfungen aus src/lib/dataQuality.ts auf denselben
 * Zeilen wie die Übersichten, nur für Bereiche mit Leserecht. Kundennamen werden nur mit Leserecht Kunden geprüft.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS } from "@/lib/areas";
import { dataQualityFindings, todayIso, type DataQualityResponse } from "@/lib/dataQuality";
import { can } from "@/lib/permissions";
import { permissionsFor } from "../admin";
import { DbError } from "../db";
import { ENV } from "../env";
import { cachedCustomers, clearReadCache, inAreaOrder, readAreas } from "../readCache";
import { sessionFromRequest } from "../session";
import { fail, json } from "./http";

/** true, wenn die Anfrage hier beantwortet wurde */
export async function dataQualityRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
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
    findings: dataQualityFindings(input, customers, today).filter((f) => onlyId === null || f.id === onlyId),
    areas: input.map((i) => i.area.id),
    customersChecked: customers !== null,
    errors,
  } satisfies DataQualityResponse);
  return true;
}
