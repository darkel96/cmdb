import { describe, expect, it } from "vitest";
import { REMINDER_DEFAULT, nextReminder, parseAddresses, reminderDue, reminderInput, scheduledDay, type ReminderConfig, type ReminderState } from "./reminderMail";

const weekdayOf = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

describe("scheduledDay: Versandtag im Monat", () => {
  it("letzter Montag im November 2026 ist der 30.", () => {
    expect(scheduledDay(2026, 11, 1, "last")).toBe(30);
  });

  it("1. bis 4. Montag im November 2026", () => {
    expect(["1", "2", "3", "4"].map((w) => scheduledDay(2026, 11, 1, w as "1"))).toEqual([2, 9, 16, 23]);
  });

  it("Sonntag (7): erster Sonntag am Monatsersten, letzter Sonntag im November 2026", () => {
    expect(scheduledDay(2026, 11, 7, "1")).toBe(1);
    expect(scheduledDay(2026, 11, 7, "last")).toBe(29);
  });

  it("letzter Freitag im Februar 2027 (28 Tage) und 2028 (Schaltjahr)", () => {
    expect(scheduledDay(2027, 2, 5, "last")).toBe(26);
    expect(scheduledDay(2028, 2, 5, "last")).toBe(25);
  });

  it("liefert für alle Monate, Wochentage und Wochen den richtigen Wochentag im Monat", () => {
    for (let month = 1; month <= 12; month++)
      for (let weekday = 1; weekday <= 7; weekday++) {
        for (const week of ["1", "2", "3", "4"] as const) {
          const day = scheduledDay(2027, month, weekday, week);
          expect(weekdayOf(2027, month, day)).toBe(weekday % 7);
          expect(Math.ceil(day / 7)).toBe(Number(week));
        }
        const last = scheduledDay(2027, month, weekday, "last");
        expect(weekdayOf(2027, month, last)).toBe(weekday % 7);
        expect(last + 7).toBeGreaterThan(daysIn(2027, month));
      }
  });
});

const config: ReminderConfig = { ...REMINDER_DEFAULT, enabled: true, weekday: 1, week: "last", time: "07:00", to: "a@example.org" };
const none: ReminderState = {};
const sentOn = (date: string): ReminderState => ({ lastSent: { date, at: `${date}T06:00:00.000Z`, by: "test", recipients: 1, items: 0 } });

describe("reminderDue: Versand fällig?", () => {
  // Winterzeit: 06:00 UTC = 07:00 in Deutschland
  it("am Versandtag ab der Uhrzeit (deutsche Zeit)", () => {
    expect(reminderDue(config, none, new Date("2026-11-30T06:00:00Z"))).toBe(true);
    expect(reminderDue(config, none, new Date("2026-11-30T15:00:00Z"))).toBe(true);
  });

  it("nicht vor der Uhrzeit", () => {
    expect(reminderDue(config, none, new Date("2026-11-30T05:59:00Z"))).toBe(false);
  });

  it("nicht an anderen Tagen", () => {
    expect(reminderDue(config, none, new Date("2026-11-23T10:00:00Z"))).toBe(false);
    expect(reminderDue(config, none, new Date("2026-12-01T10:00:00Z"))).toBe(false);
  });

  it("nicht, wenn heute schon gesendet", () => {
    expect(reminderDue(config, sentOn("2026-11-30"), new Date("2026-11-30T10:00:00Z"))).toBe(false);
    expect(reminderDue(config, sentOn("2026-10-26"), new Date("2026-11-30T10:00:00Z"))).toBe(true);
  });

  it("nicht, wenn der Versand ausgeschaltet ist", () => {
    expect(reminderDue({ ...config, enabled: false }, none, new Date("2026-11-30T10:00:00Z"))).toBe(false);
  });

  it("Tag nach deutscher Zeit, nicht nach UTC (23:30 UTC = 00:30 am Folgetag)", () => {
    const now = new Date("2026-11-29T23:30:00Z");
    expect(reminderDue({ ...config, time: "00:15" }, none, now)).toBe(true);
    expect(reminderDue({ ...config, time: "00:45" }, none, now)).toBe(false);
  });
});

