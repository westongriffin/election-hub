import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { ErrorBoundary, lazyWithRetry } from "./components/ErrorBoundary";
import { PageLoading, Shell } from "./components/Shell";
import { prefetchDataset } from "./lib/datasetFile";
import { pathKey, useRoute, type Route } from "./lib/route";

// Every page is its own chunk. The entry holds only the shell, router, link layer and loaders; the history page and
// the 2028 forecast load on demand. The history dataset (src/data/elections.json) is a separate JSON file that
// lib/data.ts awaits; the pages that read it are listed in DATASET_PAGES so the request starts with the page chunk.
const HistoryPage = lazyWithRetry(() => import("./pages/HistoryPage"));
const Forecast2028 = lazyWithRetry(() => import("./pages/Forecast2028").then((m) => ({ default: m.Forecast2028 })));
const RacePage = lazyWithRetry(() => import("./pages/RacePage"));
const CandidatePage = lazyWithRetry(() => import("./pages/CandidatePage"));
const DistrictPage = lazyWithRetry(() => import("./pages/DistrictPage"));
const PartyPage = lazyWithRetry(() => import("./pages/PartyPage"));
const OfficePage = lazyWithRetry(() => import("./pages/OfficePage"));
const YearPage = lazyWithRetry(() => import("./pages/YearPage"));
const BalancePage = lazyWithRetry(() => import("./pages/BalancePage"));
const SeriesPage = lazyWithRetry(() => import("./pages/SeriesPage"));
const SourcePage = lazyWithRetry(() => import("./pages/SourcePage"));
const CountyPage = lazyWithRetry(() => import("./pages/CountyPage"));
const LocalPage = lazyWithRetry(() => import("./pages/LocalPage"));
const SearchPage = lazyWithRetry(() => import("./pages/SearchPage"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound"));
const F2028National = lazyWithRetry(() => import("./pages/F2028National"));
const F2028State = lazyWithRetry(() => import("./pages/F2028State"));
const F2028Ev = lazyWithRetry(() => import("./pages/F2028Ev"));
const F2028Odds = lazyWithRetry(() => import("./pages/F2028Odds"));
const F2028Candidate = lazyWithRetry(() => import("./pages/F2028Candidate"));
const F2028Poll = lazyWithRetry(() => import("./pages/F2028Poll"));
const F2028Pollster = lazyWithRetry(() => import("./pages/F2028Pollster"));
const F2028Primaries = lazyWithRetry(() => import("./pages/F2028Primaries"));
const F2028Approval = lazyWithRetry(() => import("./pages/F2028Approval"));
const F2028Markets = lazyWithRetry(() => import("./pages/F2028Markets"));
const F2028History = lazyWithRetry(() => import("./pages/F2028History"));
const F2028Downballot = lazyWithRetry(() => import("./pages/F2028Downballot"));
const F2028Embed = lazyWithRetry(() => import("./pages/F2028Embed"));

const DARK_QUERY = "(prefers-color-scheme: dark)";
function subscribeSystemDark(cb: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const systemDarkSnapshot = () => window.matchMedia(DARK_QUERY).matches;

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark" | null>(() => {
    try {
      return (localStorage.getItem("theme") as "light" | "dark" | null) ?? null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try {
      if (theme) localStorage.setItem("theme", theme);
      else localStorage.removeItem("theme");
    } catch {
      /* private mode */
    }
  }, [theme]);
  // Follow the system setting live when no theme is forced (the 2028 map ramp is chosen from this).
  const systemDark = useSyncExternalStore(subscribeSystemDark, systemDarkSnapshot);
  const isDark = theme ? theme === "dark" : systemDark;
  return { isDark, toggle: () => setTheme(isDark ? "light" : "dark") };
}

type Theme = ReturnType<typeof useTheme>;

/** The page for a route. Each case renders at the same position, so #/us <-> #/state/XX keeps the history page mounted. */
function RouteView({ route, theme }: { route: Route; theme: Theme }) {
  switch (route.page) {
    case "us":
    case "state":
      return <HistoryPage route={route} />;
    case "office":
      return <OfficePage route={route} />;
    case "series":
      return <SeriesPage route={route} />;
    case "race":
      return <RacePage route={route} />;
    case "district":
      return <DistrictPage route={route} />;
    case "candidate":
      return <CandidatePage route={route} />;
    case "party":
      return <PartyPage route={route} />;
    case "year":
      return <YearPage route={route} />;
    case "balance":
      return <BalancePage route={route} />;
    case "source":
      return <SourcePage route={route} />;
    case "county":
      return <CountyPage route={route} />;
    case "local":
      return <LocalPage route={route} />;
    case "search":
      return <SearchPage route={route} />;
    case "notFound":
      return <NotFound route={route} />;
    case "f2028":
      switch (route.sub) {
        case "main":
          return <Forecast2028 isDark={theme.isDark} onToggleTheme={theme.toggle} />;
        case "national":
          return <F2028National route={route} />;
        case "state":
          return <F2028State route={route} />;
        case "ev":
          return <F2028Ev route={route} />;
        case "odds":
          return <F2028Odds route={route} />;
        case "candidate":
          return <F2028Candidate route={route} />;
        case "poll":
          return <F2028Poll route={route} />;
        case "pollster":
          return <F2028Pollster route={route} />;
        case "primaries":
          return <F2028Primaries route={route} />;
        case "approval":
          return <F2028Approval route={route} />;
        case "markets":
          return <F2028Markets route={route} />;
        case "history":
          return <F2028History route={route} />;
        case "senate":
        case "house":
        case "governor":
          return <F2028Downballot route={route} />;
        case "embed":
          return <F2028Embed route={route} isDark={theme.isDark} />;
      }
  }
}

/** Pages whose chunks import lib/data.ts (and so wait for the history dataset). */
const DATASET_PAGES = new Set<Route["page"]>(["us", "state", "office", "series", "party", "year", "balance"]);

export function App() {
  const route = useRoute();
  // Start the dataset request in parallel with the page chunk rather than after it (fires once; later calls are no-ops).
  if (DATASET_PAGES.has(route.page)) prefetchDataset();
  const theme = useTheme();
  // History pages share one boundary key so switching state or office never remounts the page.
  const key = route.page === "us" || route.page === "state" ? "history" : pathKey(route);
  return (
    <Shell route={route} isDark={theme.isDark} onToggleTheme={theme.toggle}>
      <ErrorBoundary resetKey={key}>
        <Suspense fallback={<PageLoading />}>
          <RouteView route={route} theme={theme} />
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}
