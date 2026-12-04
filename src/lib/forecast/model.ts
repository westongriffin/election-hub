// 2028 presidential forecast model: poll averaging, past-result baselines, a correlated
// Monte Carlo simulation of the Electoral College, and scenario (custom map) encoding.
//
// Everything here is a pure function of its inputs: no DOM, no React, no globals that change.
// Only erasable TypeScript (no enums, namespaces or parameter properties) so Node can import
// this file directly with type stripping (see scripts/test-forecast.mjs).
//
// Conventions
//  - Margins are two-party margins in percentage points: (D - R) / (D + R) * 100. Positive = D.
//  - Dates are handled as UTC calendar days; poll dates are ISO "YYYY-MM-DD".
import type {
  Average,
  Baseline,
  DistrictResults,
  FParty,
  Forecast,
  Matchup,
  MatchupCandidate,
  MatchupEstimate,
  NominationAverage,
  Override,
  Poll,
  PollsFile,
  Population,
  PrimaryPoll,
  Rating,
  Region,
  Scenario,
  UnitCode,
  UnitProjection,
} from "./types.ts";
import { ELECTION_DAY, EV_TO_WIN, REGIONS, TOTAL_EV, UNITS, UNIT_BY_CODE } from "./units.ts";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
/** A poll loses half its weight every 120 days after it ends. */
const HALF_LIFE_DAYS = 120;
/** Polls that ended more than this many days ago are ignored. */
const MAX_AGE_DAYS = 730;
/** Sample factor when a poll does not report its sample size. */
const UNKNOWN_SAMPLE_FACTOR = 0.6;
/** Samples above this size get no extra credit. */
const SAMPLE_CAP = 3000;
const POPULATION_FACTOR: Record<Population, number> = { LV: 1.0, RV: 0.9, V: 0.85, A: 0.75 };
const UNKNOWN_POPULATION_FACTOR = 0.85;
/** Each older poll from the same pollster counts half as much as the next newer one. */
const SAME_POLLSTER_DECAY = 0.5;
/** Prior strength of the national-swing estimate when blending in state polls: w = W / (W + 1.5). */
const STATE_BLEND_PRIOR = 1.5;
/** Window for picking the default matchup. */
const DEFAULT_MATCHUP_WINDOW_DAYS = 365;
/** Scenario shifts are clamped to this range (points) and rounded to SHIFT_STEP. */
const SHIFT_LIMIT = 15;
const SHIFT_STEP = 0.5;
const DEFAULT_SIMS = 10_000;
const DEFAULT_SEED = 2028;
/** Number of candidates nominationAverage returns by default. */
const DEFAULT_NOMINATION_TOP = 10;
/** Share of the total primary-poll weight a candidate's polls must carry to rank among the main field. */
const MIN_NOMINATION_COVERAGE = 0.25;

const RATINGS: Rating[] = ["Safe D", "Likely D", "Lean D", "Tossup", "Lean R", "Likely R", "Safe R"];

/** Every pick, from Safe D to Safe R (the order of RATINGS). */
export const OVERRIDES: Override[] = ["D", "LikelyD", "LeanD", "T", "LeanR", "LikelyR", "R"];

/**
 * Probability the Democrat carries a unit the user picked. "D"/"R" lock the unit (1/0); Likely picks give the
 * party 0.85, Lean picks 0.68, a Tossup pick 0.5.
 */
export const PICK_CHANCE: Record<Override, number> = { D: 1, LikelyD: 0.85, LeanD: 0.68, T: 0.5, LeanR: 0.32, LikelyR: 0.15, R: 0 };

/** The rating a pick shows as. */
export const PICK_RATING: Record<Override, Rating> = {
  D: "Safe D", LikelyD: "Likely D", LeanD: "Lean D", T: "Tossup", LeanR: "Lean R", LikelyR: "Likely R", R: "Safe R",
};

/** The side a pick counts for in the electoral-vote tally (Tossup picks count for neither). */
const PICK_SIDE: Record<Override, "D" | "R" | "T"> = { D: "D", LikelyD: "D", LeanD: "D", T: "T", LeanR: "R", LikelyR: "R", R: "R" };

/** URL value (lower-cased) to pick; "d", "r" and "t" are the values of older links. */
const PICK_BY_LOWER = new Map<string, Override>(OVERRIDES.map((o) => [o.toLowerCase(), o]));

/** Extra national error (points, added in quadrature) for a matchup whose margin is estimated rather than polled. */
export const ESTIMATE_SD = 1.5;
/** Ridge penalty on the candidate effects in the estimate fit (not on the overall mean). */
const ESTIMATE_RIDGE = 0.5;
/**
 * Prior weight of the fit when a polled two-way matchup's national average is shrunk toward it:
 * national mean = (W * poll average + k * fit) / (W + k), on the same scale as ESTIMATE_RIDGE. A pairing resting on
 * one nearly stale poll (W ~ 0.01) then follows the fit, like an unpolled pairing, while a well-polled one
 * (W of 2 to 5) stays within a few tenths of its own average.
 */
const NATIONAL_FIT_PRIOR = ESTIMATE_RIDGE;

/** URL parameter name for each region's shift. */
const REGION_PARAM: Record<Region, string> = { Northeast: "rN", Midwest: "rM", South: "rS", West: "rW" };

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** Day number (days since the epoch, UTC) of an ISO "YYYY-MM-DD" date. NaN when unparseable. */
function isoDay(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS;
}

/** Day number of a Date's UTC calendar day. */
function dateDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY_MS;
}

