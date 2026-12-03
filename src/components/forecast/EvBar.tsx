import type { Forecast, Rating, UnitProjection } from "../../lib/forecast/types";
import { EV_TO_WIN, TOTAL_EV } from "../../lib/forecast/units";
import { ratingFill } from "./colors";
import { marginText, pctText, type Sides } from "./shared";

type Seg = { key: string; ev: number; fill: string; hatch?: boolean };

/** Which side a unit counts for in the electoral-vote tally (same rule as the model). */
function side(u: UnitProjection): "D" | "R" | "T" {
  if (u.override) return u.override;
  return u.margin > 0 ? "D" : u.margin < 0 ? "R" : "T";
}

/**
 * Segments in the same colours as the map and legend, outside in: the user's picks (hatched, strongest
 * shade), then Safe, Likely, Lean and Tossup-rated units (grey, on the side they are counted for), with
 * uncounted units (tossup picks hatched, exact ties plain grey) in the middle.
 */
function segments(units: UnitProjection[]): Seg[] {
  const sum = (pred: (u: UnitProjection) => boolean) => units.filter(pred).reduce((a, u) => a + u.ev, 0);
  const model = (s: "D" | "R", r: Rating) => sum((u) => !u.override && side(u) === s && u.rating === r);
  const out: Seg[] = [];
  const push = (seg: Seg) => {
    if (seg.ev) out.push(seg);
  };
  push({ key: "D-pick", ev: sum((u) => u.override === "D"), fill: "var(--D-4)", hatch: true });
  for (const r of ["Safe D", "Likely D", "Lean D", "Tossup"] as Rating[]) push({ key: `D-${r}`, ev: model("D", r), fill: ratingFill(r) });
  push({ key: "T-pick", ev: sum((u) => u.override === "T"), fill: "var(--mid)", hatch: true });
  push({ key: "T-even", ev: sum((u) => !u.override && side(u) === "T"), fill: "var(--mid)" });
  for (const r of ["Tossup", "Lean R", "Likely R", "Safe R"] as Rating[]) push({ key: `R-${r}`, ev: model("R", r), fill: ratingFill(r) });
  push({ key: "R-pick", ev: sum((u) => u.override === "R"), fill: "var(--R-4)", hatch: true });
  return out;
}

export function EvBar({ fc, sides }: { fc: Forecast; sides: Sides }) {
  const segs = segments(fc.units);
  const { ev, sims } = fc;
  const winner = ev.D >= EV_TO_WIN ? "D" : ev.R >= EV_TO_WIN ? "R" : null;
  const tied = ev.D === ev.R && ev.D * 2 === TOTAL_EV;
  const goal = winner ? `${sides[winner].short} reaches 270` : tied ? "Tied at 269" : "270 to win";
  const summary = `${sides.D.short} ${ev.D} electoral votes, ${sides.R.short} ${ev.R}${ev.T ? `, tossup ${ev.T}` : ""}. ${winner || tied ? `${goal}. ` : ""}Win probability ${sides.D.short} ${pctText(sims.pDwin)}, ${sides.R.short} ${pctText(sims.pRwin)}.`;
  return (
    <section className="fc-evbar" aria-label="Electoral vote count">
      <div className="fc-ev-nums">
        <div className={`fc-ev-side D${winner === "D" ? " won" : ""}`}>
          <span className="fc-ev-name">{sides.D.short}</span>
          <strong className="tabular">{ev.D}</strong>
        </div>
        <div className="fc-ev-mid tabular">
          {ev.T ? (
            <span className="fc-ev-toss">
              Tossup <strong>{ev.T}</strong>
            </span>
          ) : null}
          {ev.T ? <span className="fc-ev-sep"> · </span> : null}
          <span className={`fc-ev-goal${winner || tied || !ev.T ? " keep" : ""}`}>{goal}</span>
        </div>
        <div className={`fc-ev-side R${winner === "R" ? " won" : ""}`}>
          <strong className="tabular">{ev.R}</strong>
          <span className="fc-ev-name">{sides.R.short}</span>
        </div>
      </div>
      <div className="fc-ev-track" role="img" aria-label={summary}>
        {segs.map((s) => (
          <span key={s.key} className={`fc-ev-seg${s.hatch ? " hatch" : ""}`} style={{ width: `${(s.ev / TOTAL_EV) * 100}%`, background: s.fill }} />
        ))}
        <span className="fc-ev-270" style={{ left: "50%" }} aria-hidden="true" />
      </div>
      <div className="fc-ev-meta tabular">
        <span>
          Win probability <strong className="fc-d">{sides.D.short} {pctText(sims.pDwin)}</strong> · <strong className="fc-r">{sides.R.short} {pctText(sims.pRwin)}</strong>
          {sims.pTie > 0 ? <> · <span className="fc-nowrap">Tie {pctText(sims.pTie)}</span></> : null}
        </span>
        <span>
          {sides.D.short} EV, 80% range {Math.round(sims.p10D)}–{Math.round(sims.p90D)}
        </span>
        <span>Popular vote {marginText(fc.nationalMargin, sides)}</span>
      </div>
    </section>
  );
}
