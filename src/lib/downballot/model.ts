// The 2028 Senate, governor and House starting model (#/2028/senate, #/2028/governor, #/2028/house) and the scenario
// that lives in the page address. Pure (no DOM, no React).
//
// The model, in words (the page's "How the starting ratings work" section says the same):
//   1. Baseline margin (D minus R, points of the two-party vote) for each seat:
//        - the last result for the seat, capped at ±CAP (a 40-point or uncontested win says "safe", not how safe), and
//        - the 2024 presidential margin in the state or district, also capped at ±CAP,
//      averaged (PRIOR_WEIGHT). The last result counts for more when the incumbent is running (it carries their personal
//      vote), less when they are not, and more for governors; with only one of the two numbers, that number is the baseline.
//   2. Plus the national swing slider (the same for every seat): points toward one party compared with the baseline.
//   3. Uncertainty: a national error shared by every seat (NAT_SD) plus a seat error (SEAT_SD), both normal.
//      The seat's chance is P(margin > 0); the rating follows from the chance with the presidential map's cut-offs.
//   4. Chamber totals mix over the shared national error (quadrature) and count seats with a Poisson-binomial sum,
//      so a good year for one party lifts all its seats together. A pick replaces the seat's chance with the pick's.

import type { DownballotSeat } from "../datafiles";
import { contestLead, type LiveFile } from "../live";

export type DbChamber = "senate" | "governor" | "house";
export type Pick = "D" | "LikelyD" | "LeanD" | "T" | "LeanR" | "LikelyR" | "R";
export type Rating = "Safe D" | "Likely D" | "Lean D" | "Tossup" | "Lean R" | "Likely R" | "Safe R";

/** Every pick, from the Democrat's strongest to the Republican's strongest (same seven as the presidential map). */
export const PICKS: Pick[] = ["D", "LikelyD", "LeanD", "T", "LeanR", "LikelyR", "R"];
export const RATINGS: Rating[] = ["Safe D", "Likely D", "Lean D", "Tossup", "Lean R", "Likely R", "Safe R"];
/** Democratic win chance a pick stands for (the presidential map uses the same values). */
export const PICK_CHANCE: Record<Pick, number> = { D: 1, LikelyD: 0.85, LeanD: 0.68, T: 0.5, LeanR: 0.32, LikelyR: 0.15, R: 0 };
export const PICK_RATING: Record<Pick, Rating> = {
  D: "Safe D", LikelyD: "Likely D", LeanD: "Lean D", T: "Tossup", LeanR: "Lean R", LikelyR: "Likely R", R: "Safe R",
};
const PICK_BY_LOWER = new Map<string, Pick>(PICKS.map((p) => [p.toLowerCase(), p]));
export const isPick = (x: unknown): x is Pick => typeof x === "string" && (PICKS as string[]).includes(x);

/** Model constants (shown on the page). */
export const MODEL = {
  /** Cap on either input margin, points. */
  CAP: 30,
  /** Shared national error two years out, points (one standard deviation). */
  NAT_SD: 5,
  /** Seat error with both inputs / one input / none (undecided last race). */
  SEAT_SD_BOTH: 6,
  SEAT_SD_ONE: 7.5,
  SEAT_SD_NONE: 10,
  /** Assumed margin for a seat whose last race had no two-party result and has no presidential number (uncontested). */
  UNCONTESTED: 25,
  /** Swing slider limit and step, points. */
  SWING_MAX: 15,
  SWING_STEP: 0.5,
} as const;

/**
 * Weight of the last result (the rest goes to the 2024 presidential margin) when the incumbent is running, when that is
 * not known, and when the seat is open. Governors' races follow presidential lines less than Senate and House races
 * (popular governors of the other party are common), so the last result counts for more there.
 */
export const PRIOR_WEIGHT: Record<DbChamber, { running: number; unknown: number; open: number }> = {
  senate: { running: 0.6, unknown: 0.5, open: 0.35 },
  house: { running: 0.6, unknown: 0.5, open: 0.35 },
  governor: { running: 0.85, unknown: 0.75, open: 0.5 },
};

/** Cut-offs from Democratic win chance to rating (the presidential model's ratingFor). */
export function ratingFor(pD: number): Rating {
  if (pD >= 0.95) return "Safe D";
  if (pD >= 0.8) return "Likely D";
  if (pD >= 0.6) return "Lean D";
  if (pD > 0.4) return "Tossup";
  if (pD > 0.2) return "Lean R";
  if (pD > 0.05) return "Likely R";
  return "Safe R";
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26 via erf; error < 1.5e-7). */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));

