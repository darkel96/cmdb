import { describe, expect, it } from "vitest";
import { berlinDayStart } from "./berlinDate";
import { filterHistory, historyQuery, historyRange, matchesHistoryFilter, parseHistoryFilter, safeChanges, worthRecording, type GlobalHistoryEntry, type HistoryFilter } from "./history";
import { euro, pmsChanges } from "./pms";

describe("Änderungsverlauf: Hilfsfunktionen", () => {
  it("Passwörter werden nie mit Wert gespeichert", () => {
    expect(safeChanges([{ label: "Kennwort", secret: true, old: "alt", new: "gesetzt" }, { label: "Hostname", old: "a", new: "b" }])).toEqual([
      { label: "Kennwort", secret: true },
      { label: "Hostname", old: "a", new: "b" },
    ]);
  });

  it("leere Listen nur bei „geändert“ und „status“ weglassen", () => {
    expect(worthRecording("geändert", [])).toBe(false);
    expect(worthRecording("status", [])).toBe(false);
    expect(worthRecording("angelegt", [])).toBe(true);
    expect(worthRecording("gelöscht", [])).toBe(true);
    expect(worthRecording("geändert", [{ label: "Status", old: "", new: "Verlängert" }])).toBe(true);
  });
});

describe("pmsChanges: Verlauf am Oracle-ESL-Vertrag", () => {
  const before = { module: "Basis", listPrice: 1000, licenseCost: 200.5, maintenanceCost: null };

  it("Modul entfernt", () => {
    expect(pmsChanges(before, "delete")).toEqual([{ label: "PMS-Modul entfernt", old: "Basis" }]);
  });

  it("nur geänderte Preise, alt → neu als Euro-Betrag", () => {
    expect(pmsChanges(before, { listPrice: 1000, licenseCost: 250, maintenanceCost: 10 })).toEqual([
      { label: "Basis: Oracle-Lizenzkosten", old: euro(200.5), new: euro(250) },
      { label: "Basis: Oracle-Wartungskosten", old: "", new: euro(10) },
    ]);
  });

  it("gleiche Preise (auf Cent): keine Änderung", () => {
    expect(pmsChanges(before, { listPrice: 1000.001, licenseCost: 200.5, maintenanceCost: null })).toEqual([]);
  });
});

