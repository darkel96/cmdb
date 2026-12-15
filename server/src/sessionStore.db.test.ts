/**
 * Integrationstests für den Widerruf von Sitzungen in cmdb.SessionRevocation (npm run test:db, vitest.db.config.ts).
 * Was ein anderer Dienst-Prozess (oder ein Neustart) in die Tabelle geschrieben hat, übernimmt loadRevocations.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasTestDb, q } from "../test-db/helpers";
import { initAdminStore, schemaState } from "./admin";
import { resetPool } from "./db";
import { isRevoked, loadRevocations, revokeSession, revokeUser } from "./sessionStore";

describe.skipIf(!hasTestDb)("SQL Server: Widerruf von Sitzungen", () => {
  beforeAll(async () => {
    await initAdminStore();
    expect(schemaState.ready).toBe(true);
  });

  afterAll(async () => {
    await resetPool();
  });

  it("revokeUser speichert den Widerruf mit Zeitpunkt und Ablauf", async () => {
    const at = Math.floor(Date.now() / 1000);
    await revokeUser("test.anna", "test.admin");
    const rows = await q<{ Sid: string | null; IssuedBefore: string; RevokedBy: string; valid: number }>(
      "SELECT Sid, IssuedBefore, RevokedBy, CASE WHEN ExpiresAt > SYSUTCDATETIME() THEN 1 ELSE 0 END AS valid FROM cmdb.SessionRevocation WHERE Username = N'test.anna'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ Sid: null, RevokedBy: "test.admin", valid: 1 });
    expect(Math.abs(Number(rows[0].IssuedBefore) - at)).toBeLessThanOrEqual(2);
    expect(isRevoked("sid-alt", "test.anna", at - 60)).toBe(true);
  });

  it("loadRevocations übernimmt Widerrufe aus der Datenbank, abgelaufene nicht", async () => {
    const now = Math.floor(Date.now() / 1000);
    await q(
      `INSERT INTO cmdb.SessionRevocation (Sid, Username, IssuedBefore, ExpiresAt, RevokedBy) VALUES
        (NULL, N'test.bernd', @before, DATEADD(HOUR, 1, SYSUTCDATETIME()), N'anderer-prozess'),
        ('sid-aus-db', NULL, NULL, DATEADD(HOUR, 1, SYSUTCDATETIME()), N'anderer-prozess'),
        ('sid-abgelaufen', NULL, NULL, DATEADD(HOUR, -1, SYSUTCDATETIME()), N'anderer-prozess')`,
      { before: now },
    );
    expect(isRevoked("sid-x", "test.bernd", now - 60)).toBe(false);
    await loadRevocations();
    expect(isRevoked("sid-x", "test.bernd", now - 60)).toBe(true);
    expect(isRevoked("sid-y", "test.bernd", now + 60)).toBe(false);
    expect(isRevoked("sid-aus-db", "test.clara", now)).toBe(true);
    expect(isRevoked("sid-abgelaufen", "test.clara", now)).toBe(false);
  });

  it("Abmelden speichert die Sitzung und räumt abgelaufene Einträge auf", async () => {
    await revokeSession("sid-abgemeldet", Math.floor(Date.now() / 1000) + 3600, "test.clara");
    const rows = await q<{ Sid: string }>("SELECT Sid FROM cmdb.SessionRevocation WHERE Sid IS NOT NULL ORDER BY Sid");
    expect(rows.map((r) => r.Sid)).toEqual(["sid-abgemeldet", "sid-aus-db"]);
  });
});
