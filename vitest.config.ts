/**
 * Unit-Tests (npm run test:unit): reine Logik ohne Datenbank, Dateien *.test.ts neben dem Code. Die E2E-Tests unter
 * e2e/ laufen getrennt mit Playwright. Der Dienst-Code läuft im Testmodus (CMDB_TESTMODE=1, keine Datenbank, kein LDAP).
 */
import { defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["**/*.test.ts"],
    // *.db.test.ts: Integrationstests gegen SQL Server, eigene Konfiguration vitest.db.config.ts (npm run test:db)
    exclude: ["node_modules/**", "e2e/**", "dist/**", "server/dist/**", "**/*.db.test.ts"],
    environment: "node",
    env: { CMDB_TESTMODE: "1" },
  },
});
