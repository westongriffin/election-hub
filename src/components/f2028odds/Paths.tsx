// "Paths to 270": the competitive units, how many ways they can fall for each side, the most common outcomes in
// the simulations, and a path builder (assign competitive units to a side, see who can still win).
import { Fragment, useMemo } from "react";
import { fmtChance, fmtInt, fmtPct } from "../../lib/format";
import { EV_TO_WIN } from "../../lib/forecast/units";
import type { ForecastDetail } from "../../lib/forecast/model";
import type { UnitCode } from "../../lib/forecast/types";
import { buildPath, countPaths, likelyPaths, MIN_MATCHING_SIMS, type PathSetup, type Side } from "../../lib/f2028-odds/analysis";
import { DrillLink } from "../DrillLink";
import { CandidateLink, subRef, unitRef, type Sides } from "./common";

type Props = {
  setup: PathSetup;
  detail: ForecastDetail;
  sides: Sides;
  picks: Record<UnitCode, Side>;
  onPicks: (p: Record<UnitCode, Side>) => void;
};

const pctOf = (x: number, total: number) => (total > 0 ? fmtPct((x / total) * 100) : "—");

function UnitList({ codes, setup }: { codes: UnitCode[]; setup: PathSetup }) {
  if (!codes.length) return <span className="muted">none</span>;
  const byCode = new Map(setup.competitive.map((u) => [u.code, u]));
  return (
    <>
      {codes.map((c, i) => (
        <Fragment key={c}>
          {i > 0 ? ", " : null}
          <DrillLink to={unitRef(c)} aria-label={byCode.get(c)?.name ?? c}>
            {c}
          </DrillLink>
        </Fragment>
      ))}
    </>
  );
}

