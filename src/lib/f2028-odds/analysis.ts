// Pure helpers for the 2028 electoral-vote, odds and unit pages (#/2028/ev, #/2028/odds, #/2028/state/<code>):
// the snake order, paths to 270, the path builder, scenario odds and the voter-power index, all from a forecast run
// with { detail: true } (src/lib/forecast/model.ts). No DOM, no React; only erasable TypeScript, so
// scripts/test-forecast.mjs imports it directly.
import type { ForecastDetail } from "../forecast/model.ts";
import type { Rating, UnitCode, UnitProjection } from "../forecast/types.ts";
import { EV_TO_WIN, TOTAL_EV } from "../forecast/units.ts";

/** Units with a Democratic chance strictly between these are "competitive" (paths to 270, path builder). */
export const COMPETITIVE_LO = 0.05;
export const COMPETITIVE_HI = 0.95;
/** Fewest matching simulations for the path builder to quote a conditional chance. */
export const MIN_MATCHING_SIMS = 30;

export type Side = "D" | "R";

/** Sort key of a unit for the snake and the tipping point: Safe-D picks first, Safe-R picks last, else its mean (pick mean for Likely/Lean/Tossup picks). */
export function snakeKey(u: UnitProjection): number {
  return u.override === "D" ? Infinity : u.override === "R" ? -Infinity : (u.pickMargin ?? u.margin);
}

export type SnakeRow = {
  unit: UnitProjection;
  /** 1 = the Democrat's strongest unit. */
  rank: number;
  /** Electoral votes before this unit, counted from the Democratic end. */
  startEv: number;
  /** Electoral votes through this unit from the Democratic end (startEv + ev). */
  cumD: number;
  /** Electoral votes through this unit from the Republican end. */
  cumR: number;
};

/** Every unit from the Democrat's strongest to the Republican's strongest (ties by the order given), with running totals. */
export function snakeOrder(units: UnitProjection[]): SnakeRow[] {
  const order = units.map((u, i) => ({ u, i, k: snakeKey(u) })).sort((a, b) => b.k - a.k || a.i - b.i);
  let cum = 0;
  return order.map(({ u }, r) => {
    const startEv = cum;
    cum += u.ev;
    return { unit: u, rank: r + 1, startEv, cumD: cum, cumR: TOTAL_EV - startEv };
  });
}

/** The tipping-point row for each side: the unit whose votes carry that side from its own end past 269. */
export function tippingRows(rows: SnakeRow[]): { D: SnakeRow | null; R: SnakeRow | null } {
  return {
    D: rows.find((r) => r.cumD >= EV_TO_WIN) ?? null,
    R: [...rows].reverse().find((r) => r.cumR >= EV_TO_WIN) ?? null,
  };
}

/** The side a unit counts for in the electoral-vote tally (as Forecast.ev): picks count for their party, Tossup picks for neither. */
export function favoredSide(u: UnitProjection): Side | "T" {
  if (u.override) return u.override === "T" ? "T" : u.override === "D" || u.override.endsWith("D") ? "D" : "R";
  return u.margin > 0 ? "D" : u.margin < 0 ? "R" : "T";
}

/** True when the unit's Democratic chance is strictly between 5% and 95%. */
export const isCompetitive = (u: UnitProjection): boolean => u.pD > COMPETITIVE_LO && u.pD < COMPETITIVE_HI;

export type PathSetup = {
  /** Competitive units, closest first (|pD - 0.5| ascending, then larger EV). */
  competitive: UnitProjection[];
  /** Electoral votes of the units outside the competitive set, by the side that is all but sure to carry them. */
  safeD: number;
  safeR: number;
};

export function pathSetup(units: UnitProjection[]): PathSetup {
  let safeD = 0, safeR = 0;
  const competitive: UnitProjection[] = [];
  for (const u of units) {
    if (isCompetitive(u)) competitive.push(u);
    else if (u.pD >= COMPETITIVE_HI) safeD += u.ev;
    else safeR += u.ev;
  }
  competitive.sort((a, b) => Math.abs(a.pD - 0.5) - Math.abs(b.pD - 0.5) || b.ev - a.ev || a.code.localeCompare(b.code));
  return { competitive, safeD, safeR };
}

export type PathCounts = {
  /** All ways the units can fall (2^k). */
  total: number;
  /** Ways that give the Democrat 270 or more, the Republican 270 or more, and a 269-269 tie. */
  D: number;
  R: number;
  tie: number;
};

/**
 * How many of the 2^k ways a set of units can fall give each side 270, with `baseD` electoral votes already the
 * Democrat's. Counted exactly by subset sums over electoral votes (O(k x 538)), which equals enumerating every
 * combination for any k (scripts/test-forecast.mjs checks it against enumeration).
 */
