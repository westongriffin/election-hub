import { useMemo, type ReactNode } from "react";
import type { F2028Of } from "../lib/route";
import { nameSlug, stateLabel, unitLabel, type DatumRef } from "../lib/links";
import { DrillLink } from "../components/DrillLink";
import { fmtChance, fmtDate, fmtInt, fmtPct } from "../lib/format";
import { average, twoPartyMargin } from "../lib/forecast/model";
import type { Matchup, Poll, UnitProjection } from "../lib/forecast/types";
import { UNIT_BY_CODE } from "../lib/forecast/units";
import { useScenarioForecast, type ScenarioRun } from "../lib/f2028-odds/useScenarioForecast";
import { conditionalOdds, snakeOrder, voterPower } from "../lib/f2028-odds/analysis";
import { CandidateLink, Frame, RatingChip, ScrollTable, SourceBlock, marginOf, standardSources, subRef, unitRef, withParams, type Sides } from "../components/f2028odds/common";
import { Snake } from "../components/f2028odds/Snake";
import { sidesOf } from "../components/forecast/shared";
import { ratingParam } from "../lib/f2028-odds/analysis";
import { shownRating } from "../components/forecast/colors";

export type F2028StateProps = { route: F2028Of<"state"> };

/**
 * #/2028/state/<code>: one state or district (ME-2, NE-2): baseline, swing, poll blend, uncertainty, chance, rating and
 * polls, its place in the snake and how often it decides the election, with a link to its past results.
 * Data: the 2028 poll file and baselines; the scenario comes from the query, as on #/2028.
 */
export default function F2028State({ route }: F2028StateProps) {
  const state = useScenarioForecast(route.q);
  const unit = UNIT_BY_CODE[route.code];
  const st = route.code.split("-")[0];
  if (!unit) {
    return (
      <div className="app eh-page f2o-page">
        <h1>{route.code} is not a 2028 voting unit</h1>
        <div className="card f2o-card">
          <p>
            Electoral votes are awarded by the 50 states, the District of Columbia, and Maine's and Nebraska's congressional districts (ME-1, ME-2, NE-1,
            NE-2, NE-3). <DrillLink to={unitRef(st)}>Open {stateLabel(st)}</DrillLink> or <DrillLink to={subRef("ev")}>see every unit</DrillLink>.
          </p>
        </div>
      </div>
    );
  }
  return (
    <Frame
      title={`${unitLabel(route.code)} in the 2028 forecast`}
      current={null}
      state={state}
      intro={
        <p>
          How the model gets this {unit.district ? "district's" : "state's"} number, step by step, the polls behind it, where it sits in the{" "}
          <DrillLink to={subRef("ev")}>snake</DrillLink> and how often it decides the election.{" "}
          <DrillLink to={{ kind: "state", state: st, office: "president" }}>Past presidential results in {stateLabel(st)}</DrillLink>.
        </p>
      }
    >
      {(run) => <StateBody run={run} code={route.code} q={route.q} />}
    </Frame>
  );
}

const toward = (x: number, s: Sides) => (Math.abs(x) < 0.05 ? "none" : `${x > 0 ? s.D.short : s.R.short} +${Math.abs(x).toFixed(1)}`);

function Step({ label, value, children }: { label: ReactNode; value: ReactNode; children?: ReactNode }) {
  return (
    <li className="f2o-step">
      <div className="f2o-step-head">
        <span className="f2o-step-label">{label}</span>
        <span className="f2o-step-value tabular">{value}</span>
      </div>
      {children ? <div className="f2o-step-body small">{children}</div> : null}
    </li>
  );
}

