#!/usr/bin/env node
// Wikipedia pages for statewide contests, chosen from the English Wikipedia titles dump instead of guessed titles.
//
//   node scripts/statewide-wiki-fetch.mjs            fetch every selected title not yet cached
//   node scripts/statewide-wiki-fetch.mjs --recent   also re-fetch pages for the last two years (results change)
//   node scripts/statewide-wiki-fetch.mjs --titles   rebuild the title inventory from the dump first
//
// Inventory: data/raw/statewide/wiki/stateyear-titles.txt holds every main-namespace title that starts with a year and a
// state name. It is cut from https://dumps.wikimedia.org/enwiki/latest/enwiki-latest-all-titles-in-ns0.gz (about
// 110 MB, streamed and not kept) when missing or with --titles. Titles that are new since the dump can be added to
// EXTRA_TITLES below.
// Cache: data/raw/statewide/wiki/pages.json.gz, { title: wikitext | null (missing) }. Pages are fetched 50 per API
// request through scripts/wiki.mjs (paced, with backoff on 429). Wikipedia text is CC BY-SA 4.0.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import readline from "node:readline";
import { Readable } from "node:stream";
import { wikitextMany, getJson } from "./wiki.mjs";
import { STATE_NAMES, UA } from "./statewide-lib.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const DIR = path.join(ROOT, "data", "raw", "statewide", "wiki");
export const TITLES_FILE = path.join(DIR, "stateyear-titles.txt");
export const CACHE_FILE = path.join(DIR, "pages.json.gz");
export const REDIRECTS_FILE = path.join(DIR, "redirects.json");
const DUMP_URL = "https://dumps.wikimedia.org/enwiki/latest/enwiki-latest-all-titles-in-ns0.gz";
export const FIRST_YEAR = 1976;
export const LAST_YEAR = 2026;

const STATE_LIST = Object.values(STATE_NAMES)
  .filter((n) => n !== "District of Columbia")
  .sort((a, b) => b.length - a.length);

// Titles the dump may not list yet (created after the dump date). Kept short; the dump is the main inventory.
const EXTRA_TITLES = [];

/** Yearly national ballot-measure tables (2012 has a "List of" title; 2009 and 2011 do not exist). */
export function measureListTitles() {
  const out = ["List of 2012 United States ballot measures"];
  for (let y = 2013; y <= LAST_YEAR; y++) out.push(`${y} United States ballot measures`);
  return out;
}

/**
 * Classify one title: { year, state, cat } or null. cat is one of summary, office, governor (odd years only),
 * judicial, measure, measure-list, recall.
 */
export function classifyTitle(title) {
  const m = title.match(/^(\d{4}) (.*)$/);
  if (!m) return null;
  const year = Number(m[1]);
  if (year < FIRST_YEAR || year > LAST_YEAR) return null;
  const stateName = STATE_LIST.find((n) => m[2] === n || m[2].startsWith(n + " "));
  if (!stateName) return null;
  const R = m[2].slice(stateName.length).trim();
  if (/\(disambiguation\)/.test(R)) return null;
  if (!/election|referendum|amendment|proposition|measure|question|initiative|issue|ballot|recall|constitutional|proposal|bond|primary|primaries/i.test(R)) return null;
  if (/United States|U\.S\.|\bSenate\b|\bsenate\b|\bHouse\b|congressional|presidential|President|Assembly|Delegates|legislative|caucus|mayoral|Mayor|\bCity\b|County|county|municipal|local|school board|council|Council|\bWard\b|Parish/.test(R)) return null;
  // Presidential primaries are titled "{Y} {State} Democratic primary".
  if (/^(Democratic|Republican|Libertarian|Green)( Party)? (presidential )?primar(y|ies)$/i.test(R) || /^Democratic Primary$/i.test(R)) return null;
  const st = Object.entries(STATE_NAMES).find(([, n]) => n === stateName)[0];
  let cat;
  if (/^(state )?elections?$|^general elections?$|^state election$/i.test(R)) cat = "summary";
  else if (/lieutenant/i.test(R)) cat = "office";
  else if (/gubernatorial|governor/i.test(R)) {
    if (year % 2 === 0) return null; // even-year governors live in races/XX.json
    cat = "governor";
  } else if (/recall/i.test(R)) cat = "recall";
  else if (/Supreme Court|Court|judicial|Judge|Justice/i.test(R)) cat = "judicial";
  else if (/ballot (measures?|propositions?|issues?|questions?)$/i.test(R)) cat = "measure-list";
  else if (/Attorney General|Secretary of (the )?(State|Commonwealth)|Treasurer|Auditor|Comptroller|Controller|Superintendent|Commission|Agricultur|Insurance|Labor|Land|Railroad|Public Service|Board of|Regent|Mine Inspector|\bTax\b|Chief Financial|Education|Adjutant|Hawaiian|Corporation|Utilit/i.test(R)) cat = "office";
  else if (/Proposition|Amendment|Measure|Question|Initiative|Referendum|Issue|ballot|Constitutional|Proposal|Bond|\bAct\b|Referred|\bProp\b/i.test(R)) cat = "measure";
  else return null;
  return { year, state: st, cat };
}

async function buildTitles() {
  console.log(`titles: streaming ${DUMP_URL}`);
  const res = await fetch(DUMP_URL, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`dump ${res.status}`);
  const rl = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  const re = new RegExp(`^(19[7-9]\\d|20[0-2]\\d)_(${STATE_LIST.map((n) => n.replace(/ /g, "_")).join("|")})`);
  const out = [];
  for await (const line of rl) if (re.test(line)) out.push(line);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(TITLES_FILE, out.join("\n") + "\n");
  console.log(`titles: ${out.length} year-and-state titles -> ${path.relative(ROOT, TITLES_FILE)}`);
}

