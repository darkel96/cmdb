/**
 * Kurzer Zwischenspeicher für Auswertungen (Datenqualität, Überblick, Hinweis in der Detailansicht): ganze Bereiche
 * und die Kundenliste gelten höchstens READ_CACHE_MS. Jede ändernde Anfrage an die API (POST/PUT/DELETE) leert ihn
 * (server/src/api.ts), Änderungen über die CMDB sind also sofort sichtbar; nur Änderungen direkt in der Datenbank
 * erscheinen bis zu 30 s später. Die Übersichten der Bereiche lesen weiterhin ohne Zwischenspeicher.
 */
import { AREAS, type Area, type AreaRow } from "@/lib/areas";
import type { Customer } from "@/lib/types";
import { DbError, listArea, listCustomers } from "./db";
import { ENV } from "./env";
import { decorate } from "./routes/masterData";
import { areaRows, testState } from "./routes/testState";

export const READ_CACHE_MS = 30_000;

const cache = new Map<string, { at: number; value: Promise<unknown> }>();

/** Alles verwerfen (nach jeder Änderung) */
export function clearReadCache(): void {
  cache.clear();
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < READ_CACHE_MS) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  // Fehler nicht merken: der nächste Aufruf versucht es neu
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}

/** Zeilen eines Bereichs wie in der Übersicht (mit Stammdaten), Kopien, damit niemand den Speicher verändert */
export async function cachedAreaRows(area: Area): Promise<AreaRow[]> {
  if (ENV.testMode) return decorate(area, areaRows(area));
  const rows = await cached(`area:${area.id}`, async () => decorate(area, await listArea(area)));
  return rows.map((r) => ({ ...r }));
}

export async function cachedCustomers(): Promise<Customer[]> {
  if (ENV.testMode) return testState.customers;
  return (await cached("customers", () => listCustomers())).map((c) => ({ ...c }));
}

/** Mehrere Bereiche gleichzeitig lesen; ein nicht lesbarer Bereich fehlt nur und steht in errors */
export async function readAreas(areas: Area[]): Promise<{ rows: Record<string, AreaRow[]>; errors: Record<string, string> }> {
  const rows: Record<string, AreaRow[]> = {};
  const errors: Record<string, string> = {};
  const results = await Promise.allSettled(areas.map((a) => cachedAreaRows(a)));
  results.forEach((r, i) => {
    const id = areas[i].id;
    if (r.status === "fulfilled") rows[id] = r.value;
    else if (r.reason instanceof DbError) errors[id] = r.reason.message;
    else throw r.reason;
  });
  return { rows, errors };
}

/** Bereiche in der Reihenfolge von AREAS, nur die gelesenen */
export function inAreaOrder(rows: Record<string, AreaRow[]>): { area: Area; rows: AreaRow[] }[] {
  return Object.values(AREAS)
    .filter((a) => rows[a.id])
    .map((a) => ({ area: a, rows: rows[a.id] }));
}