function StateBody({ run, code, q }: { run: ScenarioRun; code: string; q: string }) {
  const { fc, file, asOf } = run;
  const sides = sidesOf(fc.matchup);
  const unit = UNIT_BY_CODE[code];
  const st = unit.state;
  const u = fc.units.find((x) => x.code === code) as UnitProjection;
  const steps = fc.detail.steps[code];
  const sm = fc.detail.summary;
  const rows = useMemo(() => snakeOrder(fc.units), [fc]);
  const ri = rows.findIndex((r) => r.unit.code === code);
  const row = rows[ri];
  const power = useMemo(() => voterPower(sm.tipping, run.votes, (c) => !UNIT_BY_CODE[c]?.district), [sm, run.votes]);
  const cond = useMemo(() => conditionalOdds(fc.detail, code), [fc, code]);
  const statePolls: Poll[] = fc.matchup.states?.[code] ?? [];
  const avg = useMemo(() => (statePolls.length ? average(statePolls, fc.matchup, asOf) : null), [statePolls, fc.matchup, asOf]);
  const others = file.matchups.filter((m) => m.key !== fc.matchup.key && (m.states?.[code]?.length ?? 0) > 0);
  const raceRef: DatumRef = unit.district
    ? { kind: "state", state: st, office: "president", year: 2024 }
    : { kind: "race", year: 2024, state: st, office: "president" };
  const raceRef2020: DatumRef = unit.district
    ? { kind: "state", state: st, office: "president", year: 2020 }
    : { kind: "race", year: 2020, state: st, office: "president" };
  const natRace = (y: number): DatumRef => ({ kind: "race", year: y, state: "US", office: "president" });
  const tip = sm.tipping[code] ?? 0;
  const vpi = power[code];
  const rating = shownRating(u);
  const ratingLink = subRef("ev", withParams(q, { rating: ratingParam(rating), side: null, path: null }));
  const prev = rows[ri - 1];
  const next = rows[ri + 1];
  const pickChance = u.override ? u.pD : null;

  return (
    <>
      <section className="card f2o-card" aria-labelledby="f2o-sum-h">
        <h2 id="f2o-sum-h" className="sr-only">
          Summary
        </h2>
        <dl className="f2o-tiles">
          <div className="f2o-tile">
            <dt>Electoral votes</dt>
            <dd className="tabular">
              <DrillLink to={subRef("ev")}>{u.ev}</DrillLink>
            </dd>
          </div>
          <div className="f2o-tile">
            <dt>Rating</dt>
            <dd>
              <RatingChip u={u} to={ratingLink} />
            </dd>
          </div>
          <div className="f2o-tile">
            <dt>Win chance</dt>
            <dd className="tabular">
              <DrillLink to={subRef("odds")}>
                <span className="f2o-d">
                  {sides.D.short} {fmtChance(u.pD)}
                </span>{" "}
                ·{" "}
                <span className="f2o-r">
                  {sides.R.short} {fmtChance(1 - u.pD)}
                </span>
              </DrillLink>
            </dd>
          </div>
          <div className="f2o-tile">
            <dt>Model margin</dt>
            <dd className="tabular">
              <DrillLink to={subRef("national")}>{marginOf(u.margin, sides)}</DrillLink>
              <span className="f2o-tile-sub">± {u.sd.toFixed(1)} (one standard deviation)</span>
            </dd>
          </div>
          <div className="f2o-tile">
            <dt>Decides the election in</dt>
            <dd className="tabular">
              <DrillLink to={subRef("odds")}>{fmtPct(tip * 100)}</DrillLink>
              <span className="f2o-tile-sub">of simulations (tipping point)</span>
            </dd>
          </div>
          <div className="f2o-tile">
            <dt>Voter power</dt>
            <dd className="tabular">
              <DrillLink to={subRef("odds")}>{vpi == null ? "—" : `${vpi.toFixed(vpi >= 10 ? 0 : 1)}×`}</DrillLink>
              <span className="f2o-tile-sub">the national average</span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-steps-h">
        <h2 id="f2o-steps-h">How the number is built</h2>
        <ol className="f2o-steps">
          {steps.base === "polls" ? (
            <>
              <Step label={<>2024 result</>} value={<DrillLink to={raceRef}>{marginOf(steps.baseline, sides)}</DrillLink>}>
                The two-party margin in 2024 (D minus R share of the Democratic and Republican vote).{" "}
                <DrillLink to={raceRef2020}>The 2020 result</DrillLink> is used only when you start from the 2020 map.
              </Step>
              <Step label="National swing since 2024" value={toward(steps.nationalSwing, sides)}>
                The national margin now, <DrillLink to={subRef("national")}>{marginOf(steps.baselineNational + steps.nationalSwing, sides)}</DrillLink>
                {steps.nationalShift ? <> (with your national shift of {toward(steps.nationalShift, sides)})</> : null}, minus the 2024 national margin,{" "}
                <DrillLink to={natRace(2024)}>{marginOf(steps.baselineNational, sides)}</DrillLink>. Every unit moves by the same amount.
              </Step>
              {steps.regionShift ? (
                <Step label={`Your ${unit.region} shift`} value={toward(steps.regionShift, sides)}>
                  Set on the <DrillLink to={subRef("main")}>forecast map</DrillLink>.
                </Step>
              ) : null}
              <Step label="Swing estimate" value={<DrillLink to={subRef("national")}>{marginOf(steps.swingMean, sides)}</DrillLink>}>
                {Math.abs(steps.swingMean - steps.baseline) < 0.05
                  ? `The 2024 result, ${marginOf(steps.baseline, sides)}, with no net swing.`
                  : `The 2024 result, ${marginOf(steps.baseline, sides)}, moved ${[steps.nationalSwing, steps.regionShift]
                      .filter((x) => Math.abs(x) >= 0.05)
                      .map((x) => toward(x, sides))
                      .join(" and ")}.`}
              </Step>
              {steps.statePolls ? (
                <Step label={`${steps.statePolls.polls} state poll${steps.statePolls.polls === 1 ? "" : "s"}`} value={marginOf(steps.statePolls.blended, sides)}>
                  Weighted average <strong>{marginOf(steps.statePolls.average, sides)}</strong>
                  {steps.statePolls.shifted !== steps.statePolls.average ? <> ({marginOf(steps.statePolls.shifted, sides)} with your shifts)</> : null}, total poll
                  weight W = {steps.statePolls.weightSum.toFixed(2)}. Blend weight w = W ÷ (W + 1.5) = {steps.statePolls.blend.toFixed(2)}, so the mean is{" "}
                  {fmtPct(steps.statePolls.blend * 100, 0)} polls and {fmtPct((1 - steps.statePolls.blend) * 100, 0)} swing estimate. The polls are listed below.
                </Step>
              ) : steps.stateAdjust != null ? (
                <Step label={`${stateLabel(st)}'s statewide polls`} value={toward(steps.stateAdjust, sides)}>
                  This district has no polls of its own, so it moves with <DrillLink to={unitRef(st)}>{stateLabel(st)}'s statewide polls</DrillLink>: their
                  blended mean minus their swing estimate.
                </Step>
              ) : (
                <Step label="State polls" value="none">
                  No poll of this matchup here yet, so the mean is the swing estimate.
                  {others.length ? " Polls of other matchups here are listed below; they do not count for this matchup." : ""}
                </Step>
              )}
            </>
          ) : (
            <>
              <Step label={`Starting map: ${steps.baselineYear} result`} value={<DrillLink to={steps.baselineYear === 2020 ? raceRef2020 : raceRef}>{marginOf(steps.baseline, sides)}</DrillLink>}>
                You chose to start from the {steps.baselineYear} result instead of the polls.
              </Step>
              {steps.nationalShift ? <Step label="Your national shift" value={toward(steps.nationalShift, sides)} /> : null}
              {steps.regionShift ? <Step label={`Your ${unit.region} shift`} value={toward(steps.regionShift, sides)} /> : null}
            </>
          )}
          <Step label="Model mean" value={<strong>{marginOf(steps.mean, sides)}</strong>} />
          <Step label="Uncertainty" value={`± ${steps.sd.toFixed(1)}`}>
            One standard deviation, {fc.daysToElection} days out: national {steps.sdParts.national.toFixed(1)}, {unit.region} {steps.sdParts.region.toFixed(1)}, state{" "}
            {steps.sdParts.state.toFixed(1)}
            {steps.sdParts.district ? `, district ${steps.sdParts.district.toFixed(1)}` : ""}, combined as √(sum of squares). The national and regional parts are
            shared with other states, so states move together in the <DrillLink to={subRef("odds")}>simulations</DrillLink>.
          </Step>
          <Step label="Chance" value={`${sides.D.short} ${fmtChance(steps.pModel)}`}>
            The share of a normal curve with that mean and spread above zero.
            {pickChance != null ? (
              <>
                {" "}
                <strong>Your pick, {rating}, sets it to {fmtChance(pickChance)}</strong>
                {u.pickMargin != null ? <> (simulated around {marginOf(u.pickMargin, sides)})</> : null}.
              </>
            ) : null}{" "}
            In the simulations {sides.D.short} carried it <DrillLink to={subRef("odds")}>{fmtChance(sm.simChance[code])}</DrillLink> of the time.
          </Step>
          <Step label="Rating" value={<RatingChip u={u} to={ratingLink} />}>
            Safe at 95% or more, Likely 80%, Lean 60%, otherwise Tossup.
          </Step>
        </ol>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-polls-h">
        <h2 id="f2o-polls-h">Polls here</h2>
        {statePolls.length ? (
          <PollTable polls={statePolls} matchup={fc.matchup} sides={sides} weights={avg?.weights ?? {}} label={`Polls of ${fc.matchup.label} in ${unit.name}`} />
        ) : (
          <p>
            No poll of <DrillLink to={subRef("national")}>{fc.matchup.label}</DrillLink> in {unitLabel(code)} yet.
          </p>
        )}
        {others.map((m) => (
          <div key={m.key} className="f2o-other">
            <h3 className="f2o-h3">
              <DrillLink to={subRef("main", withParams(q, { m: m.key }))}>{m.label}</DrillLink> (another matchup)
            </h3>
            <PollTable polls={m.states[code]} matchup={m} sides={sidesOf(m)} weights={average(m.states[code], m, asOf).weights} label={`Polls of ${m.label} in ${unit.name}`} />
          </div>
        ))}
        <p className="muted small">
          Weight: the poll's share of influence (recency with a 120-day half-life, sample size, likely or registered voters, and repeat polls from one
          pollster counting less). <DrillLink to={subRef("national")}>National polls</DrillLink>.
        </p>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-place-h">
        <h2 id="f2o-place-h">Place in the snake</h2>
        <p>
          No. <DrillLink to={subRef("ev")}>{row.rank}</DrillLink> of {rows.length} from {sides.D.short}'s strongest. Counting from {sides.D.short}'s end it
          brings {sides.D.short} to <DrillLink to={subRef("ev")}>{row.cumD}</DrillLink> electoral votes; counting from {sides.R.short}'s end, {sides.R.short} to{" "}
          <DrillLink to={subRef("ev")}>{row.cumR}</DrillLink>.
          {fc.tippingPoint === code ? <strong> It is the model's tipping point in this scenario.</strong> : null}
        </p>
        <p className="f2o-neighbors">
          {prev ? (
            <span>
              Stronger for <CandidateLink c={sides.D} short />: <DrillLink to={unitRef(prev.unit.code)}>{prev.unit.name}</DrillLink> (
              <DrillLink to={unitRef(prev.unit.code)}>{marginOf(prev.unit.margin, sides)}</DrillLink>)
            </span>
          ) : null}
          {next ? (
            <span>
              Stronger for <CandidateLink c={sides.R} short />: <DrillLink to={unitRef(next.unit.code)}>{next.unit.name}</DrillLink> (
              <DrillLink to={unitRef(next.unit.code)}>{marginOf(next.unit.margin, sides)}</DrillLink>)
            </span>
          ) : null}
        </p>
        <Snake rows={rows} sides={sides} q={q} tipping={fc.tippingPoint} highlight={code} label={`Snake chart with ${unit.name} marked`} />
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-cond-h">
        <h2 id="f2o-cond-h">If it goes one way or the other</h2>
        <ul className="f2o-cond">
          <li>
            In the <DrillLink to={subRef("odds")}>{fmtInt(cond.nD)}</DrillLink> simulations where <CandidateLink c={sides.D} short /> carries {unitLabel(code)},{" "}
            <CandidateLink c={sides.D} short /> wins the election{" "}
            <DrillLink to={subRef("odds")}>{cond.ifD == null ? "— (too few simulations)" : fmtChance(cond.ifD)}</DrillLink>.
          </li>
          <li>
            In the <DrillLink to={subRef("odds")}>{fmtInt(cond.nR)}</DrillLink> where <CandidateLink c={sides.R} short /> carries it, <CandidateLink c={sides.D} short /> wins{" "}
            <DrillLink to={subRef("odds")}>{cond.ifR == null ? "— (too few simulations)" : fmtChance(cond.ifR)}</DrillLink>.
          </li>
        </ul>
        <p className="small">
          <DrillLink to={{ kind: "state", state: st, office: "president" }}>Every presidential result in {stateLabel(st)}</DrillLink>
          {unit.district ? " (statewide; the district results are in the baseline above)" : ""}.
        </p>
      </section>

      <SourceBlock entries={standardSources(run)} />
    </>
  );
}