export type SeatInputs = {
  /** The last result as used (capped), or null. */
  prior: number | null;
  /** True when the last result had no two-party margin and the uncontested assumption was used. */
  uncontested: boolean;
  /** 2024 presidential margin as used (capped), or null. */
  pres: number | null;
  wPrior: number;
  wPres: number;
  /** Baseline before the swing; null when neither input exists (treated as even). */
  base: number | null;
  /** Seat error used (points). */
  seatSd: number;
};

/** Step 1 of the model for one seat. */
export function seatInputs(s: DownballotSeat, chamber: DbChamber): SeatInputs {
  const { CAP } = MODEL;
  const pres = s.pres2024 != null && Number.isFinite(s.pres2024) ? clamp(s.pres2024, CAP) : null;
  let prior: number | null = s.prior.margin != null && Number.isFinite(s.prior.margin) ? clamp(s.prior.margin, CAP) : null;
  let uncontested = false;
  if (prior == null && pres == null && (s.prior.winner === "D" || s.prior.winner === "R")) {
    prior = s.prior.winner === "D" ? MODEL.UNCONTESTED : -MODEL.UNCONTESTED;
    uncontested = true;
  }
  const running = s.incumbent?.running;
  let wPrior = 0;
  let wPres = 0;
  if (prior != null && pres != null) {
    const w = PRIOR_WEIGHT[chamber];
    wPrior = running === true ? w.running : running === false ? w.open : w.unknown;
    wPres = 1 - wPrior;
  } else if (prior != null) wPrior = 1;
  else if (pres != null) wPres = 1;
  const base = prior == null && pres == null ? null : (prior ?? 0) * wPrior + (pres ?? 0) * wPres;
  const n = (prior != null && !uncontested ? 1 : 0) + (pres != null ? 1 : 0);
  const seatSd = base == null ? MODEL.SEAT_SD_NONE : n >= 2 ? MODEL.SEAT_SD_BOTH : MODEL.SEAT_SD_ONE;
  return { prior, uncontested, pres, wPrior, wPres, base, seatSd };
}

export type SeatProjection = {
  seat: DownballotSeat;
  code: string;
  inputs: SeatInputs;
  /** Model margin after the swing (D minus R, points). */
  margin: number;
  /** Total standard deviation (national and seat errors combined). */
  sd: number;
  /** Model's Democratic win chance. */
  pD: number;
  rating: Rating;
  pick?: Pick;
  /** Rating shown: the pick's when there is one, else the model's. */
  shown: Rating;
  /** Democratic chance used in the totals: the pick's when there is one, else the model's. */
  chance: number;
};

export const totalSd = (seatSd: number) => Math.sqrt(seatSd * seatSd + MODEL.NAT_SD * MODEL.NAT_SD);

export function projectSeats(seats: DownballotSeat[], sc: Scenario, chamber: DbChamber): SeatProjection[] {
  return seats.map((seat) => {
    const inputs = seatInputs(seat, chamber);
    const margin = (inputs.base ?? 0) + sc.swing;
    const sd = totalSd(inputs.seatSd);
    const pD = normalCdf(margin / sd);
    const rating = ratingFor(pD);
    const pick = sc.picks[seat.code];
    return { seat, code: seat.code, inputs, margin, sd, pD, rating, pick, shown: pick ? PICK_RATING[pick] : rating, chance: pick ? PICK_CHANCE[pick] : pD };
  });
}

/** 80% range of the model margin: [low, high]. */
export function range80(p: SeatProjection): [number, number] {
  return [p.margin - 1.2816 * p.sd, p.margin + 1.2816 * p.sd];
}

// ---------------------------------------------------------------------------
// Chamber totals
// ---------------------------------------------------------------------------

/** Gauss-Hermite style grid over the shared national error: nodes in standard units and their weights. */
const NODES: { z: number; w: number }[] = (() => {
  const n = 41;
  const out: { z: number; w: number }[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const z = -4 + (8 * i) / (n - 1);
    const w = Math.exp(-0.5 * z * z);
    out.push({ z, w });
    sum += w;
  }
  return out.map((x) => ({ z: x.z, w: x.w / sum }));
})();

/** Distribution of Democratic wins among the seats up: dist[k] = P(exactly k). Picks are independent of the swing error. */
export function seatDistribution(ps: SeatProjection[]): number[] {
  const n = ps.length;
  const out = new Array<number>(n + 1).fill(0);
  const cur = new Float64Array(n + 1);
  for (const { z, w } of NODES) {
    cur.fill(0);
    cur[0] = 1;
    let len = 0;
    for (const p of ps) {
      let q: number;
      if (p.pick) q = PICK_CHANCE[p.pick];
      else q = normalCdf((p.margin + z * MODEL.NAT_SD) / p.inputs.seatSd);
      len++;
      for (let k = len; k >= 1; k--) cur[k] = cur[k] * (1 - q) + cur[k - 1] * q;
      cur[0] *= 1 - q;
    }
    for (let k = 0; k <= n; k++) out[k] += w * cur[k];
  }
  return out;
}