export function countPaths(baseD: number, evs: number[]): PathCounts {
  let ways = new Float64Array(TOTAL_EV + 1);
  ways[0] = 1;
  let max = 0;
  for (const e of evs) {
    const next = ways.slice();
    for (let s = 0; s <= max; s++) if (ways[s]) next[s + e] += ways[s];
    ways = next;
    max += e;
  }
  let D = 0, R = 0, tie = 0, total = 0;
  for (let s = 0; s <= max; s++) {
    const w = ways[s];
    if (!w) continue;
    total += w;
    const d = baseD + s;
    if (d >= EV_TO_WIN) D += w;
    else if (d === TOTAL_EV - EV_TO_WIN + 1) tie += w;
    else R += w;
  }
  return { total, D, R, tie };
}

export type SimPath = {
  /** The side that carries each competitive unit in these simulations. */
  carried: Record<UnitCode, Side>;
  /** Share of all simulations with exactly this outcome in the competitive units. */
  share: number;
  /** Democratic electoral votes with every other unit going to its favorite (safeD + competitive units carried). */
  evD: number;
  winner: Side | "tie";
};

/** The most common outcomes of the competitive units across the simulations, most frequent first. */
export function likelyPaths(detail: ForecastDetail, setup: PathSetup, top = 8): SimPath[] {
  const n = detail.units.length;
  const idx = setup.competitive.map((u) => detail.units.indexOf(u.code));
  if (!idx.length || idx.some((i) => i < 0)) return [];
  const counts = new Map<string, number>();
  const chars = new Array<string>(idx.length);
  for (let s = 0; s < detail.n; s++) {
    const row = s * n;
    for (let j = 0; j < idx.length; j++) chars[j] = detail.carried[row + idx[j]] ? "D" : "R";
    const key = chars.join("");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, top)
    .map(([key, c]) => {
      const carried: Record<UnitCode, Side> = {};
      let evD = setup.safeD;
      setup.competitive.forEach((u, j) => {
        const side = key[j] as Side;
        carried[u.code] = side;
        if (side === "D") evD += u.ev;
      });
      const winner: SimPath["winner"] = evD >= EV_TO_WIN ? "D" : evD === TOTAL_EV - EV_TO_WIN + 1 ? "tie" : "R";
      return { carried, share: c / detail.n, evD, winner };
    });
}

export type BuilderResult = {
  /** Electoral votes: safe units plus the assigned competitive units, per side; still open. */
  evD: number;
  evR: number;
  open: number;
  /** Side that already has 270 whatever happens in the open units, or null. */
  clinched: Side | null;
  /** Ways the open units can still fall, by outcome. */
  counts: PathCounts;
  /** Simulations in which every assigned unit went as assigned, and the outcomes among them. */
  matching: number;
  pD: number | null;
  pR: number | null;
  pTie: number | null;
};

