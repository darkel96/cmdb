/**
 * Testmodus (CMDB_TESTMODE): angelegte, geänderte und gelöschte Daten nur im Speicher (bis zum Neustart), gemeinsam
 * für alle Routen-Module. Werte, die neu zugewiesen werden, stehen als Felder in `testState`, damit alle Module
 * denselben Stand sehen.
 */
import { AREAS, type Area, type AreaRow } from "@/lib/areas";
import type { Customer } from "@/lib/types";
import type { QualityAck } from "@/lib/dataQuality";
import type { Relation } from "@/lib/relations";
import { TEST_CUSTOMERS, TEST_OPTIONS, TEST_PMS_PRICES, testPmsModules, testRows } from "@/lib/testData";
import { PMS_AREA, type PmsModule, type PmsPrice } from "@/lib/pms";
import { LOOKUP_LISTS } from "@/lib/stammdaten";
import { OS_SUPPORT_SEED, type OsSupportEntry } from "@/lib/osSupport";

// Testmodus: neu angelegte und geänderte Einträge, Kunden und Umbenennungen nur im Speicher (bis zum Neustart)
export const testCreated = new Map<string, AreaRow[]>();
export const testEdits = new Map<string, AreaRow>();
// Testmodus: gelöschte Einträge, Schlüssel „bereich:id“
export const testDeleted = new Set<string>();
// Testmodus: Passwörter (erfunden), Schlüssel „bereich:id“
export const testSecrets = new Map<string, string>();
export const testRenames = new Map<string, string>();
export const testExtra = new Map<number, { zip: string; address: string; email: string; country?: string }>();
// Testmodus: hochgeladene Kunden-Dokumente im Speicher
export const testDocuments = new Map<number, { id: number; name: string; data: Buffer }[]>();
// Testmodus: Dokumente an Systemen im Speicher, Schlüssel „bereich:id“
export const testSystemDocuments = new Map<string, { id: number; name: string; data: Buffer }[]>();
// Testmodus: „gesendete“ Test-Mails nur im Speicher
export const testOutbox: { to: string; at: string }[] = [];
// Testmodus: Vermerke „geprüft“ der Datenqualität, Schlüssel „bereich:id:prüfung“
export const testQualityAcks = new Map<string, QualityAck>();
// Testmodus: Beziehungen zwischen Systemen
export const testRelations: Relation[] = [];
// Testmodus: Stammdaten im Speicher
export const testLookups = new Map<string, string[]>(LOOKUP_LISTS.map((l) => [l.id, [...(TEST_OPTIONS[l.testKey] ?? [])]]));

/** Neu zugewiesene Werte des Testmodus */
export const testState: {
  /** Kunden (Kundenpflege) */
  customers: Customer[];
  /** zuletzt vergebene Nummer für hochgeladene Dokumente (Kunden und Systeme) */
  documentId: number;
  /** PMS-Module, beim ersten Zugriff aus den erfundenen Verträgen erzeugt */
  pms: PmsModule[] | undefined;
  /** PMS-Preisliste */
  pmsPrices: PmsPrice[];
  /** Support-Ende je Betriebssystem, vorbelegt wie die Migration */
  osSupport: OsSupportEntry[];
} = {
  customers: [...TEST_CUSTOMERS],
  documentId: 900_000,
  pms: undefined,
  pmsPrices: TEST_PMS_PRICES.map((p) => ({ ...p })),
  osSupport: OS_SUPPORT_SEED.map((e) => ({ ...e })),
};

export function renamedCompany(name: string): string {
  let current = name;
  for (let i = 0; i < 10 && testRenames.has(current); i++) current = testRenames.get(current)!;
  return current;
}

export function areaRows(area: Area): AreaRow[] {
  // Neu angelegte ersetzen erfundene Einträge mit derselben Nummer (nach Löschen wieder vergeben)
  const byId = new Map([...testRows(area), ...(testCreated.get(area.id) ?? [])].map((r) => [r.id, r]));
  return [...byId.values()]
    .filter((r) => !testDeleted.has(`${area.id}:${r.id}`))
    .map((r) => (area.secret ? { ...r, secretSet: (testSecrets.get(`${area.id}:${r.id}`) ?? "x") ? 1 : 0 } : r))
    .map((r) => testEdits.get(`${area.id}:${r.id}`) ?? r)
    .map((r) => (typeof r.company === "string" ? { ...r, company: renamedCompany(r.company) } : r))
    .map((r) => (typeof r.licensee === "string" ? { ...r, licensee: renamedCompany(r.licensee) } : r));
}

/** PMS-Module im Testmodus (beim ersten Zugriff erzeugt) */
export const testPmsState = () => (testState.pms ??= testPmsModules(areaRows(AREAS[PMS_AREA]).map((r) => r.id)));
