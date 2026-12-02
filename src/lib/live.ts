// Live 2026 results: shared types and normalizers used by both the fetch script (Node) and the browser.
// Keep this file free of imports from the rest of the app so Node can load it directly.

export type LiveParty = "D" | "R" | "L" | "G" | "I" | "O";
export type LiveSource = "openamerica" | "wikipedia";

export type LiveCandidate = {
  name: string;
  party: LiveParty;
  /** Party label as the source printed it (for display). */
  label: string;
  votes: number | null;
  pct: number | null;
  incumbent?: boolean;
  /** Marked as the winner by the source (Wikipedia editors citing race calls). Open America never calls races. */
  winner?: boolean;
  /** Advanced to a runoff (Louisiana and Georgia style top-two runoffs). Never set together with winner. */
  advanced?: boolean;
};

export type LiveContest = {
  source: LiveSource;
  asOf: string | null;
  /** Percent of the state's reporting units in, when the source gives one. */
  pctIn: number | null;
  total: number | null;
  parties: Record<LiveParty, number>;
  cands: LiveCandidate[];
  special?: boolean;
  uncontested?: boolean;
  /** The race goes to a runoff: two candidates advanced, nobody has won yet. */
  runoff?: boolean;
};

export type LiveHouse = {
  source: LiveSource;
  asOf: string | null;
  districts: Record<string, LiveContest>;
  seatsTotal: number;
};

export type LiveState = { senate?: LiveContest[]; house?: LiveHouse; governor?: LiveContest };

export type LiveFile = {
  year: 2026;
  generatedAt: string;
  openamerica: { asOf: string | null; live: boolean; stale: boolean; final: boolean } | null;
  wikipedia: { fetchedAt: string; pages: number } | null;
  states: Record<string, LiveState>;
};

export const PARTIES: LiveParty[] = ["D", "R", "L", "G", "I", "O"];

/** House seats per state under the 2020 apportionment. */
export const HOUSE_SEATS: Record<string, number> = {
  AL: 7, AK: 1, AZ: 9, AR: 4, CA: 52, CO: 8, CT: 5, DE: 1, FL: 28, GA: 14, HI: 2, ID: 2, IL: 17, IN: 9, IA: 4, KS: 4, KY: 6,
  LA: 6, ME: 2, MD: 8, MA: 9, MI: 13, MN: 8, MS: 4, MO: 8, MT: 2, NE: 3, NV: 4, NH: 2, NJ: 12, NM: 3, NY: 26, NC: 14, ND: 1,
  OH: 15, OK: 5, OR: 6, PA: 17, RI: 2, SC: 7, SD: 1, TN: 9, TX: 38, UT: 4, VT: 1, VA: 11, WA: 10, WV: 2, WI: 8, WY: 1,
};

/** States electing a governor in November 2026. */
export const GOVERNOR_2026 = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "FL", "GA", "HI", "ID", "IL", "IA", "KS", "ME", "MD", "MA", "MI", "MN", "NE", "NV", "NH", "NM", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "VT", "WI", "WY"];

/** States with a regular (Class 2) Senate election in 2026. */
export const SENATE_REGULAR_2026: Set<string> = new Set(["AL", "AK", "AR", "CO", "DE", "GA", "ID", "IL", "IA", "KS", "KY", "LA", "ME", "MA", "MI", "MN", "MS", "MT", "NE", "NH", "NJ", "NM", "NC", "OK", "OR", "RI", "SC", "SD", "TN", "TX", "VA", "WV", "WY"]);
/** States with a 2026 Senate special election (Class 3 seats). Neither has a regular race in 2026. */
export const SENATE_SPECIAL_2026: Set<string> = new Set(["FL", "OH"]);

/** Every 2026 Senate race: the regular (Class 2) elections plus the two specials. */
export const SENATE_2026: { abbr: string; special: boolean }[] = [
  ...[...SENATE_REGULAR_2026].map((abbr) => ({ abbr, special: false })),
  ...[...SENATE_SPECIAL_2026].map((abbr) => ({ abbr, special: true })),
];