function isoOf(d: Date): string {
  return new Date(dateDay(d) * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from asOf to election day (ELECTION_DAY), never negative. */
export function daysUntil(asOf: Date): number {
  return Math.max(0, Math.round(isoDay(ELECTION_DAY) - dateDay(asOf)));
}

/** Days between a poll's end date and asOf (negative for a future-dated poll). */
function pollAge(p: { end: string; start?: string }, asOf: Date): number {
  let end = isoDay(p.end);
  if (Number.isNaN(end) && p.start) end = isoDay(p.start);
  if (Number.isNaN(end)) return Infinity; // undated polls are treated as too old to use
  return dateDay(asOf) - end;
}

// ---------------------------------------------------------------------------
// Poll weights
// ---------------------------------------------------------------------------

/**
 * Weight of one poll in an average.
 *   recency    0.5 ^ (age / 120) by days since the poll ended (1 for a future-dated poll),
 *              0 when it ended more than 730 days before asOf;
 *   sample     sqrt(min(sample, 3000) / 1000), or 0.6 when the sample is unknown;
 *   population LV 1.0, RV 0.9, V 0.85, A 0.75, unknown 0.85;
 *   pollster   0.5 ^ pollsterRank, where rank 0 is that pollster's newest poll in the set.
 */
export function pollWeight(p: Poll | PrimaryPoll, asOf: Date, pollsterRank: number): number {
  const age = pollAge(p, asOf);
  if (!(age <= MAX_AGE_DAYS)) return 0;
  const recency = age <= 0 ? 1 : Math.pow(0.5, age / HALF_LIFE_DAYS);
  const sample = p.sample != null && p.sample > 0 ? Math.sqrt(Math.min(p.sample, SAMPLE_CAP) / 1000) : UNKNOWN_SAMPLE_FACTOR;
  const population = p.population ? POPULATION_FACTOR[p.population] ?? UNKNOWN_POPULATION_FACTOR : UNKNOWN_POPULATION_FACTOR;
  const pollster = Math.pow(SAME_POLLSTER_DECAY, Math.max(0, pollsterRank));
  return recency * sample * population * pollster;
}

/** Pollster grouping key: case and spacing do not split a pollster. */
function pollsterKey(name: string): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * For each poll (by index), its rank among the same pollster's polls in the set:
 * 0 for the newest (latest end date, then latest start date, then id), 1 for the next, and so on.
 */
function pollsterRanks(polls: (Poll | PrimaryPoll)[]): number[] {
  const order = polls.map((_, i) => i);
  order.sort((a, b) => {
    const pa = polls[a], pb = polls[b];
    const byEnd = (isoDay(pb.end) || 0) - (isoDay(pa.end) || 0);
    if (byEnd) return byEnd;
    const byStart = (isoDay(pb.start) || 0) - (isoDay(pa.start) || 0);
    if (byStart) return byStart;
    const ia = "id" in pa ? pa.id : "", ib = "id" in pb ? pb.id : "";
    return ia < ib ? -1 : ia > ib ? 1 : a - b;
  });
  const seen = new Map<string, number>();
  const ranks = new Array<number>(polls.length);
  for (const i of order) {
    const k = pollsterKey(polls[i].pollster);
    const r = seen.get(k) ?? 0;
    ranks[i] = r;
    seen.set(k, r + 1);
  }
  return ranks;
}

// ---------------------------------------------------------------------------
// Margins and averages
// ---------------------------------------------------------------------------

function lastWord(s: string): string {
  const parts = s.trim().toLowerCase().split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

/** A poll's share for a candidate: exact name, then case-insensitive, then matching surname. */
function shareFor(p: { results: { name: string; pct: number }[] }, name: string): number | null {
  const ok = (x: { pct: number } | undefined) => (x && Number.isFinite(x.pct) ? x.pct : null);
  const exact = ok(p.results.find((r) => r.name === name));
  if (exact != null) return exact;
  const lower = name.trim().toLowerCase();
  const ci = ok(p.results.find((r) => r.name.trim().toLowerCase() === lower));
  if (ci != null) return ci;
  const sur = lastWord(name);
  const bySurname = p.results.filter((r) => lastWord(r.name) === sur);
  return bySurname.length === 1 ? ok(bySurname[0]) : null;
}

/** Two-party margin of a poll, (D - R) / (D + R) * 100; null if either candidate is missing. */
export function twoPartyMargin(p: Poll, dName: string, rName: string): number | null {
  const d = shareFor(p, dName);
  const r = shareFor(p, rName);
  if (d == null || r == null || d + r <= 0) return null;
  return ((d - r) / (d + r)) * 100;
}

/** Margin for a matchup: by candidate name, falling back to the poll's lone D and lone R entries. */
function matchupMargin(p: Poll, dName: string, rName: string): number | null {
  const byName = twoPartyMargin(p, dName, rName);
  if (byName != null) return byName;
  const ds = p.results.filter((r) => r.party === "D");
  const rs = p.results.filter((r) => r.party === "R");
  if (ds.length !== 1 || rs.length !== 1) return null;
  const d = ds[0].pct, r = rs[0].pct;
  if (!Number.isFinite(d) || !Number.isFinite(r) || d + r <= 0) return null;
  return ((d - r) / (d + r)) * 100;
}

function candidateNames(matchup: Matchup): { d: string; r: string } {
  const d = matchup.candidates.find((c) => c.party === "D")?.name ?? "Democrat";
  const r = matchup.candidates.find((c) => c.party === "R")?.name ?? "Republican";
  return { d, r };
}

/**
 * Weighted average of a set of polls for a matchup.
 *   margin    weighted mean two-party margin (null when no poll has positive weight and a margin);
 *   shares    weighted mean share for each matchup candidate, over the polls that list them;
 *   polls     number of polls that contributed (positive weight and a margin);
 *   weightSum sum of the contributing polls' weights (W in the state-poll blend);
 *   weights   weight of every poll id passed in (0 for polls that were dropped).
 */
export function average(polls: Poll[], matchup: Matchup, asOf: Date): Average {
  const { d, r } = candidateNames(matchup);
  const ranks = pollsterRanks(polls);
  const weights: Record<string, number> = {};
  let wSum = 0, mSum = 0, used = 0;
  let lastDay = -Infinity, lastPoll: string | null = null;
  const shareSum: Record<string, number> = {};
  const shareW: Record<string, number> = {};

  polls.forEach((p, i) => {
    const w = pollWeight(p, asOf, ranks[i]);
    const margin = matchupMargin(p, d, r);
    const ok = w > 0 && margin != null;
    weights[p.id] = ok ? w : 0;
    if (!ok) return;
    wSum += w;
    mSum += w * margin;
    used++;
    const day = isoDay(p.end);
    if (day > lastDay) { lastDay = day; lastPoll = p.end; }
    for (const c of matchup.candidates) {
      const s = shareFor(p, c.name);
      if (s == null) continue;
      shareSum[c.name] = (shareSum[c.name] ?? 0) + w * s;
      shareW[c.name] = (shareW[c.name] ?? 0) + w;
    }
  });

  const shares: Record<string, number> = {};
  for (const name of Object.keys(shareSum)) shares[name] = shareSum[name] / shareW[name];
  return { margin: wSum > 0 ? mSum / wSum : null, shares, polls: used, weightSum: wSum, lastPoll, weights };
}

// ---------------------------------------------------------------------------
// Baselines from past results
// ---------------------------------------------------------------------------

export type PresLookup = (abbr: string, year: 2020 | 2024) => { D: number; R: number } | null;

function margin2(v: { D: number; R: number } | null | undefined): number | null {
  if (!v || !(v.D + v.R > 0)) return null;
  return ((v.D - v.R) / (v.D + v.R)) * 100;
}

/**
 * Two-party margins of the 2020 and 2024 presidential results for every unit.
 * Statewide units (Maine and Nebraska included) come from `pres` (state totals); the five
 * Maine/Nebraska districts come from `districts`. A missing result falls back to the national margin.
 */
export function buildBaselines(
  pres: PresLookup,
  national: Record<2020 | 2024, { D: number; R: number }>,
  districts: DistrictResults,
): Record<2020 | 2024, Baseline> {
  const build = (year: 2020 | 2024): Baseline => {
    const nat = margin2(national[year]) ?? 0;
    const units: Record<UnitCode, number> = {};
    for (const u of UNITS) {
      const raw = u.district
        ? (districts[String(year) as "2020" | "2024"] as Record<string, { D: number; R: number }> | undefined)?.[u.code]
        : pres(u.state, year);
      units[u.code] = margin2(raw) ?? nat;
    }
    return { year, national: nat, units };
  };
  return { 2020: build(2020), 2024: build(2024) };
}

// ---------------------------------------------------------------------------
// Uncertainty and ratings
// ---------------------------------------------------------------------------

/**
 * Standard deviations (points of margin) of the error components, shrinking toward election day.
 * With t = sqrt(min(days, 800) / 730): national 2.5 + 4.5t, region 1.5 + 1.0t, state 2.5 + 2.0t,
 * district 2.0 (a district also shares its state's draw).
 */
export function uncertainty(days: number): { national: number; region: number; state: number; district: number } {
  const t = Math.sqrt(Math.min(Math.max(0, days), 800) / 730);
  return { national: 2.5 + 4.5 * t, region: 1.5 + 1.0 * t, state: 2.5 + 2.0 * t, district: 2.0 };
}

/** Rating from the probability the Democrat carries a unit. */
export function ratingFor(pD: number): Rating {
  if (pD >= 0.95) return "Safe D";
  if (pD >= 0.8) return "Likely D";
  if (pD >= 0.6) return "Lean D";
  if (pD > 0.4) return "Tossup";
  if (pD > 0.2) return "Lean R";
  if (pD > 0.05) return "Likely R";
  return "Safe R";
}

/** Standard normal CDF via the Numerical Recipes erfc approximation (fractional error < 1.2e-7). */
function normalCdf(z: number): number {
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc =
    t *
    Math.exp(
      -x * x - 1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 +
        t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

/**
 * Inverse of the standard normal CDF (Acklam's rational approximation, relative error < 1.2e-9).
 * -Infinity at 0, Infinity at 1.
 */
export function normalInv(p: number): number {
  if (!(p > 0)) return -Infinity;
  if (!(p < 1)) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -normalInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------------------------------------------------------------------------
// Matchups and scenarios
// ---------------------------------------------------------------------------

/** The matchup with the most national polls ending within 365 days of asOf; ties go to the newest poll. */
export function defaultMatchup(file: PollsFile, asOf: Date): Matchup | null {
  let best: Matchup | null = null;
  let bestCount = -1, bestNewest = -Infinity;
  for (const m of file?.matchups ?? []) {
    let count = 0, newest = -Infinity;
    for (const p of m.national) {
      const age = pollAge(p, asOf);
      if (age <= DEFAULT_MATCHUP_WINDOW_DAYS) count++;
      const day = isoDay(p.end);
      if (day > newest) newest = day;
    }
    if (count > bestCount || (count === bestCount && newest > bestNewest)) {
      best = m;
      bestCount = count;
      bestNewest = newest;
    }
  }
  return best;
}

/** A candidate offered in the opponent pickers: one party's entry, with its national-poll count. */
export type PartyCandidate = MatchupCandidate & {
  /** National polls (not past the 730-day cutoff at asOf) across the polled matchups the candidate is in for this party. */
  polls: number;
};

/**
 * Candidates per party for the opponent pickers: everyone in a polled matchup. Republicans and Democrats come
 * from two-way and three-way matchups, independents only from three-way ones (a candidate polled under two
 * parties is listed under each). Ordered by national polls (not past the cutoff at asOf), then all their
 * national polls, then name.
 */
export function candidatesByParty(file: PollsFile, asOf: Date): Record<FParty, PartyCandidate[]> {
  const found: Record<FParty, Map<string, { c: MatchupCandidate; recent: number; all: number }>> = { R: new Map(), D: new Map(), I: new Map() };
  for (const m of file?.matchups ?? []) {
    const recent = m.national.filter((p) => pollAge(p, asOf) <= MAX_AGE_DAYS).length;
    for (const c of m.candidates ?? []) {
      if (c.party === "I" && m.candidates.length < 3) continue;
      const map = found[c.party];
      if (!map) continue;
      const e = map.get(c.short) ?? { c: { name: c.name, short: c.short, party: c.party }, recent: 0, all: 0 };
      e.recent += recent;
      e.all += m.national.length;
      map.set(c.short, e);
    }
  }
  const list = (party: FParty): PartyCandidate[] =>
    [...found[party].values()]
      .sort((x, y) => y.recent - x.recent || y.all - x.all || x.c.name.localeCompare(y.c.name))
      .map((e) => ({ ...e.c, polls: e.recent }));
  return { R: list("R"), D: list("D"), I: list("I") };
}

/** Matchup key of a pairing, in the polls file's format: short names ordered R, D, I joined by "|". */
export function pairingKey(r: string, d: string, i?: string | null): string {
  return i ? `${r}|${d}|${i}` : `${r}|${d}`;
}

/** Two-way matchup's R and D candidates, or null when it is not one R against one D. */
function twoWay(m: Matchup): { r: MatchupCandidate; d: MatchupCandidate } | null {
  if (m.candidates?.length !== 2) return null;
  const r = m.candidates.find((c) => c.party === "R");
  const d = m.candidates.find((c) => c.party === "D");
  return r && d ? { r, d } : null;
}

type EstimateFit = {
  mu: number;
  /** Democratic effect a_D by short name. */
  a: Map<string, number>;
  /** Republican effect b_R by short name. */
  b: Map<string, number>;
  /** Connected component of each candidate in the polled-pair graph, by "R:short" / "D:short". */
  component: Map<string, number>;
  /** The matchups the fit used, with their national averages. */
  rows: { key: string; r: string; d: string; y: number; w: number; polls: number }[];
};

/** Solve A x = y in place by Gaussian elimination with partial pivoting (A square, non-singular). */
function solveLinear(A: number[][], y: number[]): number[] {
  const n = y.length;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (piv !== col) {
      [A[col], A[piv]] = [A[piv], A[col]];
      [y[col], y[piv]] = [y[piv], y[col]];
    }
    const p = A[col][col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / p;
      if (f === 0) continue;
      for (let k = col; k < n; k++) A[r][k] -= f * A[col][k];
      y[r] -= f * y[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = y[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

const fitCache = new WeakMap<PollsFile, Map<number, EstimateFit>>();

/**
 * Additive fit of the polled two-way matchups: y_m ~ mu + a_D - b_R, where y_m is the matchup's national
 * average at asOf, weighted by the average's weightSum, with a ridge penalty of 0.5 on every a and b (not mu).
 * Solved exactly from the normal equations. Cached per file and asOf day (the file is treated as immutable).
 */
function estimateFit(file: PollsFile, asOf: Date): EstimateFit {
  const day = dateDay(asOf);
  let byDay = file ? fitCache.get(file) : undefined;
  const hit = byDay?.get(day);
  if (hit) return hit;

  const rows: EstimateFit["rows"] = [];
  for (const m of file?.matchups ?? []) {
    const tw = twoWay(m);
    if (!tw) continue;
    const avg = average(m.national, m, asOf);
    if (avg.margin == null || !(avg.weightSum > 0)) continue;
    rows.push({ key: m.key, r: tw.r.short, d: tw.d.short, y: avg.margin, w: avg.weightSum, polls: avg.polls });
  }
  const ds = [...new Set(rows.map((x) => x.d))];
  const rs = [...new Set(rows.map((x) => x.r))];
  const n = 1 + ds.length + rs.length;
  const di = new Map(ds.map((s, i) => [s, 1 + i]));
  const ri = new Map(rs.map((s, i) => [s, 1 + ds.length + i]));
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const y = new Array<number>(n).fill(0);
  for (const row of rows) {
    // Design row: +1 for mu, +1 for a_D, -1 for b_R.
    const idx = [0, di.get(row.d)!, ri.get(row.r)!];
    const sgn = [1, 1, -1];
    for (let p = 0; p < 3; p++) {
      y[idx[p]] += row.w * sgn[p] * row.y;
      for (let q = 0; q < 3; q++) A[idx[p]][idx[q]] += row.w * sgn[p] * sgn[q];
    }
  }
  for (let k = 1; k < n; k++) A[k][k] += ESTIMATE_RIDGE;
  const x = rows.length ? solveLinear(A, y) : [0];

  // Connected components of the polled-pair graph (union-find).
  const parent = new Map<string, string>();
  const find = (s: string): string => {
    if (!parent.has(s)) parent.set(s, s);
    let p = s;
    while (parent.get(p) !== p) p = parent.get(p)!;
    parent.set(s, p);
    return p;
  };
  for (const row of rows) {
    const u = find(`R:${row.r}`), v = find(`D:${row.d}`);
    if (u !== v) parent.set(u, v);
  }
  const roots = new Map<string, number>();
  const component = new Map<string, number>();
  for (const node of parent.keys()) {
    const root = find(node);
    if (!roots.has(root)) roots.set(root, roots.size);
    component.set(node, roots.get(root)!);
  }

  const fit: EstimateFit = {
    mu: x[0],
    a: new Map(ds.map((s) => [s, x[di.get(s)!]])),
    b: new Map(rs.map((s) => [s, x[ri.get(s)!]])),
    component,
    rows,
  };
  if (file) {
    if (!byDay) { byDay = new Map(); fitCache.set(file, byDay); }
    byDay.set(day, fit);
  }
  return fit;
}

/**
 * Estimated national margin (D minus R) for a Republican and a Democrat, by short name, from the additive fit
 * of the polled two-way matchups (see estimateFit): margin = mu + a_D - b_R. Null when either candidate has no
 * polled two-way matchup with a national average at asOf, or when the two are in different connected
 * components of the polled-pair graph (nothing links their polls). Also defined for a polled pairing (its
 * fitted value, not its poll average). rPolls/rWeight and dPolls/dWeight give each candidate's own evidence, so
 * a side resting on one nearly stale poll is not mistaken for one backed by all of `polls`.
 */
export function estimateMargin(file: PollsFile, rShort: string, dShort: string, asOf: Date): MatchupEstimate | null {
  const fit = estimateFit(file, asOf);
  const cr = fit.component.get(`R:${rShort}`);
  const cd = fit.component.get(`D:${dShort}`);
  if (cr === undefined || cd === undefined || cr !== cd) return null;
  const basis = fit.rows.filter((x) => x.r === rShort || x.d === dShort);
  const rRows = fit.rows.filter((x) => x.r === rShort);
  const dRows = fit.rows.filter((x) => x.d === dShort);
  return {
    margin: fit.mu + fit.a.get(dShort)! - fit.b.get(rShort)!,
    basis: basis.map((x) => x.key),
    polls: basis.reduce((s, x) => s + x.polls, 0),
    rPolls: rRows.reduce((s, x) => s + x.polls, 0),
    rWeight: rRows.reduce((s, x) => s + x.w, 0),
    dPolls: dRows.reduce((s, x) => s + x.polls, 0),
    dWeight: dRows.reduce((s, x) => s + x.w, 0),
  };
}

/**
 * The matchup for a key: the polled matchup with that key, or for an unpolled two-way pairing ("R short|D short",
 * both candidates from candidatesByParty) a matchup with no polls whose margin is estimated (estimateMargin).
 * A polled matchup whose national polls are all past the cutoff at asOf counts as unpolled: a two-way one comes
 * back as a copy of itself (its old polls kept for display, all with weight 0) carrying an estimate with
 * stale: true, a three-way one (or a two-way one the remaining polls do not link) is null.
 * Null when the key is none of these: unknown candidates, an unpolled three-way pairing, or a pairing the polls
 * do not link.
 */
export function resolveMatchup(file: PollsFile, key: string, asOf: Date): Matchup | null {
  if (!key) return null;
  const polled = (file?.matchups ?? []).find((m) => m.key === key);
  if (polled) {
    const avg = average(polled.national, polled, asOf);
    if (avg.margin != null && avg.weightSum > 0) return polled;
    const tw = twoWay(polled);
    const estimate = tw ? estimateMargin(file, tw.r.short, tw.d.short, asOf) : null;
    if (!estimate) return null;
    return { ...polled, estimate: polled.national.length ? { ...estimate, stale: true } : estimate };
  }
  const parts = key.split("|");
  if (parts.length !== 2) return null;
  const cands = candidatesByParty(file, asOf);
  const r = cands.R.find((c) => c.short === parts[0]);
  const d = cands.D.find((c) => c.short === parts[1]);
  if (!r || !d) return null;
  const estimate = estimateMargin(file, r.short, d.short, asOf);
  if (!estimate) return null;
  return {
    key: pairingKey(r.short, d.short),
    label: `${r.name} vs. ${d.name}`,
    candidates: [
      { name: r.name, short: r.short, party: "R" },
      { name: d.name, short: d.short, party: "D" },
    ],
    national: [],
    states: {},
    estimate,
  };
}

function zeroRegions(): Record<Region, number> {
  return { Northeast: 0, Midwest: 0, South: 0, West: 0 };
}

/** The scenario the page starts from: default matchup, poll-based means, no shifts, no clicks. */
export function defaultScenario(file: PollsFile, asOf: Date): Scenario {
  return { matchupKey: defaultMatchup(file, asOf)?.key ?? "", base: "polls", nationalShift: 0, regionShift: zeroRegions(), overrides: {} };
}

/**
 * Clamp a shift to [-15, 15] and round it to the nearest 0.5, halves away from zero so rounding is
 * symmetric (1.25 -> 1.5, -1.25 -> -1.5); 0 for anything non-numeric.
 */
function normShift(x: unknown): number {
  const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN;
  if (!Number.isFinite(n)) return 0;
  const c = Math.min(SHIFT_LIMIT, Math.max(-SHIFT_LIMIT, n));
  const r = Math.sign(c) * Math.round(Math.abs(c) / SHIFT_STEP) * SHIFT_STEP;
  return r === 0 ? 0 : r; // no -0
}

function fmtShift(n: number): string {
  return String(normShift(n));
}

/**
 * Scenario as a query string (no leading "?"), listing only values that differ from defaultScenario:
 *   m=matchup key, b=polls|2024|2020, s=national shift, rN/rM/rS/rW=region shifts,
 *   o=picks in unit order, e.g. "PA:LeanD,GA:R,ME-2:T" (the OVERRIDES strings). The default scenario encodes to "".
 * m= is written whenever the matchup differs from the default or anything else is written (so a
 * shared link keeps its matchup after the default matchup changes); never for an empty key.
 */
export function encodeScenario(s: Scenario, file: PollsFile, asOf: Date): string {
  const def = defaultScenario(file, asOf);
  const parts: string[] = [];
  if (s.base !== def.base) parts.push(`b=${s.base}`);
  const ns = normShift(s.nationalShift);
  if (ns !== 0) parts.push(`s=${fmtShift(ns)}`);
  for (const r of REGIONS) {
    const v = normShift(s.regionShift?.[r]);
    if (v !== 0) parts.push(`${REGION_PARAM[r]}=${fmtShift(v)}`);
  }
  const o = UNITS.filter((u) => isOverride(s.overrides?.[u.code])).map((u) => `${u.code}:${s.overrides[u.code]}`);
  if (o.length) parts.push(`o=${o.join(",")}`);
  if (s.matchupKey && (s.matchupKey !== def.matchupKey || parts.length)) parts.unshift(`m=${encodeURIComponent(s.matchupKey)}`);
  return parts.join("&");
}

/** True for one of the seven pick strings (OVERRIDES). */
export function isOverride(x: unknown): x is Override {
  return typeof x === "string" && (OVERRIDES as string[]).includes(x);
}

/**
 * Inverse of encodeScenario. Unknown parameters are ignored; invalid values fall back to the defaults.
 * m= is kept when it resolves (a polled matchup or an estimable pairing, see resolveMatchup). Pick values are
 * read case-insensitively, so older links (o=PA:D,GA:t) still work.
 */
export function decodeScenario(q: string, file: PollsFile, asOf: Date): Scenario {
  const s = defaultScenario(file, asOf);
  const params = new URLSearchParams((q ?? "").replace(/^[?#]/, ""));

  const m = params.get("m");
  if (m != null && resolveMatchup(file, m, asOf)) s.matchupKey = m;

  const b = params.get("b");
  if (b === "polls" || b === "2024" || b === "2020") s.base = b;

  if (params.has("s")) s.nationalShift = normShift(params.get("s"));
  for (const r of REGIONS) {
    const k = REGION_PARAM[r];
    if (params.has(k)) s.regionShift[r] = normShift(params.get(k));
  }

  const o = params.get("o");
  if (o) {
    for (const item of o.split(",")) {
      const [rawCode, rawPick] = item.split(":");
      const code = (rawCode ?? "").trim().toUpperCase();
      const pick = PICK_BY_LOWER.get((rawPick ?? "").trim().toLowerCase());
      if (code && UNIT_BY_CODE[code] && pick) s.overrides[code] = pick;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// Random numbers
// ---------------------------------------------------------------------------

/** mulberry32: small, fast, seedable 32-bit PRNG returning floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draws by the Box-Muller transform (both values of each pair are used). */
function normals(rand: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare != null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u <= Number.EPSILON) u = rand();
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

// ---------------------------------------------------------------------------
// Forecast
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Opt-in detail output (forecast(..., { detail: true })): per-simulation tallies and the working of each unit's mean.
// None of it changes the plain Forecast: the same seed gives the same simulations with or without detail.
// ---------------------------------------------------------------------------

/** Democratic (or Republican) electoral votes at or above this count as a landslide in the detail summary. */
export const LANDSLIDE_EV = 350;
/** A tipping-point unit decided by less than this many points of two-party margin counts as recount range. */
export const RECOUNT_MARGIN = 0.5;

export type DetailOptions = {
  /**
   * Weight of each unit in the simulated national popular vote (e.g. its 2024 two-party votes). Units left out
   * weigh 0; normalized to sum to 1. Default: electoral votes of the 51 statewide units (districts 0), a rough
   * stand-in for turnout. Maine's and Nebraska's districts should weigh 0 when their statewide unit carries the
   * whole state's votes.
   */
  voteWeights?: Record<UnitCode, number>;
};

/** How one unit's mean was formed (the steps forecast() takes; see its doc comment). Margins are D minus R. */
export type UnitSteps = {
  code: UnitCode;
  base: Scenario["base"];
  /** The past result the swing starts from: 2024 for base "polls" and "2024", 2020 for base "2020". */
  baselineYear: 2020 | 2024;
  baseline: number;
  /** National margin of that year. */
  baselineNational: number;
  /** The scenario's national shift (already inside nationalSwing). */
  nationalShift: number;
  /** National mean (after the shift) minus baselineNational: the uniform swing applied to every unit. */
  nationalSwing: number;
  regionShift: number;
  /** baseline + nationalSwing + regionShift. */
  swingMean: number;
  /**
   * The unit's own state polls of the matchup (base "polls" only), null when it has none: their weighted
   * average, summed weight W, count, blend weight w = W / (W + 1.5), the average with the scenario's national
   * and region shifts added, and the blended mean w * shifted + (1 - w) * swingMean.
   */
  statePolls: { average: number; weightSum: number; polls: number; blend: number; shifted: number; blended: number } | null;
  /** For a Maine or Nebraska district without its own polls: the statewide unit's state-poll adjustment it carries. */
  stateAdjust: number | null;
  /** The model's mean (UnitProjection.margin). */
  mean: number;
  sd: number;
  /** The error components (one standard deviation each) combined in quadrature into sd. district is 0 for statewide units. */
  sdParts: { national: number; region: number; state: number; district: number };
  /** normalCdf(mean / sd): the model's chance before any pick. */
  pModel: number;
};

export type DetailSummary = {
  /** Share of simulations where the Democrat wins the national popular vote (two-party margin above 0). */
  pPopularD: number;
  popularMean: number;
  popularP10: number;
  popularP90: number;
  /** Democrat reaches 270 but loses the popular vote. */
  pSplitD: number;
  /** Republican reaches 270 but loses the popular vote. */
  pSplitR: number;
  /** Democrat wins at least LANDSLIDE_EV electoral votes / the Republican does. */
  pLandslideD: number;
  pLandslideR: number;
  /** The tipping-point unit is decided by less than RECOUNT_MARGIN points (its simulated margin). */
  pRecount: number;
  /** Share of simulations in which each unit is the tipping point (sums to 1 - pTie, less any locked tipping units). */
  tipping: Record<UnitCode, number>;
  /** Share of simulations in which the Democrat carries each unit. */
  simChance: Record<UnitCode, number>;
};

export type ForecastDetail = {
  /** Unit order of the per-simulation arrays (the order of Forecast.units). */
  units: UnitCode[];
  /** Number of simulations. */
  n: number;
  /** Democratic electoral votes in each simulation. */
  ev: Int16Array;
  /** Simulated national popular-vote margin (D minus R, points) in each simulation: the weighted mean of the unit margins. */
  popular: Float32Array;
  /** Index (into units) of the tipping-point unit in each simulation; -1 for a 269-269 tie. */
  tipping: Int16Array;
  /** Simulated margin in the tipping-point unit (NaN for a tie or when that unit is a Safe pick). */
  tippingMargin: Float32Array;
  /** carried[s * units.length + i] is 1 when the Democrat carries unit i in simulation s. */
  carried: Uint8Array;
  /** Normalized popular-vote weights actually used. */
  popularWeights: Record<UnitCode, number>;
  steps: Record<UnitCode, UnitSteps>;
  summary: DetailSummary;
};

export type ForecastWithDetail = Forecast & { detail: ForecastDetail };

type SimCollector = {
  weights: Float64Array;
  ev: Int16Array;
  popular: Float32Array;
  tipping: Int16Array;
  tippingMargin: Float32Array;
  carried: Uint8Array;
};

/** Placeholder matchup when the polls file has none, so the page can still show a swing map. */
function genericMatchup(key: string): Matchup {
  return {
    key,
    label: "Generic Democrat vs. Republican",
    candidates: [
      { name: "Republican", short: "Republican", party: "R" },
      { name: "Democrat", short: "Democrat", party: "D" },
    ],
    national: [],
    states: {},
  };
}

/**
 * Project every unit and simulate the Electoral College for a scenario.
 *
 * Unit means (two-party margin, D minus R):
 *   base "polls": national mean = M + national shift, where for a two-way matchup with a usable national
 *     poll average P (summed weight W) and the additive fit's value F for the pairing (estimateMargin),
 *     M = (W * P + k * F) / (W + k) with k = NATIONAL_FIT_PRIOR (0.5), so thin polling leans on the fit;
 *     M = F for an estimated matchup (no usable polls: unpolled, or polled but all past the cutoff);
 *     M = P for a three-way matchup; the 2024 national margin when there is neither.
 *     forecast.nationalBlend reports P, W, F and the fit share k / (W + k). Swing mean = unit's 2024 margin +
 *     (national mean - 2024 national margin) + region shift. Where the unit has state polls for the
 *     matchup, with W their summed weight and w = W / (W + 1.5):
 *     mean = w * (state poll average + national shift + region shift) + (1 - w) * swing mean.
 *     A Maine or Nebraska district without its own polls carries its statewide unit's adjustment:
 *     mean = district swing mean + (statewide blended mean - statewide swing mean).
 *   base "2024" / "2020": unit mean = that year's margin + national shift + region shift.
 *
 * Simulation: per run, one national error, one per region, one per state (shared by a state's
 * statewide unit and its districts) and one per district; a unit goes D when mean + errors > 0.
 * With base "polls", the national error sd gains ESTIMATE_SD * fitShare in quadrature (so does every unit's
 * sd): the full ESTIMATE_SD for an estimated matchup, a small amount for a well-polled one, none for a
 * three-way matchup or a past-result base.
 *
 * Picks (scenario.overrides): "D"/"R" are fixed (pD 1/0). Likely, Lean and Tossup picks set pD to
 * PICK_CHANCE and are simulated around pickMargin = sd * normalInv(pD) instead of the model's mean, so the
 * unit's own chance matches the pick while it keeps sharing the national, regional and state errors. Their
 * margin stays the model's; rating is the picked rating. In the EV tally Likely/Lean picks count for their
 * party and Tossup picks for neither.
 *
 * With opts.detail (true or DetailOptions) the result also carries `detail` (ForecastDetail): every simulation's
 * Democratic electoral votes, popular-vote margin, tipping-point unit and its margin, and which units the Democrat
 * carried, plus the steps behind each unit's mean and a summary (popular-vote and electoral-vote splits,
 * landslides, recount-range tipping points, tipping-point frequency per unit). Everything else is unchanged:
 * the random stream is the same, so the plain fields are identical with or without detail.
 * Per simulation, the tipping point is found as in tippingPointOf, on the simulated margins of the winner
 * (Safe picks for the winner first); a 269-269 tie has none.
 */
export function forecast(
  file: PollsFile,
  baselines: Record<2020 | 2024, Baseline>,
  scenario: Scenario,
  asOf: Date,
  opts: { sims?: number; seed?: number; detail: true | DetailOptions },
): ForecastWithDetail;
export function forecast(
  file: PollsFile,
  baselines: Record<2020 | 2024, Baseline>,
  scenario: Scenario,
  asOf: Date,
  opts?: { sims?: number; seed?: number; detail?: false | true | DetailOptions },
): Forecast;
export function forecast(
  file: PollsFile,
  baselines: Record<2020 | 2024, Baseline>,
  scenario: Scenario,
  asOf: Date,
  opts?: { sims?: number; seed?: number; detail?: boolean | DetailOptions },
): Forecast | ForecastWithDetail {
  const wantDetail = !!opts?.detail;
  const detailOpts: DetailOptions = typeof opts?.detail === "object" && opts.detail ? opts.detail : {};
  const steps: Record<UnitCode, UnitSteps> = {};
  const nSims = Math.max(1, Math.floor(opts?.sims ?? DEFAULT_SIMS));
  const seed = opts?.seed ?? DEFAULT_SEED;
  const days = daysUntil(asOf);
  const b2024 = baselines[2024];
  const nationalShift = scenario.nationalShift ?? 0;
  const regionShift = (r: Region) => scenario.regionShift?.[r] ?? 0;
  const overrides = scenario.overrides ?? {};

  const fallback = defaultMatchup(file, asOf);
  const matchup =
    resolveMatchup(file, scenario.matchupKey ?? "", asOf) ??
    (fallback ? resolveMatchup(file, fallback.key, asOf) ?? fallback : null) ??
    genericMatchup(scenario.matchupKey ?? "");
  const national = average(matchup.national, matchup, asOf);
  const unc = uncertainty(days);

  // National mean.
  let nationalMargin: number;
  let nationalBlend: Forecast["nationalBlend"];
  if (scenario.base === "polls") {
    const hasPolls = national.margin != null && national.weightSum > 0;
    const tw = twoWay(matchup);
    // A polled two-way matchup is shrunk toward the fit; an unpolled (or stale) one takes the fit outright.
    const fit = hasPolls ? (tw ? estimateMargin(file, tw.r.short, tw.d.short, asOf) : null) : matchup.estimate ?? null;
    const W = hasPolls ? national.weightSum : 0;
    const P = hasPolls ? national.margin! : 0;
    // Share of the mean taken from the fit: k / (W + k), so 1 for an unpolled pairing, 0 without a fit.
    const fitShare = fit ? NATIONAL_FIT_PRIOR / (W + NATIONAL_FIT_PRIOR) : 0;
    const mean = fit ? (1 - fitShare) * P + fitShare * fit.margin : hasPolls ? P : b2024.national;
    const extraSd = ESTIMATE_SD * fitShare;
    if (extraSd > 0) unc.national = Math.sqrt(unc.national ** 2 + extraSd ** 2);
    nationalMargin = mean + nationalShift;
    nationalBlend = { pollMargin: hasPolls ? P : null, pollWeight: W, fitMargin: fit ? fit.margin : null, fitShare, extraSd, margin: mean };
  } else nationalMargin = baselines[scenario.base].national + nationalShift;
  const swing = nationalMargin - b2024.national;

  // Poll-based means: the national swing, blended with the unit's own state polls where it has any.
  const pollMean = (u: (typeof UNITS)[number]) => {
    const reg = regionShift(u.region);
    const swingMean = b2024.units[u.code] + swing + reg;
    const sp = matchup.states?.[u.code] ?? [];
    const avg = sp.length ? average(sp, matchup, asOf) : null;
    if (avg && avg.margin != null && avg.weightSum > 0) {
      const w = avg.weightSum / (avg.weightSum + STATE_BLEND_PRIOR);
      return { mean: w * (avg.margin + nationalShift + reg) + (1 - w) * swingMean, swingMean, polls: avg.polls, avg: avg.margin, W: avg.weightSum, w };
    }
    return { mean: swingMean, swingMean, polls: 0, avg: null, W: 0, w: 0 };
  };
  // Statewide state-poll adjustment (blended mean - swing mean) of states with districts, by state.
  const stateAdjust = new Map<string, number>();
  if (scenario.base === "polls") {
    const withDistricts = new Set(UNITS.filter((u) => u.district).map((u) => u.state));
    for (const u of UNITS) {
      if (u.district || !withDistricts.has(u.state)) continue;
      const pm = pollMean(u);
      if (pm.polls > 0) stateAdjust.set(u.state, pm.mean - pm.swingMean);
    }
  }

  // Unit means.
  const units: UnitProjection[] = UNITS.map((u) => {
    const reg = regionShift(u.region);
    let mean: number;
    let source: UnitProjection["source"];
    let statePolls = 0;
    if (scenario.base === "polls") {
      const pm = pollMean(u);
      const adj = u.district ? stateAdjust.get(u.state) : undefined;
      if (pm.polls > 0) {
        mean = pm.mean;
        source = "state polls + national";
        statePolls = pm.polls;
      } else if (adj !== undefined) {
        // A district without its own polls carries its statewide unit's state-poll adjustment.
        mean = pm.swingMean + adj;
        source = "state polls + national";
      } else {
        mean = pm.swingMean;
        source = "national swing";
      }
    } else {
      mean = baselines[scenario.base].units[u.code] + nationalShift + reg;
      source = scenario.base === "2024" ? "2024 result" : "2020 result";
    }
    const sd = Math.sqrt(unc.national ** 2 + unc.region ** 2 + unc.state ** 2 + (u.district ? unc.district ** 2 : 0));
    const ov = overrides[u.code];
    const pick = isOverride(ov) ? ov : undefined;
    const pD = pick ? PICK_CHANCE[pick] : normalCdf(mean / sd);
    const rating: Rating = pick ? PICK_RATING[pick] : ratingFor(pD);
    const proj: UnitProjection = { code: u.code, name: u.name, ev: u.ev, region: u.region, margin: mean, sd, pD, rating, source, statePolls };
    if (pick) {
      proj.override = pick;
      if (pick !== "D" && pick !== "R") proj.pickMargin = pick === "T" ? 0 : sd * normalInv(pD);
    }
    if (wantDetail) {
      const polls = scenario.base === "polls";
      const year: 2020 | 2024 = scenario.base === "2020" ? 2020 : 2024;
      const baseline = baselines[year].units[u.code];
      const baselineNational = baselines[year].national;
      const pm = polls ? pollMean(u) : null;
      const adj = polls && u.district && pm && pm.polls === 0 ? stateAdjust.get(u.state) : undefined;
      steps[u.code] = {
        code: u.code,
        base: scenario.base,
        baselineYear: year,
        baseline,
        baselineNational,
        nationalShift,
        nationalSwing: nationalMargin - baselineNational,
        regionShift: reg,
        swingMean: pm ? pm.swingMean : mean,
        statePolls:
          pm && pm.polls > 0 && pm.avg != null
            ? { average: pm.avg, weightSum: pm.W, polls: pm.polls, blend: pm.w, shifted: pm.avg + nationalShift + reg, blended: pm.mean }
            : null,
        stateAdjust: adj ?? null,
        mean,
        sd,
        sdParts: { national: unc.national, region: unc.region, state: unc.state, district: u.district ? unc.district : 0 },
        pModel: normalCdf(mean / sd),
      };
    }
    return proj;
  });

  // Deterministic electoral-vote tally: favoured side by mean, overrides win.
  const ev = { D: 0, R: 0, T: 0 };
  const evByRating = Object.fromEntries(RATINGS.map((r) => [r, 0])) as Record<Rating, number>;
  for (const u of units) {
    const side = u.override ? PICK_SIDE[u.override] : u.margin > 0 ? "D" : u.margin < 0 ? "R" : "T";
    ev[side] += u.ev;
    evByRating[u.rating] += u.ev;
  }

  const collect = wantDetail ? newCollector(units, nSims, detailOpts) : undefined;
  const sims = simulate(units, unc, nSims, seed, collect);
  const tippingPoint = ev.D === ev.R ? null : tippingPointOf(units, ev.D > ev.R ? "D" : "R", ev);

  const out: Forecast = { asOf: isoOf(asOf), daysToElection: days, matchup, national, nationalMargin, units, ev, evByRating, sims, tippingPoint };
  if (nationalBlend) out.nationalBlend = nationalBlend;
  if (collect) return { ...out, detail: buildDetail(units, collect, steps, nSims) };
  return out;
}

/** Popular-vote weights (normalized) and empty per-simulation arrays for the detail output. */
function newCollector(units: UnitProjection[], nSims: number, o: DetailOptions): SimCollector {
  const n = units.length;
  const weights = new Float64Array(n);
  const given = o.voteWeights;
  let sum = 0;
  if (given) {
    units.forEach((u, i) => {
      const w = given[u.code];
      weights[i] = typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 0;
      sum += weights[i];
    });
  }
  if (!(sum > 0)) {
    sum = 0;
    units.forEach((u, i) => {
      weights[i] = UNIT_BY_CODE[u.code]?.district ? 0 : u.ev;
      sum += weights[i];
    });
  }
  for (let i = 0; i < n; i++) weights[i] /= sum;
  return {
    weights,
    ev: new Int16Array(nSims),
    popular: new Float32Array(nSims),
    tipping: new Int16Array(nSims),
    tippingMargin: new Float32Array(nSims),
    carried: new Uint8Array(nSims * n),
  };
}

/** The detail output from the collected simulations. */
function buildDetail(units: UnitProjection[], c: SimCollector, steps: Record<UnitCode, UnitSteps>, nSims: number): ForecastDetail {
  const n = units.length;
  let popD = 0, popSum = 0, splitD = 0, splitR = 0, landD = 0, landR = 0, recount = 0;
  const tipCount = new Float64Array(n);
  const carriedCount = new Float64Array(n);
  for (let s = 0; s < nSims; s++) {
    const d = c.ev[s];
    const pv = c.popular[s];
    popSum += pv;
    if (pv > 0) popD++;
    if (d >= EV_TO_WIN && pv < 0) splitD++;
    if (d <= TOTAL_EV - EV_TO_WIN && pv > 0) splitR++;
    if (d >= LANDSLIDE_EV) landD++;
    if (TOTAL_EV - d >= LANDSLIDE_EV) landR++;
    const t = c.tipping[s];
    if (t >= 0) {
      tipCount[t]++;
      if (Math.abs(c.tippingMargin[s]) < RECOUNT_MARGIN) recount++;
    }
    const row = s * n;
    for (let i = 0; i < n; i++) carriedCount[i] += c.carried[row + i];
  }
  const sorted = Float32Array.from(c.popular).sort();
  const q = (p: number) => (nSims ? sorted[Math.min(nSims - 1, Math.max(0, Math.ceil(p * nSims) - 1))] : 0);
  const tipping: Record<UnitCode, number> = {};
  const simChance: Record<UnitCode, number> = {};
  const popularWeights: Record<UnitCode, number> = {};
  units.forEach((u, i) => {
    tipping[u.code] = tipCount[i] / nSims;
    simChance[u.code] = carriedCount[i] / nSims;
    popularWeights[u.code] = c.weights[i];
  });
  return {
    units: units.map((u) => u.code),
    n: nSims,
    ev: c.ev,
    popular: c.popular,
    tipping: c.tipping,
    tippingMargin: c.tippingMargin,
    carried: c.carried,
    popularWeights,
    steps,
    summary: {
      pPopularD: popD / nSims,
      popularMean: popSum / nSims,
      popularP10: q(0.1),
      popularP90: q(0.9),
      pSplitD: splitD / nSims,
      pSplitR: splitR / nSims,
      pLandslideD: landD / nSims,
      pLandslideR: landR / nSims,
      pRecount: recount / nSims,
      tipping,
      simChance,
    },
  };
}

/** Monte Carlo over the units; see forecast() for the error structure. */
function simulate(
  units: UnitProjection[],
  unc: { national: number; region: number; state: number; district: number },
  nSims: number,
  seed: number,
  collect?: SimCollector,
): Forecast["sims"] {
  const n = units.length;
  const mean = new Float64Array(n);
  const ev = new Int32Array(n);
  const regionIdx = new Int32Array(n);
  const stateIdx = new Int32Array(n);
  const districtIdx = new Int32Array(n); // -1 for statewide units
  const fixed = new Int8Array(n); // 1 = D, -1 = R, 0 = simulated (incl. Likely/Lean/Tossup picks, around pickMargin)
  const stateIndex = new Map<string, number>();
  let nDistricts = 0;
  units.forEach((p, i) => {
    const u = UNIT_BY_CODE[p.code];
    mean[i] = p.pickMargin ?? p.margin;
    ev[i] = p.ev;
    regionIdx[i] = Math.max(0, REGIONS.indexOf(u.region));
    if (!stateIndex.has(u.state)) stateIndex.set(u.state, stateIndex.size);
    stateIdx[i] = stateIndex.get(u.state)!;
    districtIdx[i] = u.district ? nDistricts++ : -1;
    fixed[i] = p.override === "D" ? 1 : p.override === "R" ? -1 : 0;
  });
  const nStates = stateIndex.size;
  const nRegions = REGIONS.length;
  const regionErr = new Float64Array(nRegions);
  const stateErr = new Float64Array(nStates);
  const districtErr = new Float64Array(nDistricts);
  const counts = new Float64Array(TOTAL_EV + 1);
  const gauss = normals(mulberry32(seed));
  let dWin = 0, rWin = 0, tie = 0, evSum = 0;
  // Detail only: every unit's simulated margin this run, and a reusable sort order for the tipping point.
  const simM = collect ? new Float64Array(n) : null;
  const tipKey = collect ? new Float64Array(n) : null;
  // Kept across runs: the order changes little from one run to the next, so an insertion sort is nearly linear.
  // One order per winning side (they run in opposite directions).
  const orders = collect ? [Int16Array.from({ length: n }, (_, i) => i), Int16Array.from({ length: n }, (_, i) => i)] : [];

  for (let s = 0; s < nSims; s++) {
    // Draw every component every run (even for fixed units) so the random stream does not depend
    // on the scenario: the same seed then gives comparable runs across scenarios.
    const nat = gauss() * unc.national;
    for (let r = 0; r < nRegions; r++) regionErr[r] = gauss() * unc.region;
    for (let k = 0; k < nStates; k++) stateErr[k] = gauss() * unc.state;
    for (let k = 0; k < nDistricts; k++) districtErr[k] = gauss() * unc.district;
    let d = 0;
    if (collect && simM && tipKey) {
      // Same tally as below, plus each unit's margin (Safe picks too, around the model's mean) for the
      // popular vote and the tipping point. No extra random draws, so the tally is identical.
      let pv = 0;
      const row = s * n;
      for (let i = 0; i < n; i++) {
        let m = mean[i] + nat + regionErr[regionIdx[i]] + stateErr[stateIdx[i]];
        if (districtIdx[i] >= 0) m += districtErr[districtIdx[i]];
        simM[i] = m;
        pv += collect.weights[i] * m;
        const dWon = fixed[i] === 1 || (fixed[i] === 0 && m > 0);
        if (dWon) d += ev[i];
        collect.carried[row + i] = dWon ? 1 : 0;
      }
      collect.ev[s] = d;
      collect.popular[s] = pv;
      if (d === TOTAL_EV - EV_TO_WIN + 1) {
        collect.tipping[s] = -1;
        collect.tippingMargin[s] = NaN;
      } else {
        const sign = d >= EV_TO_WIN ? 1 : -1;
        for (let i = 0; i < n; i++) tipKey[i] = fixed[i] === 1 ? sign * Infinity : fixed[i] === -1 ? -sign * Infinity : sign * simM[i];
        const order = orders[sign === 1 ? 0 : 1];
        // Insertion sort: key descending, ties by unit order (as tippingPointOf).
        for (let a = 1; a < n; a++) {
          const x = order[a];
          const kx = tipKey[x];
          let b = a - 1;
          while (b >= 0 && (tipKey[order[b]] < kx || (tipKey[order[b]] === kx && order[b] > x))) {
            order[b + 1] = order[b];
            b--;
          }
          order[b + 1] = x;
        }
        let cum = 0, tip = -1;
        for (const i of order) {
          cum += ev[i];
          if (cum >= EV_TO_WIN) { tip = i; break; }
        }
        collect.tipping[s] = tip;
        collect.tippingMargin[s] = tip >= 0 && fixed[tip] === 0 ? simM[tip] : NaN;
      }
    } else {
      for (let i = 0; i < n; i++) {
        if (fixed[i] === 1) { d += ev[i]; continue; }
        if (fixed[i] === -1) continue;
        let m = mean[i] + nat + regionErr[regionIdx[i]] + stateErr[stateIdx[i]];
        if (districtIdx[i] >= 0) m += districtErr[districtIdx[i]];
        if (m > 0) d += ev[i];
      }
    }
    counts[d]++;
    evSum += d;
    if (d >= EV_TO_WIN) dWin++;
    else if (d === TOTAL_EV - EV_TO_WIN + 1) tie++; // 269-269
    else rWin++;
  }

  const histogram = Array.from(counts, (c) => c / nSims);
  const quantile = (q: number) => {
    let cum = 0;
    for (let k = 0; k <= TOTAL_EV; k++) {
      cum += counts[k];
      if (cum >= q * nSims) return k;
    }
    return TOTAL_EV;
  };
  return {
    n: nSims,
    pDwin: dWin / nSims,
    pRwin: rWin / nSims,
    pTie: tie / nSims,
    meanD: evSum / nSims,
    p10D: quantile(0.1),
    p90D: quantile(0.9),
    histogram,
  };
}

/**
 * The unit that delivers the 270th electoral vote for `side`: units ordered from the strongest for
 * `side` to the weakest (Safe picks for `side` first, Safe picks against it last; Likely, Lean and
 * Tossup picks at their pickMargin, so a Tossup pick sits at 0; other units at their margin; ties by
 * unit order), accumulating electoral votes until 270.
 * Null when `side` has fewer than 270 in the electoral-vote tally `ev`, or when the unit that
 * crosses 270 is a Tossup pick.
 */
function tippingPointOf(units: UnitProjection[], side: "D" | "R", ev: { D: number; R: number }): UnitCode | null {
  if (ev[side] < EV_TO_WIN) return null;
  const sign = side === "D" ? 1 : -1;
  const key = (u: UnitProjection) =>
    u.override === "D" ? sign * Infinity : u.override === "R" ? -sign * Infinity : sign * (u.pickMargin ?? u.margin);
  const order = units.map((u, i) => ({ u, i, k: key(u) }));
  order.sort((a, b) => b.k - a.k || a.i - b.i);
  let cum = 0;
  for (const { u } of order) {
    cum += u.ev;
    if (cum >= EV_TO_WIN) return u.override === "T" ? null : u.code;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Primaries
// ---------------------------------------------------------------------------

/** Rows that are not candidates. */
const NOT_A_CANDIDATE = /^(others?|undecided|unsure|not sure|don'?t know|no opinion|none|someone else|other candidates?|would not vote|refused)\b/i;

/**
 * Weighted primary average with the same poll weights as the general election (recency, sample,
 * population, same-pollster decay, 730-day cutoff). Each candidate is averaged over the polls that
 * list them. Candidates sorted by average share, except that those listed in polls carrying less
 * than a quarter of the total weight (one-off hypotheticals) rank after the rest; the first `top`
 * are returned.
 */
export function nominationAverage(polls: PrimaryPoll[], asOf: Date, top: number = DEFAULT_NOMINATION_TOP): NominationAverage {
  const ranks = pollsterRanks(polls);
  const sum = new Map<string, { ws: number; w: number; n: number }>();
  let total = 0;
  polls.forEach((p, i) => {
    const w = pollWeight(p, asOf, ranks[i]);
    if (!(w > 0)) return;
    total += w;
    for (const r of p.results) {
      const name = (r.name ?? "").trim();
      if (!name || NOT_A_CANDIDATE.test(name) || !Number.isFinite(r.pct)) continue;
      const e = sum.get(name) ?? { ws: 0, w: 0, n: 0 };
      e.ws += w * r.pct;
      e.w += w;
      e.n++;
      sum.set(name, e);
    }
  });
  const covered = (name: string) => sum.get(name)!.w >= MIN_NOMINATION_COVERAGE * total;
  return [...sum.entries()]
    .map(([name, e]) => ({ name, pct: e.ws / e.w, polls: e.n }))
    .sort((a, b) => +covered(b.name) - +covered(a.name) || b.pct - a.pct || b.polls - a.polls || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, top));
}
