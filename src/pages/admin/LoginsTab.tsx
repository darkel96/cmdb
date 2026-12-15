import { useEffect, useState, type FormEvent } from "react";
import { DataTable, type Column } from "@/components/DataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, type AdminLoginsResponse } from "@/lib/api";
import type { LoginLogEntry } from "@/lib/permissions";
import { SchemaHint } from "./SchemaHint";

function when(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const COLUMNS: Column<LoginLogEntry>[] = [
  { key: "at", label: "Zeitpunkt", value: (e) => when(e.at), sortValue: (e) => e.at, width: 170, className: "tabular-nums" },
  { key: "username", label: "Anmeldename", value: (e) => e.username, width: 160 },
  { key: "displayName", label: "Name", value: (e) => e.displayName, width: 200 },
  { key: "success", label: "Ergebnis", value: (e) => (e.success ? "Erfolgreich" : "Fehlgeschlagen"), width: 130 },
  { key: "reason", label: "Grund", value: (e) => e.reason },
  { key: "address", label: "Adresse", value: (e) => e.address, width: 160 },
];

/** Alle bisher ausgestellten Sitzungen einer Person beenden, z. B. nach Entzug von Rechten oder bei Verdacht */
function RevokeSessions() {
  const [username, setUsername] = useState("");
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;
    setState({ busy: true });
    try {
      await api.revokeSessions(name);
      setState({ done: `Alle Sitzungen von ${name} sind beendet.` });
      setUsername("");
    } catch (err) {
      setState({ error: err instanceof Error ? err.message : String(err) });
    }
  };
  return (
    // Eine Zeile neben der Anzahl, damit die Tabelle ihre Höhe behält
    <form onSubmit={submit} aria-label="Sitzungen beenden" className="ml-auto flex flex-wrap items-center gap-2">
      {state.done && <span role="status" className="text-sm text-muted-foreground">{state.done}</span>}
      {state.error && <span role="alert" className="text-sm text-destructive">{state.error}</span>}
      <Label htmlFor="revoke-username" className="sr-only">Alle Sitzungen einer Person beenden</Label>
      <Input id="revoke-username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Anmeldename" autoComplete="off" className="h-8 w-44" />
      <Button type="submit" variant="outline" className="h-8" disabled={state.busy || !username.trim()} title="Alle bisher ausgestellten Sitzungen dieser Person beenden">
        Sitzungen beenden
      </Button>
    </form>
  );
}

/** Reiter Anmeldungen: wer sich wann angemeldet hat (letzte 1000, 365 Tage aufbewahrt) */
export function LoginsTab() {
  const [data, setData] = useState<AdminLoginsResponse | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.adminLogins().then(setData, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Wird geladen …</p>;
  const failed = data.items.filter((e) => !e.success).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <SchemaHint schema={data.schema} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {data.items.length} Einträge
          {failed > 0 && <Badge variant="destructive">{failed} fehlgeschlagen</Badge>}
          <span>· Passwörter werden nie gespeichert · Aufbewahrung 365 Tage</span>
        </p>
        <RevokeSessions />
      </div>
      <DataTable
        title="Anmeldungen"
        columns={COLUMNS}
        rows={data.items}
        rowKey={(e) => e.id}
        exportName="anmeldungen"
        emptyText="Noch keine Anmeldungen protokolliert."
        defaultSort={{ key: "at", desc: true }}
      />
    </div>
  );
}
