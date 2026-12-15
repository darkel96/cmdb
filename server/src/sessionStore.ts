/**
 * Widerruf von Sitzungen. Das Session-Cookie bleibt zustandslos; widerrufen werden einzelne Sitzungen (Abmelden) und
 * alle bis dahin ausgestellten Sitzungen einer Person (Verwaltung › Anmeldungen). Geprüft wird bei jeder Anfrage im
 * Speicher; gespeichert in cmdb.SessionRevocation (Migration 006), damit ein Neustart nichts zurücksetzt.
 * Im Testmodus und solange das Schema cmdb fehlt nur im Speicher.
 */
import sql from "mssql";
import { schemaState } from "./admin";
import { pool } from "./db";
import { ENV } from "./env";
import { log } from "./log";

/** Sitzungs-ID → Ablauf (ms) */
const revokedSids = new Map<string, number>();
/** Anmeldename → Sitzungen, die vor `at` (Unix-Sekunden) ausgestellt wurden, gelten nicht mehr; Eintrag bis `until` (ms) */
const revokedUsers = new Map<string, { at: number; until: number }>();

/** Längste mögliche Sitzung in Millisekunden */
const maxSessionMs = () => Math.max(ENV.sessionHours * 3600, ENV.rememberDays * 86400) * 1000;

export function isRevoked(sid: string, username: string, issuedAt: number, now = Date.now()): boolean {
  const sidUntil = revokedSids.get(sid);
  if (sidUntil !== undefined && sidUntil > now) return true;
  const user = revokedUsers.get(username);
  return user !== undefined && user.until > now && issuedAt < user.at;
}

async function persist(sid: string | null, username: string | null, issuedBefore: number | null, until: number, by: string): Promise<void> {
  if (ENV.testMode || !schemaState.ready) return;
  try {
    await (await pool())
      .request()
      .input("s", sql.VarChar(64), sid)
      .input("u", sql.NVarChar(64), username)
      .input("b", sql.BigInt, issuedBefore)
      .input("e", sql.DateTime2(0), new Date(until))
      .input("by", sql.NVarChar(64), by.slice(0, 64))
      .query(
        "INSERT INTO cmdb.SessionRevocation (Sid, Username, IssuedBefore, ExpiresAt, RevokedBy) VALUES (@s, @u, @b, @e, @by); DELETE FROM cmdb.SessionRevocation WHERE ExpiresAt < SYSUTCDATETIME()",
      );
  } catch (e) {
    log(`Sitzungs-Widerruf nicht gespeichert (gilt bis zum Neustart): ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Abmelden: genau diese Sitzung bis zu ihrem Ablauf sperren */
export async function revokeSession(sid: string, expiresAtSeconds: number, username: string): Promise<void> {
  const until = expiresAtSeconds * 1000;
  revokedSids.set(sid, until);
  await persist(sid, null, null, until, username);
}

/** Alle bis jetzt ausgestellten Sitzungen einer Person beenden (z. B. nach Entzug von Rechten) */
export async function revokeUser(username: string, by: string): Promise<void> {
  const at = Math.floor(Date.now() / 1000);
  const until = Date.now() + maxSessionMs();
  revokedUsers.set(username, { at, until });
  await persist(null, username, at, until, by);
}

/** Abgelaufene Einträge entfernen und Widerrufe aus der Datenbank übernehmen */
export async function loadRevocations(now = Date.now()): Promise<void> {
  for (const [sid, until] of revokedSids) if (until <= now) revokedSids.delete(sid);
  for (const [name, entry] of revokedUsers) if (entry.until <= now) revokedUsers.delete(name);
  if (ENV.testMode || !schemaState.ready) return;
  try {
    const result = await (await pool())
      .request()
      .query<{ Sid: string | null; Username: string | null; IssuedBefore: string | number | null; ExpiresAt: Date }>(
        "SELECT Sid, Username, IssuedBefore, ExpiresAt FROM cmdb.SessionRevocation WHERE ExpiresAt > SYSUTCDATETIME()",
      );
    for (const r of result.recordset) {
      const until = r.ExpiresAt.getTime();
      if (r.Sid) revokedSids.set(r.Sid, until);
      else if (r.Username && r.IssuedBefore !== null) {
        const at = Number(r.IssuedBefore);
        const current = revokedUsers.get(r.Username);
        if (!current || current.at < at) revokedUsers.set(r.Username, { at, until });
      }
    }
  } catch (e) {
    log(`Sitzungs-Widerrufe nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Beim Start (nach dem Einrichten des Schemas) und danach jede Minute */
export function startRevocationSync(): void {
  void loadRevocations();
  setInterval(() => void loadRevocations(), 60_000).unref();
}