export function PathsSection({ setup, detail, sides, picks, onPicks }: Props) {
  const k = setup.competitive.length;
  const compEv = setup.competitive.reduce((s, u) => s + u.ev, 0);
  const all = useMemo(() => countPaths(setup.safeD, setup.competitive.map((u) => u.ev)), [setup]);
  const paths = useMemo(() => likelyPaths(detail, setup, 8), [detail, setup]);
  const needD = Math.max(0, EV_TO_WIN - setup.safeD);
  const needR = Math.max(0, EV_TO_WIN - setup.safeR);
  const pDwin = useMemo(() => {
    let c = 0;
    for (let i = 0; i < detail.n; i++) if (detail.ev[i] >= EV_TO_WIN) c++;
    return detail.n ? c / detail.n : 0;
  }, [detail]);
  const name = (s: Side | "tie") => (s === "tie" ? "269–269 tie" : sides[s].short);

  return (
    <section className="card f2o-card" aria-labelledby="f2o-paths-h">
      <h2 id="f2o-paths-h">Paths to 270</h2>
      {k === 0 ? (
        <p>
          No state or district is competitive in this scenario (every Democratic chance is under 5% or over 95%), so the result is all but set:{" "}
          <DrillLink to={subRef("ev")}>{setup.safeD >= EV_TO_WIN ? sides.D.short : sides.R.short}</DrillLink> wins.
        </p>
      ) : (
        <>
          <p>
            <DrillLink to={subRef("ev")}>{k} states and districts</DrillLink> are competitive here (a Democratic chance between 5% and 95%), with {compEv}{" "}
            electoral votes between them. Outside them, {sides.D.short} is all but sure of{" "}
            <DrillLink to={subRef("ev")}>{setup.safeD}</DrillLink> and {sides.R.short} of <DrillLink to={subRef("ev")}>{setup.safeR}</DrillLink>, so{" "}
            {sides.D.short} needs {needD} more and {sides.R.short} needs {needR} more.
          </p>
          <p>
            They can fall {fmtInt(all.total)} ways. Counting every way once, as if each were equally likely,{" "}
            <DrillLink to={subRef("odds")}>
              {fmtInt(all.D)} ({pctOf(all.D, all.total)})
            </DrillLink>{" "}
            give {sides.D.short} 270 or more,{" "}
            <DrillLink to={subRef("odds")}>
              {fmtInt(all.R)} ({pctOf(all.R, all.total)})
            </DrillLink>{" "}
            give {sides.R.short} 270 or more and <DrillLink to={subRef("odds")}>{fmtInt(all.tie)}</DrillLink> end 269–269. The simulations weigh each way by how
            likely it is, and give {sides.D.short} <DrillLink to={subRef("odds")}>{fmtChance(pDwin)}</DrillLink>.
          </p>
          <ul className="f2o-comp" aria-label="Competitive states and districts, closest first">
            {setup.competitive.map((u) => (
              <li key={u.code}>
                <DrillLink to={unitRef(u.code)}>
                  <span className="f2o-comp-code">{u.code}</span> <span className="f2o-comp-ev">{u.ev} EV</span>{" "}
                  <span className="f2o-comp-p">
                    {sides.D.short} {fmtChance(u.pD)}
                  </span>
                </DrillLink>
              </li>
            ))}
          </ul>

          <h3 className="f2o-h3">The most common outcomes in the simulations</h3>
          <p className="muted small">
            How the competitive units fell in each of the {fmtInt(detail.n)} simulated elections, grouped; every other unit goes to its favorite.
          </p>
          <ol className="f2o-outcomes">
            {paths.map((p, i) => {
              const dCodes = setup.competitive.filter((u) => p.carried[u.code] === "D").map((u) => u.code);
              const rCodes = setup.competitive.filter((u) => p.carried[u.code] === "R").map((u) => u.code);
              return (
                <li key={i} className="f2o-outcome">
                  <div className="f2o-outcome-head">
                    <span className="f2o-outcome-n">No. {i + 1}</span>
                    <DrillLink to={subRef("odds")} className="tabular">
                      {fmtPct(p.share * 100, 1)} of simulations
                    </DrillLink>
                    <DrillLink to={subRef("ev")} className={`f2o-outcome-win ${p.winner === "D" ? "f2o-d" : p.winner === "R" ? "f2o-r" : ""}`}>
                      {p.winner === "tie" ? "269–269 tie" : `${name(p.winner)} wins ${p.winner === "D" ? p.evD : 538 - p.evD}–${p.winner === "D" ? 538 - p.evD : p.evD}`}
                    </DrillLink>
                  </div>
                  <dl className="f2o-outcome-body">
                    <dt>{sides.D.short} carries</dt>
                    <dd>
                      <UnitList codes={dCodes} setup={setup} />
                    </dd>
                    <dt>{sides.R.short} carries</dt>
                    <dd>
                      <UnitList codes={rCodes} setup={setup} />
                    </dd>
                  </dl>
                </li>
              );
            })}
          </ol>

          <PathBuilder setup={setup} detail={detail} sides={sides} picks={picks} onPicks={onPicks} />
        </>
      )}
    </section>
  );
}

