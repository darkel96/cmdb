/** Verwaltung unter /api/admin: Anmelde-Protokoll, Rollen und Rechte; leitet Einstellungen und Monatsmail weiter */
import type { IncomingMessage, ServerResponse } from "node:http";
import { deleteRole, initAdminStore, listLogins, listRoles, saveRole, schemaState } from "../admin";
import { PERMISSION_AREAS, type Permissions } from "@/lib/permissions";
import { DbError } from "../db";
import { LoginError, normalizeUsername } from "../ldap";
import { log } from "../log";
import { adminOnly } from "./auth";
import { fail, json, readJson } from "./http";
import { reminderApi } from "./reminders";
import { changeSettings, settingsResponse, testMail } from "./settings";

/** Rolle aus der Anfrage prüfen: Name, Beschreibung, Rechte nur für bekannte Bereiche, Mitglieder Person oder Gruppe */
function roleInput(raw: unknown) {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage.", 400);
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name || name.length > 100) throw new LoginError("Name: 1 bis 100 Zeichen.", 400);
  const description = typeof r.description === "string" ? r.description.trim().slice(0, 500) : "";
  const permissions: Permissions = {};
  const rawPerms = (r.permissions ?? {}) as Record<string, Record<string, unknown>>;
  for (const area of PERMISSION_AREAS) {
    const x = rawPerms[area.id] ?? {};
    permissions[area.id] = { read: x.read === true, create: x.create === true, edit: x.edit === true, delete: x.delete === true };
    // Wer anlegen, bearbeiten oder löschen darf, muss auch lesen dürfen
    if (permissions[area.id].create || permissions[area.id].edit || permissions[area.id].delete) permissions[area.id].read = true;
  }
  const members = (Array.isArray(r.members) ? r.members : []).map((m) => {
    const kind = (m as { kind?: unknown }).kind;
    const memberName = String((m as { name?: unknown }).name ?? "").trim().toLowerCase();
    if ((kind !== "user" && kind !== "group") || !memberName || memberName.length > 256 || /[\x00-\x1f]/.test(memberName)) throw new LoginError("Ungültiges Mitglied.", 400);
    return { kind, name: kind === "user" ? normalizeUsername(memberName) || memberName : memberName } as const;
  });
  return { name, description, permissions, members };
}

/** Verwaltung: Anmelde-Protokoll und Rollen, nur für Admins */
async function adminApi(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<void> {
  const user = adminOnly(req, res);
  if (!user) return;
  const roleId = /^\/api\/admin\/roles\/(\d+)$/.exec(path)?.[1];
  try {
    // Fehlt das Schema noch, erneut versuchen (z. B. gerade vom DB-Betrieb angelegt), sonst Hinweis statt Fehler
    if (!schemaState.ready && method === "GET") await initAdminStore();
    if (path === "/api/admin/logins" && method === "GET") json(res, 200, { items: schemaState.ready ? await listLogins() : [], schema: schemaState });
    else if (path === "/api/admin/roles" && method === "GET") json(res, 200, { items: schemaState.ready ? await listRoles() : [], areas: PERMISSION_AREAS, schema: schemaState });
    else if (path === "/api/admin/roles" && method === "POST") {
      const id = await saveRole(undefined, roleInput((await readJson(req)).role), user.username);
      log(`Rolle ${id} angelegt von ${user.username}`);
      json(res, 201, { id });
    } else if (roleId && method === "PUT") {
      await saveRole(Number(roleId), roleInput((await readJson(req)).role), user.username);
      log(`Rolle ${roleId} geändert von ${user.username}`);
      json(res, 200, { id: Number(roleId) });
    } else if (path === "/api/admin/settings" && method === "GET") {
      json(res, 200, settingsResponse());
    } else if (/^\/api\/admin\/settings\/(ldap|db|smtp)(\/test)?$/.test(path) && (method === "PUT" || method === "POST" || method === "DELETE")) {
      await changeSettings(req, res, path, method, user);
    } else if (path === "/api/admin/settings/smtp/testmail" && method === "POST") {
      await testMail(req, res, user);
    } else if (path.startsWith("/api/admin/monatsmail")) {
      await reminderApi(req, res, path, method, user);
    } else if (roleId && method === "DELETE") {
      await deleteRole(Number(roleId));
      log(`Rolle ${roleId} gelöscht von ${user.username}`);
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
    } else fail(res, 404, "Unbekannte Adresse.");
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function adminRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path.startsWith("/api/admin/")) {
    await adminApi(req, res, path, method);
  } else return false;
  return true;
}
