#!/usr/bin/env node
// Historical state-level returns compiled from Wikipedia election-result boxes:
//   - governors 1976–2004 (the candidates dataset covers 2006 onward)
//   - other statewide executive offices (attorney general, secretary of state, lieutenant governor,
//     treasurer, auditor, comptroller) 2000 onward
// Results are cached in data/raw/wikipedia/statewide.json so re-runs only fetch what is missing.
// Pages are fetched 50 titles per API request; getJson backs off on 429. If Wikipedia throttles and the run
// stops early, wait a minute and run it again: it resumes.
//
// Usage:
//   node scripts/fetch-wikipedia-history.mjs           fetch pages not yet cached
//   node scripts/fetch-wikipedia-history.mjs --force   re-fetch and re-parse pages already marked "ok"
//                                                      (the cache keeps only parsed contests, not page text).
//                                                      An interrupted --force run resumes on the next --force.
// Env HISTORY_DUMP=<dir>: save every fetched page's wikitext there, and read a page from there instead of
// fetching it when the file already exists (for offline re-parsing while working on the parser).
//
// Box selection: only a general-election box is accepted. Primaries, runoffs, conventions and boxes for a
// different office are skipped; a box must have both a Democratic and a Republican line unless the race is
// known to be uncontested, and a box whose major-party lines all share one party (a primary) is never used.
// Among the remaining boxes the one whose title names the general election or the page wins. When no box
// qualifies, the page's {{Infobox election}} nominees are used instead. Box and infobox winners are compared
// and disagreements are logged.
import fs from "node:fs";
import path from "node:path";
import { STATE_NAMES, cleanName, parseBoxes, splitFields, stripRefs, templateEnd, wikitextMany } from "./wiki.mjs";
import { bucketWikiParty } from "../src/lib/live.ts";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const CACHE = path.join(ROOT, "data", "raw", "wikipedia", "statewide.json");
const CANDIDATES = path.join(ROOT, "data", "raw", "cand", "candidates_2006-2024.tsv");
const FORCE = process.argv.includes("--force");
const DUMP = process.env.HISTORY_DUMP || null;

const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, "utf8")) : { pages: {}, contests: [] };
cache.pages ||= {};
cache.contests ||= [];

// A --force run is identified by its start time; pages re-parsed in it are stamped with that id so an interrupted
// run resumes where it stopped. A finished run is cleared, so the next --force starts over.
if (FORCE) {
  cache.forceRun ||= { id: new Date().toISOString(), parsed: {} };
  console.log(`--force: run ${cache.forceRun.id} (${Object.keys(cache.forceRun.parsed).length} pages already re-parsed)`);
}
const isDone = (t) => cache.pages[t] === "ok" && (!FORCE || cache.forceRun.parsed[t]);

function save() {
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(cache));
}

// Governor elections the four-year back-extension misses because the state still had two-year terms then:
// Arkansas until 1986, Rhode Island until 1994, and Illinois's one-off two-year term elected in 1976.
const EARLY_GOVERNOR_YEARS = { AR: [1976, 1980, 1984], RI: [1976, 1980, 1984, 1988, 1992], IL: [1976] };

/** Years each state elected a governor, 2006–2024, from the candidates dataset; extended backwards on a four-year cycle. */
/** Governor specials that the every-four-years pattern cannot infer. */
const GOVERNOR_SPECIALS = [
  ["UT", 2010],
  ["OR", 2016],
];

/** State-years the candidates dataset already covers (regular general elections). */
const candidateGovernors = new Set();

