// Poll and candidate sources beyond Wikipedia's poll tables, for scripts/fetch-polls-2028.mjs.
//
//   VoteHub   https://api.votehub.com/polls?poll_type=presidential-primary   2028 primary polls (CC BY 4.0)
//   PollCheck https://www.pollcheck.com/data/president-2028/*.json          general-election head-to-heads (CC BY-SA 4.0)
//   FEC       https://api.open.fec.gov/v1/candidates/...                    filings and receipts (public domain)
//   Wikipedia "2028 Democratic/Republican Party presidential primaries"     candidate sections (CC BY-SA 4.0)
//
// The pure functions here (normalising pollsters and names, building matchup keys, finding duplicates of
// Wikipedia polls, merging, carrying a failed source's polls over) are tested by scripts/test-sources.mjs.
// The fetchers use plain fetch with the shared User-Agent, a timeout and no retries; callers treat any error
// as "source unavailable" and fall back to the previous file.
import { UA, runQueue } from "./wiki.mjs";
import { parseTables, grid, headings, plainText } from "./wikitable.mjs";

const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Licences and source records (PollSource in src/lib/forecast/types.ts)
// ---------------------------------------------------------------------------

export const CC_BY_SA = { licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };
export const CC_BY = { licence: "CC BY 4.0", licenceUrl: "https://creativecommons.org/licenses/by/4.0/" };

export const VOTEHUB_URL = "https://api.votehub.com/polls?poll_type=presidential-primary";
export const POLLCHECK_BASE = "https://www.pollcheck.com/data/president-2028/";
// A free api.data.gov key in the FEC_API_KEY environment variable (a repository secret in CI) avoids the shared
// DEMO_KEY rate limit; without one the public DEMO_KEY is used and a 429 just carries the previous FEC data over.
const FEC_KEY = encodeURIComponent(process.env.FEC_API_KEY || "DEMO_KEY");
export const FEC_TOTALS_URL = `https://api.open.fec.gov/v1/candidates/totals/?api_key=${FEC_KEY}&election_year=2028&office=P&sort=-receipts&per_page=100`;
export const FEC_SEARCH_URL = `https://api.open.fec.gov/v1/candidates/?api_key=${FEC_KEY}&election_year=2028&office=P&per_page=100`;

// The titles say what was changed, as CC BY 4.0 s. 3(a)(1)(B) and CC BY-SA 4.0 require (the credits render the title).
export const EXTERNAL_SOURCES = [
  {
    name: "VoteHub",
    title: "VoteHub polling API: 2028 presidential primary polls (changes made: candidate and pollster names normalized, shares rounded to 0.1, one variant kept per poll, implausible end dates corrected, duplicates of Wikipedia polls removed)",
    url: "https://votehub.com/polls/api/",
    ...CC_BY,
  },
  {
    name: "PollCheck",
    title: "PollCheck: 2028 presidential election polls, derived from Wikipedia (changes made: candidate and pollster names normalized, shares rounded to 0.1, rows without a source and duplicates of Wikipedia polls removed)",
    url: "https://www.pollcheck.com/president-2028/",
    ...CC_BY_SA,
  },
  { name: "FEC", title: "Federal Election Commission (OpenFEC): 2028 presidential candidates", url: "https://www.fec.gov/data/candidates/president/?election_year=2028", licence: "Public domain", licenceUrl: null },
];

// ---------------------------------------------------------------------------
// Pollster names
// ---------------------------------------------------------------------------

// Pollster names as Wikipedia editors (and other sources) spell them -> the firm's common display form. Whole names
// first, then single-firm aliases inside a "Firm/Partner" name. Partner suffixes ("/Financial Times",
// "/The Center Square") stay: they are distinct sponsored polls.
export const POLLSTER_ALIASES = {
  "UMass/YouGov": "UMass Lowell/YouGov",
  "Economist/YouGov": "The Economist/YouGov",
  "YouGov/Economist": "The Economist/YouGov",
  "YouGov/The Economist": "The Economist/YouGov",
  "YouGov/Yahoo": "Yahoo/YouGov",
  "YouGov/BGSU": "BGSU/YouGov",
  "Bowling Green State University/YouGov": "BGSU/YouGov",
  "JL Partners/Daily Mail": "Daily Mail/J.L. Partners",
  "J.L. Partners/Daily Mail": "Daily Mail/J.L. Partners",
  "Noble Predictive Insights/The Center Square": "The Center Square/Noble Predictive Insights",
  "Harvard Harris": "Harvard CAPS/Harris",
  "Harvard CAPS/HarrisX": "Harvard CAPS/Harris",
  "Harvard CAPS/Harris Poll": "Harvard CAPS/Harris",
  "Siena-NYT": "New York Times/Siena College",
  "NYT/Siena": "New York Times/Siena College",
  "New York Times/Siena": "New York Times/Siena College",
  "Siena College/New York Times": "New York Times/Siena College",
  "Overton Insights/Targoz Market Research": "Overton Insights",
  "TIPP/I&I": "I&I/TIPP",
  "Verasight/Strength in Numbers": "Strength in Numbers/Verasight",
};
export const FIRM_ALIASES = {
  "Focal Data": "Focaldata",
  "Noble Predictive Insight": "Noble Predictive Insights",
  "Rainey Center": "The Rainey Center",
  Zogby: "Zogby Analytics",
  "Atlas Intel": "AtlasIntel",
  "McLauglin & Associates": "McLaughlin & Associates",
  "JL Partners": "J.L. Partners",
  Leger360: "Leger",
  "TIPP Insights": "TIPP",
};

export function normalisePollster(name) {
  const t = String(name ?? "").replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").trim();
  if (POLLSTER_ALIASES[t]) return POLLSTER_ALIASES[t];
  const joined = t
    .split("/")
    .map((part) => FIRM_ALIASES[part] ?? part)
    .join("/");
  return POLLSTER_ALIASES[joined] ?? joined;
}

// VoteHub writes the firm and its sponsor in separate fields, and some firms differently from Wikipedia.
const VOTEHUB_FIRMS = {
  "HarrisX/Harris": "Harris",
  "HarrisX/Harris Poll": "Harris",
  HarrisX: "Harris",
  "Harris Poll": "Harris",
};
const SPONSOR_ALIASES = {
  "Yahoo News": "Yahoo",
  "DailyMail.com": "Daily Mail",
  "The Times of London": "The Times",
  "Issues & Insights": "I&I",
  "Strength In Numbers": "Strength in Numbers",
  TrendingPolitics: "Trending Politics",
};

