import { useEffect, useState } from "react";
import { CalendarPlus, Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { CALENDAR_FUTURE_DAYS, CALENDAR_PAST_DAYS, type CalendarTokenStatus } from "@/lib/calendar";
import { cn } from "@/lib/utils";

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }) : "noch nie");

/**
 * Kalender-Abo „Auslaufender Support“: persönliche Abo-Adresse erzeugen (wird nur einmal angezeigt), widerrufen und
 * den Kalender als Datei laden. Die Adresse enthält einen Token und ist wie ein Passwort zu behandeln.
 */
export function CalendarSubscription() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<CalendarTokenStatus | null>(null);
  const [url, setUrl] = useState("");
  const [state, setState] = useState<{ busy?: boolean; message?: string; error?: string }>({});

  useEffect(() => {
    if (!open) return;
    api.calendarToken().then(setStatus, (e: unknown) => setState({ error: e instanceof Error ? e.message : String(e) }));
  }, [open]);

  const run = async (action: () => Promise<void>) => {
    setState({ busy: true });
    try {
      await action();
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };

  const create = () =>
    run(async () => {
      const created = await api.createCalendarToken();
      setUrl(created.url);
      setStatus({ exists: true, createdAt: created.createdAt, lastUsedAt: null, available: true });
      setState({});
    });

  const revoke = () =>
    run(async () => {
      await api.revokeCalendarToken();
      setUrl("");
      setStatus((s) => (s ? { ...s, exists: false, createdAt: undefined, lastUsedAt: undefined } : s));
      setState({ message: "Das Kalender-Abo ist widerrufen. Die bisherige Adresse liefert nichts mehr." });
    });

  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(url);
      setState({ message: "Adresse kopiert." });
    });

  const download = () =>
    run(async () => {
      const text = await api.calendarPreview();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
      link.download = "cmdb-auslaufender-support.ics";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setState({});
    });

  return (
    <div className="flex flex-col items-end gap-2">
      <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls="kalender-abo" onClick={() => setOpen((o) => !o)}>
        <CalendarPlus className="size-4" aria-hidden />
        Kalender abonnieren
      </Button>
      {open && (
        <section id="kalender-abo" aria-label="Kalender-Abo" className="animate-appear w-full max-w-xl rounded-lg border bg-card p-4 text-sm shadow-xs">
          <h2 className="font-semibold">Kalender-Abo „Auslaufender Support“</h2>
          <p className="mt-1 text-muted-foreground">
            Ein ganztägiger Termin je Support-Ende ({CALENDAR_PAST_DAYS} Tage zurück bis {CALENDAR_FUTURE_DAYS} Tage voraus) aus den Bereichen, die Sie lesen dürfen; ohne Archiv
            (Verlängert, Abgeschlossen). Die Adresse in Outlook, Thunderbird oder auf dem Telefon als Internetkalender abonnieren.
          </p>

          {status && !status.available && <p className="mt-2 rounded-md bg-muted px-3 py-2 text-muted-foreground">{status.reason}</p>}

          {status?.available && (
            <p className="mt-2" data-testid="calendar-status">
              {status.exists ? (
                <>
                  Abo aktiv seit {when(status.createdAt)} · zuletzt abgerufen: {when(status.lastUsedAt)}
                </>
              ) : (
                "Noch kein Kalender-Abo."
              )}
            </p>
          )}

          {url && (
            <div className="mt-3 flex flex-col gap-2 rounded-md border bg-warning-bg p-3 text-warning-fg">
              <label htmlFor="kalender-url" className="font-medium">
                Ihre Abo-Adresse (wird nur jetzt angezeigt)
              </label>
              <div className="flex gap-2">
                <Input id="kalender-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={copy}>
                  <Copy className="size-4" aria-hidden />
                  Kopieren
                </Button>
              </div>
              <p className="text-xs">
                Behandeln Sie die Adresse wie ein Passwort: Wer sie kennt, sieht die Termine. Nicht weitergeben, nicht in Tickets oder Mails kopieren. Bei Verdacht
                widerrufen oder eine neue Adresse erzeugen (die alte gilt dann nicht mehr).
              </p>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {status?.available && (
              <Button type="button" size="sm" disabled={state.busy} onClick={create}>
                {status.exists ? "Neue Adresse erzeugen" : "Abo-Adresse erzeugen"}
              </Button>
            )}
            {status?.available && status.exists && (
              <Button type="button" variant="outline" size="sm" disabled={state.busy} onClick={revoke}>
                Widerrufen
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" disabled={state.busy} onClick={download}>
              <Download className="size-4" aria-hidden />
              Als Datei (.ics)
            </Button>
          </div>
          {(state.message || state.error) && (
            <p role={state.error ? "alert" : "status"} className={cn("mt-2 text-xs", state.error ? "text-destructive" : "text-muted-foreground")}>
              {state.error ?? state.message}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
