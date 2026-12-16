/** Bereiche (Systemarten): Liste, Einzelansicht, Formular, Anlegen, Bearbeiten, Status, Löschen, Passwort abrufen */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, SYSTEM_STATUS, editableFields, firstFreeId, type Area, type AreaCreateResponse, type AreaFormResponse, type AreaListResponse, type AreaRow } from "@/lib/areas";
import type { SessionUser } from "@/lib/types";
import { TEST_OPTIONS } from "@/lib/testData";
import { PMS_AREA, pmsBlocksDelete } from "@/lib/pms";
import { permissionsFor } from "../admin";
import { can } from "@/lib/permissions";
import { listOfOption } from "@/lib/stammdaten";
import { DbError, areaForm, createAreaRow, updateAreaRow, deleteAreaRow, getAreaRow, getAreaSecret, listArea, type PendingChange } from "../db";
import { ENV } from "../env";
import { LoginError } from "../ldap";
import { log } from "../log";
import { sessionFromRequest } from "../session";
import { allowed } from "./auth";
import { diff, recordTest, snapshot } from "./history";
import { fail, json, readDb, readJson } from "./http";
import { decorate } from "./masterData";
import { areaRows, testCreated, testDeleted, testEdits, testLookups, testPmsState, testSecrets, testState } from "./testState";

/** Testmodus: Formulardaten aus den erfundenen Daten */
function testForm(area: Area): AreaFormResponse {
  const options: Record<string, string[]> = {};
  for (const f of area.fields) {
    if (!f.options || !area.createFields?.includes(f.key)) continue;
    // Listen aus den Stammdaten (im Testmodus gepflegt im Speicher), sonst die festen Testwerte
    const list = listOfOption(f.options);
    options[f.key] = f.options === "customers" ? testState.customers.map((c) => c.name) : list ? [...(testLookups.get(list.id) ?? [])] : (TEST_OPTIONS[f.key] ?? []);
  }
  return { nextId: firstFreeId(area, areaRows(area).map((r) => r.id)), options };
}

/**
 * Eingaben prüfen: nur Felder des Formulars, Pflichtfelder gefüllt, Text bis 255 Zeichen, Datum als JJJJ-MM-TT,
 * Auswahlfelder nur mit Werten aus der Liste (wie in GAPTEQ)
 */
function validValues(area: Area, raw: unknown, form: AreaFormResponse, original?: Record<string, string>, only?: string[]): Record<string, string> {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage.", 400);
  const values: Record<string, string> = {};
  for (const f of area.fields) {
    if (!area.createFields?.includes(f.key) || area.createFixed?.[f.key] !== undefined) continue;
    // Beim Bearbeiten nur die Felder, die die Person ändern darf (Feldgruppen); andere bleiben, wie sie sind
    if (only && !only.includes(f.key)) continue;
    const v = (raw as Record<string, unknown>)[f.key] ?? "";
    if (typeof v !== "string") throw new LoginError(`${f.label}: ungültiger Wert.`, 400);
    const value = v.trim();
    if (f.required && !value) throw new LoginError(`${f.label} ist ein Pflichtfeld.`, 400);
    if (value.length > 255) throw new LoginError(`${f.label}: höchstens 255 Zeichen.`, 400);
    if (f.date && value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))) throw new LoginError(`${f.label}: ungültiges Datum.`, 400);
    const allowed = form.options[f.key];
    // Beim Bearbeiten darf ein alter Wert, der nicht mehr in der Liste steht, unverändert bleiben
    if (value && allowed?.length && !allowed.includes(value) && value !== (original?.[f.key] ?? "")) throw new LoginError(`${f.label}: „${value}“ steht nicht in der Auswahlliste.`, 400);
    values[f.key] = value;
  }
  return values;
}

/**
 * Neues Passwort aus dem Formular; leer = nicht übergeben (beim Bearbeiten: unverändert). Mit clear (nur beim
 * Bearbeiten, Knopf „Entfernen“) wird es gelöscht: Rückgabe "" für die Spalte.
 */
function secretValue(area: Area, raw: unknown, clear = false): Record<string, string> {
  if (!area.secret) return {};
  if (clear) return { [area.secret.key]: "" };
  if (!raw || typeof raw !== "object") return {};
  const v = (raw as Record<string, unknown>)[area.secret.key];
  if (v === undefined || v === "") return {};
  if (typeof v !== "string") throw new LoginError(`${area.secret.label}: ungültiger Wert.`, 400);
  if (v.length > 255) throw new LoginError(`${area.secret.label}: höchstens 255 Zeichen.`, 400);
  return { [area.secret.key]: v };
}

