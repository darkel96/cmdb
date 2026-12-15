/** Dokumente an Systemen (/api/areas/<bereich>/<id>/documents) und gemeinsame Hilfen für Hoch- und Herunterladen */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type Area } from "@/lib/areas";
import { DbError, getAreaRow, addSystemDocument, getSystemDocument, listSystemDocuments, type PendingChange } from "../db";
import { ENV } from "../env";
import { LoginError } from "../ldap";
import { log } from "../log";
import { sessionFromRequest } from "../session";
import { allowed } from "./auth";
import { recordTest } from "./history";
import { MAX_DOCUMENT, MAX_DOCUMENT_BODY, fail, json, readJson } from "./http";
import { areaRows, testState, testSystemDocuments } from "./testState";

/** Hochgeladene Datei aus der Anfrage ({name, data: Base64}) prüfen; für Kunden und Systeme gleich */
export async function readUpload(req: IncomingMessage): Promise<{ name: string; data: Buffer }> {
  const body = await readJson(req, MAX_DOCUMENT_BODY);
  // Nur der Dateiname, ohne Pfad; Steuerzeichen raus
  const name = (typeof body.name === "string" ? body.name : "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f]/g, "").trim();
  if (!name) throw new LoginError("Dateiname fehlt.", 400);
  if (name.length > 255) throw new LoginError("Der Dateiname ist zu lang (höchstens 255 Zeichen).", 400);
  if (typeof body.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) throw new LoginError("Ungültiger Dateiinhalt.", 400);
  const data = Buffer.from(body.data, "base64");
  if (data.length === 0) throw new LoginError("Die Datei ist leer.", 400);
  if (data.length > MAX_DOCUMENT) throw new LoginError("Die Datei ist zu gross (höchstens 15 MB).", 413);
  return { name, data };
}

/** Dokumente eines Systems: Liste (GET …/documents), Download (GET …/documents/<id>), Hochladen (POST …/documents) */
async function systemDocuments(req: IncomingMessage, res: ServerResponse, area: Area, id: number, documentId: number | undefined, method: string): Promise<void> {
  const user = await allowed(req, res, area.id, method === "POST" ? "edit" : "read");
  if (!user) return;
  try {
    const row = ENV.testMode ? areaRows(area).find((r) => r.id === id) : await getAreaRow(area, id);
    if (!row) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
    const key = `${area.id}:${id}`;
    if (method === "POST") {
      const { name, data } = await readUpload(req);
      let docId: number;
      const change: PendingChange = { username: user.username, area: area.id, action: "dokument", changes: [{ label: "Datei", new: name }] };
      if (ENV.testMode) {
        docId = ++testState.documentId;
        testSystemDocuments.set(key, [...(testSystemDocuments.get(key) ?? []), { id: docId, name, data }]);
        await recordTest(change, id);
      } else docId = await addSystemDocument(area, row, name, data, change);
      log(`Dokument ${docId} (${area.singular} ${id}, ${Math.ceil(data.length / 1024)} KB) hochgeladen von ${user.username}`);
      return json(res, 201, { id: docId });
    }
    if (documentId === undefined) {
      const documents = ENV.testMode
        ? (testSystemDocuments.get(key) ?? []).map((d) => ({ id: d.id, name: d.name, type: area.typeValue }))
        : await listSystemDocuments(id);
      return json(res, 200, { documents });
    }
    const doc = ENV.testMode ? (testSystemDocuments.get(key)?.find((d) => d.id === documentId) ?? null) : await getSystemDocument(id, documentId);
    if (!doc) return fail(res, 404, "Dieses Dokument gibt es nicht.");
    log(`Dokument ${documentId} (${area.singular} ${id}) geladen von ${user.username}`);
    sendFile(res, doc);
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** Datei an den Browser; Dateiname bereinigt */
export function sendFile(res: ServerResponse, doc: { name: string; data: Buffer }): void {
  const ascii = doc.name.replace(/[^\w.\- ]+/g, "_");
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": doc.data.length,
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
    "Cache-Control": "no-store",
  });
  res.end(doc.data);
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function documentRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (/^\/api\/areas\/[a-z-]+\/\d+\/documents(\/\d+)?$/.test(path) && (method === "GET" || method === "POST")) {
    const [, , , areaId, rawId, , rawDoc] = path.split("/");
    const area = Object.hasOwn(AREAS, areaId) ? AREAS[areaId] : undefined;
    if (!area?.createFields || area.noDocuments || (method === "POST" && rawDoc)) fail(res, sessionFromRequest(req) ? 404 : 401, sessionFromRequest(req) ? "Unbekannte Adresse." : "Nicht angemeldet.");
    else await systemDocuments(req, res, area, Number(rawId), rawDoc ? Number(rawDoc) : undefined, method);
  } else return false;
  return true;
}
