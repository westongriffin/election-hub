// 2028 extras: approval/favorability polls, prediction markets, the primary calendar and delegate counts, and the
// 2028 Senate/governor/House seat list with baselines. Writes (contract: src/lib/datafiles.ts):
//
//   public/data/approval.json         ApprovalFile    VoteHub API (CC BY 4.0) + Wikipedia "Opinion polling on the second
//                                                     Trump presidency" (CC BY-SA 4.0), deduplicated
//   public/data/markets.json          MarketsFile     Polymarket gamma + CLOB price history, PredictIt bulk + chart data
//                                                     (no Kalshi: its developer agreement forbids display)
//   public/data/primaries-2028.json   Primaries2028   DNC RBC report (Aug 2026) Appendix B; RNC Rule 14 estimate from repo
//                                                     data; Wikipedia 2028 calendars for dates; 2024 calendars as reference
//   public/data/downballot-2028.json  Downballot2028  Wikipedia 2028 Senate/governor pages for the seat list and
//                                                     incumbents; margins from src/data/elections.json and public/live/2026.json
//
// Run:   node scripts/fetch-2028-extras.mjs                     (all four)
//        node scripts/fetch-2028-extras.mjs approval markets    (some)
//        node scripts/fetch-2028-extras.mjs --offline           (reuse data/raw/2028/ responses, no network)
//
// Raw responses are kept under data/raw/2028/ (git-ignored). Each section is independent: when one fails, its previous
// output file is left untouched and the others still run. Exit code is 0 unless --strict is given and a section failed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTables, grid, headings, headingChain } from "./wikitable.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = join(ROOT, "data/raw/2028");
const OUT = join(ROOT, "public/data");
const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";
const args = process.argv.slice(2);
const OFFLINE = args.includes("--offline");
const STRICT = args.includes("--strict");
const wanted = args.filter((a) => !a.startsWith("--"));
const ALL = ["approval", "markets", "primaries", "downballot"];
const sections = wanted.length ? wanted : ALL;
mkdirSync(RAW, { recursive: true });
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = new Date().toISOString();
// Calendar day in Central time (the site's reference zone), used to stamp today's market prices.
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r3 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const writeOut = (name, obj) => {
  const s = JSON.stringify(obj);
  writeFileSync(join(OUT, name), s + "\n");
  console.log(`wrote public/data/${name} (${(s.length / 1024).toFixed(1)} KB)`);
};

// ---------------------------------------------------------------------------
// Polite fetching: per-host spacing, retries with backoff, Retry-After honoured, raw copy saved
// ---------------------------------------------------------------------------
const HOST_GAP = {
  "en.wikipedia.org": 1500,
  "api.votehub.com": 1500,
  "gamma-api.polymarket.com": 300,
  "clob.polymarket.com": 300,
  "www.predictit.org": 13_000, // PredictIt allows 5 requests a minute
};
const lastHit = new Map();
async function pace(host) {
  const gap = HOST_GAP[host] ?? 1000;
  const wait = gap - (Date.now() - (lastHit.get(host) ?? 0));
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}
function retryAfterMs(h) {
  if (!h) return 0;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 120_000) : 0;
}
/** GET JSON; saves the body to data/raw/2028/<rawName>. Offline mode reads that file instead. */
async function getJson(url, rawName, attempts = 4) {
  const rawPath = join(RAW, rawName);
  if (OFFLINE) {
    if (!existsSync(rawPath)) throw new Error(`offline: no ${rawName}`);
    return JSON.parse(readFileSync(rawPath, "utf8"));
  }
  const host = new URL(url).host;
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    await pace(host);
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(45_000) });
      if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`${res.status} ${url}`), { wait: retryAfterMs(res.headers.get("retry-after")) });
      if (!res.ok) throw Object.assign(new Error(`${res.status} ${url}`), { fatal: true });
      const text = await res.text();
      const json = JSON.parse(text);
      writeFileSync(rawPath, text);
      return json;
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      if (i < attempts - 1) await sleep(Math.max(e.wait ?? 0, 2000 * 2 ** i));
    }
  }
  throw lastErr;
}
async function wikiPage(title) {
  const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext&format=json&formatversion=2&redirects=1`;
  const j = await getJson(url, `wiki-${title.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
  const t = j?.parse?.wikitext;
  if (typeof t !== "string" || t.length < 500) throw new Error(`wikipedia: no wikitext for ${title}`);
  return t;
}
const wikiUrl = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------
const STATE_LIST = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
  ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"],
  ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"],
  ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"],
  ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];
const TERRITORIES = [["AS", "American Samoa"], ["GU", "Guam"], ["MP", "Northern Mariana Islands"], ["PR", "Puerto Rico"], ["VI", "Virgin Islands"]];
const STATES50 = STATE_LIST.filter(([c]) => c !== "DC").map(([c]) => c);
const NAME_TO_CODE = Object.fromEntries([...STATE_LIST, ...TERRITORIES].map(([c, n]) => [n.toLowerCase(), c]));
Object.assign(NAME_TO_CODE, {
  "washington, d.c.": "DC", "washington dc": "DC", "d.c.": "DC", "northern marianas": "MP", "u.s. virgin islands": "VI",
  "us virgin islands": "VI", "democrats abroad": "DA", "guam": "GU",
});
/** State/territory code from a contest label such as "Iowa caucuses" or "District of Columbia primary". */
function codeFromContest(label) {
  const s = String(label).toLowerCase().replace(/\(.*?\)/g, "").replace(/\b(presidential\s+)?(primary|primaries|caucus|caucuses|convention|party-run|firehouse)\b/g, "").replace(/\s+/g, " ").trim();
  return NAME_TO_CODE[s] ?? null;
}
const contestType = (label) => (/caucus/i.test(label) ? "caucus" : /primary/i.test(label) ? "primary" : "unknown");

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Parse a Wikipedia date or range ("November 16–21", "May 29–June 1, 2026", "Dec 28, 2025 – Jan 2, 2026"). */
export function parseDateRange(text, defaultYear) {
  const t = String(text).replace(/[–—−]/g, "-").replace(/&nbsp;| /g, " ").replace(/\s+/g, " ").trim();
  const parts = t.split(/\s*-\s*/);
  if (parts.length > 2) return null;
  const one = (s, inheritMonth) => {
    let m = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
    if (m) {
      const mo = MONTHS[m[1].toLowerCase().slice(0, m[1].toLowerCase().startsWith("sept") ? 4 : 3)];
      return mo ? { m: mo, d: +m[2], y: m[3] ? +m[3] : null } : null;
    }
    m = s.match(/^(\d{1,2})(?:,?\s+(\d{4}))?$/);
    if (m && inheritMonth) return { m: inheritMonth, d: +m[1], y: m[2] ? +m[2] : null };
    m = s.match(/^(\d{1,2})\s+([A-Za-z]+)(?:,?\s+(\d{4}))?$/); // "16 November 2026"
    if (m) {
      const mo = MONTHS[m[2].toLowerCase().slice(0, 3)];
      return mo ? { m: mo, d: +m[1], y: m[3] ? +m[3] : null } : null;
    }
    return null;
  };
  const a = one(parts[0]);
  if (!a) return null;
  const b = parts.length === 2 ? one(parts[1], a.m) : { ...a };
  if (!b) return null;
  const endY = b.y ?? a.y ?? defaultYear;
  if (!endY) return null;
  const startY = a.y ?? (a.m > b.m ? endY - 1 : endY);
  const start = iso(startY, a.m, a.d), end = iso(endY, b.m, b.d);
  if (start > end) return null;
  return { start, end };
}

// ---------------------------------------------------------------------------
// (a) Approval and favorability
// ---------------------------------------------------------------------------
const VOTEHUB_LICENCE = { licence: "CC BY 4.0", licenceUrl: "https://creativecommons.org/licenses/by/4.0/" };
const WIKI_LICENCE = { licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };
const TRUMP_PAGE = "Opinion polling on the second Trump presidency";
const POP = { rv: "RV", lv: "LV", a: "A" };

