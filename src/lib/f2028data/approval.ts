// Approval and favorability averages for #/2028/approval (data: public/data/approval.json, src/lib/datafiles.ts).
//
// The average uses the 2028 model's poll weights (src/lib/forecast/model.ts pollWeight) with a shorter clock:
//   recency    0.5 ^ (age / 30) by days since the poll ended; polls older than 120 days drop out
//              (the model uses a 120-day half-life and 730 days, which suits vote intention two years out,
//              but would hide month-to-month moves in job approval);
//   sample     sqrt(min(sample, 3000) / 1000), or 0.6 when unknown;
//   population LV 1.0, RV 0.9, A 0.75, unknown 0.85;
//   pollster   0.5 ^ rank, rank 0 being that pollster's newest poll (so a daily tracker counts about as much as
//              two separate polls, not as thirty).
// A day has an average only when at least 3 polls are inside the window.

import type { ApprovalFile, ApprovalPoll } from "../datafiles";
import { nameSlug } from "../links";
import { dayOf } from "./days";

export const HALF_LIFE_DAYS = 30;
export const MAX_AGE_DAYS = 120;
export const MIN_POLLS = 3;
const SAMPLE_CAP = 3000;
const UNKNOWN_SAMPLE = 0.6;
const POP: Record<string, number> = { LV: 1, RV: 0.9, A: 0.75 };
const UNKNOWN_POP = 0.85;
const SAME_POLLSTER_DECAY = 0.5;

export type Kind = "approval" | "favorability";

/** One poll, cleaned: day numbers, net, a pollster key, and a stable index. */
export type APoll = ApprovalPoll & { i: number; day: number; startDay: number; net: number; pkey: string };

export type Subject = {
  /** "donald-trump:approval" */
  id: string;
  slug: string;
  subject: string;
  kind: Kind;
  polls: APoll[];
  /** Polls dropped as duplicates of another source's copy of the same poll. */
  dupes: number;
};

export type AvgPoint = { day: number; yes: number; no: number; net: number; polls: number };

/**
 * Pollster key: "Ipsos (Reuters)" and "Reuters/Ipsos" group together, as do "YouGov (The Economist)" and
 * "The Economist/YouGov", and "Insider Advantage" and "InsiderAdvantage" (the parts, sorted, without spaces or "the").
 */
