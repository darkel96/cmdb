/**
 * Versionierte Migrationen für das eigene Schema cmdb (server/migrations/NNN_*.sql). Der Dienst spielt beim Start
 * fehlende Skripte der Reihe nach ein und merkt sie sich in cmdb.SchemaVersion. dbo wird nie verändert.
 * Neue Bereiche (Systemarten) entstehen hier als Tabelle in cmdb mit IDENTITY ab ihrem Nummernkreis, z. B. 002_kepware.
 */
import sql from "mssql";
import m001 from "../migrations/001_anmeldungen_und_rollen.sql?raw";
import m002 from "../migrations/002_kepware.sql?raw";
import m003 from "../migrations/003_os_support.sql?raw";
import m004 from "../migrations/004_aenderungsverlauf.sql?raw";
import m005 from "../migrations/005_vm_servertyp.sql?raw";
import m006 from "../migrations/006_sitzungen.sql?raw";
import m007 from "../migrations/007_kalender.sql?raw";
import m008 from "../migrations/008_kepware_schreibweise.sql?raw";
import m009 from "../migrations/009_datenqualitaet_geprueft.sql?raw";
import m010 from "../migrations/010_beziehungen.sql?raw";
import { log } from "./log";

const MIGRATIONS: { version: number; name: string; script: string }[] = [
  { version: 1, name: "001_anmeldungen_und_rollen", script: m001 },
  { version: 2, name: "002_kepware", script: m002 },
  { version: 3, name: "003_os_support", script: m003 },
  { version: 4, name: "004_aenderungsverlauf", script: m004 },
  { version: 5, name: "005_vm_servertyp", script: m005 },
  { version: 6, name: "006_sitzungen", script: m006 },
  { version: 7, name: "007_kalender", script: m007 },
  { version: 8, name: "008_kepware_schreibweise", script: m008 },
  { version: 9, name: "009_datenqualitaet_geprueft", script: m009 },
  { version: 10, name: "010_beziehungen", script: m010 },
];

export async function migrate(pool: sql.ConnectionPool): Promise<void> {
  const schema = await pool.request().query<{ ok: number }>("SELECT CASE WHEN SCHEMA_ID('cmdb') IS NULL THEN 0 ELSE 1 END AS ok");
  if (!schema.recordset[0].ok) throw new Error("Schema cmdb fehlt (CREATE SCHEMA cmdb AUTHORIZATION svc_cmdb).");
  await pool.request().query(`IF OBJECT_ID('cmdb.SchemaVersion') IS NULL
    CREATE TABLE cmdb.SchemaVersion (Version int NOT NULL CONSTRAINT PK_SchemaVersion PRIMARY KEY, Name nvarchar(200) NOT NULL,
      AppliedAt datetime2(0) NOT NULL CONSTRAINT DF_SchemaVersion_AppliedAt DEFAULT SYSUTCDATETIME())`);
  const done = new Set((await pool.request().query<{ Version: number }>("SELECT Version FROM cmdb.SchemaVersion")).recordset.map((r) => r.Version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx).batch(m.script);
      await new sql.Request(tx).input("v", sql.Int, m.version).input("n", sql.NVarChar(200), m.name).query("INSERT INTO cmdb.SchemaVersion (Version, Name) VALUES (@v, @n)");
      await tx.commit();
      log(`Migration ${m.name} eingespielt`);
    } catch (e) {
      await tx.rollback().catch(() => undefined);
      throw new Error(`Migration ${m.name} fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
