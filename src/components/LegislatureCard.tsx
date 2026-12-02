import { n, share } from "../lib/data";
import type { Chamber, Legislature } from "../lib/types";

const PARTIES: { key: "D" | "R" | "O"; label: string; color: string }[] = [
  { key: "D", label: "Democratic", color: "var(--D)" },
  { key: "R", label: "Republican", color: "var(--R)" },
  { key: "O", label: "Other / independent", color: "var(--O)" },
];

function ChamberBlock({ name, ch }: { name: string; ch: Chamber }) {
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
        <h3 style={{ marginBottom: 6 }}>
          {name} · {ch.totalSeats} seats after the {ch.electedIn} election{control ? ` · ${control === "D" ? "Democratic" : control === "R" ? "Republican" : "Other / independent"} control` : " · no single-party majority"}
        </h3>
        <div className="contest">
          {PARTIES.filter((p) => ch.seats[p.key] > 0 || (before && before[p.key] > 0)).map((p) => (
            <div className="cand" key={p.key}>
              <span className="swatch" style={{ background: p.color }} />
              <span className="pname">{p.label}</span>
              <span className="tabular">{ch.seats[p.key]} seats</span>
              <span className="tabular muted">{delta(p.key) != null ? `${delta(p.key)! > 0 ? "+" : ""}${delta(p.key)}` : ""}</span>
              <span className="bar-bg">
                <i style={{ width: `${(ch.seats[p.key] / Math.max(1, ch.totalSeats ?? 1)) * 100}%`, background: p.color }} />
              </span>
            </div>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 6 }}>
          Seat counts from Wikipedia's yearly summary (state canvasses); vote totals for these years are not yet in the dataset.
        </p>
      </div>
    );
  }
  const total = ch.votes.D + ch.votes.R + ch.votes.O;
  return (
    <div>
      <h3 style={{ marginBottom: 6 }}>
        {name} · {seatsWon} of {ch.totalSeats ?? "?"} seats up · {n(total)} votes
      </h3>
      <div className="contest">
        {PARTIES.filter((p) => ch.votes![p.key] > 0 || ch.seats[p.key] > 0).map((p) => (
          <div className="cand" key={p.key}>
            <span className="swatch" style={{ background: p.color }} />
            <span className="pname">
              {p.label} <span className="pparty">· {ch.seats[p.key]} seat{ch.seats[p.key] === 1 ? "" : "s"} won</span>
            </span>
            <span className="tabular">{n(ch.votes![p.key])}</span>
            <span className="tabular muted">{share(ch.votes![p.key], total)}</span>
            <span className="bar-bg">
              <i style={{ width: `${(ch.votes![p.key] / Math.max(1, ch.votes!.D, ch.votes!.R, ch.votes!.O)) * 100}%`, background: p.color }} />
            </span>
          </div>
        ))}
      </div>
      {ch.noVotes ? (
        <p className="muted small" style={{ marginTop: 6 }}>
          {ch.noVotes} of {ch.contests ?? "?"} contests have no vote count (unopposed races that the state does not put on the ballot). Seats include them.
        </p>
      ) : null}
    </div>
  );
}

export function LegislatureCard({ l, year, abbr }: { l: Legislature | null | undefined; year: number; abbr: string }) {
  return (
    <div className="card span-12">
      <div className="card-head">
        <h2>State legislature {year}</h2>
        <p>{l ? "November general elections, by chamber" : abbr === "NE" ? "Nebraska's unicameral legislature is nonpartisan" : "No legislative election this cycle"}</p>
      </div>
      {l ? (
        <div className="grid" style={{ gap: 20 }}>
          {l.house ? (
            <div className="span-6">
              <ChamberBlock name={abbr === "NE" ? "Legislature" : "State House"} ch={l.house} />
            </div>
          ) : null}
          {l.senate ? (
            <div className="span-6">
              <ChamberBlock name="State Senate" ch={l.senate} />
            </div>
          ) : null}
        </div>
      ) : (
        <p className="empty">—</p>
      )}
    </div>
  );
}
