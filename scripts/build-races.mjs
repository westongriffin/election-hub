#!/usr/bin/env node
// Builds public/data/races/XX.json (StateRaces, kind "races"): every President (state contest), U.S. Senate, U.S. House
// and governor contest in each state, with every candidate line, 1976-2026; and public/data/races/US.json with the
// national presidential contest per year and the electoral votes cast in each state.
//
//   node scripts/build-races.mjs            full build from data/raw (MEDSL, candidates dataset, Wikipedia cache) + live 2026
//                                            (Wikipedia pages used for corrections and 2025-26 specials are fetched once
//                                            into data/raw/wikipedia/races-pages.json)
//   node scripts/build-races.mjs --live     only replace the 2026 races in the existing files from public/live/2026.json
//                                            (used automatically when data/raw is missing, e.g. in the deploy workflow)
//
// Then run scripts/build-catalog.mjs to attach person ids (pid) and rebuild people/search/offices/index.
// Contract: src/lib/datafiles.ts. Name display: scripts/names.mjs. Party rules: copied from scripts/build-data.mjs
// (kept identical; the validation at the end compares every comparable total with src/data/elections.json).
import fs from "node:fs";
import path from "node:path";
import { readCsvObjects, num, STATES, ABBRS } from "./lib.mjs";
import { titleCase, fixRawName, personKey, samePerson, checkCounts } from "./names.mjs";
import { wikitextMany, parseBoxes, templateEnd, splitFields, stripRefs } from "./wiki.mjs";
import { fmtStamp } from "../src/lib/format.ts";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const RAW = path.join(ROOT, "data", "raw");
const raw = (...p) => path.join(RAW, ...p);
const OUT_DIR = path.join(ROOT, "public", "data", "races");
const LIVE_FILE = path.join(ROOT, "public", "live", "2026.json");
const WIKI_CACHE = path.join(RAW, "wikipedia", "races-pages.json");
const ELECTIONS = path.join(ROOT, "src", "data", "elections.json");
const GENERATED = new Date().toISOString();
const STATE_NAME = Object.fromEntries(STATES.map(([a, n]) => [a, n]));
const LIVE_ONLY = process.argv.includes("--live") || !fs.existsSync(raw("medsl", "1976-2024-president.csv"));

const warnings = [];
const warn = (m) => warnings.push(m);

