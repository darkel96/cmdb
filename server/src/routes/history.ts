/** Änderungsverlauf: Abruf je Eintrag (/api/history) und Hilfen zum Erfassen der Änderungen */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type Area } from "@/lib/areas";
import { type PendingChange } from "../db";
import { listChanges, recordChange } from "../history";
import type { HistoryChange, HistoryResponse } from "@/lib/history";
import { allowed } from "./auth";
import { fail, json } from "./http";

/**
 * Änderungsverlauf im Testmodus (Speicher). Im Datenbank-Betrieb geht `change` an die Schreibfunktion in db.ts, die
 * den Eintrag in derselben Transaktion wie die Änderung schreibt.
 */
export const recordTest = (change: PendingChange, itemId: number) => recordChange(change.username, change.area, itemId, change.action, change.changes);

/** Für den Änderungsverlauf: Felder mit Wert (Anlegen: new, Löschen: old); Passwort nur als „gesetzt“ */
export function snapshot(area: Area, values: Record<string, string>, as: "old" | "new"): HistoryChange[] {
  const list: HistoryChange[] = area.fields
    .filter((f) => f.key !== "type" && String(values[f.key] ?? "").trim())
    .map((f) => ({ label: f.label, [as]: String(values[f.key]) }));
  if (area.secret && values[area.secret.key]) list.push({ label: area.secret.label, secret: true });
  return list;
}

/** Für den Änderungsverlauf: geänderte Felder alt → neu */
export function diff(area: Area, before: Record<string, string>, after: Record<string, string>): HistoryChange[] {
  const list: HistoryChange[] = area.fields
    .filter((f) => f.key in after && String(before[f.key] ?? "") !== String(after[f.key] ?? ""))
    .map((f) => ({ label: f.label, old: String(before[f.key] ?? ""), new: String(after[f.key] ?? "") }));
  if (area.secret && area.secret.key in after) list.push({ label: area.secret.label, secret: true, new: after[area.secret.key] ? "gesetzt" : "entfernt" });
  return list;
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function historyRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (/^\/api\/history\/[a-z-]+\/\d+$/.test(path) && method === "GET") {
    const [, , , areaId, rawId] = path.split("/");
    if (areaId !== "kunden" && !Object.hasOwn(AREAS, areaId)) fail(res, 404, "Unbekannter Bereich.");
    else if (await allowed(req, res, areaId, "read")) {
      try {
        json(res, 200, { items: await listChanges(areaId, Number(rawId)), available: true } satisfies HistoryResponse);
      } catch {
        // Schema/Tabelle noch nicht da: leerer Verlauf statt Fehler
        json(res, 200, { items: [], available: false } satisfies HistoryResponse);
      }
    }
  } else return false;
  return true;
}