/** Passwort eines Eintrags einzeln abrufen (Anzeigen/Kopieren); protokolliert wird nur, wer es abgerufen hat */
async function sendSecret(res: ServerResponse, area: Area, id: number, user: SessionUser): Promise<void> {
  try {
    let value: string | null;
    if (ENV.testMode) value = areaRows(area).some((r) => r.id === id) ? (testSecrets.get(`${area.id}:${id}`) ?? `Test-${id}-Kennwort`) : null;
    else value = await getAreaSecret(area, id);
    if (value === null) return fail(res, 404, `Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`);
    log(`${area.secret?.label} abgerufen: ${area.singular} ${id} von ${user.username}`);
    json(res, 200, { value });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** Eintrag löschen (Recht Löschen); body.original: Werte beim Öffnen, wie beim Bearbeiten */
async function deleteInArea(req: IncomingMessage, res: ServerResponse, area: Area, user: SessionUser, id: number): Promise<void> {
  const body = await readJson(req);
  try {
    const original = originalValues(body.original);
    const change: PendingChange = { username: user.username, area: area.id, action: "gelöscht", changes: snapshot(area, original, "old") };
    if (ENV.testMode) {
      const row = areaRows(area).find((r) => r.id === id);
      if (!row) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
      const meanwhile = area.fields.filter((f) => f.key in original && String(row[f.key] ?? "") !== original[f.key]);
      if (meanwhile.length) throw new DbError(`Der Eintrag wurde inzwischen geändert (${meanwhile.map((f) => f.label).join(", ")}). Bitte neu laden.`, 409);
      const modules = area.id === PMS_AREA ? testPmsState().filter((m) => m.contractId === id).length : 0;
      if (modules) throw new DbError(pmsBlocksDelete(id, modules), 409);
      testDeleted.add(`${area.id}:${id}`);
      testEdits.delete(`${area.id}:${id}`);
      testSecrets.delete(`${area.id}:${id}`);
      await recordTest(change, id);
    } else await deleteAreaRow(area, id, original, change);
    log(`Gelöscht: ${area.singular} ${id} von ${user.username}`);
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Löschen nicht möglich (${area.singular} ${id}, ${user.username}): ${e.message}`);
    fail(res, e.status, e.message);
  }
}

async function createInArea(req: IncomingMessage, res: ServerResponse, area: Area, user: SessionUser): Promise<void> {
  const body = await readJson(req);
  try {
    // Feste Werte (z. B. EOL „Nein“) setzt der Dienst selbst, nicht der Browser
    const values = { ...validValues(area, body.values, ENV.testMode ? testForm(area) : await areaForm(area)), ...secretValue(area, body.values), ...(area.createFixed ?? {}) };
    const change: PendingChange = { username: user.username, area: area.id, action: "angelegt", changes: snapshot(area, values, "new") };
    if (ENV.testMode) {
      const row: AreaRow = { id: testForm(area).nextId ?? area.testIdBase };
      for (const f of area.fields) row[f.key] = f.key === "type" ? area.typeValue : (values[f.key] ?? "");
      if (area.secret) testSecrets.set(`${area.id}:${row.id}`, values[area.secret.key] ?? "");
      // Wieder vergebene Nummer (nach Löschen): alter Stand dieser Nummer gilt nicht mehr
      const key = `${area.id}:${row.id}`;
      testDeleted.delete(key);
      testEdits.delete(key);
      testCreated.set(area.id, [...(testCreated.get(area.id) ?? []).filter((r) => r.id !== row.id), row]);
      log(`Angelegt (Testmodus): ${area.singular} ${row.id} von ${user.username}`);
      await recordTest(change, row.id);
      return json(res, 201, { id: row.id } satisfies AreaCreateResponse);
    }
    const id = await createAreaRow(area, values, change);
    log(`Angelegt: ${area.singular} ${id} von ${user.username}`);
    json(res, 201, { id } satisfies AreaCreateResponse);
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Anlegen nicht möglich (${area.singular}, ${user.username}): ${e.message}`);
    fail(res, e.status, e.message);
  }
}

/** Original-Werte aus der Anfrage (was die Person beim Öffnen gesehen hat) */
function originalValues(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage (Ausgangswerte fehlen).", 400);
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? v : String(v ?? "")]));
}

