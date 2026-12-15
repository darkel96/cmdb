/** Anmeldung, Abmeldung, Sitzungs-Widerruf und /api/me; Rechteprüfung (allowed, allowedList, adminOnly) für alle Routen */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { MeResponse, SessionUser } from "@/lib/types";
import { TEST_PASSWORD, TEST_USERS } from "@/lib/testData";
import { permissionsFor, recordLogin } from "../admin";
import { revokeCalendarToken } from "../calendar";
import { ACTIONS, PERMISSION_AREAS, can, type Action } from "@/lib/permissions";
import { canChangeList } from "@/lib/stammdaten";
import { ENV } from "../env";
import { LoginError, ldapLogin, normalizeUsername } from "../ldap";
import { isLocalAdmin, localAdminLogin } from "../localAccount";
import { log } from "../log";
import { lockedFor, recordFailure, recordSuccess } from "../rateLimit";
import { clearSessionCookie, sessionFromRequest, sessionPayloadFromRequest, setSessionCookie } from "../session";
import { revokeSession, revokeUser } from "../sessionStore";
import { clientAddress, fail, isSecure, json, readJson } from "./http";

/** Antwort für /api/me und die Anmeldung: Person ohne Gruppen, dazu ihre Rechte */
async function meResponse(user: SessionUser): Promise<MeResponse> {
  const { groups: _groups, ...visible } = user;
  return { user: visible, testMode: ENV.testMode, permissions: await permissionsFor(user) };
}

/** Stammdaten: Recht für alle Listen oder genau diese Liste (z. B. Stammdaten › Hersteller), sonst 401/403 und null */
export async function allowedList(req: IncomingMessage, res: ServerResponse, list: { id: string; label: string }, action: "create" | "edit" | "delete"): Promise<SessionUser | null> {
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return null;
  }
  const permissions = await permissionsFor(user);
  if (!canChangeList((a, x) => can(permissions, a, x), list.id, action)) {
    fail(res, 403, `Keine Berechtigung (Stammdaten › ${list.label}: ${ACTIONS.find((a) => a.id === action)?.label}).`);
    return null;
  }
  return user;
}

/** Angemeldete Person mit dem Recht für Bereich und Aktion, sonst Antwort 401/403 und null */
export async function allowed(req: IncomingMessage, res: ServerResponse, area: string, action: Action): Promise<SessionUser | null> {
  const user = sessionFromRequest(req);
  if (!user) {
    fail(res, 401, "Nicht angemeldet.");
    return null;
  }
  if (!can(await permissionsFor(user), area, action)) {
    const label = PERMISSION_AREAS.find((a) => a.id === area)?.label ?? area;
    fail(res, 403, `Keine Berechtigung (${label}: ${ACTIONS.find((a) => a.id === action)?.label}).`);
    return null;
  }
  return user;
}

export function adminOnly(req: IncomingMessage, res: ServerResponse): SessionUser | null {
  const user = sessionFromRequest(req);
  if (!user) fail(res, 401, "Nicht angemeldet.");
  else if (user.role !== "admin") fail(res, 403, "Nur für Admins.");
  else return user;
  return null;
}

async function authenticate(username: string, password: string): Promise<SessionUser> {
  if (ENV.testMode) {
    const user = TEST_USERS[username];
    if (!user || password !== TEST_PASSWORD) throw new LoginError("Benutzername oder Passwort falsch.", 401);
    return user;
  }
  // Lokales Konto: nie gegen das AD, falsches Passwort zählt wie jeder Fehlversuch (Sperre nach Fehlversuchen)
  if (isLocalAdmin(username)) {
    const local = localAdminLogin(username, password);
    if (!local) throw new LoginError("Benutzername oder Passwort falsch.", 401);
    return local;
  }
  return ldapLogin(username, password);
}

async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ENV.testMode && !isSecure(req) && !ENV.allowInsecureHttp) {
    return fail(res, 403, "Anmeldung nur über HTTPS.");
  }
  const body = await readJson(req);
  const username = normalizeUsername(String(body.username ?? ""));
  const password = typeof body.password === "string" ? body.password : "";
  const address = clientAddress(req);
  const keys = [`ip:${address}`, ...(username ? [`user:${username}`] : [])];

  const wait = lockedFor(keys);
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    log(`Anmeldung gesperrt: ${username || "(ungültig)"} von ${address}`);
    void recordLogin({ username: username || "(ungültig)", success: false, reason: "Gesperrt nach zu vielen Fehlversuchen", address });
    return fail(res, 429, `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Minuten erneut versuchen.`);
  }

  try {
    if (!username || !password) throw new LoginError("Benutzername oder Passwort falsch.", 401);
    const user = await authenticate(username, password);
    recordSuccess([`user:${username}`]);
    const remember = body.remember === true;
    setSessionCookie(res, user, isSecure(req), remember);
    log(`Anmeldung erfolgreich: ${user.username} (${user.role}) von ${address}${remember ? `, angemeldet bleiben ${ENV.rememberDays} Tage` : ""}`);
    void recordLogin({ username: user.username, displayName: user.displayName, success: true, address });
    json(res, 200, await meResponse(user));
  } catch (e) {
    if (e instanceof LoginError) {
      if (e.status === 401 || e.status === 403) recordFailure(keys);
      log(`Anmeldung fehlgeschlagen: ${username || "(ungültig)"} von ${address} (${e.status})`);
      void recordLogin({ username: username || "(ungültig)", success: false, reason: e.status === 403 ? "Konto nicht freigegeben" : "Benutzername oder Passwort falsch", address });
      return fail(res, e.status, e.message);
    }
    log(`Anmeldung nicht möglich: ${username} von ${address}: ${e instanceof Error ? e.message : String(e)}`);
    void recordLogin({ username: username || "(ungültig)", success: false, reason: "Anmeldedienst nicht erreichbar", address });
    fail(res, 503, "Der Anmeldedienst ist gerade nicht erreichbar.");
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function authRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/login" && method === "POST") await login(req, res);
  else if (path === "/api/logout" && method === "POST") {
    // Die Sitzung wird auch auf dem Server gesperrt: ein kopiertes Cookie gilt danach nicht mehr
    const session = sessionPayloadFromRequest(req);
    clearSessionCookie(res, isSecure(req));
    if (session) {
      await revokeSession(session.sid, session.exp, session.username);
      log(`Abgemeldet: ${session.username}`);
    }
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  } else if (path === "/api/admin/sessions/revoke" && method === "POST") {
    const admin = adminOnly(req, res);
    if (!admin) return true;
    const body = await readJson(req);
    const username = normalizeUsername(String(body.username ?? ""));
    if (!username) {
      fail(res, 400, "Bitte einen gültigen Anmeldenamen angeben.");
      return true;
    }
    await revokeUser(username, admin.username);
    // Auch das Kalender-Abo: der Token gilt wie eine Sitzung
    let calendar = false;
    try {
      calendar = await revokeCalendarToken(username);
    } catch (e) {
      log(`Kalender-Abo von ${username} nicht widerrufen: ${e instanceof Error ? e.message : String(e)}`);
    }
    log(`Alle Sitzungen beendet: ${username} (durch ${admin.username})${calendar ? ", Kalender-Abo widerrufen" : ""}`);
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  } else if (path === "/api/me" && method === "GET") {
    const user = sessionFromRequest(req);
    if (user) json(res, 200, await meResponse(user));
    else fail(res, 401, "Nicht angemeldet.");
  } else return false;
  return true;
}
