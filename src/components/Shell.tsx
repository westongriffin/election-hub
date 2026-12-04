import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { crumbsFor, scenarioOnly, stateOf, titleFor, type Crumb } from "../lib/links";
import { STATE_TABLE, forecastQuery, getRouteSnapshot, navigate, pathKey, useRouteSnapshot, type Route } from "../lib/route";
import { Crumbs } from "./Crumbs";
import { Search } from "./Search";

// ---------------------------------------------------------------------------
// Page meta: a page refines its title and breadcrumbs once it knows real names.
// ---------------------------------------------------------------------------

export type PageMeta = {
  /** Page title without " · Election Hub" ("Bernie Sanders"). */
  title?: string;
  /** Full breadcrumb trail; the last item is the current page. */
  crumbs?: Crumb[];
};

let metaState: { key: string; meta: PageMeta } | null = null;
const metaListeners = new Set<() => void>();
const emitMeta = () => metaListeners.forEach((l) => l());
const subscribeMeta = (cb: () => void) => {
  metaListeners.add(cb);
  return () => metaListeners.delete(cb);
};
const metaSnapshot = () => metaState;

/**
 * Set the current page's title and breadcrumbs (defaults come from the route: titleFor / crumbsFor in src/lib/links.ts).
 * Pass null until the data has loaded. Cleared automatically when the page unmounts or the address changes.
 */
export function usePageMeta(meta: PageMeta | null): void {
  const key = pathKey(useRouteSnapshot().route);
  const json = meta ? JSON.stringify(meta) : "";
  useEffect(() => {
    if (!json) return;
    const entry = { key, meta: JSON.parse(json) as PageMeta };
    metaState = entry;
    emitMeta();
    return () => {
      if (metaState === entry) {
        metaState = null;
        emitMeta();
      }
    };
  }, [key, json]);
}

function usePageMetaFor(route: Route): PageMeta | null {
  const m = useSyncExternalStore(subscribeMeta, metaSnapshot, metaSnapshot);
  return m && m.key === pathKey(route) ? m.meta : null;
}

// ---------------------------------------------------------------------------
// Navigation side effects: title, scroll, focus, announcement.
// ---------------------------------------------------------------------------

const SITE = "Election Hub";

/** Scroll to y once the page is tall enough (lazy pages render after a moment). Returns a cancel function. */
function restoreScroll(y: number): () => void {
  let cancelled = false;
  const stop = () => {
    cancelled = true;
  };
  const opts = { passive: true, once: true } as const;
  window.addEventListener("wheel", stop, opts);
  window.addEventListener("touchstart", stop, opts);
  window.addEventListener("keydown", stop, { once: true });
  const t0 = performance.now();
  const step = () => {
    if (cancelled) return;
    window.scrollTo(0, y);
    // Keep trying until the page is tall enough (up to 5 s); y = 0 settles on the first frame.
    if (Math.abs(window.scrollY - y) > 2 && performance.now() - t0 < 5000) requestAnimationFrame(step);
  };
  window.scrollTo(0, y);
  requestAnimationFrame(step);
  return stop;
}

/**
 * The new page's h1, once it is on screen. While a lazy page chunk loads, Suspense keeps the old page mounted but hidden
 * (display: none), so an h1 that has no layout box belongs to the old page and is skipped.
 */
function renderedHeading(): HTMLElement | null {
  for (const h1 of document.querySelectorAll<HTMLElement>("#main h1")) {
    if (h1.isConnected && h1.getClientRects().length > 0 && !h1.closest("[hidden]")) return h1;
  }
  return null;
}

function focusH1(h1: HTMLElement) {
  if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1");
  h1.focus({ preventScroll: true });
}

/** How long after the first focus a page may still swap its loading-state h1 for the loaded one. */
const SETTLE_MS = 20000;

