import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SessionUser } from "@/lib/types";
import { ENV } from "./env";
import { createSessionValue, readSessionPayload } from "./session";

// CMDB_TESTMODE=1 setzt vitest.config.ts vor dem Import (zufälliges Sitzungsgeheimnis, keine Datenbank)
const user: SessionUser = { username: "admin", displayName: "Test Admin", mail: "admin@example.org", role: "admin", groups: ["cmdb-admins"] };
const now = Date.UTC(2026, 11, 15, 9, 0, 0);

/** Cookie mit beliebigem Inhalt, richtig signiert */
function signed(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${createHmac("sha256", ENV.sessionSecret).update(data).digest("base64url")}`;
}

describe("Session-Cookie", () => {
  it("läuft im Testmodus mit einem Sitzungsgeheimnis", () => {
    expect(ENV.testMode).toBe(true);
    expect(ENV.sessionSecret.length).toBeGreaterThanOrEqual(32);
  });

  it("erstellt und liest eine gültige Sitzung", () => {
    const p = readSessionPayload(createSessionValue(user, now, 3600), now);
    expect(p).toMatchObject({ username: "admin", displayName: "Test Admin", mail: "admin@example.org", role: "admin", groups: ["cmdb-admins"] });
    expect(p?.iat).toBe(now / 1000);
    expect(p?.exp).toBe(now / 1000 + 3600);
    expect(p?.sid).toMatch(/^[\w-]{20,}$/);
  });

  it("jede Sitzung bekommt eine eigene ID", () => {
    const a = readSessionPayload(createSessionValue(user, now), now);
    const b = readSessionPayload(createSessionValue(user, now), now);
    expect(a?.sid).not.toBe(b?.sid);
  });

  it("abgelaufen: ab dem Ablaufzeitpunkt ungültig", () => {
    const value = createSessionValue(user, now, 60);
    expect(readSessionPayload(value, now + 59_999)).not.toBeNull();
    expect(readSessionPayload(value, now + 60_000)).toBeNull();
  });

  it("manipulierte Signatur oder manipulierter Inhalt: ungültig", () => {
    const value = createSessionValue({ ...user, role: "user" }, now);
    const [data, mac] = value.split(".");
    const flipped = mac.slice(0, -1) + (mac.endsWith("A") ? "B" : "A");
    expect(readSessionPayload(`${data}.${flipped}`, now)).toBeNull();
    const forged = Buffer.from(Buffer.from(data, "base64url").toString("utf8").replace('"role":"user"', '"role":"admin"')).toString("base64url");
    expect(forged).not.toBe(data);
    expect(readSessionPayload(`${forged}.${mac}`, now)).toBeNull();
  });

  it("leer oder ohne Signatur: ungültig", () => {
    expect(readSessionPayload(undefined, now)).toBeNull();
    expect(readSessionPayload("", now)).toBeNull();
    expect(readSessionPayload("nur-daten", now)).toBeNull();
    expect(readSessionPayload("daten.", now)).toBeNull();
  });

  it("Cookie ohne Sitzungs-ID oder Ausstellungszeit (alte Cookies): ungültig", () => {
    const exp = now / 1000 + 3600;
    expect(readSessionPayload(signed({ ...user, exp, iat: now / 1000 }), now)).toBeNull();
    expect(readSessionPayload(signed({ ...user, exp, sid: "abc" }), now)).toBeNull();
    expect(readSessionPayload(signed({ ...user, exp, iat: now / 1000, sid: "" }), now)).toBeNull();
    expect(readSessionPayload(signed({ ...user, exp, iat: now / 1000, sid: "abc" }), now)).not.toBeNull();
  });

  it("unbekannte Rolle oder kein JSON: ungültig; fremde Gruppen-Einträge werden verworfen", () => {
    const base = { ...user, exp: now / 1000 + 3600, iat: now / 1000, sid: "abc" };
    expect(readSessionPayload(signed({ ...base, role: "root" }), now)).toBeNull();
    const data = Buffer.from("kein json").toString("base64url");
    expect(readSessionPayload(`${data}.${createHmac("sha256", ENV.sessionSecret).update(data).digest("base64url")}`, now)).toBeNull();
    expect(readSessionPayload(signed({ ...base, groups: ["a", 1, null, "b"] }), now)?.groups).toEqual(["a", "b"]);
  });
});
