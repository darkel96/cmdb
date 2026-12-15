/**
 * Kalender-Abo „Auslaufender Support“ (iCalendar, RFC 5545): ein ganztägiger Termin je Support-Ende aus den Bereichen
 * der Seite „Auslaufende Kundensysteme“. Gemeinsam für Dienst (Feed) und Frontend (Vorschau auf der Testseite).
 */
import { AREAS, type AreaRow } from "./areas";
import { addDays, berlinToday, isIsoDay } from "./berlinDate";
import { ARCHIVE_STATUS, EXPIRING_AREAS, deDate, systemName } from "./expiring";

/** Zeitraum des Feeds: Support-Ende von heute − 30 bis heute + 365 Tage */
export const CALENDAR_PAST_DAYS = 30;
export const CALENDAR_FUTURE_DAYS = 365;
/** Adresse des Feeds; der Token steht als Parameter dahinter (nicht im Pfad, der im Protokoll steht) */
export const CALENDAR_FEED_PATH = "/api/calendar.ics";
export const CALENDAR_NAME = "CMDB – Auslaufender Support";

export interface CalendarEvent {
  /** Stabil je Eintrag und Datum: Bereich, Nummer, Support-Ende */
  uid: string;
  /** Ganztägig, JJJJ-MM-TT */
  date: string;
  summary: string;
  description: string;
  /** Link zur Detailansicht, leer ohne Basis-Adresse */
  url: string;
}

/** Status des Kalender-Abos der angemeldeten Person (GET /api/calendar/token) */
export interface CalendarTokenStatus {
  exists: boolean;
  createdAt?: string;
  lastUsedAt?: string | null;
  /** false: kein echter Feed (Testseite oder Schema cmdb fehlt); `reason` sagt warum */
  available: boolean;
  reason?: string;
}

/** Antwort beim Erzeugen: die Abo-Adresse steht nur hier, danach nie wieder */
export interface CalendarTokenCreated {
  url: string;
  createdAt: string;
}

/** TEXT-Werte maskieren: Backslash, Semikolon, Komma, Zeilenumbruch (RFC 5545, 3.3.11) */
export function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/**
 * Zeile falten (RFC 5545, 3.1): höchstens 75 Oktetts je Zeile ohne CRLF; Folgezeilen beginnen mit einem Leerzeichen,
 * das mitzählt. Getrennt wird nur zwischen Zeichen, nie mitten in einer UTF-8-Folge.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      out.push(current);
      current = " ";
      bytes = 1;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n");
}

const compact = (day: string) => day.replace(/-/g, "");
/** UTC-Zeitstempel JJJJMMTTThhmmssZ */
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Termine aus den Zeilen je Bereich: Support-Ende im Zeitraum, nicht im Archiv (Verlängert, Abgeschlossen) */
export function calendarEvents(rowsByArea: Record<string, AreaRow[]>, options: { baseUrl?: string; now?: Date } = {}): CalendarEvent[] {
  const today = berlinToday(options.now);
  const from = addDays(today, -CALENDAR_PAST_DAYS);
  const to = addDays(today, CALENDAR_FUTURE_DAYS);
  const base = (options.baseUrl ?? "").replace(/[\r\n]/g, "").replace(/\/+$/, "");
  const events: CalendarEvent[] = [];
  for (const areaId of EXPIRING_AREAS) {
    const area = AREAS[areaId];
    if (!area) continue;
    for (const row of rowsByArea[areaId] ?? []) {
      const date = String(row.supportUntil ?? "").trim();
      const status = String(row.status ?? "").trim();
      if (!isIsoDay(date) || date < from || date > to || ARCHIVE_STATUS.includes(status)) continue;
      const customer = String(row.company ?? "").trim();
      const name = systemName(row) || String(row.id);
      const url = base ? `${base}/bereich/${areaId}/${row.id}` : "";
      // Bewusst ohne Kennung (Lizenzschlüssel, IP-Adressen) und ohne Passwörter: der Kalender liegt oft bei Dritten
      const description = [
        customer && `Kunde: ${customer}`,
        `Bereich: ${area.plural ?? area.singular}`,
        `Bezeichnung: ${name}`,
        `Support bis: ${deDate(date)}`,
        String(row.eol ?? "").toLowerCase() === "ja" && "EOL: Ja",
        status && `Status: ${status}`,
        url && `CMDB: ${url}`,
      ]
        .filter(Boolean)
        .join("\n");
      events.push({
        uid: `${areaId}-${row.id}-${compact(date)}@cmdb`,
        date,
        summary: `Support endet: ${area.singular} ${name}${customer ? ` (${customer})` : ""}`,
        description,
        url,
      });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.uid.localeCompare(b.uid));
}

/** Kalender als Text: gefaltete Zeilen mit CRLF, auch am Ende */
export function buildIcs(events: CalendarEvent[], now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CMDB//Auslaufender Support//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(CALENDAR_NAME)}`,
    `X-WR-CALDESC:${escapeText(`Support-Ende der Kundensysteme (${CALENDAR_PAST_DAYS} Tage zurück bis ${CALENDAR_FUTURE_DAYS} Tage voraus)`)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];
  const dtstamp = stamp(now);
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compact(e.date)}`,
      `DTEND;VALUE=DATE:${compact(addDays(e.date, 1))}`,
      `SUMMARY:${escapeText(e.summary)}`,
      `DESCRIPTION:${escapeText(e.description)}`,
      ...(e.url ? [`URL:${e.url}`] : []),
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