/** True when the state has a 2026 Senate race of this kind (so FL/OH never get a regular race). */
export function isSenateRace2026(abbr: string, special: boolean): boolean {
  return special ? SENATE_SPECIAL_2026.has(abbr) : SENATE_REGULAR_2026.has(abbr);
}

// ---------------------------------------------------------------------------
// Candidate name matching (shared by the fetch script and the browser merge)
// ---------------------------------------------------------------------------

/**
 * Comparable form of a candidate name: top of a "A / B" or "A and B" ticket, accents, quoted nicknames,
 * parentheticals, suffixes (Jr., III) and punctuation removed, upper case.
 */
export function normName(name: string): string {
  const head = String(name ?? "").split(/\s*\/\s*|\s+and\s+/i)[0];
  return head
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/"[^"]*"|\u201c[^\u201d]*\u201d|\([^)]*\)/g, " ")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+(JR|SR|II|III|IV|V)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Last name of a candidate (last word of the normalized name). */
export function lastName(name: string): string {
  const parts = normName(name).split(" ").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/**
 * Index of the candidate in `cands` that is `name`: same full normalized name first, otherwise the only
 * candidate with the same last name. -1 when there is no match or the last name is ambiguous.
 */
export function matchCandidate(cands: { name: string }[], name: string): number {
  const full = normName(name);
  if (!full) return -1;
  const exact = cands.findIndex((c) => normName(c.name) === full);
  if (exact >= 0) return exact;
  const ln = lastName(name);
  if (!ln) return -1;
  const hits: number[] = [];
  cands.forEach((c, i) => {
    if (lastName(c.name) === ln) hits.push(i);
  });
  return hits.length === 1 ? hits[0] : -1;
}

/**
 * Copy winner/advanced marks (and the runoff flag) from `ref` onto the same candidates in `target`, matched
 * by name. Never leaves more than one winner: a winner mark is copied only when `ref` has exactly one and
 * `target` has no other winner. Returns the number of marks that could not be placed. Mutates `target`.
 */
export function carryMarks(target: LiveContest | null | undefined, ref: LiveContest | null | undefined): number {
  if (!target || !ref) return 0;
  let missed = 0;
  const winners = ref.cands.filter((c) => c.winner);
  if (ref.runoff) target.runoff = true;
  if (winners.length === 1 && !ref.runoff) {
    const i = matchCandidate(target.cands, winners[0].name);
    const other = target.cands.some((c, j) => c.winner && j !== i);
    if (i >= 0 && !other) target.cands[i].winner = true;
    else missed += 1;
  }
  for (const a of ref.cands.filter((c) => c.advanced || (ref.runoff && c.winner))) {
    const i = matchCandidate(target.cands, a.name);
    if (i >= 0) {
      target.cands[i].advanced = true;
      target.cands[i].winner = false;
    } else missed += 1;
  }
  return missed;
}

/** carryMarks, returning the target (for chaining). */
/**
 * Open America names joint tickets by surname ("Donalds / Avila"). When the other source has the same
 * candidate under a full name ("Byron Donalds"), show that instead. Changes names only, never votes or marks.
 */
export function preferNames<T extends LiveContest | null | undefined>(target: T, ref: LiveContest | null | undefined): T {
  if (!target || !ref) return target;
  for (const c of target.cands) {
    if (!/\s\/\s/.test(c.name)) continue;
    const i = matchCandidate(ref.cands, c.name);
    if (i >= 0 && !/\s\/\s/.test(ref.cands[i].name)) c.name = ref.cands[i].name;
  }
  return target;
}

export function carryWinners<T extends LiveContest | null | undefined>(target: T, ref: LiveContest | null | undefined): T {
  carryMarks(target, ref);
  return target;
}

export function emptyParties(): Record<LiveParty, number> {
  return { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0 };
}

/** Open America party codes: D, R, I, L, G, C (Constitution), W (Working Families), plus a few state spellings. */
export function bucketOaParty(code: string): LiveParty {
  const p = (code || "").toUpperCase();
  if (p === "D" || p === "DEM") return "D";
  if (p === "R" || p === "REP") return "R";
  if (p === "L" || p === "LIB") return "L";
  if (p === "G" || p === "GRN") return "G";
  if (p === "I" || p === "IND" || p === "NP" || p === "NPA" || p === "" || p === "UNA") return "I";
  return "O";
}

/** Wikipedia party names as written in election-box templates. */
export function bucketWikiParty(name: string): LiveParty | null {
  const p = (name || "").toLowerCase().trim();
  if (!p || p === "total") return null;
  if (/democratic|democrat/.test(p) && !/socialist/.test(p)) return "D";
  if (/republican/.test(p)) return "R";
  if (/libertarian/.test(p)) return "L";
  if (/\bgreen/.test(p)) return "G";
  if (/^independent|nonpartisan|unaffiliated|no party|non-partisan|independent politician/.test(p) && !/american|party of/.test(p)) return "I";
  return "O";
}

/**
 * Sum candidate lines into a contest. Lines for the same candidate name (fusion tickets) are merged,
 * and a candidate with any Democratic or Republican line is credited to that party.
 */
export function tallyLines(lines: { name: string; party: LiveParty; label: string; votes: number | null; pct: number | null; incumbent?: boolean; winner?: boolean }[]) {
  const byName = new Map<string, LiveCandidate & { buckets: Partial<Record<LiveParty, number>> }>();
  for (const l of lines) {
    const key = l.name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    let c = byName.get(key);
    if (!c) {
      c = { name: l.name, party: l.party, label: l.label, votes: null, pct: null, incumbent: l.incumbent, winner: l.winner, buckets: {} };
      byName.set(key, c);
    }
    if (l.votes != null) c.votes = (c.votes ?? 0) + l.votes;
    if (l.pct != null) c.pct = (c.pct ?? 0) + l.pct;
    if (l.winner) c.winner = true;
    if (l.incumbent) c.incumbent = true;
    c.buckets[l.party] = (c.buckets[l.party] ?? 0) + (l.votes ?? 0);
  }
  const cands: LiveCandidate[] = [];
  const parties = emptyParties();
  let total = 0;
  let anyVotes = false;
  for (const c of byName.values()) {
    const hasD = "D" in c.buckets;
    const hasR = "R" in c.buckets;
    const party: LiveParty = hasD ? "D" : hasR ? "R" : c.party;
    const { buckets, ...rest } = c;
    void buckets;
    cands.push({ ...rest, party, pct: c.pct != null ? Math.round(c.pct * 100) / 100 : null });
    if (c.votes != null) {
      anyVotes = true;
      parties[party] += c.votes;
      total += c.votes;
    }
  }
  cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || (b.pct ?? -1) - (a.pct ?? -1));
  return { cands, parties, total: anyVotes ? total : null };
}

