/**
 * „Zurück“ auf der Detailseite: Woher ein Eintrag geöffnet wurde, steht zusätzlich als Parameter „von“ in der
 * Adresse. So passt der Zurück-Knopf auch in einem neuen Tab und nach dem Neuladen (der Router-State fehlt dort).
 * Nur bekannte Seiten der App sind erlaubt, nie fremde Adressen.
 */
export interface BackTarget {
  to: string;
  label: string;
}

/** Adresse eines Eintrags mit Herkunft, z. B. „/bereich/oracle/100075?von=%2Fkunden%2F12“ */
export const withBack = (path: string, from: string) => `${path}?von=${encodeURIComponent(from)}`;

/** Herkunft aus der Adresse; `customer` ist der Kundenname des Eintrags (für „Zurück zu Printus GmbH“) */
export function backFromParam(from: string | null, customer?: string): BackTarget | undefined {
  if (!from) return undefined;
  if (/^\/kunden\/\d+$/.test(from)) return { to: from, label: customer ? `Zurück zu ${customer}` : "Zurück zum Kunden" };
  if (from === "/auflistungen/auslaufend") return { to: from, label: "Zurück zu Auslaufende Kundensysteme" };
  if (from === "/bereich/pms-module") return { to: from, label: "Zurück zu PMS-Module" };
  if (from === "/auflistungen/datenqualitaet") return { to: from, label: "Zurück zu Datenqualität" };
  if (from === "/auflistungen/verlauf") return { to: from, label: "Zurück zum Änderungsverlauf" };
  // Suche mit Suchbegriff; nur die eigene Seite /suche, der Begriff bleibt Parameter
  if (/^\/suche(\?q=[^#]*)?$/.test(from)) return { to: from, label: "Zurück zur Suche" };
  return undefined;
}
