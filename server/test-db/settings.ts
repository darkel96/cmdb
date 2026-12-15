/**
 * Verbindung für die Integrationstests (npm run test:db) aus CMDB_TEST_DB_*. Ohne CMDB_TEST_DB_SERVER werden die
 * Tests übersprungen. Die Datenbank wird bei jedem Lauf gelöscht und neu angelegt, deshalb muss ihr Name mit
 * cmdb_test beginnen (Schutz vor einer Verwechslung mit der Betriebsdatenbank).
 */
const env = process.env;
const yes = (v: string | undefined, fallback: boolean) => (v === undefined || v === "" ? fallback : /^(1|true|ja|yes)$/i.test(v));

export const testDb = {
  server: (env.CMDB_TEST_DB_SERVER ?? "").trim(),
  port: Number(env.CMDB_TEST_DB_PORT) || 1433,
  database: (env.CMDB_TEST_DB_NAME ?? "").trim() || "cmdb_test",
  user: (env.CMDB_TEST_DB_USER ?? "").trim() || "sa",
  password: env.CMDB_TEST_DB_PASSWORD ?? "",
  /** Testserver haben meist ein selbst signiertes Zertifikat; mit CMDB_TEST_DB_TRUST_CERT=0 wird es geprüft */
  trustServerCertificate: yes(env.CMDB_TEST_DB_TRUST_CERT, true),
};

export const hasTestDb = testDb.server !== "";

/** Nur Namen wie cmdb_test, cmdb_test_ci: Buchstaben, Ziffern, Unterstrich */
export function checkTestDbName(name: string): void {
  if (!/^cmdb_test[A-Za-z0-9_]*$/.test(name)) throw new Error(`CMDB_TEST_DB_NAME „${name}“: Der Name muss mit cmdb_test beginnen (die Datenbank wird gelöscht).`);
}
