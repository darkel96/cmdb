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
import { systemName } from "@/lib/expiring";
import { readAreas } from "../readCache";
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

/** Werte eines Eintrags aus dem Verlauf (Anlegen/Löschen: alle Felder mit Wert), über die Beschriftung zugeordnet */
function rowFromChanges(area: Area, entry: GlobalHistoryEntry): Record<string, string> {
  const byLabel = new Map(area.fields.map((f) => [f.label, f.key]));
  return Object.fromEntries(entry.changes.flatMap((c) => (byLabel.has(c.label) && !c.secret ? [[byLabel.get(c.label)!, c.new ?? c.old ?? ""]] : [])));
}

/**
 * Namen zu den Einträgen der Seite: Kunden mit ihrem Namen, Systeme mit Bezeichnung (Modell, Hostname, Lizenz …) und
 * Kunde. Gelöschte Systeme aus den Werten im Verlauf. Nicht lesbare Bereiche bleiben ohne Namen.
 */
export async function withItemNames(items: GlobalHistoryEntry[]): Promise<GlobalHistoryEntry[]> {
  const customers = new Map<number, string>();
  if (items.some((i) => i.area === "kunden")) {
    try {
      for (const c of ENV.testMode ? testState.customers : await listCustomers()) customers.set(c.id, c.name);
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
    }
  }
  const areaIds = [...new Set(items.map((i) => i.area).filter((a) => a !== "kunden" && Object.hasOwn(AREAS, a)))];
  const { rows } = await readAreas(areaIds.map((a) => AREAS[a]));
  const byArea = new Map(Object.entries(rows).map(([a, list]) => [a, new Map(list.map((row) => [row.id, row]))]));
  return items.map((i) => {
    if (i.area === "kunden") return customers.has(i.itemId) ? { ...i, itemName: customers.get(i.itemId) } : i;
    const area = AREAS[i.area];
    if (!area) return i;
    const row = byArea.get(i.area)?.get(i.itemId) ?? (i.action === "gelöscht" || i.action === "angelegt" ? rowFromChanges(area, i) : undefined);
    if (!row) return i;
    const name = systemName(row);
    const company = String(row.company ?? "").trim();
    return { ...i, ...(name ? { itemName: name } : {}), ...(company ? { itemCompany: company } : {}) };
  });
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
    json(res, 200, { items: await withItemNames(items), total, users, filter, areas: readable, available: true } satisfies GlobalHistoryResponse);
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
