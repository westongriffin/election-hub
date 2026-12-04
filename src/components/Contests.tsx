// Contest cards on a state's history page (President, U.S. Senate, U.S. House, Governor) and the party chips.
// Every name, party, count, share and margin is a link: names to the person (pid from data/races/XX.json when the
// page has loaded it, else the race), parties to the party page, numbers to the race (or office) behind them.
import type { ReactNode } from "react";
import { PARTIES, PARTY_META } from "../lib/data";
import { partyColor } from "./PartyChart";
import { DrillLink } from "./DrillLink";
import { contestLead, contestStatus, summarizeHouse, type LiveContest, type LiveHouse } from "../lib/live";
import { PARTY_NAME, TERMS, fmtInt, fmtStamp } from "../lib/format";
import { districtCode, type DatumRef } from "../lib/links";
import type { Race } from "../lib/datafiles";
import { shareOf } from "../lib/race-district/race";
import type { GovernorContest, HouseContest, Office, Party, PartyVotes, PresidentContest, SenateContest, TopLine } from "../lib/types";
import { candRef, findGeneral, findRunoff, houseRaces, leadLabel, personRef, raceRef, shareText } from "../lib/history-page/refs";
import "../styles/history-page.css";

/** What a card needs to build links: the state-year and, once loaded, every federal/governor contest in the state. */
export type CardCtx = {
  state: string;
  year: number;
  /** data/races/XX.json races (null while loading or when unavailable: links then use ids built from parts). */
  races: Race[] | null;
};

const partyRef = (ctx: CardCtx, party: Party, office: string): DatumRef => ({ kind: "party", party, office, year: ctx.year, state: ctx.state });
const officeRef = (ctx: CardCtx, office: string): DatumRef => ({ kind: "office", office, state: ctx.state, year: ctx.year });

/**
 * Party-change marker. A Flip badge only for decided races (a recorded media call in 2026, certified or final
 * results before that); an uncalled leader in a seat the other party holds gets neutral text instead.
 * `to`: the previous race for that seat, when known.
 */
export function FlipMark({ prior, party, called, to }: { prior: Party | null | undefined; party: Party; called: boolean; to?: DatumRef }) {
  if (prior == null || prior === party) return null;
  if (called) {
    const body = (
      <>
        Flip <span aria-hidden="true">{prior}→{party}</span>
        <span className="sr-only">
          {" "}
          from {PARTY_NAME[prior]} to {PARTY_NAME[party]}
        </span>
      </>
    );
    return to ? (
      <DrillLink to={to} className={`flip ${party}`} title="Open the previous election for this seat">
        {body}
      </DrillLink>
    ) : (
      <span className={`flip ${party}`}>{body}</span>
    );
  }
  return (
    <span className="lead-note">
      {prior}-held, {party} leading
    </span>
  );
}

