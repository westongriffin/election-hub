import { useEffect, useMemo, useState } from "react";
import { kindLabel, searchRows, useSearchIndex } from "../components/Search";
import { usePageMeta } from "../components/Shell";
import { navigate, type RouteOf } from "../lib/route";

export type SearchPageProps = { route: RouteOf<"search"> };

/**
 * #/search?q=: every match for a query (people, states, districts, races, pages). Uses data/search.json when built, and
 * the local-office index it lists in "more" when the query looks local or the main index finds few matches.
 */
export default function SearchPage({ route }: SearchPageProps) {
  const [draft, setDraft] = useState(route.q);
  useEffect(() => setDraft(route.q), [route.q]);
  const index = useSearchIndex(true, route.q, 10);
  const results = useMemo(() => searchRows(route.q, index.rows, 200, index.local), [route.q, index.rows, index.local]);
  usePageMeta({ title: route.q ? `Search: ${route.q}` : "Search" });

  return (
    <div className="app eh-page">
      <h1>{route.q ? `Results for “${route.q}”` : "Search"}</h1>
      <form
        className="eh-search-page"
        role="search"
        aria-label="Search the site again"
        onSubmit={(e) => {
          e.preventDefault();
          // A new query is a view setting of the search page: replace, so Back leaves search.
          navigate({ page: "search", q: draft.trim() }, { replace: true });
        }}
      >
        <label htmlFor="search-page-q">Search people, states, districts, races and pages</label>
        <div className="eh-search-page-row">
          <input id="search-page-q" type="search" className="eh-search-input" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" />
          <button type="submit" className="eh-btn eh-btn-primary">
            Search
          </button>
        </div>
      </form>
      {index.status === "missing" ? (
        <p className="muted small" role="status">
          The full search index (people and races) is not available yet, so only states, districts and site pages are searched.
        </p>
      ) : index.status === "loading" ? (
        <p className="muted small" role="status">
          Loading the full search index…
        </p>
      ) : index.status === "error" ? (
        <p className="muted small" role="status">
          The full search index could not be loaded; only states, districts and site pages are searched.
        </p>
      ) : index.localStatus === "loading" ? (
        <p className="muted small" role="status">
          Also searching local offices…
        </p>
      ) : index.localStatus === "error" ? (
        <p className="muted small" role="status">
          The local-office index could not be loaded, so local offices are not included.
        </p>
      ) : null}
      {route.q ? (
        results.length ? (
          <>
            <p className="muted small" role="status">
              {results.length === 200 ? "First 200 matches" : `${results.length} match${results.length === 1 ? "" : "es"}`}
            </p>
            <ul className="eh-results">
              {results.map((r) => (
                <li key={r[1]}>
                  <a className="dl" href={r[1]}>
                    {r[0]}
                  </a>{" "}
                  <span className="muted small">
                    {kindLabel(r[2])}
                    {r[3] ? ` · ${r[3]}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p role="status">Nothing matches “{route.q}”. Try a last name, a state, or a district like PA-7.</p>
        )
      ) : (
        <p className="muted">Type a name, a state, a district such as NY-14, or a year.</p>
      )}
    </div>
  );
}
