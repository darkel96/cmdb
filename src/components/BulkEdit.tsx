import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { editableFields, type Area, type AreaRow } from "@/lib/areas";
import { storedValue } from "@/lib/osSupport";
import { useAuth } from "@/state/auth";

/** Höchstens so viele Einträge auf einmal (jeder Eintrag wird einzeln geändert, mit Verlauf) */
export const BULK_MAX = 200;

/** Felder, die die Person an allen Einträgen eines Bereichs auf einmal setzen darf (ohne Passwort und feste Werte) */
export function bulkFields(area: Area, can: (area: string, action: "edit") => boolean) {
  const keys = editableFields(area, can).filter((k) => k !== area.secret?.key && area.createFixed?.[k] === undefined);
  return area.fields.filter((f) => keys.includes(f.key));
}

/**
 * Mehrfach bearbeiten: ein Feld an allen ausgewählten Einträgen auf denselben Wert setzen. Jeder Eintrag wird
 * einzeln geändert (nur dieses Feld, mit Prüfung auf zwischenzeitliche Änderungen und Änderungsverlauf).
 */
export function BulkEdit({ area, rows, onDone, onCancel }: { area: Area; rows: AreaRow[]; onDone: (message: string) => void; onCancel: () => void }) {
  const { can } = useAuth();
  const fields = useMemo(() => bulkFields(area, can), [area, can]);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [options, setOptions] = useState<Record<string, string[]> | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const field = fields.find((f) => f.key === key);

  useEffect(() => {
    api.areaForm(area.id).then((r) => setOptions(r.options), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [area.id]);

  const labelOf = (f: (typeof fields)[number]) => f.formLabel ?? f.label;
  const tooMany = rows.length > BULK_MAX;
  const busy = progress !== null;

  async function save() {
    if (!field) return;
    setError("");
    let changed = 0;
    let same = 0;
    const skipped: number[] = [];
    const failed: string[] = [];
    for (const [i, row] of rows.entries()) {
      setProgress(i);
      const original = storedValue(row, field.key);
      // Wert nur abgeleitet angezeigt (EOL aus dem Server-OS): gespeicherten Wert nicht kennen, nicht überschreiben
      if (original === null) {
        skipped.push(row.id);
        continue;
      }
      try {
        const r = await api.updateFields(area.id, row.id, { [field.key]: value }, { [field.key]: original });
        if (r.changed.length) changed++;
        else same++;
      } catch (e) {
        failed.push(`${row.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setProgress(null);
    const parts = [`${labelOf(field)}: ${changed} ${changed === 1 ? "Eintrag" : "Einträge"} geändert`];
    if (same) parts.push(`${same} hatten den Wert schon`);
    if (skipped.length) parts.push(`${skipped.length} übersprungen (Wert aus dem Server-OS abgeleitet: ${skipped.join(", ")})`);
    if (failed.length) {
      setError(`${parts.join(", ")}. Nicht geändert: ${failed.slice(0, 5).join("; ")}${failed.length > 5 ? ` und ${failed.length - 5} weitere` : ""}`);
      return;
    }
    onDone(`${parts.join(", ")}.`);
  }

  const listed = field && options?.[field.key];
  return (
    <div role="group" aria-label="Mehrfach bearbeiten" className="animate-appear flex shrink-0 flex-col gap-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
      <p>
        <span className="font-medium">Mehrfach bearbeiten:</span> {rows.length} {rows.length === 1 ? "Eintrag" : "Einträge"} ausgewählt
        {rows.length <= 12 && <span className="text-muted-foreground"> ({rows.map((r) => r.id).join(", ")})</span>}
      </p>
      {tooMany ? (
        <p role="alert" className="text-destructive">
          Höchstens {BULK_MAX} Einträge auf einmal. Bitte weniger auswählen.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Combobox
            value={field ? labelOf(field) : ""}
            options={fields.map(labelOf)}
            onChange={(label) => {
              setKey(fields.find((f) => labelOf(f) === label)?.key ?? "");
              setValue("");
            }}
            placeholder="– Feld wählen –"
            clearable={false}
            className="w-56"
            label="Feld"
            disabled={busy}
          />
          {field &&
            (field.options ? (
              <Combobox
                value={value}
                options={listed || []}
                onChange={setValue}
                placeholder={listed ? "– Wert wählen –" : "Wird geladen …"}
                clearable={!field.required}
                className="w-72"
                label="Neuer Wert"
                disabled={busy || !listed}
              />
            ) : field.date ? (
              <div className="w-44" aria-label="Neuer Wert">
                <DateInput value={value} onChange={setValue} />
              </div>
            ) : (
              <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={255} className="w-72" aria-label="Neuer Wert" placeholder="leer = Wert entfernen" disabled={busy} />
            ))}
          <Button size="sm" onClick={() => void save()} disabled={busy || !field || (field.required && !value.trim())}>
            {busy ? `Wird gespeichert … ${progress! + 1} / ${rows.length}` : `An ${rows.length} ${rows.length === 1 ? "Eintrag" : "Einträgen"} setzen`}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Abbrechen
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Ändert nur das gewählte Feld; jede Änderung steht im Änderungsverlauf des Eintrags.</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
