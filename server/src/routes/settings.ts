/** Verwaltung › Einstellungen (LDAP, Datenbank, SMTP) und Test-Mail, nur Admins */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CheckResult, SessionUser } from "@/lib/types";
import { initAdminStore } from "../admin";
import { dbCheck, resetPool } from "../db";
import { ENV } from "../env";
import { sendMail, smtpCheck } from "../mail";
import { candidate, resetSettings, saveSettings, settings, settingsMeta, settingsView, type AllSettings, type DbSettings, type LdapSettings, type Section, type SmtpSettings } from "../settings";
import { SETTINGS_SECTIONS, type SettingsResponse } from "@/lib/settings";
import { LoginError, ldapCheck } from "../ldap";
import { log } from "../log";
import { fail, json, readJson } from "./http";
import { testOutbox } from "./testState";

// ---------- Einstellungen (LDAP, Datenbank, SMTP), nur Admins ----------

export function settingsResponse(): SettingsResponse {
  return { sections: { ldap: settingsView("ldap"), db: settingsView("db"), smtp: settingsView("smtp") }, ...settingsMeta() };
}

/** Werte aus dem Formular prüfen und in die richtigen Typen bringen; Passwort getrennt */
function settingsInput(section: Section, body: Record<string, unknown>): { values: Record<string, string | number>; password?: string } {
  const def = SETTINGS_SECTIONS.find((s) => s.id === section)!;
  const raw = body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
  const values: Record<string, string | number> = {};
  for (const f of def.fields) {
    const v = raw[f.key];
    const text = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
    if (f.required && !text) throw new LoginError(`${f.label} ist ein Pflichtfeld.`, 400);
    if (text.length > 255) throw new LoginError(`${f.label}: höchstens 255 Zeichen.`, 400);
    if (f.type === "number") {
      const n = Number(text);
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw new LoginError(`${f.label}: ungültige Zahl.`, 400);
      values[f.key] = n;
    } else if (f.type === "select") {
      if (!f.options?.some((o) => o.value === text)) throw new LoginError(`${f.label}: ungültige Auswahl.`, 400);
      values[f.key] = text;
    } else values[f.key] = text;
  }
  if (section === "ldap" && !/^ldaps?:\/\/[^\s/]+(:\d+)?\/?$/i.test(String(values.url))) throw new LoginError("Server-Adresse: ldaps://server:636 oder ldap://server:389.", 400);
  if (section === "smtp" && values.host && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(values.from))) throw new LoginError("Absenderadresse: gültige E-Mail-Adresse angeben.", 400);
  const password = body.password;
  if (password !== undefined && (typeof password !== "string" || password.length > 255)) throw new LoginError("Passwort: ungültiger Wert.", 400);
  return { values, password: def.password ? (password as string | undefined) : undefined };
}

/** Verbindungstest mit den angegebenen (noch nicht gespeicherten) Werten */
async function checkSettings(section: Section, next: AllSettings[Section]): Promise<CheckResult> {
  if (ENV.testMode) {
    if (section === "smtp" && !(next as SmtpSettings).host) return { ok: false, target: "(nicht eingerichtet)", error: "Kein SMTP-Server eingetragen." };
    return { ok: true, target: "Testmodus (keine Verbindung)", latencyMs: 0, detail: "Im Testmodus wird nur die Eingabe geprüft." };
  }
  if (section === "ldap") return ldapCheck(next as LdapSettings);
  if (section === "db") return dbCheck(next as DbSettings);
  return smtpCheck(next as SmtpSettings);
}

/**
 * POST …/<bereich>/test: nur prüfen. PUT …/<bereich>: prüfen und speichern (LDAP und Datenbank nur, wenn die
 * Verbindung klappt, sonst wären Anmeldung bzw. Daten weg). DELETE …/<bereich>: zurück auf die .env.
 */
export async function changeSettings(req: IncomingMessage, res: ServerResponse, path: string, method: string, user: SessionUser): Promise<void> {
  const section = path.split("/")[4] as Section;
  const def = SETTINGS_SECTIONS.find((s) => s.id === section)!;
  if (method === "DELETE") {
    resetSettings(section, user.username);
    if (section === "db") await resetPool();
    log(`Einstellungen ${def.title}: auf .env zurückgesetzt von ${user.username}`);
    return json(res, 200, settingsResponse());
  }
  const input = settingsInput(section, await readJson(req));
  const next = candidate(section, input.values as never, input.password);
  const check = await checkSettings(section, next);
  if (path.endsWith("/test")) return json(res, 200, check);
  if (method !== "PUT") return fail(res, 404, "Unbekannte Adresse.");
  if (def.testRequired && !check.ok) return json(res, 409, { error: `Nicht gespeichert, die Verbindung klappt nicht: ${check.error ?? "unbekannter Fehler"}`, check });
  saveSettings(section, next, user.username);
  if (section === "db") {
    await resetPool();
    void initAdminStore();
  }
  log(`Einstellungen ${def.title}: geändert von ${user.username}${input.password !== undefined ? " (Passwort neu gesetzt)" : ""}`);
  json(res, 200, { ...settingsResponse(), check });
}

export async function testMail(req: IncomingMessage, res: ServerResponse, user: SessionUser): Promise<void> {
  const body = await readJson(req);
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 255) return fail(res, 400, "Empfänger: gültige E-Mail-Adresse angeben.");
  const smtp = settings("smtp");
  if (!smtp.host) return fail(res, 409, "Kein SMTP-Server eingetragen.");
  try {
    if (ENV.testMode) testOutbox.push({ to, at: new Date().toISOString() });
    else await sendMail({ to, subject: "CMDB: Test-Mail", text: `Diese Test-Mail hat ${user.displayName} (${user.username}) in der CMDB-Verwaltung ausgelöst.\n\nDer Mailversand der CMDB funktioniert.` });
    log(`Test-Mail an ${to} von ${user.username}${ENV.testMode ? " (Testmodus, nicht gesendet)" : ""}`);
    json(res, 200, { sent: true, testMode: ENV.testMode });
  } catch (e) {
    fail(res, 502, `Senden fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
  }
}
