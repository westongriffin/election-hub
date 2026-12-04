// The seat-by-seat list behind the balance-of-power bars (src/lib/balance.ts). Built with the same rules and the same
// data (src/data/elections.json, the odd-year governor table, and the live 2026 file), so the counts match the bars.
import { LIVE_YEAR, liveFile, stateCycle, stateList, usCycle } from "../data";
import {
  ODD_YEAR_GOVERNOR_HISTORY,
  contestedSenateHolder,
  governorPrior,
  holderClass,
  housePrior,
  oddYearGovernor,
  senateClassOf,
  type SenateClass,
} from "../balance";
import {
  GOVERNOR_2026,
  HOUSE_SEATS,
  SENATE_REGULAR_2026,
  SENATE_SPECIAL_2026,
  contestLead,
  type LiveContest,
} from "../live";
import type { Chamber as ChamberKey } from "../route";
import { raceId } from "../route";
import type {
  GovernorContest,
  Party,
  SeatHolder,
  SenateContest,
} from "../types";

/**
 * Seat status, as used in #/balance/<year>/<chamber>?status=:
 *   held       not on the ballot this cycle (the bar's "not up" / holdover segment)
 *   called     decided this cycle (the bar's solid segment): a race call in the live cycle; in a finished cycle every
 *              Senate and House seat (the bars count the whole chamber as decided) and the governors elected that year
 *   leading    live cycle only: ahead in the count, no call
 *   runoff     going to a runoff
 *   undecided  no count or no data yet (the bar's empty segment)
 *   untracked  not tracked by the data
 *   up         on the ballot this cycle (any outcome)
 *   flipped    changed party this cycle
 */
export type SeatStatus =
  "held" | "called" | "leading" | "runoff" | "undecided" | "untracked";
