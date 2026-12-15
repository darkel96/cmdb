/** Kunden: Liste, Kundenansicht, Kundenpflege (Anlegen, Ändern, Löschen) und Dokumente direkt am Kunden */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type AreaRow, type CustomerDetailResponse, type CustomerSaveResponse } from "@/lib/areas";
import type { CustomerListResponse, SessionUser } from "@/lib/types";
import { TEST_COUNTRIES } from "@/lib/testData";
import { CUSTOMER_NAME_MAX } from "../customerLinks";
import { permissionsFor } from "../admin";
import { can, type Permissions } from "@/lib/permissions";
import { DbError, createCustomer, deleteCustomer, getCustomer, addCustomerDocument, getDocument, listAreaForCompany, listCustomers, listDocuments, updateCustomer, type CustomerValues, type PendingChange } from "../db";
import { ENV } from "../env";
import { LoginError } from "../ldap";
import { recordChange } from "../history";
import type { HistoryChange } from "@/lib/history";
import { log } from "../log";
import { allowed } from "./auth";
import { readUpload, sendFile } from "./documents";
import { recordTest } from "./history";
import { fail, json, readDb, readJson } from "./http";
import { decorate } from "./masterData";
import { areaRows, testDocuments, testExtra, testRenames, testState } from "./testState";

/** Kundenansicht: Stammdaten, Dokumente und alle Systeme je Bereich; ein nicht lesbarer Bereich verhindert die übrigen nicht */
async function customerDetail(id: number): Promise<CustomerDetailResponse> {
  if (ENV.testMode) {
    const c = testState.customers.find((x) => x.id === id);
    if (!c) throw new DbError("Diesen Kunden gibt es nicht.", 404);
    const systems: Record<string, AreaRow[]> = {};
    for (const area of Object.values(AREAS)) {
      const rows = areaRows(area).filter((r) => r.company === c.name);
      if (rows.length) systems[area.id] = await decorate(area, rows);
    }
    const documents = [
      ...(id % 3 === 0 ? [{ id: id * 10 + 1, name: `Angebot-${c.name.replace(/\W+/g, "-")}.txt`, type: "Angebot" }] : []),
      ...(testDocuments.get(id) ?? []).map(({ id: docId, name }) => ({ id: docId, name, type: "Angebot" })),
    ];
    const extra = testExtra.get(id);
    const customer = { ...c, country: extra?.country ?? TEST_COUNTRIES[id % TEST_COUNTRIES.length], zip: extra?.zip ?? "", address: extra?.address ?? "", email: extra?.email ?? "" };
    return { customer, documents, systems, errors: {}, source: "test" };
  }
  const customer = await getCustomer(id);
  if (!customer) throw new DbError("Diesen Kunden gibt es nicht.", 404);
  const systems: Record<string, AreaRow[]> = {};
  const errors: Record<string, string> = {};
  await Promise.all(
    Object.values(AREAS).map(async (area) => {
      try {
        const rows = await listAreaForCompany(area, customer.name);
        if (rows.length) systems[area.id] = await decorate(area, rows);
      } catch (e) {
        if (!(e instanceof DbError)) throw e;
        errors[area.id] = e.message;
      }
    }),
  );
  let documents: CustomerDetailResponse["documents"] = [];
  let documentsError: string | undefined;
  try {
    documents = await listDocuments(customer);
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    documentsError = e.message;
  }
  return { customer, documents, documentsError, systems, errors, source: "db" };
}

