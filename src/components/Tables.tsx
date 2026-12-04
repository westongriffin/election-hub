import type { MouseEvent, ReactNode } from "react";
import { LIVE_YEAR, OFFICE_META, PARTIES, PARTY_META, YEARS, liveFile, margin, stateCycle, stateList, statePartyVotes, usCycle, usPartyVotes } from "../lib/data";
import { governorPrior, liveHouseSeats, senatePrior, senatePriorFor } from "../lib/balance";
import { SENATE_REGULAR_2026, SENATE_SPECIAL_2026, contestLead, contestStatus } from "../lib/live";
import { fmtInt, fmtPct } from "../lib/format";
import { updateRoute, useRoute, type Route } from "../lib/route";
import type { DatumRef } from "../lib/links";
import { leadLabel, officeRef, rdMargin, registrationRef, totalRef, turnoutRef, up2026, viewRef, voteSources, votersRef } from "../lib/maps-tables/refs";
import { partyColor } from "./PartyChart";
import { FlipMark } from "./Contests";
import { DrillLink } from "./DrillLink";
import { ScrollTable, SortTh } from "./maps-tables/ScrollTable";
import { SourceLine } from "./maps-tables/SourceLine";
import type { Office, Party, PartyVotes, StateCycle, UsCycle } from "../lib/types";
import "../styles/maps-tables.css";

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

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const plainClick = (e: MouseEvent) => !(e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

/** Row click as a mouse convenience: ignored when the click was on a link or button inside the row. */
function rowClick(fn: () => void) {
  return (e: MouseEvent<HTMLTableRowElement>) => {
    if (!plainClick(e) || (e.target as Element).closest("a, button, input, select")) return;
    fn();
  };
}

const shareOf = (part: number, total: number): string => (total ? fmtPct((part / total) * 100) : "—");

/** A value that links when it exists and reads "—" (plain) when it does not. */
function Val({ v, to, title }: { v: string; to: DatumRef | null; title?: string }) {
  if (v === "—" || !to) return <>{v}</>;
  return (
    <DrillLink to={to} title={title}>
      {v}
    </DrillLink>
  );
}

function Note({ mark, text }: { mark: string; text: string }) {
  return (
    <sup className="mt-fn" title={text}>
      {mark}
      <span className="sr-only"> ({text})</span>
    </sup>
  );
}

const NOTE_VOTERS = "highest-office vote; no ballots-counted total";
const NOTE_REG = "some jurisdictions did not report";

function votersNote(c: StateCycle | UsCycle | undefined): string {
  if (!c || c.voters == null) return "";
  if ("votersKind" in c) return c.votersKind === "ballots" ? "" : "†";
  return c.votersBallots === c.votersStates ? "" : "†";
}

/** Diverging rail: Republican share minus Democratic share, zero line fixed in the middle, 50 points to each end. */
function MarginRail({ m }: { m: number | null }) {
  const half = m == null ? 0 : Math.min(50, Math.abs(m) * 100);
  return (
    <span className="mt-rail mt-rail-div" aria-hidden="true">
      {m != null && half > 0 ? <i style={m < 0 ? { right: "50%", width: `${half}%`, background: "var(--D)" } : { left: "50%", width: `${half}%`, background: "var(--R)" }} /> : null}
    </span>
  );
}

/** One-sided rail: the winner's lead over the runner-up (0 to 50 points), in the winner's colour; zero line at the left. */
function LeadRail({ party, pts }: { party: Party; pts: number | null }) {
  const w = pts == null ? 0 : Math.min(100, Math.abs(pts) * 2);
  return (
    <span className="mt-rail mt-rail-lead" aria-hidden="true">
      {w > 0 ? <i style={{ left: 0, width: `${w}%`, background: partyColor(party) }} /> : null}
    </span>
  );
}

function MarginCell({ rail, label, to, muted }: { rail: ReactNode; label: string; to: DatumRef | null; muted?: boolean }) {
  return (
    <span className="mt-mcell">
      {rail}
      <span className={`mt-mlabel${muted ? " muted" : ""}`}>
        <Val v={label} to={to} />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Address-backed view settings (sort and filter are kept in the query so a view can be shared)
// ---------------------------------------------------------------------------

function useViewParams(): { get: (k: string) => string | null; set: (patch: Record<string, string | null>) => void } {
  const route = useRoute();
  const extra = route.page === "us" || route.page === "state" ? (route.extra ?? {}) : {};
  return {
    get: (k) => extra[k] ?? null,
    set: (patch) =>
      updateRoute((r: Route) => {
        if (r.page !== "us" && r.page !== "state") return r;
        const ex: Record<string, string> = { ...(r.extra ?? {}) };
        for (const [k, v] of Object.entries(patch)) {
          if (v == null) delete ex[k];
          else ex[k] = v;
        }
        const { extra: _old, ...rest } = r;
        void _old;
        return Object.keys(ex).length ? { ...rest, extra: ex } : rest;
      }),
  };
}

// ---------------------------------------------------------------------------
// Cycle table: one row per election cycle, for a state or the nation
// ---------------------------------------------------------------------------

/** One row per election cycle for a state or the nation. */
export function CycleTable({
  abbr,
  office,
  year,
  years,
  onPickYear,
  id,
  labelledBy,
}: {
  abbr: string | null;
  office: Office;
  year: number;
  /** Years the office has a race (the year link changes the view only for these). */
  years?: number[];
  onPickYear: (y: number) => void;
  id?: string;
  /** Id of the heading that names the table (the card's h2). */
  labelledBy?: string;
}) {
  const list = years && years.includes(LIVE_YEAR) ? [...YEARS, LIVE_YEAR] : YEARS;
  const valid = (y: number) => (years ? years.includes(y) : true);
  const rows = list.map((y) => {
    const c = abbr ? stateCycle(abbr, y) : usCycle(y);
    const pv = abbr ? statePartyVotes(c as StateCycle | undefined, office) : usPartyVotes(c as UsCycle | undefined, office);
    return { y, c, pv };
  });
  const regNote = (c: StateCycle | UsCycle | undefined) => {
    if (!c) return false;
    if ("regStates" in c) return c.reg != null && c.regStates < 50;
    return Boolean(c.regMissing);
  };
  // Party columns that are empty in every cycle (e.g. Green for the legislature) are left out.
  const parties = PARTIES.filter((p) => p === "D" || p === "R" || rows.some((r) => (r.pv?.parties[p] ?? 0) > 0));
  const showCps = abbr != null && rows.some((r) => (r.c as StateCycle | undefined)?.regCpsPct != null);
  const sources = [...voteSources(office, 2022), ...voteSources(office, 2024), ...(list.includes(LIVE_YEAR) ? voteSources(office, LIVE_YEAR) : []), "eavs", "uf-turnout", ...(showCps ? ["cps"] : [])];

  return (
    <>
      <ScrollTable id={id} labelledBy={labelledBy} label={labelledBy ? undefined : `${abbr ? abbr : "Nation"}, cycle by cycle: ${OFFICE_META[office].label}`}>
        <table className="mt-t">
          <thead>
            <tr>
              <th scope="col">Cycle</th>
              <th scope="col">{OFFICE_META[office].short} margin</th>
              {parties.map((p) => (
                <th scope="col" key={p}>
                  <span className="pchip" style={{ background: partyColor(p) }} aria-hidden="true" />
                  {PARTY_META[p].short}
                </th>
              ))}
              <th scope="col">Votes for office</th>
              <th scope="col">Registered</th>
              <th scope="col">Voters</th>
              <th scope="col">Turnout</th>
              {showCps ? <th scope="col">Survey: registered</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ y, c, pv }) => {
              const ok = valid(y);
              const race = officeRef(abbr, office, y);
              // Statewide (or national) sums: the race page for one contest, else the view whose office-vote tile shows the sum.
              const total = totalRef(abbr, office, y);
              const sc = abbr ? (c as StateCycle | undefined) : undefined;
              const vep = abbr ? (sc?.vepRate ?? null) : c && c.vep && c.voters ? (c.voters / c.vep) * 100 : null;
              return (
                <tr key={y} className={`${ok ? "mt-click" : ""}${y === year ? " picked" : ""}`} onClick={ok ? rowClick(() => onPickYear(y)) : undefined}>
                  <th scope="row">
                    <DrillLink
                      to={ok ? viewRef(abbr, office, y) : { kind: "year", year: y }}
                      aria-current={y === year ? "true" : undefined}
                      title={ok ? `Show ${y}` : `${OFFICE_META[office].label}: no race in ${y}. Open the ${y} elections overview`}
                      onClick={
                        ok
                          ? (e) => {
                              if (!plainClick(e)) return;
                              e.preventDefault();
                              onPickYear(y);
                            }
                          : undefined
                      }
                    >
                      {y}
                    </DrillLink>
                    {c?.pending ? <span className="mt-live-tag">live</span> : null}
                  </th>
                  <td>
                    {(() => {
                      // An independent or third-party winner has no D-R margin: show the winner's own lead.
                      if (pv && abbr && y !== LIVE_YEAR && (office === "senate" || office === "governor")) {
                        const r = raceSummary(abbr, office, y);
                        if (r && r.party !== "D" && r.party !== "R" && r.marginPct != null) return <Val v={leadLabel(r.party, r.marginPct)} to={race} />;
                        if (r && r.status === "Decided in runoff") return <Val v={`${r.party} won runoff`} to={officeRef(abbr, office, y, { runoff: true })} />;
                      }
                      if (pv) return <Val v={rdMargin(margin(pv))} to={total} />;
                      if (abbr && y === LIVE_YEAR && (office === "senate" || office === "governor")) {
                        const r = raceSummary(abbr, office, y);
                        if (r?.runoff) return <Val v={`Runoff${r.advanced.length ? `: ${r.advanced.join(" vs ")}` : ""}`} to={race} />;
                        if (r)
                          return (
                            <DrillLink to={race}>
                              {r.called ? (
                                <>
                                  <span aria-hidden="true">✓ </span>
                                  <span className="sr-only">Called: </span>
                                </>
                              ) : null}
                              {r.name} ({r.party}){r.marginPct != null ? ` +${r.marginPct.toFixed(1)}` : ""}
                              {r.called ? "" : " leading"}
                            </DrillLink>
                          );
                        if (up2026(abbr, office)) return <span className="muted">No count yet</span>;
                      }
                      return <span className="muted">No race</span>;
                    })()}
                  </td>
                  {parties.map((p) => (
                    <td key={p}>
                      {pv ? (
                        <Val v={fmtInt(pv.parties[p])} to={abbr && total.kind === "race" ? total : { kind: "party", party: p, office, year: y, state: abbr }} title={`${PARTY_META[p].label}: ${shareOf(pv.parties[p], pv.total)} of the vote`} />
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                  <td>{pv ? <Val v={fmtInt(pv.total)} to={total} /> : "—"}</td>
                  <td>
                    <Val v={fmtInt(c?.reg)} to={registrationRef(abbr, y)} />
                    {regNote(c) ? <Note mark="‡" text={NOTE_REG} /> : null}
                  </td>
                  <td>
                    <Val v={fmtInt(c?.voters)} to={votersRef(abbr, office, y, c)} />
                    {votersNote(c) ? <Note mark="†" text={NOTE_VOTERS} /> : null}
                  </td>
                  <td>
                    <Val v={fmtPct(vep)} to={turnoutRef(abbr, office, y)} />
                  </td>
                  {showCps ? (
                    <td>
                      <Val v={fmtPct(sc?.regCpsPct)} to={registrationRef(abbr, y)} />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
      <div className="mt-notes">
        <p>
          <strong>Margin:</strong> Republican share minus Democratic share of the {OFFICE_META[office].label} vote, in points (an independent winner shows their own lead).{" "}
          <strong>Turnout:</strong> voters as a share of the voting-eligible population (VEP).
          {showCps ? (
            <>
              {" "}
              <strong>Survey: registered:</strong> share of adults who told the Census Current Population Survey they were registered.
            </>
          ) : null}
        </p>
        <p>
          † Votes for the highest office on the ballot, because no total ballots-counted figure was published. ‡ Some jurisdictions did not report
          registration that year, so the total is low. Registered voters are official counts (EAC) from 2004 on; before that no official statewide
          series exists{showCps ? ", so the survey rate is shown instead" : ""}. Years without a {OFFICE_META[office].label} race open that year's overview.
        </p>
        <SourceLine ids={sources} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// State table: one row per state for a year
// ---------------------------------------------------------------------------

type SortKey = "name" | "margin" | "dem" | "rep" | "total" | "reg" | "voters" | "turnout";
const SORT_KEYS: SortKey[] = ["name", "margin", "dem", "rep", "total", "reg", "voters", "turnout"];
type Filter = "all" | "flipped" | "remaining" | "close";
const FILTERS: Filter[] = ["all", "flipped", "remaining", "close"];

/** One row per state for the selected year. */
export function StateTable({
  office,
  year,
  selected,
  onPick,
  id = "states-table",
  labelledBy,
}: {
  office: Office;
  year: number;
  selected: string | null;
  onPick: (abbr: string) => void;
  /** Id of the scroll region (the map's "Skip map" link moves focus here). */
  id?: string;
  /** Id of the heading that names the table (the card's h2). */
  labelledBy?: string;
}) {
  const view = useViewParams();
  const sortParam = view.get("sort") ?? "";
  const [sk, sd] = sortParam.split("-");
  const sort: SortKey = SORT_KEYS.includes(sk as SortKey) ? (sk as SortKey) : "name";
  const dir: 1 | -1 = sd === "desc" ? -1 : sd === "asc" ? 1 : sort === "name" || sort === "margin" ? 1 : -1;
  const fp = view.get("filter") as Filter | null;
  const isLive = year === LIVE_YEAR;
  const raceOffice = office === "senate" || office === "governor";
  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: "All" },
    ...(raceOffice ? [{ id: "flipped" as Filter, label: "Flipped" }, { id: "close" as Filter, label: "Within 5 pts" }] : []),
    ...(isLive ? [{ id: "remaining" as Filter, label: "Not called" }] : []),
  ];
  const filter: Filter = fp && FILTERS.includes(fp) && filters.some((f) => f.id === fp) ? fp : "all";

  const rows = stateList
    .map((s) => {
      const c = stateCycle(s.abbr, year);
      const pv = statePartyVotes(c, office);
      const race = raceOffice ? raceSummary(s.abbr, office, year) : null;
      const seats = isLive && office === "house" ? liveHouseSeats(s.abbr) : null;
      const up = isLive ? up2026(s.abbr, office) : pv != null || race != null;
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
    const pvShare = (p: "D" | "R") => (r.pv && r.pv.total ? r.pv.parties[p] / r.pv.total : -1);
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
      case "dem":
        return pvShare("D");
      case "rep":
        return pvShare("R");
      case "margin":
        // Race offices: closest first (the winner's lead). Others: R minus D. States without a race go last.
        if (raceOffice) return r.race?.marginPct != null ? Math.abs(r.race.marginPct) : r.m != null ? Math.abs(r.m * 100) : 999 * dir;
        return r.m ?? 99 * dir;
    }
  };
  rows.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const cmp = typeof ka === "string" ? ka.localeCompare(kb as string) : ka - (kb as number);
    return cmp * dir || a.name.localeCompare(b.name);
  });

  const toggleSort = (k: SortKey) => {
    const next: 1 | -1 = sort === k ? (dir === 1 ? -1 : 1) : k === "name" || k === "margin" ? 1 : -1;
    view.set({ sort: k === "name" && next === 1 ? null : `${k}-${next === 1 ? "asc" : "desc"}` });
  };
  const sortProps = { sort, dir, onSort: toggleSort };

  const marginHead = raceOffice ? (isLive ? "Lead" : "Winner's margin") : "Margin";
  const cols = 1 + (raceOffice ? 1 : 0) + (raceOffice && isLive ? 1 : 0) + (isLive && office === "house" ? 1 : 0) + 8;
  const sources = [...voteSources(office, year), "eavs", "uf-turnout"];

  const toolbar =
    filters.length > 1 ? (
      <div className="seg mt-filters" role="group" aria-label="Show states">
        {filters.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => view.set({ filter: f.id === "all" ? null : f.id })}>
            {f.label}
          </button>
        ))}
      </div>
    ) : null;

  return (
    <>
      <ScrollTable id={id} labelledBy={labelledBy} label={labelledBy ? undefined : `States in ${year}: ${OFFICE_META[office].label}`} toolbar={toolbar}>
        <table className="mt-t">
          <caption className="sr-only">
            States in {year}, {OFFICE_META[office].label}. {rows.length} {rows.length === 1 ? "state" : "states"} shown. Column headers sort the table.
          </caption>
          <thead>
            <tr>
              <SortTh k="name" label="State" {...sortProps} />
              <SortTh k="margin" label={marginHead} {...sortProps} className="mt-mhead" title={raceOffice ? "Winner's lead over the runner-up, in points" : "Republican share minus Democratic share, in points"} />
              {raceOffice ? <th scope="col">{isLive ? "Leader or called winner" : "Winner"}</th> : null}
              {raceOffice && isLive ? <th scope="col">Status</th> : null}
              {isLive && office === "house" ? <th scope="col">Seats (D–R)</th> : null}
              <SortTh k="dem" label="Dem" {...sortProps} />
              <SortTh k="rep" label="Rep" {...sortProps} />
              <th scope="col">Other</th>
              <SortTh k="total" label="Votes for office" {...sortProps} />
              <SortTh k="reg" label="Registered" {...sortProps} />
              <SortTh k="voters" label="Voters" {...sortProps} />
              <SortTh k="turnout" label="Turnout" {...sortProps} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={cols} className="muted mt-empty">
                  No states match this filter.
                </td>
              </tr>
            ) : null}
            {rows.map((r) => {
              const other = r.pv ? r.pv.total - r.pv.parties.D - r.pv.parties.R : null;
              const race = officeRef(r.abbr, office, year);
              const total = totalRef(r.abbr, office, year);
              const winnerRef = r.race && !isLive && r.race.status === "Decided in runoff" ? officeRef(r.abbr, office, year, { runoff: true }) : race;
              const none = isLive ? (r.up ? "No count yet" : "No race") : "No race";
              return (
                <tr key={r.abbr} className={`mt-click${selected === r.abbr ? " picked" : ""}`} onClick={rowClick(() => onPick(r.abbr))}>
                  <th scope="row">
                    <DrillLink
                      to={viewRef(r.abbr, office, year)}
                      aria-current={selected === r.abbr ? "true" : undefined}
                      onClick={(e) => {
                        if (!plainClick(e)) return;
                        e.preventDefault();
                        onPick(r.abbr);
                      }}
                    >
                      {r.name}
                    </DrillLink>
                  </th>
                  <td className="mt-mtd">
                    {raceOffice && r.race && !r.race.runoff && r.race.marginPct != null ? (
                      <MarginCell rail={<LeadRail party={r.race.party} pts={r.race.marginPct} />} label={leadLabel(r.race.party, r.race.marginPct)} to={race} />
                    ) : raceOffice && r.race && !isLive && r.race.status === "Decided in runoff" ? (
                      <MarginCell rail={<LeadRail party={r.race.party} pts={null} />} label={`${r.race.party} won runoff`} to={winnerRef} />
                    ) : raceOffice && r.race?.runoff ? (
                      <MarginCell rail={<span className="mt-rail mt-rail-none" aria-hidden="true" />} label="Runoff" to={race} />
                    ) : r.m != null ? (
                      <MarginCell rail={<MarginRail m={r.m} />} label={rdMargin(r.m)} to={total} />
                    ) : (
                      <MarginCell rail={<span className="mt-rail mt-rail-none" aria-hidden="true" />} label={raceOffice ? "—" : none} to={null} muted />
                    )}
                  </td>
                  {raceOffice ? (
                    <td className="mt-left">
                      {r.race?.runoff ? (
                        <>
                          <span className="pchip mt-chip-runoff" aria-hidden="true" />
                          <DrillLink to={race}>Runoff{r.race.advanced.length ? `: ${r.race.advanced.join(" vs ")}` : ""}</DrillLink>
                          {r.race.prior ? <span className="lead-note">{r.race.prior}-held</span> : null}
                        </>
                      ) : r.race ? (
                        <>
                          <span className="pchip" style={{ background: partyColor(r.race.party) }} aria-hidden="true" />
                          {r.race.called && isLive ? (
                            <span className="mt-check" aria-hidden="true">
                              ✓{" "}
                            </span>
                          ) : null}
                          <DrillLink to={winnerRef}>
                            {r.race.called && isLive ? <span className="sr-only">Called: </span> : null}
                            {r.race.name}
                          </DrillLink>{" "}
                          <DrillLink to={{ kind: "party", party: r.race.party, office, year, state: r.abbr }} className="muted">
                            ({PARTY_META[r.race.party].short})
                          </DrillLink>
                          <FlipMark prior={r.race.prior} party={r.race.party} called={r.race.called} />
                        </>
                      ) : (
                        <span className="muted">{none}</span>
                      )}
                    </td>
                  ) : null}
                  {raceOffice && isLive ? (
                    <td className={`call${r.race?.called ? " called" : ""}`}>
                      {r.race ? <DrillLink to={race}>{r.race.runoff ? "Runoff" : r.race.called ? "Called" : r.race.status}</DrillLink> : "—"}
                    </td>
                  ) : null}
                  {isLive && office === "house" ? (
                    <td>
                      {r.seats && (r.seats.districtsWithVotes || r.seats.called) ? (
                        <DrillLink to={race}>
                          {`${r.seats.seats.D}–${r.seats.seats.R}${r.seats.seats.I + r.seats.seats.O + r.seats.seats.L + r.seats.seats.G ? `–${r.seats.seats.I + r.seats.seats.O + r.seats.seats.L + r.seats.seats.G}` : ""} of ${r.seats.seatsTotal} · ${r.seats.called === r.seats.seatsTotal ? "all called" : `${r.seats.called} called`}${r.seats.runoff ? ` · ${r.seats.runoff} runoff` : ""}`}
                        </DrillLink>
                      ) : (
                        <span className="muted">{r.up ? "No count yet" : "—"}</span>
                      )}
                    </td>
                  ) : null}
                  <td>{r.pv ? <Val v={shareOf(r.pv.parties.D, r.pv.total)} to={total.kind === "race" ? total : { kind: "party", party: "D", office, year, state: r.abbr }} /> : "—"}</td>
                  <td>{r.pv ? <Val v={shareOf(r.pv.parties.R, r.pv.total)} to={total.kind === "race" ? total : { kind: "party", party: "R", office, year, state: r.abbr }} /> : "—"}</td>
                  <td>{other != null && r.pv ? <Val v={shareOf(other, r.pv.total)} to={total} /> : "—"}</td>
                  <td>{r.pv ? <Val v={fmtInt(r.pv.total)} to={total} /> : "—"}</td>
                  <td>
                    <Val v={fmtInt(r.c?.reg)} to={registrationRef(r.abbr, year)} />
                    {r.c?.regMissing ? <Note mark="‡" text={NOTE_REG} /> : null}
                  </td>
                  <td>
                    <Val v={fmtInt(r.c?.voters)} to={votersRef(r.abbr, office, year, r.c)} />
                    {votersNote(r.c) ? <Note mark="†" text={NOTE_VOTERS} /> : null}
                  </td>
                  <td>
                    <Val v={fmtPct(r.c?.vepRate)} to={turnoutRef(r.abbr, office, year)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
      <div className="mt-notes">
        <p>
          {raceOffice ? (
            <>
              <strong>{marginHead}:</strong> the {isLive ? "leader's" : "winner's"} lead over the runner-up, in points, in the {isLive ? "leader's" : "winner's"} color (it can be an independent).{" "}
            </>
          ) : (
            <>
              <strong>Margin:</strong> Republican share minus Democratic share of the vote, in points; the bar's center line is a tie.{" "}
            </>
          )}
          <strong>Dem, Rep, Other:</strong> shares of the {OFFICE_META[office].label} vote. <strong>Turnout:</strong> voters as a share of the voting-eligible population.
          {isLive ? " 2026 counts are unofficial." : ""} † highest-office vote (no ballots-counted total). ‡ some jurisdictions did not report registration.
        </p>
        <SourceLine ids={sources} />
      </div>
    </>
  );
}

export function partyTotals(p: PartyVotes) {
  return PARTIES.reduce((s, k) => s + p[k], 0);
}
