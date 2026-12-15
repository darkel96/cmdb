/** PMS-Module am Oracle-ESL-Vertrag und PMS-Preisliste */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS } from "@/lib/areas";
import type { SessionUser } from "@/lib/types";
import { PMS_AREA, PMS_PRICE_COLUMNS, PMS_PRICE_MAX, PMS_WRITE, pmsChanges, samePrices, type PmsModule, type PmsPrice, type PmsPrices, type PmsResponse } from "@/lib/pms";
import { PMS_PRICE_LIST } from "@/lib/stammdaten";
import { DbError, listPms, addPmsModule, changePmsModule, changePmsPrice, type PendingChange } from "../db";
import { ENV } from "../env";
import { LoginError } from "../ldap";
import { log } from "../log";
import { allowed, allowedList } from "./auth";
import { recordTest } from "./history";
import { fail, json, readDb, readJson } from "./http";
import { areaRows, testPmsState, testState } from "./testState";

// ---------- PMS-Module am Oracle-ESL-Vertrag ----------

/** Preise aus der Anfrage: je Spalte null oder 0 … PMS_PRICE_MAX mit höchstens zwei Nachkommastellen */
function pmsPrices(raw: unknown): PmsPrices {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage.", 400);
  const prices = {} as PmsPrices;
  for (const c of PMS_PRICE_COLUMNS) {
    const v = (raw as Record<string, unknown>)[c.key] ?? null;
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > PMS_PRICE_MAX || Math.abs(Math.round(v * 100) - v * 100) > 1e-6))
      throw new LoginError(`${c.label}: ungültiger Betrag.`, 400);
    prices[c.key] = v;
  }
  return prices;
}

