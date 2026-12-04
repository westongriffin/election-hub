import { loadDataset } from "./datasetFile";
import type { Dataset, Office, Party, PartyVotes, StateCycle, UsCycle } from "./types";
import { getSnapshot } from "./liveStore";
import { PARTIES as LIVE_PARTIES, contestLead, summarizeHouse, type LiveFile, type LiveState } from "./live";

// The history dataset is fetched as JSON (see datasetFile.ts) and awaited here, at module top level: a page chunk that
// imports this module finishes loading only once the data has arrived, so every accessor below stays synchronous.
export const dataset = (await loadDataset()) as Dataset;

/** Certified cycles only. The live 2026 cycle is appended by `yearsFor` while live data is loaded. */
export const YEARS = dataset.meta.years;
export const LIVE_YEAR = 2026;
export const PARTIES: Party[] = ["D", "R", "G", "L", "I", "O"];

export const PARTY_META: Record<Party, { label: string; short: string }> = {
  D: { label: "Democratic", short: "Dem" },
  R: { label: "Republican", short: "Rep" },
  G: { label: "Green", short: "Green" },
  L: { label: "Libertarian", short: "Lib" },
  I: { label: "Independent", short: "Ind" },
  O: { label: "Other", short: "Other" },
};

export const OFFICE_META: Record<Office, { label: string; short: string; note: string }> = {
  house: {
    label: "U.S. House",
    short: "House",
    note: "Statewide sum of all congressional district votes. On the ballot in every state every two years.",
  },
  senate: {
    label: "U.S. Senate",
    short: "Senate",
    note: "Roughly a third of states elect a senator each cycle. States with no race show as blank.",
  },
  president: {
    label: "President",
    short: "President",
    note: "Presidential years only (every four years).",
  },
  governor: {
    label: "Governor",
    short: "Governor",
    note: "State-level. Most governors are elected in midterm years; 1976 onward (Wikipedia results tables before 2006), plus the live 2026 count. KY, LA, MS, NJ and VA elect governors in odd years: those races (1977 onward) are on the governor and year pages, but the even-year map, charts and totals here do not count them.",
  },
  legislature: {
    label: "State legislature",
    short: "Legislature",
    note: "State-level. Both chambers combined: every district's November vote and seats won, 1976–2022; seats only from 2023. Third parties are grouped as Other.",
  },
};

function legislatureVotes(l: { votes: { D: number; R: number; O: number } } | null | undefined): { parties: PartyVotes; total: number } | null {
  if (!l) return null;
  const parties: PartyVotes = { D: l.votes.D, R: l.votes.R, L: 0, G: 0, I: 0, O: l.votes.O };
  return { parties, total: l.votes.D + l.votes.R + l.votes.O };
}

/** Combined state-legislature vote across chambers. */
export function stateLegislatureVotes(c: StateCycle | undefined) {
  if (!c?.legislature) return null;
  const votes = { D: 0, R: 0, O: 0 };
  let any = false;
  for (const ch of Object.values(c.legislature)) {
    if (!ch?.votes) continue;
    any = true;
    for (const p of ["D", "R", "O"] as const) votes[p] += ch.votes[p];
  }
  return any ? legislatureVotes({ votes }) : null;
}

export const stateName = Object.fromEntries(dataset.states.map((s) => [s.abbr, s.name])) as Record<string, string>;
export const stateList = dataset.states;

export function stateCycle(abbr: string, year: number): StateCycle | undefined {
  if (year === LIVE_YEAR) return liveStateCycle(abbr);
  return dataset.states_data[abbr]?.[String(year)];
}
export function usCycle(year: number): UsCycle | undefined {
  if (year === LIVE_YEAR) return liveUsCycle();
  return dataset.us[String(year)];
}

// ---------------------------------------------------------------------------
// Live 2026 cycle, derived from the live store and cached per snapshot.
// ---------------------------------------------------------------------------
let liveCacheFile: LiveFile | null = null;
let liveStateCache: Record<string, StateCycle | undefined> = {};
let liveUsCache: UsCycle | undefined;

