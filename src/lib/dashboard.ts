/** Überblick auf der Startseite (GET /api/dashboard): Zahlen zu auslaufendem Support, Datenqualität und Verlauf */
import type { GlobalHistoryEntry } from "./history";
import type { ReminderItem } from "./reminderMail";

/** So viele letzte Änderungen liefert der Überblick mit */
export const DASHBOARD_RECENT = 3;

export interface ExpiringSummary {
  /** Offene auslaufende Systeme (ohne Archiv), wie „Auslaufende Kundensysteme“ */
  open: number;
  /** davon Support schon abgelaufen */
  expired: number;
  /** davon EOL */
  eol: number;
}

export interface DashboardResponse {
  source: "test" | "db";
  /** Stichtag (JJJJ-MM-TT) */
  today: string;
  /** null: kein Recht „Auslaufende Kundensysteme“ oder kein Bereich davon lesbar */
  expiring: ExpiringSummary | null;
  /** null: kein Bereich mit Leserecht */
  quality: { findings: number } | null;
  /** null: kein Bereich mit Leserecht; available false: Verlauf (noch) nicht verfügbar */
  recent: { total: number; items: GlobalHistoryEntry[]; available: boolean } | null;
  /** Bereiche, die nicht gelesen werden konnten (die Zahlen zählen sie dann nicht mit) */
  errors: Record<string, string>;
}

/** Zahlen zu den offenen auslaufenden Systemen; abgelaufen = Support-Ende vor dem Stichtag */
export function expiringSummary(items: Pick<ReminderItem, "supportUntil" | "eol">[], today: string): ExpiringSummary {
  return {
    open: items.length,
    expired: items.filter((i) => i.supportUntil < today).length,
    eol: items.filter((i) => i.eol).length,
  };
}
