import { describe, expect, it } from "vitest";
import type { AreaRow } from "./areas";
import { buildIcs, calendarEvents, escapeText, foldLine, type CalendarEvent } from "./calendar";

const NOW = new Date("2026-12-15T10:00:00Z");
const octets = (s: string) => new TextEncoder().encode(s).length;

const row = (id: number, supportUntil: string, extra: Partial<AreaRow> = {}): AreaRow => ({ id, supportUntil, company: "Muster GmbH", model: "Rack 2U", status: "", ...extra }) as AreaRow;

describe("Kalender-Abo: ICS-Erzeugung", () => {
  it("maskiert Backslash, Semikolon, Komma und Zeilenumbrüche", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });

  it("faltet bei 75 Oktetts, Folgezeilen mit Leerzeichen, nie mitten in einem UTF-8-Zeichen", () => {
    const line = `SUMMARY:${"ä".repeat(100)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(octets(p)).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    // Entfalten ergibt wieder die Zeile
    expect(folded.replace(/\r\n /g, "")).toBe(line);
    expect(foldLine("kurz")).toBe("kurz");
    expect(octets(foldLine("x".repeat(75)))).toBe(75);
    expect(foldLine("x".repeat(76)).split("\r\n")).toEqual(["x".repeat(75), " x"]);
  });

  it("ganztägige Termine im Zeitraum −30 bis +365 Tage, ohne Archiv, stabile UID", () => {
    const rows = {
      server: [
        row(10001, "2026-12-31"),
        row(10002, "2026-11-15"), // genau 30 Tage zurück: drin
        row(10003, "2026-11-14"), // 31 Tage zurück: nicht
        row(10004, "2027-12-15"), // genau 365 Tage voraus: drin
        row(10005, "2027-12-16"),
        row(10006, "2027-01-10", { status: "Verlängert" }),
        row(10007, ""),
        row(10008, "2027-02-30"),
      ],
      oracle: [row(1, "2027-01-01")], // kein Bereich der Seite „Auslaufend“
    };
    const events = calendarEvents(rows, { baseUrl: "https://cmdb.example.test/", now: NOW });
    expect(events.map((e) => e.uid)).toEqual(["server-10002-20261115@cmdb", "server-10001-20261231@cmdb", "server-10004-20271215@cmdb"]);
    const first = events.find((e) => e.uid.startsWith("server-10001"))!;
    expect(first.summary).toBe("Support endet: Server Rack 2U (Muster GmbH)");
    expect(first.url).toBe("https://cmdb.example.test/bereich/server/10001");
    expect(first.description).toContain("Support bis: 31.12.2026");
    // UID hängt nur an Bereich, Nummer und Datum: geänderte Bezeichnung oder Uhrzeit des Abrufs → derselbe Termin
    const renamed = { server: rows.server.map((r) => ({ ...r, model: "Neu", company: "Andere AG" })) };
    expect(calendarEvents(renamed, { now: new Date("2026-12-15T20:00:00Z") }).map((e) => e.uid)).toEqual(events.map((e) => e.uid));
    // Neues Support-Ende → neuer Termin
    expect(calendarEvents({ server: [row(10001, "2027-03-31")] }, { now: NOW })[0].uid).toBe("server-10001-20270331@cmdb");
  });

  it("baut einen gültigen Kalender: CRLF, VALUE=DATE, DTEND am Folgetag, maskierte Texte", () => {
    const event: CalendarEvent = { uid: "server-1-20261231@cmdb", date: "2026-12-31", summary: "Support endet: Server A, B; C", description: "Zeile 1\nZeile 2", url: "https://cmdb.example.test/bereich/server/1" };
    const ics = buildIcs([event], NOW);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("\r\nDTSTART;VALUE=DATE:20261231\r\n");
    expect(unfolded).toContain("\r\nDTEND;VALUE=DATE:20270101\r\n");
    expect(unfolded).toContain("\r\nDTSTAMP:20261215T100000Z\r\n");
    expect(unfolded).toContain("\r\nSUMMARY:Support endet: Server A\\, B\\; C\r\n");
    expect(unfolded).toContain("\r\nDESCRIPTION:Zeile 1\\nZeile 2\r\n");
    expect(unfolded).toContain("\r\nUID:server-1-20261231@cmdb\r\n");
    for (const line of ics.split("\r\n")) expect(octets(line)).toBeLessThanOrEqual(75);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("ohne Basis-Adresse kein URL-Feld; leerer Kalender ist gültig", () => {
    const events = calendarEvents({ server: [row(10001, "2026-12-31")] }, { now: NOW });
    expect(events[0].url).toBe("");
    expect(buildIcs(events, NOW)).not.toContain("\r\nURL:");
    expect(buildIcs([], NOW)).toMatch(/^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/);
  });
});
