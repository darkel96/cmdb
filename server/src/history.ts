/**
 * Änderungsverlauf (cmdb.ChangeLog): Anlegen, Bearbeiten, Status, Löschen, Dokumente je Eintrag.
 * Im Datenbank-Betrieb schreiben die Funktionen in db.ts den Eintrag in derselben Transaktion wie die Änderung
 * (insertChangeLog): Schlägt er fehl, wird die Änderung zurückgerollt. Hier nur noch der Testmodus (im Speicher)
 * und das Lesen.
 */
import sql from "mssql";
import {
  filterHistory,
  historyRange,
  safeChanges,
  worthRecording,
  type GlobalHistoryEntry,
  type HistoryAction,
  type HistoryChange,
  type HistoryEntry,
  type HistoryFilter,
} from "@/lib/history";
import { likePattern } from "@/lib/search";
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

type ChangeLogRow = { Id: number; At: Date; Username: string; Area: string; ItemId: number; Action: HistoryAction; Changes: string | null };

/**
 * Globaler Verlauf über alle Bereiche, nur `readable` (Bereiche mit Leserecht, „kunden“ für Kunden). Zeitraum, Person,
 * Bereich, Aktion und Freitext als Parameter der Abfrage; eine Seite (filter.offset, filter.limit), neueste zuerst.
 */
export async function listAllChanges(filter: HistoryFilter, readable: string[]): Promise<{ items: GlobalHistoryEntry[]; total: number; users: string[] }> {
  const areas = filter.area ? readable.filter((a) => a === filter.area) : readable;
  if (!areas.length) return { items: [], total: 0, users: [] };
  if (ENV.testMode) return filterHistory(memory.map((m) => ({ ...m, changes: [...m.changes] })), filter, areas);

  const { start, end } = historyRange(filter);
  const request = (await pool()).request().input("from", sql.DateTime2(0), start).input("to", sql.DateTime2(0), end);
  const names = areas.map((a, i) => {
    request.input(`r${i}`, sql.NVarChar(50), a);
    return `@r${i}`;
  });
  // Zeitraum und Leserecht: auch für die Auswahl der Personen
  const base = `At >= @from AND At < @to AND Area IN (${names.join(", ")})`;
  const where = [base];
  if (filter.user) {
    request.input("u", sql.NVarChar(64), filter.user);
    where.push("Username = @u");
  }
  if (filter.action) {
    request.input("x", sql.NVarChar(20), filter.action);
    where.push("Action = @x");
  }
  if (filter.q) {
    request.input("q", sql.NVarChar(sql.MAX), likePattern(filter.q));
    where.push(
      "(LOWER(Username) LIKE @q ESCAPE '\\' OR LOWER(Area) LIKE @q ESCAPE '\\' OR CONVERT(nvarchar(20), ItemId) LIKE @q ESCAPE '\\' OR LOWER(Changes) LIKE @q ESCAPE '\\')",
    );
  }
  request.input("o", sql.Int, filter.offset).input("n", sql.Int, filter.limit);
  const condition = where.join(" AND ");
  const r = await request.query(
    `SELECT COUNT(*) AS total FROM cmdb.ChangeLog WHERE ${condition};
     SELECT Id, At, Username, Area, ItemId, Action, Changes FROM cmdb.ChangeLog WHERE ${condition}
       ORDER BY At DESC, Id DESC OFFSET @o ROWS FETCH NEXT @n ROWS ONLY;
     SELECT DISTINCT TOP 500 Username FROM cmdb.ChangeLog WHERE ${base} ORDER BY Username;`,
  );
  const sets = r.recordsets as unknown as [{ total: number }[], ChangeLogRow[], { Username: string }[]];
  return {
    total: Number(sets[0][0]?.total ?? 0),
    items: sets[1].map((x) => ({
      id: Number(x.Id),
      at: x.At.toISOString(),
      username: x.Username,
      area: x.Area,
      itemId: x.ItemId,
      action: x.Action,
      changes: x.Changes ? (JSON.parse(x.Changes) as HistoryChange[]) : [],
    })),
    users: sets[2].map((x) => x.Username),
  };
}
