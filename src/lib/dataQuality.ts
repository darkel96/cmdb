/**
 * Bericht „Datenqualität“ (Auflistungen): Prüfungen auf den Einträgen der Bereiche, gemeinsam für Dienst,
 * Testmodus und Testseite. Grundlage sind dieselben Zeilen wie in den Übersichten (ohne Leerzeilen, Virtuelle
 * Maschinen mit Support-Ende aus dem Betriebssystem). Geprüft wird nur, was die Felder hergeben.
 */
import type { Area, AreaField, AreaRow } from "./areas";
import { deDate, systemName } from "./expiring";

export type QualityCheckId = "unknownCustomer" | "requiredEmpty" | "duplicateHostname" | "duplicateIp" | "supportExpired" | "endBeforeBegin" | "implausibleDate";

export const QUALITY_CHECKS: { id: QualityCheckId; label: string; description: string }[] = [
  { id: "unknownCustomer", label: "Kunde unbekannt", description: "Der Kundenname am Eintrag steht nicht in den Kunden." },
  { id: "requiredEmpty", label: "Pflichtfeld leer", description: "Ein Pflichtfeld des Formulars ist leer." },
  { id: "duplicateHostname", label: "Hostname doppelt", description: "Derselbe Hostname kommt im Bereich beim selben Kunden mehrfach vor." },
  { id: "duplicateIp", label: "IP-Adresse doppelt", description: "Dieselbe IP-Adresse kommt im Bereich beim selben Kunden mehrfach vor." },
  { id: "supportExpired", label: "Support abgelaufen, nicht EOL", description: "„Support bis“ liegt in der Vergangenheit, EOL steht nicht auf „Ja“." },
  { id: "endBeforeBegin", label: "Ende vor Beginn", description: "„Support bis“ liegt vor dem Lieferdatum." },
  { id: "implausibleDate", label: "Datum unplausibel", description: "Ein Datum liegt vor 1990 oder nach 2099." },
];

export interface QualityFinding {
  check: QualityCheckId;
  /** Bereich (/bereich/<id>) */
  area: string;
  id: number;
  /** Bezeichnung des Eintrags (Modell, Lizenztyp, Hostname …) */
  name: string;
  company: string;
  problem: string;
}

export interface DataQualityResponse {
  source: "test" | "db";
  /** Stichtag der Prüfung (JJJJ-MM-TT) */
  today: string;
  findings: QualityFinding[];
  /** Geprüfte Bereiche (nur mit Leserecht) */
  areas: string[];
  /** false: Kunden nicht geprüft (kein Leserecht Kunden oder nicht lesbar) */
  customersChecked: boolean;
  /** Bereiche, die nicht gelesen werden konnten */
  errors: Record<string, string>;
}

/** Ende vor Beginn: Paare aus Beginn und Ende, soweit ein Bereich beide Felder hat */
const DATE_PAIRS: { begin: string; end: string }[] = [{ begin: "deliveredOn", end: "supportUntil" }];
const MIN_YEAR = 1990;
const MAX_YEAR = 2099;

const text = (row: AreaRow, key: string) => String(row[key] ?? "").trim();
const norm = (s: string) => s.trim().toLocaleLowerCase("de");
const isIsoDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const fieldOf = (area: Area, key: string): AreaField | undefined => area.fields.find((f) => f.key === key);

/** Prüfungen eines Bereichs. customers: Kundennamen (null = nicht prüfen); today als JJJJ-MM-TT */
export function areaFindings(area: Area, rows: AreaRow[], customers: string[] | null, today: string): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const add = (check: QualityCheckId, row: AreaRow, problem: string) =>
    findings.push({ check, area: area.id, id: row.id, name: systemName(row) || `${area.singular} ${row.id}`, company: text(row, "company"), problem });

  const known = customers ? new Set(customers.map(norm)) : null;
  const customerFields = area.fields.filter((f) => f.options === "customers");
  const required = area.fields.filter((f) => f.required);
  const dates = area.fields.filter((f) => f.date);
  const eol = fieldOf(area, "eol");
  const support = fieldOf(area, "supportUntil");
  const pairs = DATE_PAIRS.map((p) => ({ begin: fieldOf(area, p.begin), end: fieldOf(area, p.end) })).filter((p) => p.begin && p.end) as { begin: AreaField; end: AreaField }[];

  for (const row of rows) {
    if (known)
      for (const f of customerFields) {
        const v = text(row, f.key);
        if (v && !known.has(norm(v))) add("unknownCustomer", row, `${f.label} „${v}“ steht nicht in den Kunden.`);
      }
    const empty = required.filter((f) => !text(row, f.key));
    if (empty.length) add("requiredEmpty", row, `Leer: ${empty.map((f) => f.label).join(", ")}`);
    if (eol && support) {
      const until = text(row, support.key);
      if (isIsoDate(until) && until < today && norm(text(row, eol.key)) !== "ja")
        add("supportExpired", row, `${support.label} ${deDate(until)} ist vorbei, EOL ist „${text(row, eol.key) || "leer"}“.`);
    }
    for (const p of pairs) {
      const begin = text(row, p.begin.key);
      const end = text(row, p.end.key);
      if (isIsoDate(begin) && isIsoDate(end) && end < begin) add("endBeforeBegin", row, `${p.end.label} ${deDate(end)} liegt vor ${p.begin.label} ${deDate(begin)}.`);
    }
    for (const f of dates) {
      const v = text(row, f.key);
      if (!v) continue;
      const year = Number(v.slice(0, 4));
      if (!isIsoDate(v) || year < MIN_YEAR || year > MAX_YEAR) add("implausibleDate", row, `${f.label}: ${deDate(v)}`);
    }
  }

  for (const [key, check] of [["hostname", "duplicateHostname"], ["ipAddress", "duplicateIp"]] as const) {
    const field = fieldOf(area, key);
    if (!field) continue;
    // Nur beim selben Kunden: gleiche Namen und private Adressen bei verschiedenen Kunden sind normal
    const byValue = new Map<string, AreaRow[]>();
    for (const row of rows) {
      const v = norm(text(row, key));
      // Platzhalter wie „-“ zählen nicht
      if (!/[\p{L}\p{N}]/u.test(v)) continue;
      const group = `${norm(text(row, "company"))}\u0000${v}`;
      byValue.set(group, [...(byValue.get(group) ?? []), row]);
    }
    for (const same of byValue.values()) {
      if (same.length < 2) continue;
      for (const row of same) {
        const others = same.filter((r) => r !== row).map((r) => r.id);
        const list = others.slice(0, 5).join(", ") + (others.length > 5 ? ` und ${others.length - 5} weiteren` : "");
        add(check, row, `${field.label} „${text(row, key)}“ auch bei ${list}`);
      }
    }
  }

  const order = new Map(QUALITY_CHECKS.map((c, i) => [c.id, i]));
  return findings.sort((a, b) => order.get(a.check)! - order.get(b.check)! || a.id - b.id);
}

/** Alle Bereiche zusammen, in der Reihenfolge der Eingabe */
export function dataQualityFindings(input: { area: Area; rows: AreaRow[] }[], customers: string[] | null, today: string): QualityFinding[] {
  return input.flatMap(({ area, rows }) => areaFindings(area, rows, customers, today));
}

/** Heute als JJJJ-MM-TT (Ortszeit) */
export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
