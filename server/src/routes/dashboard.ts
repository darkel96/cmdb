/**
 * Überblick auf der Startseite (GET /api/dashboard): auslaufender Support, Befunde der Datenqualität und letzte
 * Änderungen, jeweils nur aus Bereichen mit Leserecht. Jeder Bereich wird einmal gelesen und für beide Zahlen genutzt.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type AreaRow } from "@/lib/areas";
import { DASHBOARD_RECENT, expiringSummary, type DashboardResponse } from "@/lib/dashboard";
import { dataQualityFindings, todayIso } from "@/lib/dataQuality";
import { EXPIRING_AREAS } from "@/lib/expiring";
import { parseHistoryFilter } from "@/lib/history";
import { can } from "@/lib/permissions";
import { reminderItems } from "@/lib/reminderMail";
import { permissionsFor } from "../admin";
import { DbError, listArea, listCustomers } from "../db";
import { ENV } from "../env";
import { listAllChanges } from "../history";
import { log } from "../log";
import { sessionFromRequest } from "../session";
import { HISTORY_AREAS, withCustomerNames } from "./history";
import { fail, json } from "./http";
import { decorate } from "./masterData";
import { areaRows, testState } from "./testState";

async function recentChanges(readable: string[]): Promise<DashboardResponse["recent"]> {
  if (!readable.length) return null;
  const parsed = parseHistoryFilter({ limit: String(DASHBOARD_RECENT) });
  if ("error" in parsed) return null;
  try {
    const { items, total } = await listAllChanges(parsed.filter, readable);
    return { total, items: await withCustomerNames(items), available: true };
  } catch (e) {
    // Schema/Tabelle noch nicht da: wie beim Verlauf kein Fehler, nur „nicht verfügbar“
    log(`Überblick: Änderungsverlauf nicht lesbar (${e instanceof Error ? e.message : String(e)})`);
    return { total: 0, items: [], available: false };
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function dashboardRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path !== "/api/dashboard" || method !== "GET") return false;
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return true;
  }
  const permissions = await permissionsFor(user);
  const readable = Object.values(AREAS).filter((a) => can(permissions, a.id, "read"));
  const errors: Record<string, string> = {};

  const rows: Record<string, AreaRow[]> = {};
  for (const area of readable) {
    try {
      rows[area.id] = await decorate(area, ENV.testMode ? areaRows(area) : await listArea(area));
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors[area.id] = e.message;
    }
  }

  const today = todayIso();
  let quality: DashboardResponse["quality"] = null;
  if (readable.length) {
    let customers: string[] | null = null;
    if (can(permissions, "kunden", "read")) {
      try {
        customers = (ENV.testMode ? testState.customers : await listCustomers()).map((c) => c.name);
      } catch (e) {
        if (!(e instanceof DbError)) throw e;
        errors.kunden = e.message;
      }
    }
    const input = Object.keys(rows).map((id) => ({ area: AREAS[id], rows: rows[id] }));
    quality = { findings: dataQualityFindings(input, customers, today).length };
  }

  const expiringIds = can(permissions, "auslaufend", "read") ? EXPIRING_AREAS.filter((id) => can(permissions, id, "read")) : [];
  const expiring = expiringIds.length
    ? expiringSummary(reminderItems(Object.fromEntries(expiringIds.filter((id) => rows[id]).map((id) => [id, rows[id]]))), today)
    : null;

  json(res, 200, {
    source: ENV.testMode ? "test" : "db",
    today,
    expiring,
    quality,
    recent: await recentChanges(HISTORY_AREAS.filter((a) => can(permissions, a, "read"))),
    errors,
  } satisfies DashboardResponse);
  return true;
}