function PollTable({ polls, matchup, sides, weights, label }: { polls: Poll[]; matchup: Matchup; sides: Sides; weights: Record<string, number>; label: string }) {
  const total = Object.values(weights).reduce((s, w) => s + w, 0);
  const sorted = [...polls].sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
  const cands = matchup.candidates;
  return (
    <ScrollTable label={label}>
      <table className="f2o-tbl">
        <thead>
          <tr>
            <th scope="col">Dates</th>
            <th scope="col">Pollster</th>
            <th scope="col" className="num">
              Sample
            </th>
            {cands.map((c) => (
              <th scope="col" className="num" key={c.name}>
                {c.short}
              </th>
            ))}
            <th scope="col" className="num">
              Two-party margin
            </th>
            <th scope="col" className="num">
              Weight
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((p) => {
            const pollRef: DatumRef = { kind: "poll", id: p.id };
            const m = twoPartyMargin(p, sides.D.name, sides.R.name);
            const w = weights[p.id] ?? 0;
            return (
              <tr key={p.id}>
                <th scope="row">
                  <DrillLink to={pollRef}>{p.start === p.end ? fmtDate(p.end) : `${fmtDate(p.start)} – ${fmtDate(p.end)}`}</DrillLink>
                </th>
                <td>
                  <DrillLink to={{ kind: "pollster", slug: nameSlug(p.pollster) }}>{p.pollster}</DrillLink>
                  {p.via ? <span className="muted small"> via {p.via}</span> : null}
                </td>
                <td className="num">
                  <DrillLink to={pollRef}>
                    {p.sample ? fmtInt(p.sample) : "—"}
                    {p.population ? ` ${p.population}` : ""}
                  </DrillLink>
                </td>
                {cands.map((c) => {
                  const r = p.results.find((x) => x.name === c.name) ?? p.results.find((x) => x.party === c.party);
                  return (
                    <td className="num" key={c.name}>
                      <DrillLink to={pollRef}>{r ? fmtPct(r.pct, 0) : "—"}</DrillLink>
                    </td>
                  );
                })}
                <td className="num">
                  <DrillLink to={pollRef}>{marginOf(m, sides)}</DrillLink>
                </td>
                <td className="num">
                  <DrillLink to={pollRef}>{total > 0 ? fmtPct((w / total) * 100, 0) : "—"}</DrillLink>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}
