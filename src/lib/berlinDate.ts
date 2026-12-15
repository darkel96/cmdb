/** Kalendertage in Deutschland (Europe/Berlin) als JJJJ-MM-TT, gemeinsam für Dienst und Frontend */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Gültiges Datum JJJJ-MM-TT (auch kein 31.02.) */
export function isIsoDay(value: string): boolean {
  const m = ISO_DAY.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function parts(at: number): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
}

/** Heutiges Datum in Deutschland */
export function berlinToday(now = new Date()): string {
  const p = parts(now.getTime());
  return `${p.year}-${p.month}-${p.day}`;
}

/** Tage addieren (Kalendertage, ohne Zeitzone) */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Abstand Berlin − UTC in Millisekunden zu einem Zeitpunkt */
function berlinOffset(at: number): number {
  const p = parts(at);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(at / 1000) * 1000;
}

/**
 * Beginn des Tages (00:00 in Deutschland) als Zeitpunkt. Die Umstellung auf Sommer-/Winterzeit liegt um 01:00 UTC, also
 * nach 00:00 UTC desselben Tages: Der Abstand dort ist derselbe wie um Mitternacht in Deutschland.
 */
export function berlinDayStart(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  return new Date(utcMidnight - berlinOffset(utcMidnight));
}
