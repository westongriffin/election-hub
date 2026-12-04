import { useMemo } from "react";
import type { F2028Of } from "../lib/route";
import { DrillLink } from "../components/DrillLink";
import { fmtChance, fmtPct } from "../lib/format";
import { EV_TO_WIN } from "../lib/forecast/units";
import type { Rating, UnitCode } from "../lib/forecast/types";
import { useScenarioForecast, type ScenarioRun } from "../lib/f2028-odds/useScenarioForecast";
import {
  RATING_ORDER,
  encodePicks,
  favoredSide,
  parsePicks,
  pathSetup,
  ratingFromParam,
  ratingParam,
  snakeOrder,
  type Side,
} from "../lib/f2028-odds/analysis";
import { Frame, RatingChip, ScrollTable, SourceBlock, marginOf, replaceQuery, standardSources, subRef, unitRef, withParams } from "../components/f2028odds/common";
import { Snake } from "../components/f2028odds/Snake";
import { PathsSection } from "../components/f2028odds/Paths";
import { ratingFill, ratingText, shownRating } from "../components/forecast/colors";
import { sidesOf } from "../components/forecast/shared";

export type F2028EvProps = { route: F2028Of<"ev"> };

/**
 * #/2028/ev?side=&rating=&path=: electoral votes, the states behind each total, the snake chart and paths to 270.
 * side (D, R or T) and rating ("lean-d") filter the ranked list; path ("PA:D,GA:R") holds the path builder's choices.
 * The scenario (m, b, s, rN.., o) is the same query as #/2028.
 */
export default function F2028Ev({ route }: F2028EvProps) {
  const state = useScenarioForecast(route.q);
  return (
    <Frame
      title="Electoral votes and paths to 270"
      current="ev"
      state={state}
      intro={
        <p>
          Every state and district ordered from the Democrat's strongest to the Republican's strongest, sized by electoral votes and colored by rating,
          with the tipping point marked; then the ways each side can reach 270.
        </p>
      }
    >
      {(run) => <EvBody run={run} route={route} />}
    </Frame>
  );
}

