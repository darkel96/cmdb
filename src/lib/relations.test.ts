import { describe, expect, it } from "vitest";
import { orderedPair, otherSide, parseRef } from "./relations";

describe("Beziehungen", () => {
  it("Paar in fester Reihenfolge, egal von welcher Seite verknüpft", () => {
    const server = { area: "server", id: 10005 };
    const windows = { area: "windows", id: 120015 };
    expect(orderedPair(server, windows)).toEqual([server, windows]);
    expect(orderedPair(windows, server)).toEqual([server, windows]);
    expect(orderedPair({ area: "server", id: 2 }, { area: "server", id: 1 })).toEqual([{ area: "server", id: 1 }, { area: "server", id: 2 }]);
  });

  it("andere Seite", () => {
    const r = { id: 1, a: { area: "server", id: 1 }, b: { area: "vm", id: 7 }, note: "", by: "admin", at: "" };
    expect(otherSide(r, { area: "server", id: 1 })).toEqual({ area: "vm", id: 7 });
    expect(otherSide(r, { area: "vm", id: 7 })).toEqual({ area: "server", id: 1 });
  });

  it("prüft Verweise aus Anfragen", () => {
    const areas = ["server", "vm"];
    expect(parseRef({ area: "server", id: "10005" }, areas)).toEqual({ area: "server", id: 10005 });
    for (const bad of [null, "x", { area: "kunden", id: 1 }, { area: "server", id: 0 }, { area: "server", id: 1.5 }, { area: "server", id: 3e9 }, { area: "server" }]) {
      expect(parseRef(bad, areas)).toBeNull();
    }
  });
});
