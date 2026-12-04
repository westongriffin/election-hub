// Helpers for #/2028/markets (data: public/data/markets.json): grouping, matching outcome names to 2028 candidates,
// and merging the Polymarket and PredictIt copies of the same question.

import type { Market } from "../datafiles";
import type { DatumRef } from "../links";
import { nameSlug } from "../links";
import type { PollsFile } from "../forecast/types";

export type Party2 = "D" | "R";

/** Display order and titles of the market groups shown as their own sections. */
export const MAIN_GROUPS: { group: string; title: string; about: string }[] = [
  { group: "winner", title: "Who wins the presidency", about: "Price of each person winning the 2028 general election (it includes their chance of being nominated)." },
  { group: "nominee-D", title: "Democratic nominee", about: "Price of each person winning the Democratic nomination." },
  { group: "nominee-R", title: "Republican nominee", about: "Price of each person winning the Republican nomination." },
  { group: "vp-D", title: "Democratic running mate", about: "Price of each person becoming the Democratic vice-presidential nominee." },
  { group: "vp-R", title: "Republican running mate", about: "Price of each person becoming the Republican vice-presidential nominee." },
];

export const OTHER_GROUP_TITLES: Record<string, string> = {
  house: "U.S. House control",
  senate: "U.S. Senate",
  congress: "Congress",
  "early-state": "Early-state primaries",
  "senate-primary": "Senate primaries",
  "popular-vote": "Popular vote",
  governor: "Governors",
};

/** Polymarket's state-winner outcome name to a party ("Democratic Party" -> "D"). */
export function partyOfOutcome(name: string): Party2 | null {
  const n = name.trim().toLowerCase();
  if (/^(the )?democrat(ic|s)?( party)?$/.test(n)) return "D";
  if (/^(the )?republican(s)?( party)?$/.test(n)) return "R";
  return null;
}

const strip = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "")
    .replace(/[^a-z\s-]/g, "")
    .trim();

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export type Known = { name: string; slug: string; party: Party2 | null };

/** The 2028 people the poll file knows (declared candidates, matchup names, primary-poll names), by slug. */
export function knownPeople(file: PollsFile | null): Known[] {
  const by = new Map<string, Known>();
  const add = (name: string | undefined, party: Party2 | null) => {
    if (!name || /^(generic|other|someone|undecided|none)/i.test(name)) return;
    const slug = nameSlug(name);
    if (!slug) return;
    const had = by.get(slug);
    if (!had) by.set(slug, { name, slug, party });
    else if (!had.party && party) had.party = party;
  };
  if (!file) return [];
  for (const p of ["D", "R"] as const) for (const c of file.candidates?.[p] ?? []) add(c?.name, p);
  for (const m of file.matchups ?? []) for (const c of m.candidates ?? []) add(c?.name, c.party === "D" || c.party === "R" ? c.party : null);
  for (const p of ["D", "R"] as const) for (const poll of file.primaries?.[p] ?? []) for (const r of poll.results ?? []) add(r?.name, p);
  return [...by.values()];
}

/**
 * Match a market's spelling of a person ("J.D. Vance", "A. Ocasio-Cortez", "A. Occasio-Cortez") to a known 2028 name:
 * exact slug, then same surname (allowing a two-letter typo) with a matching first initial. Null when unsure.
 */
export function matchPerson(raw: string, known: Known[]): Known | null {
  const slug = nameSlug(raw.replace(/\./g, ""));
  const exact = known.find((k) => k.slug === slug);
  if (exact) return exact;
  const parts = strip(raw).split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const sur = parts[parts.length - 1];
  const init = parts[0][0];
  const hits = known.filter((k) => {
    const kp = strip(k.name).split(/\s+/).filter(Boolean);
    const ks = kp[kp.length - 1] ?? "";
    return kp[0]?.[0] === init && (ks === sur || (sur.length >= 6 && lev(ks, sur) <= 2));
  });
  return hits.length === 1 ? hits[0] : null;
}

