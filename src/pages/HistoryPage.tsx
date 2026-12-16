import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Link } from "react-router";
import { ACTION_LABEL, ACTION_TONE, HistoryChanges } from "@/components/HistoryPanel";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { AREAS } from "@/lib/areas";
import { withBack } from "@/lib/backLink";
import { addDays, berlinToday } from "@/lib/berlinDate";
import { deDate } from "@/lib/expiring";
import { HISTORY_ACTIONS, HISTORY_DEFAULT_DAYS, HISTORY_QUERY_MAX, type GlobalHistoryEntry, type GlobalHistoryResponse, type HistoryFilter } from "@/lib/history";
import { useSessionState } from "@/lib/sessionView";
import { cn } from "@/lib/utils";
import { ReportsLayout } from "./ReportsPage";

const FROM = "/auflistungen/verlauf";

type Filter = Pick<HistoryFilter, "from" | "to" | "user" | "area" | "action" | "q">;

const defaultFilter = (): Filter => {
  const today = berlinToday();
  return { from: addDays(today, -HISTORY_DEFAULT_DAYS), to: today, user: "", area: "", action: "", q: "" };
};

/** Bereich lesbar: „Kunden“ bzw. Mehrzahl der Systemart */
export const historyAreaName = (id: string) => (id === "kunden" ? "Kunden" : (AREAS[id]?.plural ?? AREAS[id]?.singular ?? id));

/** Eintrag als Text: Kundenname bzw. Systemart und Nummer */
const itemLabel = (e: GlobalHistoryEntry) =>
  e.area === "kunden" ? (e.itemName ?? `Kunde ${e.itemId}`) : `${AREAS[e.area]?.singular ?? e.area} ${e.itemId}${e.itemName ? ` · ${e.itemName}` : ""}`;
const itemPath = (e: GlobalHistoryEntry) => (e.area === "kunden" ? `/kunden/${e.itemId}` : `/bereich/${e.area}/${e.itemId}`);

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm";

/**
 * Änderungsverlauf über alle Bereiche: wer hat wann was geändert, neueste oben. Nur Bereiche mit Leserecht (prüft der
 * Dienst). Filter Zeitraum (Standard 30 Tage), Person, Bereich, Aktion, Freitext; der Dienst liefert seitenweise.
 */
