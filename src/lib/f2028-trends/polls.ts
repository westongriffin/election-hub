// An index over the 2028 poll file (data/polls-2028.json) for the poll-release, pollster and candidate pages.
//
// Addresses (route ids) defined here, so every page links the same way:
//   poll release   #/2028/poll/<releaseId>   releaseId = "<pollster slug>-<end date>[-<unit code, lower case>]",
//                  e.g. "emerson-college-2026-08-17" (national) or "emerson-college-2026-08-17-nv" (a Nevada poll).
//                  One release groups every question the pollster asked with that end date in that place: all its
//                  head-to-head matchups and its primary questions. A head-to-head Poll.id
//                  ("Emerson College|2026-08-17|Vance|Harris|US") also resolves, to its release.
//   pollster       #/2028/pollster/<slug>   slug = nameSlug(pollster), e.g. "mclaughlin-associates".
//   candidate      #/2028/candidate/<slug>  slug = nameSlug(full name), e.g. "jd-vance", "alexandria-ocasio-cortez".
// Pure (no React).

import type { Candidate, FParty, Matchup, MatchupCandidate, Poll, PollsFile, Population, PrimaryPoll } from "../forecast/types";
import { nameSlug } from "../links";

export type Geo = string; // "US" or a unit code ("PA", "ME-2")

export type H2HQuestion = { kind: "h2h"; poll: Poll; matchup: Matchup; geo: Geo };
export type PrimaryQuestion = { kind: "primary"; poll: PrimaryPoll; party: "D" | "R" };
export type Question = H2HQuestion | PrimaryQuestion;

export type Release = {
  id: string;
  pollster: string;
  slug: string;
  /** Earliest start and the shared end date (ISO). */
  start: string;
  end: string;
  geo: Geo;
  questions: Question[];
  /** Distinct source links, in question order. */
  urls: string[];
  /** Distinct `via` names (PollCheck, VoteHub) when not from Wikipedia's tables. */
  via: string[];
};

export type PollsterEntry = { slug: string; name: string; names: string[]; releases: Release[] };

export type CandidateEntry = {
  slug: string;
  name: string;
  /** Parties the candidate is polled under (head-to-heads and primaries). */
  parties: FParty[];
  /** Short names used in matchup keys. */
  shorts: string[];
  matchups: Matchup[];
  /** Primary polls that list them, by party. */
  primary: { D: PrimaryPoll[]; R: PrimaryPoll[] };
  /** The declared/exploratory/interest listing (file.candidates), with its party. */
  listing: (Candidate & { party: "D" | "R" }) | null;
};

export type PollIndex = {
  questions: Question[];
  releases: Map<string, Release>;
  /** Newest first. */
  releaseList: Release[];
  releaseOfPoll: Map<string, string>;
  pollsters: Map<string, PollsterEntry>;
  candidates: Map<string, CandidateEntry>;
};

