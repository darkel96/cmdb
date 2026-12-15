/** Systemzustand (/api/health) und CI-Liste (/api/cis) */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CiListResponse, HealthResponse } from "@/lib/types";
import { TEST_CIS } from "@/lib/testData";
import { dbCheck } from "../db";
import { ENV } from "../env";
import { smtpCheck } from "../mail";
import { settings } from "../settings";
import { ldapCheck } from "../ldap";
import { sessionFromRequest } from "../session";
import { fail, json } from "./http";

const startedAt = Date.now();

/** Zustand des Dienstes; Prüfung von LDAP, Datenbank und SMTP nur für Admins */
async function health(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body: HealthResponse = { status: "ok", version: ENV.version, testMode: ENV.testMode };
  if (sessionFromRequest(req)?.role === "admin") {
    const uptimeSeconds = Math.round((Date.now() - startedAt) / 1000);
    if (ENV.testMode) {
      body.details = {
        ldap: { ok: true, target: "Testmodus (kein LDAP)", latencyMs: 0, detail: "Testbenutzer admin und user" },
        db: { ok: true, target: "Testmodus (keine Datenbank)", latencyMs: 0, detail: "Erfundene Daten" },
        smtp: settings("smtp").host
          ? { ok: true, target: `${settings("smtp").host}:${settings("smtp").port}`, latencyMs: 0, detail: "Testmodus: Mails werden nicht gesendet" }
          : { ok: false, target: "(nicht eingerichtet)", error: "Kein SMTP-Server eingetragen." },
        uptimeSeconds,
      };
    } else {
      const [ldap, db, smtp] = await Promise.all([ldapCheck(), dbCheck(), smtpCheck()]);
      body.details = { ldap, db, smtp, uptimeSeconds };
    }
  }
  json(res, 200, body);
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function systemRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/health" && method === "GET") await health(req, res);
  else if (path === "/api/cis" && method === "GET") {
    if (!sessionFromRequest(req)) fail(res, 401, "Nicht angemeldet.");
    else json(res, 200, (ENV.testMode ? { source: "test", items: TEST_CIS } : { source: "none", items: [] }) satisfies CiListResponse);
  } else return false;
  return true;
}
