import { useId } from "react";
import type { Race } from "../../lib/datafiles";
import { fmtInt } from "../../lib/format";
import { hrefFor, stateLabel } from "../../lib/links";
import { sortCands } from "../../lib/race-district/race";
import { DrillLink } from "../DrillLink";
import { CandName } from "./CandidateTable";
import { TableScroll } from "./TableScroll";

/** Tile-grid positions [column, row] for the 50 states and D.C. */
const TILES: Record<string, [number, number]> = {
  AK: [0, 0],
  ME: [11, 0],
  VT: [10, 1],
  NH: [11, 1],
  WA: [1, 2],
  ID: [2, 2],
  MT: [3, 2],
  ND: [4, 2],
  MN: [5, 2],
  IL: [6, 2],
  WI: [7, 2],
  MI: [8, 2],
  NY: [9, 2],
  RI: [10, 2],
  MA: [11, 2],
  OR: [1, 3],
  NV: [2, 3],
  WY: [3, 3],
  SD: [4, 3],
  IA: [5, 3],
  IN: [6, 3],
  OH: [7, 3],
  PA: [8, 3],
  NJ: [9, 3],
  CT: [10, 3],
  CA: [1, 4],
  UT: [2, 4],
  CO: [3, 4],
  NE: [4, 4],
  MO: [5, 4],
  KY: [6, 4],
  WV: [7, 4],
  VA: [8, 4],
  MD: [9, 4],
  DE: [10, 4],
  AZ: [2, 5],
  NM: [3, 5],
  KS: [4, 5],
  AR: [5, 5],
  TN: [6, 5],
  NC: [7, 5],
  SC: [8, 5],
  DC: [9, 5],
  OK: [4, 6],
  LA: [5, 6],
  MS: [6, 6],
  AL: [7, 6],
  GA: [8, 6],
  HI: [0, 7],
  TX: [4, 7],
  FL: [9, 7],
};

type Ev = { D: number; R: number; other?: number; note?: string };

const stateRace = (year: number, st: string) => ({ kind: "race" as const, id: `${year}-${st}-president` });

/** One state's electoral votes, for a state presidential race. */
export function StateEv({ race }: { race: Race }) {
  const ev = race.ev?.[race.state];
  if (!ev) return null;
  const people = sortCands(race.cands);
  const d = people.find((c) => c.party === "D");
  const r = people.find((c) => c.party === "R");
  const national = { kind: "race" as const, id: `${race.year}-US-president` };
  return (
    <p className="rc-ev-line">
      <span className="rc-ev-label">Electoral votes:</span> {d ? <CandName c={d} race={race} /> : "Democratic nominee"} <DrillLink to={national}>{fmtInt(ev.D)}</DrillLink>
      {" · "}
      {r ? <CandName c={r} race={race} /> : "Republican nominee"} <DrillLink to={national}>{fmtInt(ev.R)}</DrillLink>
      {ev.other ? (
        <>
          {" · "}other <DrillLink to={national}>{fmtInt(ev.other)}</DrillLink>
        </>
      ) : null}
      {ev.note ? <span className="rc-ev-note"> ({ev.note})</span> : null}
    </p>
  );
}

/** The national presidential race: electoral votes by state, as a tile map and a table. */
export function NationalEv({ race }: { race: Race }) {
  const headingId = useId();
  const ev = (race.ev ?? {}) as Record<string, Ev>;
  const states = Object.keys(ev).sort((a, b) => stateLabel(a).localeCompare(stateLabel(b)));
  if (!states.length) return null;
  const people = sortCands(race.cands);
  const d = people.find((c) => c.party === "D");
  const r = people.find((c) => c.party === "R");
  const tot = states.reduce((s, k) => ({ D: s.D + ev[k].D, R: s.R + ev[k].R, O: s.O + (ev[k].other ?? 0) }), { D: 0, R: 0, O: 0 });
  const anyOther = tot.O > 0;
  const tone = (e: Ev) => (e.D > e.R ? "D" : e.R > e.D ? "R" : "O");
  return (
    <section className="card rc-card" aria-labelledby={headingId}>
      <div className="rc-card-head">
        <h2 id={headingId}>Electoral votes by state</h2>
        <p className="rc-sub">
          {d ? <CandName c={d} race={race} /> : "Democratic"} <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{fmtInt(tot.D)}</DrillLink>
          {" · "}
          {r ? <CandName c={r} race={race} /> : "Republican"} <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{fmtInt(tot.R)}</DrillLink>
          {anyOther ? (
            <>
              {" · "}other <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{fmtInt(tot.O)}</DrillLink>
            </>
          ) : null}
          . 270 needed to win.
        </p>
      </div>
      <div className="rc-tiles" aria-hidden="true">
        <svg viewBox="0 0 12 8" focusable="false">
          {states.map((st) =>
            TILES[st] ? (
              <a key={st} href={hrefFor(stateRace(race.year, st))} tabIndex={-1}>
                <title>{`${stateLabel(st)}: ${ev[st].D} D, ${ev[st].R} R${ev[st].other ? `, ${ev[st].other} other` : ""}`}</title>
                <rect x={TILES[st][0] + 0.04} y={TILES[st][1] + 0.04} width="0.92" height="0.92" rx="0.12" className={`rc-tile rc-tile-${tone(ev[st])}`} />
                <text x={TILES[st][0] + 0.5} y={TILES[st][1] + 0.44} className="rc-tile-code">
                  {st}
                </text>
                <text x={TILES[st][0] + 0.5} y={TILES[st][1] + 0.76} className="rc-tile-ev">
                  {ev[st].D && ev[st].R ? `${ev[st].D}·${ev[st].R}` : ev[st].D + ev[st].R + (ev[st].other ?? 0)}
                </text>
              </a>
            ) : null,
          )}
        </svg>
      </div>
      <TableScroll labelledBy={headingId}>
        <table className="rc-table">
          <caption className="sr-only">Electoral votes by state</caption>
          <thead>
            <tr>
              <th scope="col">State</th>
              <th scope="col">{d ? `${d.name.split(/\s+/).slice(-1)[0]} (D)` : "Democratic"}</th>
              <th scope="col">{r ? `${r.name.split(/\s+/).slice(-1)[0]} (R)` : "Republican"}</th>
              {anyOther ? <th scope="col">Other</th> : null}
            </tr>
          </thead>
          <tbody>
            {states.map((st) => (
              <tr key={st}>
                <th scope="row">
                  <DrillLink to={stateRace(race.year, st)}>{stateLabel(st)}</DrillLink>
                  {ev[st].note ? <span className="rc-cell-sub">{ev[st].note}</span> : null}
                </th>
                <td className="rc-num">
                  {ev[st].D ? <DrillLink to={stateRace(race.year, st)}>{fmtInt(ev[st].D)}</DrillLink> : <span className="rc-dim">0</span>}
                </td>
                <td className="rc-num">
                  {ev[st].R ? <DrillLink to={stateRace(race.year, st)}>{fmtInt(ev[st].R)}</DrillLink> : <span className="rc-dim">0</span>}
                </td>
                {anyOther ? (
                  <td className="rc-num">
                    {ev[st].other ? <DrillLink to={stateRace(race.year, st)}>{fmtInt(ev[st].other)}</DrillLink> : <span className="rc-dim">0</span>}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}
