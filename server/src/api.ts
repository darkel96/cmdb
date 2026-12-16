/**
 * API des CMDB-Dienstes unter /api: prüft die Herkunft, fragt der Reihe nach die Routen-Module in ./routes und
 * behandelt Fehler zentral.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { LoginError } from "./ldap";
import { log } from "./log";
import { clearReadCache } from "./readCache";
import { fail, sameOrigin } from "./routes/http";
import { authRoutes } from "./routes/auth";
import { systemRoutes } from "./routes/system";
import { customerRoutes } from "./routes/customers";
import { areaRoutes } from "./routes/areas";
import { documentRoutes } from "./routes/documents";
import { historyRoutes } from "./routes/history";
import { pmsRoutes } from "./routes/pms";
import { masterDataRoutes } from "./routes/masterData";
import { adminRoutes } from "./routes/admin";
import { searchRoutes } from "./routes/search";
import { dataQualityRoutes } from "./routes/dataQuality";
import { relationRoutes } from "./routes/relations";
import { calendarRoutes } from "./routes/calendar";
import { dashboardRoutes } from "./routes/dashboard";

export { clientAddress, isSecure, json } from "./routes/http";
export { reminderRows } from "./routes/reminders";

/**
 * Routen-Module in fester Reihenfolge; jedes liefert true, wenn es die Anfrage beantwortet hat. Die Anmelde-Routen
 * (u. a. /api/admin/sessions/revoke) stehen vor der Verwaltung (alle übrigen /api/admin/…).
 */
const ROUTES = [authRoutes, systemRoutes, customerRoutes, areaRoutes, documentRoutes, historyRoutes, pmsRoutes, masterDataRoutes, searchRoutes, dataQualityRoutes, relationRoutes, dashboardRoutes, calendarRoutes, adminRoutes];

/** true, wenn die Anfrage zur API gehört und beantwortet wurde */
export async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (!path.startsWith("/api/")) return false;
  const method = req.method ?? "GET";
  try {
    if ((method === "POST" || method === "PUT" || method === "DELETE") && !sameOrigin(req)) {
      fail(res, 403, "Anfrage abgelehnt.");
      return true;
    }
    // Ändernde Anfragen: Zwischenspeicher der Auswertungen vorher und nachher leeren
    const writes = method !== "GET" && method !== "HEAD";
    if (writes) clearReadCache();
    try {
      for (const route of ROUTES) if (await route(req, res, path, method)) return true;
    } finally {
      if (writes) clearReadCache();
    }
    fail(res, 404, "Unbekannte Adresse.");
  } catch (e) {
    if (e instanceof LoginError) fail(res, e.status, e.message);
    else {
      log(`Fehler bei ${method} ${path}: ${e instanceof Error ? e.message : String(e)}`);
      fail(res, 500, "Interner Fehler.");
    }
  }
  return true;
}
