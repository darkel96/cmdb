/**
 * Vor den Integrationstests (einmal je Lauf): Test-Datenbank löschen und neu anlegen, dann dbo-schema.sql einspielen
 * (dbo-Tabellen wie in GAPTEQ, erfundene Testzeilen, leeres Schema cmdb). Die Migrationen spielen die Tests selbst
 * über initAdminStore ein. Die Datenbank bleibt nach dem Lauf zum Nachsehen stehen.
 */
import sql from "mssql";
import schema from "./dbo-schema.sql?raw";
import { checkTestDbName, hasTestDb, testDb } from "./settings";

function connect(database: string): Promise<sql.ConnectionPool> {
  return new sql.ConnectionPool({
    server: testDb.server,
    port: testDb.port,
    database,
    user: testDb.user,
    password: testDb.password,
    connectionTimeout: 15000,
    requestTimeout: 60000,
    options: { encrypt: true, trustServerCertificate: testDb.trustServerCertificate },
  }).connect();
}

export default async function setup(): Promise<void> {
  if (!hasTestDb) return;
  checkTestDbName(testDb.database);
  const name = testDb.database;
  const master = await connect("master");
  try {
    await master.request().batch(`IF DB_ID(N'${name}') IS NOT NULL
      BEGIN
        ALTER DATABASE [${name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
        DROP DATABASE [${name}];
      END;
      CREATE DATABASE [${name}];`);
  } finally {
    await master.close();
  }
  const db = await connect(name);
  try {
    await db.request().batch(schema);
  } finally {
    await db.close();
  }
}
