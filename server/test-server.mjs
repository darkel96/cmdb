// Dienst im Testmodus mit dem gebauten Frontend starten (npm run server:test, Playwright). Setzt die Variablen in
// Node statt in der Shell, damit es unter Windows genauso läuft wie unter Linux. Vorher: npm run build && npm run build:server
process.env.CMDB_TESTMODE ??= "1";
process.env.CMDB_STATIC ??= "dist";
await import("./dist/index.mjs");