/**
 * Display label for an outside poll, in the form Wikipedia's rows use ("Sponsor/Firm" or "Firm/Sponsor", whichever
 * Wikipedia already lists; "Sponsor/Firm" otherwise). A firm Wikipedia lists without that sponsor keeps its bare name.
 * `known` is the set of pollster labels in the Wikipedia data.
 */
export function pollsterLabel(firm, sponsors = [], known = new Set()) {
  const raw = String(firm ?? "").replace(/\s+/g, " ").trim();
  const f = normalisePollster(VOTEHUB_FIRMS[raw] ?? raw);
  const parts = new Set(f.split("/"));
  const sp = (sponsors ?? [])
    .map((s) => String(s ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((s) => SPONSOR_ALIASES[s] ?? s)
    .filter((s) => !parts.has(s));
  if (!sp.length) return f;
  const s = sp.join("/");
  const options = [normalisePollster(`${s}/${f}`), normalisePollster(`${f}/${s}`)];
  for (const o of options) if (known.has(o)) return o;
  if (known.has(f)) return f;
  return options[0];
}

const firmParts = (label) => new Set(normalisePollster(label).toLowerCase().split("/").map((x) => x.trim()).filter(Boolean));

/** Same pollster: equal labels, or one label's firms are all in the other ("YouGov" vs "The Economist/YouGov"). */
export function samePollster(a, b) {
  const A = firmParts(a);
  const B = firmParts(b);
  if (!A.size || !B.size) return false;
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  return [...small].every((x) => big.has(x));
}

// ---------------------------------------------------------------------------
// Candidate names
// ---------------------------------------------------------------------------

export const NON_CANDIDATE = /^(undecided|other|others|someone else|none|no one|wouldn'?t vote|would not vote|not sure|don'?t know|lead|margin|refused|no opinion|neither|unsure)/i;

const SUFFIX = /^(jr|sr|ii|iii|iv)$/;
const NICKNAMES = {
  jim: "james", jimmy: "james", mike: "michael", bob: "robert", bobby: "robert", rob: "robert", bill: "william",
  will: "william", steve: "stephen", liz: "elizabeth", beto: "robert", tim: "timothy", tom: "thomas", ted: "edward",
};

/** Tidy a person's name for display: "Donald Trump, Jr." -> "Donald Trump Jr.", "J.D. Vance" -> "JD Vance",
 *  "Stephen A Smith" -> "Stephen A. Smith". */
export function cleanPersonName(raw) {
  let s = String(raw ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(/,\s*(Jr|Sr)\.?$/i, " $1.").replace(/\s(Jr|Sr)$/i, " $1.");
  s = s.replace(/\b([A-Z])\.\s?([A-Z])\.(?=\s)/g, "$1$2");
  s = s.replace(/ ([A-Z])(?= )/g, " $1.");
  return s;
}

/** { first, last, suffix } in lower case without dots, accents or hyphens; single-letter middle initials dropped. */
export function nameParts(name) {
  let t = cleanPersonName(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .replace(/[-‐–,]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  let suffix = "";
  if (t.length > 1 && SUFFIX.test(t[t.length - 1])) suffix = t.pop();
  t = t.filter((x, i) => !(i > 0 && i < t.length - 1 && x.length === 1));
  if (t.length <= 1) return { first: "", last: t[0] ?? "", suffix };
  return { first: t[0], last: t.slice(1).join(" "), suffix };
}

function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function firstCompatible(a, b) {
  if (!a || !b || a === b) return true;
  if (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  return NICKNAMES[a] === b || NICKNAMES[b] === a;
}

function lastCompatible(a, b, typos = true) {
  if (!a || !b) return false;
  if (a === b) return true;
  // "huckabee sanders" vs "sanders"
  if (a.endsWith(" " + b) || b.endsWith(" " + a)) return true;
  return typos && Math.min(a.length, b.length) >= 6 && levenshtein(a, b) <= 1;
}

const nameKey = (n) => {
  const p = nameParts(n);
  return `${p.first}|${p.last}|${p.suffix}`;
};

/**
 * The name in `registry` that `raw` refers to, or null. Exact match first (ignoring case, dots, hyphens and middle
 * initials), then one compatible candidate: same suffix ("Jr."), same surname or a one-letter typo of it
 * ("Ramswamy"), and a compatible first name ("Phil"/"Philip", "J.D."/"JD", or none given).
 */
export function matchName(raw, registry) {
  const k = nameKey(raw);
  const exact = registry.find((r) => nameKey(r) === k);
  if (exact) return exact;
  const p = nameParts(raw);
  if (!p.last) return null;
  const hits = registry.filter((r) => {
    const q = nameParts(r);
    return q.suffix === p.suffix && lastCompatible(q.last, p.last) && firstCompatible(q.first, p.first);
  });
  if (hits.length === 1) return hits[0];
  const strict = hits.filter((r) => nameParts(r).last === p.last && nameParts(r).first === p.first);
  return strict.length === 1 ? strict[0] : null;
}

/** A growing list of canonical names: resolve() maps a raw name onto a listed one or adds its tidied form. */
export function nameBook(seed = []) {
  const names = [...new Set(seed.filter(Boolean))];
  return {
    names,
    resolve(raw) {
      const c = cleanPersonName(raw);
      const m = matchName(c, names);
      if (m) return m;
      names.push(c);
      return c;
    },
  };
}

/** Short name for keys and labels: the surname, keeping a suffix ("Trump Jr.") and hyphens ("Ocasio-Cortez"). */
export function shortName(name) {
  const t = cleanPersonName(name).split(" ");
  if (t.length > 1 && SUFFIX.test(t[t.length - 1].toLowerCase().replace(/\./g, ""))) return `${t[t.length - 2]} ${t[t.length - 1]}`;
  return t[t.length - 1];
}

const PARTY_ORDER = { R: 0, D: 1, I: 2 };

/** Matchup key as the Wikipedia parser builds it: shorts ordered R, D, I joined by "|". */
export function matchupKey(candidates) {
  return [...candidates].sort((a, b) => PARTY_ORDER[a.party] - PARTY_ORDER[b.party]).map((c) => c.short).join("|");
}

// ---------------------------------------------------------------------------
// Duplicates, variants and merging
// ---------------------------------------------------------------------------

const POP_RANK = { LV: 0, RV: 1, V: 2, A: 3 };
const isIso = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** Shares closer than this many points count as matching. */
export const SHARE_TOLERANCE = 1;
/** In primaries, only candidates with at least this share in one of the two polls are compared for a share match
 *  (two 1–3% candidates agree within a point in most unrelated polls). */
export const PRIMARY_MATCH_MIN_SHARE = 5;

/**
 * The Wikipedia poll that `ext` duplicates, or null. Both must be in the same party race or matchup (the caller
 * passes that list). Duplicate when the pollster is the same and either the end dates are within 3 days or the
 * field periods overlap (sources disagree on field dates: VoteHub has given an end date a month late); or when the
 * end dates are within 3 days and the shares match: within a point for every candidate in a head-to-head; in a
 * primary, within a point for at least two candidates and for every candidate polling PRIMARY_MATCH_MIN_SHARE or
 * more in either poll (polls from the same week often agree on two leaders by chance, but not on the whole field).
 * A shared URL alone is not enough: pollsters reuse one page for several polls.
 */
export function findDuplicate(ext, wikipedia, kind = "primary") {
  const near = wikipedia.filter((w) => w?.end && daysApart(ext.end, w.end) <= 3);
  const byPollster = near.find((w) => samePollster(ext.pollster, w.pollster));
  if (byPollster) return byPollster;
  const extStart = ext.start ?? ext.end;
  const overlapping = wikipedia.find((w) => w?.end && (w.start ?? w.end) <= ext.end && extStart <= w.end && samePollster(ext.pollster, w.pollster));
  if (overlapping) return overlapping;
  for (const w of near) {
    let compared = 0;
    let close = 0;
    for (const r of ext.results) {
      const o = w.results.find((x) => x.name === r.name);
      if (!o) continue;
      if (kind === "primary" && Math.max(r.pct, o.pct) < PRIMARY_MATCH_MIN_SHARE) continue;
      compared += 1;
      if (Math.abs(r.pct - o.pct) <= SHARE_TOLERANCE) close += 1;
    }
    if (kind === "general" ? close === ext.results.length && compared === ext.results.length : close >= 2 && close === compared) return w;
  }
  return null;
}

/** One poll per pollster + end date + race within one source: prefer LV > RV > V > A, then a variant without the
 *  ineligible Donald Trump, then the one listing more candidates. `keyOf` gives the race part of the key. */
export function pickVariants(polls, keyOf = () => "") {
  const best = new Map();
  const rank = (p) => [POP_RANK[p.population] ?? 4, p.results.some((r) => /^donald trump$/i.test(r.name)) ? 1 : 0, -p.results.length];
  const better = (a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return false;
  };
  for (const p of polls) {
    const k = `${p.pollster}|${p.end}|${keyOf(p)}`;
    const cur = best.get(k);
    if (!cur || better(p, cur)) best.set(k, p);
  }
  return polls.filter((p) => best.get(`${p.pollster}|${p.end}|${keyOf(p)}`) === p);
}

export function sortPolls(polls) {
  return polls.sort((a, b) => (a.end === b.end ? (a.start === b.start ? 0 : a.start < b.start ? 1 : -1) : a.end < b.end ? 1 : -1));
}

/** Wikipedia primaries plus outside polls that are not duplicates, newest first, after the cutoff, capped. */
export function mergePrimaries(wikipedia, external, { cutoff = "0000-00-00", cap = Infinity } = {}) {
  const wp = wikipedia.filter((p) => !p.via);
  const added = [];
  const dupes = [];
  for (const e of external) {
    const d = findDuplicate(e, wp, "primary");
    if (d) dupes.push({ poll: e, of: d });
    else added.push(e);
  }
  const polls = sortPolls([...wp, ...added].filter((p) => p.end >= cutoff)).slice(0, cap);
  return { polls, added: added.filter((p) => polls.includes(p)), dupes };
}

/**
 * Wikipedia matchups plus outside national polls ([{ key, label, candidates, polls }]) that are not duplicates of
 * the matchup's Wikipedia national polls. New matchups are appended. Ids stay unique across the file.
 */
export function mergeGeneral(wikipedia, external) {
  const matchups = wikipedia.map((m) => ({
    ...m,
    national: m.national.filter((p) => !p.via),
    states: Object.fromEntries(Object.entries(m.states).map(([c, l]) => [c, l.filter((p) => !p.via)])),
  }));
  const ids = new Set(matchups.flatMap((m) => [...m.national, ...Object.values(m.states).flat()].map((p) => p.id)));
  const added = [];
  const dupes = [];
  const newMatchups = [];
  for (const em of external) {
    let m = matchups.find((x) => x.key === em.key);
    if (!m) {
      m = { key: em.key, label: em.label, candidates: em.candidates, national: [], states: {} };
      matchups.push(m);
      newMatchups.push(m);
    }
    const wp = m.national.filter((p) => !p.via);
    const nameByParty = Object.fromEntries(m.candidates.map((c) => [c.party, c.name]));
    for (const p0 of em.polls) {
      const p = { ...p0, results: p0.results.map((r) => ({ ...r, name: nameByParty[r.party] ?? r.name })) };
      const d = findDuplicate(p, wp, "general");
      if (d) {
        dupes.push({ poll: p, of: d });
        continue;
      }
      let id = `${p.pollster}|${p.end}|${m.key}|US`;
      for (let n = 2; ids.has(id); n++) id = `${p.pollster}|${p.end}|${m.key}|US#${n}`;
      ids.add(id);
      p.id = id;
      m.national.push(p);
      added.push(p);
    }
    sortPolls(m.national);
  }
  // A new matchup whose polls were all duplicates adds nothing.
  const keep = matchups.filter((m) => m.national.length || Object.keys(m.states).length);
  return { matchups: keep, added, dupes, newMatchups: newMatchups.filter((m) => keep.includes(m)) };
}

// ---------------------------------------------------------------------------
// Carrying a failed source over from the previous file
// ---------------------------------------------------------------------------

/** The previous file's primary polls from one outside source. */
export function carriedPrimaries(previous, via) {
  return { D: (previous?.primaries?.D ?? []).filter((p) => p.via === via), R: (previous?.primaries?.R ?? []).filter((p) => p.via === via) };
}

/** The previous file's national polls from one outside source, as [{ key, label, candidates, polls }]. */
export function carriedGeneral(previous, via, keys = null) {
  return (previous?.matchups ?? [])
    .filter((m) => !keys || keys.includes(m.key))
    .map((m) => ({ key: m.key, label: m.label, candidates: m.candidates, polls: m.national.filter((p) => p.via === via) }))
    .filter((m) => m.polls.length);
}

/** Matchups with only Wikipedia's polls (outside polls removed; matchups left empty dropped). */
export function wikipediaOnly(matchups) {
  return (matchups ?? [])
    .map((m) => ({
      ...m,
      national: m.national.filter((p) => !p.via),
      states: Object.fromEntries(Object.entries(m.states ?? {}).map(([c, l]) => [c, l.filter((p) => !p.via)]).filter(([, l]) => l.length)),
    }))
    .filter((m) => m.national.length || Object.keys(m.states).length);
}

// ---------------------------------------------------------------------------
// VoteHub
// ---------------------------------------------------------------------------

const POPULATIONS = { lv: "LV", rv: "RV", a: "A", v: "V" };
const round1 = (x) => Math.round(x * 10) / 10;
const httpUrl = (u) => (typeof u === "string" && /^https?:\/\/\S+$/.test(u.trim()) ? u.trim() : null);

/** Longest field period kept from an outside source; every Wikipedia poll so far is shorter. */
export const MAX_FIELD_DAYS = 21;

/** True when a VoteHub response looks like the poll list (an array with 2028 primary polls). */
export function votehubPlausible(raw) {
  return Array.isArray(raw) && raw.some((p) => /^2028 (Democratic|Republican)$/.test(p?.subject ?? "") && Array.isArray(p.answers));
}

/**
 * VoteHub presidential-primary polls -> { D, R } PrimaryPoll lists with via "VoteHub". Names are mapped onto
 * `books[party]` (seeded with Wikipedia's names), pollsters labelled like Wikipedia's (`known`), and one variant
 * kept per pollster + end date. Malformed records are skipped. An end date after the record's created_at date
 * (VoteHub has a few) is moved back to that date; polls whose field period is still longer than MAX_FIELD_DAYS
 * are skipped. `skipped` (optional array) collects a line per record dropped for its dates.
 */
export function votehubPrimaries(raw, { books, known = new Set(), cutoff = "0000-00-00", skipped = [] }) {
  const out = { D: [], R: [] };
  const byParty = { D: [], R: [] };
  for (const p of Array.isArray(raw) ? raw : []) {
    const m = String(p?.subject ?? "").match(/^2028 (Democratic|Republican)$/);
    if (!m || !Array.isArray(p.answers)) continue;
    byParty[m[1] === "Democratic" ? "D" : "R"].push(p);
  }
  for (const party of ["D", "R"]) {
    // Register the most common spellings first, so a stray variant maps onto them.
    const counts = new Map();
    for (const p of byParty[party])
      for (const a of p.answers ?? []) if (a?.choice && !NON_CANDIDATE.test(a.choice)) counts.set(cleanPersonName(a.choice), (counts.get(cleanPersonName(a.choice)) ?? 0) + 1);
    for (const [n] of [...counts].sort((a, b) => b[1] - a[1])) books[party].resolve(n);
    for (const p of byParty[party]) {
      if (!isIso(p.end_date)) continue;
      let end = p.end_date;
      const created = typeof p.created_at === "string" ? p.created_at.slice(0, 10) : null;
      if (isIso(created) && end > created) end = created;
      const start = isIso(p.start_date) && p.start_date <= end ? p.start_date : end;
      if (end < cutoff) continue;
      const label = `${String(p.pollster ?? "").trim()} ${p.start_date}..${p.end_date}`;
      if (daysApart(start, end) > MAX_FIELD_DAYS) {
        skipped.push(`${party} ${label}: field period over ${MAX_FIELD_DAYS} days`);
        continue;
      }
      if (end !== p.end_date) skipped.push(`${party} ${label}: end date after created_at ${created}, moved back to it`);
      const results = [];
      for (const a of p.answers) {
        const pct = Number(a?.pct);
        if (!a?.choice || NON_CANDIDATE.test(a.choice) || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
        const name = books[party].resolve(a.choice);
        if (!results.some((r) => r.name === name)) results.push({ name, pct: round1(pct) });
      }
      if (!results.length) continue;
      const sample = Number.isInteger(p.sample_size) && p.sample_size > 0 ? p.sample_size : null;
      out[party].push({
        pollster: pollsterLabel(p.pollster, Array.isArray(p.sponsors) ? p.sponsors : [], known),
        url: httpUrl(p.url),
        start,
        end,
        sample,
        population: POPULATIONS[String(p.population ?? "").toLowerCase()] ?? null,
        results,
        via: "VoteHub",
      });
    }
    out[party] = sortPolls(pickVariants(out[party]));
  }
  return out;
}

// ---------------------------------------------------------------------------
// PollCheck
// ---------------------------------------------------------------------------

export function pollcheckPlausible(index) {
  return Array.isArray(index?.pairings) && index.pairings.some((p) => p?.slug && p.rep?.name && p.dem?.name);
}

/**
 * PollCheck head-to-heads -> [{ key, label, candidates, polls }] with via "PollCheck". `pairs` maps a pairing slug
 * to its JSON (missing slugs are skipped). Rows without a source URL, or excluded by PollCheck, are skipped.
 * `book` maps names onto Wikipedia's; `shorts` maps a canonical name to the short name Wikipedia's keys use.
 */
export function pollcheckMatchups(index, pairs, { book, shorts = new Map(), known = new Set() }) {
  const out = [];
  for (const pairing of Array.isArray(index?.pairings) ? index.pairings : []) {
    if (!pairing?.slug || !pairing.rep?.name || !pairing.dem?.name) continue;
    const data = pairs.get(pairing.slug);
    if (!data || !Array.isArray(data.polls)) continue;
    const cand = (side, party) => {
      const name = book.resolve(side.name);
      return { name, short: shorts.get(name) ?? (side.short ? String(side.short).trim() : shortName(name)), party };
    };
    const candidates = [cand(pairing.rep, "R"), cand(pairing.dem, "D")];
    const key = matchupKey(candidates);
    const polls = [];
    for (const row of data.polls) {
      const url = httpUrl(row?.source);
      if (!url || row.excluded) continue;
      if (!isIso(row.end)) continue;
      const rep = Number(row.rep);
      const dem = Number(row.dem);
      if (row.rep == null || row.dem == null || !Number.isFinite(rep) || !Number.isFinite(dem)) continue;
      const start = isIso(row.start) && row.start <= row.end ? row.start : row.end;
      const pollster = pollsterLabel(row.pollster, row.sponsor ? [row.sponsor] : [], known);
      if (!pollster) continue;
      const und = Number(row.undecided);
      polls.push({
        id: `${pollster}|${row.end}|${key}|US`,
        pollster,
        url,
        start,
        end: row.end,
        sample: Number.isInteger(row.sample) && row.sample > 0 ? row.sample : null,
        population: POPULATIONS[String(row.population ?? "").toLowerCase()] ?? null,
        results: [
          { name: candidates[0].name, party: "R", pct: round1(rep) },
          { name: candidates[1].name, party: "D", pct: round1(dem) },
        ],
        undecided: row.undecided != null && Number.isFinite(und) ? round1(und) : null,
        via: "PollCheck",
      });
    }
    const existing = out.find((m) => m.key === key);
    if (existing) existing.polls.push(...polls);
    else out.push({ key, label: `${candidates[0].name} vs. ${candidates[1].name}`, candidates, polls });
  }
  for (const m of out) m.polls = sortPolls(pickVariants(m.polls));
  return out;
}

// ---------------------------------------------------------------------------
// Wikipedia candidate sections
// ---------------------------------------------------------------------------

/** Status for a heading under "Candidates", or null for sections that are skipped (speculated, declined, ...). */
export function candidateStatus(title) {
  const t = title.toLowerCase();
  if (/declin|speculat|potential|withdr|suspend|eliminat|defeated|not running|publicly expressed no/.test(t)) return null;
  if (/exploratory/.test(t)) return "exploratory";
  if (/unclear/.test(t)) return "unclear";
  if (/interest/.test(t)) return "interest";
  if (/declared|running|announced|major candidates|other candidates/.test(t)) return "declared";
  return null;
}

const MONTH = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

/** "May 26, 2026" (or an ISO date) somewhere in the text -> "2026-05-26", else null. */
export function isoFromText(text) {
  const iso = String(text ?? "").match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const m = String(text ?? "").match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/i);
  let y, mo, d;
  if (m) [y, mo, d] = [Number(m[3]), MONTH[m[1].toLowerCase()], Number(m[2])];
  else if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return null;
  const s = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIso(s) && new Date(s + "T00:00:00Z").getUTCDate() === d ? s : null;
}

const linkName = (page, label) => (label ?? page.replace(/\s*\([^)]*\)\s*$/, "")).trim();

/** The bold linked name in a cell or gallery caption ('''[[Page|Label]]'''), else null. */
function boldName(raw) {
  const m = raw.match(/'''\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*'''/);
  return m ? plainText(linkName(m[1], m[2])) : null;
}

/**
 * Candidates listed in a "2028 ... presidential primaries" article: [{ name, status, announced, role }].
 * Reads the status sections under "Candidates" (declared, exploratory committee, status unclear, expressed
 * interest; speculated and declined are skipped): their tables, gallery captions and per-person subheadings.
 * Commented-out entries are ignored.
 */
export function parseCandidateSections(wikitext) {
  const text = String(wikitext ?? "").replace(/<!--[\s\S]*?-->/g, "");
  const hs = headings(text);
  const top = hs.find((h) => /^(declared |major )?candidates$/i.test(h.title));
  if (!top) return [];
  const out = [];
  const add = (name, status, announced = null, role = null) => {
    if (!name || /[{}[\]|<>]/.test(name)) return;
    const k = nameKey(name);
    const cur = out.find((c) => nameKey(c.name) === k);
    if (cur) {
      if (cur.status === status) {
        cur.announced ??= announced;
        cur.role ??= role;
      }
      return;
    }
    out.push({ name, status, announced, role });
  };
  for (const sec of hs.filter((h) => h.level === top.level + 1 && h.start > top.start && h.start < top.end)) {
    const status = candidateStatus(sec.title);
    if (!status) continue;
    const body = text.slice(sec.start, sec.end);
    // Tables: Candidate | Born | Most recent position / Experience | Home state | Campaign announced | ...
    for (const table of parseTables(body)) {
      const g = grid(table.rows);
      let nHeader = 0;
      while (nHeader < g.length && g[nHeader].every((c) => c?.header)) nHeader += 1;
      if (!nHeader) continue;
      const head = g[0].map((c) => c?.text ?? "");
      const col = (re) => head.findIndex((h) => re.test(h));
      const cName = col(/candidate|name/i);
      const cRole = col(/position|experience|office|occupation/i);
      const cAnn = col(/announced/i);
      if (cName < 0) continue;
      for (let r = nHeader; r < g.length; r++) {
        const row = g[r];
        const cell = row?.[cName];
        if (!cell || cell.header) continue;
        const name = boldName(cell.raw) ?? plainText(cell.raw.replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")).trim();
        const role = cRole >= 0 && row[cRole] ? row[cRole].text.replace(/\s+/g, " ").trim() || null : null;
        const announced = cAnn >= 0 && row[cAnn] ? isoFromText(row[cAnn].raw) ?? isoFromText(row[cAnn].text) : null;
        add(name, status, announced, role);
      }
    }
    // Gallery captions: {{center|Role<br>'''[[Name]]'''<br>from [[State]]<br>(years)}}
    for (const line of body.split("\n")) {
      const i = line.indexOf("'''[[");
      if (i < 0 || !/\{\{\s*center\s*\|/i.test(line)) continue;
      const startAt = line.search(/\{\{\s*center\s*\|/i);
      const caption = line.slice(startAt).replace(/^\{\{\s*center\s*\|/i, "");
      const parts = caption.split(/<br\s*\/?\s*>/i);
      const at = parts.findIndex((p) => /'''\s*\[\[/.test(p));
      if (at < 0) continue;
      const name = boldName(parts[at]);
      const before = plainText(parts.slice(0, at).join(" ")).replace(/\s+/g, " ").trim();
      const after = plainText(parts[at + 1] ?? "").replace(/\}\}.*$/, "").replace(/\s+/g, " ").trim();
      const role = [before, /^(of|from)\s/i.test(after) ? after : ""].filter(Boolean).join(" ") || null;
      add(name, status, null, role);
    }
    // One subheading per person.
    for (const h of hs.filter((x) => x.level > sec.level && x.start > sec.start && x.start < sec.end)) add(h.title.trim(), status);
  }
  return out;
}

// ---------------------------------------------------------------------------
// FEC
// ---------------------------------------------------------------------------

const FEC_TITLES = /^(mr|mrs|ms|dr|hon|rev|prof)$/;

/** "GREANEY, DANIEL JOHN" / "POPE SR, WAYNE ANTHONY" / "CORDOVA, VINCENT DEAN MR. JR" -> { first, last, suffix }. */
export function parseFecName(name) {
  const [lastRaw = "", restRaw = ""] = String(name ?? "").split(/,(.*)/s);
  const clean = (s) => s.toLowerCase().replace(/\./g, "").replace(/-/g, " ").split(/\s+/).filter(Boolean);
  const last = clean(lastRaw);
  const rest = clean(restRaw).filter((t) => !FEC_TITLES.test(t));
  let suffix = "";
  if (last.length > 1 && SUFFIX.test(last[last.length - 1])) suffix = last.pop();
  const sfx = rest.findIndex((t) => SUFFIX.test(t));
  if (sfx >= 0) suffix ||= rest.splice(sfx, 1)[0];
  return { first: rest[0] ?? "", last: last.join(" "), suffix };
}

const FEC_PARTY = { REP: "R", DEM: "D" };

/**
 * FEC filing for each candidate ({ name, party }), matched by surname, compatible first name and party; the filing
 * with the most receipts wins. Returns Map name -> { fecId, receipts }. Rows without receipts (the /candidates/
 * search) give receipts null.
 */
export function matchFec(candidates, rows) {
  const out = new Map();
  for (const c of candidates) {
    const p = nameParts(c.name);
    const hits = (rows ?? []).filter((r) => {
      if (FEC_PARTY[r?.party] !== c.party || !r.candidate_id) return false;
      const f = parseFecName(r.name);
      return lastCompatible(f.last, p.last, false) && f.first && firstCompatible(f.first, p.first) && (!p.suffix || !f.suffix || p.suffix === f.suffix);
    });
    if (!hits.length) continue;
    hits.sort((a, b) => (Number(b.receipts) || 0) - (Number(a.receipts) || 0));
    const h = hits[0];
    out.set(c.name, { fecId: h.candidate_id, receipts: Number.isFinite(Number(h.receipts)) && h.receipts != null ? Math.round(Number(h.receipts) * 100) / 100 : null });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Adding the outside sources to Wikipedia's data, with fail-soft carry-over
// ---------------------------------------------------------------------------

/** An outside source whose merged poll count falls by more than this fraction (against what carrying its previous
 *  polls over would give) is treated as failed; only when that would leave at least SOURCE_DROP_MIN polls. */
export const SOURCE_MAX_DROP = 0.5;
export const SOURCE_DROP_MIN = 6;

const settledWhy = (settled) => (settled?.status === "rejected" ? String(settled.reason?.message ?? settled.reason) : "nothing plausible returned");
const viaCount = (list, via) => list.filter((p) => p.via === via).length;
const allGeneral = (matchups) => matchups.flatMap((m) => [...m.national, ...Object.values(m.states).flat()]);

/**
 * Adds VoteHub, PollCheck, the candidate sections and FEC filings to Wikipedia's parsed (or kept) data. Every
 * outside source fails soft: an error, an implausible response, a response with no usable polls, an exception while
 * reading it, or a fall of more than SOURCE_MAX_DROP in its polls (unless `force`) carries its previous polls (or
 * FEC ids) over from `previous`, and its status says ok: false, kept: <whether anything was carried over>.
 *
 *   matchups, primaries   Wikipedia's data (not mutated)
 *   previous              the previous polls file, or null
 *   ext                   Promise.allSettled results { votehub, pollcheck: { index, pairs, failed }, fecTotals }
 *   candidatePages        { D, R } wikitext of the "2028 ... presidential primaries" articles (or undefined)
 *   loadFecSearch(names)  async; the FEC /candidates/ search rows for those names (may throw)
 *
 * Returns { matchups, primaries, candidates, candKept, status: [VoteHub, PollCheck, FEC], stats, fecRaw }.
 */
export async function applyOutsideSources({ matchups, primaries, previous = null, ext, candidatePages = {}, loadFecSearch = async () => [], cutoff = "0000-00-00", cap = Infinity, force = false, warn = console.warn }) {
  const status = [];
  const known = new Set([...allGeneral(matchups), ...primaries.D, ...primaries.R].map((p) => p.pollster));
  const matchupNames = matchups.flatMap((m) => m.candidates.map((c) => c.name));
  const primaryNames = (party) => [...new Set(primaries[party].flatMap((p) => p.results.map((r) => r.name)))];
  const books = { D: nameBook([...primaryNames("D"), ...matchupNames]), R: nameBook([...primaryNames("R"), ...matchupNames]) };
  const generalBook = nameBook([...matchupNames, ...primaryNames("R"), ...primaryNames("D")]);
  const shorts = new Map(matchups.flatMap((m) => m.candidates.map((c) => [c.name, c.short])));
  const dropProblem = (fresh, carried) =>
    !force && carried >= SOURCE_DROP_MIN && fresh < carried * (1 - SOURCE_MAX_DROP) ? `polls fell from ${carried} to ${fresh} (more than ${SOURCE_MAX_DROP * 100}%)` : null;
  const statusOf = (name, ok, polls, kept, note) => ({ name, ok, polls, kept, ...(note ? { note } : {}) });

  // VoteHub primary polls.
  const vhSkipped = [];
  const mergeVh = (src) => {
    const out = { D: primaries.D, R: primaries.R };
    const stats = {};
    for (const party of ["D", "R"]) {
      const r = mergePrimaries(primaries[party], src[party], { cutoff, cap });
      stats[party] = { offered: src[party].length, added: r.added.length, dupes: r.dupes.length };
      out[party] = r.polls;
    }
    return { primaries: out, stats, count: viaCount(out.D, "VoteHub") + viaCount(out.R, "VoteHub") };
  };
  const vhCarry = () => {
    const c = carriedPrimaries(previous, "VoteHub");
    for (const party of ["D", "R"]) c[party] = c[party].map((p) => ({ ...p, results: p.results.map((r) => ({ ...r, name: books[party].resolve(r.name) })) }));
    return c;
  };
  let vh = null;
  let vhFail = null;
  try {
    if (ext.votehub?.status !== "fulfilled" || !votehubPlausible(ext.votehub.value)) vhFail = settledWhy(ext.votehub);
    else {
      const fresh = votehubPrimaries(ext.votehub.value, { books, known, cutoff, skipped: vhSkipped });
      if (!fresh.D.length && !fresh.R.length) vhFail = "no usable polls parsed";
      else {
        const r = mergeVh(fresh);
        vhFail = dropProblem(r.count, mergeVh(vhCarry()).count);
        if (!vhFail) vh = { ...r, status: statusOf("VoteHub", true, r.count, false) };
      }
    }
  } catch (e) {
    vhFail = `could not read the response (${e.message})`;
  }
  for (const line of vhSkipped) warn(`note: VoteHub ${line}`);
  if (!vh) {
    let carried = { D: [], R: [] };
    try {
      carried = vhCarry();
    } catch (e) {
      warn(`WARNING: VoteHub: could not carry the previous polls over (${e.message})`);
    }
    const n = carried.D.length + carried.R.length;
    warn(`WARNING: VoteHub failed (${vhFail}); ${n ? "keeping its polls from the previous file" : "no previous polls to keep"}`);
    let r;
    try {
      r = mergeVh(carried);
    } catch (e) {
      warn(`WARNING: VoteHub: the previous polls could not be merged (${e.message}); dropping them`);
      r = mergeVh({ D: [], R: [] });
    }
    vh = { ...r, status: statusOf("VoteHub", false, r.count, r.count > 0, vhFail) };
  }
  status.push(vh.status);
  const outPrimaries = vh.primaries;

  // PollCheck head-to-heads.
  const mergePc = (src) => {
    const g = mergeGeneral(matchups, src);
    return { g, offered: src.reduce((s, m) => s + m.polls.length, 0), count: viaCount(allGeneral(g.matchups), "PollCheck") };
  };
  const pcCarry = (keys = null) => {
    try {
      return carriedGeneral(previous, "PollCheck", keys);
    } catch (e) {
      warn(`WARNING: PollCheck: could not carry the previous polls over (${e.message})`);
      return [];
    }
  };
  let pc = null;
  let pcFail = null;
  const pcv = ext.pollcheck?.status === "fulfilled" ? ext.pollcheck.value : null;
  try {
    if (!pcv) pcFail = settledWhy(ext.pollcheck);
    else if (!pollcheckPlausible(pcv.index)) pcFail = "nothing plausible returned";
    else if (!pcv.pairs?.size) pcFail = "no matchup files returned";
    else {
      const { index, pairs } = pcv;
      const failed = pcv.failed ?? [];
      const fresh = pollcheckMatchups(index, pairs, { book: generalBook, shorts, known });
      if (!fresh.some((m) => m.polls.length)) pcFail = "no usable polls parsed";
      else {
        let partial = [];
        let note = null;
        if (failed.length) {
          // Keys of the pairings that failed, built the same way, to carry their polls over.
          const failedIndex = { pairings: index.pairings.filter((p) => failed.includes(p?.slug)) };
          const keys = pollcheckMatchups(failedIndex, new Map(failed.map((slug) => [slug, { polls: [] }])), { book: generalBook, shorts, known }).map((m) => m.key);
          partial = pcCarry(keys);
          note = `${failed.length} of ${index.pairings.length} matchup files failed; ${partial.length ? "their polls were kept from the previous file" : "no previous polls to keep for them"}`;
          warn(`WARNING: PollCheck: ${note}`);
        }
        const r = mergePc([...fresh, ...partial]);
        pcFail = dropProblem(r.count, mergePc(pcCarry()).count);
        if (!pcFail) {
          const keptN = partial.reduce((s, m) => s + m.polls.length, 0);
          pc = { ...r, status: statusOf("PollCheck", true, r.count, keptN > 0, note) };
        }
      }
    }
  } catch (e) {
    pcFail = `could not read the response (${e.message})`;
  }
  if (!pc) {
    const carried = pcCarry();
    warn(`WARNING: PollCheck failed (${pcFail}); ${carried.length ? "keeping its polls from the previous file" : "no previous polls to keep"}`);
    let r;
    try {
      r = mergePc(carried);
    } catch (e) {
      warn(`WARNING: PollCheck: the previous polls could not be merged (${e.message}); dropping them`);
      r = mergePc([]);
    }
    pc = { ...r, status: statusOf("PollCheck", false, r.count, r.count > 0, pcFail) };
  }
  status.push(pc.status);

  // Candidates (Wikipedia candidate sections), with FEC filings.
  const candidates = { D: [], R: [] };
  const candKept = [];
  for (const party of ["D", "R"]) {
    const text = candidatePages[party];
    let list = [];
    try {
      list = text ? parseCandidateSections(text) : [];
    } catch (e) {
      warn(`WARNING: could not parse the ${party} candidate sections (${e.message})`);
    }
    if (list.length) candidates[party] = list.map((c) => ({ name: c.name, status: c.status, announced: c.announced, role: c.role, fecId: null, receipts: null }));
    else {
      warn(`WARNING: no ${party} candidates read from the ${party} primaries article; keeping the previous list`);
      candidates[party] = (Array.isArray(previous?.candidates?.[party]) ? previous.candidates[party] : []).map((c) => ({ ...c }));
      candKept.push(party);
    }
  }
  const fecTargets = ["D", "R"].flatMap((party) => candidates[party].filter((c) => c.status !== "interest").map((c) => ({ name: c.name, party, ref: c })));
  const prevFec = (c) => {
    const list = (Array.isArray(previous?.candidates?.[c.party]) ? previous.candidates[c.party] : []).filter((p) => p?.fecId && p.name);
    const name = matchName(c.name, list.map((p) => p.name));
    return name ? list.find((p) => p.name === name) : null;
  };
  /** Copies previous FEC ids onto `list` (receipts refreshed from `totals` when listed there); returns how many. */
  const carryFec = (list, totals = []) => {
    let n = 0;
    for (const c of list) {
      const prev = prevFec(c);
      if (!prev) continue;
      const t = totals.find((r) => r?.candidate_id === prev.fecId);
      const fresh = t && Number.isFinite(Number(t.receipts)) && t.receipts != null ? Math.round(Number(t.receipts) * 100) / 100 : null;
      Object.assign(c.ref, { fecId: prev.fecId, receipts: fresh ?? prev.receipts ?? null });
      n += 1;
    }
    return n;
  };
  let fecStatus = null;
  let fecRaw = null;
  let fecFail = settledWhy(ext.fecTotals);
  if (ext.fecTotals?.status === "fulfilled" && Array.isArray(ext.fecTotals.value)) {
    try {
      const totals = ext.fecTotals.value;
      const found = matchFec(fecTargets, totals);
      const missing = fecTargets.filter((c) => !found.has(c.name));
      let search = null;
      let searchFail = null;
      if (missing.length) {
        try {
          search = await loadFecSearch(missing.map((c) => c.name));
          for (const [name, v] of matchFec(missing, search)) {
            const t = totals.find((r) => r?.candidate_id === v.fecId);
            found.set(name, { fecId: v.fecId, receipts: t && Number.isFinite(Number(t.receipts)) ? Math.round(Number(t.receipts) * 100) / 100 : null });
          }
        } catch (e) {
          searchFail = `name search failed (${e.message})`;
          warn(`WARNING: FEC ${searchFail}`);
        }
      }
      fecRaw = { totals, search };
      for (const c of fecTargets) {
        const v = found.get(c.name);
        if (v) Object.assign(c.ref, v);
      }
      // The search covers candidates without a committee in the totals; when it fails, keep their previous ids.
      const carried = searchFail ? carryFec(missing.filter((c) => !found.has(c.name)), totals) : 0;
      const note = [`matched ${found.size + carried} of ${fecTargets.length} declared, exploratory or status-unclear candidates`, searchFail, carried ? `${carried} kept from the previous file` : null].filter(Boolean).join("; ");
      fecStatus = statusOf("FEC", !searchFail, 0, carried > 0, note);
    } catch (e) {
      fecFail = `could not read the response (${e.message})`;
      for (const c of fecTargets) Object.assign(c.ref, { fecId: null, receipts: null });
    }
  } else if (ext.fecTotals?.status === "fulfilled") fecFail = "no results";
  if (!fecStatus) {
    const carried = carryFec(fecTargets);
    warn(`WARNING: FEC failed (${fecFail}); ${carried ? `keeping ${carried} filings from the previous file` : "no previous filings to keep"}`);
    fecStatus = statusOf("FEC", false, 0, carried > 0, fecFail);
  }
  status.push(fecStatus);

  return {
    matchups: pc.g.matchups,
    primaries: outPrimaries,
    candidates,
    candKept,
    status,
    stats: {
      votehub: vh.stats,
      pollcheck: { offered: pc.offered, added: pc.g.added.length, dupes: pc.g.dupes.length, newMatchups: pc.g.newMatchups },
    },
    fecRaw,
  };
}

// ---------------------------------------------------------------------------
// Fetchers (plain fetch, shared User-Agent, timeout, no retries)
// ---------------------------------------------------------------------------

const redact = (url) => url.replace(/api_key=[^&]+/, "api_key=…");

/** GET url as JSON, once. `signal` (optional) is an outer deadline on top of the per-request timeout. */
export async function getJsonOnce(url, timeoutMs = 30_000, signal = null) {
  let res;
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
  } catch (e) {
    throw new Error(`${e.name === "TimeoutError" ? "timed out" : e.message} (${redact(url)})`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} (${redact(url)})`);
  try {
    return await res.json();
  } catch {
    throw new Error(`not JSON (${redact(url)})`);
  }
}

export async function fetchVoteHub() {
  return getJsonOnce(VOTEHUB_URL, 45_000);
}

/** Most PollCheck pairing files fetched per run, and the time limits for the whole fetch and for one file. */
export const POLLCHECK_MAX_PAIRINGS = 60;
export const POLLCHECK_DEADLINE_MS = 90_000;
export const POLLCHECK_FILE_TIMEOUT_MS = 15_000;

/**
 * PollCheck index plus its pairing files: { index, pairs: Map slug -> json, failed: [slug] }. At most
 * POLLCHECK_MAX_PAIRINGS files, 3 at a time, within POLLCHECK_DEADLINE_MS overall: files not fetched by then (and
 * pairings past the cap) are listed in `failed`, so the caller carries their polls over.
 */
export async function fetchPollCheck({ deadlineMs = POLLCHECK_DEADLINE_MS, fileTimeoutMs = POLLCHECK_FILE_TIMEOUT_MS, maxPairings = POLLCHECK_MAX_PAIRINGS } = {}) {
  const deadline = AbortSignal.timeout(deadlineMs);
  const index = await getJsonOnce(POLLCHECK_BASE + "index.json", fileTimeoutMs, deadline);
  if (!pollcheckPlausible(index)) throw new Error("index has no pairings");
  const pairs = new Map();
  const failed = [];
  const slugs = index.pairings.map((p) => p?.slug).filter((s) => typeof s === "string" && /^[a-z0-9-]+$/.test(s));
  failed.push(...slugs.slice(maxPairings));
  await runQueue(
    slugs.slice(0, maxPairings).map((slug) => async () => {
      if (deadline.aborted) {
        failed.push(slug);
        return;
      }
      try {
        pairs.set(slug, await getJsonOnce(`${POLLCHECK_BASE}${slug}.json`, fileTimeoutMs, deadline));
      } catch {
        failed.push(slug);
      }
    }),
    3,
  );
  return { index, pairs, failed };
}

export async function fetchFecTotals() {
  const j = await getJsonOnce(FEC_TOTALS_URL);
  if (!Array.isArray(j?.results)) throw new Error("no results");
  return j.results;
}

/** One /candidates/ search for several names (q is repeatable; results match any). */
export async function fetchFecSearch(names) {
  if (!names.length) return [];
  const j = await getJsonOnce(FEC_SEARCH_URL + names.map((n) => "&q=" + encodeURIComponent(n)).join(""));
  if (!Array.isArray(j?.results)) throw new Error("no results");
  return j.results;
}
