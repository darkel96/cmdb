import { useEffect, useMemo, useState } from "react";
import { Link2, Plus, X } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { AREAS, type Area, type AreaRow } from "@/lib/areas";
import { systemName } from "@/lib/expiring";
import { RELATION_NOTE_MAX, type RelatedItem } from "@/lib/relations";
import { useAuth } from "@/state/auth";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const areaName = (a: Area) => a.plural ?? a.title.replace(/^Übersicht /, "");
/** Eintrag in der Auswahl: Nummer, Bezeichnung, Kunde */
const optionText = (r: AreaRow) => [String(r.id), systemName(r), String(r.company ?? "").trim()].filter(Boolean).join(" · ");
const itemText = (i: RelatedItem) => `${AREAS[i.area]?.singular ?? i.area} ${i.id}${i.name ? ` · ${i.name}` : ""}`;

/**
 * Beziehungen eines Systems zu anderen Systemen (z. B. Windows-Lizenz ↔ Server, VM ↔ Host), in beide Richtungen
 * sichtbar. Verknüpfen und Entfernen mit dem Recht Bearbeiten in beiden Bereichen; steht im Verlauf beider Einträge.
 */
export function RelationsPanel({ area, id, onChanged }: { area: Area; id: number; onChanged?: () => void }) {
  const { can } = useAuth();
  const [items, setItems] = useState<RelatedItem[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState("");
  const [rows, setRows] = useState<AreaRow[] | null>(null);
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const canEdit = can(area.id, "edit");
  const targets = useMemo(() => Object.values(AREAS).filter((a) => can(a.id, "edit")), [can]);

  const load = () =>
    api.relations(area.id, id).then(
      (r) => {
        setItems(r.items);
        setAvailable(r.available);
      },
      (e: unknown) => setError(errorText(e)),
    );

  useEffect(() => {
    setItems(null);
    setError("");
    setAdding(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area.id, id]);

  useEffect(() => {
    setRows(null);
    setChoice("");
    if (target) api.area(target).then((r) => setRows(r.items), (e: unknown) => setError(errorText(e)));
  }, [target]);

  // Auswahl ohne den Eintrag selbst und ohne schon verknüpfte
  const options = useMemo(() => {
    const linked = new Set((items ?? []).filter((i) => i.area === target).map((i) => i.id));
    return (rows ?? []).filter((r) => !(target === area.id && r.id === id) && !linked.has(r.id));
  }, [rows, items, target, area.id, id]);

  async function save() {
    const row = options.find((r) => optionText(r) === choice);
    if (!row) return;
    setBusy(true);
    setError("");
    try {
      await api.addRelation({ area: area.id, id }, { area: target, id: row.id }, note);
      setAdding(false);
      setChoice("");
      setNote("");
      await load();
      onChanged?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: RelatedItem) {
    setError("");
    try {
      await api.deleteRelation(item.relationId);
      await load();
      onChanged?.();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <section className="animate-appear overflow-hidden rounded-lg border bg-card shadow-xs" aria-label="Beziehungen">
      <div className="flex items-center justify-between gap-2 bg-brand px-4 py-2.5 text-brand-foreground">
        <h2 className="text-lg font-medium">Beziehungen</h2>
        {canEdit && available && !adding && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 border-white/40 bg-white/15 text-brand-foreground hover:bg-white/25 hover:text-brand-foreground"
            onClick={() => (setAdding(true), setTarget((t) => t || area.id))}
            title={`${area.singular} ${id} mit einem anderen System verknüpfen`}
          >
            <Plus aria-hidden />
            Verknüpfen
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-3 p-4 text-sm">
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {adding && (
          <div role="group" aria-label="Verknüpfen" className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Bereich"
                className="h-9 rounded-md border bg-card px-2 text-sm"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                disabled={busy}
              >
                {targets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {areaName(a)}
                  </option>
                ))}
              </select>
              <Combobox
                value={choice}
                options={options.map(optionText)}
                onChange={setChoice}
                placeholder={rows ? "– Eintrag wählen –" : "Wird geladen …"}
                clearable={false}
                disabled={busy || !rows}
                className="min-w-64 flex-1"
                label="Eintrag"
              />
            </div>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={RELATION_NOTE_MAX} placeholder="Bemerkung (optional), z. B. „läuft auf“" aria-label="Bemerkung zur Beziehung" disabled={busy} />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save()} disabled={busy || !choice}>
                {busy ? "Wird gespeichert …" : "Speichern"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
                Abbrechen
              </Button>
            </div>
          </div>
        )}
        {!available ? (
          <p className="text-muted-foreground">Beziehungen sind hier noch nicht verfügbar.</p>
        ) : !items ? (
          !error && <p className="text-muted-foreground">Wird geladen …</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground">Keine Beziehungen</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="Verknüpfte Systeme">
            {items.map((i) => (
              <li key={i.relationId} className="flex items-start gap-2" data-testid="relation">
                <Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  {i.missing ? (
                    <span className="text-muted-foreground line-through">{itemText(i)}</span>
                  ) : (
                    <Link to={`/bereich/${i.area}/${i.id}`} viewTransition className="font-medium text-brand underline-offset-4 hover:underline">
                      {itemText(i)}
                    </Link>
                  )}
                  <div className="text-xs text-muted-foreground">
                    {[i.company, i.note && `„${i.note}“`, i.missing && "gibt es nicht mehr"].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {canEdit && can(i.area, "edit") && (
                  <button
                    type="button"
                    onClick={() => void remove(i)}
                    aria-label={`Beziehung zu ${AREAS[i.area]?.singular ?? i.area} ${i.id} entfernen`}
                    title="Beziehung entfernen"
                    className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
