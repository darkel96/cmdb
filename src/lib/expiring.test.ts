import { describe, expect, it } from "vitest";
import { EXPIRING_MONTHS, expiringWindow, inExpiringWindow } from "./expiring";

describe("expiringWindow: Stichtag heute + 9 Monate", () => {
  it("rechnet mit 9 Monaten", () => {
    expect(EXPIRING_MONTHS).toBe(9);
    expect(expiringWindow(new Date(2026, 0, 15))).toEqual({ to: "2026-10-15", today: "2026-01-15" });
  });

  it("über den Jahreswechsel", () => {
    expect(expiringWindow(new Date(2026, 11, 15)).to).toBe("2027-09-15");
  });

  it("Monatsende: auf den letzten Tag des Zielmonats begrenzt", () => {
    expect(expiringWindow(new Date(2026, 4, 31)).to).toBe("2027-02-28");
    // Schaltjahr
    expect(expiringWindow(new Date(2027, 4, 31)).to).toBe("2028-02-29");
    expect(expiringWindow(new Date(2026, 11, 31)).to).toBe("2027-09-30");
  });
});

describe("inExpiringWindow", () => {
  const window = expiringWindow(new Date(2026, 0, 15));

  it("bis einschließlich Stichtag", () => {
    expect(inExpiringWindow("2026-10-15", window)).toBe(true);
    expect(inExpiringWindow("2026-10-14", window)).toBe(true);
  });

  it("nach dem Stichtag nicht", () => {
    expect(inExpiringWindow("2026-10-16", window)).toBe(false);
    expect(inExpiringWindow("2030-01-01", window)).toBe(false);
  });

  it("längst abgelaufen bleibt auslaufend", () => {
    expect(inExpiringWindow("2019-03-01", window)).toBe(true);
  });

  it("ohne Datum: nein", () => {
    expect(inExpiringWindow("", window)).toBe(false);
  });
});
