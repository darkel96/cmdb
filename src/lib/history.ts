/** Änderungsverlauf je Eintrag und über alle Bereiche (gemeinsam für Dienst und Frontend) */
import { addDays, berlinDayStart, berlinToday, isIsoDay } from "./berlinDate";

export type HistoryAction = "angelegt" | "geändert" | "gelöscht" | "status" | "dokument";

export interface HistoryChange {
  label: string;
  old?: string;
  new?: string;
  /** Passwort o. Ä.: nur „geändert“, nie der Wert */
  secret?: boolean;
}

/** Zum Speichern: Passwörter o. Ä. nie mit Wert, nur „geändert“ */
export const safeChanges = (changes: HistoryChange[]): HistoryChange[] => changes.map((c) => (c.secret ? { label: c.label, secret: true } : c));

/** Leere Änderungslisten bei „geändert“ und „status“ werden nicht aufgezeichnet */
export const worthRecording = (action: HistoryAction, changes: HistoryChange[]): boolean => changes.length > 0 || (action !== "geändert" && action !== "status");

export interface HistoryEntry {
  id: number;
  at: string;
  username: string;
  action: HistoryAction;
  changes: HistoryChange[];
}

export interface HistoryResponse {
  items: HistoryEntry[];
  /** false, wenn der Verlauf (noch) nicht verfügbar ist, z. B. Schema cmdb fehlt */
  available: boolean;
}

// ---------- Globaler Änderungsverlauf (Auflistungen › Änderungsverlauf) ----------

export const HISTORY_ACTIONS: HistoryAction[] = ["angelegt", "geändert", "gelöscht", "status", "dokument"];
/** Standard-Zeitraum: die letzten 30 Tage bis heute */
export const HISTORY_DEFAULT_DAYS = 30;
/** Einträge je Seite (Standard) und höchstens je Abfrage */
export const HISTORY_PAGE_SIZE = 100;
export const HISTORY_MAX_LIMIT = 500;
/** Freitext höchstens so lang */
export const HISTORY_QUERY_MAX = 100;

/** Eintrag im globalen Verlauf: dazu Bereich und Nummer des Eintrags, Name (Kunde bzw. Bezeichnung des Systems) */
export interface GlobalHistoryEntry extends HistoryEntry {
  area: string;
  itemId: number;
  itemName?: string;
  /** Systeme: Kunde des Eintrags */
  itemCompany?: string;
}

export interface HistoryFilter {
  /** JJJJ-MM-TT, Tage in Deutschland, beide eingeschlossen */
  from: string;
  to: string;
  /** Anmeldename; leer = alle */
  user: string;
  /** Bereich (server, oracle, …) oder „kunden“; leer = alle mit Leserecht */
  area: string;
  action: HistoryAction | "";
  /** Freitext in Person, Bereich, Nummer, Feld, alt und neu */
  q: string;
  offset: number;
  limit: number;
}

export interface GlobalHistoryResponse {
  items: GlobalHistoryEntry[];
  /** Anzahl aller Treffer (für das Blättern) */
  total: number;
  filter: HistoryFilter;
  /** Personen mit Einträgen im Zeitraum (in Bereichen mit Leserecht), für die Auswahl */
  users: string[];
  /** Bereiche mit Leserecht, die der Verlauf zeigt */
  areas: string[];
  /** false, wenn der Verlauf (noch) nicht verfügbar ist, z. B. Schema cmdb fehlt oder Testseite */
  available: boolean;
}

type Params = Record<string, string | null | undefined>;

