import { beforeEach, describe, expect, it, vi } from "vitest";
import { AREAS } from "@/lib/areas";

const listArea = vi.fn();
vi.mock("./db", () => ({
  DbError: class DbError extends Error {},
  listArea: (...args: unknown[]) => listArea(...args),
  listCustomers: async () => [],
}));
vi.mock("./routes/masterData", () => ({ decorate: async (_area: unknown, rows: unknown) => rows }));
vi.mock("./env", () => ({ ENV: { testMode: false } }));

const { cachedAreaRows, clearReadCache, readAreas, READ_CACHE_MS } = await import("./readCache");
const { DbError } = await import("./db");

describe("Zwischenspeicher der Auswertungen", () => {
  beforeEach(() => {
    clearReadCache();
    listArea.mockReset();
    vi.useRealTimers();
  });

  it("liest einen Bereich nur einmal, bis er abläuft oder geleert wird; liefert Kopien", async () => {
    listArea.mockResolvedValue([{ id: 1, company: "Muster AG" }]);
    const a = await cachedAreaRows(AREAS.server);
    a[0].company = "verändert";
    const b = await cachedAreaRows(AREAS.server);
    expect(listArea).toHaveBeenCalledTimes(1);
    expect(b[0].company).toBe("Muster AG");
    clearReadCache();
    await cachedAreaRows(AREAS.server);
    expect(listArea).toHaveBeenCalledTimes(2);
  });

  it("läuft nach READ_CACHE_MS ab", async () => {
    vi.useFakeTimers();
    listArea.mockResolvedValue([]);
    await cachedAreaRows(AREAS.server);
    vi.advanceTimersByTime(READ_CACHE_MS + 1);
    await cachedAreaRows(AREAS.server);
    expect(listArea).toHaveBeenCalledTimes(2);
  });

  it("merkt sich keine Fehler; ein nicht lesbarer Bereich steht in errors, die anderen werden geliefert", async () => {
    listArea.mockImplementation(async (area: { id: string }) => {
      if (area.id === "switche") throw new DbError("kein Leserecht", 503);
      return [{ id: 7 }];
    });
    const { rows, errors } = await readAreas([AREAS.server, AREAS.switche]);
    expect(Object.keys(rows)).toEqual(["server"]);
    expect(errors).toEqual({ switche: "kein Leserecht" });
    await readAreas([AREAS.switche]).catch(() => undefined);
    expect(listArea.mock.calls.filter(([a]) => a.id === "switche")).toHaveLength(2);
  });
});
