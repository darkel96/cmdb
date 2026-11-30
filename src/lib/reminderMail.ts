/**
 * Monatsmail „Auslaufende Kundensysteme“: Einstellungen, Zeitplan und Aufbau der Mail. Gemeinsam für Dienst (Versand)
 * und Frontend (Vorschau auf der Testseite), damit beide dieselbe Mail zeigen.
 */
import { AREAS, type AreaRow } from "./areas";
import { ARCHIVE_STATUS, EXPIRING_AREAS, EXPIRING_MONTHS, deDate, expiringWindow, inExpiringWindow, systemName, systemTag } from "./expiring";

/** Welche Woche im Monat: 1. bis 4. oder die letzte */
export type ReminderWeek = "1" | "2" | "3" | "4" | "last";

export interface ReminderConfig {
  enabled: boolean;
  /** 1 = Montag … 7 = Sonntag */
  weekday: number;
  week: ReminderWeek;
  /** Uhrzeit in Deutschland (Europe/Berlin), HH:MM */
  time: string;
  /** Empfänger, getrennt durch Semikolon, Komma oder Zeilenumbruch */
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  heading: string;
  subheading: string;
  /** Einleitung; Platzhalter {monate}, {anzahl}, {datum} */
  intro: string;
  linkText: string;
  /** Adresse der CMDB, z. B. https://cmdb.example.loc; der Link führt auf die Seite „Auslaufende Kundensysteme“ */
  baseUrl: string;
  /** Zusätzlich die Liste der Systeme in die Mail (Standard: nur der Link) */
  includeList: boolean;
  footer: string;
  /** Akzentfarbe (Überschrift, Button, Balken), #RRGGBB */
  color: string;
  /** Eigenes HTML statt der Standardgestaltung (Platzhalter siehe REMINDER_PLACEHOLDERS) */
  customHtml: boolean;
  html: string;
}

export const REMINDER_DEFAULT: ReminderConfig = {
  enabled: false,
  weekday: 1,
  week: "last",
  time: "07:00",
  to: "",
  cc: "",
  bcc: "",
  subject: "Auslaufende Kundensysteme",
  heading: "CMDB",
  subheading: "Auslaufende Kundensysteme",
  intro: "Bei diesen Kundensystemen endet der Support in den nächsten {monate} Monaten oder ist bereits abgelaufen.\nÜber den Link sehen Sie alle Systeme mit Kunde, Support-Ende und Status.",
  linkText: "Auslaufende Verträge anzeigen",
  baseUrl: "",
  includeList: false,
  footer: "Diese Mail verschickt die CMDB automatisch.",
  color: "#2563eb",
  customHtml: false,
  html: "",
};

/** Platzhalter im eigenen HTML; Texte kommen maskiert hinein, {liste} als fertige Tabelle */
export const REMINDER_PLACEHOLDERS: { key: string; label: string }[] = [
  { key: "link", label: "Adresse der Seite „Auslaufende Kundensysteme“" },
  { key: "linktext", label: "Linktext" },
  { key: "betreff", label: "Betreff" },
  { key: "ueberschrift", label: "Überschrift" },
  { key: "unterzeile", label: "Unterzeile" },
  { key: "text", label: "Text (Zeilenumbrüche als <br>)" },
  { key: "fusszeile", label: "Fußzeile" },
  { key: "farbe", label: "Farbe (#RRGGBB)" },
  { key: "zusammenfassung", label: "„98 offene Systeme, davon 12 mit abgelaufenem Support“" },
  { key: "liste", label: "Tabelle der auslaufenden Systeme" },
  { key: "anzahl", label: "Anzahl der Systeme" },
  { key: "monate", label: "Vorlauf in Monaten (9)" },
  { key: "datum", label: "Versandtag" },
];

/**
 * Vorlage für eigenes HTML, genau wie die Standardgestaltung: schlicht wie die bisherige Mail (kein eigener
 * Hintergrund, damit sie im hellen und dunklen Outlook passt), Button als Tabellenzelle (Outlook für Windows
 * ignoriert Innenabstände an Links), Vorschautext für die Posteingangsliste, Akzentbalken als Abschluss.
 */
