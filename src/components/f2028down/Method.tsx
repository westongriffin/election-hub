import { useEffect, useRef } from "react";
import { DrillLink } from "../DrillLink";
import type { DatumRef } from "../../lib/links";
import { fmtChance, fmtMargin } from "../../lib/format";
import { MODEL, PRIOR_WEIGHT, totalSd, type DbChamber, type SeatProjection } from "../../lib/downballot/model";
import { chanceText, seatLongName } from "./shared";

const pts = (n: number) => `${n} points`;

/** "How the starting ratings work": the model in words, its constants, and one seat worked through. */
export function Method({
  chamber,
  example,
  swing,
  chosen,
  closeRef,
}: {
  chamber: DbChamber;
  example: SeatProjection | null;
  swing: number;
  /** The seat code a table link asked for (dbseat=): the example is that seat, scrolled into view. */
  chosen?: string | null;
  /** This map without dbseat= (back to the default example). */
  closeRef?: DatumRef;
}) {
  const e = example;
  const exRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!chosen) return;
    const el = exRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, [chosen]);
  const i = e?.inputs;
  const w = PRIOR_WEIGHT[chamber];
  return (
    <section className="card db-card db-method" aria-labelledby="db-method-h">
      <h2 id="db-method-h" className="db-h2">
        How the starting ratings work
      </h2>
      <ol>
        <li>
          <strong>Baseline.</strong> Each {chamber === "house" ? "district" : "seat"} starts from the average of two margins (Democrat minus Republican, points of the
          two-party vote): the <em>last result</em> for the seat and the <em>2024 presidential result</em> in the state{chamber === "house" ? " or district" : ""}.
          Each is capped at ±{MODEL.CAP} points, because a landslide or an uncontested race says a seat is safe but not how safe. The last result counts{" "}
          {Math.round(w.running * 100)}% when the incumbent is running (it carries their personal vote), {Math.round(w.open * 100)}% when they are not, and{" "}
          {Math.round(w.unknown * 100)}% when that is not known
          {chamber === "governor" ? " (more than for Congress: governors' races follow presidential lines less, and popular governors of the other party are common)" : ""}.
          With only one of the two numbers, that number is the baseline.
          {chamber === "house" ? (
            <>
              {" "}
              2024 presidential results by district are in the data only for at-large states and the Maine and Nebraska districts, so most districts start from their
              2026 result alone. A district whose 2026 race had no two-party result (one major party only) starts at {MODEL.UNCONTESTED} points for the winner.
            </>
          ) : null}
        </li>
        <li>
          <strong>National swing.</strong> The slider adds the same number of points to every seat. It stands for the 2028 national mood compared with the baseline
          years; it starts at zero.
        </li>
        <li>
          <strong>Uncertainty.</strong> Two errors, both bell-shaped: a national error shared by every seat ({pts(MODEL.NAT_SD)}, one standard deviation, as no 2028{" "}
          {chamber === "house" ? "House" : chamber === "senate" ? "Senate" : "governor"} polls exist yet) and a seat error ({pts(MODEL.SEAT_SD_BOTH)} with both
          inputs, {pts(MODEL.SEAT_SD_ONE)} with one, {pts(MODEL.SEAT_SD_NONE)} when the last race is undecided). Together that is about{" "}
          {totalSd(MODEL.SEAT_SD_BOTH).toFixed(1)} points for a typical seat.
        </li>
        <li>
          <strong>Rating.</strong> The chance a Democrat wins sets the rating, with the presidential map's cut-offs: Safe 95% or more, Likely 80%, Lean 60%, Tossup
          between 40% and 60%.
        </li>
        <li>
          <strong>Chamber totals.</strong> The chances are added up over the shared national error, so a good year lifts all of a party's seats together. Your pick
          replaces a seat's chance: Safe is certain, Likely 85%, Lean 68%, Tossup 50% (as on the{" "}
          <DrillLink to={{ kind: "f2028", sub: "main" }}>presidential map</DrillLink>).
        </li>
      </ol>
      {e && i ? (
        <div className={`db-example${chosen ? " is-chosen" : ""}`} ref={exRef} tabIndex={-1} aria-labelledby="db-example-h">
          <h3 className="db-h3" id="db-example-h">
            {chosen ? "The model's numbers for" : "Worked example:"} {seatLongName(e, chamber)}
          </h3>
          <p>
            Last result{" "}
            <DrillLink to={{ kind: "race", id: e.seat.raceId ?? `${e.seat.prior.year}-${e.seat.state}-${chamber}` }}>
              {e.seat.prior.year}, {e.seat.prior.margin == null ? "no two-party margin" : `${fmtMargin(e.seat.prior.margin)} two-party`}
            </DrillLink>
            {i.prior != null ? ` (used: ${fmtMargin(i.prior)}${i.uncontested ? ", no two-party race" : ""}) × ${i.wPrior.toFixed(2)}` : " (not used)"}
            {"; "}
            2024 president{" "}
            {e.seat.pres2024 != null ? <DrillLink to={{ kind: "race", id: `2024-${e.seat.state}-president` }}>{fmtMargin(e.seat.pres2024)} two-party</DrillLink> : "not available"}
            {i.pres != null ? ` × ${i.wPres.toFixed(2)}` : ""}
            {" = baseline "}
            <strong>{i.base == null ? "even (no data)" : fmtMargin(i.base)}</strong>. Swing {swing === 0 ? "none" : fmtMargin(swing)} gives <strong>{fmtMargin(e.margin)}</strong>; with{" "}
            {e.sd.toFixed(1)} points of uncertainty that is <strong>{chanceText(e.pD)}</strong> ({fmtChance(e.pD)} for the Democrat), <strong>{e.rating}</strong>.
            {e.pick ? ` Your pick, ${e.shown}, replaces it on the map and in the totals.` : ""}
          </p>
          <p className="small muted">
            Two-party margins count only the votes for the two parties, so a race page, which shows the margin between the top two candidates among all votes, can
            show a different number.
            {chosen && closeRef ? (
              <>
                {" "}
                <DrillLink to={closeRef}>Back to the closest seat</DrillLink>
              </>
            ) : null}
          </p>
        </div>
      ) : null}
      <p className="small muted">
        This is a starting point, not a forecast: it knows nothing about candidates, retirements announced after the data was built, money or polls. Change any seat
        to the rating you believe.
      </p>
    </section>
  );
}