export type ChamberRules = {
  /** Seats in the chamber (100, 50 governorships, 435). */
  total: number;
  /** Seats needed for an outright majority (51, 26, 218). */
  majority: number;
  /** Seats not up, by party ("D", "R", "I"); independents in the Senate caucus with Democrats. */
  holdD: number;
  holdR: number;
  holdI: number;
  /** Senate: at total/2 the vice president breaks ties. */
  vpTie: boolean;
};

export type ChamberOdds = {
  /** Mean Democratic seats (including holdovers and independents who caucus with them). */
  meanD: number;
  /** P(Democrats reach the majority), P(exact tie at total/2) where that is possible, P(Republicans reach it). */
  pD: number;
  pTie: number;
  pR: number;
  /** 80% range of Democratic seats [p10, p90]. */
  range: [number, number];
  /** dist over total Democratic seats (index = seats). */
  dist: number[];
};

export function chamberOdds(ps: SeatProjection[], rules: ChamberRules): ChamberOdds {
  const up = seatDistribution(ps);
  const base = rules.holdD + rules.holdI;
  const dist = new Array<number>(rules.total + 1).fill(0);
  up.forEach((p, k) => {
    if (base + k <= rules.total) dist[base + k] += p;
  });
  let pD = 0;
  let pTie = 0;
  let pR = 0;
  let meanD = 0;
  const even = rules.total % 2 === 0 ? rules.total / 2 : -1;
  dist.forEach((p, k) => {
    meanD += p * k;
    if (k >= rules.majority) pD += p;
    else if (rules.total - k >= rules.majority) pR += p;
    else if (k === even) pTie += p;
  });
  const quant = (q: number) => {
    let c = 0;
    for (let k = 0; k < dist.length; k++) {
      c += dist[k];
      if (c >= q) return k;
    }
    return dist.length - 1;
  };
  return { meanD, pD, pTie, pR, range: [quant(0.1), quant(0.9)], dist };
}

/** Seats by shown rating, in RATINGS order. */
export function ratingCounts(ps: SeatProjection[]): Record<Rating, number> {
  const out = Object.fromEntries(RATINGS.map((r) => [r, 0])) as Record<Rating, number>;
  for (const p of ps) out[p.shown]++;
  return out;
}

// ---------------------------------------------------------------------------
// Scenario in the address
// ---------------------------------------------------------------------------

/** ds = national swing (shared by the three maps); sp / gp / hp = picks per map ("PA:LeanD,GA:R"; "*:T" = every seat);
 *  dbf = table filter, dbs = House table state. Every other parameter (the presidential scenario) is kept as it is. */
export const PICK_PARAM: Record<DbChamber, string> = { senate: "sp", governor: "gp", house: "hp" };
export const SWING_PARAM = "ds";
export const FILTER_PARAM = "dbf";
export const STATE_PARAM = "dbs";
/** dbseat = the seat whose model numbers the "How the starting ratings work" card works through (the table's model
 *  columns link here, so a clicked baseline, margin or chance is shown with its arithmetic). */
export const SEAT_PARAM = "dbseat";

export type Scenario = { swing: number; picks: Record<string, Pick> };
export type TableFilter = "all" | "close" | "picked" | Rating;

export function normSwing(x: unknown): number {
  const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN;
  if (!Number.isFinite(n)) return 0;
  const c = clamp(n, MODEL.SWING_MAX);
  const r = Math.sign(c) * Math.round(Math.abs(c) / MODEL.SWING_STEP) * MODEL.SWING_STEP;
  return r === 0 ? 0 : r;
}

