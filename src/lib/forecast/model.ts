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
  Forecast,
  Matchup,
  NominationAverage,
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
 *   o=overrides in unit order, e.g. "PA:D,GA:R,ME-2:T". The default scenario encodes to "".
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
  const o = UNITS.filter((u) => {
    const v = s.overrides?.[u.code];
    return v === "D" || v === "R" || v === "T";
  }).map((u) => `${u.code}:${s.overrides[u.code]}`);
  if (o.length) parts.push(`o=${o.join(",")}`);
  if (s.matchupKey && (s.matchupKey !== def.matchupKey || parts.length)) parts.unshift(`m=${encodeURIComponent(s.matchupKey)}`);
  return parts.join("&");
}

/** Inverse of encodeScenario. Unknown parameters are ignored; invalid values fall back to the defaults. */
export function decodeScenario(q: string, file: PollsFile, asOf: Date): Scenario {
  const s = defaultScenario(file, asOf);
  const params = new URLSearchParams((q ?? "").replace(/^[?#]/, ""));

  const m = params.get("m");
  if (m != null && (file?.matchups ?? []).some((x) => x.key === m)) s.matchupKey = m;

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
      const [code, side] = item.split(":").map((x) => (x ?? "").trim().toUpperCase());
      if (code && UNIT_BY_CODE[code] && (side === "D" || side === "R" || side === "T")) s.overrides[code] = side;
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
 *   base "polls": national mean = weighted national poll margin of the matchup (2024 national
 *     margin when there are no polls) + national shift. Swing mean = unit's 2024 margin +
 *     (national mean - 2024 national margin) + region shift. Where the unit has state polls for the
 *     matchup, with W their summed weight and w = W / (W + 1.5):
 *     mean = w * (state poll average + national shift + region shift) + (1 - w) * swing mean.
 *     A Maine or Nebraska district without its own polls carries its statewide unit's adjustment:
 *     mean = district swing mean + (statewide blended mean - statewide swing mean).
 *   base "2024" / "2020": unit mean = that year's margin + national shift + region shift.
 *
 * Simulation: per run, one national error, one per region, one per state (shared by a state's
 * statewide unit and its districts) and one per district; a unit goes D when mean + errors > 0.
 * D/R overrides are fixed; T overrides are simulated normally (they only leave the EV tally).
 */
export function forecast(
  file: PollsFile,
  baselines: Record<2020 | 2024, Baseline>,
  scenario: Scenario,
  asOf: Date,
  opts?: { sims?: number; seed?: number },
): Forecast {
  const nSims = Math.max(1, Math.floor(opts?.sims ?? DEFAULT_SIMS));
  const seed = opts?.seed ?? DEFAULT_SEED;
  const days = daysUntil(asOf);
  const unc = uncertainty(days);
  const b2024 = baselines[2024];
  const nationalShift = scenario.nationalShift ?? 0;
  const regionShift = (r: Region) => scenario.regionShift?.[r] ?? 0;
  const overrides = scenario.overrides ?? {};

  const matchup =
    (file?.matchups ?? []).find((m) => m.key === scenario.matchupKey) ??
    defaultMatchup(file, asOf) ??
    genericMatchup(scenario.matchupKey ?? "");
  const national = average(matchup.national, matchup, asOf);

  // National mean.
  let nationalMargin: number;
  if (scenario.base === "polls") nationalMargin = (national.margin ?? b2024.national) + nationalShift;
  else nationalMargin = baselines[scenario.base].national + nationalShift;
  const swing = nationalMargin - b2024.national;

  // Poll-based means: the national swing, blended with the unit's own state polls where it has any.
  const pollMean = (u: (typeof UNITS)[number]) => {
    const reg = regionShift(u.region);
    const swingMean = b2024.units[u.code] + swing + reg;
    const sp = matchup.states?.[u.code] ?? [];
    const avg = sp.length ? average(sp, matchup, asOf) : null;
    if (avg && avg.margin != null && avg.weightSum > 0) {
      const w = avg.weightSum / (avg.weightSum + STATE_BLEND_PRIOR);
      return { mean: w * (avg.margin + nationalShift + reg) + (1 - w) * swingMean, swingMean, polls: avg.polls };
    }
    return { mean: swingMean, swingMean, polls: 0 };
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
    const pD = ov === "D" ? 1 : ov === "R" ? 0 : normalCdf(mean / sd);
    const rating: Rating = ov === "T" ? "Tossup" : ratingFor(pD);
    const proj: UnitProjection = { code: u.code, name: u.name, ev: u.ev, region: u.region, margin: mean, sd, pD, rating, source, statePolls };
    if (ov === "D" || ov === "R" || ov === "T") proj.override = ov;
    return proj;
  });

  // Deterministic electoral-vote tally: favoured side by mean, overrides win.
  const ev = { D: 0, R: 0, T: 0 };
  const evByRating = Object.fromEntries(RATINGS.map((r) => [r, 0])) as Record<Rating, number>;
  for (const u of units) {
    const side = u.override ?? (u.margin > 0 ? "D" : u.margin < 0 ? "R" : "T");
    ev[side] += u.ev;
    evByRating[u.rating] += u.ev;
  }

  const sims = simulate(units, unc, nSims, seed);
  const tippingPoint = ev.D === ev.R ? null : tippingPointOf(units, ev.D > ev.R ? "D" : "R", ev);

  return { asOf: isoOf(asOf), daysToElection: days, matchup, national, nationalMargin, units, ev, evByRating, sims, tippingPoint };
}

/** Monte Carlo over the units; see forecast() for the error structure. */
function simulate(
  units: UnitProjection[],
  unc: { national: number; region: number; state: number; district: number },
  nSims: number,
  seed: number,
): Forecast["sims"] {
  const n = units.length;
  const mean = new Float64Array(n);
  const ev = new Int32Array(n);
  const regionIdx = new Int32Array(n);
  const stateIdx = new Int32Array(n);
  const districtIdx = new Int32Array(n); // -1 for statewide units
  const fixed = new Int8Array(n); // 1 = D, -1 = R, 0 = simulated (incl. T overrides)
  const stateIndex = new Map<string, number>();
  let nDistricts = 0;
  units.forEach((p, i) => {
    const u = UNIT_BY_CODE[p.code];
    mean[i] = p.margin;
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

  for (let s = 0; s < nSims; s++) {
    // Draw every component every run (even for fixed units) so the random stream does not depend
    // on the scenario: the same seed then gives comparable runs across scenarios.
    const nat = gauss() * unc.national;
    for (let r = 0; r < nRegions; r++) regionErr[r] = gauss() * unc.region;
    for (let k = 0; k < nStates; k++) stateErr[k] = gauss() * unc.state;
    for (let k = 0; k < nDistricts; k++) districtErr[k] = gauss() * unc.district;
    let d = 0;
    for (let i = 0; i < n; i++) {
      if (fixed[i] === 1) { d += ev[i]; continue; }
      if (fixed[i] === -1) continue;
      let m = mean[i] + nat + regionErr[regionIdx[i]] + stateErr[stateIdx[i]];
      if (districtIdx[i] >= 0) m += districtErr[districtIdx[i]];
      if (m > 0) d += ev[i];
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
 * `side` to the weakest (overrides for `side` first, overrides against it last, T overrides at a
 * margin of 0; ties by unit order), accumulating electoral votes until 270.
 * Null when `side` has fewer than 270 in the electoral-vote tally `ev`, or when the unit that
 * crosses 270 is a T override.
 */
function tippingPointOf(units: UnitProjection[], side: "D" | "R", ev: { D: number; R: number }): UnitCode | null {
  if (ev[side] < EV_TO_WIN) return null;
  const sign = side === "D" ? 1 : -1;
  const key = (u: UnitProjection) =>
    u.override === "D" ? sign * Infinity : u.override === "R" ? -sign * Infinity : u.override === "T" ? 0 : sign * u.margin;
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
