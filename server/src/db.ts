/**
 * Zugriff auf die SQL-Server-Datenbank. Geschrieben wird nur, was CLAUDE.md freigibt (vorab angelegte Zeilen wie GAPTEQ,
 * freigegebene Tabellen, Schema cmdb); die Struktur der dbo-Tabellen wird nie verändert.
 */
import sql from "mssql";
import type { Area, AreaFormResponse, AreaRow, CustomerDocument } from "@/lib/areas";
import { safeChanges, worthRecording, type HistoryAction, type HistoryChange } from "@/lib/history";
import type { QualityAck, QualityCheckId } from "@/lib/dataQuality";
import type { OsSupportEntry } from "@/lib/osSupport";
import type { ItemRef, Relation } from "@/lib/relations";
import { PMS_AREA, pmsBlocksDelete, pmsChanges, samePrices, type PmsModule, type PmsPrice, type PmsPrices, type PmsResponse } from "@/lib/pms";
import { listTable, type LookupList } from "@/lib/stammdaten";
import type { CheckResult, Customer } from "@/lib/types";
import { CUSTOMER_LINKS } from "./customerLinks";
import { DB_CA, ENV } from "./env";
import { log } from "./log";
import { schemaState } from "./schemaState";
import { settings, type DbSettings } from "./settings";

export class DbError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Eintrag für den Änderungsverlauf, den eine Schreibfunktion in ihrer Transaktion mitschreibt. Die betroffene ID
 * (bei Anlage die neue) setzt die Schreibfunktion selbst.
 */
export interface PendingChange {
  username: string;
  area: string;
  action: HistoryAction;
  changes: HistoryChange[];
}

function target(db: DbSettings = settings("db")): string {
  return db.server ? `${db.server}:${db.port}/${db.database}` : "(nicht eingerichtet)";
}

/** Verbindung aus den Einstellungen (.env bzw. Verwaltung); CA und Zertifikatsprüfung bleiben aus der .env */
function config(max: number, db: DbSettings = settings("db")): sql.config {
  return {
    server: db.server,
    port: db.port,
    database: db.database,
    user: db.user,
    password: db.password,
    connectionTimeout: 8000,
    requestTimeout: 15000,
    pool: { max, min: 0, idleTimeoutMillis: 60_000 },
    options: {
      encrypt: true,
      trustServerCertificate: ENV.dbTrustServerCert,
      ...(DB_CA ? { cryptoCredentialsDetails: { ca: [DB_CA] } } : {}),
    },
  };
}

let shared: Promise<sql.ConnectionPool> | undefined;

/** Nach geänderten Verbindungsdaten: alten Pool schließen, die nächste Abfrage verbindet neu */
export async function resetPool(): Promise<void> {
  const old = shared;
  shared = undefined;
  await old?.then((p) => p.close()).catch(() => undefined);
}

/** Gemeinsamer Pool für Abfragen; nach einem Verbindungsfehler wird beim nächsten Aufruf neu verbunden */
export function pool(): Promise<sql.ConnectionPool> {
  const db = settings("db");
  if (!db.server || !db.user) return Promise.reject(new DbError("Die Datenbank ist nicht eingerichtet.", 503));
  shared ??= new sql.ConnectionPool(config(5)).connect().catch((e) => {
    shared = undefined;
    throw e;
  });
  return shared;
}

/** Fehlermeldungen von SQL Server in verständliche Hinweise übersetzen (ohne Verbindungsdetails) */
function translate(e: unknown, object: string): DbError {
  const number = (e as { number?: number }).number;
  if (number === 229 || number === 230) {
    const write = /\b(UPDATE|INSERT|DELETE)\b/.test(String((e as Error).message));
    return new DbError(`Die CMDB darf ${object} noch nicht ${write ? "ändern (Schreibrecht" : "lesen (Leserecht"} für den Datenbank-Login fehlt).`, 503);
  }
  if (number === 208) return new DbError(`${object} gibt es in der Datenbank nicht.`, 503);
  if (e instanceof DbError) return e;
  // Nur die Fehlernummer, die Meldung kann Werte aus der Datenbank enthalten
  if (number !== undefined) log(`SQL-Fehler ${number} bei ${object}`);
  return new DbError("Die Datenbank ist gerade nicht erreichbar.", 503);
}

/** Neue Transaktion; Verbindungsfehler werden wie die übrigen Fehler übersetzt */
async function beginTransaction(object: string, isolation = sql.ISOLATION_LEVEL.READ_COMMITTED): Promise<sql.Transaction> {
  try {
    const tx = new sql.Transaction(await pool());
    await tx.begin(isolation);
    return tx;
  } catch (e) {
    throw translate(e, object);
  }
}

/**
 * Eintrag in cmdb.ChangeLog in der Transaktion der Änderung: Schlägt er fehl, rollt die Schreibfunktion alles zurück.
 * Fehlt das Schema cmdb (noch nicht eingerichtet), wird wie bisher nur protokolliert und die Änderung nicht verhindert.
 */
export async function insertChangeLog(tx: sql.Transaction, change: PendingChange & { itemId: number }): Promise<void> {
  if (!schemaState.ready) {
    log(`Änderungsverlauf nicht geschrieben (${change.area} ${change.itemId}): Schema cmdb nicht bereit`);
    return;
  }
  try {
    await new sql.Request(tx)
      .input("u", sql.NVarChar(64), change.username)
      .input("a", sql.NVarChar(50), change.area)
      .input("i", sql.Int, change.itemId)
      .input("x", sql.NVarChar(20), change.action)
      .input("c", sql.NVarChar(sql.MAX), JSON.stringify(safeChanges(change.changes)))
      .query("INSERT INTO cmdb.ChangeLog (Username, Area, ItemId, Action, Changes) VALUES (@u, @a, @i, @x, @c)");
  } catch (e) {
    throw translate(e, "cmdb.ChangeLog");
  }
}

/** Verlaufseintrag vor dem Commit, falls übergeben; leere Listen bei „geändert“/„status“ entfallen */
async function writeChange(tx: sql.Transaction, change: PendingChange | undefined, itemId: number): Promise<void> {
  if (change && worthRecording(change.action, change.changes)) await insertChangeLog(tx, { ...change, itemId });
}

export async function listCustomers(): Promise<Customer[]> {
  try {
    const result = await (await pool()).request().query<{ ExportId: number; Kunde: string | null; Stadt: string | null }>(
      "SELECT ExportId, Kunde, Stadt FROM dbo.DS_Kunden ORDER BY Kunde",
    );
    return result.recordset.map((r) => ({ id: r.ExportId, name: (r.Kunde ?? "").trim(), city: (r.Stadt ?? "").trim() }));
  } catch (e) {
    throw translate(e, "dbo.DS_Kunden");
  }
}

/** Tabellen- und Spaltennamen stammen nur aus der festen Beschreibung in src/lib/areas.ts, nie aus Anfragen */
const quote = (name: string) => `[${name.replace(/]/g, "]]")}]`;

/** Tabelle eines Bereichs mit Schema (bestehende in dbo, neue in cmdb) */
function tableOf(area: Area): string {
  return `${area.schema ?? "dbo"}.${quote(area.table)}`;
}

/** Name für Meldungen, z. B. „dbo.Server_manuell“ */
function objectOf(area: Area): string {
  return `${area.schema ?? "dbo"}.${area.table}`;
}

function areaSelect(area: Area): string {
  // Passwortspalte: nur ob etwas hinterlegt ist (1/0), nie der Wert
  const secret = area.secret ? [`CASE WHEN NULLIF(LTRIM(RTRIM(${quote(area.secret.column)})), '') IS NULL THEN 0 ELSE 1 END AS [secretSet]`] : [];
  return ["ID", ...area.fields.map((f) => `${quote(f.column)} AS ${quote(f.key)}`), ...secret].join(", ");
}