function votehubPolls(raw, kind) {
  const [yesLabel, noLabel] = kind === "approval" ? ["Approve", "Disapprove"] : ["Favorable", "Unfavorable"];
  const out = new Map(); // subject -> polls
  let dropped = 0;
  for (const p of Array.isArray(raw) ? raw : []) {
    const yes = (p.answers ?? []).filter((a) => a.choice === yesLabel);
    const no = (p.answers ?? []).filter((a) => a.choice === noLabel);
    if (yes.length !== 1 || no.length !== 1 || !p.subject || !p.end_date) {
      dropped++;
      continue;
    }
    const sponsors = (p.sponsors ?? []).filter(Boolean);
    // A few source rows have the start after the end; order the pair so start <= end.
    const [start, end] = [p.start_date ?? p.end_date, p.end_date].sort();
    const poll = {
      pollster: sponsors.length ? `${p.pollster} (${sponsors.join(", ")})` : p.pollster,
      start,
      end,
      sample: Number.isFinite(p.sample_size) && p.sample_size > 0 ? p.sample_size : null,
      population: POP[p.population] ?? null,
      yes: +yes[0].pct,
      no: +no[0].pct,
      url: p.url || null,
      via: "VoteHub",
    };
    if (p.partisan === "DEM" || p.partisan === "REP") poll.partisan = p.partisan === "DEM" ? "D" : "R";
    if (!out.has(p.subject)) out.set(p.subject, []);
    out.get(p.subject).push(poll);
  }
  return { bySubject: out, dropped };
}

/** Approval/favorability tables from the Wikipedia page, national only (statewide, issue and demographic tables skipped). */
function wikipediaApproval(text) {
  const hs = headings(text);
  const out = new Map(); // "subject|kind" -> polls
  for (const tb of parseTables(text)) {
    const chain = headingChain(hs, tb.start).map((h) => h.title);
    const top = chain[0] ?? "";
    let subject = null;
    if (/^Nationwide job approval/i.test(top)) subject = "Donald Trump";
    else if (/^Support for Trump cabinet/i.test(top) && chain[1]) {
      subject = /^Trump's cabinet/i.test(chain[1]) ? "Trump's cabinet" : chain[1].split(",")[0].trim();
    }
    if (!subject) continue;
    if (chain.some((c) => /aggregate|transition/i.test(c))) continue;
    const g = grid(tb.rows);
    if (!g.length) continue;
    const head = g[0].map((c) => (c?.header ? c.text : ""));
    if (head.some((h) => /aggregator/i.test(h))) continue;
    const col = (re) => head.findIndex((h) => re.test(h));
    const ci = { src: col(/poll source|pollster/i), date: col(/date/i), sample: col(/sample/i), yes: col(/^(approve|favou?rable)/i), no: col(/^(disapprove|unfavou?rable)/i) };
    if (ci.src < 0 || ci.date < 0 || ci.yes < 0 || ci.no < 0) continue;
    const kind = chain.some((c) => /^favou?rability/i.test(c)) ? "favorability" : chain.some((c) => /^approval/i.test(c)) ? "approval" : /^favou?rable/i.test(head[ci.yes]) ? "favorability" : "approval";
    const yearHeading = [...chain].reverse().map((c) => c.match(/\b(20\d\d)\b/)).find(Boolean);
    const defaultYear = yearHeading ? +yearHeading[1] : null;
    const key = `${subject}|${kind}`;
    for (const row of g.slice(1)) {
      if (!row[ci.src] || row[ci.src].header) continue;
      const pct = (c) => {
        const m = String(c?.text ?? "").match(/(\d+(?:\.\d+)?)\s*%?/);
        return m ? +m[1] : null;
      };
      const yes = pct(row[ci.yes]), no = pct(row[ci.no]);
      if (yes == null || no == null || yes + no > 101 || yes + no < 20) continue;
      const dates = parseDateRange(row[ci.date]?.text ?? "", defaultYear);
      if (!dates) continue;
      const srcCell = row[ci.src];
      const pollster = srcCell.text.replace(/\s+/g, " ").trim();
      if (!pollster) continue;
      const urlM = String(srcCell.src ?? srcCell.raw ?? "").match(/https?:\/\/[^\s\]|<>"]+/) ?? String((srcCell.refs ?? []).join(" ")).match(/https?:\/\/[^\s\]|<>"]+/);
      const sm = String(row[ci.sample]?.text ?? "").replace(/\t/g, " ").match(/([\d,]+)\s*(RV|LV|A|V)?\b/);
      const sample = sm ? Number(sm[1].replace(/,/g, "")) || null : null;
      const population = sm?.[2] && sm[2] !== "V" ? sm[2] : null;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push({ pollster, start: dates.start, end: dates.end, sample, population, yes, no, url: urlM ? urlM[0] : null, via: "Wikipedia" });
    }
  }
  return out;
}

/** Tokens for matching a pollster across sources ("The Economist/YouGov" ~ "YouGov (The Economist)"). */
function pollsterTokens(name) {
  return new Set(
    String(name).toLowerCase().replace(/&/g, " and ").replace(/[()/,.+-]/g, " ").split(/\s+/)
      .filter((w) => w && !["the", "and", "for", "of", "poll", "polling", "research", "university", "college", "inc", "llc", "group", "news", "institute", "center"].includes(w)),
  );
}
const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
function samePoll(a, b) {
  if (dayDiff(a.end, b.end) > 1 || Math.abs(a.yes - b.yes) > 1.01 || Math.abs(a.no - b.no) > 1.01) return false;
  // Different populations (A vs RV) of one poll are separate rows, unless the numbers are identical (a label mismatch).
  if (a.population && b.population && a.population !== b.population && !(a.yes === b.yes && a.no === b.no)) return false;
  const ta = pollsterTokens(a.pollster), tb = pollsterTokens(b.pollster);
  for (const t of ta) if (tb.has(t)) return true;
  return false;
}

