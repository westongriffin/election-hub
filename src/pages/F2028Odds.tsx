import { useMemo, useState, type ReactNode } from "react";
import type { F2028Of } from "../lib/route";
import type { DatumRef } from "../lib/links";
import { DrillLink } from "../components/DrillLink";
import { fmtChance, fmtInt, fmtPct } from "../lib/format";
import { LANDSLIDE_EV, RECOUNT_MARGIN } from "../lib/forecast/model";
import { UNIT_BY_CODE } from "../lib/forecast/units";
import { useScenarioForecast, type ScenarioRun } from "../lib/f2028-odds/useScenarioForecast";
import { evBands, recountOdds, voterPower } from "../lib/f2028-odds/analysis";
import { Frame, ScrollTable, SourceBlock, marginOf, standardSources, subRef, unitRef, withParams } from "../components/f2028odds/common";
import { Histogram } from "../components/f2028odds/Histogram";
import { sidesOf } from "../components/forecast/shared";

export type F2028OddsProps = { route: F2028Of<"odds"> };

/**
 * #/2028/odds: the distribution of simulated outcomes and scenario odds (landslides, 269-269 ties, popular-vote and
 * electoral-vote splits, recount-range finishes), tipping-point frequency and voter power per state, all from the
 * simulations of the scenario in the query (the same query as #/2028).
 */
export default function F2028Odds({ route }: F2028OddsProps) {
  const state = useScenarioForecast(route.q);
  return (
    <Frame
      title="Odds and scenarios"
      current="odds"
      state={state}
      intro={
        <p>
          How often each outcome happens in 10,000 simulated elections of this scenario: who wins, by how much, how often the electoral vote and the
          popular vote split, and which states decide it. Early and very uncertain: these describe the model, not a prediction.
        </p>
      }
    >
      {(run) => <OddsBody run={run} q={route.q} />}
    </Frame>
  );
}

function OddsCard({ label, value, to, note, tone }: { label: string; value: string; to: DatumRef; note: ReactNode; tone?: "d" | "r" }) {
  return (
    <li className={`f2o-odd${tone ? ` is-${tone}` : ""}`}>
      <span className="f2o-odd-label">{label}</span>
      <DrillLink to={to} className="f2o-odd-value tabular">
        {value}
      </DrillLink>
      <span className="f2o-odd-note">{note}</span>
    </li>
  );
}