// Vorab angelegte Leerzeilen gehören nicht zum Bestand. Sie sind nicht ganz leer (z. B. EOL ist vorbelegt),
// haben aber weder Typ noch Firma; so zählt auch GAPTEQ (Server 64, Switche 34). Ohne Typ-Spalte zählt nur die Firma.
function areaNotEmpty(area: Area): string {
  const columns = area.fields.filter((f) => f.key === "type" || f.key === "company").map((f) => f.column);
  return "(" + columns.map((c) => `NULLIF(LTRIM(RTRIM(${quote(c)})), '') IS NOT NULL`).join(" OR ") + ")";
}

/** Spalte mit dem Kunden: meist Firma, bei Vertragsdaten Kunde */
function companyColumn(area: Area): string {
  return area.fields.find((f) => f.key === "company")?.column ?? "Firma";
}

function toAreaRow(area: Area, r: Record<string, unknown>): AreaRow {
  const row: AreaRow = { id: Number(r.ID) };
  for (const f of area.fields) {
    const v = r[f.key];
    // date → Date um Mitternacht UTC → JJJJ-MM-TT
    row[f.key] = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim();
  }
  if (area.secret) row.secretSet = Number(r.secretSet) ? 1 : 0;
  return row;
}

export async function listArea(area: Area): Promise<AreaRow[]> {
  try {
    const result = await (await pool()).request().query(`SELECT ${areaSelect(area)} FROM ${tableOf(area)} WHERE ${areaNotEmpty(area)} ORDER BY ID`);
    return result.recordset.map((r) => toAreaRow(area, r));
  } catch (e) {
    throw translate(e, objectOf(area));
  }
}

/**
 * Neuer Eintrag wie in GAPTEQ: Die nächste freie, vorab angelegte Leerzeile des Bereichs wird gefüllt.
 * Die Zeile wird beim Auswählen gesperrt (UPDLOCK), gesperrte Zeilen anderer Vorgänge übersprungen (READPAST),
 * und geschrieben wird nur, solange sie noch leer ist. Hat sie in der Zwischenzeit jemand belegt, nimmt die CMDB
 * die nächste. Es werden nur Spalten aus der festen Beschreibung des Bereichs gesetzt.
 */
export async function createAreaRow(area: Area, values: Record<string, string>, change?: PendingChange): Promise<number> {
  const table = `${tableOf(area)}`;
  if (area.identity) return insertAreaRow(area, values, change);
  const free = `NOT ${areaNotEmpty(area)}`;
  const p = await pool();
  for (let attempt = 0; attempt < 3; attempt++) {
    const tx = new sql.Transaction(p);
    await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const pick = await new sql.Request(tx).query<{ ID: number }>(`SELECT TOP 1 ID FROM ${table} WITH (UPDLOCK, ROWLOCK, READPAST) WHERE ${free} ORDER BY ID`);
      const id = pick.recordset[0]?.ID;
      if (id === undefined) throw new DbError(`Im Bereich ${area.singular} ist keine freie Zeile mehr vorhanden.`, 409);
      const request = new sql.Request(tx).input("id", sql.Int, id);
      const sets: string[] = [];
      for (const [i, f] of area.fields.entries()) {
        if (f.key !== "type" && !(f.key in values)) continue;
        const value = f.key === "type" ? area.typeValue : values[f.key].trim();
        request.input(`v${i}`, f.date ? sql.Date : sql.NVarChar(255), value === "" ? null : f.date ? new Date(`${value}T00:00:00Z`) : value);
        sets.push(`${quote(f.column)} = @v${i}`);
      }
      const secret = area.secret && values[area.secret.key];
      if (area.secret && secret) {
        request.input("secret", sql.NVarChar(255), secret);
        sets.push(`${quote(area.secret.column)} = @secret`);
      }
      const update = await request.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE ID = @id AND ${free}`);
      if (update.rowsAffected[0] !== 1) {
        await tx.rollback();
        continue;
      }
      await writeChange(tx, change, id);
      await tx.commit();
      return id;
    } catch (e) {
      await tx.rollback().catch(() => undefined);
      throw translate(e, table.replace(/[[\]]/g, ""));
    }
  }
  throw new DbError("Die freie Zeile wurde gerade anderweitig belegt. Bitte noch einmal speichern.", 409);
}

/**
 * Neuer Eintrag in einem Bereich mit IDENTITY (Schema cmdb): die Datenbank vergibt die nächste Nummer. In einer
 * Transaktion, damit der Verlaufseintrag mit der neuen Nummer dazugehört.
 */
async function insertAreaRow(area: Area, values: Record<string, string>, change?: PendingChange): Promise<number> {
  const tx = await beginTransaction(objectOf(area));
  try {
    const request = new sql.Request(tx);
    const columns: string[] = [];
    const params: string[] = [];
    for (const [i, f] of area.fields.entries()) {
      if (f.key !== "type" && !(f.key in values)) continue;
      const value = f.key === "type" ? area.typeValue : values[f.key].trim();
      request.input(`v${i}`, f.date ? sql.Date : sql.NVarChar(255), value === "" ? null : f.date ? new Date(`${value}T00:00:00Z`) : value);
      columns.push(quote(f.column));
      params.push(`@v${i}`);
    }
    const secret = area.secret && values[area.secret.key];
    if (area.secret && secret) {
      request.input("secret", sql.NVarChar(255), secret);
      columns.push(quote(area.secret.column));
      params.push("@secret");
    }
    const result = await request.query<{ ID: number }>(`INSERT INTO ${tableOf(area)} (${columns.join(", ")}) OUTPUT INSERTED.ID VALUES (${params.join(", ")})`);
    const id = result.recordset[0].ID;
    await writeChange(tx, change, id);
    await tx.commit();
    return id;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, objectOf(area));
  }
}

/** Formular „Anlage“: voraussichtliche nächste freie ID (ohne Sperre, nur zur Anzeige) und Auswahllisten */
export async function areaForm(area: Area): Promise<AreaFormResponse> {
  const p = await pool();
  const options: Record<string, string[]> = {};
  let object = objectOf(area);
  try {
    // GAPTEQ-Tabellen: erste vorab angelegte Leerzeile; IDENTITY: nächster Wert (ohne Zeilen der Startwert)
    const ident = objectOf(area).replace(/'/g, "''");
    const next = await p
      .request()
      .query<{ ID: number | null }>(
        area.identity
          ? `SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM ${tableOf(area)}) OR IDENT_CURRENT('${ident}') <> IDENT_SEED('${ident}') THEN IDENT_CURRENT('${ident}') + IDENT_INCR('${ident}') ELSE IDENT_SEED('${ident}') END AS int) AS ID`
          : `SELECT MIN(ID) AS ID FROM ${tableOf(area)} WHERE NOT ${areaNotEmpty(area)}`,
      );
    for (const f of area.fields) {
      if (!f.options || !area.createFields?.includes(f.key)) continue;
      if (f.options === "customers") {
        object = "dbo.DS_Kunden";
        options[f.key] = (await listCustomers()).map((c) => c.name).filter(Boolean);
      } else if (f.options === "distinct") {
        // Keine Liste in der Datenbank: die Werte, die in der Spalte schon vorkommen
        object = objectOf(area);
        const column = quote(f.column);
        const result = await p.request().query<{ v: string }>(
          `SELECT DISTINCT LTRIM(RTRIM(${column})) AS v FROM ${tableOf(area)} WHERE NULLIF(LTRIM(RTRIM(${column})), '') IS NOT NULL ORDER BY v`,
        );
        options[f.key] = result.recordset.map((r) => r.v);
      } else {
        object = listTable(f.options);
        const column = quote(f.options.column);
        const result = await p.request().query<{ v: string }>(
          `SELECT DISTINCT LTRIM(RTRIM(${column})) AS v FROM ${f.options.schema ?? "dbo"}.${quote(f.options.table)} WHERE NULLIF(LTRIM(RTRIM(${column})), '') IS NOT NULL ORDER BY v`,
        );
        options[f.key] = result.recordset.map((r) => r.v);
      }
    }
    return { nextId: next.recordset[0]?.ID ?? null, options };
  } catch (e) {
    throw translate(e, object);
  }
}

/**
 * Eintrag bearbeiten. Nur belegte Zeilen, nur die übergebenen Felder. Hat sich ein Feld seit dem Öffnen geändert
 * (z. B. von einer anderen Person), wird nicht gespeichert: Abgleich mit den Werten, die die Person gesehen hat.
 */
export async function updateAreaRow(area: Area, id: number, values: Record<string, string>, original: Record<string, string>, change?: PendingChange): Promise<string[]> {
  const table = `${tableOf(area)}`;
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const current = await new sql.Request(tx).input("id", sql.Int, id)
      .query(`SELECT ${areaSelect(area)} FROM ${table} WITH (UPDLOCK, ROWLOCK) WHERE ID = @id AND ${areaNotEmpty(area)}`);
    if (!current.recordset[0]) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
    const row = toAreaRow(area, current.recordset[0]);
    const changedMeanwhile = area.fields.filter((f) => f.key in values && String(row[f.key] ?? "") !== String(original[f.key] ?? ""));
    if (changedMeanwhile.length)
      throw new DbError(`Der Eintrag wurde inzwischen geändert (${changedMeanwhile.map((f) => f.label).join(", ")}). Bitte neu laden und erneut bearbeiten.`, 409);
    const changed = area.fields.filter((f) => f.key in values && values[f.key] !== String(row[f.key] ?? ""));
    // Passwort: nur übergeben, wenn neu eingegeben oder entfernt ("" = entfernen); der alte Wert wird nicht gelesen
    const secretGiven = Boolean(area.secret && area.secret.key in values);
    const secret = area.secret ? values[area.secret.key] : undefined;
    if (changed.length || secretGiven) {
      const request = new sql.Request(tx).input("id", sql.Int, id);
      const sets = changed.map((f, i) => {
        const value = values[f.key];
        request.input(`v${i}`, f.date ? sql.Date : sql.NVarChar(255), value === "" ? null : f.date ? new Date(`${value}T00:00:00Z`) : value);
        return `${quote(f.column)} = @v${i}`;
      });
      if (area.secret && secretGiven) {
        request.input("secret", sql.NVarChar(255), secret || null);
        sets.push(`${quote(area.secret.column)} = @secret`);
      }
      await request.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE ID = @id`);
    }
    await writeChange(tx, change, id);
    await tx.commit();
    return [...changed.map((f) => f.label), ...(area.secret && secretGiven ? [area.secret.label] : [])];
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, objectOf(area));
  }
}