describe("nextReminder: nächster Versand", () => {
  it("später im selben Monat", () => {
    expect(nextReminder(config, none, new Date("2026-11-15T10:00:00Z"))).toBe("2026-11-30 07:00");
  });

  it("heute zählt, solange noch nicht gesendet (auch nach der Uhrzeit)", () => {
    expect(nextReminder(config, none, new Date("2026-11-30T10:00:00Z"))).toBe("2026-11-30 07:00");
  });

  it("schon gesendet: nächster Monat", () => {
    expect(nextReminder(config, sentOn("2026-11-30"), new Date("2026-11-30T10:00:00Z"))).toBe("2026-12-28 07:00");
  });

  it("Jahreswechsel: nach dem letzten Montag im Dezember kommt Januar", () => {
    expect(nextReminder(config, none, new Date("2026-12-29T10:00:00Z"))).toBe("2027-01-25 07:00");
  });

  it("erster Montag: nach dem Termin geht es im Folgemonat weiter", () => {
    expect(nextReminder({ ...config, week: "1" }, none, new Date("2026-11-03T10:00:00Z"))).toBe("2026-12-07 07:00");
  });

  it("ausgeschaltet: leer", () => {
    expect(nextReminder({ ...config, enabled: false }, none, new Date("2026-11-15T10:00:00Z"))).toBe("");
  });
});

describe("parseAddresses", () => {
  it("trennt an Semikolon, Komma, Leerzeichen und Zeilenumbruch", () => {
    expect(parseAddresses("a@x.de; b@y.de,c@z.de\n d@w.de  e@v.de")).toEqual(["a@x.de", "b@y.de", "c@z.de", "d@w.de", "e@v.de"]);
  });

  it("leere Eingaben ergeben keine Adressen", () => {
    expect(parseAddresses("")).toEqual([]);
    expect(parseAddresses(" ; ,\n ")).toEqual([]);
  });
});

describe("reminderInput: Eingaben prüfen", () => {
  const valid = { ...REMINDER_DEFAULT, to: "a@example.org" };
  const error = (patch: Record<string, unknown>) => () => reminderInput({ ...valid, ...patch });

  it("übernimmt gültige Werte", () => {
    const result = reminderInput({ ...valid, enabled: true });
    expect(result).toMatchObject({ enabled: true, weekday: 1, week: "last", time: "07:00", to: "a@example.org", subject: REMINDER_DEFAULT.subject });
  });

  it("vereinheitlicht Adresslisten und entfernt den Schrägstrich am Ende der Adresse", () => {
    const result = reminderInput({ ...valid, to: "a@example.org, b@example.org\nc@example.org", baseUrl: "https://cmdb.example.test/" });
    expect(result.to).toBe("a@example.org; b@example.org; c@example.org");
    expect(result.baseUrl).toBe("https://cmdb.example.test");
  });

  it("nur echte Wahrheitswerte schalten ein", () => {
    expect(reminderInput({ ...valid, enabled: "true", includeList: 1 })).toMatchObject({ enabled: false, includeList: false });
  });

  it("Wochentag nur 1 bis 7", () => {
    expect(error({ weekday: 0 })).toThrow("Wochentag");
    expect(error({ weekday: 8 })).toThrow("Wochentag");
    expect(error({ weekday: 1.5 })).toThrow("Wochentag");
  });

  it("Woche nur 1 bis 4 oder letzte", () => {
    expect(error({ week: "5" })).toThrow("Woche");
  });

  it("Uhrzeit als HH:MM", () => {
    expect(error({ time: "7:00" })).toThrow("Uhrzeit");
    expect(error({ time: "24:00" })).toThrow("Uhrzeit");
    expect(error({ time: "23:60" })).toThrow("Uhrzeit");
    expect(reminderInput({ ...valid, time: "23:59" }).time).toBe("23:59");
  });

  it("ungültige oder zu viele Adressen", () => {
    expect(error({ cc: "kein-mail" })).toThrow("„kein-mail“");
    expect(error({ bcc: "a@b" })).toThrow("BCC");
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@example.org`).join(";");
    expect(error({ to: many })).toThrow("höchstens 50 Adressen");
  });

  it("eingeschaltet nur mit Empfänger unter „An“", () => {
    expect(error({ enabled: true, to: "" })).toThrow("mindestens einen Empfänger");
    expect(reminderInput({ ...valid, enabled: false, to: "" }).to).toBe("");
  });

  it("Pflichtfelder und Formate", () => {
    expect(error({ subject: "  " })).toThrow("Betreff");
    expect(error({ color: "blue" })).toThrow("Farbe");
    expect(error({ baseUrl: "ftp://cmdb.example.test" })).toThrow("Adresse der CMDB");
    expect(error({ subject: "x".repeat(201) })).toThrow("höchstens 200 Zeichen");
  });

  it("eigenes HTML darf nicht leer sein", () => {
    expect(error({ customHtml: true, html: "  " })).toThrow("Eigenes HTML ist leer");
    expect(reminderInput({ ...valid, customHtml: true, html: "<p>{liste}</p>" }).customHtml).toBe(true);
  });

  it("ohne Objekt: Fehler statt Absturz", () => {
    expect(() => reminderInput(null)).toThrow("Wochentag");
  });
});
