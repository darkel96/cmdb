import { describe, expect, it } from "vitest";
import { ENV } from "./env";
import { isRevoked, loadRevocations, revokeSession, revokeUser } from "./sessionStore";

// Testmodus (vitest.config.ts): Widerrufe nur im Speicher, keine Datenbank
describe("Widerruf von Sitzungen (Testmodus)", () => {
  it("läuft im Testmodus", () => {
    expect(ENV.testMode).toBe(true);
  });

  it("nichts widerrufen: Sitzung gilt", () => {
    expect(isRevoked("sid-frei", "niemand", 1000)).toBe(false);
  });

  it("Abmelden sperrt genau diese Sitzung bis zu ihrem Ablauf", async () => {
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 3600;
    await revokeSession("sid-abgemeldet", exp, "anna");
    expect(isRevoked("sid-abgemeldet", "anna", exp - 3600, now)).toBe(true);
    expect(isRevoked("sid-andere", "anna", exp - 3600, now)).toBe(false);
    // nach dem Ablauf ist die Sitzung ohnehin ungültig, der Eintrag zählt nicht mehr
    expect(isRevoked("sid-abgemeldet", "anna", exp - 3600, exp * 1000)).toBe(false);
  });

  it("alle Sitzungen einer Person: nur die vorher ausgestellten", async () => {
    await revokeUser("bernd", "admin");
    const at = Math.floor(Date.now() / 1000);
    expect(isRevoked("sid-alt", "bernd", at - 60)).toBe(true);
    expect(isRevoked("sid-neu", "bernd", at + 60)).toBe(false);
    expect(isRevoked("sid-alt", "clara", at - 60)).toBe(false);
  });

  it("der Widerruf einer Person gilt höchstens so lange wie die längste Sitzung", async () => {
    await revokeUser("dora", "admin");
    const at = Math.floor(Date.now() / 1000);
    const longest = Math.max(ENV.sessionHours * 3600, ENV.rememberDays * 86400) * 1000;
    expect(isRevoked("sid-alt", "dora", at - 60, Date.now() + longest - 60_000)).toBe(true);
    expect(isRevoked("sid-alt", "dora", at - 60, Date.now() + longest + 60_000)).toBe(false);
  });

  it("Aufräumen entfernt abgelaufene Einträge", async () => {
    const now = Date.now();
    await revokeSession("sid-kurz", Math.floor(now / 1000) + 10, "emil");
    expect(isRevoked("sid-kurz", "emil", 0, now)).toBe(true);
    await loadRevocations(now + 3600_000 * 24 * 365);
    // auch mit einem Zeitpunkt vor dem Ablauf bleibt er entfernt
    expect(isRevoked("sid-kurz", "emil", 0, now)).toBe(false);
  });
});
