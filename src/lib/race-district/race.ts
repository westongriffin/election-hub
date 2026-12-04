// Pure helpers for the race and district pages (src/pages/RacePage.tsx, src/pages/DistrictPage.tsx):
// which file holds a race id, labels, margins, the chain of races for one seat (Senate class aware), sibling contests,
// ballot-measure rules and election dates. No React, no fetching.

import type { Race, RaceCand } from "../datafiles";
import type { PartyCode } from "../route";
import { AT_LARGE, raceIdParts } from "../route";
import { districtLabel, districtShort, officeLabel, stateLabel, PARTY_LABELS } from "../links";
import { fmtMargin, fmtInt } from "../format";

// ---------------------------------------------------------------------------
// Where a race lives
// ---------------------------------------------------------------------------

/** Offices kept in data/races/XX.json (federal contests and governors). */
export const FEDERAL_OFFICES = new Set(["president", "senate", "house", "governor"]);
/** Offices with county files in data/county/<office>-<year>.json. */
export const COUNTY_FILE_OFFICES = new Set(["president", "senate", "governor"]);

export type FileKind = "races" | "statewide" | "local";
export type RaceLocation = {
  year: number;
  state: string;
  rest: string;
  /** Files to search, in order; the first that holds the id wins. */
  files: { kind: FileKind; path: string }[];
  /** Best guess at the office slug from the id alone (the data decides). */
  officeGuess: string;
};

/** The office slug at the start of the rest of an id ("house-07" -> "house"; "local-…" -> the whole local slug). */
export function officeFromRest(rest: string): string {
  if (rest.startsWith("local-")) return rest.replace(/-(?:special-)?(?:runoff|primary)(?:-[a-z])?$/, "");
  const m = /^([a-z0-9_]+)/.exec(rest);
  return m ? m[1] : rest;
}

