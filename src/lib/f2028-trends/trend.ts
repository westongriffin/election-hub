// Time series and working steps built from the 2028 poll model (src/lib/forecast/model.ts):
//   - the weighted polling average of a matchup on every day (model average(), polls ended by that day);
//   - the weight of each poll in today's average, split into the model's factors;
//   - each pollster's lean against the average of the other pollsters;
//   - a candidate's primary average over time (model nominationAverage()).
// Pure (no React).

import { average, forecast, nominationAverage, pollWeight } from "../forecast/model";
import type { Average, Baseline, Matchup, Poll, PollsFile, Population, PrimaryPoll, Scenario } from "../forecast/types";
import { UNITS } from "../forecast/units";
import { nameSlug } from "../links";
import { pollMargin, pollsterSlug, shareIn, sidesOfMatchup } from "./polls";

export const DAY_MS = 86_400_000;

/** Day number (days since 1970-01-01, UTC) of an ISO date; NaN when unparseable. */
export function dayOf(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS : NaN;
}
/** ISO date of a day number. */
export const isoOfDay = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);
/** The model's "as of" Date for a day number (UTC midnight; the model reads the UTC calendar day). */
export const dateOfDay = (d: number) => new Date(d * DAY_MS);
/** Today's day number (UTC calendar day, as the model reads `new Date()`). */
export function today(now: Date = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / DAY_MS;
}

export type TrendPoint = { day: number; margin: number | null; shares: Record<string, number>; polls: number };

const byEnd = (a: Poll, b: Poll) => dayOf(a.end) - dayOf(b.end) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id);

/**
 * The weighted average of `polls` for `matchup` on every day from the first poll's end date to `lastDay`, each
 * computed by the model's average() as of that day from the polls that had ended by then.
 */
export function dailyTrend(polls: Poll[], matchup: Matchup, lastDay: number): TrendPoint[] {
  const sorted = polls.filter((p) => Number.isFinite(dayOf(p.end))).sort(byEnd);
  if (!sorted.length) return [];
  const first = dayOf(sorted[0].end);
  const out: TrendPoint[] = [];
  let k = 0;
  for (let d = first; d <= lastDay; d++) {
    while (k < sorted.length && dayOf(sorted[k].end) <= d) k++;
    const a = average(sorted.slice(0, k), matchup, dateOfDay(d));
    out.push({ day: d, margin: a.margin, shares: a.shares, polls: a.polls });
  }
  return out;
}

/** The average on one day from a daily trend (null outside it). */
export function trendAt(trend: TrendPoint[], day: number): TrendPoint | null {
  if (!trend.length) return null;
  const i = day - trend[0].day;
  return i >= 0 && i < trend.length ? trend[i] : null;
}

// ---------------------------------------------------------------------------
// Weight breakdown
// ---------------------------------------------------------------------------

// The factors below restate the model's documented weight (pollWeight in model.ts); each row is checked against
// pollWeight() itself, and the factors are hidden for a row where they do not multiply out to the model's weight.
const HALF_LIFE_DAYS = 120;
const MAX_AGE_DAYS = 730;
const POP_FACTOR: Record<Population, number> = { LV: 1, RV: 0.9, V: 0.85, A: 0.75 };

export type WeightRow = {
  poll: Poll;
  margin: number | null;
  /** Days between the poll's end and the as-of date. */
  age: number;
  recency: number;
  sample: number;
  population: number;
  /** 0 for the pollster's newest poll in the set, 1 for the one before, ... */
  rank: number;
  repeat: number;
  /** The model's weight (0 when the poll has no usable margin or is past the cutoff). */
  weight: number;
  /** Share of the summed weight (0-1). */
  share: number;
  /** False when the factors do not multiply out to the model's weight (then only weight is shown). */
  factorsOk: boolean;
  /** Why the poll does not count, when it does not. */
  dropped: string | null;
};

