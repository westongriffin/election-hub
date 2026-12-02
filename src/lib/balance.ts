// Balance of power: seat totals and chamber control for a cycle, historical or live.
import { LIVE_YEAR, dataset, liveFile, stateCycle, stateList, usCycle } from "./data";
import { SENATE_REGULAR_2026, SENATE_SPECIAL_2026, contestLead, summarizeHouse, type LiveContest } from "./live";
import type { Party, SeatHolder, StateCycle } from "./types";

export type Seats = { D: number; R: number; I: number; O: number };
export type Chamber = {
  label: string;
  total: number;
  majority: number;
  /** Seats decided (called or certified). */
  called: Seats;
  /** Seats where a party only leads (live counts, no call). */
  leading: Seats;
  /** Seats not up this cycle and still held. */
  holdover: Seats;
  /** Seats with no count yet. */
  uncalled: number;
  /** Races headed to a runoff (two candidates advanced, nobody won yet). Neither called nor leading. */
  runoff: number;
  /** Seats the dataset does not track (odd-year governors in historical cycles). */
  untracked: number;
  untrackedLabel?: string;
  /** Label for `uncalled` when the cycle is finished and the seats simply lack data. */
  uncalledLabel?: string;
  /** A certified, finished cycle (no "needs N" wording). */
  final?: boolean;
  /** Net change versus the previous composition, if known. */
  before?: Seats;
  note: string;
};

const zero = (): Seats => ({ D: 0, R: 0, I: 0, O: 0 });
const bucket = (p: Party | null | undefined): keyof Seats | null => (p === "D" || p === "R" ? p : p === "I" ? "I" : p ? "O" : null);
export const sum = (s: Seats) => s.D + s.R + s.I + s.O;

// ---------------------------------------------------------------------------
// Senate classes
// ---------------------------------------------------------------------------
export type SenateClass = 1 | 2 | 3;

/** The Senate class whose regular election falls in `year` (class 1: 2018, 2024; class 2: 2020, 2026; class 3: 2016, 2022). */
export function senateClassOf(year: number): SenateClass {
  const r = ((year % 6) + 6) % 6;
  return r === 2 ? 1 : r === 4 ? 2 : 3;
}

/** Class of a seat holder. Falls back to the class regularly elected in the holder's year when the data carries no class. */
export function holderClass(h: SeatHolder): SenateClass {
  return h.cls ?? senateClassOf(h.year);
}

/** Classes filled by special elections in a given year, where known. FL and OH elect their class 3 seats in 2026. */
const SPECIAL_CLASS: Record<number, SenateClass> = { 2026: 3 };

/**
 * The holder of the seat a Senate race in `year` is for, among the holders after the previous cycle.
 * A regular race is for the class elected that year; a special is for the other class (the known special class
 * where recorded, otherwise the other seat elected longest ago).
 */
export function contestedSenateHolder(holders: SeatHolder[] | null | undefined, year: number, special: boolean): SeatHolder | null {
  if (!holders?.length) return null;
  const regular = senateClassOf(year);
  if (!special) return holders.find((h) => holderClass(h) === regular) ?? null;
  const known = SPECIAL_CLASS[year];
  if (known) {
    const h = holders.find((x) => holderClass(x) === known);
    if (h) return h;
  }
  return holders.filter((h) => holderClass(h) !== regular).sort((a, b) => a.year - b.year)[0] ?? null;
}

/** Party that held the seat a Senate race in `year` is for (holders after year - 2). */
export function senatePriorFor(abbr: string, year: number, special: boolean): Party | null {
  return contestedSenateHolder(stateCycle(abbr, year - 2)?.senateSeats, year, special)?.party ?? null;
}

/** The seat each 2026 Senate race is for: class 2 for the regular races, class 3 for the FL and OH specials. */
export function senatePrior(abbr: string, special: boolean): Party | null {
  return senatePriorFor(abbr, LIVE_YEAR, special);
}

export function governorPrior(abbr: string, year: number): Party | null {
  for (let y = year - 2; y >= year - 4; y -= 2) {
    const g = stateCycle(abbr, y)?.governor;
    if (g?.winner) return g.winner;
  }
  if (year === LIVE_YEAR) return ODD_YEAR_GOVERNORS[abbr]?.party ?? null;
  return null;
}

export function housePrior(abbr: string, district: string, year: number): Party | null {
  const w = stateCycle(abbr, year - 2)?.house?.winners?.[district];
  return w ? w[0] : null;
}

/** How a live contest stands: runoff, called, leading, or nothing yet. */
function liveOutcome(c: LiveContest | undefined): { kind: "runoff" } | { kind: "called" | "leading"; party: keyof Seats } | null {
  if (!c) return null;
  const lead = contestLead(c);
  if (c.runoff || lead?.runoff) return { kind: "runoff" };
  const b = bucket(lead?.party);
  if (!lead || !b) return null;
  return { kind: lead.called ? "called" : "leading", party: b };
}