/** Read this map's scenario from the 2028 query. Unknown seat codes and pick values are dropped. */
export function decodeScenario(q: string, chamber: DbChamber, codes: Set<string>): Scenario {
  const params = new URLSearchParams((q ?? "").replace(/^[?#]/, ""));
  const swing = normSwing(params.get(SWING_PARAM));
  const picks: Record<string, Pick> = {};
  const raw = params.get(PICK_PARAM[chamber]);
  if (raw) {
    for (const item of raw.split(",")) {
      const [c, v] = item.split(":");
      const code = (c ?? "").trim().toUpperCase();
      const pick = PICK_BY_LOWER.get((v ?? "").trim().toLowerCase());
      if (!pick) continue;
      // "*:T" sets every seat (a blank map in a few bytes); later items override it.
      if (code === "*") for (const k of codes) picks[k] = pick;
      else if (codes.has(code)) picks[code] = pick;
    }
  }
  return { swing, picks };
}

export function decodeFilter(q: string): TableFilter | null {
  const v = new URLSearchParams(q ?? "").get(FILTER_PARAM);
  if (v === "all" || v === "close" || v === "picked") return v;
  const r = RATINGS.find((x) => x.replace(/\s+/g, "").toLowerCase() === (v ?? "").toLowerCase());
  return r ?? null;
}

export const filterParam = (f: TableFilter): string => f.replace(/\s+/g, "").toLowerCase();

/** The seat code in dbseat=, when it is one of `codes` ("PA", "PA-07"). */
export function decodeSeat(q: string, codes: Set<string>): string | null {
  const v = (new URLSearchParams(q ?? "").get(SEAT_PARAM) ?? "").toUpperCase();
  return codes.has(v) ? v : null;
}

export function decodeState(q: string): string | null {
  const v = (new URLSearchParams(q ?? "").get(STATE_PARAM) ?? "").toUpperCase();
  return /^[A-Z]{2}$/.test(v) ? v : null;
}

/**
 * The 2028 query with this map's keys replaced: other keys (the presidential m, o, s ..., the other maps' picks) are
 * kept byte for byte. Pass undefined to leave a key alone, null to remove it.
 */
export function patchQuery(q: string, set: Record<string, string | null | undefined>): string {
  const keys = new Set(Object.entries(set).filter(([, v]) => v !== undefined).map(([k]) => k));
  const kept = (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((part) => part && !keys.has(decodeURIComponent(part.split("=")[0] ?? "")));
  for (const [k, v] of Object.entries(set)) if (v != null && v !== "") kept.push(`${k}=${v}`);
  return kept.join("&");
}

/** Picks as the URL writes them, in the order of the seat list. */
export function encodePicks(picks: Record<string, Pick>, order: string[]): string | null {
  const picked = order.filter((c) => isPick(picks[c]));
  if (!picked.length) return null;
  if (picked.length === order.length && order.length > 1) {
    // Every seat picked: write the most common pick once as "*" and the rest after it.
    const n = new Map<Pick, number>();
    for (const c of order) n.set(picks[c], (n.get(picks[c]) ?? 0) + 1);
    const common = [...n.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return [`*:${common}`, ...order.filter((c) => picks[c] !== common).map((c) => `${c}:${picks[c]}`)].join(",");
  }
  return picked.map((c) => `${c}:${picks[c]}`).join(",");
}

export const encodeSwing = (v: number): string | null => (normSwing(v) === 0 ? null : String(normSwing(v)));

// ---------------------------------------------------------------------------
// 2026 House results that came in after the seat list was built
// ---------------------------------------------------------------------------

/**
 * The seat list is rebuilt once a day with the polls, the 2026 results file every hour, so a House race can be called
 * (or get a leader) in between. For each 2026 House seat the list has as undecided, take the results file's leader with
 * the balance-of-power page's rule (src/lib/balance.ts: a called race or a leader counts for that party; a runoff does
 * not), so #/2028/house and #/balance/2026/house agree on who holds each seat. Seats already decided are untouched.
 */
export function withLive2026House(seats: DownballotSeat[], live: LiveFile | null): DownballotSeat[] {
  if (!live) return seats;
  let changed = false;
  const out = seats.map((s) => {
    if (s.prior.year !== 2026 || s.prior.winner) return s;
    const num = s.code.split("-")[1];
    const c = live.states?.[s.state]?.house?.districts?.[num];
    if (!c || c.runoff) return s;
    const lead = contestLead(c);
    if (!lead || lead.runoff || (lead.party !== "D" && lead.party !== "R")) return s;
    const d = c.parties?.D ?? 0;
    const r = c.parties?.R ?? 0;
    const margin = d + r > 0 ? Math.round(((d - r) / (d + r)) * 1000) / 10 : null;
    changed = true;
    const own = c.cands.find((x) => x.name === lead.name)?.pct ?? lead.pct;
    const pct = (x: number | null | undefined) => (x == null ? "" : ` ${x}%`);
    return {
      ...s,
      incumbent: { name: lead.name, party: lead.party, running: null },
      prior: { year: 2026, margin, winner: lead.party },
      note: lead.called
        ? `2026 winner from the hourly results file (${lead.name} (${lead.party})${pct(own)}), called after the seat list was last built.`
        : `2026 race not called yet: ${lead.name} (${lead.party})${pct(own)} leads, counted for the ${lead.party === "D" ? "Democrats" : "Republicans"} as on the balance-of-power page (unofficial).`,
    };
  });
  return changed ? out : seats;
}