/** Dokument direkt am Kunden hochladen ({name, data: Base64}); gespeichert wie in GAPTEQ (dbo.Anhang, Typ „Angebot“) */
async function uploadDocument(req: IncomingMessage, res: ServerResponse, customerId: number, user: SessionUser): Promise<void> {
  const { name, data } = await readUpload(req);
  try {
    let id: number;
    const change: PendingChange = { username: user.username, area: "kunden", action: "dokument", changes: [{ label: "Datei", new: name }] };
    if (ENV.testMode) {
      if (!testState.customers.some((c) => c.id === customerId)) throw new DbError("Diesen Kunden gibt es nicht.", 404);
      id = ++testState.documentId;
      testDocuments.set(customerId, [...(testDocuments.get(customerId) ?? []), { id, name, data }]);
      await recordTest(change, customerId);
    } else {
      const customer = await getCustomer(customerId);
      if (!customer) throw new DbError("Diesen Kunden gibt es nicht.", 404);
      id = await addCustomerDocument(customer, name, data, change);
    }
    log(`Dokument ${id} (Kunde ${customerId}, ${Math.ceil(data.length / 1024)} KB) hochgeladen von ${user.username}`);
    json(res, 201, { id });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** Download eines Anhangs; Dateiname für den Browser bereinigt */
async function sendDocument(res: ServerResponse, customerId: number, documentId: number): Promise<void> {
  let doc: { name: string; data: Buffer } | null;
  if (ENV.testMode) {
    const c = testState.customers.find((x) => x.id === customerId);
    doc =
      c && documentId === customerId * 10 + 1
        ? { name: `Angebot-${c.name.replace(/\W+/g, "-")}.txt`, data: Buffer.from(`Erfundenes Testdokument für ${c.name}.\n`) }
        : (testDocuments.get(customerId)?.find((d) => d.id === documentId) ?? null);
  } else {
    const customer = await getCustomer(customerId);
    doc = customer ? await getDocument(customer, documentId) : null;
  }
  if (!doc) return fail(res, 404, "Dieses Dokument gibt es nicht.");
  sendFile(res, doc);
}

/** Eingaben für Kunden prüfen: Name Pflicht und höchstens so lang wie die kürzeste verknüpfte Spalte */
function customerValues(raw: unknown, full: boolean): CustomerValues {
  if (!raw || typeof raw !== "object") throw new LoginError("Ungültige Anfrage.", 400);
  const get = (key: string, max: number) => {
    const v = (raw as Record<string, unknown>)[key] ?? "";
    if (typeof v !== "string") throw new LoginError("Ungültiger Wert.", 400);
    if (v.trim().length > max) throw new LoginError(`Höchstens ${max} Zeichen.`, 400);
    return v.trim();
  };
  const values = { name: get("name", CUSTOMER_NAME_MAX), country: get("country", 255), city: get("city", 100), zip: full ? get("zip", 255) : "", address: full ? get("address", 255) : "", email: full ? get("email", 255) : "" };
  if (!values.name) throw new LoginError("Kunde ist ein Pflichtfeld.", 400);
  if (values.email && !/^[^\s@]+@[^\s@]+$/.test(values.email)) throw new LoginError("E-Mail: ungültige Adresse.", 400);
  return values;
}

const CUSTOMER_LABELS: Record<keyof CustomerValues, string> = { name: "Kunde", country: "Land", city: "Stadt", zip: "PLZ", address: "Adresse", email: "E-Mail" };

/** Änderungsverlauf Kunden: angelegt (nur neue Werte) bzw. alt → neu */
function customerChanges(before: Partial<CustomerValues> | null, after: CustomerValues): HistoryChange[] {
  return (Object.keys(CUSTOMER_LABELS) as (keyof CustomerValues)[])
    .filter((k) => String(before?.[k] ?? "") !== String(after[k] ?? "") && (before || after[k]))
    .map((k) => (before ? { label: CUSTOMER_LABELS[k], old: String(before[k] ?? ""), new: String(after[k] ?? "") } : { label: CUSTOMER_LABELS[k], new: String(after[k]) }));
}

async function saveCustomer(req: IncomingMessage, res: ServerResponse, user: SessionUser, id?: number): Promise<void> {
  const values = customerValues((await readJson(req)).values, id !== undefined);
  try {
    if (ENV.testMode) {
      const taken = testState.customers.some((c) => c.name.toLowerCase() === values.name.toLowerCase() && c.id !== id);
      if (taken) throw new DbError(`Den Kunden „${values.name}“ gibt es schon.`, 409);
      if (id === undefined) {
        const newId = Math.max(...testState.customers.map((c) => c.id)) + 1;
        testState.customers = [...testState.customers, { id: newId, name: values.name, city: values.city }].sort((a, b) => a.name.localeCompare(b.name, "de"));
        testExtra.set(newId, { zip: "", address: "", email: "", country: values.country });
        log(`Kunde angelegt (Testmodus): ${newId} von ${user.username}`);
        await recordChange(user.username, "kunden", newId, "angelegt", customerChanges(null, values));
        return json(res, 201, { id: newId } satisfies CustomerSaveResponse);
      }
      const current = testState.customers.find((c) => c.id === id);
      if (!current) throw new DbError("Diesen Kunden gibt es nicht.", 404);
      const extra = testExtra.get(id);
      const before = { name: current.name, city: current.city, country: extra?.country ?? "", zip: extra?.zip ?? "", address: extra?.address ?? "", email: extra?.email ?? "" };
      const renamed: { label: string; count: number }[] = [];
      if (current.name !== values.name) {
        for (const area of Object.values(AREAS)) {
          const count = areaRows(area).filter((r) => r.company === current.name).length;
          if (count) renamed.push({ label: area.plural ?? area.singular, count });
          const licensee = areaRows(area).filter((r) => r.licensee === current.name).length;
          if (licensee) renamed.push({ label: `${area.plural ?? area.singular} (Lizenznehmer)`, count: licensee });
        }
        testRenames.set(current.name, values.name);
      }
      testState.customers = testState.customers.map((c) => (c.id === id ? { ...c, name: values.name, city: values.city } : c)).sort((a, b) => a.name.localeCompare(b.name, "de"));
      testExtra.set(id, { zip: values.zip, address: values.address, email: values.email, country: values.country });
      log(`Kunde geändert (Testmodus): ${id} von ${user.username}`);
      const changes = customerChanges(before, values);
      if (changes.length) await recordChange(user.username, "kunden", id, "geändert", changes);
      return json(res, 200, { id, renamed } satisfies CustomerSaveResponse);
    }
    if (id === undefined) {
      const newId = await createCustomer(values, { username: user.username, area: "kunden", action: "angelegt", changes: customerChanges(null, values) });
      log(`Kunde angelegt: ${newId} von ${user.username}`);
      return json(res, 201, { id: newId } satisfies CustomerSaveResponse);
    }
    // Alter Stand für den Verlauf: in der Transaktion gesperrt gelesen (updateCustomer)
    const { renamed } = await updateCustomer(id, values, { username: user.username, area: "kunden", action: "geändert", changes: (before) => customerChanges(before, values) });
    log(`Kunde geändert: ${id} von ${user.username}${renamed.length ? `, umbenannt in ${renamed.map((r) => `${r.label} (${r.count})`).join(", ")}` : ""}`);
    json(res, 200, { id, renamed } satisfies CustomerSaveResponse);
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Kunde nicht gespeichert (${user.username}): ${e.message}`);
    fail(res, e.status, e.message);
  }
}

async function removeCustomer(res: ServerResponse, user: SessionUser, id: number): Promise<void> {
  try {
    if (ENV.testMode) {
      const c = testState.customers.find((x) => x.id === id);
      if (!c) throw new DbError("Diesen Kunden gibt es nicht.", 404);
      const refs = Object.values(AREAS)
        .map((a) => ({ label: a.plural ?? a.singular, count: areaRows(a).filter((r) => r.company === c.name).length }))
        .filter((r) => r.count);
      if (refs.length) throw new DbError(`Löschen nicht möglich, dem Kunden ist noch etwas zugeordnet: ${refs.map((r) => `${r.label} (${r.count})`).join(", ")}.`, 409);
      testState.customers = testState.customers.filter((x) => x.id !== id);
      await recordChange(user.username, "kunden", id, "gelöscht", [{ label: "Kunde", old: c.name }]);
    } else {
      await deleteCustomer(id, { username: user.username, area: "kunden", action: "gelöscht", changes: (before) => [{ label: "Kunde", old: before.name }] });
    }
    log(`Kunde gelöscht: ${id} von ${user.username}`);
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Kunde nicht gelöscht (${user.username}): ${e.message}`);
    fail(res, e.status, e.message);
  }
}

/** Kundenansicht: nur Bereiche, die die Person lesen darf */
function withoutHiddenAreas(detail: CustomerDetailResponse, permissions: Permissions): CustomerDetailResponse {
  const systems = Object.fromEntries(Object.entries(detail.systems).filter(([area]) => can(permissions, area, "read")));
  const errors = Object.fromEntries(Object.entries(detail.errors).filter(([area]) => can(permissions, area, "read")));
  return { ...detail, systems, errors };
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function customerRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (path === "/api/customers" && method === "GET") {
    if (!(await allowed(req, res, "kunden", "read"))) return true;
    if (ENV.testMode) json(res, 200, { source: "test", items: testState.customers } satisfies CustomerListResponse);
    else {
      try {
        json(res, 200, { source: "db", items: await listCustomers() } satisfies CustomerListResponse);
      } catch (e) {
        if (!(e instanceof DbError)) throw e;
        log(`Kunden nicht lesbar: ${e.message}`);
        fail(res, e.status, e.message);
      }
    }
  } else if (path === "/api/customers" && method === "POST") {
    const user = await allowed(req, res, "kunden", "create");
    if (user) await saveCustomer(req, res, user);
  } else if (/^\/api\/customers\/\d+$/.test(path) && (method === "PUT" || method === "DELETE")) {
    const id = Number(path.split("/")[3]);
    const user = await allowed(req, res, "kunden", method === "PUT" ? "edit" : "delete");
    if (user && method === "PUT") await saveCustomer(req, res, user, id);
    else if (user) await removeCustomer(res, user, id);
  } else if (/^\/api\/customers\/\d+$/.test(path) && method === "GET") {
    const user = await allowed(req, res, "kunden", "read");
    if (user) {
      const permissions = await permissionsFor(user);
      await readDb(res, async () => withoutHiddenAreas(await customerDetail(Number(path.split("/")[3])), permissions));
    }
  } else if (/^\/api\/customers\/\d+\/documents$/.test(path) && method === "POST") {
    const user = await allowed(req, res, "kunden", "edit");
    if (user) await uploadDocument(req, res, Number(path.split("/")[3]), user);
  } else if (/^\/api\/customers\/\d+\/documents\/\d+$/.test(path) && method === "GET") {
    const parts = path.split("/");
    const user = await allowed(req, res, "kunden", "read");
    if (user) {
      try {
        await sendDocument(res, Number(parts[3]), Number(parts[5]));
        log(`Dokument ${parts[5]} (Kunde ${parts[3]}) geladen von ${user.username}`);
      } catch (e) {
        if (!(e instanceof DbError)) throw e;
        fail(res, e.status, e.message);
      }
    }
  } else return false;
  return true;
}
