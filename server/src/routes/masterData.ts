/** Stammdaten (Auswahllisten) und Support-Ende je Betriebssystem */
import type { IncomingMessage, ServerResponse } from "node:http";
import { type Area, type AreaRow } from "@/lib/areas";
import { LOOKUP_LISTS, type StammdatenResponse } from "@/lib/stammdaten";
import { DbError, changeLookup, lookupValues, followOsRename, listOsSupport, saveOsSupport } from "../db";
import { ENV } from "../env";
import { withOsSupport, type OsSupportEntry } from "@/lib/osSupport";
import { log } from "../log";
import { sessionFromRequest } from "../session";
import { allowed, allowedList } from "./auth";
import { fail, json, readJson } from "./http";
import { testLookups, testState } from "./testState";

// ---------- Support-Ende je Betriebssystem ----------

/** Support-Daten; fehlt das Schema oder die Tabelle noch, ohne Ableitung weiter */
async function osSupport(): Promise<OsSupportEntry[]> {
  if (ENV.testMode) return testState.osSupport;
  try {
    return await listOsSupport();
  } catch {
    return [];
  }
}

/** Windows-Systeme: Support bis und EOL aus dem Betriebssystem, wenn am System nichts steht */
export async function decorate(area: Area, rows: AreaRow[]): Promise<AreaRow[]> {
  return area.id === "windows" ? withOsSupport(rows, await osSupport()) : rows;
}

async function changeOsSupport(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = await allowedList(req, res, LOOKUP_LISTS.find((l) => l.id === "server-os")!, "edit");
  if (!user) return;
  const body = await readJson(req);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const date = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const mainstreamEnd = date(body.mainstreamEnd);
  const extendedEnd = date(body.extendedEnd);
  if (!name || name.length > 255) return fail(res, 400, "Betriebssystem fehlt.");
  for (const v of [mainstreamEnd, extendedEnd]) if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) return fail(res, 400, "Ungültiges Datum.");
  if (mainstreamEnd && extendedEnd && mainstreamEnd > extendedEnd) return fail(res, 400, "Das LTS-Ende liegt vor dem Ende des allgemeinen Supports.");
  try {
    if (ENV.testMode) testState.osSupport = [...testState.osSupport.filter((e) => e.name !== name), { name, mainstreamEnd, extendedEnd, changedBy: user.username }];
    else await saveOsSupport(name, mainstreamEnd, extendedEnd, user.username);
    log(`Support-Ende ${name}: ${mainstreamEnd || "–"} / LTS ${extendedEnd || "–"} von ${user.username}`);
    json(res, 200, { items: await osSupport() });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

async function stammdaten(): Promise<StammdatenResponse> {
  const lists = await Promise.all(
    LOOKUP_LISTS.map(async (l) => {
      if (ENV.testMode) return { id: l.id, label: l.label, maxLength: l.maxLength, values: [...(testLookups.get(l.id) ?? [])].sort((a, b) => a.localeCompare(b, "de")) };
      try {
        return { id: l.id, label: l.label, maxLength: l.maxLength, values: await lookupValues(l) };
      } catch (e) {
        return { id: l.id, label: l.label, maxLength: l.maxLength, values: [], error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  return { lists };
}

/** Stammdaten ändern: POST hinzufügen, PUT umbenennen ({old, value}), DELETE löschen ({value}) */
async function changeStammdaten(req: IncomingMessage, res: ServerResponse, listId: string, method: string): Promise<void> {
  const list = LOOKUP_LISTS.find((l) => l.id === listId);
  if (!list) return fail(res, 404, "Unbekannte Liste.");
  const action = method === "POST" ? "add" : method === "PUT" ? "rename" : "delete";
  const user = await allowedList(req, res, list, action === "add" ? "create" : action === "rename" ? "edit" : "delete");
  if (!user) return;
  const body = await readJson(req);
  const value = typeof body.value === "string" ? body.value.trim() : "";
  const old = typeof body.old === "string" ? body.old.trim() : undefined;
  if (!value) return fail(res, 400, "Bitte einen Wert angeben.");
  if (value.length > list.maxLength) return fail(res, 400, `Höchstens ${list.maxLength} Zeichen.`);
  try {
    if (ENV.testMode) {
      const values = testLookups.get(list.id) ?? [];
      const has = (v: string) => values.includes(v);
      if (action === "add" && has(value)) throw new DbError(`„${value}“ steht schon in der Liste ${list.label}.`, 409);
      if (action === "rename" && (!old || !has(old))) throw new DbError(`„${old ?? ""}“ steht nicht in der Liste ${list.label}.`, 404);
      if (action === "rename" && value !== old && has(value)) throw new DbError(`„${value}“ steht schon in der Liste ${list.label}.`, 409);
      if (action === "delete" && !has(value)) throw new DbError(`„${value}“ steht nicht in der Liste ${list.label}.`, 404);
      testLookups.set(list.id, action === "add" ? [...values, value] : action === "rename" ? values.map((v) => (v === old ? value : v)) : values.filter((v) => v !== value));
    } else await changeLookup(list, action, value, old);
    if (list.id === "server-os" && action !== "add") {
      const from = action === "rename" ? old! : value;
      const to = action === "rename" ? value : null;
      if (ENV.testMode) testState.osSupport = to === null ? testState.osSupport.filter((e) => e.name !== from) : testState.osSupport.map((e) => (e.name === from && !testState.osSupport.some((x) => x.name === to) ? { ...e, name: to } : e));
      else await followOsRename(from, to);
    }
    log(`Stammdaten ${list.label}: ${action === "add" ? `„${value}“ hinzugefügt` : action === "rename" ? `„${old}“ → „${value}“` : `„${value}“ gelöscht`} von ${user.username}`);
    json(res, 200, await stammdaten());
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function masterDataRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/os-support" && method === "GET") {
    if (!sessionFromRequest(req)) fail(res, 401, "Nicht angemeldet.");
    else json(res, 200, { items: await osSupport() });
  } else if (path === "/api/os-support" && method === "PUT") {
    await changeOsSupport(req, res);
  } else if (path === "/api/stammdaten" && method === "GET") {
    if (await allowed(req, res, "stammdaten", "read")) json(res, 200, await stammdaten());
  } else if (/^\/api\/stammdaten\/[a-z-]+$/.test(path) && ["POST", "PUT", "DELETE"].includes(method)) {
    await changeStammdaten(req, res, path.split("/")[3], method);
  } else return false;
  return true;
}