function checkTotal(c: Chamber) {
  if (!import.meta.env.DEV) return;
  const s = sum(c.called) + sum(c.leading) + sum(c.holdover) + c.uncalled + c.runoff + c.untracked;
  if (s !== c.total) console.warn(`[balance] ${c.label}: called + leading + holdover + uncalled + runoff + untracked = ${s}, expected ${c.total}`, c);
}

function senateChamber(year: number): Chamber | null {
  if (year !== LIVE_YEAR) {
    const s = usCycle(year)?.senateSeats;
    if (!s) return null;
    const prev = usCycle(year - 2)?.senateSeats;
    return {
      final: true,
      label: "U.S. Senate",
      total: 100,
      majority: 51,
      called: { D: s.D, R: s.R, I: s.I, O: s.O },
      leading: zero(),
      holdover: zero(),
      uncalled: Math.max(0, 100 - sum(s)),
      runoff: 0,
      untracked: 0,
      before: prev ? { D: prev.D, R: prev.R, I: prev.I, O: prev.O } : undefined,
      note: "Composition after the election, counted from election winners, with the major party switches applied (Shelby, Campbell, Jeffords, Sinema); appointments between elections are not tracked.",
    };
  }
  const file = liveFile();
  const called = zero();
  const leading = zero();
  const holdover = zero();
  let uncalled = 0;
  let runoff = 0;
  for (const st of stateList) {
    if (st.abbr === "DC") continue;
    const holders = stateCycle(st.abbr, 2024)?.senateSeats ?? [];
    const races = file?.states[st.abbr]?.senate ?? [];
    // Each 2026 race is for one class: regular races class 2, the FL and OH specials class 3. The calendar decides
    // which classes are up; a race whose special flag disagrees with it (a feed that does not mark specials) is
    // attached to the only class the state has on the ballot.
    const regular = SENATE_REGULAR_2026.has(st.abbr);
    const special = SENATE_SPECIAL_2026.has(st.abbr);
    const contested = new Map<SenateClass, LiveContest | undefined>();
    if (regular) contested.set(2, races.find((r) => !r.special) ?? (special ? undefined : races[0]));
    if (special) contested.set(3, races.find((r) => r.special) ?? (regular ? undefined : races[0]));
    if (!regular && !special && races.length && import.meta.env.DEV) console.warn(`[balance] ${st.abbr}: Senate race in the live file but none on the 2026 calendar`);
    // Holdovers: holders whose class is not on the ballot, capped so a state never has more than two seats.
    const held = holders.filter((h) => !contested.has(holderClass(h))).slice(0, Math.max(0, 2 - contested.size));
    for (const h of held) {
      const b = bucket(h.party);
      if (b) holdover[b] += 1;
      else uncalled += 1;
    }
    for (const race of contested.values()) {
      const o = liveOutcome(race);
      if (!o) uncalled += 1;
      else if (o.kind === "runoff") runoff += 1;
      else if (o.kind === "called") called[o.party] += 1;
      else leading[o.party] += 1;
    }
    const seats = held.length + contested.size;
    if (seats < 2) {
      if (import.meta.env.DEV) console.warn(`[balance] ${st.abbr}: only ${seats} Senate seat(s) accounted for`, holders);
      uncalled += 2 - seats;
    }
  }
  const prev = usCycle(2024)?.senateSeats;
  const c: Chamber = {
    label: "U.S. Senate",
    total: 100,
    majority: 51,
    called,
    leading,
    holdover,
    uncalled,
    runoff,
    untracked: 0,
    before: prev ? { D: prev.D, R: prev.R, I: prev.I, O: prev.O } : undefined,
    note: "Seats not up are holders from election winners through 2024, matched by Senate class; 2026 seats as projected or leading.",
  };
  checkTotal(c);
  return c;
}

function houseChamber(year: number): Chamber | null {
  if (year !== LIVE_YEAR) {
    const h = usCycle(year)?.house;
    if (!h) return null;
    const prevH = usCycle(year - 2)?.house;
    const toSeats = (s: Record<Party, number>): Seats => ({ D: s.D, R: s.R, I: s.I, O: s.L + s.G + s.O });
    return { label: "U.S. House", final: true, total: 435, majority: 218, called: toSeats(h.seats), leading: zero(), holdover: zero(), uncalled: Math.max(0, 435 - h.districts), runoff: 0, untracked: 0, before: prevH ? toSeats(prevH.seats) : undefined, note: "District leaders in the certified November vote." };
  }
  const file = liveFile();
  const called = zero();
  const leading = zero();
  let counted = 0;
  let runoff = 0;
  for (const st of stateList) {
    const h = file?.states[st.abbr]?.house;
    if (!h) continue;
    for (const d of Object.values(h.districts)) {
      const o = liveOutcome(d);
      if (!o) continue;
      counted += 1;
      if (o.kind === "runoff") runoff += 1;
      else if (o.kind === "called") called[o.party] += 1;
      else leading[o.party] += 1;
    }
  }
  const prevH = usCycle(2024)?.house;
  const c: Chamber = {
    label: "U.S. House",
    total: 435,
    majority: 218,
    called,
    leading,
    holdover: zero(),
    uncalled: Math.max(0, 435 - counted),
    runoff,
    untracked: 0,
    before: prevH ? { D: prevH.seats.D, R: prevH.seats.R, I: prevH.seats.I, O: prevH.seats.L + prevH.seats.G + prevH.seats.O } : undefined,
    note: "Projected seats from media calls recorded on Wikipedia; leading seats from the count so far.",
  };
  checkTotal(c);
  return c;
}

