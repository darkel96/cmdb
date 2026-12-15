import { describe, expect, it } from "vitest";
import { safeChanges, worthRecording } from "./history";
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
