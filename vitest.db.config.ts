/**
 * Integrationstests gegen einen echten SQL Server (npm run test:db): Dateien *.db.test.ts unter server/. Ohne
 * CMDB_TEST_DB_SERVER werden sie übersprungen. Nicht im Testmodus: der Dienst-Code nutzt die Datenbank über die
 * üblichen Variablen CMDB_DB_*, die hier aus CMDB_TEST_DB_* gesetzt werden (siehe server/test-db/settings.ts).
 */
import { defineConfig } from "vitest/config";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { hasTestDb, testDb } from "./server/test-db/settings.ts";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["server/**/*.db.test.ts"],
    exclude: ["node_modules/**", "dist/**", "server/dist/**"],
    environment: "node",
    globalSetup: hasTestDb ? ["server/test-db/globalSetup.ts"] : [],
    // Eine Datenbank für alle Dateien: nacheinander, nicht gleichzeitig
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      CMDB_TESTMODE: "0",
      CMDB_DB_SERVER: testDb.server,
      CMDB_DB_PORT: String(testDb.port),
      CMDB_DB_NAME: testDb.database,
      CMDB_DB_USER: testDb.user,
      CMDB_DB_PASSWORD: testDb.password,
      CMDB_DB_TRUST_CERT: testDb.trustServerCertificate ? "1" : "0",
      CMDB_DB_CA: "",
      // Keine Einstellungen aus der Verwaltung (einstellungen.json) eines lokalen Dienstes übernehmen
      CMDB_DATA_DIR: join(tmpdir(), "cmdb-test-db-ohne-einstellungen"),
    },
  },
});