/**
 * Move focus to the new page's h1 once it renders (up to 15 s for a slow chunk). Returns a cancel function.
 *
 * Many pages render a loading-state h1 while their data file downloads and then a different h1 (in a new tree) once
 * it has loaded, so the element that got focus is removed and focus falls back to <body>. For a while after the first
 * focus, a MutationObserver watches for that: when the focused h1 leaves the document and nothing else has taken
 * focus, the page's new h1 gets it.
 */
function focusHeading(onDone: () => void): () => void {
  const t0 = performance.now();
  let cancelled = false;
  let frame = 0;
  let observer: MutationObserver | null = null;
  let settleTimer = 0;
  let focused: HTMLElement | null = null;
  const stopWatching = () => {
    observer?.disconnect();
    observer = null;
    clearTimeout(settleTimer);
    window.removeEventListener("pointerdown", stopWatching, true);
  };
  const watch = () => {
    const main = document.getElementById("main");
    if (!main || typeof MutationObserver === "undefined") return;
    observer = new MutationObserver(() => {
      if (!focused || focused.isConnected) return;
      const ae = document.activeElement;
      // Something else has focus (the visitor moved on): leave it.
      if (ae && ae !== document.body && ae !== document.documentElement && ae !== main) {
        stopWatching();
        return;
      }
      const h1 = renderedHeading();
      if (!h1) return; // The new tree has not rendered its h1 yet: wait for the next mutation.
      focused = h1;
      focusH1(h1);
    });
    observer.observe(main, { childList: true, subtree: true });
    settleTimer = window.setTimeout(stopWatching, SETTLE_MS);
    // A click anywhere means the visitor has taken over.
    window.addEventListener("pointerdown", stopWatching, true);
  };
  const step = () => {
    if (cancelled) return;
    // The fallback ("Loading…") is up while the chunk loads: wait for the page itself.
    const loading = document.querySelector("#main .eh-page-loading");
    const h1 = loading ? null : renderedHeading();
    if (h1) {
      const ae = document.activeElement as HTMLElement | null;
      // Leave focus alone if the visitor already moved into the new page (typing in a field).
      const busy = ae && ae !== document.body && ae.closest("#main") && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
      if (!busy) {
        focused = h1;
        focusH1(h1);
        watch();
      }
      onDone();
      return;
    }
    if (performance.now() - t0 < 15000) frame = requestAnimationFrame(step);
    else onDone();
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
    stopWatching();
  };
}