/** The path builder: assign competitive units to a side and see who can still win, and how often the simulations agree. */
export function buildPath(detail: ForecastDetail | null, setup: PathSetup, picks: Record<UnitCode, Side>): BuilderResult {
  let evD = setup.safeD, evR = setup.safeR;
  const openEvs: number[] = [];
  const fixedIdx: { i: number; d: number }[] = [];
  for (const u of setup.competitive) {
    const p = picks[u.code];
    if (p === "D") evD += u.ev;
    else if (p === "R") evR += u.ev;
    else openEvs.push(u.ev);
    if (p && detail) {
      const i = detail.units.indexOf(u.code);
      if (i >= 0) fixedIdx.push({ i, d: p === "D" ? 1 : 0 });
    }
  }
  const open = openEvs.reduce((s, e) => s + e, 0);
  const counts = countPaths(evD, openEvs);
  const clinched: Side | null = evD >= EV_TO_WIN ? "D" : evR >= EV_TO_WIN ? "R" : null;
  let matching = 0, d = 0, t = 0;
  if (detail) {
    const n = detail.units.length;
    for (let s = 0; s < detail.n; s++) {
      const row = s * n;
      let ok = true;
      for (const f of fixedIdx) {
        if (detail.carried[row + f.i] !== f.d) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      matching++;
      const ev = detail.ev[s];
      if (ev >= EV_TO_WIN) d++;
      else if (ev === TOTAL_EV - EV_TO_WIN + 1) t++;
    }
  }
  const enough = matching >= MIN_MATCHING_SIMS;
  return {
    evD,
    evR,
    open,
    clinched,
    counts,
    matching,
    pD: enough ? d / matching : null,
    pR: enough ? (matching - d - t) / matching : null,
    pTie: enough ? t / matching : null,
  };
}

/** Parse "PA:D,GA:R" (the path builder's query value) into picks, keeping only the given codes. */
export function parsePicks(raw: string | null, allowed: Set<UnitCode>): Record<UnitCode, Side> {
  const out: Record<UnitCode, Side> = {};
  for (const item of (raw ?? "").split(",")) {
    const [c, s] = item.split(":");
    const code = (c ?? "").trim().toUpperCase();
    const side = (s ?? "").trim().toUpperCase();
    if (allowed.has(code) && (side === "D" || side === "R")) out[code] = side;
  }
  return out;
}

/** Inverse of parsePicks, in the order of `order`. */
export function encodePicks(picks: Record<UnitCode, Side>, order: UnitCode[]): string {
  return order.filter((c) => picks[c]).map((c) => `${c}:${picks[c]}`).join(",");
}

/** P(Democrat wins nationally | the Democrat carries unit i) and P(... | the Republican carries it); null without enough simulations. */
export function conditionalOdds(detail: ForecastDetail, code: UnitCode): { ifD: number | null; ifR: number | null; nD: number; nR: number } {
  const i = detail.units.indexOf(code);
  if (i < 0) return { ifD: null, ifR: null, nD: 0, nR: 0 };
  const n = detail.units.length;
  let nD = 0, nR = 0, winIfD = 0, winIfR = 0;
  for (let s = 0; s < detail.n; s++) {
    const won = detail.ev[s] >= EV_TO_WIN;
    if (detail.carried[s * n + i]) {
      nD++;
      if (won) winIfD++;
    } else {
      nR++;
      if (won) winIfR++;
    }
  }
  return { ifD: nD >= MIN_MATCHING_SIMS ? winIfD / nD : null, ifR: nR >= MIN_MATCHING_SIMS ? winIfR / nR : null, nD, nR };
}

/**
 * Voter-power index per unit: its share of the tipping-point simulations divided by its share of the national
 * two-party vote, so 1 is the national average and 2 means one voter there is twice as likely as the average
 * voter to decide the election. Units without votes get null.
 */
export function voterPower(tipping: Record<UnitCode, number>, votes: Record<UnitCode, number>, statewide: (code: UnitCode) => boolean): Record<UnitCode, number | null> {
  const tipTotal = Object.values(tipping).reduce((s, x) => s + x, 0);
  const voteTotal = Object.entries(votes).reduce((s, [c, v]) => s + (statewide(c) && v > 0 ? v : 0), 0);
  const out: Record<UnitCode, number | null> = {};
  for (const code of Object.keys(tipping)) {
    const v = votes[code];
    out[code] = tipTotal > 0 && voteTotal > 0 && v > 0 ? tipping[code] / tipTotal / (v / voteTotal) : null;
  }
  return out;
}

/** Share of simulations in which the tipping-point unit is decided by less than `points`. */
export function recountOdds(detail: ForecastDetail, points: number): number {
  let c = 0;
  for (let s = 0; s < detail.n; s++) {
    const m = detail.tippingMargin[s];
    if (Number.isFinite(m) && Math.abs(m) < points) c++;
  }
  return detail.n ? c / detail.n : 0;
}

export type Band = { lo: number; hi: number; share: number; winner: Side | "mixed" };

/** The electoral-vote histogram in bands of `width` (the 269-269 tie in a band of its own). */
export function evBands(histogram: number[], width = 20): Band[] {
  const out: Band[] = [];
  const push = (lo: number, hi: number) => {
    let share = 0;
    for (let k = lo; k <= hi; k++) share += histogram[k] ?? 0;
    out.push({ lo, hi, share, winner: lo >= EV_TO_WIN ? "D" : hi <= TOTAL_EV - EV_TO_WIN ? "R" : "mixed" });
  };
  for (let lo = 0; lo <= 268; lo += width) push(lo, Math.min(268, lo + width - 1));
  push(269, 269);
  for (let lo = 270; lo <= TOTAL_EV; lo += width) push(lo, Math.min(TOTAL_EV, lo + width - 1));
  return out;
}

/** Ratings in display order. */
export const RATING_ORDER: Rating[] = ["Safe D", "Likely D", "Lean D", "Tossup", "Lean R", "Likely R", "Safe R"];

/** URL value of a rating ("Lean D" -> "lean-d") and back. */
export const ratingParam = (r: Rating): string => r.toLowerCase().replace(/\s+/g, "-");
/** Reads "lean-d" and also the older "LeanD" / "Lean D" spellings. */
export const ratingFromParam = (s: string | null): Rating | null => {
  const k = (s ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return k ? (RATING_ORDER.find((r) => r.toLowerCase().replace(/[^a-z]/g, "") === k) ?? null) : null;
};
