/**
 * Integrationstests für db.ts gegen einen echten SQL Server (npm run test:db, vitest.db.config.ts). Die Datenbank legt
 * server/test-db/globalSetup.ts bei jedem Lauf leer an (dbo wie GAPTEQ, erfundene Testzeilen aus dbo-schema.sql).
 * Die Tests einer Gruppe bauen aufeinander auf und laufen in der Reihenfolge der Datei.
 */
import { readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AREAS } from "@/lib/areas";
import { PMS_AREA } from "@/lib/pms";
import { likePattern, searchFields } from "@/lib/search";
import { LOOKUP_LISTS } from "@/lib/stammdaten";
import { expectDbError, hasTestDb, lastLogId, logSince, q } from "../test-db/helpers";
import { initAdminStore, schemaState } from "./admin";
import {
  addPmsModule,
  areaForm,
  changeLookup,
  changePmsModule,
  changePmsPrice,
  addRelation,
  createAreaRow,
  createCustomer,
  deleteAreaRow,
  deleteCustomer,
  deleteQualityAck,
  deleteRelation,
  getAreaRow,
  getAreaSecret,
  getCustomer,
  getRelation,
  listArea,
  listPms,
  listQualityAcks,
  listRelations,
  lookupValues,
  pool,
  resetPool,
  saveQualityAck,
  searchArea,
  updateAreaRow,
  updateCustomer,
  type CustomerValues,
  type PendingChange,
} from "./db";
import { migrate } from "./migrations";

const server = AREAS.server;
const label = (key: string) => server.fields.find((f) => f.key === key)!.label;
const change = (action: PendingChange["action"], area = "server", username = "test.person"): PendingChange => ({ username, area, action, changes: [] });

/** Verlaufseintrag scheitert für diesen Anmeldenamen (CHECK-Constraint), alles andere bleibt unberührt */
const FAILING_USER = "verlauf-fehler";

async function withFailingChangeLog(run: () => Promise<void>): Promise<void> {
  await q(`ALTER TABLE cmdb.ChangeLog ADD CONSTRAINT CK_Test_VerlaufFehler CHECK (Username <> N'${FAILING_USER}')`);
  try {
    await run();
  } finally {
    await q("ALTER TABLE cmdb.ChangeLog DROP CONSTRAINT CK_Test_VerlaufFehler");
  }
}

