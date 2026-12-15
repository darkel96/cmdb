/**
 * Änderungsverlauf (cmdb.ChangeLog): Anlegen, Bearbeiten, Status, Löschen, Dokumente je Eintrag.
 * Im Datenbank-Betrieb schreiben die Funktionen in db.ts den Eintrag in derselben Transaktion wie die Änderung
 * (insertChangeLog): Schlägt er fehl, wird die Änderung zurückgerollt. Hier nur noch der Testmodus (im Speicher)
 * und das Lesen.
 */
import sql from "mssql";
import { safeChanges, worthRecording, type HistoryAction, type HistoryChange, type HistoryEntry } from "@/lib/history";
import { pool } from "./db";
import { ENV } from "./env";

// Testmodus: im Speicher
const memory: (HistoryEntry & { area: string; itemId: number })[] = [];
let memoryId = 0;

/** Nur Testmodus. Im Datenbank-Betrieb geht der Eintrag als `change` an die Schreibfunktion in db.ts. */
export async function recordChange(username: string, area: string, itemId: number, action: HistoryAction, changes: HistoryChange[] = []): Promise<void> {
  if (!ENV.testMode) throw new Error("recordChange gilt nur im Testmodus; im Betrieb schreibt db.ts den Verlauf in der Transaktion.");
  if (!worthRecording(action, changes)) return;
  memory.push({ id: ++memoryId, at: new Date().toISOString(), username, action, changes: safeChanges(changes), area, itemId });
}

export async function listChanges(area: string, itemId: number): Promise<HistoryEntry[]> {
  if (ENV.testMode)
    return memory
      .filter((m) => m.area === area && m.itemId === itemId)
      .map(({ id, at, username, action, changes }) => ({ id, at, username, action, changes }))
      .reverse();
  const r = await (await pool())
    .request()
    .input("a", sql.NVarChar(50), area)
    .input("i", sql.Int, itemId)
    .query<{ Id: number; At: Date; Username: string; Action: HistoryAction; Changes: string | null }>(
      "SELECT TOP 200 Id, At, Username, Action, Changes FROM cmdb.ChangeLog WHERE Area = @a AND ItemId = @i ORDER BY At DESC, Id DESC",
    );
  return r.recordset.map((x) => ({ id: Number(x.Id), at: x.At.toISOString(), username: x.Username, action: x.Action, changes: x.Changes ? (JSON.parse(x.Changes) as HistoryChange[]) : [] }));
}