async function buildApproval() {
  const series = new Map(); // "subject|kind" -> polls
  const sources = [];
  const notes = [];
  let vhOk = 0;
  for (const kind of ["approval", "favorability"]) {
    try {
      const raw = await getJson(`https://api.votehub.com/polls?poll_type=${kind}`, `votehub-${kind}.json`);
      const { bySubject, dropped } = votehubPolls(raw, kind);
      for (const [subject, polls] of bySubject) series.set(`${subject}|${kind}`, polls);
      console.log(`  VoteHub ${kind}: ${[...bySubject.values()].reduce((s, p) => s + p.length, 0)} polls, ${dropped} malformed rows dropped`);
      vhOk++;
    } catch (e) {
      console.warn(`  VoteHub ${kind} failed: ${e.message}`);
      notes.push(`VoteHub ${kind} could not be read on this run.`);
    }
  }
  if (vhOk) sources.push({ name: "VoteHub", url: "https://votehub.com/polls/api/", ...VOTEHUB_LICENCE });
  let wikiAdded = 0, wikiDup = 0;
  try {
    const text = await wikiPage(TRUMP_PAGE);
    const wp = wikipediaApproval(text);
    for (const [key, polls] of wp) {
      const have = series.get(key) ?? [];
      const merged = [...have];
      for (const p of polls) {
        if (merged.some((q) => samePoll(p, q))) {
          wikiDup++;
          continue;
        }
        merged.push(p);
        wikiAdded++;
      }
      series.set(key, merged);
    }
    sources.push({ name: "Wikipedia", url: wikiUrl(TRUMP_PAGE), ...WIKI_LICENCE });
    console.log(`  Wikipedia: ${wikiAdded} polls added, ${wikiDup} already in VoteHub`);
  } catch (e) {
    console.warn(`  Wikipedia approval failed: ${e.message}`);
    notes.push("Wikipedia's approval tables could not be read on this run.");
  }
  if (!series.size) throw new Error("no approval data from any source");
  const prev = readJson(join(OUT, "approval.json"));
  // A source that failed this run: carry its polls over from the previous file.
  if (prev && (vhOk < 2 || !sources.some((s) => s.name === "Wikipedia"))) {
    const failed = new Set([...(vhOk < 2 ? ["VoteHub"] : []), ...(!sources.some((s) => s.name === "Wikipedia") ? ["Wikipedia"] : [])]);
    for (const s of prev.series ?? []) {
      const key = `${s.subject}|${s.kind}`;
      const keep = (s.polls ?? []).filter((p) => failed.has(p.via));
      if (!keep.length) continue;
      const cur = series.get(key) ?? [];
      for (const p of keep) if (!cur.some((q) => samePoll(p, q))) cur.push(p);
      series.set(key, cur);
    }
    for (const s of prev.sources ?? []) if (failed.has(s.name) && !sources.some((x) => x.name === s.name)) sources.push(s);
    notes.push(`Kept the previous file's ${[...failed].join(" and ")} polls.`);
  }
  const ORDER = ["Donald Trump", "JD Vance", "Congress", "Supreme Court"];
  const rank = (s) => (ORDER.indexOf(s) < 0 ? 99 : ORDER.indexOf(s));
  // Sum check: whole-number shares can add to 101 by rounding alone (37.5 + 62.5 -> 38 + 63), so a pair summing to
  // more than 100 but at most 101 is kept as published and listed in the coverage note; above 101 is impossible and
  // the row is dropped.
  const over100 = [], impossible = [];
  const out = [...series.entries()]
    .map(([key, polls]) => {
      const [subject, kind] = key.split("|");
      polls = polls.filter((p) => {
        const sum = p.yes + p.no;
        if (sum > 101 + 1e-9) { impossible.push(`${subject} ${kind}, ${p.pollster} ${p.end} (${p.yes}/${p.no}, via ${p.via ?? "?"})`); return false; }
        if (sum > 100 + 1e-9) over100.push(`${p.pollster.replace(/ \(.*\)$/, "")} ${subject} ${kind}, ${p.end}: ${p.yes}/${p.no}`);
        return true;
      });
      // Exact duplicates inside one source (same pollster, dates, population and numbers) are dropped.
      const seen = new Set();
      const uniq = polls.filter((p) => {
        const k = [p.pollster, p.start, p.end, p.population, p.yes, p.no].join("|");
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      uniq.sort((a, b) => a.end.localeCompare(b.end) || a.pollster.localeCompare(b.pollster));
      return { subject, kind, polls: uniq };
    })
    .filter((s) => s.polls.length)
    .sort((a, b) => rank(a.subject) - rank(b.subject) || a.subject.localeCompare(b.subject) || a.kind.localeCompare(b.kind));
  if (impossible.length) {
    console.warn(`  approval: dropped ${impossible.length} poll(s) whose shares add to more than 101: ${impossible.join("; ")}`);
    notes.push(`${impossible.length} poll${impossible.length > 1 ? "s were" : " was"} dropped because the shares add to more than 101.`);
  }
  if (over100.length) {
    const uniq = [...new Set(over100)];
    console.warn(`  approval: ${uniq.length} poll(s) add to just over 100, kept as published: ${uniq.join("; ")}`);
    notes.push(`Kept as the source publishes them, although the two shares add to just over 100 (possible when both are rounded up): ${uniq.join("; ")}.`);
  }
  const file = {
    generatedAt: nowIso,
    sources,
    series: out,
    coverage:
      "National polls only. VoteHub supplies Trump, Vance, Congress and Supreme Court approval and favorability; Wikipedia adds polls VoteHub lacks " +
      "(matched on pollster, end date within a day and numbers within a point) and is the only source for cabinet members such as Rubio, Hegseth and RFK Jr. " +
      "No open source has favorability for 2028 Democratic hopefuls. Aggregator values (RealClearPolitics, Decision Desk HQ) are not copied. " +
      "YouGov and Morning Consult poll weekly or daily, so a plain average leans toward them; weight by pollster when averaging." +
      (notes.length ? " " + notes.join(" ") : ""),
  };
  writeOut("approval.json", file);
  for (const s of out) console.log(`    ${s.subject} ${s.kind}: ${s.polls.length} (${s.polls[0].end} to ${s.polls.at(-1).end})`);
}

// ---------------------------------------------------------------------------
// (b) Prediction markets
// ---------------------------------------------------------------------------
const PM_EVENTS = [
  ["presidential-election-winner-2028", "winner"],
  ["which-party-wins-2028-us-presidential-election", "party"],
  ["democratic-presidential-nominee-2028", "nominee-D"],
  ["republican-presidential-nominee-2028", "nominee-R"],
  ["democratic-vp-nominee-2028", "vp-D"],
  ["republican-vp-nominee-2028", "vp-R"],
];
const PM_HISTORY_TOP = 6;
const PI_GROUPS = [
  [/^Who will win the 2028 US presidential election/i, "winner"],
  [/^Which party will win the 2028 US presidential election/i, "party"],
  [/^Who will win the 2028 Democratic presidential nomination/i, "nominee-D"],
  [/^Who will win the 2028 Republican presidential nomination/i, "nominee-R"],
  [/^Who will win the 2028 Democratic vice presidential nomination/i, "vp-D"],
  [/^Who will win the 2028 Republican vice presidential nomination/i, "vp-R"],
  [/US House in 2028/i, "house"],
  [/US Senate after 2028|Senate seats will Democrats control after the 2028/i, "senate"],
  [/balance of power in Congress after the 2028/i, "congress"],
  [/popular vote margin in the 2028 presidential/i, "popular-vote"],
  [/2028 .* Senate primary/i, "senate-primary"],
  [/2028 .* governor election/i, "governor"],
  [/2028 .*presidential primary in|2028 .*(caucuses|primary)\?$/i, "early-state"],
];
const PI_HISTORY_GROUPS = new Set(["winner", "party", "nominee-D", "nominee-R", "house", "senate"]);

const dayOf = (t) => new Date(t * 1000).toISOString().slice(0, 10);
/** Daily points, one per day (last wins); older than 90 days thinned to one a week when `thin`. */
function tidyPoints(points, thin) {
  const byDay = new Map();
  for (const [d, p] of points) if (Number.isFinite(p)) byDay.set(d, r3(p));
  let pts = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (thin) {
    const cut = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    let lastKept = null;
    pts = pts.filter(([d], i) => {
      if (d >= cut || i === pts.length - 1) return true;
      if (lastKept && dayDiff(d, lastKept) < 7) return false;
      lastKept = d;
      return true;
    });
  }
  return pts;
}
function mergeHistory(prevMarket, fresh, thin) {
  const names = new Set([...(fresh ?? []).map((h) => h.name)]);
  const out = [];
  for (const name of names) {
    const a = prevMarket?.history?.find((h) => h.name === name)?.points ?? [];
    const b = fresh.find((h) => h.name === name)?.points ?? [];
    out.push({ name, points: tidyPoints([...a, ...b], thin) });
  }
  return out.filter((h) => h.points.length);
}

function pmPrice(m) {
  const bid = Number(m.bestBid), ask = Number(m.bestAsk), last = Number(m.lastTradePrice);
  if (Number.isFinite(bid) && Number.isFinite(ask) && ask > 0 && ask - bid <= 0.1) return (bid + ask) / 2;
  if (Number.isFinite(last) && last > 0) return last;
  try {
    const p = JSON.parse(m.outcomePrices ?? "[]")[0];
    return Number.isFinite(+p) ? +p : null;
  } catch {
    return null;
  }
}

async function polymarketEvent(slug, group, state, prevById) {
  const j = await getJson(`https://gamma-api.polymarket.com/events?slug=${slug}`, `pm-${slug}.json`);
  const ev = Array.isArray(j) ? j[0] : j;
  if (!ev?.markets?.length) return null;
  const live = ev.markets.filter((m) => m.active && !m.closed && m.groupItemTitle);
  const rows = live
    .map((m) => ({ name: m.groupItemTitle.trim(), price: pmPrice(m), token: (() => { try { return JSON.parse(m.clobTokenIds ?? "[]")[0]; } catch { return null; } })(), vol: Number(m.volumeNum) || 0 }))
    .filter((o) => o.price != null && o.price > 0);
  if (!rows.length) return null;
  rows.sort((a, b) => b.price - a.price);
  const id = `polymarket:${slug}`;
  // History: top outcomes nationally; the Democratic outcome only for state markets (Republican is about 1 minus it).
  const histFor = state ? rows.filter((o) => /democrat/i.test(o.name)).slice(0, 1) : rows.slice(0, PM_HISTORY_TOP);
  const fresh = [];
  for (const o of histFor) {
    if (!o.token) continue;
    try {
      const h = await getJson(`https://clob.polymarket.com/prices-history?market=${o.token}&interval=max&fidelity=1440`, `pmh-${slug}-${o.name.replace(/[^A-Za-z0-9]+/g, "_")}.json`);
      fresh.push({ name: o.name, points: (h?.history ?? []).map((x) => [dayOf(x.t), x.p]) });
    } catch (e) {
      console.warn(`  history ${slug} ${o.name}: ${e.message}`);
    }
  }
  // Today's price is part of the history too.
  for (const f of fresh) {
    const cur = rows.find((o) => o.name === f.name);
    if (cur) f.points.push([today, cur.price]);
  }
  const market = {
    source: "Polymarket",
    id,
    question: ev.title,
    url: `https://polymarket.com/event/${slug}`,
    outcomes: rows.map((o) => ({ name: o.name, price: r3(o.price) })),
    updated: nowIso,
    group,
    volume: Math.round(Number(ev.volume) || 0),
  };
  if (state) market.state = state;
  const history = mergeHistory(prevById.get(id), fresh, !!state);
  if (history.length) market.history = history;
  if (state && market.volume < 20000) market.note = `Thin market: about $${market.volume.toLocaleString("en-US")} traded in total, so prices can jump on small trades.`;
  return market;
}

async function buildMarkets() {
  const prev = readJson(join(OUT, "markets.json"));
  const prevById = new Map((prev?.markets ?? []).map((m) => [m.id, m]));
  const markets = [];
  const failures = [];
  // Polymarket national events, then the 50 state winner markets.
  const pmList = [...PM_EVENTS.map(([slug, group]) => [slug, group, null]), ...STATE_LIST.filter(([c]) => c !== "DC").map(([c, n]) => [`2028-presidential-election-${n.toLowerCase().replace(/\s+/g, "-")}-winner`, "state", c])];
  for (const [slug, group, state] of pmList) {
    try {
      const m = await polymarketEvent(slug, group, state, prevById);
      if (m) markets.push(m);
      else failures.push(`polymarket:${slug} (no open outcomes)`);
    } catch (e) {
      failures.push(`polymarket:${slug} (${e.message})`);
    }
  }
  console.log(`  Polymarket: ${markets.length} markets`);
  // PredictIt: one bulk call, then chart data (90 days, daily) for the main markets at 5 requests a minute.
  let piCount = 0;
  try {
    const all = await getJson("https://www.predictit.org/api/marketdata/all/", "predictit-all.json");
    const picked = [];
    for (const m of all?.markets ?? []) {
      if (!/2028/.test(m.name) || m.status !== "Open") continue;
      const g = PI_GROUPS.find(([re]) => re.test(m.name));
      if (!g) continue;
      picked.push([m, g[1]]);
    }
    for (const [m, group] of picked) {
      const rows = (m.contracts ?? [])
        .filter((c) => c.status === "Open" && Number(c.lastTradePrice) > 0)
        .map((c) => ({ name: (c.name ?? c.shortName).trim(), price: Number(c.lastTradePrice), cid: c.id }))
        .sort((a, b) => b.price - a.price);
      if (!rows.length) continue;
      const id = `predictit:${m.id}`;
      const fresh = rows.slice(0, PM_HISTORY_TOP).map((o) => ({ name: o.name, cid: o.cid, points: [[today, o.price]] }));
      if (PI_HISTORY_GROUPS.has(group)) {
        try {
          const ch = await getJson(`https://www.predictit.org/api/Public/GetMarketChartData/${m.id}?timespan=90d&maxContracts=6&isTimespanInHours=false`, `predictit-chart-${m.id}.json`);
          for (const pt of Array.isArray(ch) ? ch : []) {
            const f = fresh.find((x) => x.cid === pt.contractId);
            const d = String(pt.dateString ?? "").slice(0, 10);
            const p = Number(pt.closeSharePrice);
            if (f && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(p) && p > 0) f.points.push([d, p]);
          }
        } catch (e) {
          console.warn(`  PredictIt chart ${m.id}: ${e.message}`);
        }
      }
      const market = {
        source: "PredictIt",
        id,
        question: m.name,
        url: m.url,
        outcomes: rows.map((o) => ({ name: o.name, price: r3(o.price) })),
        updated: m.timeStamp ? new Date(m.timeStamp + (/[Zz+]/.test(m.timeStamp.slice(-6)) ? "" : "-05:00")).toISOString() : nowIso,
        group,
      };
      const history = mergeHistory(prevById.get(id), fresh, false);
      if (history.length) market.history = history;
      const zero = (m.contracts ?? []).filter((c) => !(Number(c.lastTradePrice) > 0)).length;
      if (zero) market.note = `${zero} contract${zero === 1 ? "" : "s"} with no trade yet left out. PredictIt shows the last trade price.`;
      markets.push(market);
      piCount++;
    }
    console.log(`  PredictIt: ${piCount} markets`);
  } catch (e) {
    failures.push(`predictit (${e.message})`);
    // Keep the previous PredictIt markets rather than lose them.
    const kept = (prev?.markets ?? []).filter((m) => m.source === "PredictIt");
    markets.push(...kept);
    console.warn(`  PredictIt failed (${e.message}); kept ${kept.length} markets from the previous file`);
  }
  if (!markets.some((m) => m.source === "Polymarket") && prev) {
    const kept = prev.markets.filter((m) => m.source === "Polymarket");
    markets.push(...kept);
    console.warn(`  Polymarket failed entirely; kept ${kept.length} markets from the previous file`);
  }
  if (!markets.length) throw new Error("no markets read");
  if (failures.length) console.warn(`  not read: ${failures.join("; ")}`);
  writeOut("markets.json", {
    generatedAt: nowIso,
    attribution:
      "Prices from Polymarket (polymarket.com, the international exchange; not open to U.S. residents) and PredictIt (predictit.org), " +
      "each linked to its market page and stamped with the time it was read. Polymarket prices are the bid/ask midpoint, or the last trade when the spread " +
      "is wider than 10 cents (Polymarket's own display rule); history is Polymarket's daily price series. PredictIt prices are last trades, shown " +
      "non-commercially with credit to PredictIt; its history is its 90-day chart data plus this site's own daily copy. Prices reflect traders' bets, " +
      "not this site's forecast, and thin markets move on small trades. Kalshi is not included because its developer agreement does not allow display.",
    markets,
  });
}

// ---------------------------------------------------------------------------
// (c) Primary calendar and delegates
// ---------------------------------------------------------------------------
// DNC Rules and Bylaws Committee report for the Aug 13-15, 2026 DNC meeting, Appendix B "2028 Democratic National
// Convention Delegate/Alternate Allocation" (as of July 16, 2026), https://demrulz.org/?dl_id=527. Columns: pledged
// (district + at-large + PLEO) and automatic delegate votes. Timing and clustering bonus delegates are not included.
// Democrats Abroad (DA) DNC members cast fractional votes: the table's DA row reads 4 automatic votes, but the table's own
// TOTAL row (741 automatic, 445 DNC-member votes, 4,515 in all) is one lower than the sum of its rows (742, 446, 4,516).
// The DA contest is therefore written with the automatic votes the grand total implies (741 - the other 56 rows = 3) and a
// note, so the per-contest column adds up to totalAuto.
const DNC_2028 = {
  AL: [51, 5], AK: [14, 4], AS: [6, 4], AZ: [75, 14], AR: [31, 5], CA: [426, 70], CO: [75, 16], CT: [48, 16], DE: [17, 12], DA: [13, 4],
  DC: [17, 20], FL: [223, 28], GA: [112, 14], GU: [7, 5], HI: [22, 10], ID: [20, 4], IL: [145, 32], IN: [66, 7], IA: [38, 4], KS: [33, 6],
  KY: [45, 7], LA: [47, 6], ME: [23, 9], MD: [81, 23], MA: [92, 25], MI: [116, 21], MN: [74, 18], MS: [33, 6], MO: [63, 8], MT: [20, 4],
  NE: [25, 7], NV: [37, 10], NH: [23, 9], NJ: [106, 22], NM: [29, 11], NY: [215, 44], NC: [117, 17], ND: [13, 4], MP: [6, 4], OH: [121, 14],
  OK: [36, 5], OR: [58, 15], PA: [146, 25], PR: [51, 5], RI: [21, 9], SC: [55, 10], SD: [14, 4], TN: [63, 8], TX: [253, 33], UT: [32, 5],
  VT: [16, 8], VI: [7, 6], VA: [100, 20], WA: [93, 20], WV: [20, 4], WI: [72, 12], WY: [12, 4],
};
const DNC_TOTALS = { pledged: 3774, auto: 741, votes: 4515 };
const DNC_SOURCE = { title: "DNC Rules and Bylaws Committee report, Aug 2026 (Appendix B allocation; Rule 12 calendar waivers)", url: "https://demrulz.org/?dl_id=527" };
// Rule 12 waivers recommended in the same report (conditional on steps due by Sep 15, 2026). Window: Mar 7 to before Jun 12, 2028.
const DNC_EARLY = { SC: "2028-01-22", NV: "2028-02-01", NH: "2028-02-08", NM: "2028-02-15", MI: "2028-02-22", VA: "2028-02-29" };

// Electoral votes for 2024 and 2028 (2020 census). House seats = EV - 2.
const EV = {
  AL: 9, AK: 3, AZ: 11, AR: 6, CA: 54, CO: 10, CT: 7, DE: 3, DC: 3, FL: 30, GA: 16, HI: 4, ID: 4, IL: 19, IN: 11, IA: 6, KS: 6, KY: 8, LA: 8,
  ME: 4, MD: 10, MA: 11, MI: 15, MN: 10, MS: 6, MO: 10, MT: 4, NE: 5, NV: 6, NH: 4, NJ: 14, NM: 5, NY: 28, NC: 16, ND: 3, OH: 17, OK: 7,
  OR: 8, PA: 19, RI: 4, SC: 9, SD: 3, TN: 11, TX: 40, UT: 6, VT: 3, VA: 13, WA: 12, WV: 4, WI: 10, WY: 3,
};
// Governors elected in odd years (from src/lib/balance.ts ODD_YEAR_GOVERNOR_HISTORY): needed for RNC Rule 14(a)(6)(i).
const ODD_GOV = {
  2021: { NJ: "D", VA: "R" },
  2023: { KY: "D", LA: "R", MS: "R" },
  2025: { NJ: "D", VA: "D" },
};
const ODD_GOV_NAMES = { KY: ["Andy Beshear", "D", 2023], LA: ["Jeff Landry", "R", 2023], MS: ["Tate Reeves", "R", 2023], NJ: ["Mikie Sherrill", "D", 2025], VA: ["Abigail Spanberger", "D", 2025] };

let _elections, _live;
const elections = () => (_elections ??= readJson(join(ROOT, "src/data/elections.json")));
const live2026 = () => (_live ??= readJson(join(ROOT, "public/live/2026.json")));
const cyc = (st, y) => elections()?.states_data?.[st]?.[String(y)] ?? null;
const liveWinner = (contest) => contest?.cands?.find((c) => c.winner) ?? null;

// Electoral votes cast in 2020 (2010 census), for the 2024 presidential bonus in the validation run.
const EV_2020 = { ...EV, CA: 55, CO: 9, FL: 29, IL: 20, MI: 16, MT: 3, NY: 29, NC: 15, OH: 18, OR: 7, PA: 20, TX: 38, WV: 5 };

/**
 * RNC Rule 14(a) delegates for the convention in year `conv`, from repo data. Returns per-state parts.
 *   10 at-large + 3 party leaders + 3 per House seat; if the state voted Republican for president in conv - 4:
 *   ceil(4.5 + 60% of the electoral votes it cast then); +1 Republican governor, +1 Republican half or more of the House
 *   delegation, +1 Republican majority in any legislative chamber, +1 in all chambers, +1 per Republican senator (max 2),
 *   counting elections from conv - 4 to before Jan 1 of conv (senators: the six years before).
 * Elections the repo lacks are listed in `missing`; elections assumed to keep current holders in `assumed`.
 */
function rncAllocation(conv) {
  const presYear = conv - 4;
  const years = [presYear, presYear + 1, presYear + 2, presYear + 3];
  const evCast = conv === 2024 ? EV_2020 : EV;
  const missing = new Set(), assumed = new Set();
  const out = {};
  for (const st of STATES50) {
    const house = EV[st] - 2;
    const base = 10 + 3 + 3 * house;
    const pres = cyc(st, presYear)?.president?.parties;
    const presR = pres ? pres.R > pres.D : null;
    const presBonus = presR ? Math.ceil(4.5 + 0.6 * evCast[st]) : 0;
    // (i) Republican governor elected in the window. KY, LA and MS elect in the November before the convention year;
    // until then their current governor's party is assumed.
    let gov = 0;
    for (const y of years) {
      if (y % 2) {
        let p = ODD_GOV[y]?.[st];
        if (!p && y >= 2027 && ["KY", "LA", "MS"].includes(st)) {
          p = ODD_GOV[2023][st];
          assumed.add(`the ${y} governor races in KY, LA and MS (current party kept)`);
        }
        if (p === "R") gov = 1;
        continue;
      }
      const w = y === 2026 ? liveWinner(live2026()?.states?.[st]?.governor)?.party : cyc(st, y)?.governor?.winner;
      if (w === "R") gov = 1;
    }
    // (ii) Republicans hold at least half of the House delegation after an election in the window.
    let houseB = 0;
    for (const y of years.filter((x) => x % 2 === 0)) {
      let R = 0, n = 0;
      if (y === 2026) {
        for (const d of Object.values(live2026()?.states?.[st]?.house?.districts ?? {})) {
          const w = liveWinner(d);
          if (w) {
            n++;
            if (w.party === "R") R++;
          }
        }
      } else {
        const s = cyc(st, y)?.house?.seats;
        if (s) {
          n = Object.values(s).reduce((a, b) => a + b, 0);
          R = s.R;
        }
      }
      if (n && R * 2 >= house) houseB = 1;
    }
    // (iii) Republican majority in any chamber, and in all chambers, after a legislative election in the window.
    // Nebraska's officially nonpartisan unicameral legislature has a Republican majority and is counted as such.
    // Before 2023 the data (Klarner) has seats won among those up, used as a stand-in for the chamber majority.
    let anyCh = 0, allCh = 0;
    const legYears = conv === 2024 ? [2020, 2022, 2024] : [2024];
    for (const y of legYears) {
      const leg = cyc(st, y)?.legislature;
      if (!leg) continue;
      const el = leg.senate?.electedIn ?? leg.house?.electedIn ?? null;
      if (el != null && (el < presYear || el >= conv)) {
        // An odd-year legislature elected before the window (LA, MS, NJ, VA in 2023 for the 2028 count): its next
        // election (2025 or 2027) is in the window but not in the data, so the current majority is assumed.
        if (conv === 2028 && el === 2023) assumed.add("the 2025 and 2027 legislative elections in LA, MS, NJ and VA (current majorities kept)");
        else continue;
      }
      const chambers = [leg.senate, leg.house].filter((c) => c?.seats);
      if (!chambers.length) continue;
      const rMaj = chambers.map((c) => {
        const s = c.seats;
        const total = el != null ? c.totalSeats ?? s.D + s.R + (s.O ?? 0) : s.D + s.R + (s.O ?? 0);
        return total > 0 && s.R * 2 > total;
      });
      if (rMaj.some(Boolean)) anyCh = 1;
      if (rMaj.every(Boolean) && (chambers.length === 2 || st === "NE")) allCh = 1;
    }
    if (st === "NE") anyCh = allCh = 1;
    if (conv === 2028) missing.add("2026 state legislative results");
    // (7) Republican senators elected in the six years before Jan 1 of `conv` (max 2).
    let sen = 0;
    for (const y of [conv - 6, conv - 4, conv - 2]) {
      const races = y === 2026 ? live2026()?.states?.[st]?.senate ?? [] : cyc(st, y)?.senate ?? [];
      for (const r of races) {
        const w = y === 2026 ? liveWinner(r)?.party : r.winner;
        if (w === "R") sen++;
      }
    }
    sen = Math.min(2, sen);
    const bonus = gov + houseB + anyCh + allCh + sen;
    out[st] = { base, presBonus, gov, house: houseB, chamber: anyCh + allCh, sen, total: base + presBonus + bonus, presR };
  }
  // DC (16 + 3 leaders, +4.5 + 30% of 16 if DC voted Republican) and the territories (at-large + 3 leaders).
  out.DC = { total: 19 };
  for (const [t, n] of [["AS", 6], ["GU", 6], ["MP", 6], ["PR", 20], ["VI", 6]]) out[t] = { total: n + 3 };
  return { alloc: out, missing: [...missing], assumed: [...assumed] };
}

/** Calendar rows from a Wikipedia primaries page: [{ code, date|null, label, delegates|null, order|null }]. */
function wikiCalendar(text, year) {
  const hs = headings(text);
  const rows = [];
  for (const tb of parseTables(text)) {
    const chain = headingChain(hs, tb.start).map((h) => h.title).join(" > ");
    if (!/calendar/i.test(chain)) continue;
    const g = grid(tb.rows);
    const head = (g[0] ?? []).map((c) => c?.text ?? "");
    const ci = { date: head.findIndex((h) => /^date/i.test(h)), order: head.findIndex((h) => /^order/i.test(h)), name: head.findIndex((h) => /primar|caucus|contest/i.test(h)) };
    const delCols = head.map((h, i) => (/delegates/i.test(h) ? i : -1)).filter((i) => i >= 0);
    if (ci.name < 0) continue;
    for (const r of g.slice(1)) {
      if (!r[ci.name] || r[ci.name].header) continue;
      const label = r[ci.name].text;
      const code = codeFromContest(label);
      if (!code) continue;
      const dtext = ci.date >= 0 ? (r[ci.date]?.text ?? "").replace(/\(.*?\)/g, "").trim() : "";
      const dr = dtext ? parseDateRange(dtext, year) : null;
      const delText = delCols.length ? r[delCols.at(-1)]?.text ?? "" : "";
      const del = /^\d[\d,]*$/.test(delText.trim()) ? Number(delText.replace(/,/g, "")) : null;
      rows.push({ code, label, date: dr?.end ?? null, dateText: dtext || null, delegates: del, order: ci.order >= 0 ? Number(r[ci.order]?.text) || null : null, type: contestType(label) });
    }
  }
  return rows;
}

const prettyDate = (isoDate) => new Date(isoDate + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

async function buildPrimaries() {
  const sources = [DNC_SOURCE];
  const pages = {};
  for (const [k, title] of [["D28", "2028 Democratic Party presidential primaries"], ["R28", "2028 Republican Party presidential primaries"], ["D24", "2024 Democratic Party presidential primaries"], ["R24", "2024 Republican Party presidential primaries"]]) {
    try {
      pages[k] = wikiCalendar(await wikiPage(title), +k.slice(1) + 2000);
      sources.push({ title: `Wikipedia: ${title} (CC BY-SA 4.0)`, url: wikiUrl(title) });
    } catch (e) {
      console.warn(`  ${title}: ${e.message}`);
      pages[k] = [];
    }
  }
  sources.push({ title: "Rules of the Republican Party, Rule No. 14 (delegate apportionment formula)", url: "https://prod-static.gop.com/media/Rules_Of_The_Republican_Party.pdf" });
  const ref24 = (k, code) => {
    const rows = pages[k].filter((r) => r.code === code);
    if (!rows.length) return "";
    return "2024: " + rows.map((r) => `${r.dateText ?? "date n/a"} ${r.type}${r.delegates != null ? ` (${r.delegates} delegates)` : ""}`).join("; ");
  };
  const notes = (...xs) => xs.filter(Boolean).join(". ") || undefined;

  // Democrats.
  const autoOthers = Object.entries(DNC_2028).reduce((t, [code, [, a]]) => t + (code === "DA" ? 0 : a), 0);
  const daAuto = DNC_TOTALS.auto - autoOthers;
  if (!(daAuto > 0 && daAuto <= DNC_2028.DA[1])) throw new Error(`DNC automatic total ${DNC_TOTALS.auto} leaves ${daAuto} for Democrats Abroad (table: ${DNC_2028.DA[1]})`);
  const dContests = Object.entries(DNC_2028).map(([code, [pledged, tableAuto]]) => {
    const auto = code === "DA" ? daAuto : tableAuto;
    const w = pages.D28.find((r) => r.code === code && r.date);
    const early = DNC_EARLY[code] ?? null;
    const date = w?.date ?? early;
    const c = { state: code, date, type: early ? "primary" : w ? w.type : "unknown", pledged, auto };
    c.note = notes(
      early ? `DNC calendar waiver for ${prettyDate(early)}, 2028, conditional on state steps due Sep 15, 2026; otherwise held in the window (Mar 7 to before Jun 12)` : !w ? "Date not set yet; must fall in the window from Mar 7 to before Jun 12, 2028" : "Date from Wikipedia's 2028 calendar",
      code === "DA" ? "Democrats Abroad casts fractional votes (12 delegates with half votes and full-vote at-large members)" : "",
      code === "DA" && daAuto !== tableAuto ? `Automatic votes: the DNC table's row reads ${tableAuto}, but its members cast fractional votes and the table's grand total (${DNC_TOTALS.auto}) implies ${daAuto}, which is used here so the states add up to the total` : "",
      ref24("D24", code),
    );
    return c;
  });
  const dPledged = dContests.reduce((s, c) => s + c.pledged, 0);
  if (dPledged !== DNC_TOTALS.pledged) throw new Error(`DNC pledged total ${dPledged} != ${DNC_TOTALS.pledged}`);
  const dAuto = dContests.reduce((s, c) => s + c.auto, 0);
  if (dAuto !== DNC_TOTALS.auto) throw new Error(`DNC automatic total ${dAuto} != ${DNC_TOTALS.auto}`);

  // Republicans: Rule 14 estimate.
  const { alloc, missing, assumed } = rncAllocation(2028);
  const check = rncAllocation(2024).alloc;
  // Validation against the official 2024 numbers in Wikipedia's 2024 calendar (sum of a state's contests).
  const off24 = {};
  for (const r of pages.R24) if (r.delegates != null) off24[r.code] = (off24[r.code] ?? 0) + r.delegates;
  let exact = 0, compared = 0;
  const diffs = [];
  for (const [code, a] of Object.entries(check)) {
    if (off24[code] == null) continue;
    compared++;
    if (off24[code] === a.total) exact++;
    else diffs.push(`${code} ${a.total} vs ${off24[code]}`);
  }
  console.log(`  RNC Rule 14 check on 2024: ${exact}/${compared} states exact; off: ${diffs.join(", ") || "none"}`);
  const rContests = [...STATES50, "DC", "AS", "GU", "MP", "PR", "VI"].map((code) => {
    const w = pages.R28.find((r) => r.code === code);
    const a = alloc[code];
    const parts = a.base != null ? `estimate: ${a.base} base (10 at-large, 3 party leaders, 3 per House seat) + ${a.presBonus} for voting Republican in 2024 + ${a.gov + a.house + a.chamber + a.sen} officeholder bonus (governor ${a.gov}, House majority ${a.house}, legislative chambers ${a.chamber}, senators ${a.sen})` : "fixed by Rule 14 (at-large plus 3 party leaders)";
    return {
      state: code,
      date: w?.date ?? null,
      type: w && w.type !== "unknown" ? w.type : "unknown",
      pledged: a.total,
      note: notes(parts, w?.order ? `Early-state order ${w.order} on Wikipedia's 2028 calendar` : "Date not set yet", ref24("R24", code)),
    };
  });
  const rTotal = rContests.reduce((s, c) => s + c.pledged, 0);
  const prev = readJson(join(OUT, "primaries-2028.json"));
  writeOut("primaries-2028.json", {
    generatedAt: nowIso,
    sources,
    D: {
      contests: dContests,
      totalPledged: DNC_TOTALS.pledged,
      totalAuto: DNC_TOTALS.auto,
      toWin: Math.floor(DNC_TOTALS.pledged / 2) + 1,
      note:
        `DNC allocation as of July 16, 2026: ${DNC_TOTALS.pledged} pledged delegates and ${DNC_TOTALS.auto} automatic delegate votes (${DNC_TOTALS.votes} in all), before timing and clustering bonus delegates, which the DNC adds later. ` +
        `To win on the first ballot a candidate needs a majority of pledged delegates (${Math.floor(DNC_TOTALS.pledged / 2) + 1}); automatic delegates vote only from the second ballot, when a majority of all ${DNC_TOTALS.votes} votes (${Math.floor(DNC_TOTALS.votes / 2) + 1}) is needed. ` +
        "Delegates are split proportionally among candidates with at least 15% (the ranked-choice proposal failed in Aug 2026). Early-state dates are DNC waivers and could still change; every other state's date is open.",
    },
    R: {
      contests: rContests,
      total: rTotal,
      toWin: Math.floor(rTotal / 2) + 1,
      note:
        `Estimate; each contest's pledged count is the state's whole delegation, including its 3 RNC members. The RNC publishes official 2028 numbers late in 2027. This applies the Rule 14 formula to the results in this site's data: ${rTotal} delegates, ${Math.floor(rTotal / 2) + 1} to win. ` +
        `Checked against 2024: the same code gives ${exact} of ${compared} states exactly. ` +
        `Assumed: ${assumed.join("; ") || "nothing"}. Not yet known and not counted: ${missing.join(", ") || "nothing"} and the new Rule 14(a)(9) bonus for states with a closed contest, first effective in 2028 (each worth at most 1 delegate per state). ` +
        "States can also lose delegates as penalties for breaking the calendar rules (New Jersey and the Virgin Islands did in 2024). Dates come from Wikipedia's 2028 calendar as they firm up.",
    },
  });
  if (prev?.R?.total && prev.R.total !== rTotal) console.log(`  R total changed ${prev.R.total} -> ${rTotal}`);
  console.log(`  D: ${dContests.length} contests, ${dContests.filter((c) => c.date).length} dated; R: ${rContests.length} contests, total ${rTotal}, ${rContests.filter((c) => c.date).length} dated`);
}

// ---------------------------------------------------------------------------
// (d) 2028 Senate, governor and House seats
// ---------------------------------------------------------------------------
const GOV_2028 = ["DE", "IN", "MO", "MT", "NH", "NC", "ND", "UT", "VT", "WA", "WV"];
function twoParty(parties) {
  if (!parties) return null;
  const D = parties.D ?? 0, R = parties.R ?? 0;
  if (!(D > 0 && R > 0)) return null;
  return r1(((D - R) / (D + R)) * 100);
}
const PARTY_WORD = (s) => (/^democrat/i.test(s) ? "D" : /^republican/i.test(s) ? "R" : /independent/i.test(s) ? "I" : null);
const runningFrom = (status) => (/incumbent running|running for re-?election/i.test(status) ? true : /retir|term-limited|term limited|not running|declined|lost|resign|died|appointed elsewhere|running for/i.test(status) ? false : null);
const topNote = (top) => (top ?? []).slice(0, 2).map(([n, p, v]) => `${n} (${p})`).join(" vs. ");

/** Race-summary rows of the Wikipedia 2028 Senate/governor pages: Map code -> { name, party, status, special, cls }. */
function wikiSeatRows(text, kind) {
  const hs = headings(text);
  const out = new Map();
  for (const tb of parseTables(text)) {
    const chain = headingChain(hs, tb.start).map((h) => h.title).join(" > ");
    if (!/race summary/i.test(chain) || /territor/i.test(chain)) continue;
    const special = /special/i.test(chain);
    const g = grid(tb.rows);
    let headerRows = 0;
    while (headerRows < g.length && g[headerRows].every((c) => c?.header)) headerRows++;
    const head = g.slice(0, Math.max(1, headerRows)).reduce((acc, r) => r.map((c, i) => `${acc[i] ?? ""} ${c?.text ?? ""}`.trim()), []);
    const col = (re) => head.findIndex((h) => re.test(h));
    const ci = { state: col(/^state/i), name: col(kind === "senate" ? /senator/i : /governor/i), party: col(/party/i), status: col(/status|results/i) };
    if (ci.state < 0 || ci.name < 0) continue;
    for (const r of g.slice(Math.max(1, headerRows))) {
      const stText = r[ci.state]?.text ?? "";
      const m = stText.match(/^([A-Za-z .]+?)(?:\s*\((?:Class|class)\s*(\d)\))?$/);
      const code = m ? NAME_TO_CODE[m[1].trim().toLowerCase()] : null;
      if (!code) continue;
      const name = (r[ci.name]?.text ?? "").replace(/\(.*?\)/g, "").trim();
      const partyText = ci.party >= 0 ? r[ci.party]?.text ?? "" : "";
      const statusText = ci.status >= 0 ? r[ci.status]?.text ?? "" : "";
      out.set(special ? `${code}-special` : code, {
        name: name && !/^(TBD|to be appointed|vacant)$/i.test(name) ? name : null,
        party: PARTY_WORD(partyText),
        status: statusText,
        special,
        cls: m?.[2] ? +m[2] : null,
      });
    }
  }
  return out;
}

async function buildDownballot() {
  const E = elections();
  const L = live2026();
  if (!E) throw new Error("src/data/elections.json missing");
  if (!L) throw new Error("public/live/2026.json missing");
  const districts = readJson(join(ROOT, "src/data/district-results.json"));
  const pres24 = (st) => twoParty(cyc(st, 2024)?.president?.parties);
  const notes = [];
  let senWiki = new Map(), govWiki = new Map();
  try {
    senWiki = wikiSeatRows(await wikiPage("2028 United States Senate elections"), "senate");
  } catch (e) {
    notes.push("Wikipedia's 2028 Senate page could not be read; incumbents come from election winners only.");
    console.warn(`  Senate page: ${e.message}`);
  }
  try {
    govWiki = wikiSeatRows(await wikiPage("2028 United States gubernatorial elections"), "governor");
  } catch (e) {
    notes.push("Wikipedia's 2028 governor page could not be read; incumbents come from election winners only.");
    console.warn(`  governor page: ${e.message}`);
  }
  const LIVE_URL = "https://election.wes-griffin.com/live/2026.json";

  // Senate: class 3 regular races (last held 2022, or a 2026 special), plus specials listed on Wikipedia.
  const senate = [];
  for (const st of STATES50) {
    const holders = cyc(st, 2024)?.senateSeats ?? [];
    const c3 = holders.find((h) => h.cls === 3) ?? holders.find((h) => h.year === 2022);
    if (!c3) continue;
    const liveSpecial = (L.states?.[st]?.senate ?? []).find((r) => r.special);
    let prior, inc, src, url, note, raceId;
    if (liveSpecial) {
      const w = liveWinner(liveSpecial);
      prior = { year: 2026, margin: twoParty(liveSpecial.parties), winner: w?.party ?? null };
      inc = w ? { name: w.name, party: w.party } : null;
      src = "live-2026";
      url = LIVE_URL;
      raceId = `2026-${st}-senate-special`;
      note = "Won the 2026 special election for the rest of the term.";
    } else {
      const race = (cyc(st, 2022)?.senate ?? []).find((r) => !r.special) ?? (cyc(st, 2022)?.senate ?? [])[0];
      const w = race?.winner ?? c3.party;
      prior = { year: 2022, margin: twoParty(race?.parties), winner: w ?? null };
      const top = race?.top?.find((t) => t[1] === w);
      inc = { name: top?.[0] ?? null, party: w };
      src = "medsl-senate";
      raceId = `2022-${st}-senate`;
      if (prior.margin == null && race) note = `No two-party race in 2022: ${topNote(race.top)}.`;
      else if (race?.top?.length >= 2 && race.top[0][1] === race.top[1][1]) note = `The top two in 2022 were from the same party (${topNote(race.top)}); the margin uses party totals.`;
    }
    const wk = senWiki.get(st);
    if (wk?.name && inc) inc.name = wk.name;
    if (wk?.party && inc && wk.party !== inc.party) {
      note = [note, `Party per Wikipedia (${wk.party}); last election winner was ${inc.party}.`].filter(Boolean).join(" ");
      inc.party = wk.party;
    }
    if (inc) inc.running = wk ? runningFrom(wk.status) : null;
    if (inc && !inc.name) inc.name = "Unknown";
    const seat = { code: st, state: st, cls: 3, incumbent: inc, prior, pres2024: pres24(st), src, raceId };
    if (url) seat.url = url;
    if (wk?.status) seat.status = wk.status;
    if (note) seat.note = note;
    senate.push(seat);
  }
  // Specials (Wikipedia "Special elections during the preceding Congress").
  const specials = [...senWiki.entries()].filter(([k]) => k.endsWith("-special"));
  for (const [k, wk] of specials) {
    const st = k.replace("-special", "");
    const cls = wk.cls ?? null;
    const holders = cyc(st, 2024)?.senateSeats ?? [];
    const h = holders.find((x) => x.cls === cls) ?? null;
    const lastYear = h?.year ?? null;
    const race = lastYear ? (cyc(st, lastYear)?.senate ?? []).find((r) => !r.special) : null;
    const prior = { year: lastYear ?? 0, margin: twoParty(race?.parties), winner: race?.winner ?? h?.party ?? null };
    const lastWinner = race?.top?.find((t) => t[1] === race.winner)?.[0] ?? null;
    const seat = {
      // The state code alone unless the state also has a regular race (then "XX-special").
      code: senate.some((x) => x.code === st) ? `${st}-special` : st,
      state: st,
      cls: cls ?? undefined,
      special: true,
      incumbent: wk.name ? { name: wk.name, party: wk.party ?? prior.winner, running: runningFrom(wk.status) } : null,
      prior,
      pres2024: pres24(st),
      src: "medsl-senate", // prior result; the seat list and status come from the Wikipedia page in `url`
      url: wikiUrl("2028 United States Senate elections"),
      raceId: lastYear ? `${lastYear}-${st}-senate` : undefined,
      status: wk.status || undefined,
      note: `Special election for the rest of the class ${cls ?? "?"} term${lastWinner ? ` won by ${lastWinner} in ${lastYear}` : ""}; ${wk.name ? `held by ${wk.name}` : "seat held by an appointee or vacant (Wikipedia)"}.`,
    };
    senate.push(seat);
  }

  // Senate holdovers: class 1 (2024) and class 2 (2026) seats not on the 2028 ballot.
  const holdSen = { D: 0, R: 0, I: 0 };
  const specialSeats = new Set(specials.map(([k, wk]) => `${k.replace("-special", "")}:${wk.cls}`));
  const holdNotes = [];
  for (const st of STATES50) {
    const c1 = (cyc(st, 2024)?.senateSeats ?? []).find((h) => h.cls === 1);
    if (c1 && !specialSeats.has(`${st}:1`)) holdSen[c1.party === "D" || c1.party === "R" ? c1.party : "I"]++;
    const reg = (L.states?.[st]?.senate ?? []).find((r) => !r.special);
    if (reg) {
      const w = liveWinner(reg);
      if (w) holdSen[w.party === "D" || w.party === "R" ? w.party : "I"]++;
      else holdNotes.push(`${st} class 2 (2026) undecided`);
    }
  }
  const mnGov = liveWinner(L.states?.MN?.governor);
  if (mnGov && /klobuchar/i.test(mnGov.name)) holdNotes.push("Minnesota's class 1 seat (Klobuchar, elected governor in 2026) is counted as Democratic; Wikipedia expects an appointee in 2027");

  // Governors.
  const governor = [];
  for (const st of GOV_2028) {
    let prior, inc, src, url, raceId, note;
    const lv = L.states?.[st]?.governor;
    if ((st === "NH" || st === "VT") && lv) {
      const w = liveWinner(lv);
      prior = { year: 2026, margin: twoParty(lv.parties), winner: w?.party ?? null };
      inc = w ? { name: w.name, party: w.party } : null;
      src = "live-2026";
      url = LIVE_URL;
      raceId = `2026-${st}-governor`;
    } else {
      const g = cyc(st, 2024)?.governor;
      prior = { year: 2024, margin: twoParty(g?.parties), winner: g?.winner ?? null };
      inc = g ? { name: g.top?.find((t) => t[1] === g.winner)?.[0] ?? "Unknown", party: g.winner } : null;
      src = "cand-governor";
      raceId = `2024-${st}-governor`;
      if (g && prior.margin == null) note = `No two-party race in 2024: ${topNote(g.top)}.`;
    }
    const wk = govWiki.get(st);
    if (wk?.name && inc) inc.name = wk.name;
    if (inc) inc.running = wk ? runningFrom(wk.status) : null;
    const seat = { code: st, state: st, incumbent: inc, prior, pres2024: pres24(st), src, raceId };
    if (url) seat.url = url;
    if (wk?.status) seat.status = wk.status;
    if (note) seat.note = note;
    governor.push(seat);
  }
  const holdGov = { D: 0, R: 0, I: 0 };
  for (const st of STATES50) {
    if (GOV_2028.includes(st)) continue;
    let p = null;
    if (ODD_GOV_NAMES[st]) p = ODD_GOV_NAMES[st][1];
    else p = liveWinner(L.states?.[st]?.governor)?.party ?? cyc(st, 2024)?.governor?.winner ?? null;
    if (p) holdGov[p === "D" || p === "R" ? p : "I"]++;
    else holdNotes.push(`${st} governor unknown`);
  }

  // House: the 435 districts as elected in 2026.
  const house = [];
  const AT_LARGE = new Set(["AK", "DE", "ND", "SD", "VT", "WY"]);
  for (const st of STATES50) {
    const ds = L.states?.[st]?.house?.districts ?? {};
    for (const [num, d] of Object.entries(ds).sort((a, b) => a[0].localeCompare(b[0]))) {
      const w = liveWinner(d);
      const code = `${st}-${num}`;
      const unit = st === "ME" || st === "NE" ? `${st}-${Number(num)}` : null;
      const dpres = unit && districts?.["2024"]?.[unit] ? twoParty(districts["2024"][unit]) : AT_LARGE.has(st) ? pres24(st) : null;
      const seat = {
        code,
        state: st,
        incumbent: w ? { name: w.name, party: w.party, running: null } : null,
        prior: { year: 2026, margin: w ? twoParty(d.parties) : null, winner: w?.party ?? null },
        pres2024: dpres,
        src: d.source === "openamerica" ? "openamerica" : "wikipedia",
        url: LIVE_URL,
        raceId: `2026-${st}-house-${num}`,
      };
      if (!w) {
        const lead = (d.cands ?? []).slice(0, 2).map((c) => `${c.name} (${c.party}) ${c.pct ?? "?"}%`).join(", ");
        seat.note = `2026 race not decided in the data (runoff or uncalled): ${lead}.`;
      }
      house.push(seat);
    }
  }
  if (house.length !== 435) notes.push(`House list has ${house.length} districts, not 435.`);

  const file = {
    generatedAt: nowIso,
    senate,
    governor,
    house,
    holdovers: { senate: holdSen, governor: holdGov },
    note: [
      `Senate: ${senate.length} races (${senate.filter((s) => !s.special).length} class 3 plus ${senate.filter((s) => s.special).length} special). Margins are two-party (D minus R, points) from the last race for the seat; null where one party had no candidate.`,
      `Holdovers: ${holdSen.D} D, ${holdSen.R} R, ${holdSen.I} independent Senate seats (class 1 from 2024, class 2 from 2026; independents caucus with Democrats); ${holdGov.D} D and ${holdGov.R} R governors not up in 2028.`,
      ...holdNotes.map((n) => n + "."),
      "Incumbent names and running status come from Wikipedia's 2028 pages where listed (running: true, false or null when unknown); otherwise from the last winner. House incumbents are the 2026 winners (unofficial until certified); running is unknown.",
      "House districts are the 2026 maps; Maryland, New York, Wisconsin and Mississippi (and possibly others) may redraw before 2028, so district numbers may not carry over.",
      "Presidential 2024 margin by district is available only for Maine and Nebraska districts and at-large states; other districts are null (2024 votes by 2026 district are not in the data).",
      ...notes,
    ].join(" "),
  };
  writeOut("downballot-2028.json", file);
  console.log(`  senate ${senate.length}, governor ${governor.length}, house ${house.length}; holdovers senate ${JSON.stringify(holdSen)}, governor ${JSON.stringify(holdGov)}`);
}

// ---------------------------------------------------------------------------
const RUN = { approval: buildApproval, markets: buildMarkets, primaries: buildPrimaries, downballot: buildDownballot };
let failed = 0;
for (const s of sections) {
  if (!RUN[s]) {
    console.warn(`unknown section ${s} (use ${ALL.join(", ")})`);
    continue;
  }
  console.log(`== ${s}`);
  try {
    await RUN[s]();
  } catch (e) {
    failed++;
    console.error(`!! ${s} failed, previous file kept: ${e.stack ?? e.message}`);
  }
}
if (failed && STRICT) process.exit(1);
