import { useState } from "react";
import { LIVE_YEAR, PARTIES, PARTY_META, YEARS, liveFile, margin, marginLabel, n, pct, share, stateCycle, stateList, statePartyVotes, usCycle, usPartyVotes } from "../lib/data";
import { governorPrior, liveHouseSeats, senatePrior, senatePriorFor } from "../lib/balance";
import { GOVERNOR_2026, SENATE_REGULAR_2026, SENATE_SPECIAL_2026, contestLead, contestStatus } from "../lib/live";
import { partyColor } from "./PartyChart";
import { FlipMark } from "./Contests";
import type { Office, Party, PartyVotes, StateCycle, UsCycle } from "../lib/types";

export type RaceSummary = {
  name: string;
  party: Party;
  marginPct: number | null;
  status: string;
  /** Decided: a media call recorded on Wikipedia (2026) or a certified/final result (earlier cycles). */
  called: boolean;
  /** 2026 race headed to a runoff: neither called nor leading. */
  runoff: boolean;
  /** Names of the candidates who advanced to the runoff. */
  advanced: string[];
  prior: Party | null;
  votes: number | null;
};

/** True when a decided race changed the seat's party. Uncalled leaders never count as flips. */
export function isFlip(r: RaceSummary | null | undefined): boolean {
  return Boolean(r && r.called && !r.runoff && r.prior != null && r.party !== r.prior);
}

/** Winner (or leader), margin, status and prior party for one state and office in a year. */
export function raceSummary(abbr: string, office: Office, year: number): RaceSummary | null {
  const c = stateCycle(abbr, year);
  if (!c) return null;
  if (year === LIVE_YEAR) {
    const ls = liveFile()?.states[abbr];
    // Senate: the race on the 2026 calendar (regular, or the FL/OH special), even if a feed did not flag it special.
    const wantSpecial = SENATE_SPECIAL_2026.has(abbr) && !SENATE_REGULAR_2026.has(abbr);
    const contest = office === "senate" ? (ls?.senate?.find((x) => Boolean(x.special) === wantSpecial) ?? ls?.senate?.[0]) : office === "governor" ? ls?.governor : undefined;
    if (!contest) return null;
    const lead = contestLead(contest);
    const runoff = Boolean(contest.runoff || lead?.runoff);
    const advanced = runoff ? contest.cands.filter((x) => x.advanced) : [];
    // A runoff with no vote counts still shows, with the first advancing candidate as the nominal name.
    const top = lead ?? (runoff ? (advanced[0] ?? contest.cands[0]) : null);
    if (!top) return null;
    const prior = office === "senate" ? senatePrior(abbr, Boolean(contest.special)) : governorPrior(abbr, year);
    return {
      name: top.name,
      party: top.party,
      marginPct: lead?.marginPct ?? null,
      status: contestStatus(contest),
      called: Boolean(lead?.called) && !runoff,
      runoff,
      advanced: advanced.map((x) => x.name),
      prior,
      votes: top.votes,
    };
  }
  if (office === "senate") {
    const contest = c.senate?.find((x) => !x.special) ?? c.senate?.[0];
    if (!contest?.top?.length) return null;
    const prior = senatePriorFor(abbr, year, contest.special);
    return { name: contest.runoff ?? contest.top[0][0], party: contest.winner ?? contest.top[0][1], marginPct: contest.marginPct ?? null, status: contest.runoff ? "Decided in runoff" : "Certified", called: true, runoff: false, advanced: [], prior, votes: contest.top[0][2] };
  }
  if (office === "governor") {
    const g = c.governor;
    if (!g?.top?.length) return null;
    return { name: g.top[0][0], party: g.winner ?? g.top[0][1], marginPct: g.marginPct ?? null, status: g.source === "wikipedia" ? "Final" : "Certified", called: true, runoff: false, advanced: [], prior: governorPrior(abbr, year), votes: g.top[0][2] };
  }
  return null;
}

function votersNote(c: StateCycle | UsCycle | undefined): string {
  if (!c || c.voters == null) return "";
  if ("votersKind" in c) return c.votersKind === "ballots" ? "" : "†";
  return c.votersBallots === c.votersStates ? "" : "†";
}

