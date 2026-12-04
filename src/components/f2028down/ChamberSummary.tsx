import type { MouseEvent } from "react";
import { DrillLink } from "../DrillLink";
import { fmtChance, fmtInt } from "../../lib/format";
import { filterParam, patchQuery, FILTER_PARAM, RATINGS, ratingCounts, type ChamberOdds, type ChamberRules, type DbChamber, type Rating, type SeatProjection } from "../../lib/downballot/model";
import { onFillClass, ratingFill } from "./shared";

type Props = {
  chamber: DbChamber;
  seats: SeatProjection[];
  rules: ChamberRules;
  odds: ChamberOdds;
  /** The current 2028 query (for links that filter the seat table). */
  q: string;
  /** Scroll to the seat table after a filter link. */
  onJumpTable: () => void;
};

const NOUN: Record<DbChamber, { one: string; many: string }> = {
  senate: { one: "seat", many: "seats" },
  governor: { one: "governorship", many: "governorships" },
  house: { one: "seat", many: "seats" },
};

/**
 * The chamber count: seats not up (holdovers) plus the seats up by rating, the majority line, and the chance each party
 * controls the chamber. Every number links: holdovers to the 2026 balance of power, rating counts and chances to the
 * seat table filtered to those seats, party totals to the party's record in that office.
 */
export function ChamberSummary({ chamber, seats, rules, odds, q, onJumpTable }: Props) {
  const counts = ratingCounts(seats);
  const favD = counts["Safe D"] + counts["Likely D"] + counts["Lean D"];
  const favR = counts["Safe R"] + counts["Likely R"] + counts["Lean R"];
  const holdDem = rules.holdD + rules.holdI;
  const totD = holdDem + favD;
  const totR = rules.holdR + favR;
  const toss = counts.Tossup;
  const noun = NOUN[chamber];
  const filterTo = (f: string) => ({ kind: "f2028" as const, sub: chamber, q: patchQuery(q, { [FILTER_PARAM]: f }) });
  const jump = (e: MouseEvent) => {
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) window.setTimeout(onJumpTable, 0);
  };
  const pct = (n: number) => `${(100 * n) / rules.total}%`;
  const half = rules.total / 2;
  const controlLabel =
    chamber === "senate"
      ? `${rules.majority} for a majority; at 50–50 the vice president breaks ties`
      : chamber === "house"
        ? `${rules.majority} for a majority`
        : `${rules.majority} for a majority of governorships`;

  const segs: { key: string; n: number; fill: string; label: string }[] = [
    { key: "holdD", n: holdDem, fill: "var(--db-hold-D)", label: "Democratic, not up" },
    ...RATINGS.map((r) => ({ key: r, n: counts[r], fill: ratingFill(r), label: r })),
    { key: "holdR", n: rules.holdR, fill: "var(--db-hold-R)", label: "Republican, not up" },
  ].filter((s) => s.n > 0);

  return (
    <section className="card db-card db-summary" aria-labelledby="db-summary-h">
      <h2 id="db-summary-h" className="db-h2">
        {chamber === "senate" ? "Senate control" : chamber === "house" ? "House control" : "Governorships"}
      </h2>
      <div className="db-totals">
        <div className="db-total D">
          <DrillLink to={{ kind: "party", party: "D", office: chamber }} className="db-total-n">
            {fmtInt(totD)}
          </DrillLink>
          <span className="db-total-l">
            Democrats{chamber === "senate" && rules.holdI ? <span className="muted"> (incl. {rules.holdI} independents)</span> : null}
          </span>
        </div>
        <div className="db-total T">
          <DrillLink to={filterTo("tossup")} onClick={jump} className="db-total-n">
            {fmtInt(toss)}
          </DrillLink>
          <span className="db-total-l">Tossup</span>
        </div>
        <div className="db-total R">
          <DrillLink to={{ kind: "party", party: "R", office: chamber }} className="db-total-n">
            {fmtInt(totR)}
          </DrillLink>
          <span className="db-total-l">Republicans</span>
        </div>
      </div>

      <div className="db-bar" aria-hidden="true">
        {segs.map((s) => (
          <span key={s.key} className={`db-bar-seg${s.key.startsWith("hold") ? " hold" : ""}`} style={{ width: pct(s.n), backgroundColor: s.fill }} title={`${s.label}: ${s.n}`} />
        ))}
        <span className="db-bar-line" style={{ left: pct(chamber === "senate" ? half : rules.majority - 0.5) }} />
      </div>
      <p className="db-bar-note small">
        <span className="db-bar-tick" aria-hidden="true" /> {controlLabel}
      </p>

      <ul className="db-legend" aria-label={`${noun.many[0].toUpperCase()}${noun.many.slice(1)} by rating`}>
        {rules.holdD + rules.holdI > 0 ? (
          <li>
            <span className="db-swatch hold" style={{ backgroundColor: "var(--db-hold-D)" }} aria-hidden="true" />
            <DrillLink to={{ kind: "balance", year: 2026, chamber, party: "D" }}>
              {fmtInt(rules.holdD)} Democratic{rules.holdI ? ` + ${rules.holdI} independent` : ""}
            </DrillLink>{" "}
            <span className="muted">not up</span>
          </li>
        ) : null}
        {RATINGS.map((r: Rating) => (
          <li key={r}>
            <span className={`db-swatch ${onFillClass(r)}`} style={{ background: ratingFill(r) }} aria-hidden="true" />
            <DrillLink to={filterTo(filterParam(r))} onClick={jump}>
              {fmtInt(counts[r])} {r}
            </DrillLink>
          </li>
        ))}
        {rules.holdR > 0 ? (
          <li>
            <span className="db-swatch hold" style={{ backgroundColor: "var(--db-hold-R)" }} aria-hidden="true" />
            <DrillLink to={{ kind: "balance", year: 2026, chamber, party: "R" }}>{fmtInt(rules.holdR)} Republican</DrillLink>{" "}
            <span className="muted">not up</span>
          </li>
        ) : null}
      </ul>

      <dl className="db-odds">
        <div>
          <dt>Chance Democrats {chamber === "governor" ? `hold ${rules.majority}+` : "win control"}</dt>
          <dd className="D">
            <DrillLink to={filterTo("close")} onClick={jump}>
              {fmtChance(odds.pD)}
            </DrillLink>
          </dd>
        </div>
        {odds.pTie > 0.0005 || chamber === "senate" ? (
          <div>
            <dt>{chamber === "senate" ? "50–50 split (vice president decides)" : `${half}–${half} split`}</dt>
            <dd>
              <DrillLink to={filterTo("close")} onClick={jump}>
                {fmtChance(odds.pTie)}
              </DrillLink>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Chance Republicans {chamber === "governor" ? `hold ${rules.majority}+` : "win control"}</dt>
          <dd className="R">
            <DrillLink to={filterTo("close")} onClick={jump}>
              {fmtChance(odds.pR)}
            </DrillLink>
          </dd>
        </div>
        <div>
          <dt>Democratic {noun.many}, average (80% range)</dt>
          <dd>
            <DrillLink to={filterTo("close")} onClick={jump}>
              {odds.meanD.toFixed(1)} ({odds.range[0]}–{odds.range[1]})
            </DrillLink>
          </dd>
        </div>
      </dl>
      {chamber === "senate" ? (
        <p className="small muted">
          At 50–50 the vice president elected in 2028 breaks ties: see the <DrillLink to={{ kind: "f2028", sub: "main" }}>2028 presidential forecast</DrillLink>.
        </p>
      ) : null}
    </section>
  );
}