function governorYears() {
  const years = {};
  const lines = fs.readFileSync(CANDIDATES, "utf8").split(/\r?\n/);
  const header = lines[0].split("\t");
  const iYear = header.indexOf("year");
  const iState = header.indexOf("state");
  const iOffice = header.indexOf("office");
  const iType = header.indexOf("type");
  for (const line of lines.slice(1)) {
    const c = line.split("\t").map((x) => x.replace(/^"|"$/g, ""));
    if (c[iOffice] !== "G" || c[iType] !== "G") continue;
    const y = Math.round(Number(c[iYear]));
    if (y % 2) continue;
    (years[c[iState]] ||= new Set()).add(y);
    candidateGovernors.add(`${c[iState]}|${y}`);
  }
  const out = {};
  for (const [abbr, set] of Object.entries(years)) {
    const known = [...set].sort();
    const every2 = known.length >= 8; // New Hampshire and Vermont
    const all = new Set(known);
    for (const y of known) for (let b = y - (every2 ? 2 : 4); b >= 1976; b -= every2 ? 2 : 4) all.add(b);
    for (const y of EARLY_GOVERNOR_YEARS[abbr] ?? []) all.add(y);
    out[abbr] = [...all].sort();
  }
  return out;
}

const OFFICES = [
  { id: "attorney_general", label: "Attorney General", titles: (y, st) => [`${y} ${st} Attorney General election`, `${y} ${st} attorney general election`] },
  { id: "secretary_of_state", label: "Secretary of State", titles: (y, st) => [`${y} ${st} Secretary of State election`, `${y} ${st} secretary of state election`] },
  { id: "lieutenant_governor", label: "Lieutenant Governor", titles: (y, st) => [`${y} ${st} lieutenant gubernatorial election`, `${y} ${st} Lieutenant Governor election`] },
  { id: "treasurer", label: "Treasurer", titles: (y, st) => [`${y} ${st} Treasurer election`, `${y} ${st} State Treasurer election`, `${y} ${st} treasurer election`] },
  { id: "auditor", label: "Auditor", titles: (y, st) => [`${y} ${st} Auditor election`, `${y} ${st} State Auditor election`, `${y} ${st} auditor election`] },
  { id: "comptroller", label: "Comptroller", titles: (y, st) => [`${y} ${st} Comptroller election`, `${y} ${st} Controller election`, `${y} ${st} State Comptroller election`] },
];

// What each office's box titles look like, and which other offices share its pages.
const OFFICE_WORDS = {
  governor: /gubernatorial|governor/i,
  attorney_general: /attorney general/i,
  secretary_of_state: /secretary of (the )?state/i,
  lieutenant_governor: /lieutenant|lt\.? gov/i,
  treasurer: /treasurer/i,
  auditor: /auditor/i,
  comptroller: /comptroller|controller/i,
};

// Races whose general election did not have one Democrat facing one Republican, keyed "ABBR year office": only one
// major party ran (against minor parties, write-ins or nobody), or a top-two general matched two candidates of one
// party (CA 2018). A box for one of these may lack a D or R line; every other race needs both. Each entry was
// checked against its page. Not listed on purpose: VT 2014 and 2022 lieutenant governor, where the box lists the
// Progressive/Democratic fusion nominee (Corren, Zuckerman) only as Progressive, which would misstate the party.
const KNOWN_UNCONTESTED = new Set([
  "AL 2022 lieutenant_governor", "AL 2022 treasurer", "AL 2022 auditor",
  "AR 2018 treasurer",
  "CA 2018 lieutenant_governor", // Kounalakis (D) vs Hernandez (D)
  "IA 2018 attorney_general",
  "MD 2010 attorney_general",
  "MA 2006 secretary_of_state", "MA 2006 auditor",
  "NE 2022 attorney_general", "NE 2022 secretary_of_state", "NE 2022 treasurer", "NE 2022 auditor",
  "NM 2022 auditor",
  "NC 2012 attorney_general",
  "ND 2024 treasurer",
  "OK 2022 attorney_general",
  "RI 2010 lieutenant_governor",
  "SC 2022 attorney_general", "SC 2022 treasurer",
  "SD 2014 attorney_general", "SD 2014 auditor", "SD 2022 attorney_general",
  "VT 2014 secretary_of_state", "VT 2014 treasurer", "VT 2014 auditor",
  "WA 2016 attorney_general", // Ferguson (D) vs Trumbull (L), top-two
  "WA 2020 lieutenant_governor", // Heck (D) vs Liias (D), top-two
  "WV 2000 attorney_general", "WV 2000 secretary_of_state", "WV 2024 treasurer",
  "WY 2014 secretary_of_state",
  // One major party only, on combined pages that several office titles redirect to.
  "AL 2014 treasurer", "AL 2018 treasurer",
  "AR 2010 attorney_general",
  "ID 2010 attorney_general",
  "MA 2002 attorney_general", "MA 2002 auditor",
  "NE 2018 attorney_general",
  "ND 2016 auditor",
  "OK 2018 treasurer",
  "RI 2018 attorney_general",
  "SC 2022 comptroller",
  "UT 2020 treasurer", "UT 2020 auditor",
  "WY 2006 secretary_of_state", "WY 2010 treasurer", "WY 2010 auditor", "WY 2014 treasurer", "WY 2014 auditor",
]);

