import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { RefreshCw } from "lucide-react";
import { DataTable, type Column } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { AREAS, type Area } from "@/lib/areas";
import { withBack } from "@/lib/backLink";
import { QUALITY_CHECKS, type DataQualityResponse, type QualityCheckId, type QualityFinding } from "@/lib/dataQuality";
import { deDate } from "@/lib/expiring";
import { useSessionState } from "@/lib/sessionView";
import { cn } from "@/lib/utils";
import { ReportsLayout } from "./ReportsPage";

const FROM = "/auflistungen/datenqualitaet";
const areaName = (a: Area | undefined) => (a ? (a.plural ?? a.title.replace(/^Übersicht /, "")) : "");
const checkLabel = (id: QualityCheckId) => QUALITY_CHECKS.find((c) => c.id === id)?.label ?? id;

type Item = QualityFinding & { key: string };

const chipClass = (active: boolean) =>
  cn(
    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors duration-150",
    active ? "border-brand bg-brand text-brand-foreground" : "bg-card text-muted-foreground hover:border-brand hover:text-foreground",
  );

/** Bericht „Datenqualität“: Befunde je Prüfung und Bereich, Filter, Export als CSV, Link zum Eintrag */
export function DataQualityPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<DataQualityResponse | null>(null);
  const [error, setError] = useState("");
  const [check, setCheck] = useSessionState<QualityCheckId | null>("datenqualitaet", "check", null);
  const [area, setArea] = useSessionState<string | null>("datenqualitaet", "area", null);
  // Gemerkter Filter einer Prüfung, die es nicht mehr gibt: zurück auf „Alle“
  useEffect(() => {
    if (check && !QUALITY_CHECKS.some((c) => c.id === check)) setCheck(null);
  }, [check, setCheck]);

  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  // Prüft bei jedem Aufruf neu auf den aktuellen Daten; die bisherigen Befunde bleiben bis dahin stehen
  const load = useCallback((fresh = false) => {
    setLoading(true);
    setError("");
    api
      .dataQuality(null, fresh)
      .then(
        (d) => {
          setData(d);
          setCheckedAt(new Date());
        },
        (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => load(), [load]);

  const all = useMemo<Item[]>(() => (data?.findings ?? []).map((f, i) => ({ ...f, key: `${i}:${f.check}:${f.area}:${f.id}` })), [data]);
  const ofArea = area ? all.filter((f) => f.area === area) : all;
  const ofCheck = check ? all.filter((f) => f.check === check) : all;
  const items = ofArea.filter((f) => !check || f.check === check);
  const areasWithFindings = [...new Set(all.map((f) => f.area))];

  const columns: Column<Item>[] = [
    { key: "check", label: "Prüfung", value: (f) => checkLabel(f.check), width: 190 },
    { key: "area", label: "Bereich", value: (f) => areaName(AREAS[f.area]), width: 140 },
    { key: "id", label: "ID", value: (f) => String(f.id), width: 80, className: "tabular-nums" },
    { key: "company", label: "Firma", value: (f) => f.company, width: 200 },
    { key: "name", label: "Bezeichnung", value: (f) => f.name, width: 180 },
    { key: "problem", label: "Problem", value: (f) => f.problem },
  ];

  return (
    <ReportsLayout fill>
      {/* Ab Desktop-Breite scrollt nur die Tabelle, Kopf und Filter bleiben stehen */}
      <section className="animate-appear flex min-w-0 flex-col gap-3 lg:min-h-0" aria-label="Datenqualität">
        <div className="rounded-lg border bg-card px-5 py-4 shadow-xs">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
            <div className="mr-auto">
              <h2 className="text-lg font-semibold">Datenqualität</h2>
              <p className="text-sm text-muted-foreground">
                Unbekannte Kunden, leere Pflichtfelder, doppelte Hostnamen und IP-Adressen, Ende vor Beginn, unplausible Daten
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => load(true)} disabled={loading} aria-busy={loading} className="self-center">
              <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden />
              {loading ? "Prüft …" : "Jetzt prüfen"}
            </Button>
            {data && (
              <div className="flex items-baseline gap-2" data-testid="quality-total">
                <span className="text-3xl font-semibold tabular-nums">{all.length}</span>
                <span className="text-sm text-muted-foreground">{all.length === 1 ? "Befund" : "Befunde"}</span>
              </div>
            )}
          </div>
          {data && (
            <p className="mt-2 text-xs text-muted-foreground">
              <span data-testid="quality-checked-at">
                Stand {deDate(data.today)}
                {checkedAt && `, ${checkedAt.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} Uhr`}
              </span>{" "}
              · {data.areas.length} {data.areas.length === 1 ? "Bereich" : "Bereiche"} mit Leserecht geprüft
              {!data.customersChecked && " · Kundennamen nicht geprüft (kein Leserecht Kunden)"}
            </p>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {data && Object.keys(data.errors).length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            Nicht geprüft: {Object.entries(data.errors).map(([id, msg]) => `${areaName(AREAS[id]) || "Kunden"} (${msg})`).join(" · ")}
          </p>
        )}

        {data && (
          <>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Nach Prüfung filtern">
              <span className="mr-1 text-xs font-medium text-muted-foreground">Prüfung</span>
              <button type="button" aria-pressed={check === null} className={chipClass(check === null)} onClick={() => setCheck(null)}>
                Alle <span className="tabular-nums opacity-80">{ofArea.length}</span>
              </button>
              {QUALITY_CHECKS.map((c) => (
                <button key={c.id} type="button" aria-pressed={check === c.id} title={c.description} className={chipClass(check === c.id)} onClick={() => setCheck(check === c.id ? null : c.id)}>
                  {c.label} <span className="tabular-nums opacity-80">{ofArea.filter((f) => f.check === c.id).length}</span>
                </button>
              ))}
            </div>
            {areasWithFindings.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Nach Bereich filtern">
                <span className="mr-1 text-xs font-medium text-muted-foreground">Bereich</span>
                <button type="button" aria-pressed={area === null} className={chipClass(area === null)} onClick={() => setArea(null)}>
                  Alle <span className="tabular-nums opacity-80">{ofCheck.length}</span>
                </button>
                {areasWithFindings.map((id) => (
                  <button key={id} type="button" aria-pressed={area === id} className={chipClass(area === id)} onClick={() => setArea(area === id ? null : id)}>
                    {areaName(AREAS[id])} <span className="tabular-nums opacity-80">{ofCheck.filter((f) => f.area === id).length}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <DataTable
          key={`${check ?? "*"}:${area ?? "*"}`}
          title="Befunde"
          storageKey="datenqualitaet"
          columns={columns}
          rows={items}
          rowKey={(f) => f.key}
          exportName="datenqualitaet"
          emptyText={!data && !error ? "Wird geprüft …" : "Keine Befunde."}
          rowHref={(f) => withBack(`/bereich/${f.area}/${f.id}`, FROM)}
          onOpen={(f) => navigate(`/bereich/${f.area}/${f.id}`, { viewTransition: true, state: { back: { to: FROM, label: "Zurück zu Datenqualität" } } })}
        />
      </section>
    </ReportsLayout>
  );
}