function OddsBody({ run, q }: { run: ScenarioRun; q: string }) {
  const { fc } = run;
  const d = fc.detail;
  const sm = d.summary;
  const sides = sidesOf(fc.matchup);
  const [showAll, setShowAll] = useState(false);
  const recount1 = useMemo(() => recountOdds(d, 1), [d]);
  const power = useMemo(() => voterPower(sm.tipping, run.votes, (c) => !UNIT_BY_CODE[c]?.district), [sm, run.votes]);
  const tipRows = useMemo(
    () =>
      fc.units
        .map((u) => ({ u, tip: sm.tipping[u.code] ?? 0, vpi: power[u.code] }))
        .sort((a, b) => b.tip - a.tip || (b.vpi ?? 0) - (a.vpi ?? 0) || a.u.name.localeCompare(b.u.name)),
    [fc, sm, power],
  );
  const listed = showAll ? tipRows : tipRows.filter((r) => r.tip > 0).slice(0, 15);
  const bands = useMemo(() => evBands(fc.sims.histogram, 20), [fc]);
  // Popular vote by electoral-vote winner, from the per-simulation tallies.
  const grid = useMemo(() => {
    let dd = 0, dr = 0, rd = 0, rr = 0, tie = 0;
    for (let s = 0; s < d.n; s++) {
      const ev = d.ev[s];
      const pvD = d.popular[s] > 0;
      if (ev === 269) tie++;
      else if (ev >= 270) pvD ? dd++ : dr++;
      else pvD ? rd++ : rr++;
    }
    return { dd: dd / d.n, dr: dr / d.n, rd: rd / d.n, rr: rr / d.n, tie: tie / d.n };
  }, [d]);
  const evRef = (side: "D" | "R"): DatumRef => subRef("ev", withParams(q, { side, rating: null, path: null }));

  return (
    <>
      <section className="card f2o-card" aria-labelledby="f2o-odds-h">
        <h2 id="f2o-odds-h">Scenario odds</h2>
        <ul className="f2o-odds">
          <OddsCard label={`${sides.D.short} wins`} value={fmtChance(fc.sims.pDwin)} to={evRef("D")} note="270 or more electoral votes" tone="d" />
          <OddsCard label={`${sides.R.short} wins`} value={fmtChance(fc.sims.pRwin)} to={evRef("R")} note="270 or more electoral votes" tone="r" />
          <OddsCard label="269–269 tie" value={fmtChance(fc.sims.pTie)} to={subRef("ev")} note="Goes to the House, one vote per state delegation" />
          <OddsCard label={`${sides.D.short} landslide`} value={fmtChance(sm.pLandslideD)} to={evRef("D")} note={`${LANDSLIDE_EV} or more electoral votes`} tone="d" />
          <OddsCard label={`${sides.R.short} landslide`} value={fmtChance(sm.pLandslideR)} to={evRef("R")} note={`${LANDSLIDE_EV} or more electoral votes`} tone="r" />
          <OddsCard
            label={`${sides.D.short} wins, loses popular vote`}
            value={fmtChance(sm.pSplitD)}
            to={subRef("national")}
            note="Electoral College and popular vote split"
            tone="d"
          />
          <OddsCard
            label={`${sides.R.short} wins, loses popular vote`}
            value={fmtChance(sm.pSplitR)}
            to={subRef("national")}
            note="Electoral College and popular vote split"
            tone="r"
          />
          <OddsCard
            label="Recount range"
            value={fmtChance(sm.pRecount)}
            to={subRef("ev")}
            note={`The tipping-point state is decided by less than ${RECOUNT_MARGIN} points (${fmtChance(recount1)} within 1 point)`}
          />
          <OddsCard
            label={`${sides.D.short} wins popular vote`}
            value={fmtChance(sm.pPopularD)}
            to={subRef("national")}
            note={
              <>
                Average {marginOf(sm.popularMean, sides)}; middle 80% {marginOf(sm.popularP10, sides)} to {marginOf(sm.popularP90, sides)}
              </>
            }
            tone="d"
          />
        </ul>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-hist-h">
        <h2 id="f2o-hist-h">Every simulated outcome</h2>
        <p className="small">
          {sides.D.short} averages <DrillLink to={subRef("ev")}>{Math.round(fc.sims.meanD)}</DrillLink> electoral votes; 8 in 10 simulations fall between{" "}
          <DrillLink to={subRef("ev")}>{fc.sims.p10D}</DrillLink> and <DrillLink to={subRef("ev")}>{fc.sims.p90D}</DrillLink>. Move along the chart with the
          pointer or the arrow keys.
        </p>
        <Histogram
          histogram={fc.sims.histogram}
          p10={fc.sims.p10D}
          p90={fc.sims.p90D}
          mean={fc.sims.meanD}
          sides={sides}
          label={`Electoral votes for ${sides.D.short} across ${fmtInt(fc.sims.n)} simulations`}
        />
        <details className="f2o-details">
          <summary>The same as a table, in 20-vote bands</summary>
          <ScrollTable label="Share of simulations by electoral-vote band">
            <table className="f2o-tbl">
              <thead>
                <tr>
                  <th scope="col">{sides.D.short} electoral votes</th>
                  <th scope="col">{sides.R.short} electoral votes</th>
                  <th scope="col">Winner</th>
                  <th scope="col" className="num">
                    Share of simulations
                  </th>
                </tr>
              </thead>
              <tbody>
                {bands
                  .filter((b) => b.share > 0)
                  .map((b) => (
                    <tr key={b.lo}>
                      <th scope="row" className="tabular">
                        {b.lo === b.hi ? b.lo : `${b.lo}–${b.hi}`}
                      </th>
                      <td className="tabular">{b.lo === b.hi ? 538 - b.lo : `${538 - b.hi}–${538 - b.lo}`}</td>
                      <td>{b.winner === "D" ? sides.D.short : b.winner === "R" ? sides.R.short : "Tie"}</td>
                      <td className="num">
                        <DrillLink to={subRef("ev")}>{fmtPct(b.share * 100)}</DrillLink>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </ScrollTable>
        </details>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-split-h">
        <h2 id="f2o-split-h">Electoral vote and popular vote</h2>
        <p className="muted small">
          The simulated popular vote is the average of the state margins weighted by each state's 2024 two-party vote.
        </p>
        <ScrollTable label="Electoral-vote winner by popular-vote winner">
          <table className="f2o-tbl f2o-split">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Electoral-vote result</span>
                </th>
                <th scope="col">{sides.D.short} wins the popular vote</th>
                <th scope="col">{sides.R.short} wins the popular vote</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">{sides.D.short} reaches 270</th>
                <td className="num">
                  <DrillLink to={subRef("national")}>{fmtChance(grid.dd)}</DrillLink>
                </td>
                <td className="num is-split">
                  <DrillLink to={subRef("national")}>{fmtChance(grid.dr)}</DrillLink>
                </td>
              </tr>
              <tr>
                <th scope="row">{sides.R.short} reaches 270</th>
                <td className="num is-split">
                  <DrillLink to={subRef("national")}>{fmtChance(grid.rd)}</DrillLink>
                </td>
                <td className="num">
                  <DrillLink to={subRef("national")}>{fmtChance(grid.rr)}</DrillLink>
                </td>
              </tr>
              <tr>
                <th scope="row">269–269 tie</th>
                <td className="num" colSpan={2}>
                  <DrillLink to={subRef("ev")}>{fmtChance(grid.tie)}</DrillLink>
                </td>
              </tr>
            </tbody>
          </table>
        </ScrollTable>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-tip-h">
        <h2 id="f2o-tip-h">Which states decide it</h2>
        <p className="small">
          <strong>Tipping point</strong>: in each simulation, the state or district that delivers the winner's 270th electoral vote when the winner's units are
          lined up from strongest to weakest. <strong>Voter power</strong>: how likely one voter there is to decide the election, against the national
          average (1.0): the unit's share of tipping points divided by its share of the 2024 two-party vote. Maine's and Nebraska's districts are counted on
          their own.
        </p>
        <ScrollTable label="Tipping-point frequency and voter power by state">
          <table className="f2o-tbl">
            <thead>
              <tr>
                <th scope="col">State or district</th>
                <th scope="col" className="num">
                  EV
                </th>
                <th scope="col" className="num">
                  Tipping point in
                </th>
                <th scope="col" className="f2o-bar-col">
                  <span className="sr-only">Bar</span>
                </th>
                <th scope="col" className="num">
                  Voter power
                </th>
                <th scope="col" className="num">
                  {sides.D.short} chance
                </th>
              </tr>
            </thead>
            <tbody>
              {listed.map(({ u, tip, vpi }) => (
                <tr key={u.code}>
                  <th scope="row">
                    <DrillLink to={unitRef(u.code)}>{u.name}</DrillLink>
                  </th>
                  <td className="num">
                    <DrillLink to={unitRef(u.code)}>{u.ev}</DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={unitRef(u.code)}>{fmtPct(tip * 100)}</DrillLink>
                  </td>
                  <td className="f2o-bar-col" aria-hidden="true">
                    <span className="f2o-bar" style={{ width: `${Math.min(100, (tip / Math.max(1e-9, tipRows[0]?.tip ?? 1)) * 100)}%` }} />
                  </td>
                  <td className="num">
                    <DrillLink to={unitRef(u.code)}>{vpi == null ? "—" : `${vpi.toFixed(vpi >= 10 ? 0 : 1)}×`}</DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={unitRef(u.code)}>{fmtChance(u.pD)}</DrillLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
        <button type="button" className="eh-btn f2o-more" onClick={() => setShowAll((x) => !x)} aria-expanded={showAll}>
          {showAll ? "Show only the top 15" : `Show all ${tipRows.length} states and districts`}
        </button>
      </section>

      <SourceBlock entries={standardSources(run)} />
    </>
  );
}