type OaCand = { n: string; p: string; v: number; pct: number | null; inc: boolean };
type OaRace = { pct_in: number | null; total: number; as_of: string | null; uncontested: boolean; cands: OaCand[] };
export type OaPayload = {
  api: number;
  office: string;
  live: boolean;
  stale: boolean;
  final: boolean;
  as_of: string | null;
  races: Record<string, OaRace>;
};

function oaContest(r: OaRace, special = false): LiveContest {
  const t = tallyLines(
    r.cands.map((c) => ({ name: c.n, party: bucketOaParty(c.p), label: c.p || "No party", votes: c.v, pct: c.pct, incumbent: c.inc })),
  );
  return { source: "openamerica", asOf: r.as_of, pctIn: r.pct_in, total: t.total ?? r.total, parties: t.parties, cands: t.cands, special, uncontested: r.uncontested };
}

/** Turn the Open America Senate + House (+ Governor) payloads into per-state live records. */
export function normalizeOpenAmerica(senate: OaPayload | null, house: OaPayload | null, governor: OaPayload | null = null): Record<string, LiveState> {
  const states: Record<string, LiveState> = {};
  if (governor) {
    for (const [key, race] of Object.entries(governor.races)) {
      const abbr = key.slice(0, 2).toUpperCase();
      (states[abbr] ||= {}).governor = oaContest(race);
    }
  }
  if (senate) {
    // Open America keys Florida's special as plain "FL": the kind of race comes from the calendar, not the key.
    // One contest per (state, special); a duplicate key keeps the race with the larger count.
    for (const [key, race] of Object.entries(senate.races)) {
      const abbr = key.slice(0, 2).toUpperCase();
      const special = SENATE_SPECIAL_2026.has(abbr);
      if (!isSenateRace2026(abbr, special)) continue;
      const list = ((states[abbr] ||= {}).senate ||= []);
      const c = oaContest(race, special);
      const at = list.findIndex((x) => Boolean(x.special) === special);
      if (at < 0) list.push(c);
      else if ((c.total ?? 0) > (list[at].total ?? 0)) list[at] = c;
    }
  }
  if (house) {
    for (const [key, race] of Object.entries(house.races)) {
      const m = key.match(/^([A-Z]{2})-(\d{2})$/i);
      if (!m) continue;
      const abbr = m[1].toUpperCase();
      const dist = m[2] === "00" ? "00" : m[2];
      const h = ((states[abbr] ||= {}).house ||= { source: "openamerica", asOf: house.as_of, districts: {}, seatsTotal: HOUSE_SEATS[abbr] ?? 0 });
      h.districts[dist] = oaContest(race);
    }
  }
  for (const s of Object.values(states)) s.senate?.sort((a, b) => Number(a.special) - Number(b.special));
  return states;
}

