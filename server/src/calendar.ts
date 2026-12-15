/**
 * Kalender-Abo „Auslaufender Support“: ein persönlicher, zufälliger Token je Person (cmdb.CalendarToken, Migration 007).
 * Kalender-Programme senden keine Cookies; der Token gilt nur für den lesenden Feed. Gespeichert wird nur der
 * SHA-256-Hash, der Token selbst steht einmal in der Antwort beim Erzeugen. Dazu die AD-Gruppen aus der Sitzung, damit
 * Rolle und Rechte bei jedem Abruf neu bestimmt werden können (siehe ownerUser in routes/calendar.ts).
 * Im Testmodus nur im Speicher.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import sql from "mssql";
import { pool } from "./db";
import { ENV } from "./env";
import { schemaState } from "./schemaState";

/** 32 Byte Zufall, base64url ohne Auffüllung: 43 Zeichen */
export const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface CalendarOwner {
  username: string;
  displayName: string;
  /** AD-Gruppen (CN, klein geschrieben) aus der Sitzung beim Erzeugen */
  groups: string[];
}

export interface CalendarTokenInfo {
  createdAt: string;
  lastUsedAt: string | null;
}

/** Kein Speicher für Tokens (Schema cmdb fehlt) */
export class CalendarUnavailable extends Error {}

// Testmodus: im Speicher, Schlüssel Anmeldename
const memory = new Map<string, CalendarOwner & { hash: Buffer } & CalendarTokenInfo>();

export const hashToken = (token: string): Buffer => createHash("sha256").update(token, "utf8").digest();
export const isTokenFormat = (token: string): boolean => TOKEN_PATTERN.test(token);

/** Sekundengenau wie datetime2(0) */
const nowSeconds = () => new Date(Math.floor(Date.now() / 1000) * 1000);

export const calendarAvailable = (): boolean => ENV.testMode || schemaState.ready;

function requireStore(): void {
  if (!calendarAvailable()) throw new CalendarUnavailable("Das Kalender-Abo ist nicht verfügbar (Schema cmdb fehlt).");
}

/** Neuen Token erzeugen; ein bestehender der Person gilt danach nicht mehr. Liefert den Token (nur hier im Klartext). */
export async function createCalendarToken(owner: CalendarOwner): Promise<{ token: string; createdAt: string }> {
  requireStore();
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const hash = hashToken(token);
  const createdAt = nowSeconds();
  const groups = owner.groups.slice(0, 100);
  if (ENV.testMode) {
    memory.set(owner.username, { ...owner, groups, hash, createdAt: createdAt.toISOString(), lastUsedAt: null });
    return { token, createdAt: createdAt.toISOString() };
  }
  const tx = new sql.Transaction(await pool());
  await tx.begin();
  try {
    await new sql.Request(tx).input("u", sql.NVarChar(64), owner.username).query("DELETE FROM cmdb.CalendarToken WHERE Username = @u");
    await new sql.Request(tx)
      .input("u", sql.NVarChar(64), owner.username)
      .input("h", sql.VarBinary(32), hash)
      .input("d", sql.NVarChar(200), owner.displayName.slice(0, 200))
      .input("g", sql.NVarChar(sql.MAX), JSON.stringify(groups))
      .input("c", sql.DateTime2(0), createdAt)
      .query("INSERT INTO cmdb.CalendarToken (Username, TokenHash, DisplayName, Groups, CreatedAt) VALUES (@u, @h, @d, @g, @c)");
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw e;
  }
  return { token, createdAt: createdAt.toISOString() };
}

/** Hat die Person einen Token? Nur Zeitpunkte, nie Token oder Hash */
export async function calendarTokenInfo(username: string): Promise<CalendarTokenInfo | null> {
  requireStore();
  if (ENV.testMode) {
    const m = memory.get(username);
    return m ? { createdAt: m.createdAt, lastUsedAt: m.lastUsedAt } : null;
  }
  const r = await (await pool())
    .request()
    .input("u", sql.NVarChar(64), username)
    .query<{ CreatedAt: Date; LastUsedAt: Date | null }>("SELECT CreatedAt, LastUsedAt FROM cmdb.CalendarToken WHERE Username = @u");
  const row = r.recordset[0];
  return row ? { createdAt: row.CreatedAt.toISOString(), lastUsedAt: row.LastUsedAt ? row.LastUsedAt.toISOString() : null } : null;
}

/** Token der Person löschen (Widerruf, „Alle Sitzungen beenden“); true, wenn einer da war. Ohne Schema: false. */
export async function revokeCalendarToken(username: string): Promise<boolean> {
  if (ENV.testMode) return memory.delete(username);
  if (!schemaState.ready) return false;
  const r = await (await pool()).request().input("u", sql.NVarChar(64), username).query("DELETE FROM cmdb.CalendarToken WHERE Username = @u");
  return (r.rowsAffected[0] ?? 0) > 0;
}

/**
 * Person zum Token, sonst null (falsches Format, unbekannt, widerrufen, Schema fehlt). Gesucht wird über den Hash; der
 * Vergleich der Hashes zusätzlich in konstanter Zeit. Merkt sich den Zeitpunkt des Abrufs.
 */
export async function calendarOwner(token: string): Promise<CalendarOwner | null> {
  if (!isTokenFormat(token) || !calendarAvailable()) return null;
  const hash = hashToken(token);
  if (ENV.testMode) {
    for (const m of memory.values()) {
      if (timingSafeEqual(m.hash, hash)) {
        m.lastUsedAt = nowSeconds().toISOString();
        return { username: m.username, displayName: m.displayName, groups: [...m.groups] };
      }
    }
    return null;
  }
  const p = await pool();
  const r = await p
    .request()
    .input("h", sql.VarBinary(32), hash)
    .query<{ Username: string; DisplayName: string | null; Groups: string | null; TokenHash: Buffer }>(
      "SELECT Username, DisplayName, Groups, TokenHash FROM cmdb.CalendarToken WHERE TokenHash = @h",
    );
  const row = r.recordset[0];
  if (!row || row.TokenHash.length !== hash.length || !timingSafeEqual(row.TokenHash, hash)) return null;
  await p.request().input("u", sql.NVarChar(64), row.Username).query("UPDATE cmdb.CalendarToken SET LastUsedAt = SYSUTCDATETIME() WHERE Username = @u");
  let groups: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.Groups ?? "[]");
    if (Array.isArray(parsed)) groups = parsed.filter((g): g is string => typeof g === "string");
  } catch {
    groups = [];
  }
  return { username: row.Username, displayName: row.DisplayName ?? row.Username, groups };
}
