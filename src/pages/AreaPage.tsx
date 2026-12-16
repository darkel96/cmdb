import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, FileDown, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { BulkEdit, bulkFields } from "@/components/BulkEdit";
import { DataTable, type Column } from "@/components/DataTable";
import { SecretValue } from "@/components/SecretValue";
import { SystemDocuments } from "@/components/SystemDocuments";
import { HistoryPanel } from "@/components/HistoryPanel";
import { QualityNotice } from "@/components/QualityNotice";
import { RelationsPanel } from "@/components/RelationsPanel";
import { EslOraclePanel, EslPmsPanel } from "@/components/EslPanels";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { AREAS, editableFields, type Area, type AreaListResponse, type AreaRow } from "@/lib/areas";
import { backFromParam, type BackTarget } from "@/lib/backLink";
import { longDate, shortDate } from "@/lib/format";
import { PMS_AREA } from "@/lib/pms";
import { useAuth } from "@/state/auth";
import { NotFoundPage } from "./NotFoundPage";

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Spalten der Übersicht eines Bereichs; in der Kundenansicht ohne Firma (steht schon oben) */
export function areaColumns(area: Area, options: { withoutCompany?: boolean; include?: string[] } = {}): Column<AreaRow>[] {
  return [
    { key: "id", label: "ID", value: (r) => String(r.id), width: 80, className: "tabular-nums" },
    ...area.fields
      .filter((f) => (!f.detailOnly || options.include?.includes(f.key)) && !(options.withoutCompany && f.key === "company"))
      .map((f): Column<AreaRow> => ({
        key: f.key,
        label: f.label,
        width: f.width,
        value: (r) => (f.date ? shortDate(String(r[f.key] || "")) : String(r[f.key] ?? "")),
        ...(f.date ? { sortValue: (r: AreaRow) => String(r[f.key] ?? ""), className: "tabular-nums" } : {}),
      })),
  ];
}

/** Übersicht eines Bereichs (z. B. Hardware › Server), nur lesend */
export function AreaPage({ area }: { area: Area }) {
  const navigate = useNavigate();
  // Filter aus der Adresse, z. B. ?filter.dbVersion=19.11.0.0 aus einer Auflistung
  const [params] = useSearchParams();
  const initialFilters = useMemo(
    () => Object.fromEntries([...params].filter(([k]) => k.startsWith("filter.")).map(([k, v]) => [k.slice(7), v])),
    [params],
  );
  const { can } = useAuth();
  const [data, setData] = useState<AreaListResponse | null>(null);
  const [error, setError] = useState("");
  // Nach dem Löschen aus der Detailansicht
  const deleted = (useLocation().state as { deleted?: string } | null)?.deleted;

  // Mehrfach bearbeiten: ausgewählte Zeilen und wie die Auswahl aufgehoben wird
  const [bulk, setBulk] = useState<{ rows: AreaRow[]; clear: () => void } | null>(null);
  const [bulkMessage, setBulkMessage] = useState("");
  const canBulk = Boolean(area.createFields) && bulkFields(area, can).length > 0;

  useEffect(() => {
    setData(null);
    setError("");
    setBulk(null);
    setBulkMessage("");
    api.area(area.id).then(setData, (e: unknown) => setError(errorText(e)));
  }, [area.id]);

  const columns = useMemo(() => areaColumns(area), [area]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {deleted && (
        <p role="status" className="flex shrink-0 items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4" aria-hidden />
          {deleted} wurde gelöscht.
        </p>
      )}
      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      {!data && !error && <p className="text-sm text-muted-foreground">Wird geladen …</p>}
      {bulkMessage && (
        <p role="status" className="flex shrink-0 items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4" aria-hidden />
          {bulkMessage}
        </p>
      )}
      {bulk && (
        <BulkEdit
          area={area}
          rows={bulk.rows}
          onCancel={() => setBulk(null)}
          onDone={(message) => {
            bulk.clear();
            setBulk(null);
            setBulkMessage(message);
            api.area(area.id).then(setData, (e: unknown) => setError(errorText(e)));
          }}
        />
      )}
      {data && (
        <DataTable
          key={`${area.id}?${params}`}
          title={area.title}
          initialFilters={initialFilters}
          columns={columns}
          rows={data.items}
          rowKey={(r) => r.id}
          exportName={area.id}
          emptyText="Keine Einträge gefunden."
          onOpen={(r) => navigate(`/bereich/${area.id}/${r.id}`, { viewTransition: true })}
          rowHref={(r) => `/bereich/${area.id}/${r.id}`}
          multiActions={
            canBulk
              ? (rows, clear) => (
                  <Button size="sm" variant="outline" onClick={() => (setBulkMessage(""), setBulk({ rows, clear }))}>
                    <ListChecks aria-hidden />
                    Mehrfach bearbeiten ({rows.length})
                  </Button>
                )
              : undefined
          }
          actions={
            area.createFields && can(area.id, "create") ? (
              <Button size="sm" variant="outline" asChild>
                <Link to={`/bereich/${area.id}/neu`} viewTransition>
                  <Plus aria-hidden />
                  Anlegen
                </Link>
              </Button>
            ) : undefined
          }
        />
      )}
      {data?.source === "test" && <p className="shrink-0 text-xs text-muted-foreground">Alle Einträge sind erfunden.</p>}
    </div>
  );
}