/** Each poll's weight in the matchup's average as of `asOf`, with the model's factors. Newest first. */
export function weightBreakdown(polls: Poll[], matchup: Matchup, asOf: Date): { rows: WeightRow[]; avg: Average } {
  const avg = average(polls, matchup, asOf);
  // Same order as the model's pollsterRanks: newest end, then newest start, then id.
  const order = [...polls].sort((a, b) => dayOf(b.end) - dayOf(a.end) || (dayOf(b.start) || 0) - (dayOf(a.start) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const seen = new Map<string, number>();
  const asOfDay = today(asOf);
  const rows: WeightRow[] = order.map((p) => {
    const key = (p.pollster ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const rank = seen.get(key) ?? 0;
    seen.set(key, rank + 1);
    const age = asOfDay - dayOf(p.end);
    const recency = !(age <= MAX_AGE_DAYS) ? 0 : age <= 0 ? 1 : Math.pow(0.5, age / HALF_LIFE_DAYS);
    const sample = p.sample != null && p.sample > 0 ? Math.sqrt(Math.min(p.sample, 3000) / 1000) : 0.6;
    const population = p.population ? (POP_FACTOR[p.population] ?? 0.85) : 0.85;
    const repeat = Math.pow(0.5, rank);
    const modelW = pollWeight(p, asOf, rank);
    const margin = pollMargin(p, matchup);
    const weight = avg.weights[p.id] ?? 0;
    const factorsOk = Math.abs(recency * sample * population * repeat - modelW) < 1e-9;
    const dropped = !(age <= MAX_AGE_DAYS) ? `ended more than ${MAX_AGE_DAYS} days ago` : margin == null ? "no two-party margin for these candidates" : null;
    return { poll: p, margin, age, recency, sample, population, rank, repeat, weight, share: avg.weightSum > 0 ? weight / avg.weightSum : 0, factorsOk, dropped };
  });
  return { rows, avg };
}

// ---------------------------------------------------------------------------
// National blend (the model's popular-vote number)
// ---------------------------------------------------------------------------

let flat: Record<2020 | 2024, Baseline> | null = null;
/** Baselines of zeros: the national blend does not depend on baselines, so the model can be run without loading them. */
function flatBaselines(): Record<2020 | 2024, Baseline> {
  if (!flat) {
    const units = Object.fromEntries(UNITS.map((u) => [u.code, 0]));
    flat = { 2020: { year: 2020, national: 0, units }, 2024: { year: 2024, national: 0, units } };
  }
  return flat;
}

/**
 * How the model turns the poll average into its national number for a matchup (Forecast.nationalBlend): the
 * model is run with one simulation and flat baselines, which leaves the blend unchanged. Null when it has none.
 */
export function nationalBlend(file: PollsFile, matchupKey: string, asOf: Date) {
  const scenario: Scenario = { matchupKey, base: "polls", nationalShift: 0, regionShift: { Northeast: 0, Midwest: 0, South: 0, West: 0 }, overrides: {} };
  try {
    const fc = forecast(file, flatBaselines(), scenario, asOf, { sims: 1 });
    return fc.matchup.key === matchupKey ? (fc.nationalBlend ?? null) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// House lean
// ---------------------------------------------------------------------------

export type LeanRow = { poll: Poll; matchup: Matchup; geo: string; margin: number; others: number; othersPolls: number; diff: number };

/**
 * Each head-to-head poll by the pollster against the model's average of the other pollsters' polls of the same
 * matchup and place that had ended by the poll's end date (as of that date). Polls with no such comparison are left out.
 */
export function houseLean(slug: string, file: PollsFile): { rows: LeanRow[]; mean: number | null } {
  const rows: LeanRow[] = [];
  for (const m of file.matchups ?? []) {
    const places: [string, Poll[]][] = [["US", m.national ?? []], ...Object.entries(m.states ?? {})];
    for (const [geo, polls] of places) {
      for (const p of polls) {
        if (pollsterSlug(p.pollster) !== slug) continue;
        const margin = pollMargin(p, m);
        if (margin == null) continue;
        const end = dayOf(p.end);
        const others = polls.filter((o) => pollsterSlug(o.pollster) !== slug && dayOf(o.end) <= end);
        if (!others.length) continue;
        const a = average(others, m, dateOfDay(end));
        if (a.margin == null) continue;
        rows.push({ poll: p, matchup: m, geo, margin, others: a.margin, othersPolls: a.polls, diff: margin - a.margin });
      }
    }
  }
  rows.sort((a, b) => b.poll.end.localeCompare(a.poll.end));
  return { rows, mean: rows.length ? rows.reduce((s, r) => s + r.diff, 0) / rows.length : null };
}

export type PrimaryLeanRow = { name: string; party: "D" | "R"; n: number; mean: number };

/** Per candidate: the pollster's primary share minus the other pollsters' primary average on the same date (2+ comparisons). */
export function primaryLean(slug: string, file: PollsFile): PrimaryLeanRow[] {
  const out: PrimaryLeanRow[] = [];
  for (const party of ["D", "R"] as const) {
    const all = file.primaries?.[party] ?? [];
    const acc = new Map<string, { s: number; n: number }>();
    for (const p of all) {
      if (pollsterSlug(p.pollster) !== slug) continue;
      const end = dayOf(p.end);
      const others = all.filter((o) => pollsterSlug(o.pollster) !== slug && dayOf(o.end) <= end);
      if (!others.length) continue;
      const avg = nominationAverage(others, dateOfDay(end), 40);
      for (const a of avg) {
        const mine = shareIn(p.results, a.name);
        if (mine == null) continue;
        const e = acc.get(a.name) ?? { s: 0, n: 0 };
        e.s += mine - a.pct;
        e.n++;
        acc.set(a.name, e);
      }
    }
    for (const [name, e] of acc) if (e.n >= 2) out.push({ name, party, n: e.n, mean: e.s / e.n });
  }
  return out.sort((a, b) => b.n - a.n || Math.abs(b.mean) - Math.abs(a.mean));
}

// ---------------------------------------------------------------------------
// Primary trend for one candidate
// ---------------------------------------------------------------------------

export type SharePoint = { day: number; pct: number | null; rank: number | null };

/**
 * A candidate (by name slug, so "JB Pritzker" and "J.B. Pritzker" are one) in the weighted primary average every
 * `step` days and on the last day, from the polls ended by each day.
 */
export function primaryTrend(polls: PrimaryPoll[], slug: string, lastDay: number, step = 7): SharePoint[] {
  const sorted = polls.filter((p) => Number.isFinite(dayOf(p.end))).sort((a, b) => dayOf(a.end) - dayOf(b.end));
  if (!sorted.length) return [];
  const first = dayOf(sorted[0].end);
  const days: number[] = [];
  for (let d = first; d < lastDay; d += step) days.push(d);
  days.push(lastDay);
  let k = 0;
  return days.map((d) => {
    while (k < sorted.length && dayOf(sorted[k].end) <= d) k++;
    const avg = nominationAverage(sorted.slice(0, k), dateOfDay(d), 60);
    const i = avg.findIndex((a) => nameSlug(a.name) === slug);
    return { day: d, pct: i >= 0 ? avg[i].pct : null, rank: i >= 0 ? i + 1 : null };
  });
}

/** Current head-to-head average for each matchup's national polls (as of `asOf`). */
export function matchupAverage(m: Matchup, asOf: Date): Average {
  return average(m.national ?? [], m, asOf);
}

export { sidesOfMatchup };