describe("Globaler Änderungsverlauf: Filter", () => {
  const NOW = new Date("2026-12-15T10:00:00Z");
  const ok = (params: Record<string, string>) => {
    const r = parseHistoryFilter(params, NOW);
    if ("error" in r) throw new Error(r.error);
    return r.filter;
  };

  it("Vorgaben: letzte 30 Tage bis heute, erste Seite", () => {
    expect(ok({})).toEqual({ from: "2026-11-15", to: "2026-12-15", user: "", area: "", action: "", q: "", offset: 0, limit: 100 });
    expect(ok({ to: "2026-03-31" }).from).toBe("2026-03-01");
  });

  it("prüft Datum, Reihenfolge, Bereich, Aktion, Länge und Seite; Grenze 500 je Abfrage", () => {
    expect(parseHistoryFilter({ from: "2026-02-30" }, NOW)).toEqual({ error: expect.stringContaining("JJJJ-MM-TT") });
    expect(parseHistoryFilter({ from: "2026-12-16", to: "2026-12-15" }, NOW)).toEqual({ error: expect.stringContaining("„von“") });
    expect(parseHistoryFilter({ area: "server; DROP" }, NOW)).toEqual({ error: "Unbekannter Bereich." });
    expect(parseHistoryFilter({ action: "gehackt" }, NOW)).toEqual({ error: "Unbekannte Aktion." });
    expect(parseHistoryFilter({ q: "x".repeat(101) }, NOW)).toHaveProperty("error");
    expect(parseHistoryFilter({ offset: "-1" }, NOW)).toEqual({ error: "Ungültige Seite." });
    expect(parseHistoryFilter({ limit: "0" }, NOW)).toEqual({ error: "Ungültige Seite." });
    expect(ok({ limit: "100000" }).limit).toBe(500);
    expect(ok({ user: " Test.Admin ", q: "  a   b ", action: "status", area: "oracle-esl" })).toMatchObject({ user: "test.admin", q: "a b", action: "status", area: "oracle-esl" });
  });

  it("Zeitraum in deutscher Zeit, „bis“ eingeschlossen (auch über die Zeitumstellung)", () => {
    expect(historyRange({ from: "2026-12-01", to: "2026-12-15" })).toEqual({ start: new Date("2026-11-30T23:00:00Z"), end: new Date("2026-12-15T23:00:00Z") });
    expect(berlinDayStart("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(berlinDayStart("2026-03-29").toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(berlinDayStart("2026-03-30").toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(berlinDayStart("2026-10-25").toISOString()).toBe("2026-10-24T22:00:00.000Z");
  });

  const entry = (id: number, at: string, patch: Partial<GlobalHistoryEntry> = {}): GlobalHistoryEntry => ({
    id,
    at,
    username: "admin",
    action: "geändert",
    area: "server",
    itemId: 10001,
    changes: [{ label: "Hostname", old: "srv-alt", new: "srv-neu" }],
    ...patch,
  });

  it("Person, Bereich, Aktion und Freitext (auch in Feld, alt, neu; nie in Passwörtern)", () => {
    const e = entry(1, "2026-12-10T08:00:00Z");
    const all = { user: "", area: "", action: "" as const, q: "" };
    expect(matchesHistoryFilter(e, all)).toBe(true);
    expect(matchesHistoryFilter(e, { ...all, user: "user" })).toBe(false);
    expect(matchesHistoryFilter(e, { ...all, area: "oracle" })).toBe(false);
    expect(matchesHistoryFilter(e, { ...all, action: "angelegt" })).toBe(false);
    expect(matchesHistoryFilter(e, { ...all, q: "SRV-NEU" })).toBe(true);
    expect(matchesHistoryFilter(e, { ...all, q: "hostname" })).toBe(true);
    expect(matchesHistoryFilter(e, { ...all, q: "10001" })).toBe(true);
    expect(matchesHistoryFilter(e, { ...all, q: "nicht-da" })).toBe(false);
    const secret = entry(2, "2026-12-10T08:00:00Z", { changes: [{ label: "Kennwort", secret: true, new: "Geheim-1" }] });
    expect(matchesHistoryFilter(secret, { ...all, q: "Geheim" })).toBe(false);
  });

  it("im Speicher: nur lesbare Bereiche und Zeitraum, neueste zuerst, seitenweise, Personen im Zeitraum", () => {
    const entries = [
      entry(1, "2026-11-14T22:59:00Z"), // 14.11. 23:59 in Deutschland: vor dem Zeitraum
      entry(2, "2026-11-14T23:00:00Z", { username: "user" }), // 15.11. 00:00: drin
      entry(3, "2026-12-10T08:00:00Z", { area: "oracle" }),
      entry(4, "2026-12-15T22:59:00Z", { area: "kunden", itemId: 7 }), // 15.12. 23:59: drin
      entry(5, "2026-12-15T23:00:00Z"), // 16.12.: nicht
    ];
    const filter: HistoryFilter = { from: "2026-11-15", to: "2026-12-15", user: "", area: "", action: "", q: "", offset: 0, limit: 100 };
    const r = filterHistory(entries, filter, ["server", "kunden"]);
    expect(r.items.map((e) => e.id)).toEqual([4, 2]);
    expect(r.total).toBe(2);
    expect(r.users).toEqual(["admin", "user"]);
    const page = filterHistory(entries, { ...filter, limit: 1, offset: 1 }, ["server", "kunden", "oracle"]);
    expect(page.items.map((e) => e.id)).toEqual([3]);
    expect(page.total).toBe(3);
    expect(filterHistory(entries, { ...filter, user: "user" }, ["server", "kunden"]).items.map((e) => e.id)).toEqual([2]);
  });

  it("Parameter für die Abfrage: nur gesetzte Werte", () => {
    expect(historyQuery({ from: "2026-12-01", to: "2026-12-15", user: "", area: "server", action: "", q: "a b", offset: 0 })).toBe("?from=2026-12-01&to=2026-12-15&area=server&q=a+b");
    expect(historyQuery({})).toBe("");
  });
});