/** Ein Eintrag; null, wenn es ihn nicht gibt oder die Zeile leer ist (gelöscht bzw. vorab angelegt) */
export async function getAreaRow(area: Area, id: number): Promise<AreaRow | null> {
  try {
    const result = await (await pool()).request().input("id", sql.Int, id).query(`SELECT ${areaSelect(area)} FROM ${tableOf(area)} WHERE ID = @id AND ${areaNotEmpty(area)}`);
    return result.recordset[0] ? toAreaRow(area, result.recordset[0]) : null;
  } catch (e) {
    throw translate(e, objectOf(area));
  }
}

/**
 * Eintrag löschen. GAPTEQ-Tabellen (dbo, vorab angelegte Zeilen): die Zeile wird geleert und ist damit wieder frei,
 * ihre Nummer kommt beim nächsten Anlegen wieder dran (kleinste freie Nummer); Vorbelegungen wie EOL „Nein“ wie bei
 * den übrigen Leerzeilen. Bereiche mit IDENTITY (cmdb): echtes DELETE. Hat sich der Eintrag seit dem Öffnen geändert
 * oder hängen noch Dokumente daran (dbo.Anhang, Vertrag_ID = ID), wird nicht gelöscht.
 */
export async function deleteAreaRow(area: Area, id: number, original: Record<string, string>, change?: PendingChange): Promise<void> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  let object = objectOf(area);
  try {
    const current = await new sql.Request(tx).input("id", sql.Int, id)
      .query(`SELECT ${areaSelect(area)} FROM ${tableOf(area)} WITH (UPDLOCK, ROWLOCK) WHERE ID = @id AND ${areaNotEmpty(area)}`);
    if (!current.recordset[0]) throw new DbError(`Diesen Eintrag (${area.singular} ${id}) gibt es nicht.`, 404);
    const row = toAreaRow(area, current.recordset[0]);
    const changedMeanwhile = area.fields.filter((f) => f.key in original && String(row[f.key] ?? "") !== String(original[f.key] ?? ""));
    if (changedMeanwhile.length)
      throw new DbError(`Der Eintrag wurde inzwischen geändert (${changedMeanwhile.map((f) => f.label).join(", ")}). Bitte neu laden.`, 409);
    object = "dbo.Anhang";
    const docs = await new sql.Request(tx).input("id", sql.Int, id).query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.Anhang WHERE Vertrag_ID = @id");
    if (docs.recordset[0].n)
      throw new DbError(`An ${area.singular} ${id} hängen noch ${docs.recordset[0].n} Dokument(e). Die CMDB löscht keine Dokumente; bitte zuerst in GAPTEQ entfernen.`, 409);
    // Oracle-ESL: nur ohne PMS-Module (dbo.PMS_Module.ID = Vertrags-ID); die werden nicht stillschweigend mit gelöscht
    if (area.id === PMS_AREA) {
      object = "dbo.PMS_Module";
      const modules = await new sql.Request(tx).input("id", sql.Int, id).query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.PMS_Module WITH (UPDLOCK, HOLDLOCK) WHERE ID = @id");
      if (modules.recordset[0].n) throw new DbError(pmsBlocksDelete(id, modules.recordset[0].n), 409);
    }
    object = objectOf(area);
    if (area.identity) await new sql.Request(tx).input("id", sql.Int, id).query(`DELETE FROM ${tableOf(area)} WHERE ID = @id`);
    else {
      const request = new sql.Request(tx).input("id", sql.Int, id);
      const sets = area.fields.map((f, i) => {
        request.input(`v${i}`, sql.NVarChar(255), f.defaultValue ?? null);
        return `${quote(f.column)} = @v${i}`;
      });
      if (area.secret) sets.push(`${quote(area.secret.column)} = NULL`);
      await request.query(`UPDATE ${tableOf(area)} SET ${sets.join(", ")} WHERE ID = @id`);
    }
    await writeChange(tx, change, id);
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, object);
  }
}

/** Passwort eines Eintrags (nur über den eigenen Endpunkt mit Recht Bearbeiten); null = Eintrag gibt es nicht */
export async function getAreaSecret(area: Area, id: number): Promise<string | null> {
  if (!area.secret) return null;
  try {
    const result = await (await pool())
      .request()
      .input("id", sql.Int, id)
      .query<{ v: string | null }>(`SELECT ${quote(area.secret.column)} AS v FROM ${tableOf(area)} WHERE ID = @id AND ${areaNotEmpty(area)}`);
    return result.recordset[0] ? String(result.recordset[0].v ?? "") : null;
  } catch (e) {
    throw translate(e, objectOf(area));
  }
}

export interface CustomerRecord {
  id: number;
  name: string;
  country: string;
  city: string;
  zip: string;
  address: string;
  email: string;
}

export type CustomerValues = Omit<CustomerRecord, "id">;