/**
 * Overlay one Open America contest on the baseline contest. Counts (total, parties, candidates' votes and
 * percentages, pctIn, asOf, source) come from Open America; winner/advanced marks and the runoff flag come
 * from the baseline (Open America never calls races). If a baseline mark cannot be placed on the Open America
 * candidate list, the baseline contest is kept as it is so no call is lost.
 */
function overlayContest(base: LiveContest | undefined, o: LiveContest | undefined): LiveContest | undefined {
  if (!o) return base;
  if (!base) return o;
  const out: LiveContest = {
    ...base,
    source: o.source,
    asOf: o.asOf,
    pctIn: o.pctIn,
    total: o.total,
    parties: { ...o.parties },
    cands: o.cands.map((c) => {
      const { winner, advanced, ...rest } = c;
      void winner;
      void advanced;
      return { ...rest };
    }),
    uncontested: o.uncontested ?? base.uncontested,
  };
  delete out.runoff;
  if (carryMarks(out, base) > 0) return base;
  return preferNames(out, base);
}

/**
 * Overlay official feed data on top of the baseline file, contest by contest: Senate races by special flag,
 * governor directly, House by district. Contests and districts only the baseline has are kept, and every
 * winner/advanced mark and runoff flag of the baseline survives.
 */
export function mergeLive(base: LiveFile, oa: Record<string, LiveState>, oaMeta: LiveFile["openamerica"]): LiveFile {
  const states: Record<string, LiveState> = {};
  for (const abbr of new Set([...Object.keys(base.states), ...Object.keys(oa)])) {
    const b = base.states[abbr] ?? {};
    const o = oa[abbr] ?? {};
    const s: LiveState = {};

    const senate: LiveContest[] = [];
    for (const special of [false, true]) {
      if (!isSenateRace2026(abbr, special)) continue;
      const bc = b.senate?.find((c) => Boolean(c.special) === special);
      const oc = o.senate?.find((c) => Boolean(c.special) === special);
      const c = overlayContest(bc, oc);
      if (c) senate.push({ ...c, special });
    }
    if (senate.length) s.senate = senate;

    const gov = overlayContest(b.governor, o.governor);
    if (gov) s.governor = gov;

    if (b.house || o.house) {
      const districts: Record<string, LiveContest> = {};
      for (const d of new Set([...Object.keys(b.house?.districts ?? {}), ...Object.keys(o.house?.districts ?? {})])) {
        const c = overlayContest(b.house?.districts[d], o.house?.districts[d]);
        if (c) districts[d] = c;
      }
      s.house = {
        source: o.house?.source ?? b.house!.source,
        asOf: o.house?.asOf ?? b.house?.asOf ?? null,
        districts,
        seatsTotal: b.house?.seatsTotal ?? o.house!.seatsTotal,
      };
    }
    if (s.senate || s.governor || s.house) states[abbr] = s;
  }
  return { ...base, openamerica: oaMeta ?? base.openamerica, states };
}