/** Every main-namespace title starting with "<year> " (list=allpages), for years newer than the dump. */
export async function allpagesTitles(year) {
  const out = [];
  let cont = null;
  for (let guard = 0; guard < 60; guard++) {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=allpages&apnamespace=0&aplimit=500&format=json&formatversion=2&apprefix=${year}%20${cont ? `&apcontinue=${encodeURIComponent(cont)}` : ""}`;
    const j = await getJson(url);
    for (const p of j.query?.allpages ?? []) out.push(p.title);
    cont = j.continue?.apcontinue;
    if (!cont) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return out;
}

export function selectedTitles(extra = []) {
  const lines = fs.existsSync(TITLES_FILE) ? fs.readFileSync(TITLES_FILE, "utf8").split("\n").filter(Boolean).map((s) => s.replace(/_/g, " ")) : [];
  const out = new Map();
  for (const t of [...lines, ...EXTRA_TITLES, ...extra]) {
    const c = classifyTitle(t);
    if (c) out.set(t, c);
  }
  for (const t of measureListTitles()) out.set(t, { year: Number(t.match(/\d{4}/)[0]), state: "US", cat: "us-measure-list" });
  return out;
}

/** { asked title: the article it resolves to } for every selected title (redirects followed), 50 titles a request. */
export function loadRedirects() {
  return fs.existsSync(REDIRECTS_FILE) ? JSON.parse(fs.readFileSync(REDIRECTS_FILE, "utf8")) : {};
}
async function resolveTitles(titles, map, refresh) {
  const want = titles.filter((t) => refresh.has(t) || !(t in map));
  for (let i = 0; i < want.length; i += 50) {
    const batch = want.slice(i, i + 50);
    const url = "https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&titles=" + encodeURIComponent(batch.join("|"));
    let j;
    try {
      j = await getJson(url);
    } catch (e) {
      console.warn(`wiki: redirect lookup failed: ${e.message}`);
      continue;
    }
    const norm = new Map((j.query?.normalized ?? []).map((n) => [n.from, n.to]));
    const red = new Map((j.query?.redirects ?? []).map((r) => [r.from, r.to]));
    for (const t of batch) {
      let x = norm.get(t) ?? t;
      for (let k = 0; k < 5 && red.has(x); k++) x = red.get(x);
      map[t] = x;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  fs.writeFileSync(REDIRECTS_FILE, JSON.stringify(map));
  return map;
}

export function loadCache() {
  if (!fs.existsSync(CACHE_FILE)) return {};
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(CACHE_FILE)).toString("utf8"));
}
function saveCache(cache) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(CACHE_FILE + ".tmp", zlib.gzipSync(JSON.stringify(cache)));
  fs.renameSync(CACHE_FILE + ".tmp", CACHE_FILE);
}

/**
 * Fetch what is missing. recent: re-fetch the pages of the last two years (results and new pages change) and list
 * their titles live with list=allpages, so new pages are found without the dump. Without the dump file and without
 * `titles`, only the recent years are selected (the daily workflow case). Returns { cache, sel, years } where years
 * is the set of years whose pages were all available for parsing (null = all years).
 */
export async function fetchWiki({ recent = false, titles = false, offline = false } = {}) {
  const haveDump = fs.existsSync(TITLES_FILE);
  if (!offline && (titles || (!haveDump && !recent))) await buildTitles();
  const thisYear = new Date().getUTCFullYear();
  const recentYears = [thisYear - 1, thisYear].filter((y) => y <= LAST_YEAR + 1);
  const extra = [];
  if (!offline) for (const y of recentYears) extra.push(...(await allpagesTitles(y)));
  const all = selectedTitles(extra);
  const fullInventory = fs.existsSync(TITLES_FILE);
  const sel = fullInventory ? all : new Map([...all].filter(([, c]) => recentYears.includes(c.year)));
  const cache = loadCache();
  const want = offline ? [] : [...sel.entries()].filter(([t, c]) => !(t in cache) || (recent && recentYears.includes(c.year))).map(([t]) => t);
  console.log(`wiki: ${sel.size} titles selected${fullInventory ? "" : " (recent years only: no title inventory)"}, ${Object.keys(cache).length} cached, ${want.length} to fetch`);
  const CHUNK = 500; // save every 10 requests
  let failed = 0;
  for (let i = 0; i < want.length; i += CHUNK) {
    const part = want.slice(i, i + CHUNK);
    const got = await wikitextMany(part);
    for (const [t, s] of got) cache[t] = s;
    // Titles that redirect to a page already returned under another title come back once; mark the others
    // (false = no text of its own) so they are not asked for again. A whole failed request leaves its titles unset.
    if (got.size > part.length * 0.3) {
      for (const t of part) if (!got.has(t) && !(t in cache)) cache[t] = false;
    } else failed += part.length - got.size;
    saveCache(cache);
    console.log(`wiki: ${Math.min(i + CHUNK, want.length)}/${want.length} (${got.size} returned)`);
    if (got.size === 0) {
      console.warn("wiki: no pages returned; Wikipedia may be throttling. Re-run later to resume.");
      break;
    }
  }
  if (failed) console.warn(`wiki: ${failed} titles failed to fetch; re-run to retry them.`);
  // Which article each title really is (for the source link and to spot titles that redirect to another race).
  if (!offline) await resolveTitles([...sel.keys()], loadRedirects(), new Set(recent ? [...sel].filter(([, c]) => recentYears.includes(c.year)).map(([t]) => t) : []));
  return { cache, sel, years: fullInventory ? null : new Set(recentYears) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await fetchWiki({ recent: process.argv.includes("--recent"), titles: process.argv.includes("--titles"), offline: process.argv.includes("--offline") });
}