/** Ganze Zahl aus einem Parameter, sonst der Vorgabewert */
function int(value: string | null | undefined, fallback: number): number | null {
  if (value === null || value === undefined || value === "") return fallback;
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

/** Filter aus den Parametern der Anfrage, mit Vorgaben; Fehlermeldung bei ungültigen Werten */
export function parseHistoryFilter(params: Params, now = new Date()): { filter: HistoryFilter } | { error: string } {
  const today = berlinToday(now);
  const to = (params.to ?? "").trim() || today;
  const from = (params.from ?? "").trim() || addDays(to, -HISTORY_DEFAULT_DAYS);
  if (!isIsoDay(from) || !isIsoDay(to)) return { error: "Zeitraum: Datum bitte als JJJJ-MM-TT angeben." };
  if (from > to) return { error: "Zeitraum: „von“ liegt nach „bis“." };
  const user = (params.user ?? "").trim().toLowerCase();
  if (user.length > 64) return { error: "Person: Anmeldename zu lang." };
  const area = (params.area ?? "").trim();
  if (area && !/^[a-z][a-z-]{0,49}$/.test(area)) return { error: "Unbekannter Bereich." };
  const action = (params.action ?? "").trim();
  if (action && !HISTORY_ACTIONS.includes(action as HistoryAction)) return { error: "Unbekannte Aktion." };
  const q = (params.q ?? "").replace(/\s+/g, " ").trim();
  if (q.length > HISTORY_QUERY_MAX) return { error: `Der Suchbegriff ist zu lang (höchstens ${HISTORY_QUERY_MAX} Zeichen).` };
  const offset = int(params.offset, 0);
  const limit = int(params.limit, HISTORY_PAGE_SIZE);
  if (offset === null || limit === null || limit < 1) return { error: "Ungültige Seite." };
  return { filter: { from, to, user, area, action: action as HistoryAction | "", q, offset, limit: Math.min(limit, HISTORY_MAX_LIMIT) } };
}

/** Parameter für GET /api/history/all (nur gesetzte Werte) */
export function historyQuery(filter: Partial<HistoryFilter>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) if (value !== undefined && value !== "" && !(key === "offset" && value === 0)) params.set(key, String(value));
  const s = params.toString();
  return s ? `?${s}` : "";
}

/** Zeitraum als Zeitpunkte: [Beginn von „von“, Beginn des Tages nach „bis“) */
export function historyRange(filter: Pick<HistoryFilter, "from" | "to">): { start: Date; end: Date } {
  return { start: berlinDayStart(filter.from), end: berlinDayStart(addDays(filter.to, 1)) };
}

const lower = (s: string) => s.toLocaleLowerCase("de");

/** Passt der Eintrag zu Person, Bereich, Aktion und Freitext? (Zeitraum und Leserecht prüft der Aufrufer) */
export function matchesHistoryFilter(entry: GlobalHistoryEntry, filter: Pick<HistoryFilter, "user" | "area" | "action" | "q">): boolean {
  if (filter.user && entry.username !== filter.user) return false;
  if (filter.area && entry.area !== filter.area) return false;
  if (filter.action && entry.action !== filter.action) return false;
  if (!filter.q) return true;
  const q = lower(filter.q);
  const texts = [entry.username, entry.area, String(entry.itemId), ...entry.changes.flatMap((c) => [c.label, c.secret ? "" : (c.old ?? ""), c.secret ? "" : (c.new ?? "")])];
  return texts.some((t) => lower(t).includes(q));
}

/** Im Speicher (Testmodus, Testseite): Zeitraum, Leserecht und Filter, neueste zuerst, eine Seite */
export function filterHistory(
  entries: GlobalHistoryEntry[],
  filter: HistoryFilter,
  readable: string[],
): { items: GlobalHistoryEntry[]; total: number; users: string[] } {
  const { start, end } = historyRange(filter);
  const inRange = entries.filter((e) => readable.includes(e.area) && Date.parse(e.at) >= start.getTime() && Date.parse(e.at) < end.getTime());
  const hits = inRange.filter((e) => matchesHistoryFilter(e, filter)).sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
  return {
    items: hits.slice(filter.offset, filter.offset + filter.limit),
    total: hits.length,
    users: [...new Set(inRange.map((e) => e.username))].sort((a, b) => a.localeCompare(b, "de")),
  };
}