function CandidateList({ top, total, race, fallback, ctx, office }: { top: TopLine[]; total: number; race: Race | undefined; fallback: DatumRef; ctx: CardCtx; office: string }) {
  const max = Math.max(1, ...top.map((t) => t[2]));
  return (
    <div className="contest">
      {top.map(([name, party, votes]) => (
        <div className="cand" key={name + party}>
          <span className="swatch" aria-hidden="true" style={{ background: partyColor(party) }} />
          <span className="pname">
            <DrillLink to={candRef(race, name, fallback)}>{name}</DrillLink>{" "}
            <DrillLink className="pparty" to={partyRef(ctx, party, office)} aria-label={`${PARTY_META[party].label} Party`}>
              {PARTY_META[party].short}
            </DrillLink>
          </span>
          <DrillLink className="tabular" to={fallback}>
            {fmtInt(votes)}
          </DrillLink>
          <DrillLink className="tabular muted" to={fallback}>
            {shareText(votes, total)}
          </DrillLink>
          <span className="bar-bg" aria-hidden="true">
            <i style={{ width: `${(votes / max) * 100}%`, background: partyColor(party) }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Live (unofficial) candidate rows: percentages when the source has no vote counts yet. */
function LiveCandidateList({ c, race, fallback, ctx, office }: { c: LiveContest; race: Race | undefined; fallback: DatumRef; ctx: CardCtx; office: string }) {
  const max = Math.max(1, ...c.cands.map((x) => x.votes ?? x.pct ?? 0));
  return (
    <div className="contest">
      {c.cands.map((x) => (
        <div className="cand" key={x.name + x.label}>
          <span className="swatch" aria-hidden="true" style={{ background: partyColor(x.party) }} />
          <span className="pname">
            {x.winner ? (
              <>
                <span aria-hidden="true">✓ </span>
                <span className="sr-only">{TERMS.called} winner: </span>
              </>
            ) : x.advanced ? (
              <>
                <span aria-hidden="true">→ </span>
                <span className="sr-only">Advanced to the runoff: </span>
              </>
            ) : null}
            <DrillLink to={candRef(race, x.name, fallback)}>{x.name}</DrillLink>{" "}
            <DrillLink className="pparty" to={partyRef(ctx, x.party, office)} aria-label={`${x.label || PARTY_META[x.party].label}${x.incumbent ? ", incumbent" : ""}`}>
              {PARTY_META[x.party].short}
              {x.incumbent ? " · inc." : ""}
            </DrillLink>
          </span>
          <DrillLink className="tabular" to={fallback}>
            {x.votes != null ? fmtInt(x.votes) : "—"}
          </DrillLink>
          <DrillLink className="tabular muted" to={fallback}>
            {x.votes != null && c.total ? shareText(x.votes, c.total) : x.pct != null ? `${x.pct.toFixed(1)}%` : "—"}
          </DrillLink>
          <span className="bar-bg" aria-hidden="true">
            <i style={{ width: `${((x.votes ?? x.pct ?? 0) / max) * 100}%`, background: partyColor(x.party) }} />
          </span>
        </div>
      ))}
    </div>
  );
}

function LeadLine({ c, prior, race, fallback, priorTo }: { c: LiveContest; prior?: Party | null; race: Race | undefined; fallback: DatumRef; priorTo?: DatumRef }) {
  const lead = contestLead(c);
  if (c.runoff || lead?.runoff) {
    const adv = c.cands.filter((x) => x.advanced);
    return (
      <p className="call hp-call">
        Headed to a runoff
        {adv.length ? ": " : ""}
        {adv.map((x, i) => (
          <span key={x.name}>
            {i ? " vs " : ""}
            <DrillLink to={candRef(race, x.name, fallback)}>{x.name}</DrillLink> ({PARTY_META[x.party].short})
          </span>
        ))}
        {prior ? <span className="lead-note">{prior}-held seat</span> : null}
        <span className="muted"> · not called</span>
      </p>
    );
  }
  if (!lead) return null;
  return (
    <p className={`call hp-call${lead.called ? " called" : ""}`}>
      {lead.called ? `${TERMS.called}: ` : "Leading: "}
      <DrillLink to={candRef(race, lead.name, fallback)}>{lead.name}</DrillLink> ({PARTY_META[lead.party].short})
      {lead.marginPct != null ? (
        <>
          {" "}
          <DrillLink to={fallback}>{leadLabel(lead.party, lead.marginPct)}</DrillLink>
        </>
      ) : null}
      {lead.marginVotes != null ? ` (${fmtInt(lead.marginVotes)} votes)` : ""}
      <FlipMark prior={prior} party={lead.party} called={lead.called} to={priorTo} />
      {!lead.called ? <span className="muted"> · not called</span> : null}
    </p>
  );
}

function SourceLine({ c }: { c: { source: string; asOf: string | null } }) {
  const official = c.source === "openamerica";
  return (
    <p className="status-line">
      <DrillLink to={{ kind: "source", id: official ? "openamerica" : "wikipedia-live" }}>
        {official ? "Official state election office via Open America" : "Compiled on Wikipedia from state results"}
      </DrillLink>
      {c.asOf ? ` · ${official ? "as of" : "fetched"} ${fmtStamp(c.asOf)}` : ""}
    </p>
  );
}

/** Party chips under the party chart: party -> party page; votes and share -> the race or office behind them; seats -> seat list. */
export function PartyChips({
  parties,
  total,
  seats,
  ctx,
}: {
  parties: PartyVotes;
  total: number;
  seats?: PartyVotes;
  /** Where the numbers drill: state null for the nation. */
  ctx?: { state: string | null; office: Office; year: number; numbersTo: DatumRef };
}) {
  return (
    <div className="chips hp-chips">
      {PARTIES.filter((p) => parties[p] > 0 || (seats && seats[p] > 0)).map((p) => {
        const party: DatumRef | null = ctx ? { kind: "party", party: p, office: ctx.office, year: ctx.year, state: ctx.state } : null;
        const seatsTo: DatumRef | null = ctx
          ? ctx.state
            ? { kind: "office", office: "house", state: ctx.state, year: ctx.year }
            : { kind: "balance", year: ctx.year, chamber: "house", party: p }
          : null;
        return (
          <span className="chip" key={p}>
            <span className="swatch" aria-hidden="true" style={{ background: partyColor(p) }} />
            {party ? <DrillLink to={party}>{PARTY_META[p].short}</DrillLink> : PARTY_META[p].short}{" "}
            {ctx ? (
              <DrillLink to={ctx.numbersTo}>
                <strong className="tabular">{fmtInt(parties[p])}</strong> <span className="muted">{shareText(parties[p], total)}</span>
              </DrillLink>
            ) : (
              <>
                <strong className="tabular">{fmtInt(parties[p])}</strong> <span className="muted">{shareText(parties[p], total)}</span>
              </>
            )}
            {seats ? (
              <span className="muted">
                {" · "}
                {seatsTo ? (
                  <DrillLink to={seatsTo}>
                    {seats[p]} seat{seats[p] === 1 ? "" : "s"}
                  </DrillLink>
                ) : (
                  `${seats[p]} seat${seats[p] === 1 ? "" : "s"}`
                )}
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

function CardHead({ ctx, office, title, children }: { ctx: CardCtx; office: string; title: string; children?: ReactNode }) {
  return (
    <div className="card-head">
      <h2>
        <DrillLink to={officeRef(ctx, office)} title={`Every ${title} election in this state`}>
          {title}
        </DrillLink>{" "}
        {ctx.year}
      </h2>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

/** Electoral votes a state cast, from the national presidential contest (data/races/US.json). */
export type EvRow = { D: number; R: number; other?: number; note?: string };

export function PresidentCard({ c, ctx, ev, usRace }: { c: PresidentContest | null; ctx: CardCtx; ev?: EvRow | null; usRace?: Race | null }) {
  if (!c) return null;
  const race = findGeneral(ctx.races, ctx.year, "president");
  const ref = raceRef(race, ctx.year, ctx.state, "president");
  const nominee = (p: "D" | "R") => usRace?.cands.find((x) => x.party === p && (x.ev ?? 0) > 0) ?? usRace?.cands.find((x) => x.party === p);
  return (
    <div className="card hp-contest">
      <CardHead ctx={ctx} office="president" title="President">
        <DrillLink to={ref}>{fmtInt(c.total)} votes</DrillLink>
      </CardHead>
      {ev ? (
        <p className="hp-ev-line">
          Electoral votes:{" "}
          {(["D", "R"] as const)
            .filter((p) => ev[p] > 0)
            .map((p, i) => {
              const n = nominee(p);
              return (
                <span key={p}>
                  {i ? " · " : ""}
                  {n ? <DrillLink to={personRef(n.pid, { kind: "race", id: usRace!.id })}>{n.name}</DrillLink> : PARTY_META[p].label} ({PARTY_META[p].short}){" "}
                  <DrillLink to={usRace ? { kind: "race", id: usRace.id } : { kind: "race", year: ctx.year, state: "US", office: "president" }}>
                    <strong className="tabular">{ev[p]}</strong>
                  </DrillLink>
                </span>
              );
            })}
          {ev.other ? (
            <span>
              {" · "}other{" "}
              <DrillLink to={usRace ? { kind: "race", id: usRace.id } : { kind: "race", year: ctx.year, state: "US", office: "president" }}>
                <strong className="tabular">{ev.other}</strong>
              </DrillLink>
            </span>
          ) : null}
          {ev.D + ev.R + (ev.other ?? 0) === 0 ? "none recorded" : null}
          {ev.note ? <span className="muted"> ({ev.note})</span> : null}
        </p>
      ) : null}
      <CandidateList top={c.top} total={c.total} race={race} fallback={ref} ctx={ctx} office="president" />
    </div>
  );
}

/** The most recent governor race before this one, for the Flip badge's link. */
function priorGovernorRace(ctx: CardCtx): DatumRef | undefined {
  const prev = (ctx.races ?? [])
    .filter((r) => r.office === "governor" && r.stage === "general" && r.year < ctx.year)
    .sort((a, b) => b.year - a.year)[0];
  return prev ? { kind: "race", id: prev.id } : undefined;
}

export function GovernorCard({ c, ctx, live, prior }: { c: GovernorContest | null; ctx: CardCtx; live?: LiveContest; prior?: Party | null }) {
  if (!c && !live) return null;
  const race = findGeneral(ctx.races, ctx.year, "governor");
  const ref = raceRef(race, ctx.year, ctx.state, "governor");
  const priorTo = priorGovernorRace(ctx);
  return (
    <div className="card hp-contest">
      <CardHead ctx={ctx} office="governor" title="Governor">
        {live ? <DrillLink to={ref}>{contestStatus(live)}</DrillLink> : c ? <DrillLink to={ref}>{fmtInt(c.total)} votes</DrillLink> : null}
      </CardHead>
      {live ? (
        <>
          <LeadLine c={live} prior={prior} race={race} fallback={ref} priorTo={priorTo} />
          <LiveCandidateList c={live} race={race} fallback={ref} ctx={ctx} office="governor" />
          <SourceLine c={live} />
        </>
      ) : c ? (
        <>
          {c.marginPct != null && c.top.length ? (
            <p className="call called hp-call">
              Winner: <DrillLink to={candRef(race, c.top[0][0], ref)}>{c.top[0][0]}</DrillLink> ({PARTY_META[c.top[0][1]].short}){" "}
              <DrillLink to={ref}>{leadLabel(c.top[0][1], c.marginPct)}</DrillLink>
              {c.winner ? <FlipMark prior={prior} party={c.winner} called to={priorTo} /> : null}
            </p>
          ) : null}
          <CandidateList top={c.top} total={c.total} race={race} fallback={ref} ctx={ctx} office="governor" />
        </>
      ) : null}
    </div>
  );
}

/** Previous race for the seat a Senate contest is for (from the seat holder's election year and class). */
export type SenatePriorRace = (special: boolean) => DatumRef | undefined;

export function SenateCard({
  c,
  ctx,
  live,
  prior,
  priorRace,
}: {
  c: SenateContest[] | null;
  ctx: CardCtx;
  live?: LiveContest[];
  prior?: (special: boolean) => Party | null;
  priorRace?: SenatePriorRace;
}) {
  if (live?.length) {
    return (
      <div className="card hp-contest">
        <CardHead ctx={ctx} office="senate" title="U.S. Senate">
          {live.length === 1 ? (
            <DrillLink to={raceRef(findGeneral(ctx.races, ctx.year, "senate", Boolean(live[0].special)), ctx.year, ctx.state, "senate", Boolean(live[0].special))}>{contestStatus(live[0])}</DrillLink>
          ) : (
            `${live.length} races`
          )}
        </CardHead>
        <div className="contest hp-races">
          {live.map((lc, i) => {
            const special = Boolean(lc.special);
            const race = findGeneral(ctx.races, ctx.year, "senate", special);
            const ref = raceRef(race, ctx.year, ctx.state, "senate", special);
            return (
              <div key={i}>
                {live.length > 1 || special ? (
                  <h3 className="hp-h3">
                    <DrillLink to={ref}>{special ? "Special election" : "Regular election"}</DrillLink> · {contestStatus(lc)}
                  </h3>
                ) : null}
                <LeadLine c={lc} prior={prior?.(special)} race={race} fallback={ref} priorTo={priorRace?.(special)} />
                <LiveCandidateList c={lc} race={race} fallback={ref} ctx={ctx} office="senate" />
                <SourceLine c={lc} />
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  if (!c?.length) return null;
  return (
    <div className="card hp-contest">
      <CardHead ctx={ctx} office="senate" title="U.S. Senate">
        {c.length === 1 ? <DrillLink to={raceRef(findGeneral(ctx.races, ctx.year, "senate", c[0].special), ctx.year, ctx.state, "senate", c[0].special)}>{fmtInt(c[0].total)} votes</DrillLink> : `${c.length} races`}
      </CardHead>
      <div className="contest hp-races">
        {c.map((sc, i) => {
          const race = findGeneral(ctx.races, ctx.year, "senate", sc.special);
          const ref = raceRef(race, ctx.year, ctx.state, "senate", sc.special);
          const runoff = findRunoff(ctx.races, ctx.year, "senate", sc.special);
          const runoffRef: DatumRef = runoff ? { kind: "race", id: runoff.id } : { kind: "race", year: ctx.year, state: ctx.state, office: "senate", seat: sc.special ? "special" : null, stage: "runoff" };
          return (
            <div key={i}>
              {c.length > 1 || sc.special ? (
                <h3 className="hp-h3">
                  <DrillLink to={ref}>{sc.special ? "Special election" : "Regular election"}</DrillLink> · <DrillLink to={ref}>{fmtInt(sc.total)} votes</DrillLink>
                  {sc.unofficial ? " · unofficial in source" : ""}
                </h3>
              ) : null}
              {sc.uncontested ? (
                <p className="muted small">
                  <DrillLink to={ref}>Uncontested.</DrillLink> The source records no vote count.
                </p>
              ) : (
                <>
                  {sc.marginPct != null && sc.top.length ? (
                    <p className="call called hp-call">
                      Winner:{" "}
                      {sc.runoff ? (
                        <DrillLink to={candRef(runoff ?? race, sc.runoff, runoffRef)}>{sc.runoff}</DrillLink>
                      ) : (
                        <DrillLink to={candRef(race, sc.top[0][0], ref)}>{sc.top[0][0]}</DrillLink>
                      )}{" "}
                      ({PARTY_META[sc.winner ?? sc.top[0][1]].short})
                      {sc.runoff ? (
                        <>
                          {" "}
                          <DrillLink to={runoffRef}>after a runoff</DrillLink>
                        </>
                      ) : (
                        <>
                          {" "}
                          <DrillLink to={ref}>{leadLabel(sc.top[0][1], sc.marginPct)}</DrillLink>
                        </>
                      )}
                      {prior && sc.winner ? <FlipMark prior={prior(sc.special)} party={sc.winner} called to={priorRace?.(sc.special)} /> : null}
                    </p>
                  ) : null}
                  <CandidateList top={sc.top} total={sc.total} race={race} fallback={ref} ctx={ctx} office="senate" />
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function districtName(seat: string): string {
  return seat === "00" ? "At-large" : `District ${Number(seat)}`;
}

/** Every district: winner (person), party, lead (race), from data/races/XX.json, or the summary in the history dataset. */
function DistrictList({ ctx, c }: { ctx: CardCtx; c: HouseContest }) {
  const races = houseRaces(ctx.races, ctx.year);
  if (races.length) {
    const open = races.length <= 10;
    return (
      <details className="hp-districts" open={open}>
        <summary>
          {open ? "District by district" : `All ${races.filter((r) => r.stage === "general" && !r.special).length} districts`}
          {races.some((r) => r.special || r.stage !== "general") ? " (and specials)" : ""}
        </summary>
        <ul className="hp-dlist">
          {races.map((r) => {
            const w = r.cands.find((x) => x.winner) ?? (r.cands.length ? [...r.cands].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1))[0] : undefined);
            const sh = (x: Race["cands"][number]) => shareOf(x, r.total ?? null);
            const second = r.cands.filter((x) => x !== w).sort((a, b) => (sh(b) ?? -1) - (sh(a) ?? -1))[0];
            const ws = w ? sh(w) : null;
            const lead = ws != null ? ws - ((second ? sh(second) : null) ?? 0) : null;
            const ref: DatumRef = { kind: "race", id: r.id };
            const tag = r.stage === "runoff" ? (r.special ? "special runoff" : "runoff") : r.special ? "special" : "";
            return (
              <li key={r.id}>
                <span className="swatch" aria-hidden="true" style={{ background: w ? partyColor(w.party) : "var(--map-none)" }} />
                <DrillLink className="hp-dname" to={{ kind: "district", code: districtCode(ctx.state, r.seat ?? "00"), era: r.era ?? null }}>
                  {districtName(r.seat ?? "00")}
                </DrillLink>
                <span className="hp-dwin">
                  {tag ? <span className="muted">({tag}) </span> : null}
                  {w ? (
                    <>
                      <DrillLink to={personRef(w.pid, ref)}>{w.name}</DrillLink>{" "}
                      <DrillLink className="pparty" to={partyRef(ctx, w.party, "house")}>
                        {PARTY_META[w.party].short}
                      </DrillLink>
                    </>
                  ) : (
                    <span className="muted">No result</span>
                  )}
                </span>
                <DrillLink className="tabular hp-dlead" to={ref}>
                  {r.cands.length === 1 ? "Unopposed" : leadLabel(w?.party, lead)}
                </DrillLink>
              </li>
            );
          })}
        </ul>
      </details>
    );
  }
  const winners = c.winners ? Object.entries(c.winners).sort(([a], [b]) => a.localeCompare(b)) : [];
  if (!winners.length) return null;
  return (
    <details className="hp-districts" open={winners.length <= 10}>
      <summary>{winners.length <= 10 ? "District by district" : `All ${winners.length} districts`}</summary>
      <ul className="hp-dlist">
        {winners.map(([d, [party, name, m]]) => {
          const ref: DatumRef = { kind: "race", year: ctx.year, state: ctx.state, office: "house", seat: d };
          return (
            <li key={d}>
              <span className="swatch" aria-hidden="true" style={{ background: partyColor(party) }} />
              <DrillLink className="hp-dname" to={{ kind: "district", state: ctx.state, district: d }}>
                {districtName(d)}
              </DrillLink>
              <span className="hp-dwin">
                <DrillLink to={ref}>{name}</DrillLink>{" "}
                <DrillLink className="pparty" to={partyRef(ctx, party, "house")}>
                  {PARTY_META[party].short}
                </DrillLink>
              </span>
              <DrillLink className="tabular hp-dlead" to={ref}>
                {leadLabel(party, m)}
              </DrillLink>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function LiveDistrictList({ ctx, live }: { ctx: CardCtx; live: LiveHouse }) {
  const entries = Object.entries(live.districts).sort(([a], [b]) => Number(a) - Number(b));
  return (
    <details className="hp-districts" open={entries.length <= 10}>
      <summary>{entries.length <= 10 ? "District by district" : `All ${entries.length} districts`}</summary>
      <ul className="hp-dlist">
        {entries.map(([d, lc]) => {
          const lead = contestLead(lc);
          const runoff = Boolean(lc.runoff || lead?.runoff);
          const race = ctx.races?.find((r) => r.year === ctx.year && r.office === "house" && r.seat === d && r.stage === "general" && !r.special);
          const ref: DatumRef = race ? { kind: "race", id: race.id } : { kind: "race", year: ctx.year, state: ctx.state, office: "house", seat: d };
          return (
            <li key={d}>
              <span className="swatch" aria-hidden="true" style={{ background: lead && !runoff ? partyColor(lead.party) : "var(--map-none)" }} />
              <DrillLink className="hp-dname" to={{ kind: "district", state: ctx.state, district: d }}>
                {districtName(d)}
              </DrillLink>
              <span className="hp-dwin">
                {runoff ? (
                  <>
                    Runoff:{" "}
                    {lc.cands
                      .filter((x) => x.advanced)
                      .map((x, i) => (
                        <span key={x.name}>
                          {i ? " vs " : ""}
                          <DrillLink to={candRef(race, x.name, ref)}>{x.name}</DrillLink> ({PARTY_META[x.party].short})
                        </span>
                      ))}
                  </>
                ) : lead ? (
                  <>
                    {lead.called ? (
                      <>
                        <span aria-hidden="true">✓ </span>
                        <span className="sr-only">{TERMS.called}: </span>
                      </>
                    ) : null}
                    <DrillLink to={candRef(race, lead.name, ref)}>{lead.name}</DrillLink>{" "}
                    <DrillLink className="pparty" to={partyRef(ctx, lead.party, "house")}>
                      {PARTY_META[lead.party].short}
                    </DrillLink>
                    {lead.called ? "" : <span className="muted"> leading</span>}
                  </>
                ) : (
                  <span className="muted">No count yet</span>
                )}
              </span>
              <DrillLink className="tabular hp-dlead" to={ref}>
                {lead?.votes != null ? `${fmtInt(lead.votes)} · ${contestStatus(lc)}` : contestStatus(lc)}
              </DrillLink>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function HouseCard({ c, ctx, live }: { c: HouseContest | null; ctx: CardCtx; live?: LiveHouse }) {
  const summary = live ? summarizeHouse(live) : null;
  if (!c && !live) return null;
  const seatsRef = officeRef(ctx, "house");
  const max = c ? Math.max(1, ...PARTIES.map((q) => c.parties[q])) : 1;
  return (
    <div className="card hp-contest">
      <CardHead ctx={ctx} office="house" title="U.S. House">
        {summary ? (
          <DrillLink to={seatsRef}>
            {summary.called} of {summary.seatsTotal} {TERMS.called.toLowerCase()} · {summary.districtsWithVotes} with votes · {summary.districtsReporting} fully reported
            {summary.runoff ? ` · ${summary.runoff} runoff` : ""}
          </DrillLink>
        ) : c ? (
          <DrillLink to={seatsRef}>
            {c.districts} district{c.districts === 1 ? "" : "s"} · {fmtInt(c.total)} votes
          </DrillLink>
        ) : null}
      </CardHead>
      {c ? (
        <div className="contest hp-house-parties">
          {PARTIES.filter((p) => c.parties[p] > 0).map((p) => (
            <div className="cand" key={p}>
              <span className="swatch" aria-hidden="true" style={{ background: partyColor(p) }} />
              <span className="pname">
                <DrillLink to={partyRef(ctx, p, "house")}>{PARTY_META[p].label} candidates</DrillLink>
                {c.seats[p] ? (
                  <span className="hp-seats">
                    <DrillLink to={seatsRef}>
                      {live ? `${TERMS.called.toLowerCase()} or leading in ` : ""}
                      {c.seats[p]} seat{c.seats[p] === 1 ? "" : "s"}
                    </DrillLink>
                  </span>
                ) : null}
              </span>
              <DrillLink className="tabular" to={seatsRef}>
                {fmtInt(c.parties[p])}
              </DrillLink>
              <DrillLink className="tabular muted" to={seatsRef}>
                {shareText(c.parties[p], c.total)}
              </DrillLink>
              <span className="bar-bg" aria-hidden="true">
                <i style={{ width: `${(c.parties[p] / max) * 100}%`, background: partyColor(p) }} />
              </span>
            </div>
          ))}
        </div>
      ) : live ? (
        <p className="muted small">
          Candidates are listed for {Object.keys(live.districts).length} districts, but no vote counts have been posted yet
          {summary && summary.called ? `; ${summary.called} of ${summary.seatsTotal} are ${TERMS.called.toLowerCase()}` : ""}.
        </p>
      ) : null}
      {live ? (
        <>
          <LiveDistrictList ctx={ctx} live={live} />
          <SourceLine c={live} />
        </>
      ) : c ? (
        <>
          <p className="muted small hp-house-note">
            Seats won:{" "}
            {(Object.keys(c.seats) as Party[])
              .filter((p) => c.seats[p] > 0)
              .map((p, i) => (
                <span key={p}>
                  {i ? " · " : ""}
                  <DrillLink to={partyRef(ctx, p, "house")}>
                    {PARTY_META[p].short} {c.seats[p]}
                  </DrillLink>
                </span>
              ))}
            . Winners are the leading candidate in each district's November vote.
          </p>
          <DistrictList ctx={ctx} c={c} />
        </>
      ) : null}
    </div>
  );
}
