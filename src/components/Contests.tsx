import { PARTIES, PARTY_META, n, share } from "../lib/data";
import { partyColor } from "./PartyChart";
import { contestLead, contestStatus, summarizeHouse, type LiveContest, type LiveHouse } from "../lib/live";
import type { GovernorContest, HouseContest, Party, PartyVotes, PresidentContest, SenateContest, TopLine } from "../lib/types";

/**
 * Party-change marker. A Flip badge only for decided races (a recorded media call in 2026, certified or final
 * results before that); an uncalled leader in a seat the other party holds gets neutral text instead.
 */
export function FlipMark({ prior, party, called }: { prior: Party | null | undefined; party: Party; called: boolean }) {
  if (prior == null || prior === party) return null;
  if (called) return <span className={`flip ${party}`}>Flip {prior}→{party}</span>;
  return (
    <span className="lead-note">
      {prior}-held, {party} leading
    </span>
  );
}

function LeadLine({ c, prior }: { c: LiveContest; prior?: Party | null }) {
  const lead = contestLead(c);
  if (c.runoff || lead?.runoff) {
    const adv = c.cands.filter((x) => x.advanced);
    return (
      <p className="call" style={{ marginBottom: 8 }}>
        Headed to a runoff{adv.length ? `: ${adv.map((x) => `${x.name} (${PARTY_META[x.party].short})`).join(" vs ")}` : ""}
        {prior ? <span className="lead-note">{prior}-held seat</span> : null}
        <span className="muted"> · not called</span>
      </p>
    );
  }
  if (!lead) return null;
  return (
    <p className={`call${lead.called ? " called" : ""}`} style={{ marginBottom: 8 }}>
      {lead.called ? "Projected winner: " : "Leading: "}
      {lead.name} ({PARTY_META[lead.party].short})
      {lead.marginPct != null ? ` by ${lead.marginPct.toFixed(1)} pts` : ""}
      {lead.marginVotes != null ? ` (${n(lead.marginVotes)} votes)` : ""}
      <FlipMark prior={prior} party={lead.party} called={lead.called} />
      {!lead.called ? <span className="muted"> · not called</span> : null}
    </p>
  );
}

