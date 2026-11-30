import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Code2, Mail, RotateCcw, Save, Send, TriangleAlert, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { deDate } from "@/lib/expiring";
import { REMINDER_PAGE, REMINDER_PLACEHOLDERS, REMINDER_TEMPLATE, REMINDER_WEEKDAYS, REMINDER_WEEKS, customHtmlWarnings, parseAddresses, type ReminderConfig, type ReminderPreview, type ReminderResponse } from "@/lib/reminderMail";
import { cn } from "@/lib/utils";
import { useAuth } from "@/state/auth";

const textareaClass =
  "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1.5 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm";

const when = (iso: string) => new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
const weekdayOf = (date: string) => REMINDER_WEEKDAYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card">
      <h2 className="border-b px-4 py-2 text-sm font-semibold">{title}</h2>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </section>
  );
}

function Field({ id, label, hint, children, className }: { id: string; label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Verwaltung › Monatsmail: die Rundmail „Auslaufende Kundensysteme“ planen (z. B. letzter Montag im Monat),
 * Empfänger, Betreff, Texte und Farbe festlegen. Rechts die Vorschau mit den aktuellen Daten.
 */
export function ReminderTab() {
  const { user } = useAuth();
  const [current, setCurrent] = useState<ReminderResponse | null>(null);
  const [draft, setDraft] = useState<ReminderConfig | null>(null);
  const [preview, setPreview] = useState<ReminderPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "test" | "send">("");
  const [confirmSend, setConfirmSend] = useState(false);
  const [testTo, setTestTo] = useState(user?.mail ?? "");
  const previewRun = useRef(0);

  useEffect(() => {
    api.reminder().then(
      (r) => {
        setCurrent(r);
        // Ohne eingetragene Adresse die Adresse vorschlagen, unter der die CMDB gerade läuft
        setDraft({ ...r.config, baseUrl: r.config.baseUrl || window.location.origin });
      },
      (e) => setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) }),
    );
  }, []);

  // Vorschau kurz nach jeder Änderung neu bauen (mit den aktuellen Daten der CMDB)
  useEffect(() => {
    if (!draft) return;
    const run = ++previewRun.current;
    const timer = setTimeout(() => {
      api.previewReminder(draft).then(
        (p) => {
          if (run !== previewRun.current) return;
          setPreview(p);
          setPreviewError("");
        },
        (e) => run === previewRun.current && setPreviewError(e instanceof Error ? e.message : String(e)),
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [draft]);

  const dirty = useMemo(() => Boolean(current && draft && JSON.stringify(current.config) !== JSON.stringify(draft)), [current, draft]);
  if (!draft || !current) return message ? <p role="alert" className="text-sm text-destructive">{message.text}</p> : <p className="text-sm text-muted-foreground">Wird geladen …</p>;

  const set = <K extends keyof ReminderConfig>(key: K, value: ReminderConfig[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
    setMessage(null);
    setConfirmSend(false);
  };
  const recipients = ["to", "cc", "bcc"].reduce((n, k) => n + parseAddresses(current.config[k as "to"]).length, 0);
  const fail = (e: unknown) => setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });

  const save = async () => {
    setBusy("save");
    try {
      const r = await api.saveReminder(draft);
      setCurrent(r);
      setDraft({ ...r.config, baseUrl: r.config.baseUrl || window.location.origin });
      setMessage({ ok: true, text: "Gespeichert." });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };
  const test = async () => {
    setBusy("test");
    try {
      const r = await api.testReminder(draft, testTo.trim());
      setMessage({ ok: true, text: r.testMode ? `Testmodus: an ${testTo.trim()} wäre jetzt die Mail gegangen (${r.items} Systeme).` : `Test-Mail an ${testTo.trim()} gesendet (${r.items} Systeme).` });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };
  const send = async () => {
    setBusy("send");
    try {
      const r = await api.sendReminder();
      setCurrent(r);
      setConfirmSend(false);
      setMessage({ ok: true, text: r.testMode ? "Testmodus: Mail wäre jetzt an alle Empfänger gegangen." : `Mail an ${r.state.lastSent?.recipients ?? 0} Empfänger gesendet.` });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const { state, nextRun } = current;
  return (
    // Ab xl: Formular und Vorschau gleich hoch auf Fensterhöhe, das Formular scrollt für sich
    <div className="flex flex-col gap-3 xl:min-h-0 xl:flex-1">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <CalendarClock className="size-4 text-muted-foreground" aria-hidden />
          {current.config.enabled ? <Badge variant="success">aktiv</Badge> : <Badge variant="secondary">aus</Badge>}
          <span aria-label="Nächster Versand">
            {nextRun ? `nächster Versand ${weekdayOf(nextRun.slice(0, 10))}, ${deDate(nextRun.slice(0, 10))}, ${nextRun.slice(11)} Uhr` : "kein automatischer Versand"}
          </span>
          {state.lastSent && (
            <span className="text-muted-foreground">
              · zuletzt {when(state.lastSent.at)} von {state.lastSent.by} an {state.lastSent.recipients} Empfänger ({state.lastSent.items} Systeme)
            </span>
          )}
        </div>
        {state.lastError && (!state.lastSent || state.lastError.at > state.lastSent.at) && (
          <p role="alert" className="text-sm text-destructive">Letzter Versuch {when(state.lastError.at)} fehlgeschlagen: {state.lastError.message}</p>
        )}
        {!current.smtpReady && <p className="text-sm text-destructive">Kein SMTP-Server eingetragen (Verwaltung › Status), so kann nichts gesendet werden.</p>}
      </div>
      <div className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
      <div className="scroll-thin flex flex-col gap-4 xl:min-h-0 xl:overflow-y-auto xl:pr-2">

        <Section title="Versand">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-brand" checked={draft.enabled} onChange={(e) => set("enabled", e.target.checked)} />
            Automatisch senden
          </label>
          <div className="grid grid-cols-[1fr_1fr_7.5rem] gap-2">
            <Field id="reminder-week" label="Am">
              <Combobox id="reminder-week" label="Woche" clearable={false} value={REMINDER_WEEKS.find((w) => w.value === draft.week)!.label} options={REMINDER_WEEKS.map((w) => w.label)} onChange={(v) => set("week", REMINDER_WEEKS.find((w) => w.label === v)!.value)} />
            </Field>
            <Field id="reminder-weekday" label="Wochentag">
              <Combobox id="reminder-weekday" label="Wochentag" clearable={false} value={REMINDER_WEEKDAYS[draft.weekday - 1]} options={REMINDER_WEEKDAYS} onChange={(v) => set("weekday", REMINDER_WEEKDAYS.indexOf(v) + 1)} />
            </Field>
            <Field id="reminder-time" label="Uhrzeit">
              <Input id="reminder-time" type="time" value={draft.time} onChange={(e) => set("time", e.target.value)} />
            </Field>
          </div>
          <p className="-mt-1 text-xs text-muted-foreground">im Monat, deutsche Zeit. Läuft der Dienst zur Uhrzeit nicht, geht die Mail am selben Tag nach dem Start raus.</p>
        </Section>

        <Section title="Empfänger">
          <Field id="reminder-to" label="An" hint="Mehrere Adressen mit Semikolon, Komma oder Zeilenumbruch trennen.">
            <textarea id="reminder-to" rows={2} className={textareaClass} value={draft.to} onChange={(e) => set("to", e.target.value)} />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field id="reminder-cc" label="CC">
              <textarea id="reminder-cc" rows={1} className={textareaClass} value={draft.cc} onChange={(e) => set("cc", e.target.value)} />
            </Field>
            <Field id="reminder-bcc" label="BCC">
              <textarea id="reminder-bcc" rows={1} className={textareaClass} value={draft.bcc} onChange={(e) => set("bcc", e.target.value)} />
            </Field>
          </div>
        </Section>

        <Section title="Inhalt und Gestaltung">
          <Field id="reminder-subject" label="Betreff">
            <Input id="reminder-subject" value={draft.subject} onChange={(e) => set("subject", e.target.value)} />
          </Field>
          <div className="grid grid-cols-[1fr_1fr_3.5rem] gap-2">
            <Field id="reminder-heading" label="Überschrift">
              <Input id="reminder-heading" value={draft.heading} onChange={(e) => set("heading", e.target.value)} />
            </Field>
            <Field id="reminder-subheading" label="Unterzeile">
              <Input id="reminder-subheading" value={draft.subheading} onChange={(e) => set("subheading", e.target.value)} />
            </Field>
            <Field id="reminder-color" label="Farbe">
              <Input id="reminder-color" type="color" className="p-1" value={draft.color} onChange={(e) => set("color", e.target.value)} />
            </Field>
          </div>
          <Field id="reminder-intro" label="Text" hint="Platzhalter: {monate} (Vorlauf, 9), {anzahl} (Systeme), {datum} (Versandtag).">
            <textarea id="reminder-intro" rows={3} className={textareaClass} value={draft.intro} onChange={(e) => set("intro", e.target.value)} />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field id="reminder-link-text" label="Linktext">
              <Input id="reminder-link-text" value={draft.linkText} onChange={(e) => set("linkText", e.target.value)} />
            </Field>
            <Field id="reminder-base-url" label="Adresse der CMDB" hint={`Link führt auf …${REMINDER_PAGE}`}>
              <Input id="reminder-base-url" value={draft.baseUrl} placeholder="https://cmdb.example.loc" onChange={(e) => set("baseUrl", e.target.value)} />
            </Field>
          </div>
          {!draft.customHtml && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-brand" checked={draft.includeList} onChange={(e) => set("includeList", e.target.checked)} />
              Zusätzlich Liste der auslaufenden Systeme in der Mail (sonst nur der Link)
            </label>
          )}
          <Field id="reminder-footer" label="Fußzeile">
            <textarea id="reminder-footer" rows={2} className={textareaClass} value={draft.footer} onChange={(e) => set("footer", e.target.value)} />
          </Field>
        </Section>

        <Section title="Layout (HTML)">
          <div role="radiogroup" aria-label="Layout" className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="reminder-layout" className="size-4 accent-brand" checked={!draft.customHtml} onChange={() => set("customHtml", false)} />
              Standard (aus den Feldern oben)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="reminder-layout"
                className="size-4 accent-brand"
                checked={draft.customHtml}
                // Beim ersten Umschalten mit der Vorlage beginnen, die wie der Standard aussieht
                onChange={() => setDraft((d) => (d ? { ...d, customHtml: true, html: d.html.trim() ? d.html : REMINDER_TEMPLATE } : d))}
              />
              Eigenes HTML
            </label>
          </div>
          {draft.customHtml ? (
            <>
              <Field id="reminder-html" label="HTML der Mail">
                <textarea
                  id="reminder-html"
                  rows={16}
                  spellCheck={false}
                  wrap="off"
                  className={cn(textareaClass, "font-mono text-xs leading-5 md:text-xs")}
                  value={draft.html}
                  onChange={(e) => set("html", e.target.value)}
                />
              </Field>
              {customHtmlWarnings(draft).map((w) => (
                <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {w}
                </p>
              ))}
              <div className="text-xs text-muted-foreground">
                <p className="mb-1">
                  Platzhalter (Texte werden maskiert eingesetzt). Outlook stellt nur einfaches HTML dar: Tabellen-Layout, Styles direkt am Element,
                  keine Skripte und keine externen Stylesheets.
                </p>
                <ul className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
                  {REMINDER_PLACEHOLDERS.map((p) => (
                    <li key={p.key}>
                      <code className="rounded bg-muted px-1 font-mono text-foreground">{`{${p.key}}`}</code> {p.label}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => set("html", REMINDER_TEMPLATE)} disabled={draft.html === REMINDER_TEMPLATE}>
                  <RotateCcw aria-hidden />
                  Vorlage wiederherstellen
                </Button>
              </div>
            </>
          ) : (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Code2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Mit „Eigenes HTML“ lässt sich die Mail frei gestalten, z. B. mit Logo-Link oder Signatur. Die Felder oben gehen über Platzhalter hinein.
            </p>
          )}
        </Section>

        {message && (
          <p role={message.ok ? "status" : "alert"} className={cn("text-sm", message.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")}>
            {message.text}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={!dirty || busy !== ""}>
            <Save aria-hidden />
            {busy === "save" ? "Wird gespeichert …" : "Speichern"}
          </Button>
          <Button variant="outline" onClick={() => (setDraft({ ...current.config, baseUrl: current.config.baseUrl || window.location.origin }), setMessage(null))} disabled={!dirty || busy !== ""}>
            <Undo2 aria-hidden />
            Verwerfen
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-2 border-t pt-4">
          <Field id="reminder-test-to" label="Test-Mail an (mit den Eingaben oben, nur an diese Adresse)" className="min-w-56 flex-1">
            <Input id="reminder-test-to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="name@example.loc" />
          </Field>
          <Button variant="outline" onClick={test} disabled={!testTo.trim() || busy !== ""}>
            <Mail aria-hidden />
            {busy === "test" ? "Wird gesendet …" : "Test-Mail senden"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {confirmSend ? (
            <>
              <span className="text-sm">Jetzt an alle {recipients} Empfänger senden?</span>
              <Button onClick={send} disabled={busy !== ""}>
                <Send aria-hidden />
                {busy === "send" ? "Wird gesendet …" : "Ja, senden"}
              </Button>
              <Button variant="outline" onClick={() => setConfirmSend(false)} disabled={busy !== ""}>
                Abbrechen
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirmSend(true)} disabled={dirty || recipients === 0 || busy !== ""}>
              <Send aria-hidden />
              Jetzt an alle senden
            </Button>
          )}
          {dirty && <span className="text-xs text-muted-foreground">Erst speichern, dann an alle senden.</span>}
        </div>
      </div>

      <section aria-label="Vorschau" className="flex min-h-[32rem] flex-col overflow-hidden rounded-lg border bg-card xl:min-h-0">
        <div className="border-b px-4 py-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold" aria-label="Betreff der Vorschau">{preview?.subject ?? "…"}</span>
            {preview && <span className="text-xs text-muted-foreground">{preview.count} auslaufende Systeme</span>}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            An: {draft.to || "–"}
            {draft.cc && ` · CC: ${draft.cc}`}
            {draft.bcc && ` · BCC: ${draft.bcc}`}
          </div>
          {previewError && <p role="alert" className="text-xs text-destructive">{previewError}</p>}
        </div>
        {/* Ohne Skripte und ohne Zugriff auf die Seite: nur die Mail anzeigen; Rand wie im Lesebereich von Outlook */}
        {preview && <iframe title="Vorschau der Monatsmail" sandbox="" srcDoc={preview.html.replace('<body style="margin:0;padding:0">', '<body style="margin:0;padding:16px 20px">')} className="min-h-0 w-full flex-1 bg-white" />}
      </section>
      </div>
    </div>
  );
}