/**
 * Governors elected in odd years (KY, LA, MS in the year before a presidential election; NJ, VA the year after).
 * The dataset follows even-year federal cycles and never includes them, so the 2026 view uses this table of the
 * governors in office. Update it after each odd-year election (next: NJ and VA in 2029, KY, LA and MS in 2027).
 */
export const ODD_YEAR_GOVERNORS: Record<string, { party: Party; name: string; elected: number }> = {
  KY: { party: "D", name: "Andy Beshear", elected: 2023 },
  LA: { party: "R", name: "Jeff Landry", elected: 2023 },
  MS: { party: "R", name: "Tate Reeves", elected: 2023 },
  NJ: { party: "D", name: "Mikie Sherrill", elected: 2025 },
  VA: { party: "D", name: "Abigail Spanberger", elected: 2025 },
};

function governorsChamber(year: number): Chamber | null {
  const file = year === LIVE_YEAR ? liveFile() : null;
  const called = zero();
  const leading = zero();
  const holdover = zero();
  let uncalled = 0;
  let runoff = 0;
  let untracked = 0;
  let known = 0;
  for (const st of stateList) {
    if (st.abbr === "DC") continue;
    const odd = ODD_YEAR_GOVERNORS[st.abbr];
    if (odd) {
      if (year === LIVE_YEAR) {
        const b = bucket(odd.party);
        if (b) {
          holdover[b] += 1;
          known += 1;
        }
      } else untracked += 1;
      continue;
    }
    const up = year === LIVE_YEAR ? GOVERNOR_2026.has(st.abbr) : Boolean(stateCycle(st.abbr, year)?.governor);
    if (up) {
      if (year === LIVE_YEAR) {
        const o = liveOutcome(file?.states[st.abbr]?.governor);
        if (!o) uncalled += 1;
        else if (o.kind === "runoff") runoff += 1;
        else {
          known += 1;
          if (o.kind === "called") called[o.party] += 1;
          else leading[o.party] += 1;
        }
      } else {
        const b = bucket(stateCycle(st.abbr, year)?.governor?.winner);
        if (b) {
          known += 1;
          called[b] += 1;
        } else uncalled += 1;
      }
      continue;
    }
    // Not up: most recent winner within the last four years.
    let held: Party | null = null;
    for (let y = year - 2; y >= year - 4; y -= 2) {
      const g = (stateCycle(st.abbr, y) as StateCycle | undefined)?.governor;
      if (g?.winner) {
        held = g.winner;
        break;
      }
    }
    const b = bucket(held);
    if (b) {
      holdover[b] += 1;
      known += 1;
    } else uncalled += 1;
  }
  if (known + uncalled + runoff + untracked < 45) return null;
  const c: Chamber = {
    label: "Governors",
    total: 50,
    majority: 26,
    called,
    leading,
    holdover,
    uncalled,
    runoff,
    untracked,
    untrackedLabel: "odd-year, not tracked",
    uncalledLabel: year === LIVE_YEAR ? undefined : "no data",
    final: year !== LIVE_YEAR,
    note:
      year === LIVE_YEAR
        ? "2026 races as projected or leading; other governors from their last election (KY, LA, MS, NJ and VA from a table of odd-year winners)."
        : "Governors in office after the election, from election winners. KY, LA, MS, NJ and VA elect governors in odd years and are not tracked.",
  };
  checkTotal(c);
  return c;
}

const GOVERNOR_2026 = new Set(["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "FL", "GA", "HI", "ID", "IL", "IA", "KS", "ME", "MD", "MA", "MI", "MN", "NE", "NV", "NH", "NM", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "VT", "WI", "WY"]);

export function balanceOfPower(year: number): Chamber[] {
  return [senateChamber(year), houseChamber(year), governorsChamber(year)].filter((c): c is Chamber => Boolean(c));
}

/** Live House seats per state from the summary (called + leading), used for the state table. */
export function liveHouseSeats(abbr: string) {
  const h = liveFile()?.states[abbr]?.house;
  return h ? summarizeHouse(h) : null;
}

export { dataset };
