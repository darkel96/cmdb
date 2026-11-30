/**
 * Monatsmail „Auslaufende Kundensysteme“: Einstellungen und Versandstand liegen in einer eigenen Datei auf dem
 * Daten-Volume (wie die übrigen Einstellungen der Verwaltung). Ein Zeitgeber prüft jede Minute, ob Versandtag und
 * Uhrzeit erreicht sind (deutsche Zeit), und sendet einmal pro Tag. Klappt das Senden nicht, versucht er es nach
 * 30 Minuten erneut, höchstens dreimal am Tag.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AreaRow } from "@/lib/areas";
import { EXPIRING_AREAS } from "@/lib/expiring";
import { REMINDER_DEFAULT, berlinNow, buildReminderMail, parseAddresses, reminderDue, reminderItems, type ReminderConfig, type ReminderItem, type ReminderState } from "@/lib/reminderMail";
import { ENV } from "./env";
import { log } from "./log";
import { sendMail } from "./mail";
import { settings } from "./settings";

interface Stored {
  config: ReminderConfig;
  state: ReminderState;
  changedBy?: string;
  changedAt?: string;
}

const file = () => join(ENV.dataDir, "monatsmail.json");
let stored: Stored | undefined;

export function reminderStore(): Stored {
  if (stored) return stored;
  stored = { config: { ...REMINDER_DEFAULT }, state: {} };
  // Testmodus: nur im Speicher
  if (!ENV.testMode && existsSync(file())) {
    try {
      const raw = JSON.parse(readFileSync(file(), "utf8")) as Partial<Stored>;
      stored = { ...raw, config: { ...REMINDER_DEFAULT, ...raw.config }, state: raw.state ?? {} };
    } catch (e) {
      log(`Monatsmail: ${file()} nicht lesbar, es gelten die Vorgaben (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return stored;
}

function persist(): void {
  if (ENV.testMode || !stored) return;
  mkdirSync(ENV.dataDir, { recursive: true });
  const tmp = `${file()}.neu`;
  writeFileSync(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
  renameSync(tmp, file());
}

export function saveReminderConfig(config: ReminderConfig, by: string): void {
  const s = reminderStore();
  s.config = config;
  s.changedBy = by;
  s.changedAt = new Date().toISOString();
  persist();
}

/** Liefert die Zeilen eines Bereichs (aus der Datenbank oder im Testmodus aus den erfundenen Daten) */
export type RowLoader = (areaId: string) => Promise<AreaRow[]>;

/** Auslaufende Systeme aller Bereiche; ein Bereich ohne Leserecht in der Datenbank fehlt dann nur */
export async function loadReminderItems(load: RowLoader): Promise<ReminderItem[]> {
  const rows: Record<string, AreaRow[]> = {};
  for (const id of EXPIRING_AREAS) {
    try {
      rows[id] = await load(id);
    } catch (e) {
      log(`Monatsmail: Bereich ${id} nicht lesbar (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return reminderItems(rows);
}

// Testmodus: „gesendete“ Mails nur im Speicher
export const reminderOutbox: { to: string[]; cc: string[]; bcc: string[]; subject: string; items: number; at: string }[] = [];

/** Mail bauen und senden; ohne `onlyTo` an die eingetragenen Empfänger (An, CC, BCC) */
export async function sendReminder(config: ReminderConfig, load: RowLoader, onlyTo?: string): Promise<{ recipients: number; items: number }> {
  const to = onlyTo ? [onlyTo] : parseAddresses(config.to);
  const cc = onlyTo ? [] : parseAddresses(config.cc);
  const bcc = onlyTo ? [] : parseAddresses(config.bcc);
  if (!to.length) throw new Error("Kein Empfänger unter „An“ eingetragen.");
  if (!settings("smtp").host && !ENV.testMode) throw new Error("Kein SMTP-Server eingetragen (Verwaltung › Status).");
  const items = await loadReminderItems(load);
  const mail = buildReminderMail(config, items);
  const subject = onlyTo ? `[Test] ${mail.subject}` : mail.subject;
  if (ENV.testMode) reminderOutbox.push({ to, cc, bcc, subject, items: items.length, at: new Date().toISOString() });
  else await sendMail({ to, cc, bcc, subject, text: mail.text, html: mail.html });
  return { recipients: to.length + cc.length + bcc.length, items: items.length };
}

/** Versand festhalten (auch „Jetzt senden“), damit der Zeitgeber am selben Tag nicht noch einmal sendet */
export function recordReminderSent(by: string, result: { recipients: number; items: number }): void {
  const s = reminderStore();
  s.state = { lastSent: { date: berlinNow().date, at: new Date().toISOString(), by, ...result } };
  persist();
}

const RETRY_MS = 30 * 60_000;
const MAX_ATTEMPTS = 3;
let attempts = { date: "", count: 0 };
let running = false;

async function tick(load: RowLoader): Promise<void> {
  const s = reminderStore();
  if (running || !reminderDue(s.config, s.state)) return;
  const today = berlinNow().date;
  if (attempts.date !== today) attempts = { date: today, count: 0 };
  const lastError = s.state.lastError ? Date.parse(s.state.lastError.at) : 0;
  if (attempts.count >= MAX_ATTEMPTS || Date.now() - lastError < RETRY_MS) return;
  running = true;
  attempts.count++;
  try {
    const result = await sendReminder(s.config, load);
    recordReminderSent("Zeitplan", result);
    log(`Monatsmail gesendet an ${result.recipients} Empfänger, ${result.items} auslaufende Systeme`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    s.state = { ...s.state, lastError: { at: new Date().toISOString(), message } };
    persist();
    log(`Monatsmail: Senden fehlgeschlagen (Versuch ${attempts.count} von ${MAX_ATTEMPTS}): ${message}`);
  } finally {
    running = false;
  }
}

/** Zeitgeber starten (einmal beim Start des Dienstes) */
export function startReminderScheduler(load: RowLoader): void {
  const s = reminderStore();
  if (s.config.enabled) log(`Monatsmail aktiv: ${s.config.week === "last" ? "letzter" : `${s.config.week}.`} Wochentag ${s.config.weekday} im Monat, ${s.config.time} Uhr`);
  setInterval(() => void tick(load), 60_000).unref();
}