export function pollsterKey(name: string): string {
  return (name ?? "")
    .toLowerCase()
    .split(/[/()]+/)
    .map((x) => x.replace(/\bthe\b/g, "").replace(/[^a-z0-9]+/g, ""))
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * The same poll copied from VoteHub and Wikipedia: same pollster (loosely), end date within a day and both numbers within a
 * point. The VoteHub copy is kept (it carries the sample and population more often).
 */
function dedupe(polls: APoll[]): { kept: APoll[]; dropped: number } {
  const sorted = [...polls].sort((a, b) => a.day - b.day || (a.via === "VoteHub" ? -1 : 1));
  const kept: APoll[] = [];
  let dropped = 0;
  for (const p of sorted) {
    const twin = kept.find(
      (k) =>
        Math.abs(k.day - p.day) <= 1 &&
        k.via !== p.via &&
        k.pkey === p.pkey &&
        Math.abs(k.yes - p.yes) <= 1 &&
        Math.abs(k.no - p.no) <= 1,
    );
    if (twin) {
      dropped++;
      if (p.via === "VoteHub" && twin.via !== "VoteHub") kept[kept.indexOf(twin)] = { ...p, url: p.url ?? twin.url };
      else if (!twin.url && p.url) twin.url = p.url;
      continue;
    }
    kept.push(p);
  }
  return { kept, dropped };
}

const ORDER = ["Donald Trump", "JD Vance", "Congress", "Supreme Court"];

/** Every subject in the file, cleaned and deduplicated, main subjects first, then by number of polls. */
export function subjectsOf(file: ApprovalFile): Subject[] {
  const out: Subject[] = [];
  for (const s of Array.isArray(file.series) ? file.series : []) {
    if (!s || !s.subject || (s.kind !== "approval" && s.kind !== "favorability")) continue;
    const raw: APoll[] = [];
    (s.polls ?? []).forEach((p, i) => {
      const day = dayOf(p.end);
      if (!Number.isFinite(day) || !Number.isFinite(p.yes) || !Number.isFinite(p.no)) return;
      const sd = dayOf(p.start);
      raw.push({ ...p, i, day, startDay: Number.isFinite(sd) ? sd : day, net: p.yes - p.no, pkey: pollsterKey(p.pollster) });
    });
    const { kept, dropped } = dedupe(raw);
    kept.sort((a, b) => a.day - b.day || a.startDay - b.startDay || a.i - b.i);
    const slug = nameSlug(s.subject);
    out.push({ id: `${slug}:${s.kind}`, slug, subject: s.subject, kind: s.kind, polls: kept, dupes: dropped });
  }
  const rank = (x: Subject) => {
    const i = ORDER.indexOf(x.subject);
    return i < 0 ? ORDER.length : i;
  };
  return out.sort((a, b) => rank(a) - rank(b) || (a.kind === b.kind ? 0 : a.kind === "approval" ? -1 : 1) || b.polls.length - a.polls.length || a.subject.localeCompare(b.subject));
}

/** Weight of a poll on a given day, before the pollster discount (0 when outside the window or not yet ended). */
function baseWeight(p: APoll, day: number): number {
  const age = day - p.day;
  if (age < 0 || age > MAX_AGE_DAYS) return 0;
  const recency = Math.pow(0.5, age / HALF_LIFE_DAYS);
  const sample = p.sample != null && p.sample > 0 ? Math.sqrt(Math.min(p.sample, SAMPLE_CAP) / 1000) : UNKNOWN_SAMPLE;
  const pop = p.population ? (POP[p.population] ?? UNKNOWN_POP) : UNKNOWN_POP;
  return recency * sample * pop;
}

/**
 * Weights of the polls in the window ending on `day` (index into `polls` -> weight). `polls` must be sorted by end day.
 * lo/hi: the index range of polls that ended inside the window (found by the caller for speed).
 */
function windowWeights(polls: APoll[], lo: number, hi: number, day: number): Map<number, number> {
  const w = new Map<number, number>();
  const seen = new Map<string, number>();
  // Newest first, so rank 0 is each pollster's latest poll.
  for (let j = hi; j >= lo; j--) {
    const p = polls[j];
    const b = baseWeight(p, day);
    if (b <= 0) continue;
    const r = seen.get(p.pkey) ?? 0;
    seen.set(p.pkey, r + 1);
    w.set(j, b * Math.pow(SAME_POLLSTER_DECAY, r));
  }
  return w;
}

function avgFrom(polls: APoll[], w: Map<number, number>, day: number): AvgPoint | null {
  if (w.size < MIN_POLLS) return null;
  let sw = 0, sy = 0, sn = 0;
  for (const [j, x] of w) {
    sw += x;
    sy += x * polls[j].yes;
    sn += x * polls[j].no;
  }
  if (!(sw > 0)) return null;
  const yes = sy / sw, no = sn / sw;
  return { day, yes, no, net: yes - no, polls: w.size };
}

/** Upper index of polls that ended on or before `day` (polls sorted by end day); -1 when none. */
function lastIndexAtOrBefore(polls: APoll[], day: number): number {
  let lo = 0, hi = polls.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (polls[mid].day <= day) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** The average on one day, plus each poll's share of it (poll index -> share 0-1). */
export function averageOn(s: Subject, day: number): { avg: AvgPoint | null; share: Map<number, number> } {
  const hi = lastIndexAtOrBefore(s.polls, day);
  if (hi < 0) return { avg: null, share: new Map() };
  const lo = Math.max(0, lastIndexAtOrBefore(s.polls, day - MAX_AGE_DAYS - 1) + 1);
  const w = windowWeights(s.polls, lo, hi, day);
  const avg = avgFrom(s.polls, w, day);
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  const share = new Map<number, number>();
  if (avg && total > 0) for (const [j, x] of w) share.set(j, x / total);
  return { avg, share };
}

/** Daily averages from the first poll to `lastDay` (null on days with too few polls in the window). */
export function dailySeries(s: Subject, lastDay: number): (AvgPoint | null)[] {
  if (!s.polls.length) return [];
  const first = s.polls[0].day;
  const out: (AvgPoint | null)[] = [];
  let lo = 0, hi = -1;
  for (let d = first; d <= lastDay; d++) {
    while (hi + 1 < s.polls.length && s.polls[hi + 1].day <= d) hi++;
    while (lo <= hi && s.polls[lo].day < d - MAX_AGE_DAYS) lo++;
    out.push(hi >= lo ? avgFrom(s.polls, windowWeights(s.polls, lo, hi, d), d) : null);
  }
  return out;
}

export const kindWords = (k: Kind) =>
  k === "approval" ? { yes: "Approve", no: "Disapprove", noun: "approval", Noun: "Approval" } : { yes: "Favorable", no: "Unfavorable", noun: "favorability", Noun: "Favorability" };