export const REMINDER_TEMPLATE = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{betreff}</title>
</head>
<body style="margin:0;padding:0">
<!-- Vorschautext in der Posteingangsliste, in der Mail unsichtbar -->
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px">{zusammenfassung}</div>
<table role="presentation" width="720" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;border-collapse:collapse;font-family:'Segoe UI',Arial,Helvetica,sans-serif">
  <tr><td style="padding:4px 0 10px;border-bottom:1px solid #d1d5db">
    <span style="font-size:26px;line-height:34px;color:{farbe}">{ueberschrift}</span><span style="font-size:15px;color:{farbe}">&nbsp;|&nbsp;{unterzeile}</span>
  </td></tr>
  <tr><td style="padding:18px 0 4px;font-size:15px;line-height:23px">{text}</td></tr>
  <tr><td style="padding:8px 0 22px;font-size:14px;line-height:20px;color:#6b7280">{zusammenfassung}</td></tr>
  <tr><td style="padding:0 0 28px">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td bgcolor="{farbe}" style="background:{farbe};border-radius:4px">
        <a href="{link}" style="display:inline-block;padding:11px 22px;font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:4px">{linktext}</a>
      </td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="{farbe}" height="10" style="height:10px;line-height:10px;font-size:1px;background:{farbe}">&nbsp;</td></tr>
  <tr><td style="padding:12px 0 8px;font-size:12px;line-height:18px;color:#6b7280">{fusszeile}</td></tr>
