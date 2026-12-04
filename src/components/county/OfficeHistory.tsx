// One office's county results over every year in the data (president, U.S. Senate or governor), with the statewide
// result beside each, a trend chart and a table. Data: data/county/by-state/<office>/<ST>.json (every year of the office
// in the state; data/county/<office>-<year>.json where that is not published) and data/races/<ST>.json.

import { useEffect, useMemo } from "react";
import type { CountyResults, CountyRow, Race, StateRaces } from "../../lib/datafiles";
import { useFiles } from "../../lib/county/useFiles";
import { countyStatePath, countyYearOf, loadCountyState, loadStatewide, useData, type Loaded } from "../../lib/fetchData";

/** States that elect governors in odd years (their governor contests live in data/statewide/<ST>.json). */
const ODD_YEAR_GOVERNOR = new Set(["KY", "LA", "MS", "NJ", "VA"]);
import {
  akPlan,
  countyRaceId,
  isAkDistrict,
  matchCand,
  raceMargin,
  rowMargin,
  rowOther,
  rowsFor,
  share,
  type CountyOffice,
} from "../../lib/county/county";
import { officeLabel, stateLabel, type DatumRef } from "../../lib/links";
import { fmtInt, fmtMargin, fmtPct, partyVar } from "../../lib/format";
import type { Party } from "../../lib/types";
import { DrillLink } from "../DrillLink";
import { TrendChart } from "./TrendChart";
import type { CreditItem } from "./SourceCredit";
import { CmScroll } from "./CmScroll";

const hasRows = (d: unknown) => (d && typeof d === "object" && "rows" in d ? null : 'The file is not in the expected format (no "rows").');

export type HistRow = {
  year: number;
  special: boolean;
  row: CountyRow;
  race?: Race;
  raceId: string;
  stateMargin: number | null;
  file: CountyResults;
};

/** County rows for one office across years (newest first). */
export function useOfficeRows(
  fips: string,
  state: string,
  office: CountyOffice,
  indexYears: number[] | null,
  races: StateRaces | null,
  racesSettled: boolean,
) {
  // Kentucky, Louisiana, Mississippi, New Jersey and Virginia elect governors in odd years: those contests are in the
  // statewide file, not data/races/<ST>.json, so the races file cannot say which years to load.
  const oddGov = office === "governor" && ODD_YEAR_GOVERNOR.has(state);
  const sw = useData(() => loadStatewide(state), oddGov ? `data/statewide/${state}.json` : null);
  const years = useMemo(() => {
    if (!indexYears || !racesSettled) return null;
    if (oddGov) return indexYears.filter((y) => y % 2 === 1);
    if (!races) return indexYears;
    const had = new Set(races.races.filter((r) => r.office === office && r.stage === "general").map((r) => r.year));
    return indexYears.filter((y) => had.has(y));
  }, [indexYears, races, racesSettled, office, oddGov]);
  const paths = useMemo(() => (years ? years.map((y) => `data/county/${office}-${y}.json`) : null), [years, office]);
  // One per-state file holds every year; the national files (all ~3,150 counties each) only if it is not published.
  const stateFile = useData(() => loadCountyState(office, state), paths ? countyStatePath(office, state) : null);
  const national = useFiles<CountyResults>(stateFile.status === "missing" ? paths : null, hasRows);
  const got = useMemo(() => {
    if (stateFile.status !== "ok") return national.got;
    const out: Record<string, Loaded<CountyResults>> = {};
    for (const y of years ?? []) {
      const d = countyYearOf(stateFile.data, y);
      if (d) out[`data/county/${office}-${y}.json`] = { status: "ok", url: stateFile.url, data: d };
    }
    return out;
  }, [stateFile, national.got, years, office]);
  const statePending = stateFile.status === "loading" || stateFile.status === "idle";
  const pending = !paths ? 0 : stateFile.status === "ok" || stateFile.status === "error" ? 0 : statePending ? paths.length : national.pending;
  const retry = stateFile.status === "error" ? stateFile.retry : national.retry;
  const swRaces = sw.status === "ok" ? sw.data.races : null;
  const byId = useMemo(() => new Map([...(races?.races ?? []), ...(swRaces ?? [])].map((r) => [r.id, r])), [races, swRaces]);
  const rows = useMemo(() => {
    const out: HistRow[] = [];
    for (const p of paths ?? []) {
      const r = got[p];
      if (r?.status !== "ok") continue;
      for (const e of rowsFor(r.data, fips)) {
        const id = countyRaceId(office, r.data.year, state, e.special);
        const race = byId.get(id);
        out.push({
          year: r.data.year,
          special: e.special,
          row: e.row,
          race,
          raceId: id,
          stateMargin: raceMargin(race),
          file: r.data,
        });
      }
    }
    return out.sort((a, b) => b.year - a.year || Number(a.special) - Number(b.special));
  }, [got, paths, fips, office, state, byId]);
  const failed = stateFile.status === "error" ? (paths?.length ?? 0) : (paths ?? []).filter((p) => got[p]?.status === "error").length;
  return { rows, pending, failed, retry, years, total: paths?.length ?? 0 };
}

