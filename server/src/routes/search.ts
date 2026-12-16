/** Globale Suche (GET /api/search?q=…) über Kunden und alle Bereiche mit Leserecht */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS } from "@/lib/areas";
import { can } from "@/lib/permissions";
import { SEARCH_PER_AREA, hitOf, idQuery, likePattern, limitResults, matchRow, normalizeQuery, queryError, searchAreaRows, searchCustomers, searchFields, type SearchAreaResult, type SearchResponse } from "@/lib/search";
import { permissionsFor } from "../admin";
import { DbError, listCustomers, searchArea } from "../db";
import { ENV } from "../env";
import { sessionFromRequest } from "../session";
import { fail, json } from "./http";
import { areaRows, testState } from "./testState";

async function search(res: ServerResponse, raw: string, readable: (area: string) => boolean): Promise<void> {
  const query = normalizeQuery(raw);
  const invalid = queryError(query);
  if (invalid) return fail(res, 400, invalid);

  const errors: Record<string, string> = {};
  let customers: SearchResponse["customers"] = null;
  if (readable("kunden")) {
    try {
      customers = searchCustomers(ENV.testMode ? testState.customers : await listCustomers(), query);
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors.kunden = e.message;
    }
  }

  const areas: SearchAreaResult[] = [];
  for (const area of Object.values(AREAS)) {
    // Bereiche ohne Leserecht: nicht durchsucht, auch nicht gezählt
    if (!readable(area.id)) continue;
    try {
      if (ENV.testMode) areas.push(searchAreaRows(area, areaRows(area), query));
      else {
        const { rows, total } = await searchArea(area, searchFields(area).map((f) => f.key), likePattern(query), SEARCH_PER_AREA, idQuery(query));
        areas.push({ id: area.id, items: rows.map((r) => hitOf(area, r, matchRow(area, r, query))), total });
      }
    } catch (e) {
      if (!(e instanceof DbError)) throw e;
      errors[area.id] = e.message;
    }
  }

  json(res, 200, { query, source: ENV.testMode ? "test" : "db", ...limitResults(customers, areas), errors } satisfies SearchResponse);
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function searchRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path !== "/api/search" || method !== "GET") return false;
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return true;
  }
  const permissions = await permissionsFor(user);
  const q = new URL(req.url ?? "/", "http://localhost").searchParams.get("q") ?? "";
  await search(res, q, (area) => can(permissions, area, "read"));
  return true;
}