</table>
</body>
</html>`;

export const REMINDER_WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
export const REMINDER_WEEKS: { value: ReminderWeek; label: string }[] = [
  { value: "1", label: "Ersten" },
  { value: "2", label: "Zweiten" },
  { value: "3", label: "Dritten" },
  { value: "4", label: "Vierten" },
  { value: "last", label: "Letzten" },
];

/** Pfad der Seite, auf die der Link in der Mail führt */
export const REMINDER_PAGE = "/auflistungen/auslaufend";
/** Höchstens so viele Zeilen in der Liste, der Rest steht hinter dem Link */
export const REMINDER_LIST_MAX = 150;

export interface ReminderState {
  lastSent?: { date: string; at: string; by: string; recipients: number; items: number };
  lastError?: { at: string; message: string };
}

export interface ReminderResponse {
  config: ReminderConfig;
  state: ReminderState;
  /** Nächster geplanter Versand als JJJJ-MM-TT HH:MM (Deutschland), ohne aktiven Versand leer */
  nextRun: string;
  smtpReady: boolean;
  testMode: boolean;
  changedBy?: string;
  changedAt?: string;
}

export interface ReminderPreview {
  subject: string;
  html: string;
  count: number;
}

const MAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;

/** Adressen aus einem Feld (Semikolon, Komma, Leerzeichen oder Zeilenumbruch) */
export const parseAddresses = (value: string) =>
  value
    .split(/[;,\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);

/** Eingaben prüfen und in die richtigen Typen bringen; wirft einen Hinweis als Text */
export function reminderInput(raw: unknown): ReminderConfig {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const str = (key: keyof ReminderConfig, label: string, max: number) => {
    const v = r[key];
    const text = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
    if (text.length > max) throw new Error(`${label}: höchstens ${max} Zeichen.`);
    return text;
  };
  const weekday = Number(r.weekday);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new Error("Wochentag: ungültige Auswahl.");
  const week = String(r.week) as ReminderWeek;
  if (!REMINDER_WEEKS.some((w) => w.value === week)) throw new Error("Woche: ungültige Auswahl.");
  const time = str("time", "Uhrzeit", 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Uhrzeit: als HH:MM angeben.");
  const config: ReminderConfig = {
    enabled: r.enabled === true,
    weekday,
    week,
    time,
    to: str("to", "An", 2000),
    cc: str("cc", "CC", 2000),
    bcc: str("bcc", "BCC", 2000),
    subject: str("subject", "Betreff", 200),
    heading: str("heading", "Überschrift", 200),
    subheading: str("subheading", "Unterzeile", 200),
    intro: str("intro", "Text", 2000),
    linkText: str("linkText", "Linktext", 200),
    baseUrl: str("baseUrl", "Adresse der CMDB", 255).replace(/\/+$/, ""),
    includeList: r.includeList === true,
    footer: str("footer", "Fußzeile", 1000),
    color: str("color", "Farbe", 7),
    customHtml: r.customHtml === true,
    html: typeof r.html === "string" ? r.html.replace(/\r\n/g, "\n") : "",
  };
  if (config.html.length > 100_000) throw new Error("Eigenes HTML: höchstens 100.000 Zeichen.");
  if (config.customHtml && !config.html.trim()) throw new Error("Eigenes HTML ist leer: Vorlage übernehmen oder Standardgestaltung wählen.");
  for (const [key, label] of [["to", "An"], ["cc", "CC"], ["bcc", "BCC"]] as const) {
    const list = parseAddresses(config[key]);
    const bad = list.find((a) => !MAIL.test(a) || a.length > 255);
    if (bad) throw new Error(`${label}: „${bad}“ ist keine gültige E-Mail-Adresse.`);
    if (list.length > 50) throw new Error(`${label}: höchstens 50 Adressen.`);
    config[key] = list.join("; ");
  }
  if (!config.subject) throw new Error("Betreff ist ein Pflichtfeld.");
  if (!/^#[0-9a-f]{6}$/i.test(config.color)) throw new Error("Farbe: als #RRGGBB angeben.");
  if (config.baseUrl && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(config.baseUrl)) throw new Error("Adresse der CMDB: mit http:// oder https:// angeben.");
  if (config.enabled && !parseAddresses(config.to).length) throw new Error("Für den automatischen Versand mindestens einen Empfänger unter „An“ eintragen.");
  return config;
}

// ---------- Zeitplan (immer in deutscher Zeit, unabhängig von der Zeitzone des Containers) ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** Datum und Uhrzeit in Deutschland */
export function berlinNow(now = new Date()): { date: string; time: string; year: number; month: number; day: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return { date: `${year}-${pad(month)}-${pad(day)}`, time: `${parts.hour}:${parts.minute}`, year, month, day };
}

/** Tag im Monat für „n-ter/letzter Wochentag“ (month 1–12) */
export function scheduledDay(year: number, month: number, weekday: number, week: ReminderWeek): number {
  const js = weekday % 7; // 0 = Sonntag wie Date.getUTCDay
  if (week === "last") {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastWeekday = new Date(Date.UTC(year, month - 1, last)).getUTCDay();
    return last - ((lastWeekday - js + 7) % 7);
  }
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((js - firstWeekday + 7) % 7) + (Number(week) - 1) * 7;
}

/** Heute ist Versandtag, die Uhrzeit ist erreicht und heute wurde noch nicht gesendet */
export function reminderDue(config: ReminderConfig, state: ReminderState, now = new Date()): boolean {
  if (!config.enabled) return false;
  const b = berlinNow(now);
  return b.day === scheduledDay(b.year, b.month, config.weekday, config.week) && b.time >= config.time && state.lastSent?.date !== b.date;
}

/** Nächster Versand als „JJJJ-MM-TT HH:MM“; heute zählt, solange noch nicht gesendet */
export function nextReminder(config: ReminderConfig, state: ReminderState, now = new Date()): string {
  if (!config.enabled) return "";
  const b = berlinNow(now);
  for (let i = 0; i < 3; i++) {
    const year = b.year + Math.floor((b.month - 1 + i) / 12);
    const month = ((b.month - 1 + i) % 12) + 1;
    const day = scheduledDay(year, month, config.weekday, config.week);
    const date = `${year}-${pad(month)}-${pad(day)}`;
    if (date > b.date || (date === b.date && state.lastSent?.date !== b.date)) return `${date} ${config.time}`;
  }
  return "";
}

// ---------- Inhalt ----------

export interface ReminderItem {
  customer: string;
  area: string;
  id: number;
  name: string;
  tag: string;
  supportUntil: string;
  eol: boolean;
  status: string;
}

/** Offene auslaufende Systeme wie auf der Seite „Auslaufende Kundensysteme“ (ohne Archiv), nach Support-Ende */
export function reminderItems(rowsByArea: Record<string, AreaRow[]>, now = new Date()): ReminderItem[] {
  const window = expiringWindow(now);
  const items: ReminderItem[] = [];
  for (const areaId of EXPIRING_AREAS) {
    const area = AREAS[areaId];
    for (const row of rowsByArea[areaId] ?? []) {
      const supportUntil = String(row.supportUntil ?? "");
      const status = String(row.status ?? "").trim();
      if (!inExpiringWindow(supportUntil, window) || ARCHIVE_STATUS.includes(status)) continue;
      items.push({
        customer: String(row.company ?? "").trim(),
        area: area.plural ?? area.title.replace(/^Übersicht /, ""),
        id: row.id,
        name: systemName(row),
        tag: systemTag(row),
        supportUntil,
        eol: String(row.eol ?? "").toLowerCase() === "ja",
        status,
      });
    }
  }
  return items.sort((a, b) => a.supportUntil.localeCompare(b.supportUntil) || a.customer.localeCompare(b.customer, "de") || a.id - b.id);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Platzhalter ersetzen */
export function fillPlaceholders(text: string, count: number, now = new Date()): string {
  return text
    .replace(/\{monate\}/g, String(EXPIRING_MONTHS))
    .replace(/\{anzahl\}/g, String(count))
    .replace(/\{datum\}/g, deDate(berlinNow(now).date));
}

/** Tabelle der Systeme (höchstens REMINDER_LIST_MAX Zeilen), leer ohne Systeme */
function listHtml(items: ReminderItem[], color: string, font: string): string {
  if (!items.length) return `<p style="margin:0;font-size:14px;color:#6b7280;${font}">Zurzeit laufen keine Systeme aus.</p>`;
  const shown = items.slice(0, REMINDER_LIST_MAX);
  const cell = `padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;vertical-align:top;${font}`;
  const head = `padding:6px 8px;border-bottom:2px solid ${color};font-size:12px;text-align:left;color:#6b7280;${font}`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
