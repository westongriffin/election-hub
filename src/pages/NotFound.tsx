import { useState } from "react";
import { DrillLink } from "../components/DrillLink";
import { searchRows } from "../components/Search";
import { navigate, type RouteOf } from "../lib/route";

export type NotFoundProps = { route: RouteOf<"notFound"> };

/** Any address the route table does not know. Says so, offers a search, and suggests likely pages. */
export default function NotFound({ route }: NotFoundProps) {
  // Words from the bad address ("#/state/pensylvania" -> "pensylvania") seed the search and suggestions.
  const guess = route.hash
    .replace(/^#\/?/, "")
    .split(/[/?&=]/)
    .filter((w) => w && !["state", "race", "candidate", "district", "us", "office", "year"].includes(w.toLowerCase()))
    .join(" ")
    .replace(/[-_]+/g, " ")
    .slice(0, 60);
  const [q, setQ] = useState(guess);
  const suggestions = guess ? searchRows(guess, [], 5) : [];
  return (
    <div className="app eh-page">
      <h1>Page not found</h1>
      <p className="eh-lede">
        There is no page at <code>{route.hash || "#"}</code>.{route.reason ? ` ${route.reason}` : ""}
      </p>
      <form
        className="eh-search-page"
        role="search"
        aria-label="Search the site from this page"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) navigate({ page: "search", q: q.trim() });
        }}
      >
        <label htmlFor="nf-q">Search the site</label>
        <div className="eh-search-page-row">
          <input id="nf-q" type="search" className="eh-search-input" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          <button type="submit" className="eh-btn eh-btn-primary">
            Search
          </button>
        </div>
      </form>
      {suggestions.length ? (
        <>
          <h2 className="eh-section">Did you mean</h2>
          <ul className="eh-results">
            {suggestions.map((r) => (
              <li key={r[1]}>
                <a className="dl" href={r[1]}>
                  {r[0]}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2 className="eh-section">Or start here</h2>
      <ul className="eh-results">
        <li>
          <DrillLink to={{ kind: "us" }}>Past elections, 1976–2026</DrillLink>
        </li>
        <li>
          <DrillLink to={{ kind: "f2028" }}>2028 presidential forecast</DrillLink>
        </li>
        <li>
          <DrillLink to={{ kind: "source" }}>Data sources</DrillLink>
        </li>
      </ul>
    </div>
  );
}
