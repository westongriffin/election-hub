// The 2028 section's own navigation: every 2028 page links to its siblings (forecast, polls, electoral votes, odds,
// history, markets, approval, primaries and the three down-ballot maps), carrying the reader's scenario.
import { forecastQuery, useRouteSnapshot, type Chamber, type F2028Plain } from "../../lib/route";
import { DrillLink } from "../DrillLink";
import "../../styles/f2028-nav.css";

type Sub = Exclude<F2028Plain, "embed"> | Chamber;

const PAGES: { sub: Sub; label: string }[] = [
  { sub: "main", label: "Forecast map" },
  { sub: "national", label: "National polls" },
  { sub: "ev", label: "Electoral votes" },
  { sub: "odds", label: "Odds" },
  { sub: "history", label: "History" },
  { sub: "markets", label: "Markets" },
  { sub: "approval", label: "Approval" },
  { sub: "primaries", label: "Primaries" },
  { sub: "senate", label: "Senate" },
  { sub: "house", label: "House" },
  { sub: "governor", label: "Governors" },
];

/** Query keys every 2028 page shares: the presidential scenario and the down-ballot maps' swing and picks. A page's own
 *  view settings (sort, filters, dates) stay on that page. */
const SHARED = new Set(["m", "b", "s", "rN", "rM", "rS", "rW", "o", "ds", "sp", "gp", "hp"]);

export function sharedQuery(q: string): string {
  return (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((p) => {
      if (!p) return false;
      try {
        return SHARED.has(decodeURIComponent(p.split("=")[0]));
      } catch {
        return false;
      }
    })
    .join("&");
}

/**
 * The 2028 pages as one row of links (wraps on wide screens, scrolls sideways on phones). `current` is the page shown
 * (null on a page under one of them, such as a state, candidate or poll page).
 */
export function SectionNav({ current, q }: { current: Sub | null; q?: string }) {
  const snap = useRouteSnapshot();
  const shared = sharedQuery(q ?? forecastQuery(snap.hash));
  return (
    <nav className="f2n" aria-label="2028 pages">
      <ul>
        {PAGES.map((p) => (
          <li key={p.sub}>
            {p.sub === current ? (
              <span className="f2n-item" aria-current="page">
                {p.label}
              </span>
            ) : (
              <DrillLink to={{ kind: "f2028", sub: p.sub, q: shared }} className="f2n-item">
                {p.label}
              </DrillLink>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