export function liveFile(): LiveFile | null {
  return getSnapshot().file;
}

function liveReset() {
  const file = getSnapshot().file;
  if (file !== liveCacheFile) {
    liveCacheFile = file;
    liveStateCache = {};
    liveUsCache = undefined;
  }
}

function liveContestToCycle(s: LiveState | undefined, base: StateCycle | undefined): StateCycle | undefined {
  const senate = s?.senate?.map((c) => {
    const lead = contestLead(c);
    return {
      special: Boolean(c.special),
      total: c.total ?? 0,
      parties: c.parties,
      top: c.cands.slice(0, 6).map((x) => [x.name, x.party, x.votes ?? 0] as [string, Party, number]),
      uncontested: Boolean(c.uncontested),
      unofficial: true,
      winner: lead && !lead.runoff ? lead.party : null,
      marginPct: lead?.marginPct ?? null,
    };
  });
  const hs = s?.house ? summarizeHouse(s.house) : null;
  // Seats count every district with a leader or a call, including states that have no vote totals yet (CA, AK).
  const house = hs && (hs.total != null || hs.called > 0) ? { total: hs.total ?? 0, parties: hs.parties, seats: hs.seats, districts: hs.districtsWithVotes } : null;
  const govLead = s?.governor ? contestLead(s.governor) : null;
  const governor = s?.governor && s.governor.total != null ? { total: s.governor.total, parties: s.governor.parties, top: s.governor.cands.slice(0, 5).map((x) => [x.name, x.party, x.votes ?? 0] as [string, Party, number]), winner: govLead && !govLead.runoff ? govLead.party : null, marginPct: govLead?.marginPct ?? null } : null;
  const senRegular = senate ? (senate.find((x) => !x.special) ?? senate[0])?.total ?? 0 : 0;
  const highest = Math.max(senRegular, house?.total ?? 0, s?.governor?.total ?? 0) || null;
  if (!base && !s) return undefined;
  return {
    reg: null, regN: null, regMissing: null, regCpsPct: null, voteCpsPct: null,
    ballots: null, highest,
    voters: highest, votersKind: highest ? "highest" : null,
    vap: base?.vap ?? null, vep: base?.vep ?? null,
    vepRate: highest && base?.vep ? Math.round((highest / base.vep) * 10000) / 100 : null,
    president: null,
    senate: senate && senate.length ? senate : null,
    house,
    governor,
    partyReg: base?.partyReg ?? null,
    pending: true,
  };
}

function liveStateCycle(abbr: string): StateCycle | undefined {
  liveReset();
  if (!(abbr in liveStateCache)) {
    const base = dataset.states_data[abbr]?.[String(LIVE_YEAR)];
    liveStateCache[abbr] = liveContestToCycle(liveCacheFile?.states[abbr], base);
  }
  return liveStateCache[abbr];
}

function liveUsCycle(): UsCycle | undefined {
  liveReset();
  if (liveUsCache) return liveUsCache;
  const base = dataset.us[String(LIVE_YEAR)];
  const cell: UsCycle = {
    reg: null, regStates: 0, ballots: null, ballotsStates: 0, voters: 0, votersStates: 0, votersBallots: 0,
    vap: base?.vap ?? 0, vep: base?.vep ?? 0, president: null, senate: null, house: null, pending: true,
  };
  const sen = { total: 0, parties: zeroParties(), states: 0, contests: 0 };
  const hse = { total: 0, parties: zeroParties(), seats: zeroParties(), states: 0, districts: 0 };
  const gov = { total: 0, parties: zeroParties(), states: 0 };
  for (const st of stateList) {
    const c = liveStateCycle(st.abbr);
    if (!c) continue;
    if (c.governor) { gov.total += c.governor.total; gov.states += 1; for (const p of LIVE_PARTIES) gov.parties[p] += c.governor.parties[p]; }
    if (c.voters != null) { cell.voters! += c.voters; cell.votersStates += 1; }
    if (c.senate) {
      const regular = c.senate.find((x) => !x.special) ?? c.senate[0];
      if (regular.total) { sen.total += regular.total; sen.states += 1; sen.contests += c.senate.length; for (const p of LIVE_PARTIES) sen.parties[p] += regular.parties[p]; }
    }
    if (c.house) { hse.total += c.house.total; hse.states += 1; hse.districts += c.house.districts; for (const p of LIVE_PARTIES) { hse.parties[p] += c.house.parties[p]; hse.seats[p] += c.house.seats[p]; } }
  }
  if (!cell.votersStates) cell.voters = null;
  if (sen.states) cell.senate = sen;
  if (hse.states) cell.house = hse;
  if (gov.states) cell.governor = gov;
  liveUsCache = cell;
  return cell;
}