/**
 * Verlaufseintrag für Kunde ändern/löschen: Die Änderungen bildet die Schreibfunktion aus dem Stand, den sie in ihrer
 * Transaktion gesperrt gelesen hat, damit auch bei gleichzeitiger Änderung der richtige alte Wert im Verlauf steht.
 */
export type CustomerChange = Omit<PendingChange, "changes"> & { changes: (before: CustomerRecord) => HistoryChange[] };

const CUSTOMER_SELECT = "SELECT ExportId, Kunde, Land, Stadt, PLZ, Adresse, [E-Mail] AS Mail FROM dbo.DS_Kunden";

function toCustomer(r: Record<string, unknown>): CustomerRecord {
  const t = (v: unknown) => String(v ?? "").trim();
  return { id: Number(r.ExportId), name: t(r.Kunde), country: t(r.Land), city: t(r.Stadt), zip: t(r.PLZ), address: t(r.Adresse), email: t(r.Mail) };
}

export async function getCustomer(id: number): Promise<CustomerRecord | null> {
  try {
    const result = await (await pool()).request().input("id", sql.Int, id).query<Record<string, unknown>>(`${CUSTOMER_SELECT} WHERE ExportId = @id`);
    const r = result.recordset[0];
    return r ? toCustomer(r) : null;
  } catch (e) {
    throw translate(e, "dbo.DS_Kunden");
  }
}

/** Kunde in der Transaktion lesen und bis zum Ende sperren; 404, wenn es ihn nicht (mehr) gibt */
async function lockCustomer(tx: sql.Transaction, id: number): Promise<CustomerRecord> {
  const result = await new sql.Request(tx).input("id", sql.Int, id).query<Record<string, unknown>>(`${CUSTOMER_SELECT} WITH (UPDLOCK) WHERE ExportId = @id`);
  if (!result.recordset[0]) throw new DbError("Diesen Kunden gibt es nicht.", 404);
  return toCustomer(result.recordset[0]);
}

const nullable = (v: string) => (v.trim() === "" ? null : v.trim());

async function nameTaken(request: sql.Request, name: string, exceptId: number): Promise<boolean> {
  const r = await request.input("checkName", sql.NVarChar(255), name).input("exceptId", sql.Int, exceptId)
    .query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.DS_Kunden WHERE LTRIM(RTRIM(Kunde)) = @checkName AND ExportId <> @exceptId");
  return r.recordset[0].n > 0;
}

/** Neuer Kunde (INSERT, die ID vergibt der SQL Server); gleiche Namen sind nicht erlaubt */
export async function createCustomer(values: Pick<CustomerValues, "name" | "country" | "city">, change?: PendingChange): Promise<number> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    if (await nameTaken(new sql.Request(tx), values.name, 0)) throw new DbError(`Den Kunden „${values.name}“ gibt es schon.`, 409);
    const r = await new sql.Request(tx)
      .input("name", sql.NVarChar(255), values.name.trim())
      .input("country", sql.NVarChar(255), nullable(values.country))
      .input("city", sql.NVarChar(100), nullable(values.city))
      .query<{ ExportId: number }>("INSERT INTO dbo.DS_Kunden (Kunde, Land, Stadt) OUTPUT INSERTED.ExportId VALUES (@name, @country, @city)");
    const id = r.recordset[0].ExportId;
    await writeChange(tx, change, id);
    await tx.commit();
    return id;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, "dbo.DS_Kunden");
  }
}

/**
 * Kunde ändern. Ändert sich der Name, wird er in allen verknüpften Tabellen (CUSTOMER_LINKS) mitgeändert,
 * alles in einer Transaktion: Schlägt ein Teil fehl, bleibt nichts geändert.
 */
export async function updateCustomer(id: number, values: CustomerValues, change?: CustomerChange): Promise<{ renamed: { label: string; count: number }[] }> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let object = "dbo.DS_Kunden";
  try {
    const before = await lockCustomer(tx, id);
    const oldName = before.name;
    const newName = values.name.trim();
    const renaming = oldName !== newName;
    if (renaming && (await nameTaken(new sql.Request(tx), newName, id))) throw new DbError(`Den Kunden „${newName}“ gibt es schon.`, 409);
    await new sql.Request(tx)
      .input("id", sql.Int, id)
      .input("name", sql.NVarChar(255), newName)
      .input("country", sql.NVarChar(255), nullable(values.country))
      .input("city", sql.NVarChar(100), nullable(values.city))
      .input("zip", sql.NVarChar(255), nullable(values.zip))
      .input("address", sql.NVarChar(255), nullable(values.address))
      .input("email", sql.NVarChar(255), nullable(values.email))
      .query("UPDATE dbo.DS_Kunden SET Kunde = @name, Land = @country, Stadt = @city, PLZ = @zip, Adresse = @address, [E-Mail] = @email WHERE ExportId = @id");
    const renamed: { label: string; count: number }[] = [];
    if (renaming) {
      for (const link of CUSTOMER_LINKS) {
        object = `${link.schema ?? "dbo"}.${link.table}.${link.column}`;
        const r = await new sql.Request(tx)
          .input("old", sql.NVarChar(255), oldName)
          .input("new", sql.NVarChar(255), newName)
          .query(`UPDATE ${link.schema ?? "dbo"}.${quote(link.table)} SET ${quote(link.column)} = @new WHERE LTRIM(RTRIM(${quote(link.column)})) = @old`);
        if (r.rowsAffected[0]) renamed.push({ label: link.label, count: r.rowsAffected[0] });
      }
    }
    await writeChange(tx, change && { ...change, changes: change.changes(before) }, id);
    await tx.commit();
    return { renamed };
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, object);
  }
}

