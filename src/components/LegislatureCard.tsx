import { DrillLink } from "./DrillLink";
import { fmtInt } from "../lib/format";
import type { DatumRef } from "../lib/links";
import { shareText } from "../lib/history-page/refs";
import type { Chamber, Legislature } from "../lib/types";
import "../styles/history-page.css";

const PARTIES: { key: "D" | "R" | "O"; label: string; color: string }[] = [
  { key: "D", label: "Democratic", color: "var(--D)" },
  { key: "R", label: "Republican", color: "var(--R)" },
  { key: "O", label: "Other / independent", color: "var(--O)" },
];

type Ctx = { abbr: string; year: number };

const partyRef = (ctx: Ctx, p: "D" | "R" | "O"): DatumRef => ({ kind: "party", party: p, office: "legislature", year: ctx.year, state: ctx.abbr });

function ChamberBlock({ name, slug, ch, ctx }: { name: string; slug: "state_house" | "state_senate"; ch: Chamber; ctx: Ctx }) {
  const chamberRef: DatumRef = { kind: "office", office: slug, state: ctx.abbr, year: ctx.year };
  const prevRef: DatumRef = { kind: "state", state: ctx.abbr, office: "legislature", year: ctx.year - 2 };
  const seatsWon = ch.seats.D + ch.seats.R + ch.seats.O;
  if (!ch.votes) {
    // Control needs an outright majority of the chamber, not just a plurality.
    const size = ch.totalSeats ?? seatsWon;
    const needed = Math.floor(size / 2) + 1;
    const control = ch.seats.D >= needed ? "D" : ch.seats.R >= needed ? "R" : ch.seats.O >= needed ? "O" : null;
    const before = ch.seatsBefore;
    const delta = (p: "D" | "R" | "O") => (before ? ch.seats[p] - before[p] : null);
    return (
      <div>
        <h3 className="hp-h3">
          <DrillLink to={chamberRef}>{name}</DrillLink> · <DrillLink to={chamberRef}>{ch.totalSeats} seats</DrillLink> after the {ch.electedIn} election
          {control ? (
            <>
              {" · "}
              <DrillLink to={partyRef(ctx, control)}>{control === "D" ? "Democratic" : control === "R" ? "Republican" : "Other / independent"} control</DrillLink>
            </>
          ) : (
            " · no single-party majority"
          )}
        </h3>
        <div className="contest">
          {PARTIES.filter((p) => ch.seats[p.key] > 0 || (before && before[p.key] > 0)).map((p) => {
            const d = delta(p.key);
            return (
              <div className="cand" key={p.key}>
                <span className="swatch" aria-hidden="true" style={{ background: p.color }} />
                <span className="pname">
                  <DrillLink to={partyRef(ctx, p.key)}>{p.label}</DrillLink>
                </span>
                <DrillLink className="tabular" to={chamberRef}>
                  {ch.seats[p.key]} seats
                </DrillLink>
                <span className="tabular muted">
                  {d != null && d !== 0 ? (
                    <DrillLink to={prevRef} aria-label={`change ${d > 0 ? "+" : ""}${d} seats since the previous election`}>
                      change {d > 0 ? "+" : ""}
                      {d}
                    </DrillLink>
                  ) : d === 0 ? (
                    "no change"
                  ) : (
                    ""
                  )}
                </span>
                <span className="bar-bg" aria-hidden="true">
                  <i style={{ width: `${(ch.seats[p.key] / Math.max(1, ch.totalSeats ?? 1)) * 100}%`, background: p.color }} />
                </span>
              </div>
            );
          })}
        </div>
        <p className="muted small hp-note">
          Seat counts from <DrillLink to={{ kind: "source", id: "wikipedia-legislature" }}>Wikipedia's yearly summary</DrillLink> (state canvasses); vote totals for these
          years are not yet in the dataset.
        </p>
      </div>
    );
  }
  const total = ch.votes.D + ch.votes.R + ch.votes.O;
  const max = Math.max(1, ch.votes.D, ch.votes.R, ch.votes.O);
  return (
    <div>
      <h3 className="hp-h3">
        <DrillLink to={chamberRef}>{name}</DrillLink> · <DrillLink to={chamberRef}>{seatsWon} of {ch.totalSeats ?? "?"} seats up</DrillLink> ·{" "}
        <DrillLink to={chamberRef}>{fmtInt(total)} votes</DrillLink>
      </h3>
      <div className="contest">
        {PARTIES.filter((p) => ch.votes![p.key] > 0 || ch.seats[p.key] > 0).map((p) => (
          <div className="cand" key={p.key}>
            <span className="swatch" aria-hidden="true" style={{ background: p.color }} />
            <span className="pname">
              <DrillLink to={partyRef(ctx, p.key)}>{p.label}</DrillLink>
              <span className="hp-seats">
                <DrillLink to={chamberRef}>
                  {ch.seats[p.key]} seat{ch.seats[p.key] === 1 ? "" : "s"} won
                </DrillLink>
              </span>
            </span>
            <DrillLink className="tabular" to={chamberRef}>
              {fmtInt(ch.votes![p.key])}
            </DrillLink>
            <DrillLink className="tabular muted" to={chamberRef} aria-label={`${shareText(ch.votes![p.key], total)} of the ${name} vote`}>
              {shareText(ch.votes![p.key], total)}
            </DrillLink>
            <span className="bar-bg" aria-hidden="true">
              <i style={{ width: `${(ch.votes![p.key] / max) * 100}%`, background: p.color }} />
            </span>
          </div>
        ))}
      </div>
      <p className="muted small hp-note">
        Shares are of this chamber's vote. Source: <DrillLink to={{ kind: "source", id: "slers" }}>Klarner, State Legislative Election Returns</DrillLink>.
        {ch.noVotes ? ` ${ch.noVotes} of ${ch.contests ?? "?"} contests have no vote count (unopposed races that the state does not put on the ballot). Seats include them.` : ""}
      </p>
    </div>
  );
}

export function LegislatureCard({ l, year, abbr }: { l: Legislature | null | undefined; year: number; abbr: string }) {
  const ctx = { abbr, year };
  if (!l) return null;
  return (
    <div className="card span-12">
      <div className="card-head">
        <h2>
          <DrillLink to={{ kind: "office", office: "legislature", state: abbr, year }}>State legislature</DrillLink> {year}
        </h2>
        <p>November general elections, by chamber</p>
      </div>
      <div className="grid hp-chambers">
        {l.house ? (
          <div className="span-6">
            <ChamberBlock name={abbr === "NE" ? "Legislature" : "State House"} slug="state_house" ch={l.house} ctx={ctx} />
          </div>
        ) : null}
        {l.senate ? (
          <div className="span-6">
            <ChamberBlock name="State Senate" slug="state_senate" ch={l.senate} ctx={ctx} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Why there is no legislature card this year (shown in the one-line "no race" summary). */
export function legislatureAbsence(abbr: string): string {
  return abbr === "NE" ? "Nebraska's unicameral legislature is nonpartisan" : "no state legislative election in the dataset";
}