function EvBody({ run, route }: { run: ScenarioRun; route: F2028Of<"ev"> }) {
  const { fc } = run;
  const sides = sidesOf(fc.matchup);
  const params = new URLSearchParams(route.q);
  const sideParam = (params.get("side") ?? "").toUpperCase();
  const side: Side | "T" | null = sideParam === "D" || sideParam === "R" || sideParam === "T" ? sideParam : null;
  const rating = ratingFromParam(params.get("rating"));
  const rows = useMemo(() => snakeOrder(fc.units), [fc]);
  const setup = useMemo(() => pathSetup(fc.units), [fc]);
  const allowed = useMemo(() => new Set(setup.competitive.map((u) => u.code)), [setup]);
  const picks = parsePicks(params.get("path"), allowed);
  const onPicks = (p: Record<UnitCode, Side>) => replaceQuery(route, withParams(route.q, { path: encodePicks(p, setup.competitive.map((u) => u.code)) || null }));
  const tipShare = run.fc.detail.summary.tipping;

  const shown = rows.filter((r) => (!side || favoredSide(r.unit) === side) && (!rating || shownRating(r.unit) === rating));
  const shownEv = shown.reduce((s, r) => s + r.unit.ev, 0);
  const filterQ = (patch: Record<string, string | null>) => withParams(route.q, patch);
  const sideName = (s: Side | "T") => (s === "T" ? "Tossup picks" : `${sides[s].short}'s side`);
  const leader: Side | null = fc.ev.D >= EV_TO_WIN ? "D" : fc.ev.R >= EV_TO_WIN ? "R" : null;

  return (
    <>
      <section className="card f2o-card" aria-labelledby="f2o-totals-h">
        <h2 id="f2o-totals-h">Electoral votes by favorite</h2>
        <div className="f2o-totals tabular">
          <DrillLink to={subRef("ev", filterQ({ side: "D", rating: null }))} className="f2o-total f2o-d">
            <span className="f2o-total-n">{fc.ev.D}</span> <span className="f2o-total-l">{sides.D.short}</span>
          </DrillLink>
          {fc.ev.T ? (
            <DrillLink to={subRef("ev", filterQ({ side: "T", rating: null }))} className="f2o-total">
              <span className="f2o-total-n">{fc.ev.T}</span> <span className="f2o-total-l">Tossup picks</span>
            </DrillLink>
          ) : null}
          <DrillLink to={subRef("ev", filterQ({ side: "R", rating: null }))} className="f2o-total f2o-r">
            <span className="f2o-total-n">{fc.ev.R}</span> <span className="f2o-total-l">{sides.R.short}</span>
          </DrillLink>
        </div>
        <p className="small">
          270 to win. Each unit counts for the side its mean favors (your Likely and Lean picks count for their party, Tossup picks for neither).{" "}
          {leader ? (
            <>
              {sides[leader].short} reaches 270 here; the tipping point, the unit that delivers the 270th vote, is{" "}
              {fc.tippingPoint ? <DrillLink to={unitRef(fc.tippingPoint)}>{fc.units.find((u) => u.code === fc.tippingPoint)?.name}</DrillLink> : "a Tossup pick"}.
            </>
          ) : (
            "Neither side reaches 270 on favorites alone."
          )}{" "}
          Across the simulations {sides.D.short} wins <DrillLink to={subRef("odds")}>{fmtChance(fc.sims.pDwin)}</DrillLink>, {sides.R.short}{" "}
          <DrillLink to={subRef("odds")}>{fmtChance(fc.sims.pRwin)}</DrillLink>
          {fc.sims.pTie ? (
            <>
              , and <DrillLink to={subRef("odds")}>{fmtChance(fc.sims.pTie)}</DrillLink> end 269–269
            </>
          ) : null}
          .
        </p>
        <ul className="f2o-legend f2o-rating-legend" aria-label="Electoral votes by rating">
          {RATING_ORDER.map((r: Rating) => (
            <li key={r}>
              <DrillLink to={subRef("ev", filterQ({ rating: ratingParam(r), side: null }))} className="f2o-legend-link">
                <span className="f2o-swatch" style={{ background: ratingFill(r) }} aria-hidden="true" />
                {r} <span className="tabular">{fc.evByRating[r]}</span>
              </DrillLink>
            </li>
          ))}
        </ul>
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-snake-h">
        <h2 id="f2o-snake-h">The snake</h2>
        <p className="muted small">
          Read from {sides.D.short}'s strongest to {sides.R.short}'s strongest. The mark at 269 splits the line in half; the outlined unit is the tipping
          point. Striped units are your picks. Each unit opens its page.
        </p>
        <Snake
          rows={rows}
          sides={sides}
          q={route.q}
          tipping={fc.tippingPoint}
          label={`Snake chart: ${rows.length} states and districts ordered by margin from ${sides.D.short}'s strongest to ${sides.R.short}'s strongest`}
        />
      </section>

      <section className="card f2o-card" aria-labelledby="f2o-list-h">
        <h2 id="f2o-list-h">Ranked list</h2>
        <nav className="f2o-filters" aria-label="Filter the list">
          <span className="f2o-filters-l">Show:</span>
          <FilterLink to={filterQ({ side: null, rating: null })} on={!side && !rating}>
            All {rows.length}
          </FilterLink>
          {(["D", "R"] as const).map((s) => (
            <FilterLink key={s} to={filterQ({ side: s, rating: null })} on={side === s}>
              {sideName(s)} ({fc.ev[s]} EV)
            </FilterLink>
          ))}
          {fc.ev.T ? (
            <FilterLink to={filterQ({ side: "T", rating: null })} on={side === "T"}>
              Tossup picks ({fc.ev.T} EV)
            </FilterLink>
          ) : null}
          {rating ? (
            <FilterLink to={filterQ({ rating: ratingParam(rating), side: null })} on>
              {rating}
            </FilterLink>
          ) : null}
        </nav>
        <p className="small" role="status">
          {side || rating ? (
            <>
              {shown.length} {shown.length === 1 ? "unit" : "units"} {side ? `on ${sideName(side)}` : `rated ${rating}`}, adding up to{" "}
              <strong className="tabular">{shownEv}</strong> electoral votes.
            </>
          ) : (
            <>All {rows.length} units, 538 electoral votes.</>
          )}
        </p>
        <ScrollTable label="States and districts ranked by margin">
          <table className="f2o-tbl">
            <thead>
              <tr>
                <th scope="col">No. and state or district</th>
                <th scope="col" className="num">
                  EV
                </th>
                <th scope="col">Rating</th>
                <th scope="col" className="num">
                  Margin
                </th>
                <th scope="col" className="num">
                  {sides.D.short} chance
                </th>
                <th scope="col" className="num">
                  EV from {sides.D.short}'s end
                </th>
                <th scope="col" className="num">
                  EV from {sides.R.short}'s end
                </th>
                <th scope="col" className="num">
                  Tipping point in
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const u = r.unit;
                const tip = u.code === fc.tippingPoint;
                const sr = shownRating(u);
                return (
                  <tr key={u.code} className={tip ? "is-tip" : undefined}>
                    <th scope="row">
                      <span className="f2o-rank" aria-hidden="true">
                        {r.rank}
                      </span>
                      <DrillLink to={unitRef(u.code)} aria-label={`${r.rank}. ${u.name}`}>
                        {u.name}
                      </DrillLink>
                      {tip ? <span className="f2o-tag">Tipping point</span> : null}
                    </th>
                    <td className="num">
                      <DrillLink to={unitRef(u.code)}>{u.ev}</DrillLink>
                    </td>
                    <td>
                      <RatingChip u={u} to={subRef("ev", filterQ({ rating: ratingParam(sr), side: null }))} />
                    </td>
                    <td className="num">
                      <DrillLink to={unitRef(u.code)}>{marginOf(u.margin, sides)}</DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={unitRef(u.code)}>{fmtChance(u.pD)}</DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={unitRef(u.code)}>{r.cumD}</DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={unitRef(u.code)}>{r.cumR}</DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={subRef("odds")}>{fmtPct((tipShare[u.code] ?? 0) * 100)}</DrillLink>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
        <p className="muted small">
          "Tipping point in" is the share of simulations in which the unit delivers the winner's 270th vote. Chance colors:{" "}
          {RATING_ORDER.map((r, i) => (
            <span key={r}>
              {i ? ", " : ""}
              <span className="f2o-chip f2o-chip-mini" style={{ background: ratingFill(r), color: ratingText(r) }}>
                {r}
              </span>
            </span>
          ))}{" "}
          (Safe 95% or more, Likely 80%, Lean 60%).
        </p>
      </section>

      <PathsSection setup={setup} detail={fc.detail} sides={sides} picks={picks} onPicks={onPicks} />

      <SourceBlock entries={standardSources(run)} />
    </>
  );
}

function FilterLink({ to, on, children }: { to: string; on: boolean; children: React.ReactNode }) {
  return (
    <DrillLink to={subRef("ev", to)} className={`f2o-filter${on ? " is-on" : ""}`} aria-current={on ? "true" : undefined}>
      {children}
    </DrillLink>
  );
}
