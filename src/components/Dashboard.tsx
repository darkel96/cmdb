import { useEffect, useState } from "react";
import { CalendarClock, ChevronRight, History, ShieldCheck, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { api } from "@/lib/api";
import { AREAS } from "@/lib/areas";
import { EXPIRING_AREAS } from "@/lib/expiring";
import type { DashboardResponse } from "@/lib/dashboard";
import { HISTORY_DEFAULT_DAYS } from "@/lib/history";
import { cn } from "@/lib/utils";
import { useAuth } from "@/state/auth";

interface TileProps {
  to: string;
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  tone: string;
}

function Tile({ to, icon: Icon, label, value, detail, tone }: TileProps) {
  return (
    <Link
      to={to}
      viewTransition
      title={`${label}: ${value} ${detail}`.trim()}
      className="group flex min-w-0 items-center gap-2.5 rounded-lg border bg-card px-3 py-2 shadow-xs transition-colors duration-150 hover:border-brand"
    >
      <Icon className={cn("size-5 shrink-0", tone)} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-xs text-muted-foreground">{label}</span>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-lg leading-6 font-semibold tabular-nums" data-testid="tile-value">{value}</span>
          <span className="hidden truncate text-xs text-muted-foreground sm:inline">{detail}</span>
        </span>
      </span>
      <ChevronRight className="hidden size-4 shrink-0 opacity-40 transition-opacity group-hover:opacity-100 sm:block" aria-hidden />
    </Link>
  );
}

/**
 * Überblick oben auf der Startseite: je eine Kachel für auslaufenden Support, Datenqualität und letzte Änderungen,
 * nur mit dem passenden Leserecht. Klick öffnet die Auflistung. Schlägt das Laden fehl, bleibt die Startseite nutzbar.
 */
export function Dashboard() {
  const { can } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const areaIds = Object.keys(AREAS);
  const showExpiring = can("auslaufend", "read") && EXPIRING_AREAS.some((id) => can(id, "read"));
  const showQuality = areaIds.some((id) => can(id, "read"));
  const showRecent = ["kunden", ...areaIds].some((id) => can(id, "read"));
  const visible = showExpiring || showQuality || showRecent;

  useEffect(() => {
    if (visible) api.dashboard().then(setData, () => setFailed(true));
  }, [visible]);

  if (!visible || failed) return null;
  const loading = !data;
  const tiles: TileProps[] = [];

  if (showExpiring) {
    const e = data?.expiring;
    tiles.push({
      to: "/auflistungen/auslaufend",
      icon: CalendarClock,
      label: "Auslaufender Support",
      value: loading ? "…" : String(e?.open ?? 0),
      detail: loading || !e ? "" : e.expired ? `davon ${e.expired} abgelaufen` : "offen, nächste 9 Monate",
      tone: e?.expired ? "text-destructive" : "text-brand",
    });
  }
  if (showQuality) {
    const q = data?.quality;
    tiles.push({
      to: "/auflistungen/datenqualitaet",
      icon: ShieldCheck,
      label: "Datenqualität",
      value: loading ? "…" : String(q?.findings ?? 0),
      detail: loading || !q ? "" : q.findings === 1 ? "Befund" : q.findings ? "Befunde" : "keine Befunde",
      tone: q?.findings ? "text-warning-fg" : "text-success",
    });
  }
  if (showRecent) {
    const r = data?.recent;
    const last = r?.items[0];
    tiles.push({
      to: "/auflistungen/verlauf",
      icon: History,
      label: `Änderungen (${HISTORY_DEFAULT_DAYS} Tage)`,
      value: loading ? "…" : r?.available ? String(r.total) : "–",
      detail: loading || !r ? "" : !r.available ? "Verlauf nicht verfügbar" : last ? `zuletzt ${last.username}, ${new Date(last.at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}` : "keine",
      tone: "text-brand",
    });
  }

  return (
    <section aria-label="Überblick" aria-busy={loading} className="grid shrink-0 gap-2" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
      {tiles.map((t) => (
        <Tile key={t.to} {...t} />
      ))}
    </section>
  );
}
