import { useEffect, useRef, useState } from "react";
import type { Forecast } from "../../lib/forecast/types";
import { EV_TO_WIN, TOTAL_EV } from "../../lib/forecast/units";
import { evSegments, ratingParam, type EvSeg } from "../../lib/f2028-main/evSegments";
import { withParams } from "../../lib/f2028-main/forecastData";
import { routeFor, type DatumRef } from "../../lib/links";
import { navigate } from "../../lib/route";
import { DrillLink } from "../DrillLink";
import { ratingFill } from "./colors";
import { Cand2028, marginText, pctText, type Sides } from "./shared";

/** Fill of a bar segment. */
export const segFill = (s: EvSeg): string => (s.rating ? ratingFill(s.rating) : "var(--mid)");

const SIDE_WORD = { D: "Democratic", R: "Republican", T: "uncounted" } as const;

/** The plain-language summary of the count, for screen readers (and the live announcement after a change). */
export function evSummary(fc: Forecast, sides: Sides): string {
  const { ev, sims } = fc;
  const winner = ev.D >= EV_TO_WIN ? "D" : ev.R >= EV_TO_WIN ? "R" : null;
  const tied = ev.D === ev.R && ev.D * 2 === TOTAL_EV;
  const goal = winner ? `${sides[winner].short} reaches 270` : tied ? "Tied at 269" : "270 to win";
  return `${sides.D.short} ${ev.D} electoral votes, ${sides.R.short} ${ev.R}${ev.T ? `, tossup ${ev.T}` : ""}. ${winner || tied ? `${goal}. ` : ""}Model win chance ${sides.D.short} ${pctText(sims.pDwin)}, ${sides.R.short} ${pctText(sims.pRwin)}. Popular vote ${marginText(fc.nationalMargin, sides)}.`;
}

/** Announce `text` politely once it has stopped changing for `ms` (slider drags announce once). Silent on first render. */
function useSettled(text: string, ms: number): string {
  const first = useRef(text);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (text === first.current) return;
    first.current = "";
    const t = window.setTimeout(() => setSaid(text), ms);
    return () => window.clearTimeout(t);
  }, [text, ms]);
  return said;
}

type Props = {
  fc: Forecast;
  sides: Sides;
  /** The scenario query the drill links carry (without "?"). */
  q: string;
};

/** The electoral-vote count: totals, the bar, win chances, 80% range and popular vote, each a link to the page behind it. */
export function EvBar({ fc, sides, q }: Props) {
  const segs = evSegments(fc.units);
  const { ev, sims } = fc;
  const winner = ev.D >= EV_TO_WIN ? "D" : ev.R >= EV_TO_WIN ? "R" : null;
  const tied = ev.D === ev.R && ev.D * 2 === TOTAL_EV;
  const goal = winner ? `${sides[winner].short} reaches 270` : tied ? "Tied at 269" : "270 to win";
  const summary = evSummary(fc, sides);
  const announce = useSettled(summary, 600);
  const evRef = (side: "D" | "R" | "T", rating?: string) => ({ kind: "f2028" as const, sub: "ev" as const, q: withParams(q, { side, rating }) });
  const odds = { kind: "f2028" as const, sub: "odds" as const, q };
  const national = { kind: "f2028" as const, sub: "national" as const, q };

  return (
    <section className="fc-evbar" aria-label="Electoral vote count">
      <div className="fc-ev-nums">
        <div className={`fc-ev-side D${winner === "D" ? " won" : ""}`}>
          <Cand2028 name={sides.D.name} className="fc-ev-name">
            {sides.D.short}
          </Cand2028>
          <DrillLink to={evRef("D")} className="fcm-ev-num" aria-label={`${sides.D.short}: ${ev.D} electoral votes. Open the states behind this total`}>
            <strong className="tabular">{ev.D}</strong>
          </DrillLink>
        </div>
        <div className="fc-ev-mid tabular">
          {ev.T ? (
            <DrillLink to={evRef("T")} className="fc-ev-toss">
              Tossup <strong>{ev.T}</strong>
            </DrillLink>
          ) : null}
          {ev.T ? <span className="fc-ev-sep"> · </span> : null}
          <DrillLink to={{ kind: "f2028", sub: "ev", q }} className={`fc-ev-goal${winner || tied || !ev.T ? " keep" : ""}`} aria-label={`${goal}: paths to 270`}>
            {goal}
          </DrillLink>
        </div>
        <div className={`fc-ev-side R${winner === "R" ? " won" : ""}`}>
          <DrillLink to={evRef("R")} className="fcm-ev-num" aria-label={`${sides.R.short}: ${ev.R} electoral votes. Open the states behind this total`}>
            <strong className="tabular">{ev.R}</strong>
          </DrillLink>
          <Cand2028 name={sides.R.name} className="fc-ev-name">
            {sides.R.short}
          </Cand2028>
        </div>
      </div>
      {/* A picture of the count (no links inside, so it can stay role="img"). Mouse users can still click a band; the
          same views are keyboard links in the map legend ("Safe D, 180 EV" and so on) and behind the totals above. */}
      <div className="fc-ev-track fcm-ev-track" role="img" aria-label={summary}>
        {segs.map((s) => {
          const to: DatumRef = evRef(s.side, s.rating ? ratingParam(s.rating) : undefined);
          return (
            <span
              key={s.key}
              className={`fc-ev-seg${s.hatch ? " hatch" : ""}`}
              style={{ width: `${(s.ev / TOTAL_EV) * 100}%`, background: segFill(s) }}
              title={`${s.ev} electoral votes: ${s.rating ?? "Tossup"}${s.hatch ? " (your picks)" : ""}, counted ${SIDE_WORD[s.side]}`}
              onClick={() => {
                const r = routeFor(to);
                if (r) navigate(r);
              }}
            />
          );
        })}
        <span className="fc-ev-270" style={{ left: "50%" }} aria-hidden="true" />
      </div>
      <div className="fc-ev-meta tabular">
        <span>
          <DrillLink to={odds}>Model win chance</DrillLink>{" "}
          <DrillLink to={odds} className="fc-d">
            <strong>
              {sides.D.short} {pctText(sims.pDwin)}
            </strong>
          </DrillLink>{" "}
          ·{" "}
          <DrillLink to={odds} className="fc-r">
            <strong>
              {sides.R.short} {pctText(sims.pRwin)}
            </strong>
          </DrillLink>
          {sims.pTie > 0 ? (
            <>
              {" "}
              ·{" "}
              <DrillLink to={odds} className="fc-nowrap">
                Tie {pctText(sims.pTie)}
              </DrillLink>
            </>
          ) : null}
        </span>
        <DrillLink to={odds}>
          {sides.D.short} electoral votes, 80% range {Math.round(sims.p10D)}–{Math.round(sims.p90D)}
        </DrillLink>
        <DrillLink to={national}>Popular vote {marginText(fc.nationalMargin, sides)}</DrillLink>
      </div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announce}
      </p>
    </section>
  );
}