/** Rows of a primary poll that are not candidates (same rule as the model). */
export const NOT_A_CANDIDATE = /^(others?|undecided|unsure|not sure|don'?t know|no opinion|none|someone else|other candidates?|would not vote|refused)\b/i;

export const POPULATION_LABEL: Record<Population, string> = { LV: "likely voters", RV: "registered voters", A: "adults", V: "voters" };

/** "mclaughlin-associates" for "McLaughlin & Associates" ("pollster" when the name has no letters or digits). */
export function pollsterSlug(name: string): string {
  return nameSlug(name ?? "") || "pollster";
}

/** The release id of a poll question (see the header). */
export function releaseIdOf(pollster: string, end: string, geo: Geo = "US"): string {
  return `${pollsterSlug(pollster)}-${end}${geo && geo !== "US" ? `-${geo.toLowerCase()}` : ""}`;
}

/** Release id for a head-to-head poll found in matchup.national (geo "US") or matchup.states[geo]. */
export const h2hReleaseId = (p: Poll, geo: Geo) => releaseIdOf(p.pollster, p.end, geo);
/** Release id for a national primary poll. */
export const primaryReleaseId = (p: PrimaryPoll) => releaseIdOf(p.pollster, p.end, "US");

const byNewest = (a: { end: string; start: string; pollster: string }, b: { end: string; start: string; pollster: string }) =>
  b.end.localeCompare(a.end) || b.start.localeCompare(a.start) || a.pollster.localeCompare(b.pollster);

const cache = new WeakMap<PollsFile, PollIndex>();

/** Build (once per loaded file) the release, pollster and candidate index. */
export function pollIndex(file: PollsFile): PollIndex {
  const hit = cache.get(file);
  if (hit) return hit;
  const questions: Question[] = [];
  for (const m of file.matchups ?? []) {
    for (const p of m.national ?? []) questions.push({ kind: "h2h", poll: p, matchup: m, geo: "US" });
    for (const [geo, list] of Object.entries(m.states ?? {})) for (const p of list ?? []) questions.push({ kind: "h2h", poll: p, matchup: m, geo });
  }
  for (const party of ["D", "R"] as const) for (const p of file.primaries?.[party] ?? []) questions.push({ kind: "primary", poll: p, party });

  const releases = new Map<string, Release>();
  const releaseOfPoll = new Map<string, string>();
  for (const q of questions) {
    const geo = q.kind === "h2h" ? q.geo : "US";
    const id = releaseIdOf(q.poll.pollster, q.poll.end, geo);
    let r = releases.get(id);
    if (!r) {
      r = { id, pollster: q.poll.pollster, slug: pollsterSlug(q.poll.pollster), start: q.poll.start, end: q.poll.end, geo, questions: [], urls: [], via: [] };
      releases.set(id, r);
    }
    r.questions.push(q);
    if (q.poll.start && q.poll.start < r.start) r.start = q.poll.start;
    if (q.poll.url && !r.urls.includes(q.poll.url)) r.urls.push(q.poll.url);
    if (q.poll.via && !r.via.includes(q.poll.via)) r.via.push(q.poll.via);
    if (q.kind === "h2h") releaseOfPoll.set(q.poll.id, id);
  }
  const releaseList = [...releases.values()].sort(byNewest);

  const pollsters = new Map<string, PollsterEntry>();
  for (const r of releaseList) {
    let e = pollsters.get(r.slug);
    if (!e) {
      e = { slug: r.slug, name: r.pollster, names: [], releases: [] };
      pollsters.set(r.slug, e);
    }
    e.releases.push(r);
    if (!e.names.includes(r.pollster)) e.names.push(r.pollster);
  }

  const candidates = new Map<string, CandidateEntry>();
  const entry = (name: string): CandidateEntry => {
    const slug = nameSlug(name);
    let e = candidates.get(slug);
    if (!e) {
      e = { slug, name, parties: [], shorts: [], matchups: [], primary: { D: [], R: [] }, listing: null };
      candidates.set(slug, e);
    }
    return e;
  };
  const addParty = (e: CandidateEntry, p: FParty) => {
    if (!e.parties.includes(p)) e.parties.push(p);
  };
  for (const m of file.matchups ?? []) {
    for (const c of m.candidates ?? []) {
      if (!c?.name) continue;
      const e = entry(c.name);
      addParty(e, c.party);
      if (!e.shorts.includes(c.short)) e.shorts.push(c.short);
      if (!e.matchups.includes(m)) e.matchups.push(m);
    }
  }
  for (const party of ["D", "R"] as const) {
    for (const p of file.primaries?.[party] ?? []) {
      for (const r of p.results ?? []) {
        const name = (r.name ?? "").trim();
        if (!name || NOT_A_CANDIDATE.test(name) || !nameSlug(name)) continue;
        const e = entry(name);
        addParty(e, party);
        if (!e.primary[party].includes(p)) e.primary[party].push(p);
      }
    }
    for (const c of file.candidates?.[party] ?? []) {
      if (!c?.name || !nameSlug(c.name)) continue;
      const e = entry(c.name);
      addParty(e, party);
      e.listing = { ...c, party };
    }
  }

  const built: PollIndex = { questions, releases, releaseList, releaseOfPoll, pollsters, candidates };
  cache.set(file, built);
  return built;
}

/** The release behind a route id: a release id, or a head-to-head Poll.id (then `focus` is that poll's id). */
export function findRelease(ix: PollIndex, id: string): { release: Release; focus: string | null } | null {
  const raw = id.trim();
  const direct = ix.releases.get(raw) ?? ix.releases.get(raw.toLowerCase());
  if (direct) return { release: direct, focus: null };
  const viaPoll = ix.releaseOfPoll.get(raw);
  if (viaPoll) return { release: ix.releases.get(viaPoll)!, focus: raw };
  return null;
}

/** Releases whose id starts like the given one (same pollster and date in another place, or the same pollster). */
export function nearReleases(ix: PollIndex, id: string, max = 6): Release[] {
  const slug = id.replace(/-\d{4}-\d{2}-\d{2}(-.*)?$/, "");
  return ix.releaseList.filter((r) => r.slug === slug).slice(0, max);
}

/** The matchup's D, R (and I) candidates. */
export function sidesOfMatchup(m: Matchup): { D: MatchupCandidate; R: MatchupCandidate; I: MatchupCandidate | null } {
  const D = m.candidates.find((c) => c.party === "D") ?? { name: "Democrat", short: "Democrat", party: "D" as const };
  const R = m.candidates.find((c) => c.party === "R") ?? { name: "Republican", short: "Republican", party: "R" as const };
  const I = m.candidates.find((c) => c.party === "I") ?? null;
  return { D, R, I };
}

/** A candidate's share in a poll: exact name, then case-insensitive, then a unique surname match. */
export function shareIn(results: { name: string; pct: number }[], name: string): number | null {
  const ok = (x: { pct: number } | undefined) => (x && Number.isFinite(x.pct) ? x.pct : null);
  const exact = ok(results.find((r) => r.name === name));
  if (exact != null) return exact;
  const lower = name.trim().toLowerCase();
  const ci = ok(results.find((r) => r.name.trim().toLowerCase() === lower));
  if (ci != null) return ci;
  const last = (s: string) => s.trim().toLowerCase().split(/\s+/).pop() ?? "";
  const sur = results.filter((r) => last(r.name) === last(name));
  return sur.length === 1 ? ok(sur[0]) : null;
}

/** Two-party margin (D minus R, points of the D+R vote) of a head-to-head poll, as the model computes it. */
export function pollMargin(p: Poll, m: Matchup): number | null {
  const s = sidesOfMatchup(m);
  const d = shareIn(p.results, s.D.name);
  const r = shareIn(p.results, s.R.name);
  if (d != null && r != null && d + r > 0) return ((d - r) / (d + r)) * 100;
  const ds = p.results.filter((x) => x.party === "D");
  const rs = p.results.filter((x) => x.party === "R");
  if (ds.length !== 1 || rs.length !== 1 || !(ds[0].pct + rs[0].pct > 0)) return null;
  return ((ds[0].pct - rs[0].pct) / (ds[0].pct + rs[0].pct)) * 100;
}

/** The source registry id for a poll's `via` (or Wikipedia's tables when there is none). */
export function viaSourceId(via: string | null | undefined): string {
  switch ((via ?? "").toLowerCase()) {
    case "votehub":
      return "votehub";
    case "pollcheck":
      return "pollcheck";
    case "fec":
      return "fec";
    default:
      return "wikipedia-polls";
  }
}

/** Set (or replace) one parameter of a 2028 scenario query, keeping the others; m= goes first like encodeScenario. */
export function withParam(q: string, key: string, value: string | null): string {
  const parts = (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((x) => x && decodeURIComponent(x.split("=")[0]) !== key);
  if (value != null && value !== "") {
    const item = `${key}=${encodeURIComponent(value)}`;
    if (key === "m") parts.unshift(item);
    else parts.push(item);
  }
  return parts.join("&");
}

/** One parameter of a scenario query ("" when absent). */
export function paramOf(q: string, key: string): string {
  try {
    return new URLSearchParams((q ?? "").replace(/^[?#]/, "")).get(key) ?? "";
  } catch {
    return "";
  }
}

/** Matchup label with names shortened: "Vance vs. Newsom (vs. Rodgers)". */
export function shortLabel(m: Matchup): string {
  const s = sidesOfMatchup(m);
  return `${s.R.short} vs. ${s.D.short}${s.I ? ` vs. ${s.I.short}` : ""}`;
}