function CandCell({ row, party, race, to }: { row: CountyRow; party: "D" | "R"; race?: Race; to: DatumRef }) {
  const c = row.c?.find((x) => x[1] === party);
  const votes = c ? c[2] : party === "D" ? row.D : row.R;
  if (!votes && !c) return <span className="cm-muted">—</span>;
  const cand = c ? matchCand(c[0], party, race?.cands) : undefined;
  return (
    <>
      {c ? (
        <span className="sub-name">
          {cand?.pid ? <DrillLink to={{ kind: "candidate", slug: cand.pid }}>{cand.name}</DrillLink> : <span>{c[0]}</span>}
        </span>
      ) : null}
      <span className="sub">
        <DrillLink to={to}>{fmtPct(share(votes, row.total))}</DrillLink> · <DrillLink to={to}>{fmtInt(votes)}</DrillLink>
      </span>
    </>
  );
}

export function OfficeHistory({
  fips,
  state,
  office,
  countyName,
  data,
  onSources,
}: {
  fips: string;
  state: string;
  office: CountyOffice;
  countyName: string;
  data: ReturnType<typeof useOfficeRows>;
  onSources: (items: CreditItem[]) => void;
}) {
  const { rows, pending, failed, retry, total } = data;
  const srcKey = useMemo(() => {
    const items: CreditItem[] = [];
    for (const r of rows) {
      const st = r.file.states?.[state];
      items.push({
        id: st?.src ?? r.file.src,
        url: st?.url ?? r.file.url,
        role: "County votes",
      });
      if (r.race)
        items.push({
          id: r.race.src,
          url: r.race.url,
          role: "Statewide results",
        });
    }
    return JSON.stringify(items);
  }, [rows, state]);
  useEffect(() => onSources(JSON.parse(srcKey) as CreditItem[]), [srcKey, onSources]);

  const stName = stateLabel(state);
  const points = rows.map((r) => ({
    year: r.year,
    county: rowMargin(r.row),
    state: r.stateMargin,
    to: { kind: "race", id: r.raceId } as DatumRef,
    label: `${r.year}${r.special ? " special" : ""}`,
  }));
  const noteSet = new Set<string>();
  for (const r of rows) {
    if (r.file.src === "algara-amlani" && !r.file.states?.[state]?.src) noteSet.add("aa");
  }

  return (
    <div>
      {pending || data.years === null ? (
        // Holds the place of the chart and table (about their loaded height) so the map below does not jump.
        <div className="cm-hist-wait">
          <p className="muted small" role="status">
            {data.years === null
              ? "Loading county results…"
              : `Loading county results: ${fmtInt(total - pending)} of ${fmtInt(total)} election files…`}
          </p>
        </div>
      ) : null}
      {failed ? (
        <div className="card eh-error" role="alert">
          <strong>
            {failed} election file{failed === 1 ? "" : "s"} could not be loaded.
          </strong>{" "}
          <button type="button" className="eh-btn" onClick={retry}>
            Try again
          </button>
        </div>
      ) : null}
      {!pending && data.years !== null && !rows.length ? (
        <p className="cp-note">
          No county-level {officeLabel(office)} results for {countyName} in the data.
          {state === "AK" ? " Alaska reports by state House district; county files before 2016 have no Alaska results." : ""}
        </p>
      ) : null}
      {rows.length && !pending ? (
        <>
          <TrendChart points={points} countyName={countyName} stateName={stName} />
          <CmScroll label={`${officeLabel(office)} results in ${countyName}, by year`}>
            <table className="cp-table">
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col" className="l">
                    Democratic
                  </th>
                  <th scope="col" className="l">
                    Republican
                  </th>
                  <th scope="col">Other</th>
                  <th scope="col">Votes</th>
                  <th scope="col">Margin here</th>
                  <th scope="col">Statewide</th>
                  <th scope="col">
                    Lean vs. state
                    <span className="sub">margin here minus statewide</span>
                  </th>
                  <th scope="col">Map</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const to: DatumRef = { kind: "race", id: r.raceId };
                  const m = rowMargin(r.row);
                  const w = r.row.w as Party | undefined;
                  const nonMajor = w && w !== "D" && w !== "R" ? r.row.c?.find((x) => x[1] === w) : undefined;
                  return (
                    <tr key={`${r.year}-${r.special}`}>
                      <th scope="row">
                        <DrillLink to={to}>{r.year}</DrillLink>
                        {r.special ? <span className="sub">special</span> : null}
                        {isAkDistrict(fips) ? <span className="sub">{akPlan(r.year)} map</span> : null}
                      </th>
                      <td className="l">
                        <CandCell row={r.row} party="D" race={r.race} to={to} />
                      </td>
                      <td className="l">
                        <CandCell row={r.row} party="R" race={r.race} to={to} />
                      </td>
                      <td>
                        <DrillLink to={to}>{fmtPct(share(rowOther(r.row), r.row.total))}</DrillLink>
                        {nonMajor ? (
                          <span className="sub">
                            <span className="cm-chip" style={{ background: partyVar(w) }} aria-hidden="true" />
                            won by {nonMajor[0]}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <DrillLink to={to}>{fmtInt(r.row.total)}</DrillLink>
                      </td>
                      <td>
                        <DrillLink to={to}>{fmtMargin(m)}</DrillLink>
                      </td>
                      <td>
                        {r.stateMargin != null ? <DrillLink to={to}>{fmtMargin(r.stateMargin)}</DrillLink> : <span className="cm-muted">—</span>}
                      </td>
                      <td>
                        {m != null && r.stateMargin != null ? (
                          <DrillLink to={to}>{fmtMargin(m - r.stateMargin)}</DrillLink>
                        ) : (
                          <span className="cm-muted">—</span>
                        )}
                      </td>
                      <td>
                        <DrillLink to={{ kind: "county", fips, office, year: r.year }} aria-label={`Show ${r.year} on the map below`}>
                          Show
                        </DrillLink>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CmScroll>
          {isAkDistrict(fips) ? (
            <p className="cp-note">
              Alaska&apos;s House districts were redrawn for 2022: results for 2016–2020 are for district {Number(fips.slice(3))} on the 2013 map,
              which covered a different area than the district with the same number today.
            </p>
          ) : null}
          {noteSet.has("aa") ? (
            <p className="cp-note">
              Years from Algara &amp; Amlani have only Democratic, Republican and total votes: “Other” is everyone else together and third-party
              candidates are not named. Margins are D minus R as a share of all votes.
            </p>
          ) : (
            <p className="cp-note">Margins are D minus R as a share of all votes.</p>
          )}
        </>
      ) : null}
    </div>
  );
}
