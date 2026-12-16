/** Beziehungen zwischen Systemen (cmdb.Relation): ungerichtet, mit optionaler Bemerkung */

/** Ein Eintrag: Bereich und Nummer */
export interface ItemRef {
  area: string;
  id: number;
}

export interface Relation {
  id: number;
  a: ItemRef;
  b: ItemRef;
  note: string;
  by: string;
  /** ISO-Zeitpunkt */
  at: string;
}

/** Verknüpfter Eintrag aus Sicht eines Eintrags */
export interface RelatedItem {
  relationId: number;
  area: string;
  id: number;
  /** Bezeichnung (Modell, Hostname, Lizenz …), leer wenn unbekannt */
  name: string;
  company: string;
  note: string;
  by: string;
  at: string;
  /** Eintrag gibt es nicht mehr (gelöscht) */
  missing?: boolean;
}

export interface RelationsResponse {
  items: RelatedItem[];
  /** false, wenn die Tabelle (noch) fehlt */
  available: boolean;
}

export const RELATION_NOTE_MAX = 255;

export const sameItem = (a: ItemRef, b: ItemRef) => a.area === b.area && a.id === b.id;

/** Paar in fester Reihenfolge (kleinerer Bereich, dann kleinere Nummer zuerst): A–B und B–A sind dieselbe Beziehung */
export function orderedPair(x: ItemRef, y: ItemRef): [ItemRef, ItemRef] {
  return x.area < y.area || (x.area === y.area && x.id <= y.id) ? [x, y] : [y, x];
}

/** Die andere Seite einer Beziehung */
export const otherSide = (r: Relation, self: ItemRef): ItemRef => (sameItem(r.a, self) ? r.b : r.a);

/** Gültiger Verweis aus einer Anfrage (Bereich aus der erlaubten Liste, Nummer > 0) oder null */
export function parseRef(raw: unknown, areas: readonly string[]): ItemRef | null {
  if (!raw || typeof raw !== "object") return null;
  const { area, id } = raw as { area?: unknown; id?: unknown };
  const n = Number(id);
  return typeof area === "string" && areas.includes(area) && Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? { area, id: n } : null;
}
