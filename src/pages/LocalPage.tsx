import { useEffect, useMemo, useRef, useState } from "react";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { CoverageMap, CoverageTable, YearSwitcher } from "../components/local/Coverage";
import { RaceGroup } from "../components/local/RaceList";
import { RouteLink } from "../components/series/RouteLink";
import { SourceBlock } from "../components/series/SourceBlock";
import type { Race } from "../lib/datafiles";
import { loadGeo, loadLocal, useData } from "../lib/fetchData";
import { fmtDate, fmtInt, fmtStamp } from "../lib/format";
import { stateLabel } from "../lib/links";
import { STATE_TABLE, navigate, type RouteOf } from "../lib/route";
import { localHref, localRoute, type LocalFilters } from "../lib/series-local/hrefs";
import { LOCAL_YEARS, OFFICE_TYPES, coverageOf, fold, isOfficeType, loadLocalIndex, officeType, type OfficeType } from "../lib/series-local/local";
import "../styles/series-local.css";

export type LocalPageProps = { route: RouteOf<"local"> };

/** November general-election day of an even year (first Tuesday after the first Monday). */
function electionDay(year: number): string {
  const d = new Date(Date.UTC(year, 10, 1));
  const dow = d.getUTCDay();
  const firstMonday = 1 + ((8 - dow) % 7);
  return `${year}-11-${String(firstMonday + 1).padStart(2, "0")}`;
}

/** Phones hide the tile map (too small to read or tap), so the coverage table starts open there. */
const narrowScreen = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 560px)").matches;

function filtersOf(route: RouteOf<"local">): LocalFilters {
  const e = route.extra ?? {};
  return { type: isOfficeType(e.type) ? e.type : null, county: e.county && /^\d{5}$/.test(e.county) ? e.county : null, q: e.q ?? "" };
}

/** The filter bar: office type, county, and a search box (all kept in the address so a filtered list can be shared). */
function Filters({
  state,
  year,
  f,
  typeCounts,
  counties,
}: {
  state: string;
  year: number;
  f: LocalFilters;
  typeCounts: Map<OfficeType, number>;
  counties: { fips: string; name: string; n: number }[];
}) {
  const [q, setQ] = useState(f.q);
  const timer = useRef<number | undefined>(undefined);
  // Keep the box in step when the address changes from elsewhere (Back, a link).
  useEffect(() => setQ(f.q), [f.q]);
  const set = (patch: Partial<LocalFilters>) => navigate(localHref(state, year, { ...f, ...patch }));
  return (
    <form className="lc-filters" role="search" aria-label="Filter local races" onSubmit={(e) => e.preventDefault()}>
      <label className="sl-field">
        <span>Office type</span>
        <select className="select" value={f.type ?? ""} onChange={(e) => set({ type: e.target.value || null })}>
          <option value="">All types</option>
          {OFFICE_TYPES.filter((t) => typeCounts.get(t.key)).map((t) => (
            <option key={t.key} value={t.key}>
              {t.label} ({fmtInt(typeCounts.get(t.key) ?? 0)})
            </option>
          ))}
        </select>
      </label>
      <label className="sl-field">
        <span>County</span>
        <select className="select" value={f.county ?? ""} onChange={(e) => set({ county: e.target.value || null })}>
          <option value="">All counties</option>
          {counties.map((c) => (
            <option key={c.fips} value={c.fips}>
              {c.name} ({fmtInt(c.n)})
            </option>
          ))}
        </select>
      </label>
      <label className="sl-field lc-search">
        <span>Search offices, places and names</span>
        <input
          type="search"
          className="lc-input"
          value={q}
          placeholder="e.g. sheriff, Raleigh, Smith"
          onChange={(e) => {
            const v = e.target.value;
            setQ(v);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => set({ q: v }), 250);
          }}
        />
      </label>
      {f.type || f.county || f.q ? (
        <button type="button" className="eh-btn" onClick={() => navigate(localHref(state, year))}>
          Clear filters
        </button>
      ) : null}
    </form>
  );
}

/**
 * #/local/XX/<year>: local contests on the state's November ballot (county, municipal, school, judicial, special district,
 * local measures), from MEDSL's precinct returns, 2016-2026. Filters (?type=, ?county=, ?q=) live in the address.
 */