export type HouseSummary = {
  total: number | null;
  parties: Record<LiveParty, number>;
  /** Seats by party: each non-runoff district counted for its marked winner, otherwise its vote leader. */
  seats: Record<LiveParty, number>;
  districtsWithVotes: number;
  districtsReporting: number;
  /** Districts with exactly one marked winner (projected), counted even without vote totals. */
  called: number;
  /** Districts going to a runoff. */
  runoff: number;
  seatsTotal: number;
  source: LiveSource;
  asOf: string | null;
};

/** The single marked winner of a contest, or null (none, several, or a runoff). */
function soleWinner(c: LiveContest): LiveCandidate | null {
  if (c.runoff) return null;
  const w = c.cands.filter((x) => x.winner);
  return w.length === 1 ? w[0] : null;
}

export function summarizeHouse(h: LiveHouse): HouseSummary {
  const parties = emptyParties();
  const seats = emptyParties();
  let total = 0;
  let withVotes = 0;
  let reporting = 0;
  let called = 0;
  let runoff = 0;
  for (const d of Object.values(h.districts)) {
    const winner = soleWinner(d);
    if (d.runoff) runoff += 1;
    if (winner) called += 1;
    if (d.total != null) {
      withVotes += 1;
      total += d.total;
      for (const p of PARTIES) parties[p] += d.parties[p];
      if (d.pctIn != null && d.pctIn >= 100) reporting += 1;
    }
    if (d.runoff) continue;
    const leader = winner ?? (d.total != null ? d.cands.slice().sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1))[0] : undefined);
    if (leader) seats[leader.party] += 1;
  }
  return { total: withVotes ? total : null, parties, seats, districtsWithVotes: withVotes, districtsReporting: reporting, called, runoff, seatsTotal: h.seatsTotal, source: h.source, asOf: h.asOf };
}

/** A short human status for a contest. */
export function contestStatus(c: { pctIn: number | null; total: number | null; cands: LiveCandidate[]; runoff?: boolean }): string {
  if (c.runoff) return "Runoff";
  if (c.total == null) return c.cands.some((x) => x.pct != null) ? "Percentages only" : "No count yet";
  if (c.pctIn == null) return "Unofficial count";
  if (c.pctIn >= 100) return "All units reported · unofficial";
  return `${c.pctIn.toFixed(0)}% reporting`;
}

export type Lead = {
  name: string;
  party: LiveParty;
  votes: number | null;
  pct: number | null;
  /** Lead over the runner-up, in votes and percentage points. */
  marginVotes: number | null;
  marginPct: number | null;
  /** True only when exactly one candidate is marked the winner (media race call recorded on Wikipedia) and the race is not going to a runoff. */
  called: boolean;
  /** True when the race goes to a runoff (two candidates advanced, nobody won yet). */
  runoff: boolean;
  runnerUp: LiveCandidate | null;
};

/** Leader (or marked winner) of a live contest with the size of the lead. */
export function contestLead(c: LiveContest): Lead | null {
  if (!c.cands.length) return null;
  const marked = soleWinner(c);
  const byVotes = c.cands.slice().sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || (b.pct ?? -1) - (a.pct ?? -1));
  const leader = marked ?? byVotes[0];
  if (!marked && leader.votes == null && leader.pct == null) return null;
  const runnerUp = byVotes.find((x) => x !== leader) ?? null;
  const marginVotes = leader.votes != null && runnerUp?.votes != null ? leader.votes - runnerUp.votes : null;
  const pctOf = (x: LiveCandidate) => (x.votes != null && c.total ? (x.votes / c.total) * 100 : x.pct);
  const lp = pctOf(leader);
  const rp = runnerUp ? pctOf(runnerUp) : 0;
  const marginPct = lp != null && rp != null ? Math.round((lp - rp) * 10) / 10 : null;
  return { name: leader.name, party: leader.party, votes: leader.votes, pct: lp != null ? Math.round(lp * 10) / 10 : null, marginVotes, marginPct, called: Boolean(marked), runoff: Boolean(c.runoff), runnerUp };
}