/** A cleaned display name for an outcome ("J.D. Vance" -> "JD Vance"; known names use the poll file's spelling). */
export type Who = { key: string; label: string; ref: DatumRef | null; party: Party2 | null; person: boolean };

/** How an outcome name drills: a 2028 candidate page, a party page, or nothing (seat counts, "Democrats sweep"). */
export function whoOf(raw: string, known: Known[], group?: string, question?: string): Who {
  const party = partyOfOutcome(raw);
  if (party) return { key: `party:${party}`, label: party === "D" ? "Democratic Party" : "Republican Party", ref: { kind: "party", party, office: "president" }, party, person: false };
  const personGroup = group == null || /^(winner|nominee|vp|early-state|senate-primary)/.test(group);
  const looksLikeName = /^[A-Z][\p{L}.'’-]*(\s+[A-Z][\p{L}.'’-]*)+$/u.test(raw.trim());
  if (!personGroup || !looksLikeName) return { key: `x:${raw}`, label: raw, ref: null, party: null, person: false };
  const k = matchPerson(raw, known);
  const label = k ? k.name : raw.replace(/\b([A-Z])\.([A-Z])\./g, "$1$2");
  const slug = k ? k.slug : nameSlug(raw.replace(/\./g, ""));
  return { key: `p:${slug}`, label, ref: { kind: "f2028candidate", slug }, party: k?.party ?? (group?.endsWith("-D") || /\bDemocratic\b/.test(question ?? "") ? "D" : group?.endsWith("-R") || /\bRepublican\b/.test(question ?? "") ? "R" : null), person: true };
}

export type MergedRow = {
  who: Who;
  poly: { price: number; market: Market } | null;
  pi: { price: number; market: Market } | null;
  /** Polymarket daily history for this outcome, when the file has it. */
  hist: [string, number][] | null;
};

/** Merge one group's Polymarket and PredictIt outcomes by person, sorted by the higher of the two prices. */
export function mergeGroup(markets: Market[], known: Known[], group: string): MergedRow[] {
  const rows = new Map<string, MergedRow>();
  for (const m of markets) {
    for (const o of m.outcomes ?? []) {
      if (!o || !Number.isFinite(o.price)) continue;
      const who = whoOf(o.name, known, group);
      const row = rows.get(who.key) ?? { who, poly: null, pi: null, hist: null };
      if (m.source === "Polymarket") {
        if (!row.poly || o.price > row.poly.price) row.poly = { price: o.price, market: m };
        const h = m.history?.find((x) => x.name === o.name);
        if (h && h.points?.length) row.hist = h.points;
      } else if (!row.pi || o.price > row.pi.price) row.pi = { price: o.price, market: m };
      rows.set(who.key, row);
    }
  }
  // Polymarket (the deeper market) orders the list; outcomes only PredictIt lists follow by their PredictIt price.
  return [...rows.values()].sort((a, b) => (b.poly?.price ?? -1) - (a.poly?.price ?? -1) || (b.pi?.price ?? -1) - (a.pi?.price ?? -1));
}

/** Price change over `days` days from a history series ([date, price][], oldest first), or null. */
export function changeOver(points: [string, number][] | null, days: number, dayOf: (s: string) => number): number | null {
  if (!points || points.length < 2) return null;
  const last = points[points.length - 1];
  const target = dayOf(last[0]) - days;
  let base: [string, number] | null = null;
  for (const p of points) if (dayOf(p[0]) <= target) base = p;
  return base ? last[1] - base[1] : null;
}

/** Display name of a market's source with its plain-language qualifier. */
export const SOURCE_LABEL: Record<Market["source"], string> = { Polymarket: "Polymarket", PredictIt: "PredictIt" };
export const SOURCE_ID: Record<Market["source"], string> = { Polymarket: "polymarket", PredictIt: "predictit" };
