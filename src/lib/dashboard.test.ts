import { describe, expect, it } from "vitest";
import { expiringSummary } from "./dashboard";

describe("expiringSummary", () => {
  it("zählt offene, abgelaufene (vor dem Stichtag) und EOL-Systeme", () => {
    const items = [
      { supportUntil: "2026-01-31", eol: true },
      { supportUntil: "2026-12-14", eol: false },
      { supportUntil: "2026-12-15", eol: false },
      { supportUntil: "2027-06-30", eol: true },
    ];
    expect(expiringSummary(items, "2026-12-15")).toEqual({ open: 4, expired: 2, eol: 2 });
  });

  it("ohne Systeme alles 0", () => {
    expect(expiringSummary([], "2026-12-15")).toEqual({ open: 0, expired: 0, eol: 0 });
  });
});
