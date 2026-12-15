/** Änderungsverlauf je Eintrag (gemeinsam für Dienst und Frontend) */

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