/** Enter or Space activates a focusable non-button element. */
function onActivate(fn: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };
}

/** One row per election cycle for a state or the nation. */
export function CycleTable({ abbr, office, year, years, onPickYear }: { abbr: string | null; office: Office; year: number; years?: number[]; onPickYear: (y: number) => void }) {
  const list = years && years.includes(2026) ? [...YEARS, 2026] : YEARS;
  const rows = list.map((y) => {
    const c = abbr ? stateCycle(abbr, y) : usCycle(y);
    const pv = abbr ? statePartyVotes(c as StateCycle | undefined, office) : usPartyVotes(c as UsCycle | undefined, office);
    return { y, c, pv };
  });
  const regStatesNote = (c: StateCycle | UsCycle | undefined) => {
    if (!c) return "";
    if ("regStates" in c) return c.reg != null && c.regStates < 50 ? "‡" : "";
    return c.regMissing ? "‡" : "";
  };
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Cycle</th>
            <th>Registered</th>
            <th>Voters</th>
            <th>VEP turnout</th>
            <th>CPS reg. rate</th>
            <th>Office total</th>
            {PARTIES.map((p) => (
              <th key={p}>
                <span className="pchip" style={{ background: partyColor(p) }} />
                {PARTY_META[p].short}
              </th>
            ))}
            <th>Margin</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ y, c, pv }) => (
            <tr key={y} className={`clickable${y === year ? " picked" : ""}`} tabIndex={0} aria-current={y === year ? "true" : undefined} onClick={() => onPickYear(y)} onKeyDown={onActivate(() => onPickYear(y))}>
              <td>{y}{c?.pending ? " (live)" : ""}</td>
              <td>
                {n(c?.reg)}
                {regStatesNote(c)}
              </td>
              <td>
                {n(c?.voters)}
                {votersNote(c)}
              </td>
              <td>{abbr ? pct((c as StateCycle | undefined)?.vepRate) : c && c.vep && c.voters ? pct((c.voters / c.vep) * 100) : "—"}</td>
              <td>{abbr ? pct((c as StateCycle | undefined)?.regCpsPct) : "—"}</td>
              <td>{pv ? n(pv.total) : "—"}</td>
              {PARTIES.map((p) => (
                <td key={p} title={pv ? share(pv.parties[p], pv.total) : undefined}>
                  {pv ? n(pv.parties[p]) : "—"}
                </td>
              ))}
              <td>
                {(() => {
                  // An independent or third-party winner has no D-R margin: show the winner's own lead.
                  if (pv && abbr && y !== LIVE_YEAR && (office === "senate" || office === "governor")) {
                    const r = raceSummary(abbr, office, y);
                    if (r && r.party !== "D" && r.party !== "R" && r.marginPct != null) return `${r.party} +${r.marginPct.toFixed(1)}`;
                    if (r && r.status === "Decided in runoff") return `${r.party} won runoff`;
                  }
                  if (pv) return marginLabel(margin(pv));
                  if (abbr && y === LIVE_YEAR && (office === "senate" || office === "governor")) {
                    const r = raceSummary(abbr, office, y);
                    if (r?.runoff) return `Runoff${r.advanced.length ? `: ${r.advanced.join(" vs ")}` : ""}`;
                    if (r) return `${r.called ? "✓ " : ""}${r.name} (${r.party})${r.marginPct != null ? ` +${r.marginPct.toFixed(1)}` : ""}${r.called ? "" : " leading"}`;
                  }
                  return "No race";
                })()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small" style={{ marginTop: 8 }}>
        † Votes for the highest office on the ballot, because no total ballots-counted figure was published. ‡ Some jurisdictions did not report
        registration that year, so the total is low. Registered voters are official counts (EAC) from 2004 on; before that no official statewide
        series exists, so the Census CPS reported-registration rate is shown instead.
      </p>
    </div>
  );
}

type SortKey = "name" | "reg" | "voters" | "turnout" | "margin" | "total";
type Filter = "all" | "flipped" | "remaining" | "close";

