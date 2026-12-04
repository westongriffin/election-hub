import { fmtCompact, fmtInt } from "../../lib/format";
import { stateLabel } from "../../lib/links";
import { STATE_TABLE } from "../../lib/route";
import { localRoute } from "../../lib/series-local/hrefs";
import { COVERAGE_TEXT, LOCAL_YEARS, coverageOf, type Coverage, type LocalIndex } from "../../lib/series-local/local";
import { DrillLink } from "../DrillLink";
import { RouteLink } from "../series/RouteLink";
import { ScrollTable } from "../series/ScrollTable";
import "../../styles/series-local.css";

/** Tile-grid positions [col, row] on a 12 x 8 grid (a common equal-area layout). */
const TILES: Record<string, [number, number]> = {
  AK: [0, 0], ME: [11, 0],
  WI: [6, 1], VT: [10, 1], NH: [11, 1],
  WA: [1, 2], ID: [2, 2], MT: [3, 2], ND: [4, 2], MN: [5, 2], IL: [6, 2], MI: [7, 2], NY: [9, 2], MA: [10, 2],
  OR: [1, 3], NV: [2, 3], WY: [3, 3], SD: [4, 3], IA: [5, 3], IN: [6, 3], OH: [7, 3], PA: [8, 3], NJ: [9, 3], CT: [10, 3], RI: [11, 3],
  CA: [1, 4], UT: [2, 4], CO: [3, 4], NE: [4, 4], MO: [5, 4], KY: [6, 4], WV: [7, 4], VA: [8, 4], MD: [9, 4], DE: [10, 4],
  AZ: [2, 5], NM: [3, 5], KS: [4, 5], AR: [5, 5], TN: [6, 5], NC: [7, 5], SC: [8, 5], DC: [9, 5],
  OK: [4, 6], LA: [5, 6], MS: [6, 6], AL: [7, 6], GA: [8, 6],
  HI: [0, 7], TX: [4, 7], FL: [9, 7],
};

/** Shade step for a race count (0 = none). */
function step(races: number): number {
  if (races <= 0) return 0;
  if (races < 100) return 1;
  if (races < 500) return 2;
  if (races < 1000) return 3;
  return 4;
}
const STEP_LABEL = ["", "1–99", "100–499", "500–999", "1,000 or more"];

function cellText(status: Coverage, races: number): string {
  if (status === "covered") return fmtCompact(races);
  if (status === "notPublished") return "n/a";
  return "0";
}

/** National map of local coverage in one year: a tile per state, shaded by the number of local races; each opens that state's list. */
export function CoverageMap({ ix, year, current }: { ix: LocalIndex; year: number; current: string }) {
  const tot = ix.totals?.[String(year)];
  return (
    <figure className="lc-map-fig">
      <div className="lc-map" role="list" aria-label={`Local races by state, ${year}`}>
        {STATE_TABLE.map(([code]) => {
          const pos = TILES[code];
          if (!pos) return null;
          const { status, races } = coverageOf(ix, year, code);
          const s = step(races);
          return (
            <div role="listitem" key={code} className="lc-tile-wrap" style={{ gridColumn: pos[0] + 1, gridRow: pos[1] + 1 }}>
              <RouteLink
                route={localRoute(code, year)}
                className={`lc-tile lc-s${s}${status === "notPublished" ? " lc-np" : ""}${code === current ? " lc-cur" : ""}`}
                aria-label={`${stateLabel(code)}: ${status === "covered" ? `${fmtInt(races)} local races` : COVERAGE_TEXT[status]} in ${year}`}
                aria-current={code === current ? "page" : undefined}
              >
                <span className="lc-tile-code">{code}</span>
                <span className="lc-tile-n">{cellText(status, races)}</span>
              </RouteLink>
            </div>
          );
        })}
      </div>
      <figcaption className="lc-legend">
        {[1, 2, 3, 4].map((s) => (
          <span key={s}>
            <i className={`lc-sw lc-s${s}`} aria-hidden="true" /> {STEP_LABEL[s]}
          </span>
        ))}
        <span>
          <i className="lc-sw lc-s0" aria-hidden="true" /> 0: no local contests in the returns
        </span>
        <span>
          <i className="lc-sw lc-s0 lc-np" aria-hidden="true" /> n/a: returns not published
        </span>
        {tot ? (
          <span className="sl-muted">
            {year}: {fmtInt(tot.races)} races in {tot.states} states
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}

/** Every state and year: race counts, each cell opening that state-year. */
export function CoverageTable({ ix, year, current }: { ix: LocalIndex; year: number; current: string }) {
  return (
    <ScrollTable label="Local races by state and year">
      <table className="sl-table lc-cov">
        <thead>
          <tr>
            <th scope="col">State</th>
            {LOCAL_YEARS.map((y) => (
              <th scope="col" key={y} className={y === year ? "lc-col-cur" : undefined}>
                <DrillLink to={{ kind: "year", year: y }} aria-label={`Every race in ${y}`}>
                  {y}
                </DrillLink>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STATE_TABLE.map(([code, name]) => (
            <tr key={code} className={code === current ? "sl-sel" : undefined}>
              <th scope="row">
                <DrillLink to={{ kind: "state", state: code }}>{name}</DrillLink>
              </th>
              {LOCAL_YEARS.map((y) => {
                const { status, races } = coverageOf(ix, y, code);
                return (
                  <td key={y} className={y === year ? "lc-col-cur" : undefined}>
                    <RouteLink
                      route={localRoute(code, y)}
                      className={status === "covered" ? undefined : "lc-none"}
                      aria-label={`${name} ${y}: ${status === "covered" ? `${fmtInt(races)} local races` : COVERAGE_TEXT[status]}`}
                    >
                      {status === "covered" ? fmtInt(races) : status === "notPublished" ? "n/a" : "0"}
                    </RouteLink>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">All states</th>
            {LOCAL_YEARS.map((y) => (
              <td key={y}>
                {ix.totals?.[String(y)] ? (
                  <DrillLink to={{ kind: "year", year: y }} aria-label={`${y}: ${fmtInt(ix.totals[String(y)].races)} local races in all states (the year page)`}>
                    {fmtInt(ix.totals[String(y)].races)}
                  </DrillLink>
                ) : (
                  "—"
                )}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </ScrollTable>
  );
}

/** Year switcher: every local year with the state's race count; the current year is marked. Filters carry over. */
export function YearSwitcher({ ix, state, year, filters }: { ix: LocalIndex | null; state: string; year: number; filters: { type: string | null; county: string | null; q: string } }) {
  return (
    <nav className="lc-years" aria-label="Election year">
      <ul>
        {LOCAL_YEARS.map((y) => {
          const { status, races } = coverageOf(ix, y, state);
          return (
            <li key={y}>
              <RouteLink route={localRoute(state, y, filters)} className={`lc-year${status === "covered" ? "" : " lc-year-none"}`} aria-current={y === year ? "page" : undefined}>
                <span className="lc-year-y">{y}</span>
                <span className="lc-year-n">{ix ? (status === "covered" ? `${fmtInt(races)} races` : status === "notPublished" ? (y >= 2026 ? "not yet published" : "no file in the release") : "no local contests") : "…"}</span>
              </RouteLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