function CandidateList({ top, total }: { top: TopLine[]; total: number }) {
  const max = Math.max(1, ...top.map((t) => t[2]));
  return (
    <div className="contest">
      {top.map(([name, party, votes]) => (
        <div className="cand" key={name + party}>
          <span className="swatch" style={{ background: partyColor(party) }} />
          <span className="pname" title={name}>
            {name} <span className="pparty">{PARTY_META[party].short}</span>
          </span>
          <span className="tabular">{n(votes)}</span>
          <span className="tabular muted">{share(votes, total)}</span>
          <span className="bar-bg">
            <i style={{ width: `${(votes / max) * 100}%`, background: partyColor(party) }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Candidate list for a live (unofficial) contest: shows percentages when the source has no vote counts yet. */
function LiveCandidateList({ c }: { c: LiveContest }) {
  const max = Math.max(1, ...c.cands.map((x) => x.votes ?? x.pct ?? 0));
  return (
    <div className="contest">
      {c.cands.map((x) => (
        <div className="cand" key={x.name + x.label}>
          <span className="swatch" style={{ background: partyColor(x.party) }} />
          <span className="pname" title={`${x.name} (${x.label})`}>
            {x.winner ? "✓ " : x.advanced ? "→ " : ""}
            {x.name} <span className="pparty">{PARTY_META[x.party].short}{x.incumbent ? " · inc." : ""}</span>
          </span>
          <span className="tabular">{x.votes != null ? n(x.votes) : "—"}</span>
          <span className="tabular muted">{x.votes != null && c.total ? share(x.votes, c.total) : x.pct != null ? `${x.pct.toFixed(1)}%` : "—"}</span>
          <span className="bar-bg">
            <i style={{ width: `${((x.votes ?? x.pct ?? 0) / max) * 100}%`, background: partyColor(x.party) }} />
          </span>
        </div>
      ))}
    </div>
  );
}

function sourceLabel(c: { source: string; asOf: string | null }) {
  const when = c.asOf ? new Date(c.asOf).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  return c.source === "openamerica" ? `Official state election office via Open America · ${when}` : `Compiled on Wikipedia from state results · fetched ${when}`;
}

export function PartyChips({ parties, total, seats }: { parties: PartyVotes; total: number; seats?: PartyVotes }) {
  return (
    <div className="chips">
      {PARTIES.filter((p) => parties[p] > 0 || (seats && seats[p] > 0)).map((p) => (
        <span className="chip" key={p}>
          <span className="swatch" style={{ background: partyColor(p) }} />
          {PARTY_META[p].short} <strong className="tabular">{n(parties[p])}</strong>
          <span className="muted">{share(parties[p], total)}</span>
          {seats ? <span className="muted">· {seats[p]} seat{seats[p] === 1 ? "" : "s"}</span> : null}
        </span>
      ))}
    </div>
  );
}

export function PresidentCard({ c, year }: { c: PresidentContest | null; year: number }) {
  return (
    <div className="card span-4">
      <div className="card-head">
        <h2>President {year}</h2>
        <p>{c ? `${n(c.total)} votes` : year % 4 === 0 ? "No data" : "Not a presidential year"}</p>
      </div>
      {c ? <CandidateList top={c.top} total={c.total} /> : <p className="empty">—</p>}
    </div>
  );
}

export function GovernorCard({ c, year, live, prior }: { c: GovernorContest | null; year: number; live?: LiveContest; prior?: Party | null }) {
  return (
    <div className="card span-4">
      <div className="card-head">
        <h2>Governor {year}</h2>
        <p>{live ? contestStatus(live) : c ? `${n(c.total)} votes` : "No governor race"}</p>
      </div>
      {live ? (
        <>
          <LeadLine c={live} prior={prior} />
          <LiveCandidateList c={live} />
          <p className="status-line">{sourceLabel(live)}</p>
        </>
      ) : c ? (
        <>
          {c.marginPct != null && c.top.length ? (
            <p className="call called" style={{ marginBottom: 8 }}>
              Winner: {c.top[0][0]} ({PARTY_META[c.top[0][1]].short}) by {c.marginPct.toFixed(1)} pts
              {c.winner ? <FlipMark prior={prior} party={c.winner} called /> : null}
            </p>
          ) : null}
          <CandidateList top={c.top} total={c.total} />
        </>
      ) : (
        <p className="empty">—</p>
      )}
    </div>
  );
}

export function SenateCard({ c, year, live, prior }: { c: SenateContest[] | null; year: number; live?: LiveContest[]; prior?: (special: boolean) => Party | null }) {
  if (live) {
    return (
      <div className="card span-4">
        <div className="card-head">
          <h2>U.S. Senate {year}</h2>
          <p>{live.length === 1 ? contestStatus(live[0]) : `${live.length} races`}</p>
        </div>
        <div className="contest" style={{ gap: 14 }}>
          {live.map((race, i) => (
            <div key={i}>
              {live.length > 1 || race.special ? (
                <h3 style={{ marginBottom: 6 }}>
                  {race.special ? "Special election" : "Regular election"} · {contestStatus(race)}
                </h3>
              ) : null}
              <LeadLine c={race} prior={prior?.(Boolean(race.special))} />
              <LiveCandidateList c={race} />
              <p className="status-line">{sourceLabel(race)}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="card span-4">
      <div className="card-head">
        <h2>U.S. Senate {year}</h2>
        <p>{c && c.length ? `${c.length === 1 ? "1 race" : `${c.length} races`}` : year === 2026 ? "No Senate race or no count yet" : "No Senate race"}</p>
      </div>
      {c && c.length ? (
        <div className="contest" style={{ gap: 14 }}>
          {c.map((race, i) => (
            <div key={i}>
              {c.length > 1 || race.special ? (
                <h3 style={{ marginBottom: 6 }}>
                  {race.special ? "Special election" : "Regular election"} · {n(race.total)} votes
                  {race.unofficial ? " · unofficial in source" : ""}
                </h3>
              ) : null}
              {race.uncontested ? (
                <p className="muted small">Uncontested. The source records no vote count.</p>
              ) : (
                <>
                  {race.marginPct != null && race.top.length ? (
                    <p className="call called" style={{ marginBottom: 8 }}>
                      Winner: {race.runoff ?? race.top[0][0]} ({PARTY_META[race.winner ?? race.top[0][1]].short}){race.runoff ? " after a runoff" : ` by ${race.marginPct.toFixed(1)} pts`}
                      {prior && race.winner ? <FlipMark prior={prior(race.special)} party={race.winner} called /> : null}
                    </p>
                  ) : null}
                  <CandidateList top={race.top} total={race.total} />
                </>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="empty">—</p>
      )}
    </div>
  );
}

export function HouseCard({ c, year, live }: { c: HouseContest | null; year: number; live?: LiveHouse }) {
  const summary = live ? summarizeHouse(live) : null;
  const winners = c ? (Object.keys(c.seats) as Party[]).filter((p) => c.seats[p] > 0) : [];
  return (
    <div className="card span-4">
      <div className="card-head">
        <h2>U.S. House {year}</h2>
        <p>
          {summary
            ? `${summary.called} of ${summary.seatsTotal} called · ${summary.districtsWithVotes} with votes · ${summary.districtsReporting} fully reported${summary.runoff ? ` · ${summary.runoff} runoff` : ""}`
            : c
              ? `${c.districts} district${c.districts === 1 ? "" : "s"} · ${n(c.total)} votes`
              : year === 2026
                ? "No count yet"
                : "No data"}
        </p>
      </div>
      {c ? (
        <>
          <div className="contest" style={{ marginBottom: 12 }}>
            {PARTIES.filter((p) => c.parties[p] > 0).map((p) => (
              <div className="cand" key={p}>
                <span className="swatch" style={{ background: partyColor(p) }} />
                <span className="pname">
                  {PARTY_META[p].label} candidates
                  {c.seats[p] ? (
                    <span className="pparty">
                      {" "}
                      · {live ? "called or leading in " : ""}
                      {c.seats[p]} seat{c.seats[p] === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </span>
                <span className="tabular">{n(c.parties[p])}</span>
                <span className="tabular muted">{share(c.parties[p], c.total)}</span>
                <span className="bar-bg">
                  <i style={{ width: `${(c.parties[p] / Math.max(1, ...PARTIES.map((q) => c.parties[q]))) * 100}%`, background: partyColor(p) }} />
                </span>
              </div>
            ))}
          </div>
          {live ? (
            <>
              <details>
                <summary className="muted small" style={{ cursor: "pointer" }}>
                  District by district
                </summary>
                <div className="contest" style={{ marginTop: 8 }}>
                  {Object.entries(live.districts)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([d, race]) => {
                      const lead = contestLead(race);
                      const runoff = Boolean(race.runoff || lead?.runoff);
                      return (
                        <div className="cand" key={d} style={{ gridTemplateColumns: "10px 1fr auto" }}>
                          <span className="swatch" style={{ background: lead && !runoff ? partyColor(lead.party) : "var(--map-none)" }} />
                          <span className="pname">
                            {d === "00" ? "At-large" : `District ${Number(d)}`}
                            {runoff
                              ? ` · runoff: ${race.cands.filter((x) => x.advanced).map((x) => `${x.name} (${PARTY_META[x.party].short})`).join(" vs ")}`
                              : lead
                                ? ` · ${lead.called ? "✓ " : ""}${lead.name} (${PARTY_META[lead.party].short})${lead.called ? "" : " leading"}`
                                : ""}
                          </span>
                          <span className="tabular muted small">{lead?.votes != null ? `${n(lead.votes)} · ${contestStatus(race)}` : contestStatus(race)}</span>
                        </div>
                      );
                    })}
                </div>
              </details>
              <p className="status-line">{sourceLabel(live)}</p>
            </>
          ) : (
            <p className="muted small">
              Seats won: {winners.map((p) => `${PARTY_META[p].short} ${c.seats[p]}`).join(" · ")}. Winners are the leading candidate in each district's November
              vote.
            </p>
          )}
        </>
      ) : live ? (
        <p className="muted small">
          Candidates are listed for {Object.keys(live.districts).length} districts, but no vote counts have been posted yet
          {summary && summary.called ? `; ${summary.called} of ${summary.seatsTotal} have a projected winner` : ""}.
        </p>
      ) : (
        <p className="empty">—</p>
      )}
    </div>
  );
}
