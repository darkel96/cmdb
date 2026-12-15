import { useEffect, useRef, useState } from "react";
import { Building2, ChevronDown, Database, Home, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings, User } from "lucide-react";
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { visibleAdminTabs } from "@/lib/adminTabs";
import { api } from "@/lib/api";
import { AREAS } from "@/lib/areas";
import { withBack } from "@/lib/backLink";
import { NAV_GROUPS, NAV_LISTS, type NavGroup } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { SEARCH_MAX, normalizeQuery, queryError, type SearchResponse } from "@/lib/search";
import { useAuth } from "@/state/auth";
import { BrandLogo } from "@/components/Branding";
import { TestBanner } from "./TestBanner";

const ROLE_LABEL = { admin: "Admin", user: "Benutzer" } as const;

const itemClass = ({ isActive }: { isActive: boolean }) =>
  cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/90 transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-foreground", isActive && "bg-sidebar-accent text-sidebar-foreground");

/** Text neben dem Symbol; eingeklappt nur für Screenreader */
function ItemLabel({ collapsed, children, className }: { collapsed: boolean; children: React.ReactNode; className?: string }) {
  return <span className={cn(collapsed ? "sr-only" : "truncate", className)}>{children}</span>;
}

const COLLAPSED_KEY = "cmdb-seitenleiste-eingeklappt";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function SidebarGroup({ group, onNavigate, collapsed, onExpand }: { group: NavGroup; onNavigate: () => void; collapsed: boolean; onExpand: () => void }) {
  const location = useLocation();
  const containsActive = group.items.some((i) => location.pathname === `/bereich/${i.id}` || location.pathname.startsWith(`/bereich/${i.id}/`));
  const [open, setOpen] = useState(containsActive);
  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [containsActive]);
  const Icon = group.icon;
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          // Eingeklappt: Leiste aufklappen und die Gruppe öffnen
          if (collapsed) {
            onExpand();
            setOpen(true);
          } else setOpen((o) => !o);
        }}
        aria-expanded={open && !collapsed}
        title={collapsed ? group.label : undefined}
        className={cn(
          "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/90 transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-foreground",
          collapsed && containsActive && "bg-sidebar-accent text-sidebar-foreground",
        )}
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        <ItemLabel collapsed={collapsed} className="flex-1 text-left">{group.label}</ItemLabel>
        {!collapsed && <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-200 ease-out", open && "rotate-180")} aria-hidden />}
      </button>
      <div className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out", open && !collapsed ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")} inert={!open || collapsed}>
        <ul className="mt-0.5 mb-1 ml-8 flex min-h-0 flex-col gap-0.5 overflow-hidden border-l border-sidebar-foreground/20 pl-2">
          {group.items.map((item) => (
            <li key={item.id}>
              <NavLink to={`/bereich/${item.id}`} viewTransition className={itemClass} onClick={onNavigate}>
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

function Sidebar({ onNavigate, collapsed = false, onExpand = () => undefined }: { onNavigate: () => void; collapsed?: boolean; onExpand?: () => void }) {
  const ListIcon = NAV_LISTS.icon;
  return (
    <nav aria-label="Hauptnavigation" className="flex h-full flex-col text-sidebar-foreground">
      {/* Nur die Einträge scrollen; das Logo darunter bleibt fest */}
      <div className="scroll-thin min-h-0 flex-1 overflow-x-hidden p-2">
      <ul className="flex flex-col gap-0.5">
        <li>
          <NavLink to="/" end viewTransition className={itemClass} onClick={onNavigate} title={collapsed ? "Startseite" : undefined}>
            <Home className="size-5 shrink-0" aria-hidden />
            <ItemLabel collapsed={collapsed}>Startseite</ItemLabel>
          </NavLink>
        </li>
        {NAV_GROUPS.map((g) => (
          <SidebarGroup key={g.id} group={g} onNavigate={onNavigate} collapsed={collapsed} onExpand={onExpand} />
        ))}
        <li>
          <NavLink to={`/bereich/${NAV_LISTS.id}`} viewTransition className={itemClass} onClick={onNavigate} title={collapsed ? NAV_LISTS.label : undefined}>
            <ListIcon className="size-5 shrink-0" aria-hidden />
            <ItemLabel collapsed={collapsed}>{NAV_LISTS.label}</ItemLabel>
          </NavLink>
        </li>
      </ul>
      </div>
      {/* Logo unten in der Seitenleiste (nur mit lokalem Branding), eingeklappt kleiner */}
      <div className="flex shrink-0 justify-center pt-3 pb-3 opacity-90">
        <BrandLogo variant="weiss" className={collapsed ? "h-6 w-auto" : "h-11 w-auto"} fallback={null} />
      </div>
    </nav>
  );
}

const topButton = "inline-flex h-9 items-center gap-2 rounded-md bg-white/15 px-3 text-sm font-medium text-brand-foreground transition-all duration-150 ease-out hover:bg-white/25 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

/** Tippt die Person gerade in ein Feld? Dann gilt „/“ als Zeichen, nicht als Tastenkürzel */
function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)));
}