function useNavigationEffects(title: string): string {
  const snap = useRouteSnapshot();
  const pk = pathKey(snap.route);
  const prev = useRef<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const titleRef = useRef(title);
  titleRef.current = title;

  useEffect(() => {
    document.title = title ? `${title} · ${SITE}` : SITE;
  }, [title]);

  useEffect(() => {
    // The first address (or React's development double run of this effect on mount) only restores the scroll position.
    const first = prev.current === null || prev.current === pk;
    prev.current = pk;
    const s = getRouteSnapshot();
    let stopScroll: (() => void) | null = null;
    if (s.kind === "pop" || first) {
      // Back/Forward (and a reload) return to the saved position, including the top of the page (0).
      if (s.restoreY != null) stopScroll = restoreScroll(s.restoreY);
      else if (s.kind === "pop") window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
    }
    if (first) return () => stopScroll?.();
    let alive = true;
    let timer = 0;
    setAnnounce("");
    const stopFocus = focusHeading(() => {
      // Wait a beat so a page that refines its title (usePageMeta) is announced with the real name.
      timer = window.setTimeout(() => {
        if (alive) setAnnounce(`${titleRef.current}, page loaded`);
      }, 250);
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      stopFocus();
      stopScroll?.();
    };
  }, [pk]);

  return announce;
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

type Props = { route: Route; isDark: boolean; onToggleTheme: () => void; children: ReactNode };

function onStatePick(code: string, route: Route) {
  if (route.page === "f2028") {
    const q = forecastQuery(window.location.hash);
    navigate(code ? { page: "f2028", sub: "state", code, q } : { page: "f2028", sub: "main", q });
    return;
  }
  const office = route.page === "us" || route.page === "state" ? route.office : null;
  const year = route.page === "us" || route.page === "state" ? route.year : null;
  navigate(code ? { page: "state", state: code, office, year } : { page: "us", office, year });
}

const US_ROOT: Crumb = { label: "United States", href: "#/us" };

/**
 * Every trail starts at its section's root: "United States" (the past-results home, where the brand link goes) or
 * "2028 forecast". A page's own trail (usePageMeta) that starts elsewhere ("Sources › …") gets the home crumb in
 * front, and the 2028 root keeps only the shared scenario parameters, not the sub-page's own view settings.
 */
function rootedCrumbs(crumbs: Crumb[], route: Route): Crumb[] {
  if (!crumbs.length) return crumbs;
  const [first, ...rest] = crumbs;
  if (route.page === "f2028") {
    if (first.href && /^#\/2028(?:\?|$)/.test(first.href)) {
      const q = scenarioOnly(first.href.slice("#/2028".length));
      return [{ ...first, href: `#/2028${q ? `?${q}` : ""}` }, ...rest];
    }
    return crumbs;
  }
  if (first.label === US_ROOT.label || first.href === US_ROOT.href) return crumbs;
  return [US_ROOT, ...crumbs];
}

/** The site-nav tab a page belongs to: past results, the 2028 forecast, or neither (search, sources, not found). */
function navSection(route: Route): "past" | "2028" | null {
  if (route.page === "f2028") return "2028";
  if (route.page === "search" || route.page === "source" || route.page === "notFound") return null;
  return "past";
}

/** One header for every page: brand, site nav, search, state picker, theme toggle, breadcrumbs; skip link and <main>. */
export function Shell({ route, isDark, onToggleTheme, children }: Props) {
  const meta = usePageMetaFor(route);
  const title = meta?.title ?? titleFor(route);
  const crumbs = rootedCrumbs(meta?.crumbs ?? crumbsFor(route), route);
  const announce = useNavigationEffects(title);
  const in2028 = route.page === "f2028";
  const section = navSection(route);
  const stateCode = stateOf(route) ?? "";

  if (route.page === "f2028" && route.sub === "embed") {
    return (
      <main id="main" tabIndex={-1} className="shell-main shell-embed">
        {children}
      </main>
    );
  }

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          // A hash link would be read as a route; move focus instead.
          e.preventDefault();
          const main = document.getElementById("main");
          main?.focus();
          main?.scrollIntoView();
        }}
      >
        Skip to main content
      </a>
      <header className="shell-head">
        <div className="shell-bar">
          <a className="brand shell-brand" href="#/us">
            <span className="brand-mark" aria-hidden="true" />
            Election Hub
          </a>
          <nav className="shell-nav" aria-label="Site">
            <a href="#/us" className={section === "past" ? "active" : undefined} aria-current={route.page === "us" ? "page" : undefined}>
              Past elections
            </a>
            <a href="#/2028" className={section === "2028" ? "active" : undefined} aria-current={in2028 && route.sub === "main" ? "page" : undefined}>
              2028 forecast
            </a>
          </nav>
          <div className="shell-tools">
            <Search />
            <select className="select shell-state" value={stateCode} aria-label={in2028 ? "Jump to a state's 2028 forecast" : "Jump to a state"} onChange={(e) => onStatePick(e.target.value, route)}>
              <option value="">{in2028 ? "All states (2028 map)" : "All states (national)"}</option>
              {STATE_TABLE.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn" onClick={onToggleTheme} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} title="Toggle theme">
              {isDark ? "☀︎" : "☾"}
            </button>
          </div>
        </div>
        <Crumbs items={crumbs} />
      </header>
      <main id="main" tabIndex={-1} className="shell-main">
        {children}
      </main>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announce}
      </div>
    </>
  );
}

/** Placeholder shown while a page chunk loads. */
export function PageLoading() {
  return (
    <div className="app">
      <p className="muted eh-page-loading" role="status">
        Loading…
      </p>
    </div>
  );
}