// ---------------------------------------------------------------------------
// Sources (ids for src/lib/sources.ts) and their pages
// ---------------------------------------------------------------------------
const SRC = {
  "medsl-president": "https://doi.org/10.7910/DVN/42MVDX",
  "medsl-senate": "https://doi.org/10.7910/DVN/PEJ5QU",
  "medsl-house": "https://doi.org/10.7910/DVN/IG0UN2",
  candidates: "https://doi.org/10.7910/DVN/DGDRDT",
  openamerica: "https://openamerica.io/elections/api/",
};
const wikiUrl = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2C/g, ",").replace(/%27/g, "'")}`;

// ---------------------------------------------------------------------------
// Party classification: identical to scripts/build-data.mjs (see the comments there for each rule).
// ---------------------------------------------------------------------------
const PARTIES = ["D", "R", "L", "G", "I", "O"];
const NON_VOTE = /^(BLANK|VOID|OVER ?VOTE|UNDER ?VOTE|EXHAUSTED|SPOILED|TOTAL|BLANKS|NOT DESIGNATED)/;
const NAME_OVERRIDES = [
  [/HARRIS, KAMALA/, "D"], [/TRUMP, DONALD/, "R"], [/KENNEDY, ROBERT F/, "I"],
  [/ROGER F\. WICKER/, "R"], [/TY PINKINS/, "D"], [/JACKY S\. ROSEN/, "D"], [/^SAM BROWN$/, "R"],
  [/CYNTHIA M\. LUMMIS/, "R"], [/MERAV BEN DAVID/, "D"],
  [/MURKOWSKI/, "R"], [/TSHIBAKA, KELLY/, "R"], [/CHESBRO, PATRICIA/, "D"], [/KELLEY, BUZZ/, "R"],
  [/^J KATZEN$/, "R"], [/^SHELLEY SEKULA GIBBS$/, "R"],
];
const PARTY_LABELS = new Map([
  ["DFL", "D"], ["DEMOCRATIC-FARMER-LABOR", "D"], ["DEMOCRATIC-FARM-LABOR", "D"],
  ["GOP", "R"], ["INDEPENDENT-REPUBLICAN", "R"], ["RE", "R"],
  ["CONNECTICUT FOR LIEBERMAN", "I"], ["BY PETITION", "I"], ["RICK BECKER", "I"],
]);
const LABEL_EXCEPTIONS = [[/^STEIN, JILL$|^JILL STEIN$/, "G"], [/^JOHN MERTENS$/, "O"]];
const SIMPLIFIED = { DEMOCRAT: "D", REPUBLICAN: "R", LIBERTARIAN: "L" };
function bucketDetailed(p) {
  if (PARTY_LABELS.has(p)) return PARTY_LABELS.get(p);
  if (/DEMOCRAT/.test(p) && !/SOCIALIST|NATIONAL DEMOCRAT|ALOHA/.test(p)) return "D";
  if (/REPUBLICAN/.test(p) && !/INDEPENDENT.?REPUBLICAN/.test(p)) return "R";
  if (/LIBERTARIAN/.test(p)) return "L";
  if (/\bGREEN/.test(p) && !/GREEN TEA|PRESERVE GREEN|GREEN SPACE/.test(p)) return "G";
  if (
    (/^INDEPENDENT/.test(p) || /^(UNAFFILIATED|NO PARTY|NO PARTY AFFILIATION|NO PARTY PREFERENCE|NONPARTISAN|NON-PARTISAN|NONE|PETITION|NOMINATED BY PETITION|NOMINATION PAPERS)$/.test(p)) &&
    !/AMERICAN|PARTY OF|REPUBLICAN|DEMOCRAT|GREEN|REFORM|CONSERVATIVE|PROGRESSIVE|LIBERTY|CITIZENS|INDEPENDENCE/.test(p)
  )
    return "I";
  return null;
}
function bucketParty(partyRaw, candidateRaw, writein, simplifiedRaw) {
  const p = String(partyRaw || "").toUpperCase().trim();
  const c = String(candidateRaw || "").toUpperCase().trim();
  const s = String(simplifiedRaw || "").toUpperCase().trim();
  void writein;
  if (PARTY_LABELS.has(p)) for (const [re, bucket] of LABEL_EXCEPTIONS) if (re.test(c)) return bucket;
  if (p !== "") {
    const b = bucketDetailed(p);
    if (b) return b;
  }
  if (SIMPLIFIED[s]) return SIMPLIFIED[s];
  if (p === "") for (const [re, bucket] of NAME_OVERRIDES) if (re.test(c)) return bucket;
  return "O";
}
const isNonVote = (c, p) => NON_VOTE.test(String(c || "").toUpperCase().trim()) || NON_VOTE.test(String(p || "").toUpperCase().trim());
const normName = (n) => String(n || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
function candParty(party, formal) {
  const p = String(party || "").trim();
  const f = String(formal || "").toUpperCase();
  if (/^W-I/.test(f)) return "O";
  if (p === "D" || /^D\b|DFL|DEMOCRAT/.test(f)) return "D";
  if (p === "R" || /^R\b|REPUBLICAN/.test(f)) return "R";
  if (p === "Lbt" || p === "L" || /LIBERTARIAN|^LBT/.test(f)) return "L";
  if (p === "Grn" || p === "G" || /GREEN|^GRN|^GRE$/.test(f)) return "G";
  if (p === "I" || p === "NPA" || /^I$|^NPA$|^INDEPENDENT$|^UNAFFILIATED$|^NON-?PARTISAN$/.test(f)) return "I";
  return "O";
}
const candPartyLabel = (bucket, formal) => ({ D: "DEMOCRAT", R: "REPUBLICAN", L: "LIBERTARIAN", G: "GREEN", I: "INDEPENDENT" })[bucket] ?? (formal || "OTHER");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const round2 = (x) => Math.round(x * 100) / 100;
const ACRONYMS = new Set(["DFL", "GOP", "AIP", "US", "U.S.", "USA", "NJ", "NY", "DC", "SWP", "CPUSA", "NLP"]);
/** "WORKING FAMILIES" -> "Working Families"; candidates-dataset codes ("D", "Lbt") -> names. */
function labelCase(label) {
  const s = String(label || "").trim();
  if (!s) return undefined;
  const CODES = { D: "Democratic", R: "Republican", LBT: "Libertarian", L: "Libertarian", GRN: "Green", G: "Green", I: "Independent", NPA: "No party affiliation", "W-I": "Write-in" };
  if (CODES[s.toUpperCase()]) return CODES[s.toUpperCase()];
  if (s !== s.toUpperCase()) return s.replace(/ \(United States\)$/, "");
  return s
    .split(/(\s+|-|\/)/)
    .map((w) => (ACRONYMS.has(w) ? w : w.toLowerCase().replace(/(^|[^\p{L}])(\p{Ll})/gu, (_, a, c) => a + c.toUpperCase())))
    .join("")
    .replace(/\bOf\b/g, "of").replace(/\bThe\b(?!^)/g, "the").replace(/\bFor\b/g, "for").replace(/\bAnd\b/g, "and")
    .replace(/^the\b/, "The");
}

const PLACEHOLDER = [
  [/^(WRITE[- ]?INS?|WRITEIN|OTHER WRITE-?INS?|WRITE-IN VOTES|MISC(ELLANEOUS)? WRITE-?INS?|UNQUALIFIED WRITE-?INS?)$/, "Write-ins", true],
  [/^SCATTER(ING|ED)?$/, "Scattering", true],
  [/^(OTHER|OTHERS)$/, "Other", false],
  [/^ALL OTHERS?$/, "All others", false],
  [/^OTHER \(NOT ITEMISED\)$/, "Other (not itemised)", false],
  [/^NONE OF (THESE|THE) CANDIDATES$/, "None of these candidates", false],
];

/** Display name, and whether the line is a write-in placeholder rather than a person. */
function displayName(rawName, writein, year, state) {
  const up = String(rawName || "").trim().toUpperCase();
  if (!up) return { name: writein ? "Write-ins" : "Other", placeholder: true, writein };
  for (const [re, name, w] of PLACEHOLDER) if (re.test(up)) return { name, placeholder: true, writein: w || writein };
  return { name: titleCase(rawName, year, state), placeholder: false, writein };
}

/**
 * Collapse source lines into candidates, as build-data.mjs tallyContest does (fusion lines merged; a candidate with any
 * D or R line goes to the major line with more votes, else to their largest line), keeping every candidate and line.
 * rows: { candidate, party, simplified, votes, writein, label?, inc? }
 */
function makeCands(rows, year, state) {
  const by = new Map();
  for (const r of rows) {
    if (isNonVote(r.candidate, r.party)) continue;
    const votes = num(r.votes);
    const key = normName(fixRawName(r.candidate, year, state)) || `__${r.party}`;
    const bucket = bucketParty(r.party, r.candidate, r.writein, r.simplified);
    let c = by.get(key);
    if (!c) {
      c = { raw: r.candidate, votes: 0, any: false, buckets: {}, lines: new Map(), writein: String(r.writein).toUpperCase() === "TRUE", inc: false };
      by.set(key, c);
    }
    if (votes != null) {
      c.votes += votes;
      c.any = true;
    }
    c.buckets[bucket] = (c.buckets[bucket] || 0) + (votes ?? 0);
    const label = r.label ?? r.party;
    if (label) c.lines.set(label, (c.lines.get(label) || 0) + (votes ?? 0));
    if (r.inc) c.inc = true;
  }
  // rows -> candidates keeps the display name; the source winner flag is applied by candWinner
  const out = [];
  for (const c of by.values()) {
    const lines = Object.entries(c.buckets);
    const major = lines.filter(([b]) => b === "D" || b === "R");
    const party = (major.length ? major : lines).sort((a, b) => b[1] - a[1])[0][0];
    const d = displayName(c.raw, c.writein, year, state);
    const lab = [...c.lines].sort((a, b) => b[1] - a[1]);
    const cand = { name: d.name, party, votes: c.any ? c.votes : null, pct: null };
    if (lab.length) cand.partyLabel = labelCase(lab[0][0]);
    if (lab.length > 1) cand.lines = lab.map(([l, v]) => ({ label: labelCase(l), votes: v }));
    if (d.writein) cand.writein = true;
    if (c.inc) cand.inc = true;
    if (d.placeholder) cand._placeholder = true;
    out.push(cand);
  }
  return out;
}

/** Order candidates, compute total and shares, set the winner. winner: "top" | null | (cands) => cand */
function finish(cands, { winner = "top", total = null } = {}) {
  cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
  const sum = cands.reduce((s, c) => s + (c.votes ?? 0), 0);
  const t = total ?? (cands.some((c) => c.votes != null) ? sum : null);
  for (const c of cands) c.pct = t && c.votes != null ? round2((c.votes / t) * 100) : null;
  if (winner === "top" && cands.length && !cands[0]._placeholder && (cands[0].votes ?? 0) > 0) {
    if (!(cands[1] && cands[1].votes === cands[0].votes)) cands[0].winner = true;
  } else if (typeof winner === "function") {
    const w = winner(cands);
    if (w) w.winner = true;
  }
  for (const c of cands) delete c._placeholder;
  return t;
}

/** Field order for the output (stable diffs). */
function candOut(c) {
  const o = { name: c.name };
  if (c.pid) o.pid = c.pid;
  o.party = c.party;
  if (c.partyLabel) o.partyLabel = c.partyLabel;
  o.votes = c.votes;
  o.pct = c.pct;
  if (c.winner) o.winner = true;
  if (c.advanced && !c.winner) o.advanced = true;
  if (c.inc) o.inc = true;
  if (c.writein) o.writein = true;
  if (c.lines) o.lines = c.lines;
  if (c.ev != null) o.ev = c.ev;
  return o;
}

const OFFICE_LABEL = { president: "President", senate: "U.S. Senate", house: "U.S. House", governor: "Governor" };
const OFFICE_ORDER = { president: 0, senate: 1, governor: 2, house: 3 };

function raceId({ year, state, office, seat, special, stage }) {
  return [year, state, office, seat, special && seat !== "special" ? "special" : null, stage !== "general" ? stage : null].filter(Boolean).join("-");
}

function makeRace(o) {
  const r = {
    id: raceId({ year: o.year, state: o.state, office: o.office, seat: o.seat, special: o.special, stage: o.stage ?? "general" }),
    year: o.year,
  };
  if (o.date) r.date = o.date;
  r.state = o.state;
  r.office = o.office;
  r.officeLabel = o.officeLabel ?? OFFICE_LABEL[o.office];
  if (o.seat) r.seat = o.seat;
  r.stage = o.stage ?? "general";
  if (o.special) r.special = true;
  r.cands = o.cands.map(candOut);
  r.total = o.total ?? null;
  if (o.seats) r.seats = o.seats;
  if (o.era) r.era = o.era;
  if (o.ev) r.ev = o.ev;
  if (o.evSrc) r.evSrc = o.evSrc;
  if (o.evUrl) r.evUrl = o.evUrl;
  r.src = o.src;
  if (o.url) r.url = o.url;
  if (o.note) r.note = o.note;
  return r;
}

const pad2 = (d) => String(d).padStart(2, "0");

// ---------------------------------------------------------------------------
// Redistricting eras for U.S. House districts: first election year of the map in force.
// Regular maps follow each census (first used 1972, 1982, ..., 2022). Mid-decade redraws are listed by hand with a source;
// "checked: false" marks entries taken from the case history that still need a published confirmation.
// ---------------------------------------------------------------------------
const REGULAR_ERAS = [1972, 1982, 1992, 2002, 2012, 2022];
const W26 = "https://en.wikipedia.org/wiki/2025%E2%80%932026_United_States_redistricting";
const MID_DECADE = [
  { state: "CA", year: 1984, basis: "Legislature's revised plan after voters rejected the 1982 plan by referendum (June 1982)", url: wikiUrl("Redistricting in California"), checked: false },
  { state: "LA", year: 1984, basis: "Major v. Treen (1983): New Orleans district redrawn", url: wikiUrl("1984 United States House of Representatives elections in Louisiana"), checked: false },
  { state: "MS", year: 1984, basis: "Jordan v. Winter: court plan revised for 1984 (majority-Black 2nd district)", url: wikiUrl("1984 United States House of Representatives elections in Mississippi"), checked: false },
  { state: "NJ", year: 1984, basis: "Karcher v. Daggett (1983): court-adopted map", url: wikiUrl("1984 United States House of Representatives elections in New Jersey"), checked: true },
  { state: "TX", year: 1984, basis: "Upham v. Seamon: legislature modified the 1982 court plan in 1983", url: wikiUrl("1984 United States House of Representatives elections in Texas"), checked: true },
  { state: "LA", year: 1994, basis: "Hays v. Louisiana: 1992 map struck; legislature's 1994 plan", url: wikiUrl("1994 United States House of Representatives elections in Louisiana"), checked: false },
  { state: "LA", year: 1996, basis: "Hays v. Louisiana: court-drawn plan", url: wikiUrl("1996 United States House of Representatives elections in Louisiana"), checked: false },
  { state: "FL", year: 1996, basis: "Johnson v. Mortham: 3rd district and neighbours redrawn", url: wikiUrl("1996 United States House of Representatives elections in Florida"), checked: false },
  { state: "GA", year: 1996, basis: "Miller v. Johnson (1995): court-drawn plan", url: wikiUrl("1996 United States House of Representatives elections in Georgia"), checked: true },
  { state: "TX", year: 1996, basis: "Bush v. Vera (1996): 13 districts redrawn, November open elections", url: wikiUrl("1996 United States House of Representatives elections in Texas"), checked: true },
  { state: "NC", year: 1998, basis: "Shaw v. Hunt (1996): new plan", url: wikiUrl("1998 United States House of Representatives elections in North Carolina"), checked: true },
  { state: "NY", year: 1998, basis: "Diaz v. Silver (1997): 12th district redrawn", url: wikiUrl("1998 United States House of Representatives elections in New York"), checked: false },
  { state: "VA", year: 1998, basis: "Moon v. Meadows (1997): 3rd district redrawn", url: wikiUrl("1998 United States House of Representatives elections in Virginia"), checked: false },
  { state: "TX", year: 2004, basis: "2003 Texas redistricting (legislature, mid-decade)", url: wikiUrl("2003 Texas redistricting"), checked: true },
  { state: "TX", year: 2006, basis: "LULAC v. Perry (2006): districts 15, 21, 23, 25 and 28 redrawn", url: wikiUrl("2006 United States House of Representatives elections in Texas"), checked: true },
  { state: "GA", year: 2006, basis: "Legislature redrew the map in 2005", url: wikiUrl("2006 United States House of Representatives elections"), checked: true },
  { state: "FL", year: 2016, basis: "League of Women Voters of Florida v. Detzner: court-adopted map", url: wikiUrl("2016 United States House of Representatives elections"), checked: true },
  { state: "NC", year: 2016, basis: "Harris v. McCrory / Cooper v. Harris: 2016 remedial map", url: wikiUrl("Cooper v. Harris"), checked: true },
  { state: "VA", year: 2016, basis: "Personhuballah v. Alcorn: court-drawn map", url: wikiUrl("Wittman v. Personhuballah"), checked: true },
  { state: "PA", year: 2018, basis: "League of Women Voters of Pennsylvania v. Commonwealth (2018): court-drawn map", url: wikiUrl("League of Women Voters of Pennsylvania v. Commonwealth of Pennsylvania"), checked: true },
  { state: "NC", year: 2020, basis: "Harper v. Lewis (2019): legislature's remedial map", url: wikiUrl("2020 United States House of Representatives elections in North Carolina"), checked: true },
  { state: "AL", year: 2024, basis: "Allen v. Milligan (2023): court-drawn map", url: wikiUrl("2024 United States House of Representatives elections"), checked: true },
  { state: "GA", year: 2024, basis: "Legislature's December 2023 remedial map", url: wikiUrl("2024 United States House of Representatives elections"), checked: true },
  { state: "LA", year: 2024, basis: "Robinson v. Ardoin: legislature's 2024 map with a second majority-Black district", url: wikiUrl("2024 United States House of Representatives elections"), checked: true },
  { state: "NC", year: 2024, basis: "Legislature's 2023 map", url: wikiUrl("2024 United States House of Representatives elections"), checked: true },
  { state: "NY", year: 2024, basis: "Legislature's February 2024 map", url: wikiUrl("2024 United States House of Representatives elections"), checked: true },
  { state: "TX", year: 2026, basis: "2025 Texas redistricting (legislature, mid-decade)", url: W26, checked: true },
  { state: "CA", year: 2026, basis: "Proposition 50 (November 2025)", url: W26, checked: true },
  { state: "NC", year: 2026, basis: "Legislature's October 2025 map", url: W26, checked: true },
  { state: "OH", year: 2026, basis: "Ohio Redistricting Commission map (October 2025)", url: W26, checked: true },
  { state: "UT", year: 2026, basis: "Court-ordered map (League of Women Voters v. Utah State Legislature)", url: W26, checked: true },
  { state: "FL", year: 2026, basis: "Legislature's May 2026 map", url: W26, checked: true },
  { state: "TN", year: 2026, basis: "Legislature's May 2026 map", url: W26, checked: true },
  { state: "LA", year: 2026, basis: "Legislature's May 2026 map after Louisiana v. Callais", url: W26, checked: true },
  { state: "AL", year: 2026, basis: "Legislature's map, allowed after the Milligan injunction was lifted (June 2026)", url: W26, checked: true },
];
// Missouri's 2025 map was not used in 2026 (2022 map kept; voters rejected the new map in November 2026); Virginia's
// 2026 amendment was invalidated. Neither changes an era.
function eraFor(state, year) {
  let e = REGULAR_ERAS.filter((y) => y <= year).pop() ?? 1972;
  for (const m of MID_DECADE) if (m.state === state && m.year <= year && m.year > e) e = m.year;
  return e;
}

// ---------------------------------------------------------------------------
// Electoral votes: apportionment by census and the votes actually cast (National Archives).
// ---------------------------------------------------------------------------
const EV_ORDER = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"];
/** Electors per state (House seats + 2; DC 3 under the 23rd Amendment), by apportionment. Source: National Archives,
 *  "Distribution of Electoral Votes" (https://www.archives.gov/electoral-college/allocation) and the 1970-2020 census apportionments. */
const APPORTIONMENT = {
  1970: [9, 3, 6, 6, 45, 7, 8, 3, 3, 17, 12, 4, 4, 26, 13, 8, 7, 9, 10, 4, 10, 14, 21, 10, 7, 12, 4, 5, 3, 4, 17, 4, 41, 13, 3, 25, 8, 6, 27, 4, 8, 4, 10, 26, 4, 3, 12, 9, 6, 11, 3],
  1980: [9, 3, 7, 6, 47, 8, 8, 3, 3, 21, 12, 4, 4, 24, 12, 8, 7, 9, 10, 4, 10, 13, 20, 10, 7, 11, 4, 5, 4, 4, 16, 5, 36, 13, 3, 23, 8, 7, 25, 4, 8, 3, 11, 29, 5, 3, 12, 10, 6, 11, 3],
  1990: [9, 3, 8, 6, 54, 8, 8, 3, 3, 25, 13, 4, 4, 22, 12, 7, 6, 8, 9, 4, 10, 12, 18, 10, 7, 11, 3, 5, 4, 4, 15, 5, 33, 14, 3, 21, 8, 7, 23, 4, 8, 3, 11, 32, 5, 3, 13, 11, 5, 11, 3],
  2000: [9, 3, 10, 6, 55, 9, 7, 3, 3, 27, 15, 4, 4, 21, 11, 7, 6, 8, 9, 4, 10, 12, 17, 10, 6, 11, 3, 5, 5, 4, 15, 5, 31, 15, 3, 20, 7, 7, 21, 4, 8, 3, 11, 34, 5, 3, 13, 11, 5, 10, 3],
  2010: [9, 3, 11, 6, 55, 9, 7, 3, 3, 29, 16, 4, 4, 20, 11, 6, 6, 8, 8, 4, 10, 11, 16, 10, 6, 10, 3, 5, 6, 4, 14, 5, 29, 15, 3, 18, 7, 7, 20, 4, 9, 3, 11, 38, 6, 3, 13, 12, 5, 10, 3],
  2020: [9, 3, 11, 6, 54, 10, 7, 3, 3, 30, 16, 4, 4, 19, 11, 6, 6, 8, 8, 4, 10, 11, 15, 10, 6, 10, 4, 5, 6, 4, 14, 5, 28, 16, 3, 17, 7, 8, 19, 4, 9, 3, 11, 40, 6, 3, 13, 12, 4, 10, 3],
};
const censusFor = (year) => (year <= 1980 ? 1970 : year <= 1988 ? 1980 : year <= 2000 ? 1990 : year <= 2008 ? 2000 : year <= 2020 ? 2010 : 2020);
/** Maine (from 1972) and Nebraska (from 1992) award one elector per district; splits in the data years: */
const DISTRICT_SPLITS = {
  "2008|NE": { R: 4, D: 1, note: "Nebraska's 2nd district elector voted for Barack Obama" },
  "2016|ME": { D: 3, R: 1, note: "Maine's 2nd district elector voted for Donald Trump" },
  "2020|ME": { D: 3, R: 1, note: "Maine's 2nd district elector voted for Donald Trump" },
  "2020|NE": { R: 4, D: 1, note: "Nebraska's 2nd district elector voted for Joe Biden" },
  "2024|ME": { D: 3, R: 1, note: "Maine's 2nd district elector voted for Donald Trump" },
  "2024|NE": { R: 4, D: 1, note: "Nebraska's 2nd district elector voted for Kamala Harris" },
};
/** Electors who did not vote for their state's winner, and abstentions (National Archives results pages). */
const FAITHLESS = {
  "1976|WA": { from: "R", other: [["Ronald Reagan", "R", 1]], note: "One Washington elector pledged to Gerald Ford voted for Ronald Reagan" },
  "1988|WV": { from: "D", other: [["Lloyd Bentsen", "D", 1]], note: "One West Virginia elector pledged to Michael Dukakis voted for Lloyd Bentsen for President" },
  "2000|DC": { from: "D", abstain: 1, note: "One District of Columbia elector pledged to Al Gore cast a blank ballot" },
  "2004|MN": { from: "D", other: [["John Edwards", "D", 1]], note: "One Minnesota elector pledged to John Kerry voted for John Edwards (recorded as \"John Ewards\")" },
  "2016|TX": { from: "R", other: [["John Kasich", "R", 1], ["Ron Paul", "L", 1]], note: "Two Texas electors pledged to Donald Trump voted for John Kasich and Ron Paul" },
  "2016|WA": { from: "D", other: [["Colin Powell", "R", 3], ["Faith Spotted Eagle", "O", 1]], note: "Four Washington electors pledged to Hillary Clinton voted for Colin Powell (3) and Faith Spotted Eagle (1)" },
  "2016|HI": { from: "D", other: [["Bernie Sanders", "I", 1]], note: "One Hawaii elector pledged to Hillary Clinton voted for Bernie Sanders" },
};
/** National totals as certified (National Archives), used to check the table above. */
const EV_TOTALS = {
  1976: { D: 297, R: 240, other: 1 }, 1980: { D: 49, R: 489 }, 1984: { D: 13, R: 525 }, 1988: { D: 111, R: 426, other: 1 },
  1992: { D: 370, R: 168 }, 1996: { D: 379, R: 159 }, 2000: { D: 266, R: 271 }, 2004: { D: 251, R: 286, other: 1 },
  2008: { D: 365, R: 173 }, 2012: { D: 332, R: 206 }, 2016: { D: 227, R: 304, other: 7 }, 2020: { D: 306, R: 232 }, 2024: { D: 226, R: 312 },
};
const naraUrl = (year) => `https://www.archives.gov/electoral-college/${year}`;

