/** Änderungsverlauf: Abruf je Eintrag (/api/history/…), global über alle Bereiche (/api/history/all) und Hilfen zum Erfassen */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type Area } from "@/lib/areas";
import { can } from "@/lib/permissions";
import { permissionsFor } from "../admin";
import { DbError, listCustomers, type PendingChange } from "../db";
import { ENV } from "../env";
import { listAllChanges, listChanges, recordChange } from "../history";
import { log } from "../log";
import { sessionFromRequest } from "../session";
import { parseHistoryFilter, type GlobalHistoryEntry, type GlobalHistoryResponse, type HistoryChange, type HistoryResponse } from "@/lib/history";
import { allowed } from "./auth";
import { fail, json } from "./http";
import { testState } from "./testState";

/**
 * Änderungsverlauf im Testmodus (Speicher). Im Datenbank-Betrieb geht `change` an die Schreibfunktion in db.ts, die
 * den Eintrag in derselben Transaktion wie die Änderung schreibt.
 */
export const recordTest = (change: PendingChange, itemId: number) => recordChange(change.username, change.area, itemId, change.action, change.changes);

/** Für den Änderungsverlauf: Felder mit Wert (Anlegen: new, Löschen: old); Passwort nur als „gesetzt“ */
export function snapshot(area: Area, values: Record<string, string>, as: "old" | "new"): HistoryChange[] {
  const list: HistoryChange[] = area.fields
    .filter((f) => f.key !== "type" && String(values[f.key] ?? "").trim())
    .map((f) => ({ label: f.label, [as]: String(values[f.key]) }));
  if (area.secret && values[area.secret.key]) list.push({ label: area.secret.label, secret: true });
  return list;
}

/** Für den Änderungsverlauf: geänderte Felder alt → neu */
export function diff(area: Area, before: Record<string, string>, after: Record<string, string>): HistoryChange[] {
  const list: HistoryChange[] = area.fields
    .filter((f) => f.key in after && String(before[f.key] ?? "") !== String(after[f.key] ?? ""))
    .map((f) => ({ label: f.label, old: String(before[f.key] ?? ""), new: String(after[f.key] ?? "") }));
  if (area.secret && area.secret.key in after) list.push({ label: area.secret.label, secret: true, new: after[area.secret.key] ? "gesetzt" : "entfernt" });
  return list;
}

/** Bereiche des Verlaufs: alle Systemarten und „kunden“ */
export const HISTORY_AREAS = ["kunden", ...Object.keys(AREAS)];

/** Kundennamen zu den Kunden-Einträgen der Seite (Systeme: Bereich und Nummer genügen, der Link führt hin) */
export async function withCustomerNames(items: GlobalHistoryEntry[]): Promise<GlobalHistoryEntry[]> {
  if (!items.some((i) => i.area === "kunden")) return items;
  let names: Map<number, string>;
  try {
    names = new Map((ENV.testMode ? testState.customers : await listCustomers()).map((c) => [c.id, c.name]));
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    return items;
  }
  return items.map((i) => (i.area === "kunden" && names.has(i.itemId) ? { ...i, itemName: names.get(i.itemId) } : i));
}

/**
 * GET /api/history/all: Verlauf über alle Bereiche, nur aus Bereichen mit Leserecht (wie je Eintrag: Recht „Lesen“ des
 * Bereichs, bei Kunden „kunden“). Ein Bereich im Filter ohne Leserecht: 403 wie beim Verlauf je Eintrag.
 */
async function globalHistory(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = sessionFromRequest(req);
  if (!user) return fail(res, 401, "Nicht angemeldet.");
  const permissions = await permissionsFor(user);
  const readable = HISTORY_AREAS.filter((a) => can(permissions, a, "read"));
  const parsed = parseHistoryFilter(Object.fromEntries(new URL(req.url ?? "/", "http://localhost").searchParams));
  if ("error" in parsed) return fail(res, 400, parsed.error);
  const { filter } = parsed;
  if (filter.area && !HISTORY_AREAS.includes(filter.area)) return fail(res, 404, "Unbekannter Bereich.");
  if (filter.area && !readable.includes(filter.area)) return fail(res, 403, "Keine Berechtigung (Lesen).");
  try {
    const { items, total, users } = await listAllChanges(filter, readable);
    json(res, 200, { items: await withCustomerNames(items), total, users, filter, areas: readable, available: true } satisfies GlobalHistoryResponse);
  } catch (e) {
    // Schema/Tabelle noch nicht da: leerer Verlauf statt Fehler (wie je Eintrag)
    log(`Änderungsverlauf (global) nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
    json(res, 200, { items: [], total: 0, users: [], filter, areas: readable, available: false } satisfies GlobalHistoryResponse);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function historyRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/history/all" && method === "GET") await globalHistory(req, res);
  else if (/^\/api\/history\/[a-z-]+\/\d+$/.test(path) && method === "GET") {
    const [, , , areaId, rawId] = path.split("/");
    if (areaId !== "kunden" && !Object.hasOwn(AREAS, areaId)) fail(res, 404, "Unbekannter Bereich.");
    else if (await allowed(req, res, areaId, "read")) {
      try {
        json(res, 200, { items: await listChanges(areaId, Number(rawId)), available: true } satisfies HistoryResponse);
      } catch {
        // Schema/Tabelle noch nicht da: leerer Verlauf statt Fehler
        json(res, 200, { items: [], available: false } satisfies HistoryResponse);
      }
    }
  } else return false;
  return true;
}
