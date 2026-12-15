/**
 * Integrationstests für Migration 007 (npm run test:db, vitest.db.config.ts): Kalender-Abo (cmdb.CalendarToken) und
 * globaler Änderungsverlauf (listAllChanges mit Filtern über cmdb.ChangeLog).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HistoryFilter } from "@/lib/history";
import { hasTestDb, q } from "../test-db/helpers";
import { initAdminStore, schemaState } from "./admin";
import { calendarOwner, calendarTokenInfo, createCalendarToken, hashToken, revokeCalendarToken } from "./calendar";
import { resetPool } from "./db";
import { listAllChanges } from "./history";

describe.skipIf(!hasTestDb)("SQL Server: Kalender-Abo und globaler Verlauf (Migration 007)", () => {
  beforeAll(async () => {
    await initAdminStore();
    expect(schemaState.ready).toBe(true);
  });

  afterAll(async () => {
    await resetPool();
  });

  describe("Kalender-Abo", () => {
    const owner = { username: "test.kalender", displayName: "Test Kalender", groups: ["gruppe-a", "gruppe-b"] };

    it("Tabelle cmdb.CalendarToken: Hash binary(32), eindeutig je Person und je Hash", async () => {
      const columns = await q<{ COLUMN_NAME: string; DATA_TYPE: string }>(
        "SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'cmdb' AND TABLE_NAME = 'CalendarToken' ORDER BY ORDINAL_POSITION",
      );
      expect(columns.map((c) => c.COLUMN_NAME)).toEqual(["Username", "TokenHash", "DisplayName", "Groups", "CreatedAt", "LastUsedAt"]);
      expect(columns.find((c) => c.COLUMN_NAME === "TokenHash")?.DATA_TYPE).toBe("binary");
      const indexes = await q<{ name: string; is_unique: boolean }>("SELECT name, is_unique FROM sys.indexes WHERE object_id = OBJECT_ID('cmdb.CalendarToken') AND name IS NOT NULL");
      expect(indexes.every((i) => i.is_unique)).toBe(true);
      expect(indexes).toHaveLength(2);
    });

    it("Token anlegen: nur der SHA-256-Hash steht in der Tabelle, Abruf liefert Person und Gruppen", async () => {
      const { token } = await createCalendarToken(owner);
      const rows = await q<{ TokenHash: Buffer; Groups: string; LastUsedAt: Date | null }>("SELECT TokenHash, Groups, LastUsedAt FROM cmdb.CalendarToken WHERE Username = @u", { u: owner.username });
      expect(rows).toHaveLength(1);
      expect(Buffer.compare(rows[0].TokenHash, hashToken(token))).toBe(0);
      expect(rows[0].LastUsedAt).toBeNull();
      expect(JSON.parse(rows[0].Groups)).toEqual(owner.groups);
      const stored = await q<{ n: number }>("SELECT COUNT(*) AS n FROM cmdb.CalendarToken WHERE CONVERT(nvarchar(max), Groups) LIKE @t OR DisplayName LIKE @t", { t: `%${token}%` });
      expect(stored[0].n).toBe(0);

      expect(await calendarOwner(token)).toEqual(owner);
      expect((await calendarTokenInfo(owner.username))?.lastUsedAt).not.toBeNull();
      expect(await calendarOwner(`${token.slice(0, 42)}${token.endsWith("A") ? "B" : "A"}`)).toBeNull();
    });

    it("neuer Token ersetzt den alten (eine Zeile je Person)", async () => {
      const first = await createCalendarToken(owner);
      const second = await createCalendarToken(owner);
      expect(await calendarOwner(first.token)).toBeNull();
      expect((await calendarOwner(second.token))?.username).toBe(owner.username);
      expect((await q<{ n: number }>("SELECT COUNT(*) AS n FROM cmdb.CalendarToken WHERE Username = @u", { u: owner.username }))[0].n).toBe(1);
    });

    it("derselbe Hash zweimal ist nicht möglich", async () => {
      const { token } = await createCalendarToken({ ...owner, username: "test.kalender2" });
      await expect(q("INSERT INTO cmdb.CalendarToken (Username, TokenHash) VALUES (N'test.kalender3', @h)", { h: hashToken(token) })).rejects.toThrow();
      await revokeCalendarToken("test.kalender2");
    });

    it("Widerruf löscht den Token; danach ungültig", async () => {
      const { token } = await createCalendarToken(owner);
      expect(await revokeCalendarToken(owner.username)).toBe(true);
      expect(await revokeCalendarToken(owner.username)).toBe(false);
      expect(await calendarOwner(token)).toBeNull();
      expect(await calendarTokenInfo(owner.username)).toBeNull();
    });
  });

  describe("Globaler Änderungsverlauf", () => {
    const base: HistoryFilter = { from: "2026-01-01", to: "2026-01-31", user: "", area: "", action: "", q: "", offset: 0, limit: 100 };
    const mine = ["verlauf.global", "verlauf.andere"];

    beforeAll(async () => {
      await q(
        `INSERT INTO cmdb.ChangeLog (At, Username, Area, ItemId, Action, Changes) VALUES
          ('2025-12-31T22:59:00', N'verlauf.global', N'server', 10000, N'geändert', N'[{"label":"Hostname","old":"vor","new":"zeitraum"}]'),
          ('2026-01-05T08:00:00', N'verlauf.global', N'server', 10000, N'geändert', N'[{"label":"Hostname","old":"srv-alt","new":"srv-neu"}]'),
          ('2026-01-06T08:00:00', N'verlauf.global', N'oracle', 100075, N'angelegt', N'[{"label":"Hostname","new":"ora-neu"}]'),
          ('2026-01-07T08:00:00', N'verlauf.andere', N'kunden', 7, N'geändert', N'[{"label":"Rabatt","old":"10","new":"50%"}]'),
          ('2026-01-08T08:00:00', N'verlauf.andere', N'server', 10001, N'status', N'[{"label":"Status","old":"","new":"Angeboten"}]'),
          ('2026-01-31T22:59:00', N'verlauf.global', N'server', 10001, N'gelöscht', N'[]'),
          ('2026-01-31T23:00:00', N'verlauf.global', N'server', 10001, N'geändert', N'[{"label":"Hostname","old":"nach","new":"zeitraum"}]')`,
      );
    });

    const ids = (items: { username: string; area: string; itemId: number; action: string }[]) => items.map((i) => `${i.username}:${i.area}:${i.itemId}:${i.action}`);

    it("Zeitraum in deutscher Zeit, nur lesbare Bereiche, neueste zuerst, Personen im Zeitraum", async () => {
      const r = await listAllChanges({ ...base, user: "verlauf.global" }, ["server", "kunden"]);
      expect(ids(r.items)).toEqual(["verlauf.global:server:10001:gelöscht", "verlauf.global:server:10000:geändert"]);
      expect(r.total).toBe(2);
      expect(r.users).toEqual(expect.arrayContaining(mine));
      const withOracle = await listAllChanges({ ...base, user: "verlauf.global" }, ["server", "oracle"]);
      expect(withOracle.total).toBe(3);
      expect(await listAllChanges({ ...base, user: "verlauf.global" }, [])).toEqual({ items: [], total: 0, users: [] });
    });

    it("Filter Bereich, Aktion, Person und Freitext (Platzhalter als Text)", async () => {
      const readable = ["server", "kunden", "oracle"];
      expect(ids((await listAllChanges({ ...base, area: "kunden", user: "verlauf.andere" }, readable)).items)).toEqual(["verlauf.andere:kunden:7:geändert"]);
      expect(ids((await listAllChanges({ ...base, area: "oracle", user: "verlauf.andere" }, readable)).items)).toEqual([]);
      expect(ids((await listAllChanges({ ...base, action: "status", user: "verlauf.andere" }, readable)).items)).toEqual(["verlauf.andere:server:10001:status"]);
      expect(ids((await listAllChanges({ ...base, q: "SRV-NEU" }, readable)).items)).toEqual(["verlauf.global:server:10000:geändert"]);
      expect(ids((await listAllChanges({ ...base, q: "50%" }, readable)).items)).toEqual(["verlauf.andere:kunden:7:geändert"]);
      expect((await listAllChanges({ ...base, q: "5_%" }, readable)).total).toBe(0);
      expect((await listAllChanges({ ...base, q: "100075" }, readable)).total).toBe(1);
      // Bereich im Filter, aber ohne Leserecht: nichts
      expect((await listAllChanges({ ...base, area: "oracle" }, ["server"])).total).toBe(0);
    });

    it("seitenweise mit Gesamtzahl", async () => {
      const readable = ["server", "kunden", "oracle"];
      const all = await listAllChanges({ ...base, q: "verlauf." }, readable);
      expect(all.total).toBe(5);
      const page = await listAllChanges({ ...base, q: "verlauf.", offset: 1, limit: 2 }, readable);
      expect(page.total).toBe(5);
      expect(ids(page.items)).toEqual(ids(all.items.slice(1, 3)));
    });
  });
});