// ---------------------------------------------------------------------------
// U.S. House seats per state (apportionment), so a lone odd-year special in a multi-district state keeps its district
// number: a state is at-large ("00") only when it has one seat.
// ---------------------------------------------------------------------------
const houseCensus = (year) => (year < 1982 ? 1970 : year < 1992 ? 1980 : year < 2002 ? 1990 : year < 2012 ? 2000 : year < 2022 ? 2010 : 2020);
function houseSeats(state, year) {
  if (state === "DC") return 1;
  const i = EV_ORDER.indexOf(state);
  return i < 0 ? null : APPORTIONMENT[houseCensus(year)][i] - 2;
}
const isAtLarge = (state, year) => houseSeats(state, year) === 1;
/** Redistricting era of a special election: the map of the Congress whose vacancy it fills (the last regular election
 *  before it), so a special held before a new map takes effect keeps the old map. */
const specialEra = (state, year) => eraFor(state, year % 2 ? year - 1 : year - 2);

// ---------------------------------------------------------------------------
// House special elections in the candidates dataset (2006-2024): date and round. Source: Wikipedia, "List of special
// elections to the United States House of Representatives" and each election's page (dates checked 2026-12).
// date null = held with the November general election. runoff = the dataset's rows are the runoff (decisive round) of
// the special, so the race is stored as "<year>-<ST>-house-<NN>-special-runoff".
// ---------------------------------------------------------------------------
const SPECIALS_URL = wikiUrl("List of special elections to the United States House of Representatives");
const HOUSE_SPECIALS = {
  "2006|CA|50": { date: "2006-06-06" }, "2006|NJ|13": { date: null }, "2006|TX|22": { date: null },
  "2007|GA|10": { date: "2007-07-17", runoff: true }, "2007|CA|37": { date: "2007-08-21" }, "2007|MA|5": { date: "2007-10-16" },
  "2007|OH|5": { date: "2007-12-11" }, "2007|VA|1": { date: "2007-12-11" },
  "2008|IL|14": { date: "2008-03-08" }, "2008|IN|7": { date: "2008-03-11" }, "2008|CA|12": { date: "2008-04-08" },
  "2008|LA|1": { date: "2008-05-03" }, "2008|LA|6": { date: "2008-05-03" }, "2008|MS|1": { date: "2008-05-13", runoff: true },
  "2008|MD|4": { date: "2008-06-17" }, "2008|OH|11": { date: "2008-11-18" },
  "2009|NY|20": { date: "2009-03-31" }, "2009|IL|5": { date: "2009-04-07" }, "2009|CA|32": { date: "2009-07-14" },
  "2009|CA|10": { date: "2009-11-03" }, "2009|NY|23": { date: "2009-11-03" },
  "2010|FL|19": { date: "2010-04-13" }, "2010|PA|12": { date: "2010-05-18" }, "2010|HI|1": { date: "2010-05-22" },
  "2010|GA|9": { date: "2010-06-08", runoff: true }, "2010|IN|3": { date: null }, "2010|NY|29": { date: null },
  "2011|NY|26": { date: "2011-05-24" }, "2011|CA|36": { date: "2011-07-12" }, "2011|NV|2": { date: "2011-09-13" }, "2011|NY|9": { date: "2011-09-13" },
  "2012|OR|1": { date: "2012-01-31" }, "2012|AZ|8": { date: "2012-06-12" }, "2012|KY|4": { date: null }, "2012|MI|11": { date: null },
  "2012|NJ|10": { date: null }, "2012|WA|1": { date: null },
  "2013|IL|2": { date: "2013-04-09" }, "2013|SC|1": { date: "2013-05-07" }, "2013|MO|8": { date: "2013-06-04" },
  "2013|LA|5": { date: "2013-11-16", runoff: true }, "2013|MA|5": { date: "2013-12-10" }, "2013|AL|1": { date: "2013-12-17" },
  "2014|FL|13": { date: "2014-03-11" }, "2014|FL|19": { date: "2014-06-24" }, "2014|NC|12": { date: null }, "2014|NJ|1": { date: null }, "2014|VA|7": { date: null },
  "2015|NY|11": { date: "2015-05-05" }, "2015|MS|1": { date: "2015-06-02", runoff: true }, "2015|IL|18": { date: "2015-09-10" },
  "2016|OH|8": { date: "2016-06-07" }, "2016|PA|2": { date: null }, "2016|HI|1": { date: null }, "2016|KY|1": { date: null },
  "2017|KS|4": { date: "2017-04-11" }, "2017|MT|1": { date: "2017-05-25" }, "2017|CA|34": { date: "2017-06-06" },
  "2017|GA|6": { date: "2017-06-20", runoff: true }, "2017|SC|5": { date: "2017-06-20" }, "2017|UT|3": { date: "2017-11-07" },
  "2018|PA|18": { date: "2018-03-13" }, "2018|AZ|8": { date: "2018-04-24" }, "2018|TX|27": { date: "2018-06-30" }, "2018|OH|12": { date: "2018-08-07" },
  "2018|MI|13": { date: null }, "2018|NY|25": { date: null }, "2018|PA|7": { date: null }, "2018|PA|15": { date: null },
  "2019|PA|12": { date: "2019-05-21" }, "2019|NC|3": { date: "2019-09-10" }, "2019|NC|9": { date: "2019-09-10" },
  "2020|MD|7": { date: "2020-04-28" }, "2020|CA|25": { date: "2020-05-12" }, "2020|WI|7": { date: "2020-05-12" }, "2020|NY|27": { date: "2020-06-23" },
  "2020|GA|5": { date: "2020-12-01", runoff: true },
  "2021|LA|5": { date: "2021-03-20" }, "2021|LA|2": { date: "2021-04-24", runoff: true }, "2021|NM|1": { date: "2021-06-01" },
  "2021|TX|6": { date: "2021-07-27", runoff: true }, "2021|OH|11": { date: "2021-11-02" }, "2021|OH|15": { date: "2021-11-02" },
  "2022|FL|20": { date: "2022-01-11" }, "2022|CA|22": { date: "2022-06-07" }, "2022|TX|34": { date: "2022-06-14" }, "2022|NE|1": { date: "2022-06-28" },
  "2022|MN|1": { date: "2022-08-09" }, "2022|AK|1": { date: "2022-08-16" }, "2022|NY|19": { date: "2022-08-23" }, "2022|NY|23": { date: "2022-08-23" },
  "2022|IN|2": { date: null },
  "2023|VA|4": { date: "2023-02-21" }, "2023|RI|1": { date: "2023-11-07" }, "2023|UT|2": { date: "2023-11-21" },
  "2024|NY|3": { date: "2024-02-13" }, "2024|NY|26": { date: "2024-04-30" }, "2024|CA|20": { date: "2024-05-21" }, "2024|OH|6": { date: "2024-06-11" },
  "2024|CO|4": { date: "2024-06-25" }, "2024|NJ|10": { date: "2024-09-18" }, "2024|WI|8": { date: null }, "2024|TX|18": { date: null },
};
/** Candidates-dataset rows that are not a contest: 2022 NY-18 "special" holds one Pat Ryan line (67,996 votes) although
 *  no NY-18 special was held (Ryan won the August 23 NY-19 special, which the dataset also has). */
const CAND_DROP = new Set(["2022|NY|H|18|S"]);
/** Incumbent flags in the candidates dataset that are wrong: office|year|state|surname. */
const INC_NOT = new Set([
  "G|2020|VT|ZUCKERMAN", // David Zuckerman was Lieutenant Governor; Phil Scott was the incumbent governor
]);
/** Dates of regular runoffs (House): Texas December runoffs and Louisiana's December runoffs after the November open election. */
const HOUSE_RUNOFF_DATES = {
  "1996|TX": "1996-12-10", "2006|TX": "2006-12-12", "2002|LA": "2002-12-07", "2006|LA": "2006-12-09", "2012|LA": "2012-12-08",
  "2014|LA": "2014-12-06", "2016|LA": "2016-12-10", "2020|LA": "2020-12-05",
};

// ---------------------------------------------------------------------------
// Wikipedia corrections and additions (pages cached in data/raw/wikipedia/races-pages.json; CC BY-SA 4.0).
// pick(boxes) chooses the results box from parseBoxes (scripts/wiki.mjs). Matching is by person (samePerson).
//   patch:   replace the counts of matching candidates (the rest of the source contest is kept), recompute the total
//   replace: replace the whole candidate list with the box
// ---------------------------------------------------------------------------
const generalBoxes = (bs) => bs.filter((b) => !/\b(democratic|republican|green|libertarian|no labels)\b.*\b(primary|canvass)\b|primary results|convention|canvass/i.test(b.title));
const notRunoff = (bs) => generalBoxes(bs).filter((b) => !/run-?off/i.test(b.title))[0];
const isRunoffBox = (bs) => generalBoxes(bs).filter((b) => /run-?off/i.test(b.title))[0];
const nthBox = (n) => (bs) => generalBoxes(bs)[n];
const byDistrict = (d, runoff) => (bs) => bs.filter((b) => b.district === d && /run-?off/i.test(b.title) === runoff)[0];
const T = {
  la16s: "2016 United States Senate election in Louisiana",
  la14s: "2014 United States Senate election in Louisiana",
  la06h: "2006 United States House of Representatives elections in Louisiana",
  la14h: "2014 United States House of Representatives elections in Louisiana",
  la16h: "2016 United States House of Representatives elections in Louisiana",
};
const LA_PATCH_NOTE = "The MEDSL file repeats the December runoff counts for the two runoff candidates in this November open election; their November counts are from Wikipedia's results table.";
const WIKI_FIXES = [
  { id: "2016-LA-senate", title: T.la16s, pick: notRunoff, mode: "patch", note: LA_PATCH_NOTE },
  { id: "2014-LA-senate", title: T.la14s, pick: notRunoff, mode: "patch", note: "The MEDSL file's November counts for Bill Cassidy and Mary Landrieu repeat their December runoff counts plus 1,000,000; their November counts are from Wikipedia's results table." },
  { id: "2006-LA-house-02", title: T.la06h, pick: byDistrict("02", false), mode: "patch", note: LA_PATCH_NOTE },
  { id: "2014-LA-house-05", title: T.la14h, pick: byDistrict("05", false), mode: "patch", note: LA_PATCH_NOTE },
  { id: "2014-LA-house-06", title: T.la14h, pick: byDistrict("06", false), mode: "patch", note: LA_PATCH_NOTE },
  { id: "2016-LA-house-03", title: T.la16h, pick: byDistrict("03", false), mode: "patch", note: LA_PATCH_NOTE },
  { id: "2016-LA-house-04", title: T.la16h, pick: byDistrict("04", false), mode: "patch", note: LA_PATCH_NOTE },
  { id: "2008-LA-house-06-special", title: "2008 Louisiana's 6th congressional district special election", pick: (bs) => bs.find((b) => b.district === "06"), mode: "patch", note: "The candidates dataset has 56,741 votes for Woody Jenkins, 10,000 more than the certified 46,741 (Wikipedia's results table, which is used here)." },
  { id: "2015-MS-house-01-special-runoff", title: "2015 Mississippi's 1st congressional district special election", pick: isRunoffBox, mode: "replace", parties: { KELLY: "R", ZINN: "R" }, note: "The candidates dataset swaps the two candidates' counts (and lists Trent Kelly as a Democrat); counts from Wikipedia's results table of the June 2 runoff. The ballot was nonpartisan; both candidates are Republicans." },
];
/** Special elections the candidates dataset lacks: first rounds of specials decided in a runoff, and 2025-26 specials. */
const WIKI_ADDS = [
  { year: 2008, state: "MS", dist: 1, date: "2008-04-22", title: "2008 Mississippi's 1st congressional district special election", pick: (bs) => bs.find((b) => b.district === "01" && !/run-?off/i.test(b.title)) },
  { year: 2010, state: "GA", dist: 9, date: "2010-05-11", title: "2010 Georgia's 9th congressional district special election", pick: (bs) => bs.find((b) => /special primary/i.test(b.title)), note: "All candidates on one ballot (Georgia's special elections are nonpartisan)." },
  { year: 2013, state: "LA", dist: 5, date: "2013-10-19", title: "2013 Louisiana's 5th congressional district special election", pick: (bs) => bs.find((b) => /jungle/i.test(b.title)) },
  { year: 2015, state: "MS", dist: 1, date: "2015-05-12", title: "2015 Mississippi's 1st congressional district special election", pick: notRunoff, parties: { KELLY: "R", ZINN: "R" }, note: "Nonpartisan ballot; party marks only for the two candidates in the runoff (both Republicans)." },
  { year: 2017, state: "GA", dist: 6, date: "2017-04-18", title: "2017 Georgia's 6th congressional district special election", pick: nthBox(0) },
  { year: 2020, state: "GA", dist: 5, date: "2020-09-29", title: "2020 Georgia's 5th congressional district special election", pick: notRunoff },
  { year: 2021, state: "LA", dist: 2, date: "2021-03-20", title: "2021 Louisiana's 2nd congressional district special election", pick: notRunoff },
  { year: 2021, state: "TX", dist: 6, date: "2021-05-01", title: "2021 Texas's 6th congressional district special election", pick: notRunoff },
  { year: 2025, state: "FL", dist: 1, date: "2025-04-01", title: "2025 Florida's 1st congressional district special election", pick: notRunoff },
  { year: 2025, state: "FL", dist: 6, date: "2025-04-01", title: "2025 Florida's 6th congressional district special election", pick: notRunoff },
  { year: 2025, state: "VA", dist: 11, date: "2025-09-09", title: "2025 Virginia's 11th congressional district special election", pick: notRunoff },
  { year: 2025, state: "AZ", dist: 7, date: "2025-09-23", title: "2025 Arizona's 7th congressional district special election", pick: notRunoff },
  { year: 2025, state: "TN", dist: 7, date: "2025-12-02", title: "2025 Tennessee's 7th congressional district special election", pick: notRunoff },
  { year: 2025, state: "TX", dist: 18, date: "2025-11-04", title: "2025–26 Texas's 18th congressional district special election", pick: notRunoff },
  { year: 2025, state: "TX", dist: 18, date: "2026-01-31", runoff: true, title: "2025–26 Texas's 18th congressional district special election", pick: isRunoffBox },
  { year: 2026, state: "GA", dist: 14, date: "2026-03-10", title: "2026 Georgia's 14th congressional district special election", pick: notRunoff },
  { year: 2026, state: "GA", dist: 14, date: "2026-04-07", runoff: true, title: "2026 Georgia's 14th congressional district special election", pick: isRunoffBox },
  { year: 2026, state: "NJ", dist: 11, date: "2026-04-16", title: "2026 New Jersey's 11th congressional district special election", pick: notRunoff },
  { year: 2026, state: "CA", dist: 1, date: "2026-06-02", title: "2026 California's 1st congressional district special election", pick: notRunoff },
  { year: 2026, state: "CA", dist: 14, date: "2026-06-16", title: "2026 California's 14th congressional district special election", pick: notRunoff },
  { year: 2026, state: "CA", dist: 14, date: "2026-08-18", runoff: true, title: "2026 California's 14th congressional district special election", pick: isRunoffBox },
  { year: 2026, state: "GA", dist: 13, date: "2026-07-28", title: "2026 Georgia's 13th congressional district special election", pick: notRunoff },
  { year: 2026, state: "GA", dist: 13, date: "2026-08-25", runoff: true, title: "2026 Georgia's 13th congressional district special election", pick: isRunoffBox },
];