/** Was in den verknüpften Tabellen noch auf den Kunden verweist (Name oder FirmenID bei Anhängen) */
async function customerReferences(request: () => sql.Request, customer: { id: number; name: string }): Promise<{ label: string; count: number }[]> {
  const refs: { label: string; count: number }[] = [];
  for (const link of CUSTOMER_LINKS) {
    const extra = link.table === "Anhang" ? " OR FirmenID = @id" : "";
    const r = await request()
      .input("name", sql.NVarChar(255), customer.name)
      .input("id", sql.Int, customer.id)
      .query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${link.schema ?? "dbo"}.${quote(link.table)} WHERE LTRIM(RTRIM(${quote(link.column)})) = @name${extra}`);
    if (r.recordset[0].n) refs.push({ label: link.label, count: r.recordset[0].n });
  }
  return refs;
}

/** Kunde löschen, nur wenn nichts mehr auf ihn verweist */
export async function deleteCustomer(id: number, change?: CustomerChange): Promise<void> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const before = await lockCustomer(tx, id);
    const refs = await customerReferences(() => new sql.Request(tx), before);
    if (refs.length) throw new DbError(`Löschen nicht möglich, dem Kunden ist noch etwas zugeordnet: ${refs.map((r) => `${r.label} (${r.count})`).join(", ")}.`, 409);
    await new sql.Request(tx).input("id", sql.Int, id).query("DELETE FROM dbo.DS_Kunden WHERE ExportId = @id");
    await writeChange(tx, change && { ...change, changes: change.changes(before) }, id);
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, "dbo.DS_Kunden bzw. verknüpfte Tabellen");
  }
}

/** Alle Einträge eines Bereichs für eine Firma (Firma ist in den Tabellen Freitext, verglichen ohne Leerzeichen am Rand) */
export async function listAreaForCompany(area: Area, company: string): Promise<AreaRow[]> {
  try {
    const result = await (await pool())
      .request()
      .input("company", sql.NVarChar(255), company)
      .query(`SELECT ${areaSelect(area)} FROM ${tableOf(area)} WHERE LTRIM(RTRIM(${quote(companyColumn(area))})) = @company AND ${areaNotEmpty(area)} ORDER BY ID`);
    return result.recordset.map((r) => toAreaRow(area, r));
  } catch (e) {
    throw translate(e, objectOf(area));
  }
}

/**
 * Globale Suche in einem Bereich: höchstens `limit` Einträge, deren Suchfelder (src/lib/search.ts) das Muster
 * enthalten, dazu die Gesamtzahl. Muster und Grenze gehen nur als Parameter in die Abfrage (pattern aus
 * likePattern: Platzhalter maskiert, klein geschrieben); Spaltennamen stammen aus der festen Beschreibung.
 * id (aus idQuery): zusätzlich der Eintrag mit genau dieser ID, er steht dann vorn.
 */
export async function searchArea(area: Area, fields: string[], pattern: string, limit: number, id: number | null = null): Promise<{ rows: AreaRow[]; total: number }> {
  const columns = area.fields.filter((f) => fields.includes(f.key)).map((f) => f.column);
  if (!columns.length && id === null) return { rows: [], total: 0 };
  const match = [...columns.map((c) => `LOWER(CONVERT(nvarchar(max), ${quote(c)})) LIKE @pattern ESCAPE '\\'`), ...(id !== null ? ["ID = @id"] : [])].join(" OR ");
  const order = id !== null ? "CASE WHEN ID = @id THEN 0 ELSE 1 END, ID" : "ID";
  try {
    const result = await (await pool())
      .request()
      .input("pattern", sql.NVarChar(sql.MAX), pattern)
      .input("limit", sql.Int, limit)
      .input("id", sql.Int, id)
      .query(`SELECT TOP (@limit) ${areaSelect(area)}, COUNT(*) OVER () AS [searchTotal] FROM ${tableOf(area)} WHERE ${areaNotEmpty(area)} AND (${match}) ORDER BY ${order}`);
    return { rows: result.recordset.map((r) => toAreaRow(area, r)), total: Number(result.recordset[0]?.searchTotal ?? 0) };
  } catch (e) {
    throw translate(e, objectOf(area));
  }
}

const PMS_PRICES = "[PMS-Listenpreis] AS listPrice, [Oracle-Lizenzkosten] AS licenseCost, [Oracle-Wartungskosten] AS maintenanceCost";

function toPrices(r: Record<string, unknown>): PmsPrices {
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return { listPrice: num(r.listPrice), licenseCost: num(r.licenseCost), maintenanceCost: num(r.maintenanceCost) };
}

/** PMS-Module aller Oracle-ESL-Verträge und die Preisliste, nur lesend; ohne Leserecht auf die Preisliste nur die Module */
export async function listPms(): Promise<Pick<PmsResponse, "items" | "prices" | "pricesError">> {
  const p = await pool().catch((e: unknown) => {
    throw translate(e, "dbo.PMS_Module");
  });
  let items: PmsModule[];
  try {
    const result = await p
      .request()
      .query(`SELECT PMS_Module_ID AS id, ID AS contractId, LTRIM(RTRIM([PMS-Modul])) AS module, ${PMS_PRICES} FROM dbo.PMS_Module WHERE NULLIF(LTRIM(RTRIM([PMS-Modul])), '') IS NOT NULL ORDER BY contractId, id`);
    items = result.recordset.map((r: Record<string, unknown>) => ({ id: Number(r.id), contractId: Number(r.contractId), module: String(r.module), ...toPrices(r) }));
  } catch (e) {
    throw translate(e, "dbo.PMS_Module");
  }
  try {
    const result = await p.request().query(`SELECT LTRIM(RTRIM([PMS-Modul])) AS module, ${PMS_PRICES} FROM dbo.PMS_Module_Stammdaten ORDER BY [PMS-Modul]`);
    return { items, prices: result.recordset.map((r: Record<string, unknown>) => ({ module: String(r.module), ...toPrices(r) })) };
  } catch (e) {
    return { items, prices: [], pricesError: translate(e, "dbo.PMS_Module_Stammdaten").message };
  }
}

const PMS_ROW = `ID AS contractId, LTRIM(RTRIM([PMS-Modul])) AS module, ${PMS_PRICES}`;

function pmsPriceInputs(request: sql.Request, prices: PmsPrices): sql.Request {
  return request
    .input("lp", sql.Decimal(10, 2), prices.listPrice)
    .input("lc", sql.Decimal(10, 2), prices.licenseCost)
    .input("mc", sql.Decimal(10, 2), prices.maintenanceCost);
}

/**
 * Modul an einen Oracle-ESL-Vertrag hängen (wie GAPTEQ „Anlage PMS-Modul“): Preise aus der Preisliste übernommen.
 * Der Verlaufseintrag gehört zum Vertrag (contractId).
 */
export async function addPmsModule(contractId: number, module: string, change?: PendingChange): Promise<number> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  let object = "dbo.Vertragsdaten";
  try {
    const contract = await new sql.Request(tx)
      .input("id", sql.Int, contractId)
      .query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.Vertragsdaten WHERE ID = @id AND NULLIF(LTRIM(RTRIM(Kunde)), '') IS NOT NULL");
    if (!contract.recordset[0].n) throw new DbError(`Diesen Vertrag (Oracle-ESL ${contractId}) gibt es nicht.`, 404);
    object = "dbo.PMS_Module_Stammdaten";
    const price = await new sql.Request(tx)
      .input("m", sql.VarChar(255), module)
      .query(`SELECT TOP 1 ${PMS_PRICES} FROM dbo.PMS_Module_Stammdaten WHERE LTRIM(RTRIM([PMS-Modul])) = @m`);
    if (!price.recordset[0]) throw new DbError(`„${module}“ steht nicht in der Preisliste.`, 400);
    object = "dbo.PMS_Module";
    // Sperre bis zum Ende, damit dasselbe Modul nicht gleichzeitig zweimal dazukommt
    const twice = await new sql.Request(tx)
      .input("id", sql.Int, contractId)
      .input("m", sql.VarChar(255), module)
      .query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.PMS_Module WITH (UPDLOCK, HOLDLOCK) WHERE ID = @id AND LTRIM(RTRIM([PMS-Modul])) = @m");
    if (twice.recordset[0].n) throw new DbError(`${module} ist an Oracle-ESL ${contractId} schon vorhanden.`, 409);
    const result = await pmsPriceInputs(new sql.Request(tx).input("id", sql.Int, contractId).input("m", sql.VarChar(255), module), toPrices(price.recordset[0])).query<{ id: number }>(
      "INSERT INTO dbo.PMS_Module (ID, [PMS-Modul], [PMS-Listenpreis], [Oracle-Lizenzkosten], [Oracle-Wartungskosten]) OUTPUT INSERTED.PMS_Module_ID AS id VALUES (@id, @m, @lp, @lc, @mc)",
    );
    await writeChange(tx, change, contractId);
    await tx.commit();
    return result.recordset[0].id;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, object);
  }
}

/**
 * Preise eines Moduls am Vertrag ändern (delete: Modul entfernen). Weicht der Stand vom Öffnen ab (inzwischen
 * geändert), wird nichts geschrieben. Den Verlaufseintrag (am Vertrag) bildet die Funktion selbst aus dem Stand vor
 * der Änderung (pmsChanges), weil erst hier feststeht, zu welchem Vertrag das Modul gehört.
 */
export async function changePmsModule(
  id: number,
  original: PmsPrices & { module: string },
  prices: PmsPrices | "delete",
  change?: Omit<PendingChange, "changes">,
): Promise<PmsModule> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const current = await new sql.Request(tx).input("id", sql.Int, id).query(`SELECT ${PMS_ROW} FROM dbo.PMS_Module WITH (UPDLOCK, ROWLOCK) WHERE PMS_Module_ID = @id`);
    const r = current.recordset[0] as Record<string, unknown> | undefined;
    if (!r) throw new DbError("Dieses PMS-Modul gibt es nicht mehr. Bitte neu laden.", 404);
    const before: PmsModule = { id, contractId: Number(r.contractId), module: String(r.module), ...toPrices(r) };
    if (before.module !== original.module || !samePrices(before, original)) throw new DbError("Das PMS-Modul wurde inzwischen geändert. Bitte neu laden.", 409);
    const request = new sql.Request(tx).input("id", sql.Int, id);
    if (prices === "delete") await request.query("DELETE FROM dbo.PMS_Module WHERE PMS_Module_ID = @id");
    else
      await pmsPriceInputs(request, prices).query(
        "UPDATE dbo.PMS_Module SET [PMS-Listenpreis] = @lp, [Oracle-Lizenzkosten] = @lc, [Oracle-Wartungskosten] = @mc WHERE PMS_Module_ID = @id",
      );
    if (change) await writeChange(tx, { ...change, changes: pmsChanges(before, prices) }, before.contractId);
    await tx.commit();
    return before;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, "dbo.PMS_Module");
  }
}

/**
 * Preisliste (Arten der PMS-Module, dbo.PMS_Module_Stammdaten) pflegen. Schlüssel ist der Name. Umbenennen ändert
 * den Namen an den Verträgen mit (dbo.PMS_Module), deren Preise bleiben; Löschen nur, wenn kein Vertrag das Modul hat.
 * Weicht der Stand vom Öffnen ab, wird nichts geschrieben. Rückgabe: Anzahl der mit umbenannten Module an Verträgen.
 */
export async function changePmsPrice(action: "add" | "edit" | "delete", next: PmsPrice | null, original: PmsPrice | null): Promise<number> {
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  let object = "dbo.PMS_Module_Stammdaten";
  const named = (name: string) => new sql.Request(tx).input("m", sql.VarChar(255), name);
  const taken = async (name: string) =>
    (await named(name).query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.PMS_Module_Stammdaten WITH (UPDLOCK, HOLDLOCK) WHERE LTRIM(RTRIM([PMS-Modul])) = @m")).recordset[0].n > 0;
  try {
    let renamed = 0;
    if (action === "add" && next) {
      if (await taken(next.module)) throw new DbError(`„${next.module}“ steht schon in der Preisliste.`, 409);
      await pmsPriceInputs(named(next.module), next).query(
        "INSERT INTO dbo.PMS_Module_Stammdaten ([PMS-Modul], [PMS-Listenpreis], [Oracle-Lizenzkosten], [Oracle-Wartungskosten]) VALUES (@m, @lp, @lc, @mc)",
      );
    } else if (original) {
      const current = await named(original.module).query(`SELECT TOP 1 ${PMS_PRICES} FROM dbo.PMS_Module_Stammdaten WITH (UPDLOCK, ROWLOCK) WHERE LTRIM(RTRIM([PMS-Modul])) = @m`);
      if (!current.recordset[0]) throw new DbError(`„${original.module}“ steht nicht mehr in der Preisliste. Bitte neu laden.`, 404);
      if (!samePrices(toPrices(current.recordset[0]), original)) throw new DbError(`„${original.module}“ wurde inzwischen geändert. Bitte neu laden.`, 409);
      object = "dbo.PMS_Module";
      const used = (await named(original.module).query<{ n: number }>("SELECT COUNT(*) AS n FROM dbo.PMS_Module WHERE LTRIM(RTRIM([PMS-Modul])) = @m")).recordset[0].n;
      object = "dbo.PMS_Module_Stammdaten";
      if (action === "delete") {
        if (used) throw new DbError(`„${original.module}“ hängt noch an ${used} Oracle-ESL-Vertr${used === 1 ? "ag" : "ägen"} und kann nicht gelöscht werden.`, 409);
        await named(original.module).query("DELETE FROM dbo.PMS_Module_Stammdaten WHERE LTRIM(RTRIM([PMS-Modul])) = @m");
      } else if (next) {
        const rename = next.module !== original.module;
        if (rename && (await taken(next.module))) throw new DbError(`„${next.module}“ steht schon in der Preisliste.`, 409);
        await pmsPriceInputs(named(original.module).input("n", sql.VarChar(255), next.module), next).query(
          "UPDATE dbo.PMS_Module_Stammdaten SET [PMS-Modul] = @n, [PMS-Listenpreis] = @lp, [Oracle-Lizenzkosten] = @lc, [Oracle-Wartungskosten] = @mc WHERE LTRIM(RTRIM([PMS-Modul])) = @m",
        );
        if (rename && used) {
          object = "dbo.PMS_Module";
          const r = await named(original.module).input("n", sql.VarChar(255), next.module).query("UPDATE dbo.PMS_Module SET [PMS-Modul] = @n WHERE LTRIM(RTRIM([PMS-Modul])) = @m");
          renamed = r.rowsAffected[0] ?? 0;
        }
      }
    }
    await tx.commit();
    return renamed;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, object);
  }
}

/** Anhänge eines Kunden (ohne Inhalt); zugeordnet über FirmenID oder den Firmennamen */
export async function listDocuments(customer: CustomerRecord): Promise<CustomerDocument[]> {
  try {
    const result = await (await pool())
      .request()
      .input("id", sql.Int, customer.id)
      .input("company", sql.NVarChar(255), customer.name)
      .query<{ ID: number; Filename: string | null; Typ: string | null }>(
        "SELECT ID, Filename, Typ FROM dbo.Anhang WHERE FirmenID = @id OR LTRIM(RTRIM(Firma)) = @company ORDER BY ID",
      );
    return result.recordset.map((r) => ({ id: r.ID, name: (r.Filename ?? "").trim() || `Anhang ${r.ID}`, type: (r.Typ ?? "").trim() }));
  } catch (e) {
    throw translate(e, "dbo.Anhang");
  }
}

/** Inhalt eines Anhangs, nur wenn er zum Kunden gehört */
export async function getDocument(customer: CustomerRecord, documentId: number): Promise<{ name: string; data: Buffer } | null> {
  try {
    const result = await (await pool())
      .request()
      .input("doc", sql.Int, documentId)
      .input("id", sql.Int, customer.id)
      .input("company", sql.NVarChar(255), customer.name)
      .query<{ Filename: string | null; Data: Buffer | null }>(
        "SELECT Filename, Data FROM dbo.Anhang WHERE ID = @doc AND (FirmenID = @id OR LTRIM(RTRIM(Firma)) = @company)",
      );
    const r = result.recordset[0];
    return r?.Data ? { name: (r.Filename ?? "").trim() || `anhang-${documentId}`, data: r.Data } : null;
  } catch (e) {
    throw translate(e, "dbo.Anhang");
  }
}

/**
 * Dokument direkt am Kunden speichern, wie GAPTEQ: neue Zeile in dbo.Anhang mit Typ „Angebot“ und
 * Vertrag_ID = FirmenID = Kunden-ID (ExportId), Firma = Kundenname. Freigegeben am 29.10.2026 (nur INSERT).
 */
export async function addCustomerDocument(customer: CustomerRecord, name: string, data: Buffer, change?: PendingChange): Promise<number> {
  const tx = await beginTransaction("dbo.Anhang");
  try {
    const result = await new sql.Request(tx)
      .input("id", sql.Int, customer.id)
      .input("company", sql.VarChar(255), customer.name)
      .input("name", sql.VarChar(255), name)
      .input("data", sql.VarBinary(sql.MAX), data)
      .query<{ ID: number }>(
        "INSERT INTO dbo.Anhang (Vertrag_ID, FirmenID, Firma, Typ, Filename, Data) OUTPUT INSERTED.ID VALUES (@id, @id, @company, 'Angebot', @name, @data)",
      );
    await writeChange(tx, change, customer.id);
    await tx.commit();
    return result.recordset[0].ID;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, "dbo.Anhang");
  }
}

/** Dokumente eines Systems wie in GAPTEQ: dbo.Anhang mit Vertrag_ID = ID des Systems (Nummernkreise sind eindeutig) */
export async function listSystemDocuments(id: number): Promise<CustomerDocument[]> {
  try {
    const result = await (await pool())
      .request()
      .input("id", sql.Int, id)
      .query<{ ID: number; Filename: string | null; Typ: string | null }>("SELECT ID, Filename, Typ FROM dbo.Anhang WHERE Vertrag_ID = @id ORDER BY ID");
    return result.recordset.map((r) => ({ id: r.ID, name: (r.Filename ?? "").trim() || `Anhang ${r.ID}`, type: (r.Typ ?? "").trim() }));
  } catch (e) {
    throw translate(e, "dbo.Anhang");
  }
}

export async function getSystemDocument(id: number, documentId: number): Promise<{ name: string; data: Buffer } | null> {
  try {
    const result = await (await pool())
      .request()
      .input("doc", sql.Int, documentId)
      .input("id", sql.Int, id)
      .query<{ Filename: string | null; Data: Buffer | null }>("SELECT Filename, Data FROM dbo.Anhang WHERE ID = @doc AND Vertrag_ID = @id");
    const r = result.recordset[0];
    return r?.Data ? { name: (r.Filename ?? "").trim() || `anhang-${documentId}`, data: r.Data } : null;
  } catch (e) {
    throw translate(e, "dbo.Anhang");
  }
}

/**
 * Dokument an ein System hängen, wie GAPTEQ: Vertrag_ID = ID, Typ = Systemart (z. B. „PRTG“), dazu Firma und
 * FirmenID des Kunden, damit es auch in der Kundenansicht erscheint. Freigabe INSERT auf dbo.Anhang (29.10.2026).
 */
export async function addSystemDocument(area: Area, row: AreaRow, name: string, data: Buffer, change?: PendingChange): Promise<number> {
  let object = "dbo.DS_Kunden";
  const tx = await beginTransaction(object);
  try {
    const company = String(row.company ?? "").trim();
    const customer = company
      ? (await new sql.Request(tx).input("name", sql.NVarChar(255), company).query<{ ExportId: number }>("SELECT TOP 1 ExportId FROM dbo.DS_Kunden WHERE LTRIM(RTRIM(Kunde)) = @name")).recordset[0]
      : undefined;
    object = "dbo.Anhang";
    const result = await new sql.Request(tx)
      .input("id", sql.Int, row.id)
      .input("customer", sql.Int, customer?.ExportId ?? null)
      .input("company", sql.VarChar(255), company || null)
      .input("type", sql.VarChar(255), area.typeValue)
      .input("name", sql.VarChar(255), name)
      .input("data", sql.VarBinary(sql.MAX), data)
      .query<{ ID: number }>(
        "INSERT INTO dbo.Anhang (Vertrag_ID, FirmenID, Firma, Typ, Filename, Data) OUTPUT INSERTED.ID VALUES (@id, @customer, @company, @type, @name, @data)",
      );
    await writeChange(tx, change, row.id);
    await tx.commit();
    return result.recordset[0].ID;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, object);
  }
}

// ---------- Support-Ende je Betriebssystem (cmdb.OsSupport) ----------

const isoDate = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : "");

export async function listOsSupport(): Promise<OsSupportEntry[]> {
  try {
    const r = await (await pool()).request().query<{ Name: string; MainstreamEnde: Date | null; ExtendedEnde: Date | null; ChangedBy: string | null }>(
      "SELECT Name, MainstreamEnde, ExtendedEnde, ChangedBy FROM cmdb.OsSupport ORDER BY Name",
    );
    return r.recordset.map((x) => ({ name: x.Name, mainstreamEnd: isoDate(x.MainstreamEnde), extendedEnd: isoDate(x.ExtendedEnde), changedBy: x.ChangedBy ?? undefined }));
  } catch (e) {
    throw translate(e, "cmdb.OsSupport");
  }
}

/** Daten eines Betriebssystems setzen (leer = kein Datum) */
export async function saveOsSupport(name: string, mainstreamEnd: string, extendedEnd: string, user: string): Promise<void> {
  const d = (v: string) => (v ? new Date(`${v}T00:00:00Z`) : null);
  try {
    await (await pool())
      .request()
      .input("n", sql.NVarChar(255), name)
      .input("m", sql.Date, d(mainstreamEnd))
      .input("e", sql.Date, d(extendedEnd))
      .input("u", sql.NVarChar(64), user)
      .query(`MERGE cmdb.OsSupport AS t USING (SELECT @n AS Name) AS s ON t.Name = s.Name
        WHEN MATCHED THEN UPDATE SET MainstreamEnde = @m, ExtendedEnde = @e, ChangedBy = @u, ChangedAt = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (Name, MainstreamEnde, ExtendedEnde, ChangedBy) VALUES (@n, @m, @e, @u);`);
  } catch (e) {
    throw translate(e, "cmdb.OsSupport");
  }
}

/** Server-OS in den Stammdaten umbenannt oder gelöscht: Support-Daten mitnehmen bzw. entfernen */
export async function followOsRename(old: string, value: string | null): Promise<void> {
  try {
    const r = (await pool()).request().input("o", sql.NVarChar(255), old);
    if (value === null) await r.query("DELETE FROM cmdb.OsSupport WHERE Name = @o");
    else await r.input("n", sql.NVarChar(255), value).query("IF NOT EXISTS (SELECT 1 FROM cmdb.OsSupport WHERE Name = @n) UPDATE cmdb.OsSupport SET Name = @n WHERE Name = @o");
  } catch (e) {
    throw translate(e, "cmdb.OsSupport");
  }
}

// ---------- Beziehungen zwischen Systemen (cmdb.Relation) ----------

type RelationRecord = { Id: number; AreaA: string; ItemA: number; AreaB: string; ItemB: number; Note: string | null; Username: string; At: Date };
const RELATION_COLUMNS = "Id, AreaA, ItemA, AreaB, ItemB, Note, Username, At";
const toRelation = (x: RelationRecord): Relation => ({
  id: x.Id,
  a: { area: x.AreaA, id: x.ItemA },
  b: { area: x.AreaB, id: x.ItemB },
  note: x.Note ?? "",
  by: x.Username,
  at: x.At.toISOString(),
});

/** Beziehungen eines Eintrags (in beide Richtungen) */
export async function listRelations(ref: ItemRef): Promise<Relation[]> {
  try {
    const r = await (await pool())
      .request()
      .input("a", sql.NVarChar(40), ref.area)
      .input("i", sql.Int, ref.id)
      .query<RelationRecord>(`SELECT ${RELATION_COLUMNS} FROM cmdb.Relation WHERE (AreaA = @a AND ItemA = @i) OR (AreaB = @a AND ItemB = @i) ORDER BY Id`);
    return r.recordset.map(toRelation);
  } catch (e) {
    throw translate(e, "cmdb.Relation");
  }
}

export async function getRelation(id: number): Promise<Relation | null> {
  try {
    const r = await (await pool()).request().input("id", sql.Int, id).query<RelationRecord>(`SELECT ${RELATION_COLUMNS} FROM cmdb.Relation WHERE Id = @id`);
    return r.recordset[0] ? toRelation(r.recordset[0]) : null;
  } catch (e) {
    throw translate(e, "cmdb.Relation");
  }
}

/** Beziehung anlegen (Paar schon in fester Reihenfolge), mit Verlauf an beiden Einträgen in derselben Transaktion */
export async function addRelation(a: ItemRef, b: ItemRef, note: string, username: string, changes: (PendingChange & { itemId: number })[]): Promise<number> {
  const tx = await beginTransaction("cmdb.Relation");
  try {
    const r = await new sql.Request(tx)
      .input("aa", sql.NVarChar(40), a.area)
      .input("ia", sql.Int, a.id)
      .input("ab", sql.NVarChar(40), b.area)
      .input("ib", sql.Int, b.id)
      .input("n", sql.NVarChar(255), note || null)
      .input("u", sql.NVarChar(64), username)
      .query<{ Id: number }>("INSERT INTO cmdb.Relation (AreaA, ItemA, AreaB, ItemB, Note, Username) OUTPUT INSERTED.Id VALUES (@aa, @ia, @ab, @ib, @n, @u)");
    for (const change of changes) await writeChange(tx, change, change.itemId);
    await tx.commit();
    return r.recordset[0].Id;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    const number = (e as { number?: number }).number;
    if (number === 2627 || number === 2601) throw new DbError("Diese Beziehung gibt es schon.", 409);
    throw translate(e, "cmdb.Relation");
  }
}

/** Beziehung entfernen, mit Verlauf an beiden Einträgen; false, wenn es sie nicht (mehr) gibt */
export async function deleteRelation(id: number, changes: (PendingChange & { itemId: number })[]): Promise<boolean> {
  const tx = await beginTransaction("cmdb.Relation");
  try {
    const r = await new sql.Request(tx).input("id", sql.Int, id).query("DELETE FROM cmdb.Relation WHERE Id = @id");
    if (!r.rowsAffected[0]) {
      await tx.rollback();
      return false;
    }
    for (const change of changes) await writeChange(tx, change, change.itemId);
    await tx.commit();
    return true;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, "cmdb.Relation");
  }
}

// ---------- Datenqualität: Vermerke „geprüft“ (cmdb.QualityAck) ----------

export async function listQualityAcks(): Promise<QualityAck[]> {
  try {
    const r = await (await pool()).request().query<{ Area: string; ItemId: number; CheckId: string; Problem: string; Note: string | null; Username: string; At: Date }>(
      "SELECT Area, ItemId, CheckId, Problem, Note, Username, At FROM cmdb.QualityAck",
    );
    return r.recordset.map((x) => ({ area: x.Area, id: x.ItemId, check: x.CheckId as QualityCheckId, problem: x.Problem, note: x.Note ?? "", by: x.Username, at: x.At.toISOString() }));
  } catch (e) {
    throw translate(e, "cmdb.QualityAck");
  }
}

/** Vermerk setzen oder ersetzen */
export async function saveQualityAck(ack: Omit<QualityAck, "at">): Promise<void> {
  try {
    await (await pool())
      .request()
      .input("a", sql.NVarChar(40), ack.area)
      .input("i", sql.Int, ack.id)
      .input("c", sql.NVarChar(40), ack.check)
      .input("p", sql.NVarChar(1000), ack.problem)
      .input("n", sql.NVarChar(500), ack.note || null)
      .input("u", sql.NVarChar(64), ack.by)
      .query(`MERGE cmdb.QualityAck AS t USING (SELECT @a AS Area, @i AS ItemId, @c AS CheckId) AS s
        ON t.Area = s.Area AND t.ItemId = s.ItemId AND t.CheckId = s.CheckId
        WHEN MATCHED THEN UPDATE SET Problem = @p, Note = @n, Username = @u, At = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (Area, ItemId, CheckId, Problem, Note, Username) VALUES (@a, @i, @c, @p, @n, @u);`);
  } catch (e) {
    throw translate(e, "cmdb.QualityAck");
  }
}

export async function deleteQualityAck(area: string, id: number, check: string): Promise<void> {
  try {
    await (await pool())
      .request()
      .input("a", sql.NVarChar(40), area)
      .input("i", sql.Int, id)
      .input("c", sql.NVarChar(40), check)
      .query("DELETE FROM cmdb.QualityAck WHERE Area = @a AND ItemId = @i AND CheckId = @c");
  } catch (e) {
    throw translate(e, "cmdb.QualityAck");
  }
}

// ---------- Stammdaten (DD_*-Tabellen ohne Schlüssel: Zeilen werden über ihren Wert angesprochen) ----------

export async function lookupValues(list: LookupList): Promise<string[]> {
  const column = quote(list.column);
  try {
    const r = await (await pool()).request().query<{ v: string }>(
      `SELECT DISTINCT LTRIM(RTRIM(${column})) AS v FROM ${list.schema ?? "dbo"}.${quote(list.table)} WHERE NULLIF(LTRIM(RTRIM(${column})), '') IS NOT NULL ORDER BY v`,
    );
    return r.recordset.map((x) => x.v);
  } catch (e) {
    throw translate(e, listTable(list));
  }
}

/** Wert hinzufügen, ändern (old → value) oder löschen (value leer); doppelte Werte werden abgelehnt */
export async function changeLookup(list: LookupList, action: "add" | "rename" | "delete", value: string, old?: string): Promise<void> {
  const table = `${list.schema ?? "dbo"}.${quote(list.table)}`;
  const column = quote(list.column);
  const tx = new sql.Transaction(await pool());
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const exists = async (v: string) =>
      (await new sql.Request(tx).input("v", sql.VarChar(list.maxLength), v).query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WITH (UPDLOCK) WHERE LTRIM(RTRIM(${column})) = @v`)).recordset[0].n > 0;
    if (action === "add") {
      if (await exists(value)) throw new DbError(`„${value}“ steht schon in der Liste ${list.label}.`, 409);
      await new sql.Request(tx).input("v", sql.VarChar(list.maxLength), value).query(`INSERT INTO ${table} (${column}) VALUES (@v)`);
    } else if (action === "rename") {
      if (!old || !(await exists(old))) throw new DbError(`„${old ?? ""}“ steht nicht in der Liste ${list.label}.`, 404);
      if (value !== old && (await exists(value))) throw new DbError(`„${value}“ steht schon in der Liste ${list.label}.`, 409);
      await new sql.Request(tx).input("v", sql.VarChar(list.maxLength), value).input("old", sql.VarChar(list.maxLength), old)
        .query(`UPDATE ${table} SET ${column} = @v WHERE LTRIM(RTRIM(${column})) = @old`);
    } else {
      if (!(await exists(value))) throw new DbError(`„${value}“ steht nicht in der Liste ${list.label}.`, 404);
      await new sql.Request(tx).input("v", sql.VarChar(list.maxLength), value).query(`DELETE FROM ${table} WHERE LTRIM(RTRIM(${column})) = @v`);
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    throw translate(e, listTable(list));
  }
}

/** Verbindungstest mit eigener Verbindung: nur Version, Datenbank und Login */
/** Verbindungstest; mit db neue Werte aus der Verwaltung vor dem Speichern prüfen */
export async function dbCheck(db: DbSettings = settings("db")): Promise<CheckResult> {
  if (!db.server || !db.user) return { ok: false, target: target(db), error: "Server und Benutzer der Datenbank fehlen." };
  const started = Date.now();
  const check = new sql.ConnectionPool(config(1, db));
  try {
    await check.connect();
    const result = await check.request().query<{ version: string; db: string; login: string }>(
      "SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(32)) AS version, DB_NAME() AS db, SUSER_SNAME() AS login",
    );
    const row = result.recordset[0];
    return { ok: true, target: target(db), latencyMs: Date.now() - started, detail: `SQL Server ${row.version} · Datenbank ${row.db} · Login ${row.login}` };
  } catch (e) {
    return { ok: false, target: target(db), latencyMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
  } finally {
    await check.close().catch(() => undefined);
  }
}