export const STATUS_FILTERS = [
  "held",
  "called",
  "leading",
  "runoff",
  "undecided",
  "up",
  "flipped",
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export type Bucket = "D" | "R" | "I" | "O";
const bucket = (p: Party | null | undefined): Bucket | null =>
  p === "D" || p === "R" ? p : p === "I" ? "I" : p ? "O" : null;

export type Seat = {
  /** "PA-2" (Senate class), "PA-07" (House district), "PA" (governor). */
  key: string;
  state: string;
  cls?: SenateClass;
  district?: string;
  party: Party | null;
  bucket: Bucket | null;
  name: string | null;
  /** Year the holder won the seat (null when unknown). */
  elected: number | null;
  /** On the ballot this cycle. */
  up: boolean;
  special?: boolean;
  status: SeatStatus;
  /** The contest that decided the seat (or the one being counted). */
  raceId: string | null;
  /** Winner's lead over the runner-up, points. */
  lead: number | null;
  /** D minus R share, points, when the top two were a Democrat and a Republican. */
  dr: number | null;
  /** Party change this cycle: from the previous holder of the seat. */
  flip: { from: Party; prevRaceId: string | null } | null;
  note?: string;
};

export type SeatList = {
  seats: Seat[];
  final: boolean;
  note: string;
  asOf: string | null;
};

const pad = (d: string | number) => String(d).padStart(2, "0");

/** Winner name of a history contest (Senate or governor), with the runoff winner where there was one. */
function contestWinnerName(
  c: SenateContest | GovernorContest | null | undefined,
  party: Party | null,
): string | null {
  if (!c) return null;
  if ("runoff" in c && c.runoff) return c.runoff;
  const w = c.winner ?? party;
  return c.top.find((t) => t[1] === w)?.[0] ?? null;
}

/** D minus R share from the top two lines of a history contest, when they are a Democrat and a Republican. */
function contestDr(
  c: SenateContest | GovernorContest | null | undefined,
): number | null {
  if (!c || !c.total || c.top.length < 2) return null;
  const [a, b] = c.top.slice().sort((x, y) => y[2] - x[2]);
  if (!((a[1] === "D" && b[1] === "R") || (a[1] === "R" && b[1] === "D")))
    return null;
  const d = a[1] === "D" ? a : b;
  const r = a[1] === "R" ? a : b;
  return ((d[2] - r[2]) / c.total) * 100;
}

function liveDr(c: LiveContest | undefined): number | null {
  if (!c) return null;
  const l = contestLead(c);
  if (!l || l.marginPct == null || !l.runnerUp) return null;
  if (l.party === "D" && l.runnerUp.party === "R") return l.marginPct;
  if (l.party === "R" && l.runnerUp.party === "D") return -l.marginPct;
  return null;
}

// ---------------------------------------------------------------------------
// Senate
// ---------------------------------------------------------------------------

function senateRace(
  abbr: string,
  year: number,
  cls: SenateClass,
): { contest: SenateContest | null; special: boolean; id: string } {
  const special = cls !== senateClassOf(year);
  const contests = stateCycle(abbr, year)?.senate ?? [];
  const contest =
    contests.find((c) => c.special === special) ??
    (contests.length === 1 ? contests[0] : null);
  const id = raceId({
    year,
    state: abbr,
    office: "senate",
    seat: special ? "special" : null,
    stage: contest?.runoff ? "runoff" : null,
  });
  return { contest, special, id };
}

function heldSenateSeat(abbr: string, h: SeatHolder, status: SeatStatus): Seat {
  const cls = holderClass(h);
  const r = senateRace(abbr, h.year, cls);
  return {
    key: `${abbr}-${cls}`,
    state: abbr,
    cls,
    party: h.party,
    bucket: bucket(h.party),
    name: contestWinnerName(r.contest, h.party),
    elected: h.year,
    up: false,
    special: r.special,
    status,
    raceId: r.contest ? r.id : null,
    lead: r.contest?.marginPct ?? null,
    dr: r.contest?.runoff ? null : contestDr(r.contest),
    flip: null,
  };
}

function senateFlip(
  abbr: string,
  year: number,
  special: boolean,
  to: Party | null,
): Seat["flip"] {
  if (!to) return null;
  const prev = contestedSenateHolder(
    stateCycle(abbr, year - 2)?.senateSeats,
    year,
    special,
  );
  if (!prev || bucket(prev.party) === bucket(to)) return null;
  const r = senateRace(abbr, prev.year, holderClass(prev));
  return { from: prev.party, prevRaceId: r.contest ? r.id : null };
}

function senateSeats(year: number): SeatList | null {
  const seats: Seat[] = [];
  if (year !== LIVE_YEAR) {
    if (!usCycle(year)?.senateSeats) return null;
    for (const st of stateList) {
      if (st.abbr === "DC") continue;
      const holders = stateCycle(st.abbr, year)?.senateSeats ?? [];
      for (const h of holders) {
        const s = heldSenateSeat(st.abbr, h, "called");
        if (h.year === year) {
          s.up = true;
          s.flip = senateFlip(st.abbr, year, Boolean(s.special), h.party);
        }
        seats.push(s);
      }
      for (let i = holders.length; i < 2; i++)
        seats.push(unknownSeat(`${st.abbr}-x${i}`, st.abbr, "undecided"));
    }
    return {
      seats,
      final: true,
      asOf: null,
      note: "Holders after the election, counted from election winners with the major party switches applied (Shelby, Campbell, Jeffords, Sinema). Appointments between elections are not tracked.",
    };
  }
  const file = liveFile();
  for (const st of stateList) {
    if (st.abbr === "DC") continue;
    const holders = stateCycle(st.abbr, 2024)?.senateSeats ?? [];
    const races = file?.states[st.abbr]?.senate ?? [];
    const regular = SENATE_REGULAR_2026.has(st.abbr);
    const special = SENATE_SPECIAL_2026.has(st.abbr);
    const contested = new Map<SenateClass, LiveContest | undefined>();
    if (regular)
      contested.set(
        2,
        races.find((r) => !r.special) ?? (special ? undefined : races[0]),
      );
    if (special)
      contested.set(
        3,
        races.find((r) => r.special) ?? (regular ? undefined : races[0]),
      );
    const held = holders
      .filter((h) => !contested.has(holderClass(h)))
      .slice(0, Math.max(0, 2 - contested.size));
    for (const h of held)
      seats.push(
        heldSenateSeat(st.abbr, h, bucket(h.party) ? "held" : "undecided"),
      );
    for (const [cls, race] of contested) {
      const sp = special && cls === 3;
      const id = raceId({
        year: LIVE_YEAR,
        state: st.abbr,
        office: "senate",
        seat: sp ? "special" : null,
      });
      seats.push(
        liveSeat(
          `${st.abbr}-${cls}`,
          st.abbr,
          race,
          id,
          { cls, special: sp },
          () => senateFlipLive(holders, cls, st.abbr),
        ),
      );
    }
    const n = held.length + contested.size;
    for (let i = n; i < 2; i++)
      seats.push(unknownSeat(`${st.abbr}-x${i}`, st.abbr, "undecided"));
  }
  return {
    seats,
    final: false,
    asOf: file?.generatedAt ?? null,
    note: "Seats not up are holders from election winners through 2024, matched by Senate class; 2026 seats as called or leading in the unofficial count.",
  };
}

function senateFlipLive(holders: SeatHolder[], cls: SenateClass, abbr: string) {
  const prev = holders.find((h) => holderClass(h) === cls);
  if (!prev) return null;
  const r = senateRace(abbr, prev.year, cls);
  return { party: prev.party, prevRaceId: r.contest ? r.id : null };
}

function unknownSeat(
  key: string,
  abbr: string,
  status: SeatStatus,
  extra: Partial<Seat> = {},
): Seat {
  return {
    key,
    state: abbr,
    party: null,
    bucket: null,
    name: null,
    elected: null,
    up: status !== "held",
    status,
    raceId: null,
    lead: null,
    dr: null,
    flip: null,
    ...extra,
  };
}

/** A seat on the live 2026 ballot. */
function liveSeat(
  key: string,
  abbr: string,
  race: LiveContest | undefined,
  id: string,
  extra: Partial<Seat>,
  prior: () => { party: Party; prevRaceId: string | null } | null,
): Seat {
  const lead = race ? contestLead(race) : null;
  const base = unknownSeat(key, abbr, "undecided", {
    ...extra,
    up: true,
    raceId: race ? id : null,
    elected: null,
  });
  if (!race || !lead)
    return {
      ...base,
      note: race ? "No count yet" : "No contest in the results file",
    };
  if (race.runoff || lead.runoff)
    return { ...base, status: "runoff", raceId: id };
  const b = bucket(lead.party);
  if (!b) return base;
  const p = prior();
  return {
    ...base,
    status: lead.called ? "called" : "leading",
    party: lead.party,
    bucket: b,
    name: lead.name,
    elected: lead.called ? LIVE_YEAR : null,
    lead: lead.marginPct,
    dr: liveDr(race),
    flip:
      p && bucket(p.party) && bucket(p.party) !== b
        ? { from: p.party, prevRaceId: p.prevRaceId }
        : null,
  };
}

// ---------------------------------------------------------------------------
// House
// ---------------------------------------------------------------------------

/** Districts keys in the data: "01".."NN"; single-seat states use "00" (some years write "01"). */
function houseSeat(abbr: string, d: string): string {
  return HOUSE_SEATS[abbr] === 1 || d === "00" ? "00" : pad(d);
}

function housePriorParty(abbr: string, d: string, year: number): Party | null {
  return (
    housePrior(abbr, d, year) ??
    (d === "00"
      ? housePrior(abbr, "01", year)
      : d === "01"
        ? housePrior(abbr, "00", year)
        : null)
  );
}

function houseSeats(year: number): SeatList | null {
  const seats: Seat[] = [];
  if (year !== LIVE_YEAR) {
    const us = usCycle(year)?.house;
    if (!us) return null;
    for (const st of stateList) {
      const winners = stateCycle(st.abbr, year)?.house?.winners;
      if (!winners) continue;
      for (const [d0, [party, name, margin]] of Object.entries(winners)) {
        const d = houseSeat(st.abbr, d0);
        const prior =
          year % 10 === 2 ? null : housePriorParty(st.abbr, d0, year);
        seats.push({
          key: `${st.abbr}-${d}`,
          state: st.abbr,
          district: d,
          party,
          bucket: bucket(party),
          name,
          elected: year,
          up: true,
          status: "called",
          raceId: raceId({ year, state: st.abbr, office: "house", seat: d }),
          lead: margin,
          dr: null,
          flip:
            prior && bucket(prior) !== bucket(party)
              ? {
                  from: prior,
                  prevRaceId: raceId({
                    year: year - 2,
                    state: st.abbr,
                    office: "house",
                    seat: d,
                  }),
                }
              : null,
        });
      }
    }
    for (let i = seats.length; i < 435; i++)
      seats.push(
        unknownSeat(`x-${i}`, "", "undecided", {
          note: "District not in the data",
        }),
      );
    return {
      seats,
      final: true,
      asOf: null,
      note: "District winners in the certified November vote. Flips compare with the previous election in the same district; they are left out in years with new district maps (years ending in 2, and mid-decade redraws once the district files load).",
    };
  }
  const file = liveFile();
  for (const st of stateList) {
    const n = HOUSE_SEATS[st.abbr];
    if (!n) continue;
    const districts = file?.states[st.abbr]?.house?.districts ?? {};
    for (let i = 1; i <= n; i++) {
      const d = n === 1 ? "00" : pad(i);
      const race =
        districts[d] ??
        (n === 1 ? (districts["01"] ?? districts["00"]) : undefined);
      const id = raceId({
        year: LIVE_YEAR,
        state: st.abbr,
        office: "house",
        seat: d,
      });
      seats.push(
        liveSeat(`${st.abbr}-${d}`, st.abbr, race, id, { district: d }, () => {
          const p = housePriorParty(st.abbr, d, LIVE_YEAR);
          return p
            ? {
                party: p,
                prevRaceId: raceId({
                  year: 2024,
                  state: st.abbr,
                  office: "house",
                  seat: d,
                }),
              }
            : null;
        }),
      );
    }
  }
  return {
    seats,
    final: false,
    asOf: file?.generatedAt ?? null,
    note: "Called seats from media calls recorded on Wikipedia; leading seats from the unofficial count so far. Several states drew new maps for 2026, so flips there are left out once the district files load.",
  };
}

// ---------------------------------------------------------------------------
// Governors
// ---------------------------------------------------------------------------

/** The latest even-year governor election before `year` (two or four years back), with its winner. */
function lastGovernorRace(
  abbr: string,
  year: number,
): { year: number; party: Party; contest: GovernorContest } | null {
  for (let y = year - 2; y >= year - 4; y -= 2) {
    const g = stateCycle(abbr, y)?.governor;
    if (g?.winner) return { year: y, party: g.winner, contest: g };
  }
  return null;
}

function governorSeats(year: number): SeatList | null {
  const seats: Seat[] = [];
  const live = year === LIVE_YEAR;
  const file = live ? liveFile() : null;
  const up2026 = new Set(GOVERNOR_2026);
  for (const st of stateList) {
    const abbr = st.abbr;
    if (abbr === "DC") continue;
    if (ODD_YEAR_GOVERNOR_HISTORY[abbr]) {
      const g = oddYearGovernor(abbr, year);
      seats.push(
        g
          ? {
              key: abbr,
              state: abbr,
              party: g.party,
              bucket: bucket(g.party),
              name: g.name,
              elected: g.elected,
              up: false,
              status: "held",
              raceId: raceId({
                year: g.elected,
                state: abbr,
                office: "governor",
              }),
              lead: null,
              dr: null,
              flip: null,
              note: "Elected in an odd year",
            }
          : unknownSeat(abbr, abbr, "untracked", {
              up: false,
              note: "Odd-year election not tracked",
            }),
      );
      continue;
    }
    const up = live
      ? up2026.has(abbr)
      : Boolean(stateCycle(abbr, year)?.governor);
    if (up && live) {
      const id = raceId({ year, state: abbr, office: "governor" });
      seats.push(
        liveSeat(abbr, abbr, file?.states[abbr]?.governor, id, {}, () => {
          const p = governorPrior(abbr, year);
          const last = lastGovernorRace(abbr, year);
          return p
            ? {
                party: p,
                prevRaceId: last
                  ? raceId({ year: last.year, state: abbr, office: "governor" })
                  : null,
              }
            : null;
        }),
      );
      continue;
    }
    if (up) {
      const g = stateCycle(abbr, year)!.governor!;
      const w = g.winner ?? null;
      const prior = governorPrior(abbr, year);
      const last = lastGovernorRace(abbr, year);
      seats.push({
        key: abbr,
        state: abbr,
        party: w,
        bucket: bucket(w),
        name: contestWinnerName(g, w),
        elected: w ? year : null,
        up: true,
        status: bucket(w) ? "called" : "undecided",
        raceId: raceId({ year, state: abbr, office: "governor" }),
        lead: g.marginPct ?? null,
        dr: contestDr(g),
        flip:
          w && prior && bucket(prior) !== bucket(w)
            ? {
                from: prior,
                prevRaceId: last
                  ? raceId({ year: last.year, state: abbr, office: "governor" })
                  : null,
              }
            : null,
      });
      continue;
    }
    const last = lastGovernorRace(abbr, year);
    const party = last?.party ?? governorPrior(abbr, year);
    seats.push(
      party
        ? {
            key: abbr,
            state: abbr,
            party,
            bucket: bucket(party),
            name: last ? contestWinnerName(last.contest, party) : null,
            elected: last?.year ?? 1974,
            up: false,
            status: "held",
            raceId: last
              ? raceId({ year: last.year, state: abbr, office: "governor" })
              : null,
            lead: last?.contest.marginPct ?? null,
            dr: last ? contestDr(last.contest) : null,
            flip: null,
            note: last ? undefined : "Elected in 1974, before this data starts",
          }
        : unknownSeat(abbr, abbr, "undecided", {
            up: false,
            note: "No governor result in the data",
          }),
    );
  }
  if (seats.length < 45) return null;
  return {
    seats,
    final: !live,
    asOf: live ? (file?.generatedAt ?? null) : null,
    note: live
      ? "2026 races as called or leading in the unofficial count; other governors from their last election (KY, LA, MS, NJ and VA from a table of odd-year winners)."
      : "Governors in office after the election, from election winners. KY, LA, MS, NJ and VA elect governors in odd years; theirs come from a table of odd-year winners.",
  };
}

export function seatList(year: number, chamber: ChamberKey): SeatList | null {
  return chamber === "senate"
    ? senateSeats(year)
    : chamber === "house"
      ? houseSeats(year)
      : governorSeats(year);
}

/** Does a seat pass the ?party= and ?status= filters? Statuses are the bar's segments (see SeatStatus). */
export function seatMatches(
  s: Seat,
  party: string | null,
  status: string | null,
): boolean {
  if (party) {
    const p = party.toUpperCase();
    if (
      p === "OTHER" ? !(s.bucket === "I" || s.bucket === "O") : s.bucket !== p
    )
      return false;
  }
  switch (status) {
    case null:
    case "":
      return true;
    case "up":
      return s.up;
    case "flipped":
      return s.flip != null;
    default:
      return s.status === status;
  }
}

/** Years with a seat list for a chamber. */
export function balanceYears(years: number[], chamber: ChamberKey): number[] {
  return years.filter((y) =>
    chamber === "senate"
      ? y === LIVE_YEAR || Boolean(usCycle(y)?.senateSeats)
      : true,
  );
}

/** Party flip of a Senate contest (general or runoff), by Senate class: the holder of the seat after the previous cycle. */
export function senateFlipFor(
  abbr: string,
  year: number,
  special: boolean,
  to: Party | null,
): { prevId: string | null; from: Party; to: Party } | null {
  if (!to) return null;
  const f = senateFlip(abbr, year, special, to);
  return f ? { prevId: f.prevRaceId, from: f.from, to } : null;
}