// ---------------------------------------------------------------------------
// Load the raw sources
// ---------------------------------------------------------------------------
const yes = (v) => String(v).toUpperCase() === "TRUE";

function loadCandRows() {
  const file = raw("cand", "candidates_2006-2024.tsv");
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const header = lines[0].split("\t");
  return lines.slice(1).map((l) => {
    const cells = l.split("\t").map((c) => c.replace(/^"|"$/g, ""));
    const r = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
    r.year = Math.round(Number(r.year));
    r.distN = r.dist === "" ? null : Math.round(Number(r.dist));
    r.incN = Number(r.inc) || 0;
    return r;
  });
}
const candIncOk = (r) => r.incN > 0 && !INC_NOT.has(`${r.office}|${r.year}|${r.state}|${personKey(r.name_snyder).last}`);
const candToRow = (r) => {
  const bucket = candParty(r.party, r.party_formal);
  return { candidate: r.name_snyder, party: candPartyLabel(bucket, r.party_formal), label: r.party_formal || r.party, votes: r.candidatevotes, writein: /^W-I/i.test(r.party_formal) ? "TRUE" : "FALSE", inc: candIncOk(r), won: r.won === "1.0" };
};
/**
 * The winner is the top vote-getter. The candidates dataset's own flag ("won") is checked against it: a flag on anyone
 * else means the counts are wrong (a typo or swapped lines), which is fixed at the source (WIKI_FIXES) rather than
 * followed; until then the mismatch is reported and the top vote-getter is marked.
 */
const candWinner = (rows, year, state, label) => {
  const w = rows.filter((r) => r.won === "1.0");
  if (w.length !== 1) return "top";
  return (cs) => {
    const top = cs.find((c) => c.votes != null);
    // no counts at all (unopposed, not tallied): the flag is all there is
    if (!top) return cs.find((c) => samePerson(fixRawName(w[0].name_snyder, year, state), c.name)) ?? null;
    if (top && !samePerson(fixRawName(w[0].name_snyder, year, state), top.name) && (cs[1]?.votes ?? -1) !== top.votes) {
      winnerFlagMismatch.push(`${label ?? `${year} ${state}`}: the candidates dataset marks ${titleCase(w[0].name_snyder, year, state)} as winner, but ${top.name} has the most votes`);
    }
    return top && (cs[1]?.votes ?? -1) !== top.votes ? top : null;
  };
};
const winnerFlagMismatch = [];