function zeroParties(): PartyVotes {
  return { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0 };
}

/** True when any live 2026 count exists for the office. */
export function liveHas(office: Office): boolean {
  const file = getSnapshot().file;
  if (!file || office === "president" || office === "legislature") return false;
  return Object.values(file.states).some((s) =>
    office === "senate" ? s.senate?.some((c) => c.total != null) : office === "governor" ? s.governor?.total != null : s.house && Object.values(s.house.districts).some((d) => d.total != null),
  );
}

/** Party votes for an office in one state-year, or null when the office was not on the ballot. */
export function statePartyVotes(c: StateCycle | undefined, office: Office): { parties: PartyVotes; total: number } | null {
  if (!c) return null;
  if (office === "president") return c.president ? { parties: c.president.parties, total: c.president.total } : null;
  if (office === "governor") return c.governor ? { parties: c.governor.parties, total: c.governor.total } : null;
  if (office === "legislature") return stateLegislatureVotes(c);
  if (office === "house") return c.house ? { parties: c.house.parties, total: c.house.total } : null;
  if (!c.senate || c.senate.length === 0) return null;
  const regular = c.senate.find((s) => !s.special) ?? c.senate[0];
  return { parties: regular.parties, total: regular.total };
}

export function usPartyVotes(c: UsCycle | undefined, office: Office): { parties: PartyVotes; total: number } | null {
  if (!c) return null;
  if (office === "legislature") return legislatureVotes(c.legislature);
  const x = c[office];
  return x ? { parties: x.parties, total: x.total } : null;
}

/** Republican share minus Democratic share of the office vote, -1..1. Positive = Republican lead. */
export function margin(v: { parties: PartyVotes; total: number } | null): number | null {
  if (!v || v.total === 0) return null;
  return (v.parties.R - v.parties.D) / v.total;
}

export function yearsFor(office: Office): number[] {
  const live = liveHas(office) ? [LIVE_YEAR] : [];
  if (office === "president") return YEARS.filter((y) => y % 4 === 0);
  if (office === "house") return [...YEARS.filter((y) => dataset.meta.houseYears.includes(y)), ...live];
  if (office === "governor") return [...YEARS.filter((y) => (dataset.meta.governorYears ?? []).includes(y)), ...live];
  if (office === "legislature") return YEARS.filter((y) => (dataset.meta.legislatureYears ?? []).includes(y));
  return [...YEARS, ...live];
}

export const fmt = new Intl.NumberFormat("en-US");
export function n(v: number | null | undefined): string {
  return v == null ? "—" : fmt.format(Math.round(v));
}
export function compact(v: number | null | undefined): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  return fmt.format(Math.round(v));
}
export function pct(v: number | null | undefined, digits = 1): string {
  return v == null ? "—" : `${v.toFixed(digits)}%`;
}
export function share(part: number, total: number): string {
  return total ? `${((part / total) * 100).toFixed(1)}%` : "—";
}
export function marginLabel(m: number | null): string {
  if (m == null) return "No race";
  if (Math.abs(m) < 0.0005) return "Tie";
  return `${m > 0 ? "R" : "D"} +${(Math.abs(m) * 100).toFixed(1)}`;
}
