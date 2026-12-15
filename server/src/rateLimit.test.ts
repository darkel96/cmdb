import { describe, expect, it } from "vitest";
import { ENV } from "./env";
import { lockedFor, recordFailure, recordSuccess } from "./rateLimit";

const max = ENV.loginMaxFailures;
const windowSeconds = ENV.loginLockMinutes * 60;
const t0 = Date.UTC(2026, 11, 15, 9, 0, 0);

/** n Fehlversuche zum Zeitpunkt now */
const fail = (keys: string[], n: number, now = t0) => {
  for (let i = 0; i < n; i++) recordFailure(keys, now);
};

describe("Sperre nach Fehlversuchen", () => {
  it("ohne Fehlversuche nicht gesperrt", () => {
    expect(lockedFor(["user:frei", "ip:10.0.0.1"], t0)).toBe(0);
  });

  it("Benutzername: gesperrt ab dem letzten erlaubten Fehlversuch bis zum Ende des Fensters", () => {
    const keys = ["user:anna"];
    fail(keys, max - 1);
    expect(lockedFor(keys, t0)).toBe(0);
    fail(keys, 1);
    expect(lockedFor(keys, t0)).toBe(windowSeconds);
    expect(lockedFor(keys, t0 + 1000)).toBe(windowSeconds - 1);
    // aufgerundet auf ganze Sekunden
    expect(lockedFor(keys, t0 + 1)).toBe(windowSeconds);
  });

  it("nach Ablauf des Fensters wieder frei, gezählt wird neu", () => {
    const keys = ["user:bernd"];
    fail(keys, max);
    const later = t0 + windowSeconds * 1000;
    expect(lockedFor(keys, later)).toBe(0);
    fail(keys, max - 1, later);
    expect(lockedFor(keys, later)).toBe(0);
  });

  it("Adresse: erst beim Vierfachen gesperrt (mehrere Personen hinter einer Adresse)", () => {
    const keys = ["ip:10.0.0.2"];
    fail(keys, max * 4 - 1);
    expect(lockedFor(keys, t0)).toBe(0);
    fail(keys, 1);
    expect(lockedFor(keys, t0)).toBe(windowSeconds);
  });

  it("mehrere Schlüssel: gesperrt, sobald einer gesperrt ist; längste Wartezeit zählt", () => {
    fail(["user:clara"], max, t0);
    fail(["user:dora"], max, t0 + 60_000);
    expect(lockedFor(["user:clara", "ip:10.0.0.3"], t0)).toBe(windowSeconds);
    expect(lockedFor(["user:clara", "user:dora"], t0 + 60_000)).toBe(windowSeconds);
  });

  it("erfolgreiche Anmeldung setzt die Zähler zurück", () => {
    const keys = ["user:emil", "ip:10.0.0.4"];
    fail(keys, max);
    expect(lockedFor(keys, t0)).toBeGreaterThan(0);
    recordSuccess(keys);
    expect(lockedFor(keys, t0)).toBe(0);
    fail(keys, max - 1);
    expect(lockedFor(keys, t0)).toBe(0);
  });
});
