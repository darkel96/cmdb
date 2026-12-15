/** Hilfen für die Integrationstests: Abfragen über denselben Pool wie der Dienst, Verlauf lesen, Fehler prüfen */
import { expect } from "vitest";
import type { HistoryChange } from "@/lib/history";
import { DbError, pool } from "../src/db";

export { hasTestDb } from "./settings";

/** Abfrage mit benannten Parametern (Typ leitet mssql aus dem Wert ab) */
export async function q<T = Record<string, unknown>>(text: string, params: Record<string, unknown> = {}): Promise<T[]> {
  const request = (await pool()).request();
  for (const [name, value] of Object.entries(params)) request.input(name, value);
  // Kopie ohne die Zusatzangaben von mssql (columns), damit toEqual nur die Zeilen vergleicht
  return [...((await request.query<T>(text)).recordset ?? [])];
}

export interface LogEntry {
  Id: number;
  Username: string;
  Area: string;
  ItemId: number;
  Action: string;
  changes: HistoryChange[];
}

/** Höchste Id in cmdb.ChangeLog, um danach nur neue Einträge zu lesen */
export async function lastLogId(): Promise<number> {
  return Number((await q<{ id: number | null }>("SELECT MAX(Id) AS id FROM cmdb.ChangeLog"))[0].id ?? 0);
}

/** Verlaufseinträge nach `afterId`, älteste zuerst */
export async function logSince(afterId: number): Promise<LogEntry[]> {
  const rows = await q<Omit<LogEntry, "changes"> & { Changes: string | null }>(
    "SELECT Id, Username, Area, ItemId, Action, Changes FROM cmdb.ChangeLog WHERE Id > @id ORDER BY Id",
    { id: afterId },
  );
  return rows.map(({ Changes, ...r }) => ({ ...r, Id: Number(r.Id), changes: Changes ? (JSON.parse(Changes) as HistoryChange[]) : [] }));
}

/** Erwartet einen DbError mit diesem Status */
export async function expectDbError(promise: Promise<unknown>, status: number, message?: RegExp): Promise<DbError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).status).toBe(status);
  if (message) expect((error as DbError).message).toMatch(message);
  return error as DbError;
}