/** Nur den Status setzen (Auslaufende Kundensysteme): genau ein Feld „status“, Wert aus SYSTEM_STATUS oder leer */
function statusOnly(area: Area, raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Object.keys(raw).join() !== "status") return undefined;
  const v = (raw as Record<string, unknown>).status;
  if (!area.fields.some((f) => f.key === "status")) throw new LoginError("Dieser Bereich hat keinen Status.", 400);
  if (typeof v !== "string" || (v !== "" && !SYSTEM_STATUS.includes(v))) throw new LoginError("Status: ungültiger Wert.", 400);
  return { status: v };
}

/** Felder für eine Änderung einzelner Felder: jedes muss bearbeitbar sein (Recht oder Feldgruppe), kein Passwort */
function partialKeys(area: Area, raw: unknown, editable?: string[]): string[] {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage.", 400);
  const keys = Object.keys(raw);
  if (!keys.length) throw new LoginError("Kein Feld zum Ändern übergeben.", 400);
  const allowedKeys = (editable ?? area.createFields ?? []).filter((k) => k !== area.secret?.key && area.createFixed?.[k] === undefined);
  const denied = keys.filter((k) => !allowedKeys.includes(k));
  if (denied.length) throw new LoginError(`Diese Felder können hier nicht geändert werden: ${denied.join(", ")}.`, 403);
  return keys;
}

/**
 * Eintrag bearbeiten (Recht Bearbeiten des Bereichs) oder mit status nur den Status setzen (PUT …/status, Recht
 * „Auslaufende Kundensysteme: Bearbeiten“). Über das normale Bearbeiten lässt sich der Status nicht setzen.
 */