/** One row per state for the selected year. */
export function StateTable({ office, year, selected, onPick }: { office: Office; year: number; selected: string | null; onPick: (abbr: string) => void }) {
  const [sort, setSort] = useState<SortKey>("name");
  const [dir, setDir] = useState<1 | -1>(1);
  const [filter, setFilter] = useState<Filter>("all");
  const isLive = year === LIVE_YEAR;
  const raceOffice = office === "senate" || office === "governor";
  const rows = stateList
    .map((s) => {
      const c = stateCycle(s.abbr, year);
      const pv = statePartyVotes(c, office);
      const race = raceOffice ? raceSummary(s.abbr, office, year) : null;
      const seats = isLive && office === "house" ? liveHouseSeats(s.abbr) : null;
      const up = office === "senate" ? SENATE_REGULAR_2026.has(s.abbr) || SENATE_SPECIAL_2026.has(s.abbr) : office === "governor" ? GOVERNOR_2026.includes(s.abbr) : false;
      return { ...s, c, pv, m: margin(pv), race, seats, up, flipped: isFlip(race) };
    })
    .filter((r) => {
      if (filter === "all") return true;
      if (filter === "flipped") return r.flipped;
      if (filter === "remaining") {
        if (!isLive) return false;
        if (raceOffice) return r.race != null ? !r.race.called : r.up;
        return office === "house" && r.seats != null && r.seats.called < r.seats.seatsTotal;
      }
      if (filter === "close") return r.race?.marginPct != null && Math.abs(r.race.marginPct) < 5;
      return true;
    });
  const key = (r: (typeof rows)[number]): number | string => {
    switch (sort) {
      case "name":
        return r.name;
      case "reg":
        return r.c?.reg ?? -1;
      case "voters":
        return r.c?.voters ?? -1;
      case "turnout":
        return r.c?.vepRate ?? -1;
      case "total":
        return r.pv?.total ?? -1;
      case "margin":
        return r.m ?? 99;
    }
  };
  rows.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const cmp = typeof ka === "string" ? ka.localeCompare(kb as string) : ka - (kb as number);
    return cmp * dir;
  });
  const toggleSort = (k: SortKey) => {
    if (sort === k) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSort(k);
      setDir(k === "name" ? 1 : -1);
    }
  };
  const th = (k: SortKey, label: string) => (
    <th
      className="sortable"
      tabIndex={0}
      aria-sort={sort === k ? (dir === 1 ? "ascending" : "descending") : "none"}
      title={`Sort by ${label.toLowerCase()}`}
      onClick={() => toggleSort(k)}
      onKeyDown={onActivate(() => toggleSort(k))}
    >
      {label}
      <span aria-hidden="true">{sort === k ? (dir === 1 ? " ↑" : " ↓") : ""}</span>
    </th>
  );
  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: "All" },
    ...(raceOffice ? [{ id: "flipped" as Filter, label: "Flipped" }, { id: "close" as Filter, label: "Within 5 pts" }] : []),
    ...(isLive ? [{ id: "remaining" as Filter, label: "Not called" }] : []),
  ];
  return (
    <div className="table-wrap">
      {filters.length > 1 ? (
        <div className="seg" role="group" aria-label="Filter" style={{ marginBottom: 10 }}>
          {filters.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      ) : null}
      <table>
        <thead>
          <tr>
            {th("name", "State")}
            {raceOffice ? <th>{isLive ? "Leader / projected" : "Winner"}</th> : null}
            {raceOffice ? <th>Lead</th> : null}
            {raceOffice && isLive ? <th>Status</th> : null}
            {isLive && office === "house" ? <th>Seats (D–R)</th> : null}
            {th("reg", "Registered")}
            {th("voters", "Voters")}
            {th("turnout", "VEP turnout")}
            {th("total", "Office total")}
            <th>Dem</th>
            <th>Rep</th>
            <th>Other</th>
            {th("margin", "Margin")}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={12} className="muted">
                No states match.
              </td>
            </tr>
          ) : null}
          {rows.map((r) => {
            const other = r.pv ? r.pv.total - r.pv.parties.D - r.pv.parties.R : null;
            return (
              <tr key={r.abbr} className={`clickable${selected === r.abbr ? " picked" : ""}`} tabIndex={0} aria-label={`Open ${r.name}`} onClick={() => onPick(r.abbr)} onKeyDown={onActivate(() => onPick(r.abbr))}>
                <td>{r.name}</td>
                {raceOffice ? (
                  <td style={{ textAlign: "left" }}>
                    {r.race?.runoff ? (
                      <>
                        <span className="pchip" style={{ background: "var(--mid-runoff, #b9b8b0)" }} />
                        Runoff{r.race.advanced.length ? `: ${r.race.advanced.join(" vs ")}` : ""}
                        {r.race.prior ? <span className="lead-note">{r.race.prior}-held</span> : null}
                      </>
                    ) : r.race ? (
                      <>
                        <span className="pchip" style={{ background: partyColor(r.race.party) }} />
                        {r.race.called ? "✓ " : ""}
                        {r.race.name} <span className="muted">({PARTY_META[r.race.party].short})</span>
                        <FlipMark prior={r.race.prior} party={r.race.party} called={r.race.called} />
                      </>
                    ) : (
                      <span className="muted">{isLive ? "No count yet" : "No race"}</span>
                    )}
                  </td>
                ) : null}
                {raceOffice ? <td>{r.race?.marginPct != null ? `+${r.race.marginPct.toFixed(1)}` : "—"}</td> : null}
                {raceOffice && isLive ? <td className={`call${r.race?.called ? " called" : ""}`}>{r.race ? (r.race.runoff ? "Runoff" : r.race.called ? "Projected" : r.race.status) : r.up ? "No count yet" : "—"}</td> : null}
                {isLive && office === "house" ? (
                  <td>
                    {r.seats && (r.seats.districtsWithVotes || r.seats.called)
                      ? `${r.seats.seats.D}–${r.seats.seats.R}${r.seats.seats.I + r.seats.seats.O + r.seats.seats.L + r.seats.seats.G ? `–${r.seats.seats.I + r.seats.seats.O + r.seats.seats.L + r.seats.seats.G}` : ""} of ${r.seats.seatsTotal} · ${r.seats.called === r.seats.seatsTotal ? "all called" : `${r.seats.called} called`}${r.seats.runoff ? ` · ${r.seats.runoff} runoff` : ""}`
                      : "—"}
                  </td>
                ) : null}
                <td>
                  {n(r.c?.reg)}
                  {r.c?.regMissing ? "‡" : ""}
                </td>
                <td>
                  {n(r.c?.voters)}
                  {votersNote(r.c)}
                </td>
                <td>{pct(r.c?.vepRate)}</td>
                <td>{r.pv ? n(r.pv.total) : "—"}</td>
                <td>{r.pv ? share(r.pv.parties.D, r.pv.total) : "—"}</td>
                <td>{r.pv ? share(r.pv.parties.R, r.pv.total) : "—"}</td>
                <td>{other != null && r.pv ? share(other, r.pv.total) : "—"}</td>
                <td>
                  {r.race && r.race.party !== "D" && r.race.party !== "R" && r.race.marginPct != null ? (
                    <>
                      <span className="rail" aria-hidden="true" /> {r.race.party} +{r.race.marginPct.toFixed(1)}
                    </>
                  ) : (
                    <>
                      <MarginRail m={r.m} /> {marginLabel(r.m)}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MarginRail({ m }: { m: number | null }) {
  if (m == null) return <span className="rail" />;
  const half = Math.min(50, Math.abs(m) * 100);
  return (
    <span className="rail" aria-hidden="true">
      <i style={m < 0 ? { right: "50%", width: `${half}%`, background: "var(--D)" } : { left: "50%", width: `${half}%`, background: "var(--R)" }} />
    </span>
  );
}

export function partyTotals(p: PartyVotes) {
  return PARTIES.reduce((s, k) => s + p[k], 0);
}