export default function LocalPage({ route }: LocalPageProps) {
  const { state, year } = route;
  const f = filtersOf(route);
  const inRange = (LOCAL_YEARS as readonly number[]).includes(year);
  const ix = useData(loadLocalIndex, "data/local/index.json");
  const file = useData(() => loadLocal(year, state), inRange ? `data/local/${year}/${state}.json` : null);
  const geo = useData(() => loadGeo(state), `data/geo/counties-${state}.json`);
  const index = ix.status === "ok" ? ix.data : null;
  const title = `Local races · ${stateLabel(state)}, ${year}`;
  usePageMeta({ title });

  const races: Race[] = file.status === "ok" ? (file.data.races ?? []) : [];
  const countyNames = useMemo(() => {
    const m = new Map<string, string>();
    if (geo.status === "ok") for (const c of geo.data.counties ?? []) m.set(c.fips, c.name);
    return m;
  }, [geo]);
  const countyName = (fips: string) => {
    const n = countyNames.get(fips);
    return n ? (/(county|parish|borough|city|census area|municipality)$/i.test(n) ? n : `${n} ${state === "LA" ? "Parish" : "County"}`) : null;
  };

  const typed = useMemo(() => races.map((r) => ({ r, t: officeType(r) })), [races]);
  const typeCounts = useMemo(() => {
    const m = new Map<OfficeType, number>();
    for (const { t } of typed) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  }, [typed]);
  const counties = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of races) for (const c of r.counties ?? []) n.set(c, (n.get(c) ?? 0) + 1);
    return [...n.entries()]
      .map(([fips, k]) => ({ fips, n: k, name: countyName(fips) ?? `County ${fips}` }))
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [races, countyNames]);

  const qWords = fold(f.q).split(/\s+/).filter(Boolean);
  const filtered = typed.filter(({ r, t }) => {
    if (f.type && t !== f.type) return false;
    if (f.county && !(r.counties ?? []).includes(f.county)) return false;
    if (qWords.length) {
      const hay = fold(`${r.officeLabel} ${r.place ?? ""} ${r.seat ?? ""} ${r.cands.map((c) => c.name).join(" ")}`);
      if (!qWords.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  const groups = OFFICE_TYPES.map((t) => ({
    type: t.key,
    races: filtered
      .filter((x) => x.t === t.key)
      .map((x) => x.r)
      .sort((a, b) => (a.place ?? "").localeCompare(b.place ?? "") || a.officeLabel.localeCompare(b.officeLabel) || (a.seat ?? "").localeCompare(b.seat ?? "", undefined, { numeric: true })),
  })).filter((g) => g.races.length);
  const narrowed = Boolean(f.type || f.county || f.q);
  const cov = coverageOf(index, year, state);
  const otherYears = index ? LOCAL_YEARS.filter((y) => y !== year && coverageOf(index, y, state).status === "covered") : [];
  const fileUrl = index?.sources?.[String(year)]?.[state] ?? races[0]?.url ?? null;
  const waiting = inRange && file.status === "loading";
  // The index note repeats what the state's own coverage text says (November ballot only, no odd-year, spring or runoff
  // elections). With a state text, keep only the note's sentences about this year (e.g. "2020 comes from an older version").
  const stateText = file.status === "ok" && !!file.data.coverage;
  const noteText = !index?.note
    ? null
    : !stateText
      ? index.note
      : index.note
          .split(/(?<=\.)\s+/)
          .filter((x) => x.startsWith(`${year} `))
          .join(" ") || null;

  return (
    <div className="app eh-page sl-page">
      <h1>
        Local races <span className="sl-h1-sub">· {stateLabel(state)}, {year}</span>
      </h1>
      <p className="eh-lede">
        Contests below the statewide level on {stateLabel(state)}'s {inRange ? fmtDate(electionDay(year)) : `${year}`} general-election ballot: county offices, cities and
        towns, school boards, courts, special districts and local measures. Every race opens its full result.
      </p>

      <div className="lc-top">
        <YearSwitcher ix={index} state={state} year={year} filters={f} />
        <label className="sl-field">
          <span>State</span>
          <select className="select" value={state} onChange={(e) => navigate(localHref(e.target.value, year))}>
            {STATE_TABLE.map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      {waiting ? (
        // One fixed-height slot while the state's file loads: the coverage card and the race list replace it together,
        // so nothing that is already painted moves when the file arrives.
        <div className="lc-wait">
          <DataStatus state={file} what={`${stateLabel(state)}'s ${year} local races`} retry={file.retry} />
        </div>
      ) : (
        <section className="card sl-card lc-coverage" aria-labelledby="lc-cov-h">
          <h2 id="lc-cov-h" className="sl-h3">
            What this covers
          </h2>
          {!inRange ? (
            <p>
              Local results here cover the even-year November elections from 2016 to 2026. There is no open, national source of local results for {year}. Pick a
              year above.
            </p>
          ) : file.status === "ok" && file.data.coverage ? (
            <p>{file.data.coverage}</p>
          ) : file.status === "ok" ? (
            <p>{fmtInt(races.length)} local contests.</p>
          ) : null}
          {noteText ? <p className="sl-muted">{noteText}</p> : null}
          <p className="sl-links">
            <DrillLink to={{ kind: "state", state, year: inRange ? year : null }}>
              {stateLabel(state)} federal and statewide results{inRange ? `, ${year}` : ""}
            </DrillLink>
            <DrillLink to={{ kind: "source", id: "medsl-local" }}>About the source</DrillLink>
            <button
              type="button"
              className="sl-linkbtn"
              onClick={() => {
                const h = document.getElementById("lc-coverage-h");
                h?.scrollIntoView();
                h?.focus({ preventScroll: true });
              }}
            >
              Coverage in every state
            </button>
          </p>
        </section>
      )}

      {inRange && !waiting ? <DataStatus state={file} what={`${stateLabel(state)}'s ${year} local races`} retry={file.retry} /> : null}

      {file.status === "ok" && races.length === 0 ? (
        <div className="card eh-missing lc-empty" role="status">
          <strong>
            No local races for {stateLabel(state)} in {year}
            {cov.status === "notPublished" ? ": MEDSL has not published these returns yet." : "."}
          </strong>
          {otherYears.length ? (
            <span>
              Years with local races in {stateLabel(state)}:{" "}
              {otherYears.map((y, i) => (
                <span key={y}>
                  <RouteLink route={localRoute(state, y)}>
                    {y} ({fmtInt(coverageOf(index, y, state).races)})
                  </RouteLink>
                  {i < otherYears.length - 1 ? ", " : "."}
                </span>
              ))}
            </span>
          ) : (
            <span>No year from 2016 to 2026 has local races for {stateLabel(state)} in the source.</span>
          )}
        </div>
      ) : null}

      {races.length ? (
        <section aria-labelledby="lc-list-h" className="lc-results">
          <h2 id="lc-list-h" className="eh-section">
            {fmtInt(races.length)} local races in {year}
          </h2>
          <Filters state={state} year={year} f={f} typeCounts={typeCounts} counties={counties} />
          <p className="lc-count" role="status" aria-live="polite">
            {narrowed ? `Showing ${fmtInt(filtered.length)} of ${fmtInt(races.length)} races.` : `Grouped by type of office; within each, by place.`}
            {f.county ? (
              <>
                {" "}
                County: <DrillLink to={{ kind: "county", fips: f.county }}>{countyName(f.county) ?? f.county}</DrillLink>.
              </>
            ) : null}
          </p>
          {groups.length ? (
            groups.map((g) => <RaceGroup key={`${g.type}-${f.type}-${f.county}-${f.q}`} type={g.type} races={g.races} countyName={countyName} expandAll={narrowed && filtered.length <= 200} q={f.q} />)
          ) : (
            <p className="card lc-nomatch">
              No race matches these filters.{" "}
              <RouteLink route={localRoute(state, year)}>Show every race</RouteLink>.
            </p>
          )}
        </section>
      ) : null}

      <section className="card sl-card" aria-labelledby="lc-coverage-h" id="sec-coverage">
        <h2 id="lc-coverage-h" tabIndex={-1}>
          Local coverage across the country
        </h2>
        <DataStatus state={ix} what="the local coverage index" retry={ix.retry} />
        {index ? (
          <>
            <p className="sl-note">
              Each state shows how many local races the source has for {inRange ? year : "each year"}. Gaps are real: many states hold city, town and school elections in
              odd years or in the spring, which no open national source covers.
            </p>
            {inRange ? <CoverageMap ix={index} year={year} current={state} /> : null}
            <details className="lc-details" open={!inRange || narrowScreen()}>
              <summary>Every state and year (table)</summary>
              <CoverageTable ix={index} year={year} current={state} />
            </details>
          </>
        ) : null}
      </section>

      <SourceBlock
        uses={[
          {
            id: "medsl-local",
            what: (
              <>
                Local contests in {stateLabel(state)}, {year}, summed from precinct returns. Winners are the top vote-getters for the number of seats the source lists.
              </>
            ),
            url: fileUrl,
            asOf: file.status === "ok" && file.data.generatedAt ? `${fmtStamp(file.data.generatedAt)} (built)` : index ? `${fmtStamp(index.generatedAt)} (index built)` : null,
          },
          { id: "us-atlas", what: "County names for the county filter." },
        ]}
        working={[
          <>Shares are each candidate's votes ÷ all votes in the contest. In races for several seats, each voter may vote for several candidates, so shares are of all votes cast, not of voters.</>,
          <>Office types are sorted from the office name (a rough guide); the race page shows the office exactly as the source names it.</>,
          <>Measures pass on a simple majority here; some local measures need a supermajority.</>,
        ]}
      />
    </div>
  );
}