async function addPms(req: IncomingMessage, res: ServerResponse, user: SessionUser): Promise<void> {
  const body = await readJson(req);
  const contractId = Number(body.contractId);
  const module = typeof body.module === "string" ? body.module.trim() : "";
  if (!Number.isInteger(contractId) || contractId <= 0 || !module || module.length > 255) return fail(res, 400, "Ungültige Anfrage.");
  try {
    let id: number;
    const change: PendingChange = { username: user.username, area: PMS_AREA, action: "geändert", changes: [{ label: "PMS-Modul hinzugefügt", new: module }] };
    if (ENV.testMode) {
      if (!areaRows(AREAS[PMS_AREA]).some((r) => r.id === contractId)) throw new DbError(`Diesen Vertrag (Oracle-ESL ${contractId}) gibt es nicht.`, 404);
      const price = testState.pmsPrices.find((p) => p.module === module);
      if (!price) throw new DbError(`„${module}“ steht nicht in der Preisliste.`, 400);
      if (testPmsState().some((m) => m.contractId === contractId && m.module === module)) throw new DbError(`${module} ist an Oracle-ESL ${contractId} schon vorhanden.`, 409);
      id = Math.max(0, ...testPmsState().map((m) => m.id)) + 1;
      testState.pms = [...testPmsState(), { ...price, id, contractId }];
      await recordTest(change, contractId);
    } else id = await addPmsModule(contractId, module, change);
    log(`PMS-Modul hinzugefügt: Oracle-ESL ${contractId} von ${user.username}`);
    json(res, 201, { id });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** Preise ändern oder Modul entfernen; body.original: Modul und Preise beim Öffnen */
async function changePms(req: IncomingMessage, res: ServerResponse, user: SessionUser, id: number, remove: boolean): Promise<void> {
  const body = await readJson(req);
  try {
    const raw = body.original as Record<string, unknown> | undefined;
    const original = { ...pmsPrices(raw), module: typeof raw?.module === "string" ? raw.module : "" };
    const prices = remove ? ("delete" as const) : pmsPrices(body.prices);
    let before: PmsModule;
    if (ENV.testMode) {
      const found = testPmsState().find((m) => m.id === id);
      if (!found) throw new DbError("Dieses PMS-Modul gibt es nicht mehr. Bitte neu laden.", 404);
      if (found.module !== original.module || !samePrices(found, original)) throw new DbError("Das PMS-Modul wurde inzwischen geändert. Bitte neu laden.", 409);
      before = found;
      testState.pms = prices === "delete" ? testPmsState().filter((m) => m.id !== id) : testPmsState().map((m) => (m.id === id ? { ...m, ...prices } : m));
      await recordTest({ username: user.username, area: PMS_AREA, action: "geändert", changes: pmsChanges(before, prices) }, before.contractId);
    } else before = await changePmsModule(id, original, prices, { username: user.username, area: PMS_AREA, action: "geändert" });
    log(`PMS-Modul ${prices === "delete" ? "entfernt" : "geändert"}: Oracle-ESL ${before.contractId} von ${user.username}`);
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** Verwaltung › Stammdaten › PMS-Modularten: Preisliste pflegen (Rechte wie die übrigen Stammdaten) */
async function changePmsPrices(req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
  const action = method === "POST" ? "add" : method === "PUT" ? "edit" : "delete";
  const user = await allowedList(req, res, PMS_PRICE_LIST, action === "add" ? "create" : action);
  if (!user) return;
  const body = await readJson(req);
  const entry = (raw: unknown): PmsPrice => {
    const name = typeof (raw as { module?: unknown } | undefined)?.module === "string" ? (raw as { module: string }).module.trim() : "";
    if (!name) throw new LoginError("Bitte einen Namen für das Modul angeben.", 400);
    if (name.length > 255) throw new LoginError("Name: höchstens 255 Zeichen.", 400);
    return { module: name, ...pmsPrices(raw) };
  };
  try {
    const next = action === "delete" ? null : entry(body.entry);
    const original = action === "add" ? null : entry(body.original);
    let renamed = 0;
    if (ENV.testMode) {
      const has = (name: string) => testState.pmsPrices.some((p) => p.module === name);
      if (next && (action === "add" || next.module !== original?.module) && has(next.module)) throw new DbError(`„${next.module}“ steht schon in der Preisliste.`, 409);
      if (original) {
        const current = testState.pmsPrices.find((p) => p.module === original.module);
        if (!current) throw new DbError(`„${original.module}“ steht nicht mehr in der Preisliste. Bitte neu laden.`, 404);
        if (!samePrices(current, original)) throw new DbError(`„${original.module}“ wurde inzwischen geändert. Bitte neu laden.`, 409);
        const used = testPmsState().filter((m) => m.module === original.module).length;
        if (action === "delete" && used) throw new DbError(`„${original.module}“ hängt noch an ${used} Oracle-ESL-Vertr${used === 1 ? "ag" : "ägen"} und kann nicht gelöscht werden.`, 409);
        if (next && next.module !== original.module) {
          renamed = used;
          testState.pms = testPmsState().map((m) => (m.module === original.module ? { ...m, module: next.module } : m));
        }
      }
      testState.pmsPrices =
        action === "add" ? [...testState.pmsPrices, next!] : action === "delete" ? testState.pmsPrices.filter((p) => p.module !== original!.module) : testState.pmsPrices.map((p) => (p.module === original!.module ? next! : p));
    } else renamed = await changePmsPrice(action, next, original);
    const what = action === "add" ? `„${next!.module}“ hinzugefügt` : action === "delete" ? `„${original!.module}“ gelöscht` : `„${original!.module}“ geändert${renamed ? ` (an ${renamed} Verträgen umbenannt)` : ""}`;
    log(`PMS-Preisliste: ${what} von ${user.username}`);
    json(res, 200, { renamed });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function pmsRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/pms-module" && method === "GET") {
    if (await allowed(req, res, PMS_AREA, "read"))
      await readDb(res, async () =>
        (ENV.testMode
          ? { source: "test", items: testPmsState(), prices: testState.pmsPrices }
          : { source: "db", ...(await listPms()) }) satisfies PmsResponse,
      );
  } else if (path === "/api/pms-preisliste" && ["POST", "PUT", "DELETE"].includes(method)) {
    await changePmsPrices(req, res, method);
  } else if (path === "/api/pms-module" && method === "POST") {
    const user = await allowed(req, res, PMS_WRITE, "create");
    if (user) await addPms(req, res, user);
  } else if (/^\/api\/pms-module\/\d+$/.test(path) && (method === "PUT" || method === "DELETE")) {
    const user = await allowed(req, res, PMS_WRITE, method === "PUT" ? "edit" : "delete");
    if (user) await changePms(req, res, user, Number(path.split("/")[3]), method === "DELETE");
  } else return false;
  return true;
}