<tr><th style="${head}">Kunde</th><th style="${head}">Bereich</th><th style="${head}">Bezeichnung</th><th style="${head}">Servicetag / Lizenz</th><th style="${head}white-space:nowrap">Support bis</th><th style="${head}">Status</th></tr>
${shown
  .map(
    (i) =>
      `<tr><td style="${cell}">${esc(i.customer)}</td><td style="${cell}">${esc(i.area)}</td><td style="${cell}">${esc(i.name)}</td><td style="${cell}">${esc(i.tag)}</td><td style="${cell}white-space:nowrap">${esc(deDate(i.supportUntil))}${i.eol ? ' <span style="color:#dc2626;font-weight:600">EOL</span>' : ""}</td><td style="${cell}">${esc(i.status || "offen")}</td></tr>`,
  )
  .join("\n")}
</table>${items.length > shown.length ? `<p style="margin:8px 0 0;font-size:13px;color:#6b7280;${font}">… und ${items.length - shown.length} weitere Systeme in der CMDB.</p>` : ""}`;
}

/** Kurzfassung, z. B. „98 offene Systeme, davon 12 mit abgelaufenem Support“ */
export function reminderSummary(items: ReminderItem[], now = new Date()): string {
  if (!items.length) return "Zurzeit laufen keine Systeme aus.";
  const today = berlinNow(now).date;
  const expired = items.filter((i) => i.supportUntil < today).length;
  return `${items.length} ${items.length === 1 ? "offenes System" : "offene Systeme"}${expired ? `, davon ${expired} mit abgelaufenem Support` : ""}`;
}

/** Fehlt im eigenen HTML der Link? (Hinweis in der Verwaltung, kein Fehler) */
export const customHtmlWarnings = (config: ReminderConfig): string[] =>
  config.customHtml ? [...(config.html.includes("{link}") ? [] : ["Im eigenen HTML fehlt {link}: die Mail führt dann nicht auf die auslaufenden Systeme."])] : [];

/** Betreff, HTML (Tabellen-Layout mit Inline-Styles, wie es Outlook braucht) und Textfassung */
export function buildReminderMail(config: ReminderConfig, items: ReminderItem[], now = new Date()): { subject: string; html: string; text: string } {
  const fill = (s: string) => fillPlaceholders(s, items.length, now);
  const link = config.baseUrl ? `${config.baseUrl}${REMINDER_PAGE}` : "";
  const color = /^#[0-9a-f]{6}$/i.test(config.color) ? config.color : REMINDER_DEFAULT.color;
  const subject = fill(config.subject);
  const font = "font-family:'Segoe UI',Arial,Helvetica,sans-serif;";
  const paragraphs = (s: string) => esc(fill(s)).replace(/\n/g, "<br>");
  const shown = items.slice(0, REMINDER_LIST_MAX);

  let html: string;
  if (config.customHtml) {
    // Eigenes HTML: nur die bekannten Platzhalter ersetzen, Werte maskiert
    const values: Record<string, string> = {
      link: esc(link),
      linktext: esc(fill(config.linkText) || link),
      betreff: esc(subject),
      ueberschrift: esc(fill(config.heading)),
      unterzeile: esc(fill(config.subheading)),
      text: paragraphs(config.intro),
      fusszeile: paragraphs(config.footer),
      farbe: color,
      zusammenfassung: esc(reminderSummary(items, now)),
      liste: listHtml(items, color, font),
      anzahl: String(items.length),
      monate: String(EXPIRING_MONTHS),
      datum: deDate(berlinNow(now).date),
    };
    html = config.html.replace(/\{([a-z]+)\}/g, (all, key: string) => values[key] ?? all);
  } else {
    // Standard: wie die Vorlage, Unterzeile, Button und Liste nur, wenn vorhanden
    const summary = esc(reminderSummary(items, now));
    html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px">${summary}</div>
<table role="presentation" width="720" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;border-collapse:collapse;${font}">
<tr><td style="padding:4px 0 10px;border-bottom:1px solid #d1d5db;${font}"><span style="font-size:26px;line-height:34px;color:${color}">${esc(fill(config.heading))}</span>${config.subheading ? `<span style="font-size:15px;color:${color}">&nbsp;|&nbsp;${esc(fill(config.subheading))}</span>` : ""}</td></tr>
<tr><td style="padding:18px 0 4px;font-size:15px;line-height:23px;${font}">${paragraphs(config.intro)}</td></tr>
<tr><td style="padding:8px 0 22px;font-size:14px;line-height:20px;color:#6b7280;${font}">${summary}</td></tr>
${link ? `<tr><td style="padding:0 0 28px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${color}" style="background:${color};border-radius:4px"><a href="${esc(link)}" style="display:inline-block;padding:11px 22px;font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:4px;${font}">${esc(fill(config.linkText) || link)}</a></td></tr></table></td></tr>` : ""}
${config.includeList ? `<tr><td style="padding:0 0 24px">${listHtml(items, color, font)}</td></tr>` : ""}
<tr><td bgcolor="${color}" height="10" style="height:10px;line-height:10px;font-size:1px;background:${color}">&nbsp;</td></tr>
${config.footer ? `<tr><td style="padding:12px 0 8px;font-size:12px;line-height:18px;color:#6b7280;${font}">${paragraphs(config.footer)}</td></tr>` : ""}
</table>
</body></html>`;
  }

  // Textfassung für Mailprogramme ohne HTML: aus den Feldern, Liste wie im HTML (eigenes HTML: wenn {liste} vorkommt)
  const withList = config.customHtml ? config.html.includes("{liste}") : config.includeList;
  const text = [
    [fill(config.heading), fill(config.subheading)].filter(Boolean).join(" | "),
    "",
    fill(config.intro),
    reminderSummary(items, now),
    link ? `\n${fill(config.linkText) || "Link"}: ${link}` : "",
    withList && items.length
      ? `\n${shown.map((i) => `- ${deDate(i.supportUntil)}${i.eol ? " (EOL)" : ""}  ${i.customer} · ${i.area} · ${[i.name, i.tag].filter(Boolean).join(" · ")}${i.status ? ` · ${i.status}` : ""}`).join("\n")}${items.length > shown.length ? `\n… und ${items.length - shown.length} weitere` : ""}`
      : "",
    config.footer ? `\n${fill(config.footer)}` : "",
  ]
    .filter((x) => x !== "")
    .join("\n");

  return { subject, html, text };
}