/**
 * Felder in den Abschnitten des Formulars (z. B. Oracle-ESL), platzsparend in bis zu drei Spalten; Felder ohne
 * Abschnitt (z. B. Oracle-System) stehen im ersten
 */
function SectionedFields({ area, row }: { area: Area; row: AreaRow }) {
  const sections = area.formSections ?? [];
  const placed = new Set(sections.flatMap((s) => s.fields));
  const rest = area.fields.filter((f) => !placed.has(f.key) && !f.detailOnly).map((f) => f.key);
  return (
    <div className="grid gap-x-8 gap-y-4 p-4 text-sm md:grid-cols-2 xl:grid-cols-3">
      {sections.map((section, i) => (
        <section key={section.label} aria-label={section.label} className="min-w-0">
          <h2 className="mb-1.5 border-b pb-1 text-sm font-semibold text-brand">{section.label}</h2>
          <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1">
            {[...section.fields, ...(i === 0 ? rest : [])].map((key) => {
              const f = area.fields.find((x) => x.key === key);
              if (!f) return null;
              const value = String(row[f.key] ?? "");
              return (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{f.formLabel ?? f.label}</dt>
                  <dd className="min-w-0 break-words">{(f.date ? longDate(value) : value) || "–"}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** Ein Eintrag eines Bereichs mit allen Feldern, nur lesend (Bearbeiten kommt mit Phase 2) */
export function AreaDetailPage() {
  const { id = "", itemId = "" } = useParams();
  // Woher der Eintrag geöffnet wurde (z. B. aus der Kundenansicht); „Zurück“ führt dorthin
  const location = useLocation();
  const state = location.state as { created?: boolean; saved?: boolean; changed?: string[]; back?: BackTarget } | null;
  const { can } = useAuth();
  // Verlauf neu laden, wenn sich Beziehungen geändert haben
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const created = state?.created;
  const area = Object.hasOwn(AREAS, id) ? AREAS[id] : undefined;
  const [row, setRow] = useState<AreaRow | null>(null);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    if (!area || !row) return;
    setDeleting(true);
    setError("");
    try {
      // Werte beim Öffnen: hat sich inzwischen etwas geändert, löscht der Dienst nicht
      await api.deleteAreaRow(area.id, row.id, Object.fromEntries(area.fields.map((f) => [f.key, String(row[f.key] ?? "")])));
      navigate(back?.to ?? `/bereich/${area.id}`, { viewTransition: true, state: { deleted: `${area.singular} ${row.id}` } });
    } catch (e) {
      setError(errorText(e));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  useEffect(() => {
    if (area) api.areaRow(area.id, Number(itemId)).then(setRow, (e: unknown) => setError(errorText(e)));
  }, [area, itemId]);

  if (!area) return <NotFoundPage />;
  // Aus der App heraus geöffnet: State; in neuem Tab oder nach Neuladen: Parameter „von“ in der Adresse
  const back = state?.back ?? backFromParam(new URLSearchParams(location.search).get("von"), row ? String(row.company ?? "").trim() : undefined);
  const tag = row && (row.serviceTag || row.serialNumber);
  // Bearbeiten mit dem Recht des Bereichs oder einer Feldgruppe (z. B. Oracle-ESL › Service)
  const canEdit = Boolean(area.createFields) && editableFields(area, can).length > 0;

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
      <Button variant="outline" size="sm" asChild>
        <Link to={back?.to ?? `/bereich/${area.id}`} viewTransition>
          <ArrowLeft aria-hidden />
          {back?.label ?? `Zurück zur ${area.title}`}
        </Link>
      </Button>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {row && area.createFields && !area.noDelete && can(area.id, "delete") && !confirmDelete && (
          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2 aria-hidden />
            Löschen
          </Button>
        )}
        {confirmDelete && (
          <span role="alertdialog" aria-label="Löschen bestätigen" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1 text-sm text-destructive">
            {area.singular} {row?.id} wirklich löschen?
            <Button size="sm" className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void remove()} disabled={deleting}>
              {deleting ? "Wird gelöscht …" : "Ja, löschen"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Abbrechen
            </Button>
          </span>
        )}
        {row && area.id === PMS_AREA && (
          <Button size="sm" variant="outline" asChild>
            <Link to={`/bereich/${area.id}/${row.id}/datenblatt`} viewTransition>
              <FileDown aria-hidden />
              Datenblatt (PDF)
            </Link>
          </Button>
        )}
        {row && canEdit && (
          <Button size="sm" asChild>
            <Link to={`/bereich/${area.id}/${row.id}/bearbeiten`} viewTransition state={{ back }}>
              <Pencil aria-hidden />
              Bearbeiten
            </Link>
          </Button>
        )}
      </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {row && state?.saved && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4" aria-hidden />
          {state.changed?.length ? `${area.singular} ${row.id} wurde gespeichert (geändert: ${state.changed.join(", ")}).` : `${area.singular} ${row.id}: keine Änderung.`}
        </p>
      )}
      {row && created && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4" aria-hidden />
          {area.singular} {row.id} wurde angelegt.
        </p>
      )}
      {row && <QualityNotice area={area} id={row.id} />}
      {/* Breite Bildschirme: rechts Dokumente und Verlauf in eigener Spalte, damit die Seite nicht scrollt */}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_26rem]">
      {row && (
        <div className="flex min-w-0 flex-col gap-3">
        <section className="animate-appear overflow-hidden rounded-lg border bg-card shadow-xs" aria-label={`${area.singular} ${row.id}`}>
          <h1 className="bg-brand px-4 py-2.5 text-lg font-medium text-brand-foreground">
            {area.singular} {row.id}
            {tag ? ` · ${tag}` : ""}
          </h1>
          {area.formSections ? (
            <SectionedFields area={area} row={row} />
          ) : (
          <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-[10rem_1fr] xl:grid-cols-[10rem_1fr_10rem_1fr]">
            <div className="contents">
              <dt className="text-muted-foreground">ID</dt>
              <dd className="tabular-nums">{row.id}</dd>
            </div>
            {area.fields.map((f) => {
              const value = String(row[f.key] ?? "");
              return (
                <div key={f.key} className="contents">
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="min-h-5 break-words">
                    {(f.date ? longDate(value) : value) || "–"}
                    {/* Abgeleitet aus dem Betriebssystem (Windows), nicht am System gespeichert */}
                    {((f.key === "supportUntil" && row.supportSource) || (f.key === "eol" && row.eolSource)) && (
                      <span className="ml-2 text-xs text-muted-foreground" title="Aus Stammdaten › Server-OS (LTS-Ende), nicht am System gespeichert">
                        aus Server-OS
                      </span>
                    )}
                  </dd>
                </div>
              );
            })}
            {area.secret && (
              <div className="contents">
                <dt className="text-muted-foreground">{area.secret.label}</dt>
                <dd className="min-h-5">
                  <SecretValue areaId={area.id} id={row.id} label={area.secret.label} allowed={can(area.id, "edit")} present={row.secretSet !== 0} />
                </dd>
              </div>
            )}
          </dl>
          )}
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {canEdit ? "Ändern über „Bearbeiten“." : "Nur lesend."}
          </p>
        </section>
        {area.id === PMS_AREA && <EslPmsPanel contractId={row.id} />}
        </div>
      )}
      {row && (
        <div className="flex min-w-0 flex-col gap-3">
          {area.createFields && !area.noDocuments && <SystemDocuments area={area} id={row.id} />}
          <RelationsPanel area={area} id={row.id} onChanged={() => setHistoryRefresh((n) => n + 1)} />
          {area.id === PMS_AREA && <EslOraclePanel row={row} />}
          <HistoryPanel area={area.id} id={row.id} refresh={historyRefresh} compact />
        </div>
      )}
      </div>
    </div>
  );
}
