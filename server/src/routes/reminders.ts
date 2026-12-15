/** Verwaltung › Monatsmail „Auslaufende Kundensysteme“, nur Admins */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type AreaRow } from "@/lib/areas";
import type { SessionUser } from "@/lib/types";
import { DbError, listArea } from "../db";
import { ENV } from "../env";
import { settings } from "../settings";
import { log } from "../log";
import { loadReminderItems, recordReminderSent, reminderStore, saveReminderConfig, sendReminder } from "../reminder";
import { buildReminderMail, nextReminder, reminderInput, type ReminderConfig, type ReminderPreview, type ReminderResponse } from "@/lib/reminderMail";
import { fail, json, readJson } from "./http";
import { decorate } from "./masterData";
import { areaRows } from "./testState";

// ---------- Monatsmail „Auslaufende Kundensysteme“, nur Admins ----------

/** Zeilen eines Bereichs wie in der Übersicht (Windows mit Support-Ende aus dem Betriebssystem) */
export async function reminderRows(areaId: string): Promise<AreaRow[]> {
  const area = AREAS[areaId];
  return decorate(area, ENV.testMode ? areaRows(area) : await listArea(area));
}

function reminderResponse(): ReminderResponse {
  const { config, state, changedBy, changedAt } = reminderStore();
  return { config, state, nextRun: nextReminder(config, state), smtpReady: ENV.testMode || Boolean(settings("smtp").host), testMode: ENV.testMode, changedBy, changedAt };
}

/**
 * GET: Einstellungen und Versandstand. PUT: speichern. POST …/vorschau: Mail mit den aktuellen Daten bauen (ohne
 * Senden). POST …/test: an eine Adresse senden. POST …/senden: jetzt an alle eingetragenen Empfänger.
 */
export async function reminderApi(req: IncomingMessage, res: ServerResponse, path: string, method: string, user: SessionUser): Promise<void> {
  const action = path.slice("/api/admin/monatsmail".length);
  try {
    if (action === "" && method === "GET") return json(res, 200, reminderResponse());
    if (action === "/senden" && method === "POST") {
      const result = await sendReminder(reminderStore().config, reminderRows);
      recordReminderSent(user.username, result);
      log(`Monatsmail von Hand gesendet von ${user.username} an ${result.recipients} Empfänger, ${result.items} Systeme${ENV.testMode ? " (Testmodus, nicht gesendet)" : ""}`);
      return json(res, 200, reminderResponse());
    }
    const body = await readJson(req);
    let config: ReminderConfig;
    try {
      config = reminderInput(body.config);
    } catch (e) {
      return fail(res, 400, e instanceof Error ? e.message : String(e));
    }
    if (action === "" && method === "PUT") {
      saveReminderConfig(config, user.username);
      log(`Monatsmail: Einstellungen geändert von ${user.username} (${config.enabled ? "aktiv" : "aus"})`);
      return json(res, 200, reminderResponse());
    }
    if (action === "/vorschau" && method === "POST") {
      const items = await loadReminderItems(reminderRows);
      const mail = buildReminderMail(config, items);
      return json(res, 200, { subject: mail.subject, html: mail.html, count: items.length } satisfies ReminderPreview);
    }
    if (action === "/test" && method === "POST") {
      const to = typeof body.to === "string" ? body.to.trim() : "";
      if (!/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(to) || to.length > 255) return fail(res, 400, "Test-Mail an: gültige E-Mail-Adresse angeben.");
      const result = await sendReminder(config, reminderRows, to);
      log(`Monatsmail: Test an ${to} von ${user.username}${ENV.testMode ? " (Testmodus, nicht gesendet)" : ""}`);
      return json(res, 200, { sent: true, testMode: ENV.testMode, items: result.items });
    }
    fail(res, 404, "Unbekannte Adresse.");
  } catch (e) {
    if (e instanceof DbError) return fail(res, e.status, e.message);
    fail(res, 502, `Senden fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
  }
}
