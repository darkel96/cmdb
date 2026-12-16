/**
 * Globale Suche über Kunden und Bereiche (gemeinsam für Dienst, Testmodus und Testseite).
 * Durchsucht werden nur die Textfelder, die auch in der Übersicht stehen: keine Felder nur beim Öffnen (detailOnly),
 * keine Datumsfelder und nie das Passwort eines Bereichs (steht nicht in fields). Groß/Kleinschreibung egal,
 * der Suchbegriff gilt als zusammenhängender Text.
 */
import type { Area, AreaField, AreaRow } from "./areas";
import { systemName } from "./expiring";
import type { Customer } from "./types";

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 100;
/** Höchstens so viele Treffer je Bereich (und bei den Kunden) */
export const SEARCH_PER_AREA = 20;
/** Höchstens so viele Treffer insgesamt */
export const SEARCH_TOTAL = 200;

export interface SearchMatch {
  /** Feld (key) und Beschriftung, z. B. „Hostname“ */
  key: string;
  label: string;
  value: string;
}

export interface SearchHit {
  id: number;
  /** Bezeichnung wie bei den auslaufenden Systemen (Modell, Lizenztyp, Hostname …) */
  name: string;
  company: string;
  matches: SearchMatch[];
}

export interface SearchAreaResult {
  /** Bereich (/bereich/<id>) */
  id: string;
  items: SearchHit[];
  /** Treffer insgesamt im Bereich (items ist begrenzt) */
  total: number;
}

export interface SearchResponse {
  query: string;
  source: "test" | "db";
  /** null: kein Leserecht für Kunden */
  customers: { items: Customer[]; total: number } | null;
  /** Nur Bereiche mit Leserecht und mindestens einem Treffer */
  areas: SearchAreaResult[];
  /** Bereiche, die nicht gelesen werden konnten (Meldung je Bereich) */
  errors: Record<string, string>;
  /** true: wegen der Obergrenze nicht alle Treffer geliefert */
  truncated: boolean;
}

/** Suchbegriff aufbereiten: Leerzeichen am Rand weg, mehrere Leerzeichen zu einem */
export function normalizeQuery(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Fehlermeldung für einen ungültigen Suchbegriff, sonst null */
export function queryError(query: string): string | null {
  if (query.length < SEARCH_MIN) return `Bitte mindestens ${SEARCH_MIN} Zeichen eingeben.`;
  if (query.length > SEARCH_MAX) return `Der Suchbegriff ist zu lang (höchstens ${SEARCH_MAX} Zeichen).`;
  return null;
}

const lower = (s: string) => s.toLocaleLowerCase("de");

/**
 * Muster für SQL `LIKE … ESCAPE '\'`: Platzhalter (% _ [) und das Escape-Zeichen selbst werden maskiert,
 * damit die Eingabe nur als Text gilt. Klein geschrieben (verglichen wird mit LOWER der Spalte).
 */
export function likePattern(query: string): string {
  return `%${lower(query).replace(/[\\%_[]/g, (c) => `\\${c}`)}%`;
}

/** Felder, die die Suche durchsucht: in der Übersicht sichtbar, kein Datum */
export function searchFields(area: Area): AreaField[] {
  return area.fields.filter((f) => !f.detailOnly && !f.date);
}

/** Reine Zahl (z. B. „120303“): die Suche findet auch den Eintrag mit genau dieser ID, sonst null */
export function idQuery(query: string): number | null {
  return /^\d{1,9}$/.test(query) ? Number(query) : null;
}

/** Felder eines Eintrags, in denen der Suchbegriff vorkommt; bei einer Zahl zuerst die passende ID */
export function matchRow(area: Area, row: AreaRow, query: string): SearchMatch[] {
  const q = lower(query);
  const fields = searchFields(area)
    .map((f) => ({ key: f.key, label: f.label, value: String(row[f.key] ?? "").trim() }))
    .filter((m) => m.value && lower(m.value).includes(q));
  return idQuery(query) === row.id ? [{ key: "id", label: "ID", value: String(row.id) }, ...fields] : fields;
}

export function hitOf(area: Area, row: AreaRow, matches: SearchMatch[]): SearchHit {
  return { id: row.id, name: systemName(row) || `${area.singular} ${row.id}`, company: String(row.company ?? "").trim(), matches };
}

/** Treffer eines Bereichs aus allen Einträgen (Testmodus, Testseite) */
export function searchAreaRows(area: Area, rows: AreaRow[], query: string, limit = SEARCH_PER_AREA): SearchAreaResult {
  const id = idQuery(query);
  const hits = rows.flatMap((row) => {
    const matches = matchRow(area, row, query);
    return matches.length ? [hitOf(area, row, matches)] : [];
  });
  // Treffer über die ID zuerst, wie im Dienst
  if (id !== null) hits.sort((a, b) => Number(b.id === id) - Number(a.id === id));
  return { id: area.id, items: hits.slice(0, Math.max(0, limit)), total: hits.length };
}

/** Kunden nach Name, Ort oder genau der ID */
export function searchCustomers(customers: Customer[], query: string, limit = SEARCH_PER_AREA): { items: Customer[]; total: number } {
  const q = lower(query);
  const id = idQuery(query);
  const hits = customers.filter((c) => c.id === id || lower(c.name).includes(q) || lower(c.city ?? "").includes(q));
  if (id !== null) hits.sort((a, b) => Number(b.id === id) - Number(a.id === id));
  return { items: hits.slice(0, Math.max(0, limit)), total: hits.length };
}

/**
 * Ergebnis zusammenstellen: je Bereich höchstens SEARCH_PER_AREA, insgesamt höchstens SEARCH_TOTAL Treffer
 * (Kunden zuerst, dann die Bereiche in fester Reihenfolge). Bereiche ohne Treffer fallen weg.
 */
export function limitResults(
  customers: { items: Customer[]; total: number } | null,
  areas: SearchAreaResult[],
): { customers: { items: Customer[]; total: number } | null; areas: SearchAreaResult[]; truncated: boolean } {
  let left = SEARCH_TOTAL;
  let truncated = false;
  const take = <T,>(items: T[], total: number): T[] => {
    const n = Math.min(items.length, SEARCH_PER_AREA, left);
    if (n < total) truncated = true;
    left -= n;
    return items.slice(0, n);
  };
  const c = customers ? { items: take(customers.items, customers.total), total: customers.total } : null;
  const a = areas.filter((r) => r.total > 0).map((r) => ({ ...r, items: take(r.items, r.total) }));
  return { customers: c, areas: a, truncated };
}

/** Text in Teile zerlegen, damit die Ergebnisseite den Suchbegriff markieren kann (Groß/Kleinschreibung egal) */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const q = lower(normalizeQuery(query));
  if (!q) return text ? [{ text, hit: false }] : [];
  const source = lower(text);
  const parts: { text: string; hit: boolean }[] = [];
  let pos = 0;
  // Kleinschreibung ändert in seltenen Fällen die Länge (z. B. „İ“); dann ohne Markierung
  if (source.length !== text.length) return [{ text, hit: false }];
  for (let i = source.indexOf(q); i !== -1; i = source.indexOf(q, pos)) {
    if (i > pos) parts.push({ text: text.slice(pos, i), hit: false });
    parts.push({ text: text.slice(i, i + q.length), hit: true });
    pos = i + q.length;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), hit: false });
  return parts;
}