async function editInArea(req: IncomingMessage, res: ServerResponse, area: Area, user: SessionUser, id: number, status = false, editable?: string[]): Promise<void> {
  const body = await readJson(req);
  try {
    const original = originalValues(body.original);
    // partial: nur die übergebenen Felder (Kunde zuordnen, Mehrfach bearbeiten); übrige bleiben unverändert
    const partial = !status && body.partial === true ? partialKeys(area, body.values, editable) : null;
    const values = status
      ? (statusOnly(area, body.values) ?? (() => { throw new LoginError("Nur der Status kann hier gesetzt werden.", 400); })())
      : partial
      ? validValues(area, body.values, ENV.testMode ? testForm(area) : await areaForm(area), original, partial)
      : {
          ...validValues(area, body.values, ENV.testMode ? testForm(area) : await areaForm(area), original, editable),
          ...(!editable || (area.secret && editable.includes(area.secret.key)) ? secretValue(area, body.values, body.clearSecret === true) : {}),
        };
    let changed: string[];
    // Verlauf alt → neu gegen die beim Öffnen gesehenen Werte (die Schreibfunktion prüft, dass sie noch gelten)
    const change: PendingChange = { username: user.username, area: area.id, action: status ? "status" : "geändert", changes: diff(area, original, values) };
    if (ENV.testMode) {
      const row = areaRows(area).find((r) => r.id === id);
      if (!row) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
      const meanwhile = area.fields.filter((f) => f.key in values && String(row[f.key] ?? "") !== (original[f.key] ?? ""));
      if (meanwhile.length) throw new DbError(`Der Eintrag wurde inzwischen geändert (${meanwhile.map((f) => f.label).join(", ")}). Bitte neu laden und erneut bearbeiten.`, 409);
      changed = area.fields.filter((f) => f.key in values && values[f.key] !== String(row[f.key] ?? "")).map((f) => f.label);
      const { [area.secret?.key ?? ""]: secret, ...plain } = values;
      if (area.secret && secret !== undefined) {
        testSecrets.set(`${area.id}:${id}`, secret);
        changed.push(area.secret.label);
      }
      testEdits.set(`${area.id}:${id}`, { ...row, ...plain });
      await recordTest(change, id);
    } else changed = await updateAreaRow(area, id, values, original, change);
    log(`Geändert: ${area.singular} ${id} von ${user.username}${changed.length ? ` (${changed.join(", ")})` : " (keine Änderung)"}`);
    json(res, 200, { id, changed });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Ändern nicht möglich (${area.singular} ${id}, ${user.username}): ${e.message}`);
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function areaRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (/^\/api\/areas\/[a-z-]+\/form$/.test(path) && method === "GET") {
    const areaId = path.split("/")[3];
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    const user = sessionFromRequest(req);
    if (!area?.createFields) fail(res, 404, "Dieser Bereich kann nicht angelegt werden.");
    else if (!user) fail(res, 401, "Nicht angemeldet.");
    else {
      // Auswahllisten fürs Formular: zum Anlegen oder Bearbeiten (auch nur eine Feldgruppe)
      const permissions = await permissionsFor(user);
      if (!can(permissions, area.id, "create") && !editableFields(area, (a, action) => can(permissions, a, action)).length)
        fail(res, 403, `Keine Berechtigung (${area.plural ?? area.singular}: Anlegen).`);
      else await readDb(res, async () => (ENV.testMode ? testForm(area) : await areaForm(area)));
    }
  } else if (/^\/api\/areas\/[a-z-]+$/.test(path) && method === "POST") {
    const areaId = path.split("/")[3];
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area?.createFields) {
      if (sessionFromRequest(req)) fail(res, 404, "Dieser Bereich kann nicht angelegt werden.");
      else fail(res, 401, "Nicht angemeldet.");
    } else {
      const user = await allowed(req, res, area.id, "create");
      if (user) await createInArea(req, res, area, user);
    }
  } else if (/^\/api\/areas\/[a-z-]+\/\d+$/.test(path) && method === "PUT") {
    const [, , , areaId, rawId] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    const user = sessionFromRequest(req);
    if (!user) fail(res, 401, "Nicht angemeldet.");
    else if (!area?.createFields) fail(res, 404, "Dieser Bereich kann nicht bearbeitet werden.");
    else {
      // Recht Bearbeiten des Bereichs (alle Felder) oder einer Feldgruppe (nur deren Felder)
      const permissions = await permissionsFor(user);
      const editable = editableFields(area, (a, action) => can(permissions, a, action));
      if (!editable.length) fail(res, 403, `Keine Berechtigung (${area.plural ?? area.singular}: Bearbeiten).`);
      else await editInArea(req, res, area, user, Number(rawId), false, editable);
    }
  } else if (/^\/api\/areas\/[a-z-]+\/\d+$/.test(path) && method === "DELETE") {
    const [, , , areaId, rawId] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area?.createFields || area.noDelete) fail(res, sessionFromRequest(req) ? 404 : 401, sessionFromRequest(req) ? "Dieser Bereich kann nicht gelöscht werden." : "Nicht angemeldet.");
    else {
      const user = await allowed(req, res, area.id, "delete");
      if (user) await deleteInArea(req, res, area, user, Number(rawId));
    }
  } else if (/^\/api\/areas\/[a-z-]+\/\d+\/status$/.test(path) && method === "PUT") {
    const [, , , areaId, rawId] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area?.createFields) fail(res, sessionFromRequest(req) ? 404 : 401, sessionFromRequest(req) ? "Unbekannte Adresse." : "Nicht angemeldet.");
    else {
      const user = await allowed(req, res, "auslaufend", "edit");
      if (user) await editInArea(req, res, area, user, Number(rawId), true);
    }
  } else if (/^\/api\/areas\/[a-z-]+\/\d+\/secret$/.test(path) && method === "GET") {
    const [, , , areaId, rawId] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area?.secret) fail(res, sessionFromRequest(req) ? 404 : 401, sessionFromRequest(req) ? "Dieser Bereich hat kein Passwort." : "Nicht angemeldet.");
    else {
      const user = await allowed(req, res, area.id, "edit");
      if (user) await sendSecret(res, area, Number(rawId), user);
    }
  } else if (/^\/api\/areas\/[a-z-]+(\/\d+)?$/.test(path) && method === "GET") {
    const [, , , areaId, rawId] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area) fail(res, sessionFromRequest(req) ? 404 : 401, sessionFromRequest(req) ? "Unbekannter Bereich." : "Nicht angemeldet.");
    else if (!(await allowed(req, res, area.id, "read"))) return true;
    else if (rawId === undefined)
      await readDb(res, async () => ({ source: ENV.testMode ? "test" : "db", items: await decorate(area, ENV.testMode ? areaRows(area) : await listArea(area)) }) satisfies AreaListResponse);
    else
      await readDb(res, async () => {
        const id = Number(rawId);
        const row: AreaRow | null | undefined = ENV.testMode ? areaRows(area).find((r) => r.id === id) : await getAreaRow(area, id);
        if (!row) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
        return (await decorate(area, [row]))[0];
      });
  } else return false;
  return true;
}
