/**
 * Bericht „Datenqualität“ (GET /api/reports/data-quality): Prüfungen aus src/lib/dataQuality.ts auf denselben
 * Zeilen wie die Übersichten, nur für Bereiche mit Leserecht. Kundennamen werden nur mit Leserecht Kunden geprüft.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type Area, type AreaRow } from "@/lib/areas";
import { dataQualityFindings, todayIso, type DataQualityResponse } from "@/lib/dataQuality";
import { can } from "@/lib/permissions";
import { permissionsFor } from "../admin";
import { DbError, listArea, listCustomers } from "../db";
import { ENV } from "../env";
import { sessionFromRequest } from "../session";
import { fail, json } from "./http";
import { decorate } from "./masterData";
import { areaRows, testState } from "./testState";

/** true, wenn die Anfrage hier beantwortet wurde */
export async function dataQualityRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path !== "/api/reports/data-quality" || method !== "GET") return false;
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return true;
  }
  const permissions = await permissionsFor(user);
  // ?area=<id>&id=<nr>: nur die Befunde eines Eintrags (Hinweis in der Detailansicht)
  const params = new URL(req.url ?? "/", "http://localhost").searchParams;
  const only = params.get("area");
  const onlyId = params.has("id") ? Number(params.get("id")) : null;
  if (only !== null && !Object.hasOwn(AREAS, only)) {
    fail(res, 400, "Unbekannter Bereich.");
    return true;
  }
  if (onlyId !== null && !Number.isInteger(onlyId)) {
    fail(res, 400, "Ungültige ID.");
    return true;
  }
  if (only !== null && !can(permissions, only, "read")) {
    fail(res, 403, "Keine Berechtigung für diesen Bereich.");
    return true;
  }
  const areas = (only !== null ? [AREAS[only]] : Object.values(AREAS)).filter((a) => can(permissions, a.id, "read"));
  if (!areas.length) {
    fail(res, 403, "Keine Berechtigung (kein Bereich mit Leserecht).");
    return true;
  }

  const errors: Record<string, string> = {};
  let customers: string[] | null = null;
  if (can(permissions, "kunden", "read")) {
    try {
      customers = (ENV.testMode ? testState.customers : await listCustomers()).map((c) => c.name);
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors.kunden = e.message;
    }
  }

  const input: { area: Area; rows: AreaRow[] }[] = [];
  for (const area of areas) {
    try {
      input.push({ area, rows: await decorate(area, ENV.testMode ? areaRows(area) : await listArea(area)) });
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors[area.id] = e.message;
    }
  }

  const today = todayIso();
  json(res, 200, {
    source: ENV.testMode ? "test" : "db",
    today,
    findings: dataQualityFindings(input, customers, today).filter((f) => onlyId === null || f.id === onlyId),
    areas: input.map((i) => i.area.id),
    customersChecked: customers !== null,
    errors,
  } satisfies DataQualityResponse);
  return true;
}
