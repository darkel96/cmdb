import { useEffect, useState } from "react";
import { Building2, Search } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { AREAS, type Area } from "@/lib/areas";
import { withBack } from "@/lib/backLink";
import { SEARCH_MAX, highlightParts, normalizeQuery, queryError, type SearchResponse } from "@/lib/search";

const areaName = (a: Area) => a.plural ?? a.title.replace(/^Übersicht /, "");

/** Text mit markiertem Suchbegriff */
function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-sm bg-brand/15 text-inherit">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function Group({ label, total, shown, children }: { label: string; total: number; shown: number; children: React.ReactNode }) {
  return (
    <section aria-label={`Treffer ${label}`} className="animate-appear overflow-hidden rounded-lg border bg-card shadow-xs">
      <h2 className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-sm font-semibold">
        {label}
        <span className="rounded bg-muted px-1.5 text-xs font-medium tabular-nums text-muted-foreground" title="Treffer im Bereich">
          {total}
        </span>
      </h2>
      <ul className="divide-y">{children}</ul>
      {total > shown && (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          {shown} von {total} Treffern angezeigt – Suchbegriff genauer fassen, um die übrigen zu sehen.
        </p>
      )}
    </section>
  );
}

const itemClass = "flex flex-col gap-0.5 px-4 py-2.5 text-sm transition-colors duration-100 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";

/** Globale Suche: Treffer nach Bereich gruppiert, je Treffer ein Link zur Detailansicht */
export function SearchPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const q = normalizeQuery(params.get("q") ?? "");
  const [input, setInput] = useState(q);
  const [result, setResult] = useState<{ query: string; data?: SearchResponse; error?: string } | null>(null);
  const invalid = q ? queryError(q) : null;

  useEffect(() => setInput(q), [q]);

  useEffect(() => {
    if (!q || queryError(q)) {
      setResult(null);
      return;
    }
    let current = true;
    setResult({ query: q });
    api.search(q).then(
      (data) => current && setResult({ query: q, data }),
      (e: unknown) => current && setResult({ query: q, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      current = false;
    };
  }, [q]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = normalizeQuery(input);
    if (next) navigate(`/suche?${new URLSearchParams({ q: next })}`);
  };

  const data = result?.query === q ? result.data : undefined;
  const loading = Boolean(result && result.query === q && !result.data && !result.error);
  const count = data ? (data.customers?.total ?? 0) + data.areas.reduce((n, a) => n + a.total, 0) : 0;
  const from = `/suche?${new URLSearchParams({ q })}`;

  return (
    <div className="flex w-full flex-col gap-3">
      {/* Überschrift und Suchfeld bleiben beim Scrollen oben stehen, nur die Treffer scrollen. top negativ um den
          Seitenabstand von main, sonst bleibt oben ein Streifen frei, durch den die Treffer zu sehen sind */}
      <div className="sticky -top-4 z-10 -mt-4 flex flex-col gap-3 border-b bg-background pt-4 pb-3 lg:-top-5 lg:-mt-5 lg:pt-5" data-testid="search-head">
      <h1 className="text-2xl font-semibold">Suche</h1>
      <form role="search" aria-label="Suche in Kunden und Bereichen" onSubmit={submit} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={input}
            maxLength={SEARCH_MAX}
            autoFocus={!q}
            enterKeyHint="search"
            onChange={(e) => setInput(e.target.value)}
            aria-label="Suchbegriff"
            placeholder="Kunde, Hostname, IP-Adresse, Servicetag …"
            className="bg-card pl-8"
          />
        </div>
        <Button type="submit">Suche starten</Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Durchsucht Kunden und alle Bereiche mit Leserecht (Felder der Übersicht ohne Datum, eine Zahl auch als ID). Groß/Kleinschreibung egal, mindestens 2 Zeichen.
      </p>
      {/* Meldungen und Trefferzahl gehören zum festen Kopf, damit sie beim Scrollen nicht halb verdeckt werden */}
      {invalid && <p role="alert" className="text-sm text-destructive">{invalid}</p>}
      {result?.error && result.query === q && <p role="alert" className="text-sm text-destructive">{result.error}</p>}
      {loading && <p className="text-sm text-muted-foreground">Wird gesucht …</p>}
      {data && (
        <p className="text-sm" data-testid="search-summary">
          {count === 0 ? `Keine Treffer für „${data.query}“.` : `${count} Treffer für „${data.query}“`}
          {data.truncated && <span className="text-muted-foreground"> · nicht alle angezeigt</span>}
        </p>
      )}
      {data && Object.keys(data.errors).length > 0 && (
        <p role="alert" className="text-sm text-destructive">
          Nicht durchsucht: {Object.entries(data.errors).map(([id, msg]) => `${AREAS[id] ? areaName(AREAS[id]) : "Kunden"} (${msg})`).join(" · ")}
        </p>
      )}
      </div>

      {data && (
        <>
          {data.customers && data.customers.total > 0 && (
            <Group label="Kunden" total={data.customers.total} shown={data.customers.items.length}>
              {data.customers.items.map((c) => (
                <li key={c.id}>
                  <Link to={`/kunden/${c.id}`} viewTransition className={itemClass}>
                    <span className="flex items-center gap-2 font-medium">
                      <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      {/* Eigener span: sonst trennt der Flex-Abstand das markierte Wortstück vom Rest */}
                      <span>
                        <Marked text={c.name} query={data.query} />
                      </span>
                    </span>
                    {c.city && (
                      <span className="text-xs text-muted-foreground">
                        <Marked text={c.city} query={data.query} />
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </Group>
          )}
          {data.areas.map((r) => {
            const area = AREAS[r.id];
            if (!area) return null;
            return (
              <Group key={r.id} label={areaName(area)} total={r.total} shown={r.items.length}>
                {r.items.map((hit) => (
                  <li key={hit.id}>
                    <Link to={withBack(`/bereich/${area.id}/${hit.id}`, from)} viewTransition className={itemClass}>
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{hit.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {area.singular} {hit.id}
                          {hit.company ? ` · ${hit.company}` : ""}
                        </span>
                      </span>
                      {hit.matches.length > 0 && (
                        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          {hit.matches.map((m) => (
                            <span key={m.key} className="min-w-0 break-words">
                              {m.label}: <span className="text-foreground"><Marked text={m.value} query={data.query} /></span>
                            </span>
                          ))}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </Group>
            );
          })}
        </>
      )}
    </div>
  );
}