/** Which data files can hold a race id (state and year are in the id). */
export function locateRace(id: string): RaceLocation | null {
  const p = raceIdParts(id);
  if (!p) return null;
  const office = officeFromRest(p.rest);
  const races = { kind: "races" as const, path: `data/races/${p.state}.json` };
  const statewide = { kind: "statewide" as const, path: `data/statewide/${p.state}.json` };
  const local = { kind: "local" as const, path: `data/local/${p.year}/${p.state}.json` };
  let files: { kind: FileKind; path: string }[];
  if (p.state === "US") files = [races];
  else if (p.rest.startsWith("local-")) files = [local];
  else if (FEDERAL_OFFICES.has(office)) files = [races, statewide];
  else files = [statewide, races];
  return { year: p.year, state: p.state, rest: p.rest, files, officeGuess: office };
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

const NON_PERSON =
  /^(other|others|all others|other candidates|scattering|scatter|write-?ins?|write-?in votes|blank|blanks|none of these candidates|none of the above|over ?votes?|under ?votes?|void|yes|no|for|against|uncommitted|no preference)$/i;

/** True when a candidate row is a label (Other, Scattering, Write-ins, Yes/No) rather than a person. */
export function isNonPerson(c: RaceCand): boolean {
  return !c.pid && NON_PERSON.test(c.name.trim());
}

/** Candidates in result order: votes (or share) descending, labels such as "Other" after the people with equal standing. */
export function sortCands(cands: RaceCand[]): RaceCand[] {
  const val = (c: RaceCand) => (c.votes != null ? c.votes : c.pct != null ? c.pct : -1);
  return [...cands].sort((a, b) => {
    // Winners first when counts are missing (unopposed, uncounted).
    if (val(a) === -1 && val(b) === -1) return Number(!!b.winner) - Number(!!a.winner);
    return val(b) - val(a);
  });
}

const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
/** "Brian K. Fitzpatrick" -> "Fitzpatrick"; "Robert F. Kennedy Jr." -> "Kennedy"; "Eugene \"Gene\" McCarthy" -> "McCarthy". */
export function surname(name: string): string {
  const words = name
    .replace(/"[^"]*"|\([^)]*\)/g, " ")
    .replace(/,/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && SUFFIX.test(words[words.length - 1])) words.pop();
  return words[words.length - 1] ?? name;
}

/**
 * Share of a candidate (0-100). Computed from votes over total when both exist, so the
 * figure is rounded once (the stored pct is already rounded to 2 decimals, and rounding
 * it again to 1 decimal can differ by 0.1 from pages that compute the share fresh).
 * The stored pct is used when there are no votes, or when it was published on a
 * different base than `total` (the two disagree by more than its own rounding).
 */
export function shareOf(c: RaceCand, total: number | null): number | null {
  if (c.votes != null && total) {
    const exact = (c.votes / total) * 100;
    if (c.pct == null || Math.abs(exact - c.pct) <= 0.0051) return exact;
  }
  if (c.pct != null) return c.pct;
  return null;
}

export type MarginInfo = {
  /** Display text: "D +4.2", "Fitzpatrick +9.7", "Unopposed", "—". */
  text: string;
  /** Lead in points (leader minus runner-up, or last winner minus first loser in multi-seat races). */
  points: number | null;
  votes: number | null;
  leader: RaceCand | null;
  runnerUp: RaceCand | null;
  /** D minus R in points when the two are a Democrat and a Republican, for colouring. */
  dr: number | null;
  /** Party colour of the leader. */
  party: PartyCode | null;
  unopposed: boolean;
};

/** Margin of a contest: winner over runner-up (seats > 1: the last winner over the first loser). */
export function raceMargin(r: Race): MarginInfo {
  const people = sortCands(r.cands).filter((c) => (r.measure ? true : !isNonPerson(c) && (!c.writein || c.winner)));
  const seats = Math.max(1, r.seats ?? 1);
  const winners = people.filter((c) => c.winner);
  const nWin = winners.length > 0 ? Math.min(winners.length, seats) : seats;
  const leader = people[nWin - 1] ?? null;
  const runnerUp = people[nWin] ?? null;
  const none: MarginInfo = { text: "—", points: null, votes: null, leader, runnerUp, dr: null, party: (leader?.party as PartyCode) ?? null, unopposed: false };
  if (!leader) return none;
  if (!runnerUp || (runnerUp.votes === 0 && (runnerUp.pct ?? 0) === 0)) return { ...none, text: "Unopposed", unopposed: true };
  const a = shareOf(leader, r.total);
  const b = shareOf(runnerUp, r.total);
  if (a == null || b == null) return none;
  const pts = a - b;
  const votes = leader.votes != null && runnerUp.votes != null ? leader.votes - runnerUp.votes : null;
  const pair = new Set([leader.party, runnerUp.party]);
  const isDR = nWin === 1 && pair.has("D") && pair.has("R") && pair.size === 2;
  const dr = isDR ? (leader.party === "D" ? pts : -pts) : null;
  const text = r.measure
    ? `${leader.name} +${(Math.round(pts * 10) / 10).toFixed(1)}`
    : isDR
      ? fmtMargin(dr)
      : fmtMargin(pts, { D: surname(leader.name), R: surname(runnerUp.name) });
  return { text, points: pts, votes, leader, runnerUp, dr, party: (leader.party as PartyCode) ?? null, unopposed: false };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** "Special runoff", "Democratic primary", "General election". */
export function stageLabel(r: Race): string {
  const party = r.primaryParty ? `${PARTY_LABELS[r.primaryParty as PartyCode] ?? r.primaryParty} ` : "";
  const special = r.special ? "Special " : "";
  if (r.stage === "primary") return `${special}${party}primary`.replace(/^./, (c) => c.toUpperCase());
  if (r.stage === "runoff") return `${special}${party}${r.primaryParty ? "primary runoff" : "runoff"}`.replace(/^./, (c) => c.toUpperCase());
  return r.special ? "Special election" : "General election";
}

/** Stage words inside a sentence: "special runoff", "Republican primary" (party names keep their capital). */
export function stageInline(r: Race): string {
  const s = stageLabel(r);
  return r.primaryParty && !r.special ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** Short stage word for lists: "General", "Special", "Runoff", "Democratic primary". */
export function stageShort(r: Race): string {
  if (r.stage === "general") return r.special ? "Special" : "General";
  return stageLabel(r);
}

export function isAtLargeSeat(seat: string | undefined): boolean {
  return seat === AT_LARGE;
}

/** Seat in words: "Pennsylvania's 7th District", "Seat 3", "Proposition 1"; null when the office has no seat. */
export function seatLabel(r: Race): string | null {
  if (r.office === "house" && r.seat) return districtLabel(`${r.state}-${r.seat}`);
  if (!r.seat || r.seat === "special") return null;
  if (r.measure) return null;
  if (/^seat-/.test(r.seat)) return `Seat ${r.seat.slice(5)}`;
  if (/^[a-z0-9-]+$/.test(r.seat)) return r.seat.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  return r.seat;
}

/** The office as a heading: officeLabel from the data ("U.S. House", "Alamance County Sheriff"). */
export function officeName(r: Race): string {
  return r.officeLabel || officeLabel(r.office);
}

/** Page heading for a race: "2022 U.S. House: PA-07", "2020 U.S. Senate special runoff: Georgia". */
export function raceHeading(r: Race): string {
  const where = r.state === "US" ? "United States" : r.office === "house" && r.seat ? districtShort(`${r.state}-${r.seat}`) : stateLabel(r.state);
  const stage = r.stage === "general" && !r.special ? "" : ` ${stageInline(r)}`;
  const name = r.measure && r.office === "ballot_measure" ? r.officeLabel : officeName(r);
  return `${r.year} ${name}${stage}: ${where}`;
}

/** Short title for the browser tab: "PA-07 · 2022 U.S. House". */
export function raceTitle(r: Race): string {
  const where = r.state === "US" ? "United States" : r.office === "house" && r.seat ? districtShort(`${r.state}-${r.seat}`) : stateLabel(r.state);
  const stage = r.stage === "general" && !r.special ? "" : ` ${stageInline(r)}`;
  return `${where} · ${r.year} ${officeName(r)}${stage}`;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** November general-election day of a year (the Tuesday after the first Monday), ISO. */
export function electionDay(year: number): string {
  for (let d = 2; d <= 8; d++) {
    if (new Date(Date.UTC(year, 10, d)).getUTCDay() === 2) return `${year}-11-${String(d).padStart(2, "0")}`;
  }
  return `${year}-11-03`;
}

/** The race's date when the data has one, or November election day for general elections (null when unknown). */
export function raceDate(r: Race): { iso: string; known: boolean } | null {
  if (r.date) return { iso: r.date, known: true };
  if (r.stage === "general" && !r.special) return { iso: electionDay(r.year), known: false };
  return null;
}

/** Sort key: date, else year + stage order. */
export function raceSortKey(r: Race): string {
  if (r.date) return r.date;
  const order = r.stage === "primary" ? "06-01" : r.stage === "runoff" ? "12-01" : "11-01";
  return `${r.year}-${order}`;
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

const LIVE_SOURCES = new Set(["wikipedia-live", "openamerica", "live-2026"]);
/** Unofficial (not yet certified) counts: the 2026 live sources, or a note that says so. */
export function isUnofficial(r: Race): boolean {
  return LIVE_SOURCES.has(r.src) || /unofficial/i.test(r.note ?? "");
}

// ---------------------------------------------------------------------------
// Senate classes and the chain of races for one seat
// ---------------------------------------------------------------------------

export type SenateClass = 1 | 2 | 3;
/** The class regularly elected in an even year: class 1 in 2018/2024, class 2 in 2020/2026, class 3 in 2016/2022. */
export function classOfYear(year: number): SenateClass {
  const m = (((year - 2018) % 6) + 6) % 6;
  return m < 2 ? 1 : m < 4 ? 2 : 3;
}

const stripStage = (rest: string) => rest.replace(/-(?:runoff|primary)(?:-[a-z])?$/, "");
const stripSpecial = (rest: string) => rest.replace(/-special$/, "");
/** The general-election id behind a runoff ("2020-GA-senate-special-runoff" -> "2020-GA-senate-special"). */
export function generalIdOf(id: string): string {
  return id.replace(/-runoff$/, "");
}

/** Senate class of every Senate race in a list (specials matched through the winner's next regular race). */
export function senateClasses(all: Race[]): Map<string, SenateClass | null> {
  const senate = all.filter((r) => r.office === "senate");
  const byId = new Map(senate.map((r) => [r.id, r]));
  const regularYears = senate.filter((r) => !r.special && r.stage === "general" && r.year % 2 === 0).map((r) => r.year);
  const stateClasses = new Set<SenateClass>(regularYears.map(classOfYear));
  const out = new Map<string, SenateClass | null>();
  const classOfGeneral = (r: Race): SenateClass | null => {
    if (!r.special) return classOfYear(r.year % 2 === 0 ? r.year : r.year - 1);
    // The special winner usually runs again at the next regular election for the same seat.
    const win = sortCands(r.cands).find((c) => c.winner) ?? sortCands(r.cands)[0];
    if (win?.pid) {
      const later = senate
        .filter((x) => !x.special && x.stage === "general" && x.year > r.year && x.year % 2 === 0 && x.cands.some((c) => c.pid === win.pid))
        .sort((a, b) => a.year - b.year)[0];
      if (later) return classOfYear(later.year);
    }
    if (r.year % 2 === 0) {
      const own = classOfYear(r.year);
      const others = [...stateClasses].filter((c) => c !== own);
      if (others.length === 1) return others[0];
    }
    return null;
  };
  for (const r of senate) {
    const g = r.stage === "runoff" ? (byId.get(generalIdOf(r.id)) ?? r) : r;
    out.set(r.id, classOfGeneral(g));
  }
  return out;
}

/**
 * The seat a race is for, as a key shared by every race for that seat: "president", "senate-c1", "governor",
 * "house-07", or the id without year, stage and "special" for other offices. Null for ballot measures (no seat).
 */
export function seatKey(r: Race, classes?: Map<string, SenateClass | null>): string | null {
  if (r.office === "ballot_measure") return null;
  if (r.office === "president") return "president";
  if (r.office === "governor") return "governor";
  if (r.office === "senate") {
    const c = classes?.get(r.id);
    return c ? `senate-c${c}` : null;
  }
  if (r.office === "house") return r.seat ? `house-${r.seat}` : null;
  const p = raceIdParts(r.id);
  return p ? `${p.state}-${stripSpecial(stripStage(p.rest))}` : null;
}

/** Same stage family: primaries chain with primaries of the same party; everything else with general elections. */
function sameTrack(a: Race, b: Race): boolean {
  if (a.primaryParty || b.primaryParty) return a.primaryParty === b.primaryParty && (a.stage === "primary") === (b.stage === "primary");
  return b.stage === "general" || (b.stage === "runoff" && !b.primaryParty);
}

export type SeatChain = { key: string; races: Race[]; prev: Race | null; next: Race | null };

/** Every race for the same seat (general elections, or the same party's primaries), oldest first, with prev/next. */
export function seatChain(r: Race, all: Race[]): SeatChain | null {
  const classes = r.office === "senate" ? senateClasses(all) : undefined;
  const key = seatKey(r, classes);
  if (!key) return null;
  const races = all
    .filter((x) => x.state === r.state && x.office === r.office && seatKey(x, classes) === key && sameTrack(r, x))
    .sort((a, b) => raceSortKey(a).localeCompare(raceSortKey(b)));
  const k = raceSortKey(r);
  // Prev/next skip contests in the same year (they are siblings: special, runoff, primary).
  const prev = [...races].reverse().find((x) => x.year < r.year && raceSortKey(x) < k) ?? null;
  const next = races.find((x) => x.year > r.year && raceSortKey(x) > k) ?? null;
  return { key, races, prev, next };
}

/** Other contests for the same office (and seat) on the same year's calendar: primaries, runoffs, specials. */
export function siblings(r: Race, all: Race[]): Race[] {
  if (r.office === "ballot_measure") return [];
  const base = (x: Race) => {
    const p = raceIdParts(x.id);
    return p ? stripSpecial(stripStage(p.rest)) : x.id;
  };
  const b = base(r);
  return all
    .filter((x) => {
      if (x.id === r.id || x.year !== r.year || x.state !== r.state || x.office !== r.office) return false;
      if (r.office === "senate" || r.office === "governor" || r.office === "president") return true;
      return base(x) === b;
    })
    .sort((a, c) => raceSortKey(a).localeCompare(raceSortKey(c)));
}

// ---------------------------------------------------------------------------
// Ballot measures
// ---------------------------------------------------------------------------

/** Supermajority rules that may apply, by state (constitutional amendments and retention votes). Plain words. */
const MEASURE_RULES: Record<string, string> = {
  FL: "Florida constitutional amendments need 60% yes (since 2006).",
  CO: "Colorado constitutional amendments need 55% yes (since 2017, except repeals).",
  IL: "Illinois constitutional amendments need 60% of those voting on the question, or a majority of everyone voting in the election.",
  NH: "New Hampshire constitutional amendments need two-thirds yes.",
};
const RETENTION_RULES: Record<string, string> = {
  IL: "Illinois judges need 60% yes to be retained.",
  NM: "New Mexico judges need 57% yes to be retained.",
};

/** The pass/fail rule note for a measure or retention vote. */
export function measureRule(r: Race): string {
  const special = r.office === "retention" ? RETENTION_RULES[r.state] : MEASURE_RULES[r.state];
  const base = r.office === "retention" ? "A judge is retained when a majority votes yes" : "A measure passes when a majority of the votes cast on it are yes";
  return special
    ? `${base}, unless a higher threshold applies: ${special} Pass or fail is as the source records it.`
    : `${base}. Pass or fail is as the source records it.`;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

/** Offices the party page understands (others link to the party page without an office). */
export const PARTY_PAGE_OFFICES = new Set(["president", "senate", "house", "governor"]);

/** "1,234 votes" or "votes not counted". */
export function votesText(n: number | null | undefined): string {
  return n == null ? "not counted" : `${fmtInt(n)} vote${n === 1 ? "" : "s"}`;
}

/** Plain words for a party code: "Democratic". */
export const partyName = (p: string | null | undefined): string => (p ? (PARTY_LABELS[p as PartyCode] ?? p) : "");