export function HistoryPage() {
  const [filter, setFilter] = useSessionState<Filter>("verlauf", "filter", defaultFilter());
  // Freitext erst nach einer kurzen Pause abfragen
  const [text, setText] = useState(filter.q);
  const [data, setData] = useState<GlobalHistoryResponse | null>(null);
  const [items, setItems] = useState<GlobalHistoryEntry[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === text.trim() ? f : { ...f, q: text.trim() })), 300);
    return () => clearTimeout(t);
  }, [text, setFilter]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.globalHistory(filter).then(
      (d) => {
        if (!active) return;
        setData(d);
        setItems(d.items);
        setLoading(false);
      },
      (e: unknown) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setData(null);
        setItems([]);
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [filter]);

  const more = async () => {
    setLoading(true);
    try {
      const d = await api.globalHistory({ ...filter, offset: items.length });
      setItems((list) => [...list, ...d.items]);
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const set = (patch: Partial<Filter>) => setFilter((f) => ({ ...f, ...patch }));
  const reset = () => {
    setText("");
    setFilter(defaultFilter());
  };
  const users = [...new Set([...(data?.users ?? []), ...(filter.user ? [filter.user] : [])])];
  const areas = data?.areas ?? [];

  return (
    <ReportsLayout fill>
      {/* Ab Desktop-Breite scrollt nur die Liste, Filter und „Weitere laden“ bleiben stehen */}
      <section className="animate-appear flex min-w-0 flex-col gap-3 lg:min-h-0" aria-label="Änderungsverlauf">
        <div className="rounded-lg border bg-card px-5 py-4 shadow-xs">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
            <div className="mr-auto">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <History className="size-4 text-muted-foreground" aria-hidden />
                Änderungsverlauf
              </h2>
              <p className="text-sm text-muted-foreground">Änderungen über die CMDB in allen Bereichen mit Leserecht · Änderungen in GAPTEQ erscheinen hier nicht</p>
            </div>
            {data?.available && (
              <div className="flex items-baseline gap-2" data-testid="history-total">
                <span className="text-3xl font-semibold tabular-nums">{data.total}</span>
                <span className="text-sm text-muted-foreground">{data.total === 1 ? "Änderung" : "Änderungen"}</span>
              </div>
            )}
          </div>

          <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" role="search" aria-label="Verlauf filtern" onSubmit={(e) => e.preventDefault()}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-von">Von</Label>
              <DateInput id="verlauf-von" value={filter.from} onChange={(from) => from && set({ from })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-bis">Bis</Label>
              <DateInput id="verlauf-bis" value={filter.to} onChange={(to) => to && set({ to })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-person">Person</Label>
              <select id="verlauf-person" className={selectClass} value={filter.user} onChange={(e) => set({ user: e.target.value })}>
                <option value="">Alle</option>
                {users.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-bereich">Bereich</Label>
              <select id="verlauf-bereich" className={selectClass} value={filter.area} onChange={(e) => set({ area: e.target.value })}>
                <option value="">Alle mit Leserecht</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {historyAreaName(a)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-aktion">Aktion</Label>
              <select id="verlauf-aktion" className={selectClass} value={filter.action} onChange={(e) => set({ action: e.target.value as Filter["action"] })}>
                <option value="">Alle</option>
                {HISTORY_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {ACTION_LABEL[a]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="verlauf-text">Freitext</Label>
              <Input id="verlauf-text" type="search" value={text} maxLength={HISTORY_QUERY_MAX} placeholder="Feld, Wert, Person, Nummer …" onChange={(e) => setText(e.target.value)} />
            </div>
          </form>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              Zeitraum {deDate(filter.from)} bis {deDate(filter.to)}
            </span>
            <button type="button" className="text-brand hover:underline" onClick={reset}>
              Filter zurücksetzen
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {data && !data.available && <p className="text-sm text-muted-foreground">Der Verlauf ist hier nicht verfügbar.</p>}

        {data?.available && (
          <div className="flex flex-col overflow-hidden rounded-lg border bg-card shadow-xs lg:min-h-0">
            {items.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">{loading ? "Wird geladen …" : "Keine Änderungen im Zeitraum."}</p>
            ) : (
              <ol className="scroll-thin divide-y text-sm lg:min-h-0 lg:flex-1" aria-label="Änderungen" data-testid="history-scroll">
                {items.map((h) => (
                  <li key={h.id} className="flex flex-col gap-1.5 px-4 py-2.5 md:flex-row md:gap-4" data-testid="history-entry">
                    <div className="flex shrink-0 flex-col gap-1 md:w-72">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", ACTION_TONE[h.action])}>{ACTION_LABEL[h.action]}</span>
                        <span className="tabular-nums">{new Date(h.at).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })}</span>
                        <span className="text-xs text-muted-foreground">{h.username}</span>
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        <span className="text-muted-foreground">{historyAreaName(h.area)}</span>
                        <Link to={withBack(itemPath(h), FROM)} viewTransition className="font-medium text-brand hover:underline">
                          {itemLabel(h)}
                        </Link>
                        {h.itemCompany && <span className="text-muted-foreground">{h.itemCompany}</span>}
                      </div>
                    </div>
                    <HistoryChanges entry={h} />
                  </li>
                ))}
              </ol>
            )}
            {items.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
                <span>
                  {items.length} von {data.total} angezeigt
                </span>
                {items.length < data.total && (
                  <Button type="button" variant="outline" size="sm" disabled={loading} onClick={more}>
                    Weitere laden
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {!data && !error && <p className="text-sm text-muted-foreground">Wird geladen …</p>}
      </section>
    </ReportsLayout>
  );
}
