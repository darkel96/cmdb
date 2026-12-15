/** Kalender-Abo im Testmodus (Speicher): Token erzeugen, prüfen, ersetzen, widerrufen; Rolle ohne Sitzung */
import { describe, expect, it } from "vitest";
import { calendarOwner, calendarTokenInfo, createCalendarToken, hashToken, isTokenFormat, revokeCalendarToken } from "./calendar";
import { ownerUser } from "./routes/calendar";

describe("Kalender-Abo: Token (Testmodus)", () => {
  const owner = { username: "admin", displayName: "Test Admin", groups: ["gruppe-a"] };

  it("32 Byte Zufall als base64url, nur der Hash wird verglichen", async () => {
    const { token } = await createCalendarToken(owner);
    expect(isTokenFormat(token)).toBe(true);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(hashToken(token)).toHaveLength(32);
    expect(await calendarOwner(token)).toEqual(owner);
    expect((await calendarTokenInfo("admin"))?.lastUsedAt).not.toBeNull();
  });

  it("falsches Format oder unbekannt: null", async () => {
    expect(await calendarOwner("")).toBeNull();
    expect(await calendarOwner("zu-kurz")).toBeNull();
    expect(await calendarOwner("A".repeat(43))).toBeNull();
    expect(await calendarOwner(`${"A".repeat(42)}=`)).toBeNull();
  });

  it("neuer Token ersetzt den alten; Widerruf löscht ihn", async () => {
    const first = await createCalendarToken(owner);
    const second = await createCalendarToken(owner);
    expect(second.token).not.toBe(first.token);
    expect(await calendarOwner(first.token)).toBeNull();
    expect(await calendarOwner(second.token)).not.toBeNull();
    expect(await revokeCalendarToken("admin")).toBe(true);
    expect(await revokeCalendarToken("admin")).toBe(false);
    expect(await calendarOwner(second.token)).toBeNull();
    expect(await calendarTokenInfo("admin")).toBeNull();
  });

  it("Rolle ohne Sitzung: im Testmodus die feste Rolle der Testbenutzer, Unbekannte sind „user“", () => {
    expect(ownerUser(owner).role).toBe("admin");
    expect(ownerUser({ username: "user", displayName: "", groups: [] }).role).toBe("user");
    expect(ownerUser({ username: "jemand", displayName: "", groups: ["admins"] }).role).toBe("user");
  });
});