describe.skipIf(!hasTestDb)("SQL Server: db.ts", () => {
  beforeAll(async () => {
    await initAdminStore();
    expect(schemaState.error).toBeUndefined();
    expect(schemaState.ready).toBe(true);
  });

  afterAll(async () => {
    await resetPool();
  });

  describe("Migrationen", () => {
    it("sind alle auf der leeren Datenbank eingespielt", async () => {
      const files = readdirSync(new URL("../migrations", import.meta.url))
        .filter((f) => /^\d{3}_.+\.sql$/.test(f))
        .map((f) => f.replace(/\.sql$/, ""))
        .sort();
      const rows = await q<{ Version: number; Name: string }>("SELECT Version, Name FROM cmdb.SchemaVersion ORDER BY Version");
      expect(rows.map((r) => r.Name)).toEqual(files);
      expect(rows.map((r) => r.Version)).toEqual(files.map((_, i) => i + 1));
    });

    it("sind idempotent: ein zweiter Lauf ändert nichts", async () => {
      const count = async (table: string) => (await q<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
      const before = { versions: await count("cmdb.SchemaVersion"), permissions: await count("cmdb.RolePermission"), types: await count("cmdb.VmServertyp") };
      await migrate(await pool());
      await initAdminStore();
      expect(schemaState.ready).toBe(true);
      expect({ versions: await count("cmdb.SchemaVersion"), permissions: await count("cmdb.RolePermission"), types: await count("cmdb.VmServertyp") }).toEqual(before);
      const duplicates = await q("SELECT RoleId, Area FROM cmdb.RolePermission GROUP BY RoleId, Area HAVING COUNT(*) > 1");
      expect(duplicates).toEqual([]);
    });

    it("übernehmen Daten aus dbo (005: Servertypen) und setzen den Nummernkreis von KEPWARE", async () => {
      const types = await q<{ Servertyp: string }>("SELECT Servertyp FROM cmdb.VmServertyp ORDER BY Servertyp");
      expect(types.map((t) => t.Servertyp)).toEqual(["Applikationsserver", "Datenbankserver"]);
      const seed = await q<{ s: number }>("SELECT CAST(IDENT_SEED('cmdb.KEPware') AS int) AS s");
      expect(seed[0].s).toBe(130000);
    });
  });

  describe("Bereiche lesen", () => {
    it("jeder Bereich: Liste, Formular mit Auswahllisten (alle Spalten aus areas.ts gibt es)", async () => {
      for (const area of Object.values(AREAS)) {
        await expect(listArea(area), area.id).resolves.toBeInstanceOf(Array);
        const form = await areaForm(area);
        for (const f of area.fields) if (f.options && area.createFields?.includes(f.key)) expect(form.options[f.key], `${area.id}.${f.key}`).toBeInstanceOf(Array);
      }
    });

    it("Leerzeilen zählen nicht zum Bestand, nächste freie ID ist die kleinste Lücke", async () => {
      expect((await listArea(server)).map((r) => r.id)).toEqual([10000, 10001, 10003]);
      const form = await areaForm(server);
      expect(form.nextId).toBe(10002);
      expect(form.options.company).toContain("Alpha Lager GmbH");
      expect(form.options.manufacturer).toEqual(["Hersteller A", "Hersteller B"]);
    });

    it("Globale Suche: Groß/Kleinschreibung egal, Grenze mit Gesamtzahl, Platzhalter nur als Text, ohne Leerzeilen", async () => {
      const fields = searchFields(server).map((f) => f.key);
      const alpha = await searchArea(server, fields, likePattern("ALPHA lager"), 20);
      expect(alpha.rows.map((r) => r.id)).toEqual([10000, 10003]);
      expect(alpha.total).toBe(2);
      const limited = await searchArea(server, fields, likePattern("alpha"), 1);
      expect(limited.rows.map((r) => r.id)).toEqual([10000]);
      expect(limited.total).toBe(2);
      // % und _ sind maskiert: kein Treffer, obwohl sie in LIKE sonst alles träfen
      expect((await searchArea(server, fields, likePattern("%"), 20)).total).toBe(0);
      expect((await searchArea(server, fields, likePattern("_"), 20)).total).toBe(0);
      // Vorbelegtes EOL „Nein“ der Leerzeilen: nur belegte Zeilen zählen
      for (const r of (await searchArea(server, fields, likePattern("nein"), 20)).rows) expect([10000, 10001, 10003]).toContain(r.id);
      // Zahl als ID: genau dieser Eintrag; eine vorab angelegte Leerzeile nicht
      expect((await searchArea(server, fields, likePattern("10003"), 20, 10003)).rows.map((r) => r.id)).toEqual([10003]);
      expect((await searchArea(server, fields, likePattern("10002"), 20, 10002)).total).toBe(0);
    });

    it("nchar-Spalte (Windows-Systeme): Firma ohne Leerzeichen am Rand", async () => {
      const rows = await listArea(AREAS.windows);
      expect(rows.find((r) => r.id === 120000)?.company).toBe("Delta Versand GmbH");
    });

    it("Auswahllisten (Stammdaten): hinzufügen, umbenennen, löschen, doppelte Werte abgelehnt", async () => {
      const list = LOOKUP_LISTS.find((l) => l.table === "DD_Hersteller")!;
      await changeLookup(list, "add", "Hersteller C");
      await expectDbError(changeLookup(list, "add", "Hersteller C"), 409);
      await changeLookup(list, "rename", "Hersteller D", "Hersteller C");
      expect(await lookupValues(list)).toEqual(["Hersteller A", "Hersteller B", "Hersteller D"]);
      await changeLookup(list, "delete", "Hersteller D");
      expect(await lookupValues(list)).toEqual(["Hersteller A", "Hersteller B"]);
    });
  });

  describe("GAPTEQ-Bereich (dbo, vorab angelegte Zeilen)", () => {
    it("Anlegen füllt die kleinste freie Leerzeile und schreibt den Verlauf", async () => {
      const log = await lastLogId();
      const id = await createAreaRow(server, { company: "Alpha Lager GmbH", model: "Modell N1", deliveredOn: "2026-01-15" }, change("angelegt", "server", "test.anlage"));
      expect(id).toBe(10002);
      const row = await getAreaRow(server, id);
      expect(row).toMatchObject({ id, type: "Server", company: "Alpha Lager GmbH", model: "Modell N1", deliveredOn: "2026-01-15", eol: "Nein" });
      expect(await logSince(log)).toMatchObject([{ Username: "test.anlage", Area: "server", ItemId: 10002, Action: "angelegt" }]);
      expect(await createAreaRow(server, { company: "Alpha Lager GmbH", model: "Modell N2" })).toBe(10004);
    });

    it("Bearbeiten: parallele Änderung wird erkannt (409), dann kein Verlauf und nichts geschrieben", async () => {
      const log = await lastLogId();
      await expectDbError(updateAreaRow(server, 10002, { model: "Modell X" }, { model: "Modell alt" }, change("geändert")), 409, new RegExp(label("model")));
      expect((await getAreaRow(server, 10002))?.model).toBe("Modell N1");
      expect(await logSince(log)).toEqual([]);
    });

    it("Bearbeiten: nur geänderte Felder, Verlauf in derselben Transaktion", async () => {
      const log = await lastLogId();
      const pending = { ...change("geändert"), changes: [{ label: label("model"), old: "Modell N1", new: "Modell N1b" }] };
      const changed = await updateAreaRow(server, 10002, { model: "Modell N1b", company: "Alpha Lager GmbH" }, { model: "Modell N1", company: "Alpha Lager GmbH" }, pending);
      expect(changed).toEqual([label("model")]);
      expect((await getAreaRow(server, 10002))?.model).toBe("Modell N1b");
      expect(await logSince(log)).toMatchObject([{ ItemId: 10002, Action: "geändert", changes: pending.changes }]);
    });

    it("Bearbeiten einer Leerzeile: 404", async () => {
      await expectDbError(updateAreaRow(server, 10010, { model: "x" }, { model: "" }), 404);
    });

    it("Löschen mit Dokument: 409, Zeile bleibt", async () => {
      await expectDbError(deleteAreaRow(server, 10003, {}), 409, /Dokument/);
      expect((await getAreaRow(server, 10003))?.company).toBe("Alpha Lager GmbH");
    });

    it("Löschen leert die Zeile (Vorbelegung EOL bleibt), die Nummer ist wieder frei", async () => {
      const log = await lastLogId();
      await deleteAreaRow(server, 10002, { model: "Modell N1b" }, change("gelöscht"));
      const raw = await q("SELECT Typ, Firma, Modell, Lieferdatum, EOL FROM dbo.Server_manuell WHERE ID = 10002");
      expect(raw).toEqual([{ Typ: null, Firma: null, Modell: null, Lieferdatum: null, EOL: "Nein" }]);
      expect(await getAreaRow(server, 10002)).toBeNull();
      expect(await logSince(log)).toMatchObject([{ ItemId: 10002, Action: "gelöscht" }]);
      expect((await areaForm(server)).nextId).toBe(10002);
    });

    it("keine freie Zeile mehr: 409", async () => {
      await expectDbError(createAreaRow(AREAS.lizenzen, { company: "Alpha Lager GmbH" }), 409, /keine freie Zeile/);
    });

    it("Passwortspalte: nie in der Liste, nur einzeln lesbar", async () => {
      const oracle = AREAS.oracle;
      const id = await createAreaRow(oracle, { company: "Alpha Lager GmbH", hostname: "testdb-02", [oracle.secret!.key]: "passwort-test-2" });
      expect(id).toBe(70001);
      const row = (await listArea(oracle)).find((r) => r.id === id)!;
      expect(row.secretSet).toBe(1);
      expect(Object.values(row)).not.toContain("passwort-test-2");
      expect(await getAreaSecret(oracle, id)).toBe("passwort-test-2");
    });
  });

  describe("Bereiche mit IDENTITY", () => {
    it("KEPWARE (cmdb): Anlegen ab 130000, Löschen entfernt die Zeile", async () => {
      const log = await lastLogId();
      const id = await createAreaRow(AREAS.kepware, { company: "Alpha Lager GmbH", product: "Produkt K" }, change("angelegt", "kepware"));
      expect(id).toBe(130000);
      expect((await getAreaRow(AREAS.kepware, id))?.type).toBe("KEPWARE");
      await deleteAreaRow(AREAS.kepware, id, { product: "Produkt K" }, change("gelöscht", "kepware"));
      expect(await getAreaRow(AREAS.kepware, id)).toBeNull();
      expect((await logSince(log)).map((e) => [e.Area, e.ItemId, e.Action])).toEqual([
        ["kepware", id, "angelegt"],
        ["kepware", id, "gelöscht"],
      ]);
    });

    it("Oracle-ESL (dbo.Vertragsdaten): INSERT, Löschen nur ohne PMS-Module", async () => {
      const esl = AREAS[PMS_AREA];
      const id = await createAreaRow(esl, { company: "Gamma Test KG", sapProject: "P-0902" });
      expect(id).toBe(902);
      await expectDbError(deleteAreaRow(esl, 900, {}), 409);
      await deleteAreaRow(esl, id, { sapProject: "P-0902" });
      expect(await q("SELECT ID FROM dbo.Vertragsdaten WHERE ID = 902")).toEqual([]);
    });
  });

  describe("Rollback, wenn der Verlaufseintrag scheitert", () => {
    it("Anlegen, Bearbeiten und Löschen bleiben aus", async () => {
      await withFailingChangeLog(async () => {
        await expectDbError(createAreaRow(server, { company: "Alpha Lager GmbH", model: "Modell R" }, change("angelegt", "server", FAILING_USER)), 503);
        expect((await areaForm(server)).nextId).toBe(10002);
        await expectDbError(updateAreaRow(server, 10000, { model: "Modell R" }, { model: "Modell S1" }, { ...change("geändert", "server", FAILING_USER), changes: [{ label: "Modell", old: "Modell S1", new: "Modell R" }] }), 503);
        expect((await getAreaRow(server, 10000))?.model).toBe("Modell S1");
        await expectDbError(deleteAreaRow(server, 10004, {}, change("gelöscht", "server", FAILING_USER)), 503);
        expect((await getAreaRow(server, 10004))?.model).toBe("Modell N2");
      });
    });

    it("Kunde umbenennen: auch die verknüpften Tabellen bleiben unverändert", async () => {
      await withFailingChangeLog(async () => {
        const values: CustomerValues = { name: "Delta Fehler GmbH", country: "Schweiz", city: "Probedorf", zip: "9999", address: "", email: "" };
        await expectDbError(updateCustomer(4, values, { username: FAILING_USER, area: "kunden", action: "geändert", changes: () => [{ label: "Kunde", new: values.name }] }), 503);
        expect((await getCustomer(4))?.name).toBe("Delta Versand GmbH");
        expect(await q("SELECT ID FROM dbo.Server_manuell WHERE Firma = 'Delta Versand GmbH'")).toEqual([{ ID: 10001 }]);
      });
    });
  });

  describe("Kunden", () => {
    it("Anlegen mit Verlauf, gleicher Name abgelehnt", async () => {
      await expectDbError(createCustomer({ name: "Alpha Lager GmbH", country: "", city: "" }), 409);
      const log = await lastLogId();
      const id = await createCustomer({ name: "Epsilon Neu GmbH", country: "Deutschland", city: "" }, { ...change("angelegt", "kunden"), changes: [{ label: "Kunde", new: "Epsilon Neu GmbH" }] });
      expect(await getCustomer(id)).toMatchObject({ id, name: "Epsilon Neu GmbH", country: "Deutschland", city: "" });
      expect(await logSince(log)).toMatchObject([{ Area: "kunden", ItemId: id, Action: "angelegt" }]);
    });

    it("Umbenennen ändert den Namen in allen verknüpften Tabellen; Verlauf mit dem Stand aus der Transaktion", async () => {
      await createAreaRow(AREAS.kepware, { company: "Delta Versand GmbH", product: "Produkt D" });
      // Gleichzeitige Änderung, nachdem die Person das Formular geöffnet hat: der Verlauf zeigt diesen Stand als alt
      await q("UPDATE dbo.DS_Kunden SET Stadt = N'Parallelstadt' WHERE ExportId = 4");
      const log = await lastLogId();
      const values: CustomerValues = { name: "Delta Versand Neu GmbH", country: "Schweiz", city: "Neustadt", zip: "9999", address: "", email: "" };
      const { renamed } = await updateCustomer(4, values, {
        ...change("geändert", "kunden"),
        changes: (before) => [
          { label: "Kunde", old: before.name, new: values.name },
          { label: "Stadt", old: before.city, new: values.city },
        ],
      });
      expect(Object.fromEntries(renamed.map((r) => [r.label, r.count]))).toEqual({
        KEPWARE: 1,
        Server: 1,
        "Virtuelle Maschinen": 1,
        "Lizenzen (Lizenznehmer)": 2,
        "Oracle-ESL": 1,
        Dokumente: 1,
        Kontakte: 1,
      });
      expect(await logSince(log)).toMatchObject([
        {
          ItemId: 4,
          changes: [
            { label: "Kunde", old: "Delta Versand GmbH", new: "Delta Versand Neu GmbH" },
            { label: "Stadt", old: "Parallelstadt", new: "Neustadt" },
          ],
        },
      ]);
      expect((await listArea(AREAS.windows)).find((r) => r.id === 120000)?.company).toBe("Delta Versand Neu GmbH");
      expect(await q("SELECT Firma FROM cmdb.KEPware WHERE Firma = 'Delta Versand GmbH'")).toEqual([]);
      expect(await q("SELECT Kunde FROM dbo.Vertragsdaten WHERE ID = 901")).toEqual([{ Kunde: "Delta Versand Neu GmbH" }]);
    });

    it("Umbenennen auf einen vorhandenen Namen: 409", async () => {
      const values: CustomerValues = { name: "Alpha Lager GmbH", country: "", city: "", zip: "", address: "", email: "" };
      await expectDbError(updateCustomer(4, values), 409);
      expect((await getCustomer(4))?.name).toBe("Delta Versand Neu GmbH");
    });

    it("Löschen nur ohne Verweise; Verlauf mit dem gelöschten Namen", async () => {
      await expectDbError(deleteCustomer(4), 409, /Server \(1\)/);
      await expectDbError(deleteCustomer(999), 404);
      const log = await lastLogId();
      await deleteCustomer(3, { ...change("gelöscht", "kunden"), changes: (before) => [{ label: "Kunde", old: before.name }] });
      expect(await getCustomer(3)).toBeNull();
      expect(await logSince(log)).toMatchObject([{ ItemId: 3, Action: "gelöscht", changes: [{ label: "Kunde", old: "Gamma Test KG" }] }]);
    });
  });

  describe("PMS-Module am Oracle-ESL-Vertrag", () => {
    let moduleId = 0;
    const versand = { module: "Modul Versand", listPrice: 500, licenseCost: null, maintenanceCost: 25.5 };

    it("Hinzufügen übernimmt die Preise aus der Preisliste, mit Verlauf am Vertrag", async () => {
      const log = await lastLogId();
      moduleId = await addPmsModule(901, "Modul Versand", { ...change("geändert", PMS_AREA), changes: [{ label: "PMS-Modul hinzugefügt", new: "Modul Versand" }] });
      const { items } = await listPms();
      expect(items.find((i) => i.id === moduleId)).toEqual({ id: moduleId, contractId: 901, ...versand });
      expect(await logSince(log)).toMatchObject([{ Area: PMS_AREA, ItemId: 901 }]);
    });

    it("doppelt, unbekanntes Modul, unbekannter Vertrag: abgelehnt", async () => {
      await expectDbError(addPmsModule(901, "Modul Versand"), 409);
      await expectDbError(addPmsModule(901, "Modul Unbekannt"), 400);
      await expectDbError(addPmsModule(999, "Modul Versand"), 404);
    });

    it("Preise ändern: Verlauf alt → neu; veralteter Stand: 409", async () => {
      const log = await lastLogId();
      const before = await changePmsModule(moduleId, versand, { listPrice: 450, licenseCost: null, maintenanceCost: 25.5 }, { username: "test.person", area: PMS_AREA, action: "geändert" });
      expect(before).toMatchObject({ contractId: 901, listPrice: 500 });
      const entries = await logSince(log);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ ItemId: 901 });
      expect(entries[0].changes).toHaveLength(1);
      expect(entries[0].changes[0].label).toContain("Modul Versand");
      await expectDbError(changePmsModule(moduleId, versand, { listPrice: 400, licenseCost: null, maintenanceCost: 25.5 }), 409);
    });

    it("Entfernen mit Verlauf", async () => {
      const log = await lastLogId();
      await changePmsModule(moduleId, { ...versand, listPrice: 450 }, "delete", { username: "test.person", area: PMS_AREA, action: "geändert" });
      expect((await listPms()).items.map((i) => i.id)).not.toContain(moduleId);
      expect(await logSince(log)).toMatchObject([{ ItemId: 901, changes: [{ label: "PMS-Modul entfernt", old: "Modul Versand" }] }]);
    });

    it("Preisliste: Umbenennen nimmt die Verträge mit, Löschen nur ungenutzt", async () => {
      const lager = { module: "Modul Lager", listPrice: 1000, licenseCost: 200, maintenanceCost: 50 };
      expect(await changePmsPrice("edit", { ...lager, module: "Modul Lager Neu" }, lager)).toBe(1);
      expect((await listPms()).items.find((i) => i.contractId === 900)?.module).toBe("Modul Lager Neu");
      await expectDbError(changePmsPrice("delete", null, { ...lager, module: "Modul Lager Neu" }), 409);
      await changePmsPrice("delete", null, { module: "Modul Ungenutzt", listPrice: 10, licenseCost: 1, maintenanceCost: 1 });
      expect((await listPms()).prices.map((p) => p.module)).toEqual(["Modul Lager Neu", "Modul Versand"]);
    });
  });

  describe("Datenqualität: Vermerke „geprüft“", () => {
    const ack = { area: "server", id: 10001, check: "duplicateIp" as const, problem: "IP-Adresse doppelt", note: "gewollt", by: "test.person" };

    it("setzen, ersetzen und entfernen", async () => {
      await saveQualityAck(ack);
      await saveQualityAck({ ...ack, note: "", problem: "geändert" });
      const list = await listQualityAcks();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ area: "server", id: 10001, check: "duplicateIp", problem: "geändert", note: "", by: "test.person" });
      expect(Number.isNaN(Date.parse(list[0].at))).toBe(false);
      await deleteQualityAck("server", 10001, "duplicateIp");
      expect(await listQualityAcks()).toEqual([]);
    });
  });

  describe("Beziehungen", () => {
    const a = { area: "server", id: 10001 };
    const b = { area: "windows", id: 120001 };
    const changes = [
      { username: "test.person", area: "server", action: "geändert" as const, changes: [{ label: "Beziehung", new: "Windows 120001" }], itemId: 10001 },
      { username: "test.person", area: "windows", action: "geändert" as const, changes: [{ label: "Beziehung", new: "Server 10001" }], itemId: 120001 },
    ];
    let relationId = 0;

    it("anlegen mit Verlauf an beiden Einträgen, in beide Richtungen lesbar", async () => {
      const log = await lastLogId();
      relationId = await addRelation(a, b, "läuft auf", "test.person", changes);
      expect(relationId).toBeGreaterThan(0);
      expect(await listRelations(a)).toMatchObject([{ id: relationId, a, b, note: "läuft auf", by: "test.person" }]);
      expect((await listRelations(b)).map((r) => r.id)).toEqual([relationId]);
      expect(await getRelation(relationId)).toMatchObject({ a, b });
      expect((await logSince(log)).map((e) => e.ItemId).sort()).toEqual([10001, 120001]);
    });

    it("doppelt: 409; mit sich selbst verhindert die Tabelle", async () => {
      await expectDbError(addRelation(a, b, "", "test.person", []), 409);
      await expect(q("INSERT INTO cmdb.Relation (AreaA, ItemA, AreaB, ItemB, Username) VALUES (N'server', 1, N'server', 1, N'x')")).rejects.toThrow();
    });

    it("Verlauf scheitert: Beziehung wird nicht angelegt", async () => {
      await withFailingChangeLog(async () => {
        await expect(addRelation(a, { area: "vm", id: 1 }, "", FAILING_USER, [{ ...changes[0], username: FAILING_USER }])).rejects.toThrow();
      });
      expect((await listRelations(a)).map((r) => r.id)).toEqual([relationId]);
    });

    it("entfernen mit Verlauf; zweites Mal: false", async () => {
      const log = await lastLogId();
      expect(await deleteRelation(relationId, changes.map((c) => ({ ...c, changes: [{ label: "Beziehung", old: "x" }] })))).toBe(true);
      expect(await listRelations(a)).toEqual([]);
      expect(await logSince(log)).toHaveLength(2);
      expect(await deleteRelation(relationId, [])).toBe(false);
      expect(await getRelation(relationId)).toBeNull();
    });
  });
});