/** Plain text of a box title (refs, links and a half-cut <ref ...> removed). */
function cleanTitle(t) {
  return stripRefs(t)
    .replace(/<ref[\s\S]*$/i, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]?/g, "$2")
    .replace(/'''?/g, "")
    .trim();
}

/**
 * Votes, percentages and party labels are sometimes bold ('''1,653,126''', and party = '''Total''' in New York fusion
 * boxes); unwrap them so numbers parse and a bold "Total" row is not added to the candidate a second time.
 */
function unboldFields(text) {
  return text.replace(/(\|\s*(?:votes|percentage|party|popular_vote\d*|percentage\d*)\s*=\s*)'''?\s*([^'|}\n]*?)\s*'''?(?=\s*[|}\n])/gi, "$1$2");
}

// Offices this script never collects. A box titled for one of them (typically on a combined "elections in <state>"
// page that a missing office page redirects to) is a different race.
const OTHER_OFFICES = /senate|congress|house|representative|president|superintendent|inspector|commission|board of|school|mayor|court|justice|judge|legislat|assembly|district|amendment|proposition|measure|referendum|initiative|regent|land office|insurance|agricultur|labor|public service|railroad|clerk|sheriff|county|council/i;

/** Which collected office a box title names, "other" for another office, or null when it names none. */
function titleOffice(t) {
  if (OFFICE_WORDS.lieutenant_governor.test(t)) return "lieutenant_governor";
  for (const [office, re] of Object.entries(OFFICE_WORDS)) if (re.test(t)) return office;
  return OTHER_OFFICES.test(t) ? "other" : null;
}

/**
 * Rank a box as the general election for `job`, or return null when it is not one.
 * 3: title names the general election; 2: title names the page (year, state or office); 1: anything else.
 */
function boxScore(title, job, stateName) {
  const t = title.toLowerCase();
  if (/primary|primaries|runoff|run-off|caucus|convention|nominat|recall|straw|poll/.test(t)) return null;
  // A box titled for another office (lieutenant governor on a governor page, the Senate race on a combined page).
  const office = titleOffice(t);
  if (office && office !== job.office) return null;
  const years = [...t.matchAll(/\b(19|20)\d\d\b/g)].map((m) => Number(m[0]));
  const otherYear = years.length > 0 && !years.includes(job.year);
  let score = /general/.test(t) ? 3 : years.includes(job.year) || t.includes(stateName.toLowerCase()) || OFFICE_WORDS[job.office].test(t) ? 2 : 1;
  if (otherYear) score -= 2; // a box titled for another year is a stray (or a mislabelled primary)
  return score;
}

/** { hasD, hasR, majors } for a contest's candidates. */
function majorParties(cands) {
  const majors = cands.filter((c) => c.party === "D" || c.party === "R");
  return { hasD: majors.some((c) => c.party === "D"), hasR: majors.some((c) => c.party === "R"), majors };
}

