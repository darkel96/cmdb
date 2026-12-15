/**
 * Kalender-Abo „Auslaufender Support“ (iCalendar): Token verwalten (angemeldet, Recht „Auslaufende Kundensysteme:
 * Lesen“) und Feed per Token (GET /api/calendar.ics?token=…, ohne Sitzung). Der Token steht im Query-String, nicht im
 * Pfad: Das Protokoll des Dienstes enthält nur den Pfad (index.ts). Rechte gelten bei jedem Abruf neu.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type AreaRow } from "@/lib/areas";
import { CALENDAR_FEED_PATH, buildIcs, calendarEvents, type CalendarTokenCreated, type CalendarTokenStatus } from "@/lib/calendar";
import { EXPIRING_AREAS } from "@/lib/expiring";
import { can, type Permissions } from "@/lib/permissions";
import { TEST_USERS } from "@/lib/testData";
import type { SessionUser } from "@/lib/types";
import { permissionsFor } from "../admin";
import { CalendarUnavailable, calendarAvailable, calendarOwner, calendarTokenInfo, createCalendarToken, revokeCalendarToken, type CalendarOwner } from "../calendar";
import { DbError } from "../db";
import { ENV } from "../env";
import { roleForSession } from "../ldap";
import { isLocalAdmin } from "../localAccount";
import { log } from "../log";
import { lockedFor, recordFailure } from "../rateLimit";
import { reminderStore } from "../reminder";
import { allowed } from "./auth";
import { clientAddress, fail, isSecure, json } from "./http";
import { reminderRows } from "./reminders";

/**
 * Person zum Token mit der Rolle von JETZT, ohne Sitzung: wie bei jeder Anfrage mit Sitzung (session.ts) aus
 * Anmeldename und den gespeicherten AD-Gruppen; CMDB_ADMINS, Admin-Gruppe und lokales Admin-Konto gelten sofort.
 * Im Testmodus die feste Rolle der Testbenutzer.
 */
export function ownerUser(owner: CalendarOwner): SessionUser {
  const role = ENV.testMode ? (TEST_USERS[owner.username]?.role ?? "user") : isLocalAdmin(owner.username) ? "admin" : roleForSession(owner.username, owner.groups);
  return { username: owner.username, displayName: owner.displayName, mail: "", role, groups: owner.groups };
}

/** Adresse der CMDB für Links: wie die Monatsmail (Verwaltung › Monatsmail, Basis-Adresse), sonst aus der Anfrage */
function baseUrl(req: IncomingMessage): string {
  const configured = reminderStore().config.baseUrl.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const host = String((ENV.trustProxy && req.headers["x-forwarded-host"]) || req.headers.host || "").split(",")[0].trim();
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(host)) return "";
  return `${isSecure(req) ? "https" : "http"}://${host}`;
}

/** Kalender mit den Systemen der lesbaren Bereiche; ohne Recht „Auslaufende Kundensysteme“ leer */
async function calendarText(req: IncomingMessage, permissions: Permissions): Promise<string> {
  const rows: Record<string, AreaRow[]> = {};
  if (can(permissions, "auslaufend", "read")) {
    for (const id of EXPIRING_AREAS) {
      if (!AREAS[id] || !can(permissions, id, "read")) continue;
      try {
        rows[id] = await reminderRows(id);
      } catch (e) {
        if (!(e instanceof DbError)) throw e;
        log(`Kalender-Abo: Bereich ${id} nicht lesbar (${e.message})`);
      }
    }
  }
  return buildIcs(calendarEvents(rows, { baseUrl: baseUrl(req) }));
}

function sendIcs(res: ServerResponse, text: string, download: boolean): void {
  res.writeHead(200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Cache-Control": download ? "no-store" : "private, max-age=900",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="cmdb-auslaufender-support.ics"`,
  });
  res.end(text);
}

const httpsOnly = (req: IncomingMessage) => !ENV.testMode && !isSecure(req) && !ENV.allowInsecureHttp;

/** Feed per Token: ungültig → 404 ohne Details; Fehlversuche je Adresse begrenzt wie bei der Anmeldung */
async function feed(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (httpsOnly(req)) return fail(res, 403, "Nur über HTTPS.");
  const address = clientAddress(req);
  const keys = [`calendar:${address}`];
  const wait = lockedFor(keys);
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    return fail(res, 429, "Zu viele ungültige Abrufe. Bitte später erneut versuchen.");
  }
  const token = new URL(req.url ?? "/", "http://localhost").searchParams.get("token") ?? "";
  const owner = await calendarOwner(token);
  if (!owner) {
    recordFailure(keys);
    log(`Kalender-Abo: ungültiger Token von ${address}`);
    return fail(res, 404, "Nicht gefunden.");
  }
  sendIcs(res, await calendarText(req, await permissionsFor(ownerUser(owner))), false);
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function calendarRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === CALENDAR_FEED_PATH && method === "GET") {
    await feed(req, res);
    return true;
  }
  if (path === "/api/calendar/preview" && method === "GET") {
    // Derselbe Kalender für die angemeldete Person als Datei (ohne Token)
    const user = await allowed(req, res, "auslaufend", "read");
    if (user) sendIcs(res, await calendarText(req, await permissionsFor(user)), true);
    return true;
  }
  if (path !== "/api/calendar/token" || !["GET", "POST", "DELETE"].includes(method)) return false;

  const user = await allowed(req, res, "auslaufend", "read");
  if (!user) return true;
  try {
    if (method === "GET") {
      if (!calendarAvailable()) return (json(res, 200, { exists: false, available: false, reason: "Das Kalender-Abo ist nicht verfügbar (Schema cmdb fehlt)." } satisfies CalendarTokenStatus), true);
      const info = await calendarTokenInfo(user.username);
      json(res, 200, { exists: Boolean(info), ...(info ?? {}), available: true } satisfies CalendarTokenStatus);
    } else if (method === "POST") {
      if (httpsOnly(req)) return (fail(res, 403, "Kalender-Abo nur über HTTPS."), true);
      const base = baseUrl(req);
      if (!base) return (fail(res, 400, "Adresse der CMDB unbekannt (Verwaltung › Monatsmail: Basis-Adresse eintragen)."), true);
      const { token, createdAt } = await createCalendarToken({ username: user.username, displayName: user.displayName, groups: user.groups ?? [] });
      log(`Kalender-Abo: Token erzeugt für ${user.username}`);
      json(res, 201, { url: `${base}${CALENDAR_FEED_PATH}?token=${token}`, createdAt } satisfies CalendarTokenCreated);
    } else {
      const removed = await revokeCalendarToken(user.username);
      if (removed) log(`Kalender-Abo: Token widerrufen von ${user.username}`);
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
    }
  } catch (e) {
    if (!(e instanceof CalendarUnavailable)) throw e;
    fail(res, 503, e.message);
  }
  return true;
}