function build() {
  const races = {}; // state -> Race[]
  const push = (r) => (races[r.state] ||= []).push(r);
  const cand = loadCandRows();
  // Incumbency from the candidates dataset (inc 1 elected, 2 special-elected, 3 appointed), for MEDSL contests:
  // matched on the person (surname and given name), never on the surname alone ("Julian Hatch" is not Orrin Hatch).
  const incIdx = new Map(); // office|year|state[|dist] -> [personKey] of incumbents
  for (const r of cand) if (candIncOk(r)) {
    const k = `${r.office}|${r.year}|${r.state}${r.office === "H" ? `|${r.distN ?? 0}` : ""}`;
    (incIdx.get(k) || incIdx.set(k, []).get(k)).push(personKey(r.name_snyder));
  }
  const markInc = (cands, rows, office, year, state, dist) => {
    const list = incIdx.get(`${office}|${year}|${state}${office === "H" ? `|${dist}` : ""}`) ?? (office === "H" ? incIdx.get(`${office}|${year}|${state}|${dist === 0 ? 1 : dist}`) : null);
    if (!list) return;
    for (const c of cands) if (!c.writein && !c._placeholder && list.some((k) => samePerson(k, c.name))) c.inc = true;
  };

  // ---- President, by state
  const presRows = readCsvObjects(raw("medsl", "1976-2024-president.csv"));
  const presGroups = new Map();
  for (const r of presRows) {
    const k = `${r.year}|${r.state_po}`;
    if (!presGroups.has(k)) presGroups.set(k, { year: +r.year, state: r.state_po, rows: [] });
    presGroups.get(k).rows.push({ candidate: r.candidate, party: r.party_detailed, simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  const presByYearState = new Map();
  for (const g of presGroups.values()) {
    if (!ABBRS.has(g.state)) continue;
    const cands = makeCands(g.rows, g.year, g.state);
    const total = finish(cands);
    const race = makeRace({ year: g.year, state: g.state, office: "president", cands, total, src: "medsl-president", url: SRC["medsl-president"] });
    presByYearState.set(`${g.year}|${g.state}`, race);
    push(race);
  }

  // ---- Senate
  const senRows = readCsvObjects(raw("medsl", "1976-2024-senate-state.csv"));
  // Documented corrections (same as build-data.mjs correctSenateSource, plus the Georgia runoff coding).
  {
    const wy = senRows.filter((r) => +r.year === 1978 && r.state_po === "WY" && String(r.stage).toLowerCase() === "gen");
    const simpson = wy.find((r) => /SIMPSON/i.test(r.candidate));
    const whitaker = wy.find((r) => /WHITAKER/i.test(r.candidate));
    if (simpson && whitaker && num(simpson.candidatevotes) < num(whitaker.candidatevotes)) [simpson.candidatevotes, whitaker.candidatevotes] = [whitaker.candidatevotes, simpson.candidatevotes];
    for (const [who, votes] of [["LANDRIEU", 638654], ["TERRELL", 596642]]) {
      const r = senRows.find((x) => +x.year === 2002 && x.state_po === "LA" && String(x.stage).toLowerCase() === "gen" && new RegExp(who).test(x.candidate) && num(x.candidatevotes) === votes);
      if (r) r.stage = "runoff";
      else warn(`senate: LA 2002 ${who} runoff row not found`);
    }
  }
  // Mississippi 2018 special: the file's "gen" rows are the November 27 runoff; the November 6 nonpartisan special comes
  // from the candidates dataset below.
  for (const r of senRows) if (+r.year === 2018 && r.state_po === "MS" && yes(r.special) && String(r.stage).toLowerCase() === "gen") r.stage = "runoff";
  /** Contests whose MEDSL counts are wrong; the candidates dataset replaces them (checked against the state canvass totals). */
  const SENATE_FROM_CAND = new Map([
    ["2006|WV|false", "The MEDSL file's counts are incomplete (Byrd 159,154 and Raese 47,408); counts from the candidates dataset."],
  ]);
  /** Lines whose MEDSL counts are wrong with no replacement in the sources used here: votes left blank. */
  const SENATE_BLANK = new Map([
    ["2014|LA|false", { names: /CASSIDY|LANDRIEU/, note: "The MEDSL file's November counts for Bill Cassidy and Mary Landrieu repeat their December runoff counts plus 1,000,000, so they are left blank, and the contest total with them; Landrieu led the November open election and Cassidy won the runoff." }],
  ]);
  /** Georgia 1992 and 2008: the file codes the November general as "pre" and the runoff as "gen". */
  const GA_SWAP = new Set(["1992|GA", "2008|GA"]);
  const RUNOFF_DATES = { "2018|MS": "2018-11-27", "1992|GA": "1992-11-24", "2008|GA": "2008-12-02", "2002|LA": "2002-12-07", "2020|GA": "2021-01-05", "2022|GA": "2022-12-06", "2014|LA": "2014-12-06", "2016|LA": "2016-12-10" };
  const senGroups = new Map();
  for (const r of senRows) {
    const st = String(r.stage).toLowerCase();
    let stage;
    if (GA_SWAP.has(`${r.year}|${r.state_po}`)) stage = st === "pre" ? "general" : st === "gen" ? "runoff" : null;
    else if (st === "gen") stage = "general";
    else if (st === "runoff" || st === "gen runoff") stage = "runoff";
    else stage = null;
    if (!stage) {
      warn(`senate: unhandled stage ${r.stage} ${r.state_po} ${r.year}`);
      continue;
    }
    const cycle = +r.year % 2 ? +r.year - 1 : +r.year; // January 2021 Georgia runoffs belong to the 2020 cycle
    const special = yes(r.special);
    const k = `${cycle}|${r.state_po}|${special}|${stage}`;
    if (!senGroups.has(k)) senGroups.set(k, { year: cycle, actualYear: +r.year, state: r.state_po, special, stage, unofficial: false, rows: [] });
    const g = senGroups.get(k);
    if (yes(r.unofficial)) g.unofficial = true;
    g.rows.push({ candidate: r.candidate, party: r.party_detailed, simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  const senHas = new Set(); // year|state (any general), year|state|special
  const senRunoffs = new Set([...senGroups.values()].filter((g) => g.stage === "runoff").map((g) => `${g.year}|${g.state}|${g.special}`));
  // Candidates-dataset Senate runoffs: Louisiana's December runoffs (not in MEDSL), and the Georgia runoffs, whose
  // candidates-dataset counts are the certified ones (MEDSL's 2020 Georgia runoffs are a few hundred votes short).
  const candSenRunoffs = new Map();
  for (const r of cand) {
    if (r.office !== "S" || r.runoff !== "1.0") continue;
    const special = r.type === "S";
    const k = `${r.year}|${r.state}|${special}`;
    (candSenRunoffs.get(k) || candSenRunoffs.set(k, []).get(k)).push(r);
  }
  for (const k of candSenRunoffs.keys()) senRunoffs.add(k);
  for (const g of senGroups.values()) {
    if (!ABBRS.has(g.state)) continue;
    if (g.stage === "runoff" && candSenRunoffs.has(`${g.year}|${g.state}|${g.special}`)) continue;
    const fixKey = `${g.year}|${g.state}|${g.special}`;
    if (g.stage === "general" && SENATE_FROM_CAND.has(fixKey)) {
      const cr = cand.filter((r) => r.office === "S" && r.year === g.year && r.state === g.state && (r.type === "S") === g.special && r.runoff !== "1.0");
      if (cr.length) {
        const cands = makeCands(cr.map(candToRow), g.year, g.state);
        const total = finish(cands, { winner: candWinner(cr, g.year, g.state, `${g.year} ${g.state} Senate`) });
        push(makeRace({ year: g.year, state: g.state, office: "senate", seat: g.special ? "special" : undefined, special: g.special, cands, total, src: "candidates", url: SRC.candidates, note: SENATE_FROM_CAND.get(fixKey) }));
        senHas.add(`${g.year}|${g.state}`);
        senHas.add(fixKey);
        continue;
      }
      warn(`senate: no candidates-dataset rows to replace ${fixKey}`);
    }
    const cands = makeCands(g.rows, g.year, g.state);
    markInc(cands, g.rows, "S", g.actualYear, g.state);
    const hasRunoff = g.stage === "general" && senRunoffs.has(`${g.year}|${g.state}|${g.special}`);
    const total = finish(cands, { winner: hasRunoff ? null : "top" });
    const notes = [];
    if (g.unofficial) notes.push("Marked unofficial in the source.");
    if (hasRunoff) notes.push("No candidate won outright; decided in a runoff.");
    if (total != null && total <= 1) notes.push("Unopposed; no votes were counted.");
    if (GA_SWAP.has(`${g.year}|${g.state}`)) notes.push("The source codes the November general as a primary and the runoff as the general; corrected here.");
    if (g.year === 2002 && g.state === "LA" && g.stage === "general") notes.push("Louisiana's November open election; Landrieu won the December runoff.");
    const blank = g.stage === "general" ? SENATE_BLANK.get(fixKey) : null;
    if (blank) {
      for (const c of cands) if (blank.names.test(c.name.toUpperCase())) { c.votes = null; c.pct = null; }
      for (const c of cands) { c.pct = null; delete c.winner; }
      notes.push(blank.note);
    }
    const race = makeRace({ year: g.year, date: g.stage === "runoff" ? RUNOFF_DATES[`${g.year}|${g.state}`] : undefined, state: g.state, office: "senate", seat: g.special ? "special" : undefined, special: g.special, stage: g.stage, cands, total: blank || (total != null && total <= 1) ? null : total, src: "medsl-senate", url: SRC["medsl-senate"], note: notes.join(" ") || undefined });
    if (total != null && total <= 1) for (const c of race.cands) { c.votes = null; c.pct = null; }
    push(race);
    if (g.stage === "general") {
      senHas.add(`${g.year}|${g.state}`);
      senHas.add(`${g.year}|${g.state}|${g.special}`);
    }
  }
  for (const [k, rows] of candSenRunoffs) {
    const [y, st, sp] = k.split("|");
    const special = sp === "true";
    const year = Number(y);
    const cands = makeCands(rows.map(candToRow), year, st);
    const total = finish(cands, { winner: candWinner(rows, year, st, `${year} ${st} Senate runoff`) });
    if (!RUNOFF_DATES[`${year}|${st}`]) warn(`senate: no runoff date for ${year} ${st}`);
    push(makeRace({ year, date: RUNOFF_DATES[`${year}|${st}`], state: st, office: "senate", seat: special ? "special" : undefined, special, stage: "runoff", cands, total, src: "candidates", url: SRC.candidates }));
  }
  // Candidates dataset: Senate state-years missing from MEDSL (Connecticut 2022), and specials MEDSL lacks (off-cycle,
  // January 2010 Massachusetts, odd years).
  const SPECIAL_DATES = { "2010|MA": "2010-01-19", "2013|MA": "2013-06-25", "2013|NJ": "2013-10-16", "2017|AL": "2017-12-12", "1993|TX": "1993-06-05" };
  const candSen = new Map();
  for (const r of cand) {
    if (r.office !== "S" || r.runoff === "1.0") continue;
    const special = r.type === "S";
    const k = `${r.year}|${r.state}|${special}|${r.distN}`;
    (candSen.get(k) || candSen.set(k, []).get(k)).push(r);
  }
  for (const [k, rows] of candSen) {
    const [y, st, sp] = k.split("|");
    const year = Number(y);
    const special = sp === "true";
    if (!ABBRS.has(st)) continue;
    if (special ? senHas.has(`${year}|${st}|true`) : senHas.has(`${year}|${st}`)) continue;
    if (!special && senHas.has(`${year}|${st}|false`)) continue;
    const cands = makeCands(rows.map(candToRow), year, st);
    const total = finish(cands, { winner: senRunoffs.has(`${year}|${st}|${special}`) ? null : candWinner(rows, year, st, `${year} ${st} Senate`) });
    push(makeRace({ year, date: special ? SPECIAL_DATES[`${year}|${st}`] : undefined, state: st, office: "senate", seat: special ? "special" : undefined, special, cands, total, src: "candidates", url: SRC.candidates, note: [special ? "Special election." : "Missing from the MEDSL Senate file; from the candidates dataset.", senRunoffs.has(`${year}|${st}|${special}`) ? "No candidate won a majority; decided in a runoff." : ""].filter(Boolean).join(" ") }));
    senHas.add(`${year}|${st}|${special}`);
  }

  // ---- House, 1976-2022 (MEDSL)
  const houseFile = fs.existsSync(raw("medsl", "1976-2024-house.csv")) ? raw("medsl", "1976-2024-house.csv") : raw("medsl", "1976-2022-house.csv");
  const houseRows = readCsvObjects(houseFile);
  const partyCol = houseRows[0] && "party_detailed" in houseRows[0] ? "party_detailed" : "party";
  const houseKind = (r) => {
    const stage = String(r.stage).toUpperCase();
    const runoff = yes(r.runoff);
    const special = yes(r.special);
    if (+r.year === 2006 && r.state_po === "TX" && Number(r.district) === 23 && stage === "GEN" && !special) return "runoff";
    if (stage === "GEN" && runoff) return "runoff";
    if (stage === "GEN" && !special) return "regular";
    if (special && (stage === "GEN" || stage === "PRI")) return "special";
    return null;
  };
  const hg = new Map(); // year|state -> {regular, special, runoff: Map(d -> rows)}
  const houseYears = new Set();
  for (const r of houseRows) {
    const kind = houseKind(r);
    if (!kind) continue;
    houseYears.add(+r.year);
    const k = `${r.year}|${r.state_po}`;
    if (!hg.has(k)) hg.set(k, { year: +r.year, state: r.state_po, regular: new Map(), special: new Map(), runoff: new Map() });
    const b = hg.get(k)[kind];
    const d = Number(r.district) || 0;
    if (!b.has(d)) b.set(d, []);
    b.get(d).push({ candidate: r.candidate, party: r[partyCol], simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  // Candidates dataset House rows by year|state.
  const candHouse = new Map();
  for (const r of cand) {
    if (r.office !== "H") continue;
    const k = `${r.year}|${r.state}`;
    (candHouse.get(k) || candHouse.set(k, []).get(k)).push(r);
  }
  /** Contests where the MEDSL counts are wrong and the candidates dataset is used instead. */
  const HOUSE_FROM_CAND = new Map([
    ["2022|ME|2", "The MEDSL file's counts for this ranked-choice contest are corrupted (an extra leading digit); first-round counts from the candidates dataset."],
  ]);
  const HOUSE_NOTES = new Map([
    ["2018|NC|9", "The State Board of Elections refused to certify this result because of absentee-ballot fraud and ordered a new election; Dan Bishop (R) won the September 10, 2019 special. No winner is marked."],
    ["2018|ME|2", "Ranked-choice voting: final-round counts."],
  ]);
  const NO_WINNER = new Set(["2018|NC|9"]);
  const houseDone = new Set(); // year|state|d|kind
  for (const g of hg.values()) {
    if (!ABBRS.has(g.state)) continue;
    const isDC = g.state === "DC";
    const one = isAtLarge(g.state, g.year);
    const seatOf = (d) => (one || d === 0 ? "00" : pad2(d));
    const candYear = candHouse.get(`${g.year}|${g.state}`) ?? [];
    const candRunoffDist = new Set(candYear.filter((r) => r.runoff === "1.0" && r.type === "G").map((r) => (one ? 0 : r.distN ?? 0)));
    const era = isDC ? undefined : eraFor(g.state, g.year);
    const label = isDC ? "U.S. House Delegate" : undefined;
    const dcNote = isDC ? "Non-voting delegate to the U.S. House." : "";
    const districts = new Map(g.regular);
    const openFromSpecial = new Set();
    for (const [d, rows] of g.special) if (!districts.has(d)) { districts.set(d, rows); openFromSpecial.add(d); }
    for (const [d, rows0] of districts) {
      let rows = rows0;
      let src = "medsl-house";
      const key = `${g.year}|${g.state}|${d}`;
      const notes = [];
      if (dcNote) notes.push(dcNote);
      if (HOUSE_FROM_CAND.has(key)) {
        const cr = candYear.filter((r) => r.type === "G" && r.runoff !== "1.0" && (r.distN ?? 0) === d);
        if (cr.length) { rows = cr.map(candToRow); src = "candidates"; notes.push(HOUSE_FROM_CAND.get(key)); }
      }
      const runoff = g.runoff.has(d) || candRunoffDist.has(d);
      const cands = makeCands(rows, g.year, g.state);
      markInc(cands, rows, "H", g.year, g.state, d);
      const total = finish(cands, { winner: runoff || NO_WINNER.has(key) ? null : "top" });
      if (openFromSpecial.has(d)) notes.push("Court-ordered November open election (all candidates on one ballot) that elected the member for the full term.");
      if (runoff) notes.push("No candidate won a majority; decided in a runoff.");
      if (HOUSE_NOTES.has(key)) notes.push(HOUSE_NOTES.get(key));
      const unopp = total != null && total <= 1;
      if (unopp) notes.push("Unopposed; no votes were counted (the source records a placeholder vote).");
      const race = makeRace({ year: g.year, state: g.state, office: "house", officeLabel: label, seat: seatOf(d), cands, total: unopp ? null : total, era, src, url: SRC[src], note: notes.join(" ") || undefined });
      if (unopp) for (const c of race.cands) { c.votes = null; c.pct = null; }
      push(race);
      houseDone.add(`${key}|general`);
    }
    for (const [d, rows] of g.special) {
      if (openFromSpecial.has(d)) continue;
      const cands = makeCands(rows, g.year, g.state);
      const total = finish(cands);
      const spec = HOUSE_SPECIALS[`${g.year}|${g.state}|${one ? 1 : d}`];
      if (g.year >= 2006 && !spec) warn(`house: MEDSL special ${g.year} ${g.state}-${seatOf(d)} is not in HOUSE_SPECIALS`);
      push(makeRace({ year: g.year, date: spec?.date ?? undefined, state: g.state, office: "house", officeLabel: label, seat: seatOf(d), special: true, cands, total, era: isDC ? undefined : specialEra(g.state, g.year), src: "medsl-house", url: SRC["medsl-house"], note: [dcNote, spec?.date ? "Special election." : "Special election held with the November general."].filter(Boolean).join(" ") }));
      houseDone.add(`${g.year}|${g.state}|${d}|special`);
    }
    for (const [d, rows] of g.runoff) {
      const cands = makeCands(rows, g.year, g.state);
      const total = finish(cands);
      if (!HOUSE_RUNOFF_DATES[`${g.year}|${g.state}`]) warn(`house: no runoff date for ${g.year} ${g.state}`);
      push(makeRace({ year: g.year, date: HOUSE_RUNOFF_DATES[`${g.year}|${g.state}`], state: g.state, office: "house", officeLabel: label, seat: seatOf(d), stage: "runoff", cands, total, era, src: "medsl-house", url: SRC["medsl-house"] }));
      houseDone.add(`${g.year}|${g.state}|${d}|runoff`);
    }
  }
  // Candidates dataset: House years MEDSL lacks (2024), specials (incl. odd years) and runoffs MEDSL lacks.
  // Seats: at-large ("00") only in one-seat states (apportionment), so a lone odd-year special keeps its district.
  // Rounds: rows flagged runoff are the runoff; so are rows that share a runoff row's contest total (the dataset flags
  // only some lines of a few runoffs, e.g. 2020 LA-05). A special whose rows are its runoff (HOUSE_SPECIALS runoff, or
  // type S rows flagged runoff) is stored as "<id>-special-runoff".
  for (const [k, rows0] of candHouse) {
    const [y, st] = k.split("|");
    const year = Number(y);
    if (!ABBRS.has(st)) continue;
    const isDC = st === "DC";
    const rows = rows0.filter((r) => !CAND_DROP.has(`${r.year}|${r.state}|H|${r.distN ?? 0}|${r.type}`));
    if (rows.length < rows0.length) warn(`house: dropped ${rows0.length - rows.length} candidates-dataset rows that are not a contest (${year} ${st})`);
    const one = isAtLarge(st, year);
    const norm = (r) => (one ? 0 : r.distN ?? 0);
    const seatOf = (d) => (one || d === 0 ? "00" : pad2(d));
    const runoffTotals = new Set(rows.filter((r) => r.runoff === "1.0").map((r) => `${norm(r)}|${r.type}|${r.totalvotes}`));
    const isRunoffRow = (r) => r.runoff === "1.0" || runoffTotals.has(`${norm(r)}|${r.type}|${r.totalvotes}`);
    const byKind = new Map();
    for (const r of rows) {
      const spec = r.type === "S" ? HOUSE_SPECIALS[`${year}|${st}|${one ? 1 : norm(r)}`] ?? HOUSE_SPECIALS[`${year}|${st}|${norm(r)}`] : null;
      const kind = r.type === "S" ? (isRunoffRow(r) || spec?.runoff ? "special-runoff" : "special") : isRunoffRow(r) ? "runoff" : "general";
      const kk = `${kind}|${norm(r)}`;
      (byKind.get(kk) || byKind.set(kk, []).get(kk)).push(r);
    }
    const runoffD = new Set([...byKind.keys()].filter((x) => x.startsWith("runoff|")).map((x) => Number(x.split("|")[1])));
    for (const [kk, rr] of byKind) {
      const [kind, ds] = kk.split("|");
      const d = Number(ds);
      const special = kind.startsWith("special");
      const stage = kind === "runoff" || kind === "special-runoff" ? "runoff" : "general";
      if (houseDone.has(`${year}|${st}|${d}|${special ? "special" : stage}`) && kind !== "special-runoff") continue;
      if (kind === "general" && houseYears.has(year)) continue; // MEDSL covers this year's generals
      const spec = special ? HOUSE_SPECIALS[`${year}|${st}|${one ? 1 : d}`] ?? HOUSE_SPECIALS[`${year}|${st}|${d}`] : null;
      if (special && !spec) warn(`house: special ${year} ${st}-${seatOf(d)} is not in HOUSE_SPECIALS (date and round unknown)`);
      const label = `${year} ${st}-${seatOf(d)}${special ? " special" : ""}${stage === "runoff" ? " runoff" : ""}`;
      const cands = makeCands(rr.map(candToRow), year, st);
      const decidedLater = kind === "general" && runoffD.has(d);
      const total = finish(cands, { winner: decidedLater ? null : candWinner(rr, year, st, label) });
      const era = isDC ? undefined : special ? specialEra(st, year) : eraFor(st, year);
      const notes = [];
      if (isDC) notes.push("Non-voting delegate to the U.S. House.");
      if (special) notes.push(stage === "runoff" ? "Special election runoff." : spec?.date === null ? "Special election held with the November general." : "Special election.");
      if (decidedLater) notes.push("No candidate won a majority; decided in a runoff.");
      if (st === "LA" && kind === "general" && runoffD.has(d)) notes.push("Louisiana's November open election (all candidates on one ballot).");
      const unopp = total != null && total <= 1;
      const date = special ? spec?.date ?? undefined : stage === "runoff" ? HOUSE_RUNOFF_DATES[`${year}|${st}`] : undefined;
      if (stage === "runoff" && !special && !date) warn(`house: no runoff date for ${label}`);
      push(makeRace({ year, date, state: st, office: "house", officeLabel: isDC ? "U.S. House Delegate" : undefined, seat: seatOf(d), special: special || undefined, stage, cands, total: unopp ? null : total, era, src: "candidates", url: SRC.candidates, note: notes.join(" ") || undefined }));
    }
  }

  // ---- Governor: candidates dataset 2006-2024, Wikipedia before 2006; even years only. Odd-year governor elections
  // (KY, LA, MS, NJ, VA, and specials such as WV 2011) are in statewide/XX.json, which has every cycle 1977-2025 with
  // full candidate lists; race ids are unique across files, so they are not repeated here.
  const govHas = new Set();
  const candGov = new Map();
  for (const r of cand) {
    if (r.office !== "G" || r.runoff === "1.0" || r.year % 2) continue;
    const k = `${r.year}|${r.state}|${r.type === "S"}`;
    (candGov.get(k) || candGov.set(k, []).get(k)).push(r);
  }
  for (const [k, rows] of candGov) {
    const [y, st, sp] = k.split("|");
    if (!ABBRS.has(st)) continue;
    const year = Number(y);
    const special = sp === "true";
    const cands = makeCands(rows.map(candToRow), year, st);
    const total = finish(cands, { winner: candWinner(rows, year, st, `${year} ${st} governor`) });
    push(makeRace({ year, state: st, office: "governor", seat: special ? "special" : undefined, special, cands, total, src: "candidates", url: SRC.candidates, note: special ? "Special election." : undefined }));
    govHas.add(`${year}|${st}`);
  }
  const wikiFile = raw("wikipedia", "statewide.json");
  if (fs.existsSync(wikiFile)) {
    const cache = JSON.parse(fs.readFileSync(wikiFile, "utf8"));
    for (const c of cache.contests) {
      if (c.office !== "governor" || !ABBRS.has(c.abbr) || c.total == null || c.year % 2) continue;
      if (govHas.has(`${c.year}|${c.abbr}`)) continue;
      const suffix = (n) => String(n).replace(/,?\s+(Jr|Sr)\.?$/i, (_, w) => ` ${w[0].toUpperCase()}${w.slice(1).toLowerCase()}.`);
      const cands = c.cands
        .filter((x) => x.votes != null)
        .map((x) => {
          const o = { name: suffix(x.name), party: x.party, votes: x.votes, pct: null };
          const lab = x.label && x.label !== "N/A" ? labelCase(x.label.replace(/ \(United States\)$/, "")) : undefined;
          if (lab) o.partyLabel = lab;
          if (x.incumbent) o.inc = true;
          if (/^(other|others|write-?ins?|scattering)$/i.test(x.name)) { o._placeholder = true; if (/write|scatter/i.test(x.name)) o.writein = true; }
          return o;
        });
      const itemised = cands.reduce((t, x) => t + x.votes, 0);
      if (c.total - itemised > 0) cands.push({ name: "Other (not itemised)", party: "O", votes: c.total - itemised, pct: null, _placeholder: true });
      const wikiWinner = c.cands.find((x) => x.winner);
      const total = finish(cands, { winner: wikiWinner ? (cs) => cs.find((x) => x.name === suffix(wikiWinner.name)) : "top", total: c.total });
      push(makeRace({ year: c.year, state: c.abbr, office: "governor", cands, total, src: "wikipedia-statewide", url: wikiUrl(c.title) }));
      govHas.add(`${c.year}|${c.abbr}`);
    }
  }

  return { races, presByYearState };
}

// ---------------------------------------------------------------------------
// Wikipedia corrections and additions (WIKI_FIXES, WIKI_ADDS)
// ---------------------------------------------------------------------------
async function loadWikiPages() {
  const titles = [...new Set([...WIKI_FIXES, ...WIKI_ADDS].map((x) => x.title))];
  const cache = fs.existsSync(WIKI_CACHE) ? JSON.parse(fs.readFileSync(WIKI_CACHE, "utf8")) : {};
  const missing = titles.filter((t) => typeof cache[t] !== "string");
  if (missing.length) {
    try {
      const got = await wikitextMany(missing);
      for (const t of missing) if (typeof got.get(t) === "string") cache[t] = got.get(t);
      fs.mkdirSync(path.dirname(WIKI_CACHE), { recursive: true });
      fs.writeFileSync(WIKI_CACHE, JSON.stringify(cache));
      console.log(`build-races: fetched ${missing.filter((t) => cache[t]).length} of ${missing.length} Wikipedia pages into ${path.relative(ROOT, WIKI_CACHE)}`);
    } catch (e) {
      warn(`Wikipedia pages could not be fetched (${e.message}); the corrections and additions that need them are skipped`);
    }
  }
  for (const t of titles) if (typeof cache[t] !== "string") warn(`Wikipedia page missing: ${t}`);
  return cache;
}

const PLACEHOLDER_NAME = /^(write-?ins?|scattering|scattered|others?|all others)$/i;
/** Results-box candidates -> race candidates (before finish). parties: surname -> party, where the box has none
 *  (nonpartisan ballots). */
function boxCands(box, parties = {}) {
  return box.cands.map((x) => {
    const o = { name: x.name, party: x.party ?? "O", votes: x.votes ?? null, pct: null };
    const lab = x.label && x.label !== "N/A" && x.label.length > 1 ? labelCase(x.label.replace(/ \(United States\)$/, "").replace(/ Party$/, "")) : undefined;
    if (lab) o.partyLabel = lab;
    const forced = parties[personKey(x.name).last];
    if (forced) { o.party = forced; o.partyLabel = { R: "Republican", D: "Democratic" }[forced] ?? o.partyLabel; }
    if (PLACEHOLDER_NAME.test(x.name.trim())) {
      o._placeholder = true;
      if (/write|scatter/i.test(x.name)) { o.writein = true; o.name = /write/i.test(x.name) ? "Write-ins" : "Scattering"; }
    }
    return o;
  });
}
/** Re-sort a finished race after its counts changed: total, shares, and the winner (top vote-getter) if it had one. */
function rescore(race) {
  const hadWinner = race.cands.some((c) => c.winner);
  race.cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
  const any = race.cands.some((c) => c.votes != null);
  race.total = any ? race.cands.reduce((t, c) => t + (c.votes ?? 0), 0) : null;
  for (const c of race.cands) { c.pct = race.total && c.votes != null ? round2((c.votes / race.total) * 100) : null; delete c.winner; }
  const [a, b] = race.cands;
  if (hadWinner && a && a.votes != null && !(b && b.votes === a.votes)) a.winner = true;
  race.cands = race.cands.map(candOut);
}
function pickBox(pages, x) {
  const text = pages[x.title];
  if (typeof text !== "string") return null;
  const box = x.pick(parseBoxes(text, { includeAll: true }));
  if (!box || !box.cands?.length) { warn(`Wikipedia: no results box picked in "${x.title}"`); return null; }
  return box;
}
function applyWikipedia(byState, pages) {
  const byId = new Map(Object.values(byState).flat().map((r) => [r.id, r]));
  for (const fx of WIKI_FIXES) {
    const race = byId.get(fx.id);
    if (!race) { warn(`WIKI_FIXES: race ${fx.id} not found`); continue; }
    const box = pickBox(pages, fx);
    if (!box) continue;
    if (fx.mode === "replace") {
      const cands = boxCands(box, fx.parties);
      race.total = finish(cands, { winner: race.cands.some((c) => c.winner) ? "top" : null });
      race.cands = cands.map(candOut);
      race.src = "wikipedia";
      race.url = wikiUrl(fx.title);
    } else {
      let n = 0;
      for (const c of race.cands) {
        const hits = box.cands.filter((x) => samePerson(x.name, c.name));
        if (hits.length === 1 && hits[0].votes != null && hits[0].votes !== c.votes) { c.votes = hits[0].votes; n++; }
      }
      if (!n) { warn(`WIKI_FIXES: ${fx.id}: nothing to patch`); continue; }
      rescore(race);
      // every listed Wikipedia candidate must be in the source contest with the same count now
      const off = box.cands.filter((x) => x.votes != null && !PLACEHOLDER_NAME.test(x.name.trim()) && !race.cands.some((c) => c.votes === x.votes && (samePerson(x.name, c.name) || personKey(x.name).last.slice(0, 4) === personKey(c.name).last.slice(0, 4))));
      if (off.length) warn(`WIKI_FIXES: ${fx.id}: after patching ${n} counts, ${off.length} Wikipedia lines still differ (${off.map((x) => `${x.name} ${x.votes}`).join(", ")})`);
    }
    race.note = [(race.note ?? "").replace(/The MEDSL file's November counts for Bill Cassidy[^.]*left blank[^.]*\./, "").trim(), fx.note, `Source page: ${wikiUrl(fx.title)}`].filter(Boolean).join(" ");
  }
  for (const ad of WIKI_ADDS) {
    const box = pickBox(pages, ad);
    if (!box) continue;
    const cands = boxCands(box, ad.parties);
    const total = finish(cands, { winner: "top" });
    const seat = isAtLarge(ad.state, ad.year) ? "00" : pad2(ad.dist);
    const race = makeRace({
      year: ad.year, date: ad.date, state: ad.state, office: "house", seat, special: true, stage: ad.runoff ? "runoff" : "general", cands, total,
      era: specialEra(ad.state, ad.year), src: "wikipedia", url: wikiUrl(ad.title),
      note: [ad.runoff ? "Special election runoff." : "Special election.", ad.note, ad.year >= 2025 ? "From Wikipedia's results table; certified returns are not yet in the other sources used here." : "From Wikipedia's results table."].filter(Boolean).join(" "),
    });
    if (byId.has(race.id)) { warn(`WIKI_ADDS: ${race.id} already exists; not added`); continue; }
    (byState[ad.state] ||= []).push(race);
    byId.set(race.id, race);
  }
}

/** A contest decided in a runoff: the first round has no winner, and its runoff candidates are marked advanced. */
function markAdvanced(byState) {
  const byId = new Map(Object.values(byState).flat().map((r) => [r.id, r]));
  for (const r of byId.values()) {
    if (r.stage !== "runoff") continue;
    const first = byId.get(r.id.replace(/-runoff$/, ""));
    if (!first || first === r || first.stage === "runoff") continue;
    for (const c of first.cands) delete c.winner;
    for (const rc of r.cands) {
      if (rc.votes === 0) continue;
      const hit = first.cands.filter((c) => samePerson(c.name, rc.name));
      if (hit.length === 1) hit[0].advanced = true;
      else warn(`advanced: ${first.id}: runoff candidate ${rc.name} matched ${hit.length} first-round candidates`);
    }
    if (!/decided in a runoff/i.test(first.note ?? "")) first.note = [first.note, "No candidate won a majority; decided in a runoff."].filter(Boolean).join(" ");
    first.cands = first.cands.map(candOut);
  }
}

// ---------------------------------------------------------------------------
// Live 2026 (unofficial)
// ---------------------------------------------------------------------------
const LIVE_BLANKED_NOTE = "A count in the source contradicts its own percentage and is left blank, with the contest total.";

/** The "Election box total" row of each general-election box on a page: district ("03", "00" at-large, "" for a
 *  statewide box) -> votes. parseBoxes sums the candidate lines instead, so a copied count also corrupts its total. */
function boxTotalRows(text) {
  const out = new Map();
  const re = /\{\{\s*Election box begin[\s\S]*?\{\{\s*Election box end\s*\}\}/gi;
  let m;
  while ((m = re.exec(text))) {
    const block = m[0];
    const title = stripRefs((block.match(/\|\s*title\s*=\s*([^\n|}]*)/) || [])[1] || "").trim();
    if (/primary|runoff|caucus|convention|nomination/i.test(title)) continue;
    const d = title.match(/(\d+)(?:st|nd|rd|th)\s+congressional district/i);
    const key = d ? d[1].padStart(2, "0") : /at-large congressional district/i.test(title) ? "00" : "";
    if (out.has(key)) continue;
    const hit = /\{\{\s*Election box total/i.exec(block);
    if (!hit) continue;
    const end = templateEnd(block, hit.index);
    if (end < 0) continue;
    for (const part of splitFields(block.slice(hit.index + 2, end - 2)).slice(1)) {
      const eq = part.indexOf("=");
      if (eq < 0 || part.slice(0, eq).trim().toLowerCase() !== "votes") continue;
      const v = stripRefs(part.slice(eq + 1)).replace(/&nbsp;/g, "").replace(/[,\s]/g, "");
      if (/^\d+$/.test(v)) out.set(key, Number(v));
    }
  }
  return out;
}

/**
 * Live Wikipedia contests where checkCounts blanked one copied count, and the contest total with it (2026 MO-03 and
 * MO-05 repeat MO-01's 32,308): the results box's own total row is put back when it agrees with everything else in the
 * box, i.e. every remaining count is within 0.5 points of its percentage of that total, and the votes left over for the
 * blanked candidates match their percentages. The blanked count stays unknown.
 */
async function restoreLiveTotals(live) {
  const todo = Object.values(live).flat().filter((r) => r.src === "wikipedia-live" && r.total == null && r.url && r.cands.some((c) => c.votes == null && c.pct != null) && r.cands.some((c) => c.votes != null && c.pct != null));
  if (!todo.length) return;
  const titleOf = (r) => decodeURIComponent(r.url.replace(/^.*\/wiki\//, "")).replace(/_/g, " ");
  let pages;
  try {
    pages = await wikitextMany([...new Set(todo.map(titleOf))]);
  } catch (e) {
    warn(`live 2026: Wikipedia pages for the total rows could not be fetched (${e.message}); ${todo.length} totals stay blank`);
    return;
  }
  for (const r of todo) {
    const text = pages.get(titleOf(r));
    const key = r.office === "house" ? r.seat : "";
    const T = typeof text === "string" ? boxTotalRows(text).get(key) : undefined;
    if (!T) { warn(`live 2026 ${r.id}: no total row in "${titleOf(r)}"; total stays blank`); continue; }
    const known = r.cands.filter((c) => c.votes != null);
    const blank = r.cands.filter((c) => c.votes == null);
    const sumKnown = known.reduce((t, c) => t + c.votes, 0);
    const offKnown = known.filter((c) => c.pct != null && Math.abs((c.votes / T) * 100 - c.pct) > 0.5);
    const leftPct = ((T - sumKnown) / T) * 100;
    const blankPct = blank.reduce((t, c) => t + (c.pct ?? 0), 0);
    if (sumKnown >= T || offKnown.length || blank.some((c) => c.pct == null) || Math.abs(leftPct - blankPct) > 0.5 * blank.length) {
      warn(`live 2026 ${r.id}: the source's total row ${T} does not agree with its other counts; total stays blank`);
      continue;
    }
    r.total = T;
    r.note = (r.note ?? "").replace(LIVE_BLANKED_NOTE, `A count in the source contradicts its own percentage (${blank.map((c) => c.name).join(", ")}) and is left blank; the total is the results box's total row (${T.toLocaleString("en-US")}), which agrees with the other counts and percentages.`);
  }
}
function liveRaces() {
  if (!fs.existsSync(LIVE_FILE)) return {};
  const live = JSON.parse(fs.readFileSync(LIVE_FILE, "utf8"));
  const out = {};
  const year = live.year ?? 2026;
  const push = (r) => (out[r.state] ||= []).push(r);
  const mk = (st, office, c0, extra) => {
    const src = c0.source === "openamerica" ? "openamerica" : "wikipedia-live";
    // Counts against their own percentages (the same check scripts/fetch-live-2026.mjs runs before writing the file).
    const c = { ...c0, cands: (c0.cands ?? []).map((x) => ({ ...x })) };
    const chk = checkCounts(c);
    const where = `${st} ${office}${extra.race?.seat ? ` ${extra.race.seat}` : ""}`;
    if (chk.action !== "ok") warn(`live 2026 ${where}: ${chk.problems.join("; ")} -> ${chk.action === "repct" ? "percentages recomputed" : "contradicted count left blank"}`);
    const cands = c.cands.map((x) => {
      const o = { name: x.name, party: x.party, votes: x.votes ?? null, pct: x.pct ?? null };
      const lab = x.label && x.label.length > 1 ? labelCase(x.label.replace(/ \(United States\)$/, "")) : x.label ? labelCase(x.label) : undefined;
      if (lab) o.partyLabel = lab;
      if (x.winner && !c.runoff) o.winner = true;
      else if (x.advanced) o.advanced = true;
      if (x.incumbent) o.inc = true;
      return o;
    });
    if (c.total == null && cands.some((x) => x.pct != null)) cands.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
    else cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
    // "Nov 20, 9:50 a.m. CST": the site's timestamp format (src/lib/format.ts fmtStamp, Central time)
    const asOf = c.asOf && !Number.isNaN(Date.parse(c.asOf)) ? fmtStamp(String(c.asOf)) : "unknown time";
    const notes = [`Unofficial 2026 result as of ${asOf}${c.pctIn != null ? ` (${c.pctIn}% of the expected vote counted)` : ""}.`];
    notes.push(src === "openamerica" ? "Counts from the state election office via Open America; winner marks are media projections recorded on Wikipedia, not certified results." : "Counts from Wikipedia's results tables; winner marks are media projections, not certified results.");
    if (c.uncontested) notes.push("Uncontested.");
    if (c.runoff) {
      const adv = (c.cands ?? []).filter((x) => x.advanced).map((x) => x.name);
      notes.push(adv.length ? `Runoff required: ${adv.join(" and ")} advance.` : "Runoff required.");
    }
    if (chk.action === "reject" || (c.total == null && c.cands.some((x) => x.votes == null && x.pct != null) && c.cands.some((x) => x.votes != null))) notes.push(LIVE_BLANKED_NOTE);
    if (extra.note) notes.push(extra.note);
    return makeRace({ year, state: st, office, cands, total: c.total ?? null, src, url: extra.url, note: notes.join(" "), ...extra.race });
  };
  for (const [st, s] of Object.entries(live.states ?? {})) {
    const name = STATE_NAME[st];
    for (const c of s.senate ?? []) {
      const title = c.special ? `2026 United States Senate special election in ${name}` : `2026 United States Senate election in ${name}`;
      push(mk(st, "senate", c, { url: c.source === "openamerica" ? SRC.openamerica : wikiUrl(title), race: { seat: c.special ? "special" : undefined, special: c.special || undefined } }));
    }
    if (s.governor) {
      const c = s.governor;
      push(mk(st, "governor", c, { url: c.source === "openamerica" ? SRC.openamerica : wikiUrl(`2026 ${name} gubernatorial election`), race: { seat: c.special ? "special" : undefined, special: c.special || undefined } }));
    }
    if (s.house?.districts) {
      const ds = Object.keys(s.house.districts);
      const one = ds.length === 1 || s.house.seatsTotal === 1;
      const title = one ? `2026 United States House of Representatives election in ${name}` : `2026 United States House of Representatives elections in ${name}`;
      for (const [d, c] of Object.entries(s.house.districts)) {
        const seat = one ? "00" : pad2(Number(d));
        const note = st === "LA" ? "Louisiana's 2026 House contests were moved after the new map (November 3 primary, December 12 general)." : undefined;
        push(mk(st, "house", c, { url: c.source === "openamerica" ? SRC.openamerica : wikiUrl(title), note, race: { seat, era: eraFor(st, year) } }));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// National presidential contest with electoral votes
// ---------------------------------------------------------------------------
/** First-name prefixes of common nicknames, so "Jim Hedges" and "James Hedges" are one national candidate. */
const NAT_NICK = { JIM: "JAM", BOB: "ROB", BIL: "WIL", MIK: "MIC", TED: "EDW", DIC: "RIC", TOM: "THO", JOE: "JOS", DAN: "DAN", DAV: "DAV", CHU: "CHA", TON: "ANT", STE: "STE" };
function natKey(name0) {
  // a ticket written as one line ("Peter Sonski/Lauren Onak", "Cornel West And Melina Abdullah"): the presidential candidate
  const name = name0.split(/\s*\/\s*|\s+and\s+/i)[0];
  const s = name.replace(/\([^)]*\)|"[^"]*"|“[^”]*”/g, " ").replace(/\b(Jr|Sr)\.?|\b(II|III|IV)\b/g, " ").replace(/[^A-Za-z\- ]/g, " ").trim().split(/\s+/);
  if (!s.length || !s[0]) return name;
  if (s.length === 1) return `?|${s[0].toUpperCase()}`; // surname only: merged below when the surname is unique that year
  const f = s[0].slice(0, 3).toUpperCase();
  return `${NAT_NICK[f] ?? f}|${s[s.length - 1].toUpperCase()}`;
}
/** Display names for the national contest, keyed by natKey, where state files spell a nominee several ways. */
function nationalRaces(presByYearState) {
  const years = [...new Set([...presByYearState.keys()].map((k) => Number(k.split("|")[0])))].sort();
  const out = [];
  for (const year of years) {
    const agg = new Map();
    let total = 0;
    const ev = {};
    const app = APPORTIONMENT[censusFor(year)];
    const evTot = { D: 0, R: 0, other: 0 };
    const otherRecipients = new Map();
    const notes = [];
    for (const st of EV_ORDER) {
      const race = presByYearState.get(`${year}|${st}`);
      if (!race) { warn(`president ${year}: no ${st} contest`); continue; }
      total += race.total ?? 0;
      for (const c of race.cands) {
        const placeholder = /^(Other|Write-ins|Scattering|All others|None of these candidates)$/.test(c.name);
        const k = placeholder ? `__${c.name}` : natKey(c.name);
        let a = agg.get(k);
        if (!a) agg.set(k, (a = { names: new Map(), votes: 0, parties: {}, writein: true, states: 0 }));
        a.names.set(c.name, (a.names.get(c.name) || 0) + (c.votes ?? 0));
        a.votes += c.votes ?? 0;
        a.parties[c.party] = (a.parties[c.party] || 0) + (c.votes ?? 0);
        if (!c.writein) a.writein = false;
        a.states += 1;
      }
      // electoral votes
      const n = app[EV_ORDER.indexOf(st)];
      const top = race.cands.find((c) => c.winner) ?? race.cands[0];
      const winParty = top.party === "D" || top.party === "R" ? top.party : "other";
      const rec = { D: 0, R: 0 };
      const split = DISTRICT_SPLITS[`${year}|${st}`];
      if (split) { rec.D = split.D; rec.R = split.R; rec.note = split.note; }
      else if (winParty === "other") rec.other = n;
      else rec[winParty] = n;
      const f = FAITHLESS[`${year}|${st}`];
      if (f) {
        const moved = (f.other ?? []).reduce((s, x) => s + x[2], 0) + (f.abstain ?? 0);
        rec[f.from] -= moved;
        if (f.other) {
          rec.other = (rec.other ?? 0) + f.other.reduce((s, x) => s + x[2], 0);
          for (const [nm, p, v] of f.other) otherRecipients.set(nm, { party: p, ev: (otherRecipients.get(nm)?.ev ?? 0) + v });
        }
        rec.note = [rec.note, f.note].filter(Boolean).join("; ");
        notes.push(f.note);
      }
      ev[st] = rec;
      evTot.D += rec.D; evTot.R += rec.R; evTot.other += rec.other ?? 0;
    }
    // surname-only lines ("West", "Sonski") join the one candidate with that surname, when there is exactly one
    for (const [k, a] of [...agg]) {
      if (!k.startsWith("?|")) continue;
      const hits = [...agg.keys()].filter((x) => !x.startsWith("?|") && !x.startsWith("__") && x.split("|")[1] === k.slice(2));
      if (hits.length !== 1) continue;
      const b = agg.get(hits[0]);
      b.votes += a.votes;
      for (const [n, v] of a.names) b.names.set(n, (b.names.get(n) || 0) + v);
      for (const [p, v] of Object.entries(a.parties)) b.parties[p] = (b.parties[p] || 0) + v;
      if (!a.writein) b.writein = false;
      agg.delete(k);
    }
    const want = EV_TOTALS[year];
    if (want && (want.D !== evTot.D || want.R !== evTot.R || (want.other ?? 0) !== evTot.other)) throw new Error(`electoral votes ${year}: computed D${evTot.D} R${evTot.R} O${evTot.other}, National Archives D${want.D} R${want.R} O${want.other ?? 0}`);
    const sumApp = app.reduce((s, x) => s + x, 0);
    if (sumApp !== 538) throw new Error(`apportionment ${censusFor(year)} sums to ${sumApp}`);
    const cands = [...agg.values()].map((a) => {
      const name = [...a.names].sort((x, y) => y[1] - x[1])[0][0];
      const party = Object.entries(a.parties).sort((x, y) => y[1] - x[1])[0][0];
      const c = { name, party, votes: a.votes, pct: null };
      if (a.writein) c.writein = true;
      return c;
    });
    // electoral votes per candidate: nominees of D and R by most votes in that party
    const nomD = cands.filter((c) => c.party === "D").sort((a, b) => b.votes - a.votes)[0];
    const nomR = cands.filter((c) => c.party === "R").sort((a, b) => b.votes - a.votes)[0];
    if (nomD) nomD.ev = evTot.D;
    if (nomR) nomR.ev = evTot.R;
    for (const [nm, o] of otherRecipients) {
      const hit = cands.find((c) => natKey(c.name) === natKey(nm));
      if (hit) hit.ev = (hit.ev ?? 0) + o.ev;
      else cands.push({ name: nm, party: o.party, votes: null, pct: null, ev: o.ev });
    }
    const t = finish(cands, { winner: (cs) => cs.find((c) => (c.ev ?? 0) >= 270), total });
    out.push(
      makeRace({
        year, state: "US", office: "president", cands, total: t, ev, evSrc: "nara-ev", evUrl: naraUrl(year), src: "medsl-president", url: SRC["medsl-president"],
        note: ["Popular vote: sum of the state contests (MEDSL). Electoral votes as cast by the electors (National Archives); D and R are the major-party nominees, other counts any other recipient.", notes.length ? `Faithless electors and abstentions: ${notes.join("; ")}.` : ""].filter(Boolean).join(" "),
      }),
    );
    // electoral votes on each state's contest too
    for (const st of EV_ORDER) {
      const race = presByYearState.get(`${year}|${st}`);
      if (race) { race.ev = { [st]: ev[st] }; race.evSrc = "nara-ev"; race.evUrl = naraUrl(year); }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Coverage notes, ordering, writing
// ---------------------------------------------------------------------------
function sortRaces(list) {
  const stageOrder = { general: 0, runoff: 1, primary: 2 };
  return list.sort((a, b) => a.year - b.year || OFFICE_ORDER[a.office] - OFFICE_ORDER[b.office] || String(a.seat ?? "").localeCompare(String(b.seat ?? "")) || Number(!!a.special) - Number(!!b.special) || stageOrder[a.stage] - stageOrder[b.stage] || a.id.localeCompare(b.id));
}

function coverageNote(st, list) {
  const yrs = (o, f = () => true) => {
    const ys = [...new Set(list.filter((r) => r.office === o && f(r)).map((r) => r.year))].sort((a, b) => a - b);
    return ys.length ? `${ys[0]}–${ys[ys.length - 1]} (${ys.length} cycles)` : "none";
  };
  const parts = [];
  parts.push(`President by state ${yrs("president")} from MEDSL, every candidate line; electoral votes from the National Archives.`);
  if (st !== "DC") parts.push(`U.S. Senate ${yrs("senate", (r) => r.year < 2026)} (MEDSL; gaps filled from the candidates dataset; runoffs where a source has them).`);
  parts.push(`${st === "DC" ? "House delegate" : "U.S. House"} ${yrs("house", (r) => r.year < 2026)}: MEDSL through 2022, the candidates dataset for 2024 and for specials and runoffs from 2006 (dates from Wikipedia's list of House special elections); specials before 2006 only when held with the November general. Where a special went to a runoff, the runoff is "special-runoff" and the first round "special" (first rounds and 2025–26 specials from Wikipedia's results tables).`);
  if (st !== "DC") parts.push(`Governor ${yrs("governor", (r) => r.year < 2026)}: Wikipedia results tables before 2006 (only where a page with a results table exists), the candidates dataset from 2006.${["KY", "LA", "MS", "NJ", "VA", "WV"].includes(st) ? " Odd-year governor elections (and odd-year specials) are in the statewide file for this state, not here." : ""}`);
  if (st === "LA") parts.push("Louisiana: the November open election (all candidates on one ballot, a majority wins outright) is stored as the general election, with stage \"runoff\" for the December runoff; its candidates who made the runoff are marked advanced. Louisiana's own odd-year statewide contests, in the statewide file, are stored as primary and runoff in some years.");
  if (list.some((r) => r.year === 2026)) parts.push("2026 results are unofficial (Open America or Wikipedia) until certified returns are added; a count that contradicts its own percentage is left blank.");
  parts.push("Party primaries are not included. Vote counts for unopposed candidates are blank where the state does not count them.");
  parts.push("Incumbent marks come from the candidates dataset (2006 on) and, for House and Senate before 2006, from congress-legislators terms (added by scripts/build-catalog.mjs).");
  if (st === "ME" || st === "AK") parts.push("Ranked-choice contests (Maine from 2018, Alaska from 2022) show the round the source publishes; see each race note.");
  if (st !== "DC") parts.push("House district numbers carry a redistricting era (first election year of the map); mid-decade redraws come from a hand-kept list in scripts/build-races.mjs.");
  return parts.join(" ");
}

function writeState(st, list) {
  const file = path.join(OUT_DIR, `${st}.json`);
  const obj = { state: st, generatedAt: GENERATED, kind: "races", races: sortRaces(list), coverage: st === "US" ? "National presidential contest per year, 1976–2024: popular vote summed from the state contests (MEDSL), electoral votes as cast (National Archives), including faithless electors and abstentions." : coverageNote(st, list) };
  fs.writeFileSync(file, JSON.stringify(obj));
  return fs.statSync(file).size;
}

const isLive = (r) => r.year === 2026 && (r.src === "openamerica" || r.src === "wikipedia-live");

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const live = liveRaces();
  await restoreLiveTotals(live);
  let byState;
  if (LIVE_ONLY) {
    console.log("build-races: live-only mode (replacing the live 2026 races in the existing files)");
    byState = {};
    for (const [st] of STATES) {
      const f = path.join(OUT_DIR, `${st}.json`);
      if (!fs.existsSync(f)) { warn(`live-only: ${f} missing; run the full build with data/raw present`); continue; }
      const cur = JSON.parse(fs.readFileSync(f, "utf8"));
      // build-catalog put the person's display name in `name` and the source spelling in `ballot`: go back to the source
      // spelling (as a full build writes it), so markAdvanced matches runoff names and the catalog renames them again
      for (const r of cur.races) for (const c of r.cands) if (c.ballot) { c.name = c.ballot; delete c.ballot; }
      // keep person ids from the previous catalog run for unchanged 2026 candidates
      const oldPid = new Map(cur.races.filter(isLive).flatMap((r) => r.cands.filter((c) => c.pid).map((c) => [`${r.id}|${c.name}`, c.pid])));
      byState[st] = cur.races.filter((r) => !isLive(r));
      for (const r of live[st] ?? []) { for (const c of r.cands) { const p = oldPid.get(`${r.id}|${c.name}`); if (p) c.pid = p; } byState[st].push(r); }
    }
    const us = path.join(OUT_DIR, "US.json");
    if (fs.existsSync(us)) byState.US = JSON.parse(fs.readFileSync(us, "utf8")).races;
  } else {
    const pages = await loadWikiPages();
    const { races, presByYearState } = build();
    const us = nationalRaces(presByYearState);
    byState = races;
    byState.US = us;
    for (const [st, list] of Object.entries(live)) (byState[st] ||= []).push(...list);
    applyWikipedia(byState, pages);
  }
  markAdvanced(byState);
  // unique ids (a clash is a builder error: reported by checkRaces, never renamed silently)
  const sizes = {};
  for (const [st, list] of Object.entries(byState)) sizes[st] = writeState(st, list);
  const totalBytes = Object.values(sizes).reduce((s, x) => s + x, 0);
  const count = Object.values(byState).reduce((s, l) => s + l.length, 0);
  const lines = Object.values(byState).reduce((s, l) => s + l.reduce((t, r) => t + r.cands.length, 0), 0);
  console.log(`build-races: ${count} races, ${lines} candidate lines, ${Object.keys(sizes).length} files, ${(totalBytes / 1024).toFixed(0)} KB`);
  const big = Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s, b]) => `${s} ${(b / 1024).toFixed(0)} KB`);
  console.log(`largest: ${big.join(", ")}`);
  if (!LIVE_ONLY) validate(byState);
  const errors = checkRaces(byState);
  for (const w of warnings) console.log("warning:", w);
  for (const e of errors) console.log("ERROR:", e);
  console.log(`checks: ${errors.length} errors${LIVE_ONLY ? " (live-only mode: reported, not fatal)" : ""}`);
  if (errors.length && !LIVE_ONLY) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Consistency checks on the written races (errors fail a full build)
// ---------------------------------------------------------------------------
/** Contests where the winner is legitimately not the popular-vote leader: the national presidential contest
 *  (electoral votes). Ranked-choice contests are stored with their final round, where the winner leads. */
const WINNER_NOT_TOP = (r) => r.state === "US" && r.office === "president";
function checkRaces(byState) {
  const errors = [];
  const all = Object.values(byState).flat();
  const seen = new Map();
  for (const r of all) { if (seen.has(r.id)) errors.push(`duplicate race id ${r.id}`); seen.set(r.id, r); }
  for (const r of all) {
    const winners = r.cands.filter((c) => c.winner);
    if (winners.length > (r.seats ?? 1)) errors.push(`${r.id}: ${winners.length} winners`);
    if (r.cands.some((c) => c.winner && c.advanced)) errors.push(`${r.id}: a candidate is both winner and advanced`);
    const withVotes = r.cands.filter((c) => c.votes != null);
    const top = withVotes.slice().sort((a, b) => b.votes - a.votes)[0];
    if (winners.length === 1 && top && winners[0].votes != null && winners[0] !== top && winners[0].votes < top.votes && !WINNER_NOT_TOP(r)) errors.push(`${r.id}: winner ${winners[0].name} (${winners[0].votes}) is not the top vote-getter ${top.name} (${top.votes})`);
    const sum = withVotes.reduce((t, c) => t + c.votes, 0);
    if (r.total != null && sum > r.total) errors.push(`${r.id}: candidate votes ${sum} exceed the total ${r.total}`);
    if (r.total) for (const c of withVotes) if (c.pct != null && Math.abs((c.votes / r.total) * 100 - c.pct) > 0.5) { errors.push(`${r.id}: ${c.name} ${c.votes} votes is ${((c.votes / r.total) * 100).toFixed(2)}% of ${r.total}, but pct is ${c.pct}`); break; }
    const incs = r.cands.filter((c) => c.inc);
    if (incs.length > 1 && (r.office === "senate" || r.office === "governor")) errors.push(`${r.id}: ${incs.length} incumbents (${incs.map((c) => c.name).join(", ")})`);
    if (r.office === "governor" && r.year % 2) errors.push(`${r.id}: odd-year governor contests belong in statewide/`);
    if (r.office === "house" && r.state !== "DC" && r.seat) {
      const one = isAtLarge(r.state, r.year);
      if (one !== (r.seat === "00")) errors.push(`${r.id}: seat ${r.seat} but the state has ${houseSeats(r.state, r.year)} seat(s)`);
    }
    if ((r.stage === "runoff" || r.year % 2) && !r.date && r.state !== "US") errors.push(`${r.id}: runoff or odd-year contest without a date`);
    if (r.date && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) errors.push(`${r.id}: bad date ${r.date}`);
  }
  // a first round must not repeat its runoff's counts (the Louisiana MEDSL error)
  for (const r of all) {
    if (r.stage !== "runoff") continue;
    const first = seen.get(r.id.replace(/-runoff$/, ""));
    if (!first || first === r) continue;
    const rv = new Set(r.cands.map((c) => c.votes).filter((v) => v > 100));
    const same = first.cands.filter((c) => rv.has(c.votes));
    if (same.length >= 2) errors.push(`${first.id}: ${same.length} counts repeat the runoff's (${same.map((c) => `${c.name} ${c.votes}`).join(", ")})`);
  }
  for (const m of winnerFlagMismatch) warn(`winner flag: ${m}`);
  // ids across races/, statewide/ and local/ (the other builders write those; clashes are reported here)
  const other = new Map();
  const scan = (dir, label) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) { scan(p, `${label}/${f}`); continue; }
      if (!/^[A-Z]{2}\.json$/.test(f)) continue;
      try { for (const r of JSON.parse(fs.readFileSync(p, "utf8")).races ?? []) if (seen.has(r.id)) other.set(r.id, `${label}/${f}`); } catch { warn(`could not read ${p}`); }
    }
  };
  scan(path.join(ROOT, "public", "data", "statewide"), "statewide");
  scan(path.join(ROOT, "public", "data", "local"), "local");
  for (const [id, where] of other) warn(`race id ${id} is also in ${where}`);
  console.log(`checks: ${all.length} races; ${other.size} ids also used in statewide/ or local/`);
  return errors;
}

// ---------------------------------------------------------------------------
// Validation against src/data/elections.json
// ---------------------------------------------------------------------------
function validate(byState) {
  if (!fs.existsSync(ELECTIONS)) return;
  const E = JSON.parse(fs.readFileSync(ELECTIONS, "utf8"));
  const mism = [];
  let checked = 0;
  const sumParties = (rs) => {
    const p = Object.fromEntries(PARTIES.map((x) => [x, 0]));
    let t = 0;
    for (const r of rs) for (const c of r.cands) { p[c.party] += c.votes ?? 0; t += c.votes ?? 0; }
    return { p, t };
  };
  const cmp = (label, mine, theirs) => {
    checked++;
    const diffs = [];
    if (mine.t !== theirs.total) diffs.push(`total ${mine.t} vs ${theirs.total}`);
    for (const x of PARTIES) if ((mine.p[x] ?? 0) !== (theirs.parties?.[x] ?? 0)) diffs.push(`${x} ${mine.p[x]} vs ${theirs.parties?.[x] ?? 0}`);
    if (diffs.length) mism.push(`${label}: ${diffs.join(", ")}`);
  };
  for (const [st, years] of Object.entries(E.states_data)) {
    const list = byState[st] ?? [];
    for (const [y, cell] of Object.entries(years)) {
      const year = Number(y);
      const rs = list.filter((r) => r.year === year && r.stage === "general");
      if (cell.president) cmp(`${st} ${y} president`, sumParties(rs.filter((r) => r.office === "president")), cell.president);
      if (cell.governor) {
        const gov = rs.filter((r) => r.office === "governor");
        cmp(`${st} ${y} governor`, sumParties(gov.some((r) => !r.special) ? gov.filter((r) => !r.special) : gov), cell.governor);
      }
      if (cell.house) cmp(`${st} ${y} house`, sumParties(rs.filter((r) => r.office === "house" && !r.special)), cell.house);
      for (const s of cell.senate ?? []) {
        const mine = rs.filter((r) => r.office === "senate" && !!r.special === !!s.special);
        if (mine.length === 1) cmp(`${st} ${y} senate${s.special ? " special" : ""}`, sumParties(mine), s);
        else mism.push(`${st} ${y} senate${s.special ? " special" : ""}: ${mine.length} matching races`);
      }
    }
  }
  const out = path.join(ROOT, "data", "raw", "races-validation.txt");
  fs.writeFileSync(out, mism.join("\n") + "\n");
  console.log(`validation: ${checked} totals compared with elections.json, ${mism.length} mismatches (listed in ${path.relative(ROOT, out)})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
