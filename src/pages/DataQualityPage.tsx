import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { CheckCheck, RefreshCw, RotateCcw, UserRoundPen } from "lucide-react";
import { DataTable, type Column } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { AREAS, type Area } from "@/lib/areas";
import { withBack } from "@/lib/backLink";
import { ACK_NOTE_MAX, QUALITY_CHECKS, type DataQualityResponse, type QualityCheckId, type QualityFinding } from "@/lib/dataQuality";
import { deDate } from "@/lib/expiring";
import { useSessionState } from "@/lib/sessionView";
import { cn } from "@/lib/utils";
import { useAuth } from "@/state/auth";
import { ReportsLayout } from "./ReportsPage";

const FROM = "/auflistungen/datenqualitaet";
const areaName = (a: Area | undefined) => (a ? (a.plural ?? a.title.replace(/^Übersicht /, "")) : "");
const checkLabel = (id: QualityCheckId) => QUALITY_CHECKS.find((c) => c.id === id)?.label ?? id;

type Item = QualityFinding & { key: string };

const ackText = (f: QualityFinding) =>
  f.ack ? `${f.ack.by}, ${new Date(f.ack.at).toLocaleDateString("de-DE")}${f.ack.note ? `: ${f.ack.note}` : ""}` : "";

/**
 * Bearbeitung eines Befunds unter den Filtern: Kunde zuordnen (Auswahl aus den Kunden, ändert nur dieses Feld am
 * Eintrag, mit Änderungsverlauf) oder als geprüft markieren (mit Bemerkung)
 */
function FindingAction({ kind, finding, onDone, onCancel }: { kind: "assign" | "ack"; finding: QualityFinding; onDone: (message: string) => void; onCancel: () => void }) {
  const [customers, setCustomers] = useState<string[] | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (kind === "assign") api.customers().then((r) => setCustomers(r.items.map((c) => c.name).sort((a, b) => a.localeCompare(b, "de"))), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [kind]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      if (kind === "assign") {
        const field = finding.field!;
        await api.updateFields(finding.area, finding.id, { [field]: value }, { [field]: finding.value ?? "" });
        onDone(`${finding.name} (${finding.id}): Kunde „${value}“ zugeordnet.`);
      } else {
        await api.ackQuality(finding, value);
        onDone(`${finding.name} (${finding.id}): als geprüft markiert.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div role="group" aria-label={kind === "assign" ? "Kunde zuordnen" : "Als geprüft markieren"} className="animate-appear flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
      <p>
        <span className="font-medium">{kind === "assign" ? "Kunde zuordnen" : "Als geprüft markieren"}:</span> {areaName(AREAS[finding.area])} {finding.id} · {finding.problem}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {kind === "assign" ? (
          <Combobox value={value} options={customers ?? []} onChange={setValue} placeholder={customers ? "– Kunde wählen –" : "Kunden werden geladen …"} clearable={false} className="w-80" label="Kunde" />
        ) : (
          <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={ACK_NOTE_MAX} placeholder="Bemerkung (optional), z. B. „gewollt, zwei Netzwerkkarten“" className="w-96" aria-label="Bemerkung" />
        )}
        <Button size="sm" onClick={() => void save()} disabled={busy || (kind === "assign" && !value)}>
          {busy ? "Wird gespeichert …" : "Speichern"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
      </div>
      {kind === "assign" && <p className="text-xs text-muted-foreground">Ändert nur „{finding.problem.split(" „")[0]}“ an diesem Eintrag; steht im Änderungsverlauf.</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  );
}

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

  const { can } = useAuth();
  const [showAcked, setShowAcked] = useSessionState<boolean>("datenqualitaet", "geprueft", false);
  const [action, setAction] = useState<{ kind: "assign" | "ack"; finding: QualityFinding } | null>(null);
  const [message, setMessage] = useState("");

  const withKeys = useMemo<Item[]>(() => (data?.findings ?? []).map((f, i) => ({ ...f, key: `${i}:${f.check}:${f.area}:${f.id}` })), [data]);
  const ackedCount = withKeys.filter((f) => f.ack).length;
  // Geprüfte (mit Vermerk) standardmäßig ausgeblendet
  const all = showAcked ? withKeys : withKeys.filter((f) => !f.ack);

  async function unack(f: QualityFinding) {
    try {
      await api.unackQuality(f);
      setMessage(`${f.name} (${f.id}): Vermerk entfernt.`);
      load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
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
    ...(showAcked ? [{ key: "ack", label: "Geprüft", value: ackText, width: 220 } satisfies Column<Item>] : []),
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
            {ackedCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" aria-pressed={showAcked} className={chipClass(showAcked)} onClick={() => setShowAcked(!showAcked)}>
                  <CheckCheck className="size-3.5" aria-hidden />
                  Geprüfte anzeigen <span className="tabular-nums opacity-80">{ackedCount}</span>
                </button>
              </div>
            )}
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

        {message && (
          <p role="status" className="text-sm text-success">
            {message}
          </p>
        )}
        {action && (
          <FindingAction
            key={`${action.kind}:${action.finding.area}:${action.finding.id}:${action.finding.check}`}
            kind={action.kind}
            finding={action.finding}
            onCancel={() => setAction(null)}
            onDone={(text) => {
              setAction(null);
              setMessage(text);
              load(true);
            }}
          />
        )}

        <DataTable
          key={`${check ?? "*"}:${area ?? "*"}:${showAcked}`}
          selectedActions={(f) => {
            if (!can(f.area, "edit")) return null;
            return (
              <>
                {f.check === "unknownCustomer" && f.field && !f.ack && (
                  <Button size="sm" variant="outline" onClick={() => (setMessage(""), setAction({ kind: "assign", finding: f }))}>
                    <UserRoundPen aria-hidden />
                    Kunde zuordnen
                  </Button>
                )}
                {f.ack ? (
                  <Button size="sm" variant="outline" onClick={() => (setMessage(""), void unack(f))}>
                    <RotateCcw aria-hidden />
                    Vermerk entfernen
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => (setMessage(""), setAction({ kind: "ack", finding: f }))}>
                    <CheckCheck aria-hidden />
                    Als geprüft markieren
                  </Button>
                )}
              </>
            );
          }}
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