/**
 * Suchfeld in der Kopfleiste (ab mittlerer Breite), schmal ein Knopf zur Suchseite. „/“ oder Strg+K springt ins
 * Suchfeld; ist es nicht sichtbar, öffnet sich die Suchseite (dort steht der Fokus im Feld).
 */
/** Vorschläge unter dem Suchfeld: Kunden zuerst, dann die Treffer der Bereiche, insgesamt höchstens so viele */
const SUGGEST_LIMIT = 8;

interface Suggestion {
  key: string;
  to: string;
  title: string;
  detail: string;
  customer: boolean;
}

function suggestionsOf(data: SearchResponse, from: string): Suggestion[] {
  const list: Suggestion[] = (data.customers?.items ?? []).slice(0, 3).map((c) => ({ key: `k${c.id}`, to: `/kunden/${c.id}`, title: c.name, detail: c.city ? `Kunde · ${c.city}` : "Kunde", customer: true }));
  for (const r of data.areas) {
    const area = AREAS[r.id];
    if (!area) continue;
    for (const hit of r.items) {
      list.push({ key: `${r.id}-${hit.id}`, to: withBack(`/bereich/${area.id}/${hit.id}`, from), title: hit.name, detail: `${area.singular} ${hit.id}${hit.company ? ` · ${hit.company}` : ""}`, customer: false });
    }
  }
  return list.slice(0, SUGGEST_LIMIT);
}

function HeaderSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  // Vorschläge beim Tippen (verzögert, damit nicht jeder Tastendruck eine Anfrage auslöst)
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; data?: SearchResponse; error?: string } | null>(null);
  const query = normalizeQuery(value);

  useEffect(() => {
    setActive(-1);
    if (queryError(query)) {
      setResult(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      setResult((r) => (r?.query === query ? r : { query, data: r?.data }));
      api.search(query).then(
        (data) => current && setResult({ query, data }),
        (e: unknown) => current && setResult({ query, error: e instanceof Error ? e.message : String(e) }),
      );
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  const searchUrl = `/suche?${new URLSearchParams({ q: query })}`;
  const suggestions = result?.data ? suggestionsOf(result.data, searchUrl) : [];
  const total = result?.data ? (result.data.customers?.total ?? 0) + result.data.areas.reduce((n, a) => n + a.total, 0) : 0;
  const loading = Boolean(result && result.query === query && !result.error && (!result.data || result.data.query !== query));
  const showPanel = open && !queryError(query) && result !== null;

  const go = (to: string) => {
    navigate(to, { viewTransition: true });
    setValue("");
    setOpen(false);
    field.current?.blur();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrlK = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k";
      if (!ctrlK && !(e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typingIn(e.target))) return;
      e.preventDefault();
      const input = field.current;
      if (input && input.offsetParent !== null) {
        input.focus();
        input.select();
      } else if (location.pathname !== "/suche") navigate("/suche", { viewTransition: true });
      else document.querySelector<HTMLInputElement>('main input[type="search"]')?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, location.pathname]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (active >= 0 && suggestions[active]) return go(suggestions[active].to);
    if (query) go(searchUrl);
  };

  return (
    <>
      <form role="search" aria-label="Gesamtsuche" onSubmit={submit} className="relative hidden w-full max-w-xs transition-[max-width] duration-200 ease-out focus-within:max-w-md md:block lg:max-w-sm lg:focus-within:max-w-xl">
        <input
          ref={field}
          type="search"
          value={value}
          maxLength={SEARCH_MAX}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (showPanel) setOpen(false);
              else field.current?.blur();
            } else if (e.key === "ArrowDown" && suggestions.length) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp" && suggestions.length) {
              e.preventDefault();
              setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
            }
          }}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="header-search-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={showPanel && active >= 0 ? `header-search-${active}` : undefined}
          autoComplete="off"
          aria-label="Gesamtsuche (Taste /)"
          aria-keyshortcuts="/ Control+K"
          placeholder="Suche …  /"
          className="peer h-9 w-full rounded-md bg-white/15 pr-3 pl-8 text-sm text-brand-foreground outline-none transition-colors duration-150 placeholder:text-brand-foreground/70 hover:bg-white/25 focus:bg-white focus:text-foreground focus:placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-white/60"
        />
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-brand-foreground/80 peer-focus:text-muted-foreground" aria-hidden />
        {showPanel && (
          // Klicks im Panel nehmen dem Feld nicht den Fokus (onMouseDown), sonst schlösse es vor dem Klick
          <div
            className="animate-appear absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-md border bg-card text-sm text-foreground shadow-lg"
            data-testid="header-search-panel"
            onMouseDown={(e) => e.preventDefault()}
          >
            {result?.error ? (
              <p role="alert" className="px-3 py-2 text-destructive">{result.error}</p>
            ) : suggestions.length === 0 ? (
              <p className="px-3 py-2 text-muted-foreground">{loading ? "Wird gesucht …" : `Keine Treffer für „${query}“.`}</p>
            ) : (
              <ul id="header-search-suggestions" role="listbox" aria-label="Vorschläge" className={cn("max-h-96 overflow-y-auto py-1", loading && "opacity-60")}>
                {suggestions.map((s, i) => (
                  <li
                    key={s.key}
                    id={`header-search-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(s.to)}
                    className={cn("flex cursor-pointer items-center gap-2 px-3 py-1.5", i === active && "bg-accent")}
                  >
                    {s.customer ? <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <Database className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{s.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{s.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {total > 0 && (
              <button type="button" className="block w-full border-t px-3 py-2 text-left text-xs font-medium text-brand hover:bg-accent" onClick={() => go(searchUrl)}>
                Alle {total} Treffer anzeigen
              </button>
            )}
          </div>
        )}
      </form>
    </>
  );
}

/** App-Rahmen für angemeldete Personen: Kopfleiste mit Name, Rolle und Abmelden, Seitenleiste mit den Bereichen */
export function AppShell() {
  const { user, testMode, logout, can } = useAuth();
  const location = useLocation();
  // Auf breiten Bildschirmen ist die Seitenleiste immer sichtbar, auf schmalen wird sie über das Menü eingeblendet
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);
  // Breite Bildschirme: Seitenleiste einklappbar auf die Symbole (wie in GAPTEQ), der Browser merkt sich die Wahl
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggleCollapsed = (value: boolean) => {
    setCollapsed(value);
    try {
      localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0");
    } catch {
      /* ohne Speicher gilt die Wahl bis zum Neuladen */
    }
  };

  if (user === undefined) return <p className="p-8 text-sm text-muted-foreground">Wird geladen …</p>;
  if (user === null) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  return (
    // Kopf- und Seitenleiste stehen fest, nur der Inhalt scrollt
    <div className="flex h-svh flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
      {testMode && <div className="print:hidden"><TestBanner /></div>}
      <header className="vt-header relative z-30 flex h-12 print:!hidden shrink-0 items-center gap-2 bg-brand px-2 text-brand-foreground shadow-sm">
        <button type="button" className={cn(topButton, "px-2.5 lg:hidden")} onClick={() => setMenuOpen((o) => !o)} aria-label="Menü ein- oder ausblenden" aria-expanded={menuOpen}>
          <Menu className="size-5" aria-hidden />
        </button>
        <button
          type="button"
          className={cn(topButton, "hidden px-2.5 lg:inline-flex")}
          onClick={() => toggleCollapsed(!collapsed)}
          aria-label="Seitenleiste ein- oder ausklappen"
          aria-expanded={!collapsed}
          title={collapsed ? "Seitenleiste ausklappen" : "Seitenleiste einklappen"}
        >
          {collapsed ? <PanelLeftOpen className="size-5" aria-hidden /> : <PanelLeftClose className="size-5" aria-hidden />}
        </button>
        <div className="flex items-center gap-2 px-2 text-lg font-semibold">
          <BrandLogo variant="weiss" className="h-7 w-auto" fallback={<Database className="size-5" aria-hidden />} />
          CMDB
        </div>
        {/* Suchfeld mittig zwischen Logo und Knöpfen; schmale Bildschirme: Lupe rechts, führt zur Suchseite */}
        <div className="flex min-w-0 flex-1 justify-center px-2">
          <HeaderSearch />
        </div>
        <div className="flex items-center gap-1.5">
          <NavLink to="/suche" viewTransition aria-label="Suche öffnen" className={({ isActive }) => cn(topButton, "px-2.5 md:hidden", isActive && "bg-white/30")}>
            <Search className="size-4" aria-hidden /></NavLink>
          {visibleAdminTabs(user.role === "admin", can).length > 0 && (
            <NavLink to="/verwaltung" viewTransition aria-label="Verwaltung" className={({ isActive }) => cn(topButton, isActive && "bg-white/30")}>
              <Settings className="size-4" aria-hidden />
              <span className="hidden sm:inline">Verwaltung</span>
            </NavLink>
          )}
          <div className={cn(topButton, "cursor-default hover:bg-white/15")} title={`${user.username} · ${user.mail || "keine E-Mail"}`}>
            <User className="size-4" aria-hidden />
            <span className="hidden max-w-48 truncate md:inline" data-testid="user-name">{user.displayName}</span>
            <Badge variant="secondary" className="h-5" data-testid="user-role">{ROLE_LABEL[user.role]}</Badge>
          </div>
          <button type="button" className={topButton} onClick={() => void logout()} aria-label="Abmelden">
            <LogOut className="size-4" aria-hidden />
            <span className="hidden sm:inline">Abmelden</span>
          </button>
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1 print:block">
        <aside data-testid="sidebar" className={cn("vt-sidebar hidden shrink-0 print:!hidden bg-sidebar transition-[width] duration-200 ease-out lg:block", collapsed ? "w-14" : "w-60")}>
          <Sidebar onNavigate={closeMenu} collapsed={collapsed} onExpand={() => toggleCollapsed(false)} />
        </aside>
        {menuOpen && (
          <>
            {/* Schmale Bildschirme: Seitenleiste über dem Inhalt, Klick daneben schliesst sie */}
            <div className="animate-fade-in absolute inset-0 z-10 bg-black/30 lg:hidden" onClick={closeMenu} aria-hidden />
            <aside className="animate-slide-in-left absolute inset-y-0 left-0 z-20 w-60 bg-sidebar shadow-lg lg:hidden">
              <Sidebar onNavigate={closeMenu} />
            </aside>
          </>
        )}
        <main className="scroll-thin flex min-w-0 flex-1 flex-col p-4 lg:p-5 print:block print:overflow-visible print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
