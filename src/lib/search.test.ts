import { describe, expect, it } from "vitest";
import { AREAS, type AreaRow } from "./areas";
import { SEARCH_PER_AREA, SEARCH_TOTAL, highlightParts, likePattern, limitResults, matchRow, normalizeQuery, queryError, searchAreaRows, searchCustomers, searchFields, type SearchAreaResult } from "./search";

describe("normalizeQuery und queryError", () => {
  it("Leerzeichen am Rand weg, mehrere zu einem", () => {
    expect(normalizeQuery("  srv \t demo\n 01 ")).toBe("srv demo 01");
  });

  it("mindestens 2, höchstens 100 Zeichen", () => {
    expect(queryError("a")).toMatch(/mindestens 2/);
    expect(queryError(normalizeQuery("  a  "))).toMatch(/mindestens 2/);
    expect(queryError("ab")).toBeNull();
    expect(queryError("x".repeat(100))).toBeNull();
    expect(queryError("x".repeat(101))).toMatch(/höchstens 100/);
  });
});

describe("likePattern: Eingabe nur als Text", () => {
  it("umschließt mit % und schreibt klein", () => {
    expect(likePattern("Demo AG")).toBe("%demo ag%");
  });

  it("maskiert Platzhalter und das Escape-Zeichen", () => {
    expect(likePattern("50%_[a]\\b")).toBe("%50\\%\\_\\[a]\\\\b%");
  });

  it("SQL-Zeichen bleiben Text (Parameter, keine Verkettung)", () => {
    expect(likePattern("x' OR 1=1 --")).toBe("%x' or 1=1 --%");
  });
});

describe("Suchfelder", () => {
  it("nur Felder der Übersicht: ohne detailOnly, ohne Datum, ohne Passwort", () => {
    const keys = searchFields(AREAS.oracle).map((f) => f.key);
    expect(keys).toContain("hostname");
    expect(keys).toContain("ipAddress");
    expect(keys).not.toContain("rmanPassword");
    expect(keys).not.toContain("type");
    expect(keys).not.toContain("softwareContractEnd");
    expect(searchFields(AREAS.server).map((f) => f.key)).not.toContain("status");
  });
});

describe("matchRow und searchAreaRows", () => {
  const area = AREAS.server;
  const rows: AreaRow[] = [
    { id: 1, company: "Muster AG", model: "Rack 2U", serviceTag: "ABC123", status: "Angeboten", supportUntil: "2027-01-01" },
    { id: 2, company: "Beispiel GmbH", model: "Tower", serviceTag: "xyz999", status: "", supportUntil: "" },
    { id: 3, company: "Muster KG", model: "Rack 1U", serviceTag: "", status: "", supportUntil: "" },
  ];

  it("Groß/Kleinschreibung egal, liefert die passenden Felder", () => {
    expect(matchRow(area, rows[0], "abc")).toEqual([{ key: "serviceTag", label: "Servicetag", value: "ABC123" }]);
    expect(matchRow(area, rows[1], "XYZ")).toHaveLength(1);
  });

  it("detailOnly und Datum zählen nicht", () => {
    expect(matchRow(area, rows[0], "angeboten")).toEqual([]);
    expect(matchRow(area, rows[0], "2027")).toEqual([]);
  });

  it("Treffer begrenzt, Gesamtzahl bleibt", () => {
    const result = searchAreaRows(area, rows, "muster", 1);
    expect(result.total).toBe(2);
    expect(result.items.map((h) => h.id)).toEqual([1]);
    expect(result.items[0]).toMatchObject({ name: "Rack 2U", company: "Muster AG" });
  });
});

describe("searchCustomers", () => {
  it("nach Name oder Ort", () => {
    const customers = [
      { id: 1, name: "Muster AG", city: "Nordstadt" },
      { id: 2, name: "Demo KG", city: "Musterhausen" },
      { id: 3, name: "Probe SE", city: "Talheim" },
    ];
    expect(searchCustomers(customers, "MUSTER").items.map((c) => c.id)).toEqual([1, 2]);
    expect(searchCustomers(customers, "talheim").total).toBe(1);
  });
});

describe("limitResults", () => {
  const area = (id: string, total: number): SearchAreaResult => ({ id, total, items: Array.from({ length: Math.min(total, SEARCH_PER_AREA) }, (_, i) => ({ id: i, name: "", company: "", matches: [] })) });

  it("Bereiche ohne Treffer fallen weg", () => {
    const r = limitResults(null, [area("server", 0), area("mde", 2)]);
    expect(r.areas.map((a) => a.id)).toEqual(["mde"]);
    expect(r.truncated).toBe(false);
  });

  it("insgesamt höchstens SEARCH_TOTAL", () => {
    const many = Array.from({ length: 15 }, (_, i) => area(`a${i}`, 30));
    const r = limitResults({ items: [], total: 0 }, many);
    expect(r.areas.reduce((n, a) => n + a.items.length, 0)).toBe(SEARCH_TOTAL);
    expect(r.truncated).toBe(true);
    // Gesamtzahl je Bereich bleibt erhalten
    expect(r.areas[0].total).toBe(30);
  });
});

describe("highlightParts", () => {
  it("markiert alle Vorkommen, Groß/Kleinschreibung egal", () => {
    expect(highlightParts("Demo-demo", "DEMO")).toEqual([
      { text: "Demo", hit: true },
      { text: "-", hit: false },
      { text: "demo", hit: true },
    ]);
  });

  it("ohne Treffer der ganze Text", () => {
    expect(highlightParts("Muster AG", "xyz")).toEqual([{ text: "Muster AG", hit: false }]);
    expect(highlightParts("", "xyz")).toEqual([]);
  });
});