function PathBuilder({ setup, detail, sides, picks, onPicks }: Props) {
  const units = setup.competitive;
  const res = useMemo(() => buildPath(detail, setup, picks), [detail, setup, picks]);
  const set = (code: UnitCode, side: Side | null) => {
    const next = { ...picks };
    if (side) next[code] = side;
    else delete next[code];
    onPicks(next);
  };
  const fillFavorites = () => {
    const next: Record<UnitCode, Side> = {};
    for (const u of units) next[u.code] = u.pD >= 0.5 ? "D" : "R";
    onPicks(next);
  };
  const assigned = Object.keys(picks).length;
  const total = res.evD + res.evR + res.open;
  const w = (ev: number) => `${(ev / total) * 100}%`;

  let status: string;
  if (res.clinched) status = `${sides[res.clinched].short} has ${res.clinched === "D" ? res.evD : res.evR} electoral votes: 270 reached, whatever happens elsewhere.`;
  else if (res.open === 0) status = res.evD === 269 ? "All assigned: a 269–269 tie." : "All assigned.";
  else
    status = `Neither side has 270 yet. The ${res.open} open electoral votes can fall ${fmtInt(res.counts.total)} ways: ${fmtInt(res.counts.D)} give ${sides.D.short} 270, ${fmtInt(res.counts.R)} give ${sides.R.short} 270, ${fmtInt(res.counts.tie)} end 269–269.`;
  let sims: string;
  if (assigned === 0) sims = `With nothing assigned, ${sides.D.short} wins ${fmtChance(res.pD)} of all simulations.`;
  else if (res.pD == null)
    sims = `Only ${fmtInt(res.matching)} of the ${fmtInt(detail.n)} simulations went this way (fewer than ${MIN_MATCHING_SIMS}), too few to give a chance.`;
  else
    sims = `${fmtInt(res.matching)} of the ${fmtInt(detail.n)} simulations (${fmtPct((res.matching / detail.n) * 100)}) went this way in the assigned states; ${sides.D.short} wins ${fmtChance(res.pD)} of them, ${sides.R.short} ${fmtChance(res.pR)}${res.pTie ? `, tie ${fmtChance(res.pTie)}` : ""}.`;

  return (
    <div className="f2o-builder" aria-labelledby="f2o-builder-h">
      <h3 className="f2o-h3" id="f2o-builder-h">
        Build a path
      </h3>
      <p className="muted small">
        Give each competitive state or district to a side. Units outside the list stay with their favorite. Your choices are kept in the address, so
        the link shares them.
      </p>
      <div className="f2o-tally" aria-hidden="true">
        <span className="f2o-tally-d" style={{ width: w(res.evD) }} />
        <span className="f2o-tally-open" style={{ width: w(res.open) }} />
        <span className="f2o-tally-r" style={{ width: w(res.evR) }} />
        <span className="f2o-tally-mark" />
      </div>
      <p className="f2o-tally-text tabular">
        <span className="f2o-d">
          {sides.D.short} <DrillLink to={subRef("ev")}>{res.evD}</DrillLink>
        </span>{" "}
        · open {res.open} ·{" "}
        <span className="f2o-r">
          {sides.R.short} <DrillLink to={subRef("ev")}>{res.evR}</DrillLink>
        </span>
      </p>
      <div role="status" aria-live="polite" className="f2o-builder-status">
        <p>
          <strong>{status}</strong>
        </p>
        <p>
          {sims} <DrillLink to={subRef("odds")}>All the odds</DrillLink>
        </p>
      </div>
      <div className="f2o-builder-actions">
        <button type="button" className="eh-btn" onClick={fillFavorites}>
          Give each to its favorite
        </button>
        <button type="button" className="eh-btn" onClick={() => onPicks({})} disabled={assigned === 0}>
          Clear
        </button>
      </div>
      <ul className="f2o-builder-list">
        {units.map((u) => {
          const v = picks[u.code] ?? "";
          const id = `f2o-b-${u.code}`;
          return (
            <li key={u.code} className="f2o-builder-row">
              <div className="f2o-builder-name" id={`${id}-l`}>
                <DrillLink to={unitRef(u.code)}>{u.name}</DrillLink>{" "}
                <span className="muted small tabular">
                  <DrillLink to={subRef("ev")}>{u.ev} EV</DrillLink> · <CandidateLink c={sides.D} short />{" "}
                  <DrillLink to={unitRef(u.code)}>{fmtChance(u.pD)}</DrillLink>
                </span>
              </div>
              <div className="f2o-seg3" role="radiogroup" aria-labelledby={`${id}-l`}>
                {(
                  [
                    ["D", sides.D.short],
                    ["", "Open"],
                    ["R", sides.R.short],
                  ] as const
                ).map(([side, label]) => (
                  <label key={side || "open"} className={`f2o-seg3-opt${v === side ? " is-on" : ""}${side ? ` is-${side.toLowerCase()}` : ""}`}>
                    <input type="radio" name={id} value={side} checked={v === side} onChange={() => set(u.code, side || null)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