/** The {{Infobox election}} nominees of a page as a contest, or null. */
function parseInfobox(text) {
  const i = text.search(/\{\{\s*Infobox election/i);
  if (i < 0) return null;
  const end = templateEnd(text, i);
  if (end < 0) return null;
  const fields = {};
  for (const part of splitFields(text.slice(i + 2, end - 2)).slice(1)) {
    const eq = part.indexOf("=");
    if (eq > 0) fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
  }
  const num = (s) => {
    const v = stripRefs(s ?? "").replace(/'''?/g, "").replace(/[,\s%]/g, "");
    return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
  };
  const cands = [];
  for (let k = 1; k <= 6; k++) {
    if (!fields[`nominee${k}`] && !fields[`candidate${k}`]) continue;
    const { name, incumbent } = cleanName(fields[`nominee${k}`] ?? fields[`candidate${k}`]);
    if (!name || /[{}<>|[\]]/.test(name)) continue;
    const partyText = stripRefs(fields[`party${k}`] ?? "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2");
    const party = bucketWikiParty(partyText) ?? "O";
    cands.push({ name, party, label: partyText.replace(/\{\{|\}\}/g, "").trim(), votes: num(fields[`popular_vote${k}`]), pct: num(fields[`percentage${k}`]), incumbent, winner: false });
  }
  if (!cands.length || cands.every((c) => c.votes == null)) return null;
  cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
  // Total from the leader's share when given (so minor candidates are counted as Other), else the sum.
  const sum = cands.reduce((a, c) => a + (c.votes ?? 0), 0);
  const lead = cands[0];
  const fromPct = lead.votes != null && lead.pct ? Math.round((lead.votes * 100) / lead.pct) : null;
  const total = fromPct != null && fromPct >= sum && fromPct < sum * 1.5 ? fromPct : sum;
  const parties = { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0 };
  for (const c of cands) parties[c.party] += c.votes ?? 0;
  parties.O += total - sum;
  return { title: "infobox", district: null, cands, parties, total, names: [fields.election_name ?? "", fields.title ?? ""].map(cleanTitle) };
}

/** Display name without incumbency notes or a running mate ("A / B", "A (B)"). */
function displayName(c) {
  let n = c.name;
  let incumbent = !!c.incumbent;
  n = n.replace(/\s*\((inc\.?|i|incumbents?)\)/gi, () => {
    incumbent = true;
    return "";
  });
  n = n.split(/\s*\/\s*/)[0];
  n = n.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+/g, " ").trim();
  return { ...c, name: n || c.name, incumbent };
}

const letters = (n) => n.normalize("NFD").toUpperCase().replace(/\b(JR|SR|II|III|IV)\b\.?/g, "").replace(/[^A-Z ]/g, "").trim();
const lastWord = (n) => letters(n).split(/\s+/).pop() ?? "";
/** Whether two spellings plausibly name the same person ("Pierre S. duPont IV" / "Pete du Pont"). */
function samePerson(a, b) {
  const ca = letters(a).replace(/ /g, "");
  const cb = letters(b).replace(/ /g, "");
  return ca.includes(lastWord(b)) || cb.includes(lastWord(a));
}

/** Pick the general-election contest of a page for `job`: { box, how } or null. Logs what it rejected. */
function chooseContest(text, job, pageTitle) {
  const stateName = STATE_NAMES[job.abbr];
  const key = `${job.abbr} ${job.year} ${job.office}`;
  const all = parseBoxes(text, { includeAll: true }).filter((b) => !b.district && (b.total != null || b.cands.some((c) => c.pct != null)));
  // On a combined page (races for several offices, usually where a missing office page redirects) only a box that
  // names the office counts.
  const offices = new Set(
    all
      .map((b) => cleanTitle(b.title))
      .filter((t) => !/primary|runoff|convention/i.test(t))
      .map(titleOffice)
      .filter(Boolean),
  );
  const combined = offices.size > 1;
  const ok = [];
  const rejected = [];
  for (const b of all) {
    const title = cleanTitle(b.title);
    const score = boxScore(title, job, stateName);
    if (score == null) continue;
    if (combined && titleOffice(title) !== job.office) continue;
    const { hasD, hasR, majors } = majorParties(b.cands);
    const known = KNOWN_UNCONTESTED.has(key);
    // A general between one major party and an independent or third party (Alaska 2014: Walker I vs Parnell R).
    // Primaries never qualify: their candidates share one party, so they have several major lines or none.
    const independentRace = majors.length === 1 && b.cands.some((c) => c.party === "I" || c.party === "O");
    if (majors.length > 1 && !(hasD && hasR) && !known) continue; // every major-party line is one party: a primary
    if (!(hasD && hasR) && !known && !independentRace) {
      rejected.push(title || "(untitled)");
      continue;
    }
    ok.push({ box: { ...b, title }, score });
  }
  ok.sort((a, b) => b.score - a.score || (b.box.total ?? 0) - (a.box.total ?? 0));
  const info = parseInfobox(text);
  let pick = ok[0]?.box ?? null;
  let how = "box";
  // The infobox must be about this office too (not, say, the Senate race on a combined page).
  if (!pick && info && !combined && info.names.every((n) => [null, job.office].includes(titleOffice(n)))) {
    const { hasD, hasR, majors } = majorParties(info.cands);
    if ((hasD && hasR) || (majors.length <= 1 && KNOWN_UNCONTESTED.has(key))) {
      pick = info;
      how = "infobox";
    }
  }
  if (rejected.length && !ok.length) console.warn(`  ${key}: no D+R general box (${rejected.join(" / ")})${pick ? "; used the infobox" : ""}`);
  if (!pick) {
    console.warn(`  ${key}: no general-election result on "${pageTitle}"`);
    return null;
  }
  // Cross-check the winner against the infobox.
  if (how === "box" && info && pick.cands[0] && info.cands[0]) {
    const a = displayName(pick.cands[0]).name;
    const b = displayName(info.cands[0]).name;
    if (!samePerson(a, b) || pick.cands[0].party !== info.cands[0].party) console.warn(`  ${key}: DOUBT box winner ${pick.cands[0].name} (${pick.cands[0].party}) but infobox leader ${info.cands[0].name} (${info.cands[0].party})`);
  }
  // Blank, void and over/under votes (Massachusetts boxes list "Blank votes") are not votes for anyone.
  const notVotes = pick.cands.filter((c) => /^(blank|blanks|blank votes|blank ballots|void|spoiled|invalid|rejected|over ?votes?|under ?votes?)$/i.test(c.name.trim()));
  if (notVotes.length) {
    const parties = { ...pick.parties };
    let total = pick.total;
    for (const c of notVotes) {
      parties[c.party] -= c.votes ?? 0;
      if (total != null) total -= c.votes ?? 0;
    }
    pick = { ...pick, cands: pick.cands.filter((c) => !notVotes.includes(c)), parties, total };
  }
  const top = pick.cands[0];
  if (top?.votes != null && top.pct != null && pick.total) {
    const share = (top.votes / pick.total) * 100;
    if (Math.abs(share - top.pct) > 3) console.warn(`  ${key}: DOUBT leader ${top.name} has ${share.toFixed(1)}% of the summed votes but the box says ${top.pct}%`);
  }
  if (top && top.votes == null) console.warn(`  ${key}: DOUBT leader ${top.name} has no vote count`);
  for (const c of pick.cands) if ((c.party === "D" || c.party === "R") && c.votes == null) console.warn(`  ${key}: DOUBT ${c.party} candidate ${c.name} has no vote count`);
  return { box: { ...pick, cands: pick.cands.map(displayName) }, how };
}

function record(abbr, year, office, label, title, box, how) {
  cache.contests = cache.contests.filter((c) => !(c.abbr === abbr && c.year === year && c.office === office));
  cache.contests.push({ abbr, year, office, label, title, source: how, total: box.total, parties: box.parties, cands: box.cands.slice(0, 8) });
}
function forget(abbr, year, office) {
  cache.contests = cache.contests.filter((c) => !(c.abbr === abbr && c.year === year && c.office === office));
}

const govYears = governorYears();
const jobs = [];
for (const [abbr, name] of Object.entries(STATE_NAMES)) {
  for (const y of govYears[abbr] ?? []) {
    // Before 2006 every governor race comes from Wikipedia; from 2006 only races the candidates dataset lacks
    // (Rhode Island 2010 and Alaska 2014, both won by independents).
    if (y < 2006 || !candidateGovernors.has(`${abbr}|${y}`))
      jobs.push({ abbr, year: y, office: "governor", label: "Governor", titles: [`${y} ${name} gubernatorial election`] });
    if (y >= 2000) for (const o of OFFICES) jobs.push({ abbr, year: y, office: o.id, label: o.label, titles: o.titles(y, name) });
  }
}
for (const [abbr, y] of GOVERNOR_SPECIALS) {
  const name = STATE_NAMES[abbr];
  jobs.push({ abbr, year: y, office: "governor", label: "Governor", titles: [`${y} ${name} gubernatorial special election`, `${y} ${name} gubernatorial election`] });
}
console.log(`${jobs.length} page lookups (${Object.keys(cache.pages).length} titles already known)`);

const dumpFile = (t) => path.join(DUMP, `${t.replace(/[^\w]+/g, "_")}.txt`);
async function getTexts(titles) {
  const out = new Map();
  const need = [];
  for (const t of titles) {
    if (DUMP && fs.existsSync(dumpFile(t))) {
      const s = fs.readFileSync(dumpFile(t), "utf8");
      out.set(t, s === "\u0000MISSING" ? null : s);
    } else need.push(t);
  }
  if (need.length) {
    const got = await wikitextMany(need);
    for (const [t, s] of got) {
      out.set(t, s);
      if (DUMP) {
        fs.mkdirSync(DUMP, { recursive: true });
        fs.writeFileSync(dumpFile(t), s ?? "\u0000MISSING");
      }
    }
  }
  return out;
}

// Resolve every job's first unseen title in batches; a job whose first title is missing falls back to its next title.
let pending = jobs.map((job) => ({ job, idx: 0 }));
let complete = true;
while (pending.length) {
  const want = [];
  for (const p of pending) {
    while (p.idx < p.job.titles.length && cache.pages[p.job.titles[p.idx]] === "missing") p.idx += 1;
    if (p.idx >= p.job.titles.length) continue;
    const t = p.job.titles[p.idx];
    if (isDone(t)) continue; // parsed on an earlier run (or earlier in this --force run)
    want.push(t);
  }
  const unique = [...new Set(want)];
  if (!unique.length) break;
  console.log(`fetching ${unique.length} pages in ${Math.ceil(unique.length / 50)} requests (${pending.length} jobs open)`);
  const texts = await getTexts(unique);
  const next = [];
  for (const p of pending) {
    if (p.idx >= p.job.titles.length) continue;
    const t = p.job.titles[p.idx];
    if (isDone(t) && !texts.has(t)) continue;
    if (!texts.has(t)) {
      next.push(p); // transient failure; retry in the next round
      continue;
    }
    const text = texts.get(t);
    if (text === null) {
      cache.pages[t] = "missing";
      p.idx += 1;
      if (p.idx < p.job.titles.length) next.push(p);
      continue;
    }
    cache.pages[t] = "ok";
    if (FORCE) cache.forceRun.parsed[t] = true;
    const chosen = chooseContest(unboldFields(text), p.job, t);
    if (chosen) record(p.job.abbr, p.job.year, p.job.office, p.job.label, t, chosen.box, chosen.how);
    else forget(p.job.abbr, p.job.year, p.job.office);
  }
  save();
  if (next.length === pending.length) {
    console.warn("no progress; stopping (Wikipedia may be throttling). Wait a minute and re-run to continue.");
    complete = false;
    break;
  }
  pending = next;
}
if (FORCE && complete) delete cache.forceRun;
save();
const byOffice = {};
for (const c of cache.contests) byOffice[c.office] = (byOffice[c.office] ?? 0) + 1;
console.log(`done: ${cache.contests.length} contests cached in ${path.relative(ROOT, CACHE)}`, byOffice);
