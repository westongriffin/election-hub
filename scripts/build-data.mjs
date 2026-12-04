#!/usr/bin/env node
// Builds src/data/elections.json from the raw public sources in data/raw/.
// Run `npm run data:fetch` first. Every number in the app traces back to this script.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { readCsvObjects, num, STATES, ABBRS, abbrFromName, FIPS_TO_ABBR } from "./lib.mjs";
import { titleCase } from "./names.mjs";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const RAW = path.join(ROOT, "data", "raw");
const OUT = path.join(ROOT, "src", "data", "elections.json");
const raw = (...p) => path.join(RAW, ...p);

const PARTIES = ["D", "R", "L", "G", "I", "O"];
const warnings = [];
const warn = (msg) => warnings.push(msg);

// ---------------------------------------------------------------------------
// Party classification
// ---------------------------------------------------------------------------

/** Rows that are not votes for anyone: blank, void, over/under votes, exhausted ranked-choice ballots. */
const NON_VOTE = /^(BLANK|VOID|OVER ?VOTE|UNDER ?VOTE|EXHAUSTED|SPOILED|TOTAL|BLANKS|NOT DESIGNATED)/;

/**
 * A few major-party candidates carry a blank party code in the source files
 * (2024 MS/NV/SD/VT president, 2024 MS/NV Senate, 2020 WY Senate, 2022 AK Senate).
 * Keyed by an upper-cased fragment of the candidate name.
 */
const NAME_OVERRIDES = [
  [/HARRIS, KAMALA/, "D"], [/TRUMP, DONALD/, "R"], [/KENNEDY, ROBERT F/, "I"],
  [/ROGER F\. WICKER/, "R"], [/TY PINKINS/, "D"], [/JACKY S\. ROSEN/, "D"], [/^SAM BROWN$/, "R"],
  [/CYNTHIA M\. LUMMIS/, "R"], [/MERAV BEN DAVID/, "D"],
  [/MURKOWSKI/, "R"], [/TSHIBAKA, KELLY/, "R"], [/CHESBRO, PATRICIA/, "D"], [/KELLEY, BUZZ/, "R"],
  // House rows with a blank party code: Jay Katzen (R nominee, VA-9 2002) and Shelley Sekula-Gibbs
  // (the Republican write-in for the full term in TX-22 2006, listed as R on the same-day special).
  [/^J KATZEN$/, "R"], [/^SHELLEY SEKULA GIBBS$/, "R"],
];

/**
 * Exact ballot labels that the pattern rules below would misfile:
 * - DFL (Minnesota Democratic-Farmer-Labor, 2024 president) and GOP (Washington 2024 Senate).
 * - INDEPENDENT-REPUBLICAN: the Minnesota Republican Party's ballot name until 1995 (1992 House).
 *   "INDEPENDENT REPUBLICAN PARTY" (a minor party, Arizona 2020) stays Other.
 * - RE: truncated Republican label for Daniel Holtz, the Republican nominee in IN-3 1998.
 * - Independents running under a personal or petition label: Joe Lieberman (CT 2006),
 *   Dan Osborn (NE 2024), Rick Becker (ND 2022).
 */
const PARTY_LABELS = new Map([
  ["DFL", "D"], ["DEMOCRATIC-FARMER-LABOR", "D"], ["DEMOCRATIC-FARM-LABOR", "D"],
  ["GOP", "R"], ["INDEPENDENT-REPUBLICAN", "R"], ["RE", "R"],
  ["CONNECTICUT FOR LIEBERMAN", "I"], ["BY PETITION", "I"], ["RICK BECKER", "I"],
]);

/**
 * Candidates whose ballot label maps to the wrong bucket under PARTY_LABELS:
 * Jill Stein ran in Nebraska 2024 "by petition" but was the Green nominee; John Mertens (CT 2010 Senate)
 * was the "Connecticut for Lieberman" party's nominee, a minor party, not an independent.
 */
const LABEL_EXCEPTIONS = [
  [/^STEIN, JILL$|^JILL STEIN$/, "G"],
  [/^JOHN MERTENS$/, "O"],
];

/** MEDSL party_simplified, used only when party_detailed matches no bucket. */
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
  return "O"; // write-ins, scattering, unlabeled minor candidates and minor parties
}

function isNonVote(candidateRaw, partyRaw) {
  const c = String(candidateRaw || "").toUpperCase().trim();
  const p = String(partyRaw || "").toUpperCase().trim();
  return NON_VOTE.test(c) || NON_VOTE.test(p);
}

function normName(name) {
  return String(name || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

// Name display (casing, source typo fixes, "LAST, FIRST" reordering) lives in scripts/names.mjs, shared with
// scripts/build-races.mjs. titleCase(name, year, state) also applies the contest-specific typo fixes.

/**
 * Collapse candidate lines (fusion tickets, multiple party labels) into candidates,
 * then sum by party bucket. Returns { total, parties, top, n }.
 */
function tallyContest(rows) {
  const byCand = new Map();
  let total = 0;
  for (const r of rows) {
    const votes = num(r.votes) ?? 0;
    if (isNonVote(r.candidate, r.party)) continue;
    const key = normName(r.candidate) || `__${r.party}`;
    const bucket = bucketParty(r.party, r.candidate, r.writein, r.simplified);
    let cand = byCand.get(key);
    if (!cand) {
      cand = { name: r.candidate, votes: 0, buckets: {}, isWritein: String(r.writein).toUpperCase() === "TRUE" };
      byCand.set(key, cand);
    }
    cand.votes += votes;
    cand.buckets[bucket] = (cand.buckets[bucket] || 0) + votes;
    total += votes;
  }
  const parties = Object.fromEntries(PARTIES.map((p) => [p, 0]));
  const top = [];
  for (const cand of byCand.values()) {
    // Fusion tickets: credit the candidate to the major-party line (D or R) that carried more of
    // their votes (NY 1978: Frank Horton ran on R and D lines and is a Republican); with no major
    // line, to the line with the most votes.
    const lines = Object.entries(cand.buckets);
    const major = lines.filter(([b]) => b === "D" || b === "R");
    const party = (major.length ? major : lines).sort((a, b) => b[1] - a[1])[0][0];
    parties[party] += cand.votes;
    top.push({ name: cand.name, party, votes: cand.votes, writein: cand.isWritein });
  }
  top.sort((a, b) => b.votes - a.votes);
  return { total, parties, top, n: byCand.size };
}

// ---------------------------------------------------------------------------
// MEDSL: president, senate, house
// ---------------------------------------------------------------------------

function loadPresident() {
  const rows = readCsvObjects(raw("medsl", "1976-2024-president.csv"));
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.year}|${r.state_po}`;
    if (!groups.has(key)) groups.set(key, { year: +r.year, abbr: r.state_po, totalvotes: num(r.totalvotes), rows: [] });
    groups.get(key).rows.push({ candidate: r.candidate, party: r.party_detailed, simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  const out = {};
  for (const g of groups.values()) {
    if (!ABBRS.has(g.abbr)) continue;
    const t = tallyContest(g.rows);
    (out[g.abbr] ||= {})[g.year] = {
      total: t.total,
      parties: t.parties,
      top: t.top.filter((c) => !c.writein || c.votes > t.total * 0.005).slice(0, 6).map((c) => [titleCase(c.name), c.party, c.votes]),
    };
  }
  return out;
}

/**
 * Documented corrections to the MEDSL Senate file, applied right after loading.
 * - WY 1978: the file swaps the votes of Alan Simpson (R, elected 82,908) and Raymond Whitaker
 *   (D, 50,456); the certified canvass and the Clerk's statistics give Simpson the 82,908.
 */
function correctSenateSource(rows) {
  const wy = rows.filter((r) => +r.year === 1978 && r.state_po === "WY" && String(r.stage).toLowerCase() === "gen");
  const simpson = wy.find((r) => /SIMPSON/i.test(r.candidate));
  const whitaker = wy.find((r) => /WHITAKER/i.test(r.candidate));
  if (!simpson || !whitaker) throw new Error("senate source fix: WY 1978 Simpson/Whitaker rows not found");
  if (num(simpson.candidatevotes) < num(whitaker.candidatevotes)) {
    [simpson.candidatevotes, whitaker.candidatevotes] = [whitaker.candidatevotes, simpson.candidatevotes];
  } else warn("senate source fix: WY 1978 Simpson already leads Whitaker; swap skipped (source corrected upstream?)");
  // Louisiana 2002: the file codes both the November 5 open primary and the December 7 runoff as "gen", so
  // Landrieu and Terrell appear twice. The runoff rows are Landrieu 638,654 and Terrell 596,642 (certified).
  for (const [who, votes] of [["LANDRIEU", 638654], ["TERRELL", 596642]]) {
    const r = rows.find((x) => +x.year === 2002 && x.state_po === "LA" && String(x.stage).toLowerCase() === "gen" && new RegExp(who).test(x.candidate) && num(x.candidatevotes) === votes);
    if (r) r.stage = "runoff";
    else warn(`senate source fix: LA 2002 ${who} runoff row not found (source corrected upstream?)`);
  }
  // Any other candidate listed twice in one general-election contest means mixed stages; flag it.
  const seen = new Map();
  for (const r of rows) {
    if (String(r.stage).toLowerCase() !== "gen" || !r.candidate || String(r.writein).toUpperCase() === "TRUE") continue;
    const k = `${r.year}|${r.state_po}|${r.special}|${r.candidate}|${r.party_detailed}`;
    if (seen.has(k)) warn(`senate: ${r.candidate} listed twice in ${r.state_po} ${r.year} (${seen.get(k)} and ${r.candidatevotes} votes)`);
    else seen.set(k, r.candidatevotes);
  }
  return rows;
}

function loadSenate() {
  const rows = correctSenateSource(readCsvObjects(raw("medsl", "1976-2024-senate-state.csv")));
  const groups = new Map();
  // Runoffs (Georgia 2020 -> Jan 2021, Georgia 2022) decide the seat; keep their winners by cycle.
  const runoffWinner = new Map();
  for (const r of rows) {
    if (!/runoff/i.test(String(r.stage))) continue;
    const year = +r.year - (+r.year % 2);
    const special = String(r.special).toUpperCase() === "TRUE";
    const key = `${year}|${r.state_po}|${special ? "S" : "R"}`;
    const votes = num(r.candidatevotes) ?? 0;
    const cur = runoffWinner.get(key);
    if (!cur || votes > cur.votes) runoffWinner.set(key, { votes, party: bucketParty(r.party_detailed, r.candidate, r.writein, r.party_simplified), name: r.candidate });
  }
  for (const r of rows) {
    if (String(r.stage).toLowerCase() !== "gen") continue; // primaries and runoffs are handled separately
    const special = String(r.special).toUpperCase() === "TRUE";
    const key = `${r.year}|${r.state_po}|${special ? "S" : "R"}`;
    if (!groups.has(key)) groups.set(key, { year: +r.year, abbr: r.state_po, special, unofficial: false, rows: [] });
    const g = groups.get(key);
    if (String(r.unofficial).toUpperCase() === "TRUE") g.unofficial = true;
    g.rows.push({ candidate: r.candidate, party: r.party_detailed, simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  const out = {};
  for (const g of groups.values()) {
    if (!ABBRS.has(g.abbr)) continue;
    if (g.year % 2 !== 0) continue; // 2021 Georgia runoffs belong to the 2020 cycle and are already decided there
    const t = tallyContest(g.rows);
    const contest = {
      special: g.special,
      total: t.total,
      parties: t.parties,
      top: t.top.filter((c) => !c.writein || c.votes > t.total * 0.005).slice(0, 5).map((c) => [titleCase(c.name), c.party, c.votes]),
      uncontested: t.total <= 1,
      winner: t.top.length ? t.top[0].party : null,
      marginPct: t.total > 1 && t.top.length ? Math.round(((t.top[0].votes - (t.top[1]?.votes ?? 0)) / t.total) * 1000) / 10 : null,
    };
    const ro = runoffWinner.get(`${g.year}|${g.abbr}|${g.special ? "S" : "R"}`);
    if (ro) {
      contest.winner = ro.party;
      contest.runoff = titleCase(ro.name);
    }
    if (g.unofficial) contest.unofficial = true;
    ((out[g.abbr] ||= {})[g.year] ||= []).push(contest);
  }
  for (const abbr of Object.keys(out)) for (const y of Object.keys(out[abbr])) out[abbr][y].sort((a, b) => Number(a.special) - Number(b.special));
  return out;
}

/**
 * House seat-winner overrides, applied after the runoff rule. Each is documented:
 * - TX-23 2006: after LULAC v. Perry the district held an open November contest (Bonilla R led with
 *   48.6%) and a December 12 runoff won by Ciro Rodriguez (D), 54.3% to 45.7%.
 */
const HOUSE_WINNER_OVERRIDES = new Map([["2006|TX|23", { party: "D", name: "Ciro D. Rodriguez" }]]);

/**
 * Documented reclassifications of House source rows. The MEDSL file codes the TX-23 2006 December
 * runoff (Rodriguez 38,256, Bonilla 32,217) as the regular general; it is a runoff of the November
 * open contest (special=TRUE), so votes come from November and the seat from the runoff.
 */
function houseRowKind(r) {
  const stage = String(r.stage).toUpperCase();
  const runoff = String(r.runoff).toUpperCase() === "TRUE";
  const special = String(r.special).toUpperCase() === "TRUE";
  if (+r.year === 2006 && r.state_po === "TX" && Number(r.district) === 23 && stage === "GEN" && !special) return "runoff";
  if (stage === "GEN" && runoff) return "runoff";
  if (stage === "GEN" && !special) return "regular";
  // November special or open contests: Texas 1996 (court-ordered redistricting, coded stage PRI) and
  // Texas 2006 (LULAC v. Perry, coded stage GEN). Used only for districts with no regular rows.
  if (special && (stage === "GEN" || stage === "PRI")) return "special";
  return null;
}

function loadHouse() {
  const full = raw("medsl", "1976-2024-house.csv");
  const file = fs.existsSync(full) ? full : raw("medsl", "1976-2022-house.csv");
  const rows = readCsvObjects(file);
  const partyCol = rows[0] && "party_detailed" in rows[0] ? "party_detailed" : "party";
  const groups = new Map(); // year|state -> { regular, special, runoff: district -> rows }
  for (const r of rows) {
    const kind = houseRowKind(r);
    if (!kind) continue;
    if (+r.year % 2 !== 0) continue;
    const key = `${r.year}|${r.state_po}`;
    if (!groups.has(key)) groups.set(key, { year: +r.year, abbr: r.state_po, regular: new Map(), special: new Map(), runoff: new Map() });
    const bucket = groups.get(key)[kind];
    const d = String(Number(r.district) || 0);
    if (!bucket.has(d)) bucket.set(d, []);
    bucket.get(d).push({ candidate: r.candidate, party: r[partyCol], simplified: r.party_simplified, votes: r.candidatevotes, writein: r.writein });
  }
  const out = {};
  const fallbacks = [];
  const runoffs = [];
  for (const g of groups.values()) {
    if (!ABBRS.has(g.abbr) || g.abbr === "DC") continue; // DC elects a non-voting delegate
    const districts = new Map(g.regular);
    for (const [d, drows] of g.special) {
      if (districts.has(d)) continue;
      districts.set(d, drows);
      fallbacks.push(`${g.abbr}-${d} ${g.year}`);
    }
    if (!districts.size) continue;
    const parties = Object.fromEntries(PARTIES.map((p) => [p, 0]));
    const seats = Object.fromEntries(PARTIES.map((p) => [p, 0]));
    const winners = {};
    let total = 0;
    for (const [d, drows] of districts) {
      const t = tallyContest(drows);
      total += t.total;
      for (const p of PARTIES) parties[p] += t.parties[p];
      // The seat goes to the runoff winner where a runoff was held (TX 1996, LA 2002, TX 2006),
      // otherwise to the plurality leader of the November vote.
      const ro = g.runoff.has(d) ? tallyContest(g.runoff.get(d)) : null;
      const deciding = ro && ro.top.length ? ro : t;
      if (!deciding.top.length) continue;
      let party = deciding.top[0].party;
      let name = titleCase(deciding.top[0].name, g.year, g.abbr);
      const margin = deciding.total ? Math.round(((deciding.top[0].votes - (deciding.top[1]?.votes ?? 0)) / deciding.total) * 1000) / 10 : null;
      if (ro) runoffs.push(`${g.abbr}-${d} ${g.year} -> ${party} ${name}`);
      const ov = HOUSE_WINNER_OVERRIDES.get(`${g.year}|${g.abbr}|${d}`);
      if (ov) {
        if (ov.party !== party) console.log(`house override ${g.abbr}-${d} ${g.year}: ${party} ${name} -> ${ov.party} ${ov.name}`);
        party = ov.party;
        name = ov.name;
      }
      seats[party] += 1;
      winners[d.padStart(2, "0")] = [party, name, margin];
    }
    (out[g.abbr] ||= {})[g.year] = { total, parties, seats, districts: districts.size, winners };
  }
  if (fallbacks.length) console.log(`house: ${fallbacks.length} districts from November special/open contests: ${fallbacks.join(", ")}`);
  if (runoffs.length) console.log(`house: seats decided by runoff: ${runoffs.join("; ")}`);
  return { data: out, years: [...new Set(rows.map((r) => +r.year))].sort(), file: path.basename(file) };
}

// ---------------------------------------------------------------------------
// Candidates in American General Elections, 2006–2024 (Snyder et al.). Same lineage as MEDSL;
// used for House years MEDSL lacks (2024) and for governor races.
// ---------------------------------------------------------------------------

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

/** A party label that bucketParty sends back to the same bucket. */
function candPartyLabel(bucket, formal) {
  return { D: "DEMOCRAT", R: "REPUBLICAN", L: "LIBERTARIAN", G: "GREEN", I: "INDEPENDENT" }[bucket] ?? (formal || "OTHER");
}

function loadCandidates() {
  const file = raw("cand", "candidates_2006-2024.tsv");
  if (!fs.existsSync(file)) return { house: {}, governor: {}, houseYears: [] };
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines[0].split("\t");
  const rows = lines.slice(1).map((l) => {
    const cells = l.split("\t").map((c) => c.replace(/^"|"$/g, ""));
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
  const groups = new Map(); // office|year|state -> district -> rows
  // Senate specials, kept only to place off-cycle specials (odd years, January 2010 Massachusetts) in the
  // Senate composition. Here "dist" is the Senate class of the seat.
  const senateSpecials = new Map(); // year|state|class -> rows
  for (const r of rows) {
    if (r.office === "S" && r.type === "S" && r.runoff !== "1.0") {
      const key = `${Math.round(Number(r.year))}|${r.state}|${Math.round(Number(r.dist))}`;
      if (!senateSpecials.has(key)) senateSpecials.set(key, []);
      senateSpecials.get(key).push({ candidate: r.name_snyder, party: candPartyLabel(candParty(r.party, r.party_formal), r.party_formal), votes: r.candidatevotes, writein: /^W-I/i.test(r.party_formal) ? "TRUE" : "FALSE" });
    }
    if (r.type !== "G") continue; // general elections only (S = special)
    if (r.runoff === "1.0") continue;
    const year = Math.round(Number(r.year));
    if (year % 2 !== 0) continue;
    const office = r.office;
    if (office !== "H" && office !== "G" && office !== "S") continue;
    const key = `${office}|${year}|${r.state}`;
    if (!groups.has(key)) groups.set(key, { office, year, abbr: r.state, districts: new Map() });
    const g = groups.get(key);
    const d = office === "H" ? String(Math.round(Number(r.dist || 0))) : office === "S" ? String(r.dist || "0") : "0";
    if (!g.districts.has(d)) g.districts.set(d, []);
    g.districts.get(d).push({ candidate: r.name_snyder, party: candPartyLabel(candParty(r.party, r.party_formal), r.party_formal), votes: r.candidatevotes, writein: /^W-I/i.test(r.party_formal) ? "TRUE" : "FALSE" });
  }
  const house = {};
  const governor = {};
  const senateFill = {};
  const houseYears = new Set();
  for (const g of groups.values()) {
    if (!ABBRS.has(g.abbr) || g.abbr === "DC") continue;
    if (g.office === "H") {
      const parties = Object.fromEntries(PARTIES.map((p) => [p, 0]));
      const seats = Object.fromEntries(PARTIES.map((p) => [p, 0]));
      const winners = {};
      let total = 0;
      for (const [d, drows] of g.districts) {
        const t = tallyContest(drows);
        total += t.total;
        for (const p of PARTIES) parties[p] += t.parties[p];
        if (t.top.length) {
          seats[t.top[0].party] += 1;
          winners[String(Number(d) || 0).padStart(2, "0")] = [t.top[0].party, titleCase(t.top[0].name), t.total ? Math.round(((t.top[0].votes - (t.top[1]?.votes ?? 0)) / t.total) * 1000) / 10 : null];
        }
      }
      (house[g.abbr] ||= {})[g.year] = { total, parties, seats, districts: g.districts.size, winners };
      houseYears.add(g.year);
    } else if (g.office === "S") {
      // One contest per "dist" value (a state can have a regular and a special race in the same year).
      const contests = [...g.districts.values()].map((drows) => {
        const t = tallyContest(drows);
        return {
          total: t.total,
          parties: t.parties,
          top: t.top.filter((c) => !c.writein || c.votes > t.total * 0.005).slice(0, 5).map((c) => [titleCase(c.name), c.party, c.votes]),
          uncontested: t.total <= 1,
          winner: t.top.length ? t.top[0].party : null,
          marginPct: t.total > 1 && t.top.length ? Math.round(((t.top[0].votes - (t.top[1]?.votes ?? 0)) / t.total) * 1000) / 10 : null,
        };
      });
      (senateFill[g.abbr] ||= {})[g.year] = contests;
    } else {
      const t = tallyContest(g.districts.get("0"));
      (governor[g.abbr] ||= {})[g.year] = {
        total: t.total,
        parties: t.parties,
        top: t.top.filter((c) => !c.writein || c.votes > t.total * 0.005).slice(0, 5).map((c) => [titleCase(c.name), c.party, c.votes]),
        winner: t.top.length ? t.top[0].party : null,
        marginPct: t.total && t.top.length ? Math.round(((t.top[0].votes - (t.top[1]?.votes ?? 0)) / t.total) * 1000) / 10 : null,
      };
    }
  }
  const senateSpecialWinners = [];
  for (const [key, srows] of senateSpecials) {
    const [year, abbr, cls] = key.split("|");
    const t = tallyContest(srows);
    if (t.top.length) senateSpecialWinners.push({ abbr, year: Number(year), cls: Number(cls), party: t.top[0].party, name: titleCase(t.top[0].name) });
  }
  return { house, governor, senateFill, senateSpecials: senateSpecialWinners, houseYears: [...houseYears].sort() };
}

// ---------------------------------------------------------------------------
// Wikipedia-compiled statewide returns (scripts/fetch-wikipedia-history.mjs): governors before 2006
// and other statewide executive offices from 2000.
// ---------------------------------------------------------------------------

function loadWikipediaStatewide() {
  const file = raw("wikipedia", "statewide.json");
  if (!fs.existsSync(file)) return { governor: {}, statewide: {}, count: 0 };
  const cache = JSON.parse(fs.readFileSync(file, "utf8"));
  const governor = {};
  const statewide = {};
  for (const c of cache.contests) {
    if (!ABBRS.has(c.abbr) || c.total == null) continue;
    const suffix = (n) => String(n).replace(/,?\s+(Jr|Sr)\.?$/i, (_, w) => ` ${w[0].toUpperCase()}${w.slice(1).toLowerCase()}.`);
    const top = c.cands.filter((x) => x.votes != null).slice(0, 5).map((x) => [suffix(x.name), x.party, x.votes]);
    const rec = {
      total: c.total,
      parties: { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0, ...c.parties },
      top,
      winner: top.length ? top[0][1] : null,
      marginPct: c.total && top.length ? Math.round(((top[0][2] - (top[1]?.[2] ?? 0)) / c.total) * 1000) / 10 : null,
      source: "wikipedia",
    };
    if (c.office === "governor") (governor[c.abbr] ||= {})[c.year] = rec;
    else ((statewide[c.abbr] ||= {})[c.year] ||= []).push({ office: c.office, label: c.label, ...rec });
  }
  return { governor, statewide, count: cache.contests.length };
}

// ---------------------------------------------------------------------------
// Wikipedia yearly summaries: legislative seats by party for years after the Klarner returns (2023+).
// Odd-year elections (Louisiana, Mississippi, New Jersey, Virginia) are attached to the following even cycle.
// ---------------------------------------------------------------------------
function loadLegislatureSeats() {
  const file = raw("wikipedia", "legislature-seats.json");
  if (!fs.existsSync(file)) return {};
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const out = {}; // abbr -> cycle -> { house?, senate? } seats-only
  for (const [y, states] of Object.entries(data)) {
    const year = Number(y);
    const cycle = year % 2 ? year + 1 : year;
    for (const [abbr, chambers] of Object.entries(states)) {
      if (!ABBRS.has(abbr)) continue;
      for (const [chamber, rec] of Object.entries(chambers)) {
        ((out[abbr] ||= {})[cycle] ||= {})[chamber] = {
          votes: null,
          seats: rec.seats,
          seatsBefore: rec.seatsBefore,
          contests: null,
          seatsUp: null,
          totalSeats: rec.totalSeats,
          noVotes: 0,
          flagged: 0,
          electedIn: year,
          source: "wikipedia",
        };
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ballotpedia: registered voters by party, one snapshot per cycle (states that register by party)
// ---------------------------------------------------------------------------

function stripTags(x) {
  return x
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Snapshot month/year -> the election cycle it is nearest to (November of an even year), and the distance in months. */
function cycleForSnapshot(month, year) {
  const m = MONTHS.indexOf(month.toLowerCase());
  const abs = year * 12 + m;
  const options = [];
  for (const cy of [year - 1, year, year + 1]) {
    if (cy % 2 !== 0) continue;
    options.push({ cycle: cy, dist: Math.abs(abs - (cy * 12 + 10)) });
  }
  return options.sort((a, b) => a.dist - b.dist); // nearest first; a snapshot may fall back to its other neighbour
}

function loadPartyRegistration() {
  const file = raw("ballotpedia", "partisan_affiliations.html");
  if (!fs.existsSync(file)) return { data: {}, snapshots: [] };
  const html = fs.readFileSync(file, "utf8");
  // Pass 1: parse every snapshot table.
  const found = [];
  const re = /<table[^>]*>([\s\S]*?)<\/table>/g;
  let m;
  while ((m = re.exec(html))) {
    const table = m[0];
    const cap = (table.match(/<caption[^>]*>([\s\S]*?)<\/caption>/) || [])[1];
    const label = cap ? stripTags(cap) : "";
    const when = label.match(/\((\w+)\s+(\d{4})\)/);
    if (!/Partisan affiliation of registered voters/i.test(label) || !when) continue;
    const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => stripTags(c[1])));
    const header = rows[0].map((h) => h.toLowerCase());
    const col = (test) => header.findIndex((h) => test(h));
    const iD = col((h) => h.startsWith("democratic"));
    const iR = col((h) => h.startsWith("republican"));
    const iI = col((h) => h.startsWith("independent"));
    const iL = col((h) => h.startsWith("libertarian"));
    const iG = col((h) => h.startsWith("green"));
    const iTotal = col((h) => h.startsWith("total registrants"));
    const iOther = col((h) => h.startsWith("other"));
    const skip = new Set([iD, iR, iI, iL, iG, iTotal, 0]);
    const named = header.map((h, i) => i).filter((i) => !skip.has(i) && !header[i].startsWith("%") && header[i] !== "");
    const states = {};
    for (const r of rows.slice(1)) {
      const abbr = abbrFromName(r[0].replace(/\[\d+\]/g, "").trim());
      if (!abbr || r.length < 3) continue;
      const v = (i) => (i >= 0 ? num(r[i]) : null);
      const D = v(iD) ?? 0;
      const R = v(iR) ?? 0;
      const I = v(iI) ?? 0;
      const L = v(iL) ?? 0;
      const G = v(iG) ?? 0;
      let O = 0;
      if (iTotal >= 0) O = v(iOther) ?? 0;
      else for (const i of named) O += v(i) ?? 0;
      const total = iTotal >= 0 ? (v(iTotal) ?? D + R + I + L + G + O) : D + R + I + L + G + O;
      if (!total) continue;
      states[abbr] = { D, R, I, L, G, O, total, asOf: `${when[1]} ${when[2]}` };
    }
    found.push({ asOf: `${when[1]} ${when[2]}`, options: cycleForSnapshot(when[1], Number(when[2])), states });
  }
  // Pass 2: give each cycle the snapshot nearest to its November election; a snapshot that loses its
  // nearest cycle may still serve its other neighbour (e.g. August 2017 -> 2018), within 18 months.
  found.sort((a, b) => a.options[0].dist - b.options[0].dist);
  const taken = new Map();
  for (const snap of found) {
    for (const opt of snap.options) {
      if (opt.dist > 18 || taken.has(opt.cycle)) continue;
      taken.set(opt.cycle, { ...snap, dist: opt.dist });
      break;
    }
  }
  const out = {};
  const snapshots = [];
  for (const [cycle, snap] of taken) {
    for (const [abbr, rec] of Object.entries(snap.states)) (out[abbr] ||= {})[cycle] = rec;
    snapshots.push({ cycle, asOf: snap.asOf, states: Object.keys(snap.states).length, dist: snap.dist });
  }
  snapshots.sort((a, b) => a.cycle - b.cycle);
  return { data: out, snapshots };
}

// ---------------------------------------------------------------------------
// Klarner SLERs: state legislative votes and seats by party, per chamber and year
// ---------------------------------------------------------------------------

function loadLegislature() {
  const file = raw("slers", "202_contest.tsv");
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  const header = lines[0].split("\t");
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const out = {}; // abbr -> year -> { house?, senate? }
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li];
    if (!line) continue;
    const c = line.split("\t");
    const get = (k) => (c[idx[k]] ?? "").replace(/^"|"$/g, "");
    const abbr = get("sab");
    if (!ABBRS.has(abbr)) continue;
    const year = Number(get("year"));
    const chamber = get("sen") === "1" ? "senate" : "house";
    const eseats = num(get("eseats")) ?? 1;
    const cell = ((out[abbr] ||= {})[year] ||= {});
    const ch = (cell[chamber] ||= { votes: { D: 0, R: 0, O: 0 }, seats: { D: 0, R: 0, O: 0 }, contests: 0, seatsUp: null, totalSeats: null, noVotes: 0, flagged: 0 });
    ch.contests += 1;
    ch.seatsUp = num(get("seatsup"));
    ch.totalSeats = num(get("totalseats"));
    if (get("vmiss") === "1") ch.noVotes += 1;
    if (get("dontuse") === "1") ch.flagged += 1;
    for (const [p, vk, wk] of [["D", "dvote", "dwin"], ["R", "rvote", "rwin"], ["O", "ovote", "owin"]]) {
      ch.votes[p] += num(get(vk)) ?? 0;
      ch.seats[p] += Math.round((num(get(wk)) ?? 0) * eseats);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// UF Election Lab turnout (ballots counted, VAP, VEP)
// ---------------------------------------------------------------------------

function loadTurnout() {
  const out = {}; // abbr -> year -> {ballots, highest, vap, vep, vepRate}
  const put = (abbr, year, r) => {
    if (!ABBRS.has(abbr)) return;
    (out[abbr] ||= {})[year] = {
      ballots: num(r.TOTAL_BALLOTS_COUNTED),
      highest: num(r.VOTE_FOR_HIGHEST_OFFICE),
      vap: num(r.VAP),
      vep: num(r.VEP),
      vepRate: num(r.VEP_TURNOUT_RATE),
    };
  };
  // UF's own national row ("United States": no abbreviation in the 1980-2022 file, "US" in the later ones). Its VEP
  // counts eligible voters overseas (3-5 million), so it is larger than the sum of the state VEPs; the national figures
  // use it (see aggregate()).
  const national = {};
  const putUs = (year, r) => {
    national[year] = { ballots: num(r.TOTAL_BALLOTS_COUNTED), vap: num(r.VAP), vep: num(r.VEP), vepRate: num(r.VEP_TURNOUT_RATE), overseas: num(r.ELIGIBLE_OVERSEAS) };
  };
  for (const r of readCsvObjects(raw("uf", "Turnout_1980_2022_v1.2.csv"))) {
    if (r.STATE_ABV) put(r.STATE_ABV, +r.YEAR, r);
    else if (/^united states$/i.test(String(r.STATE ?? "").trim())) putUs(+r.YEAR, r);
  }
  for (const [file, year] of [["Turnout_2024G_v0.4.csv", 2024], ["Turnout_2026G_v0.1.csv", 2026]])
    for (const r of readCsvObjects(raw("uf", file))) {
      if (r.STATE_ABV === "US" || /^united states$/i.test(String(r.STATE ?? "").trim())) putUs(year, r);
      else if (r.STATE_ABV) put(r.STATE_ABV, year, r);
    }
  Object.defineProperty(out, "national", { value: national, enumerable: false });
  return out;
}

// ---------------------------------------------------------------------------
// Census CPS historical tables: reported registration / voting rates by state
// ---------------------------------------------------------------------------

function loadCpsTable(file) {
  const wb = XLSX.readFile(raw("census", file));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  const headerIdx = rows.findIndex((r) => String(r[0]).trim() === "State");
  const years = rows[headerIdx];
  const out = {}; // abbr -> year -> pct of total voting-age population
  for (const r of rows.slice(headerIdx + 2)) {
    const abbr = abbrFromName(r[0]);
    if (!abbr) continue;
    for (let c = 1; c < years.length; c++) {
      const y = num(years[c]);
      if (!y) continue; // "Total" column header is the year cell; the next column is "Citizen"
      const v = num(r[c]);
      if (v != null) (out[abbr] ||= {})[y] = v;
    }
  }
  return out;
}

function loadCps() {
  const regPres = loadCpsTable("a5b.xlsx");
  const regCong = loadCpsTable("hst_vote03b.xlsx");
  const votePres = loadCpsTable("a5a.xlsx");
  const voteCong = loadCpsTable("hst_vote03a.xlsx");
  const merge = (a, b) => {
    const out = {};
    for (const src of [a, b]) for (const abbr of Object.keys(src)) Object.assign((out[abbr] ||= {}), src[abbr]);
    return out;
  };
  return { reg: merge(regPres, regCong), vote: merge(votePres, voteCong) };
}

// ---------------------------------------------------------------------------
// EAC EAVS: official registered voters (sum of reporting jurisdictions)
// ---------------------------------------------------------------------------

function sumJurisdictions(records, getState, getValue) {
  const out = {}; // abbr -> {total, n, missing}
  for (const rec of records) {
    const abbr = getState(rec);
    if (!abbr || !ABBRS.has(abbr)) continue;
    const s = (out[abbr] ||= { total: 0, n: 0, missing: 0 });
    const v = getValue(rec);
    if (v == null || v < 0) s.missing += 1;
    else {
      s.total += v;
      s.n += 1;
    }
  }
  return out;
}

function sheetRows(file, sheetName) {
  const wb = XLSX.readFile(raw("eavs", ...file.split("/")));
  const ws = wb.Sheets[sheetName ?? wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
}

function objectsFromSheet(file, sheetName) {
  const rows = sheetRows(file, sheetName);
  const header = rows[0].map((h) => String(h).trim());
  return rows.slice(1).filter((r) => r.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

function loadEavs() {
  const out = {}; // year -> abbr -> {total, n, missing}
  const csvYear = (year, file, stateCol, valCol) => {
    const recs = readCsvObjects(raw("eavs", ...file.split("/")));
    out[year] = sumJurisdictions(recs, (r) => String(r[stateCol]).trim(), (r) => num(r[valCol]));
  };
  csvYear(2024, "2024/2024_EAVS_for_Public_Release_nolabel_V2.csv", "State_Abbr", "A1a");
  csvYear(2022, "2022/2022_EAVS_for_Public_Release_nolabel_V1.1_CSV.csv", "State_Abbr", "A1a");
  csvYear(2020, "2020/2020_EAVS_for_Public_Release_nolabel_V1.2_CSV.csv", "State_Abbr", "A1a");
  csvYear(2018, "2018.csv", "State_Abbr", "A1a");
  csvYear(2016, "2016/EAVS_2016_Final_Data_for_Public_Release_nolabel_V1.1_CSV.csv", "State", "A1a");

  out[2014] = sumJurisdictions(objectsFromSheet("2014/EAVS_Section_A.xlsx"), (r) => String(r.State).trim(), (r) => num(r.QA1a));
  out[2012] = sumJurisdictions(objectsFromSheet("2012_NVRA.xlsx"), (r) => String(r.State).trim(), (r) => num(r.QA1a));
  out[2010] = sumJurisdictions(objectsFromSheet("2010_A.xls"), (r) => String(r.State).trim(), (r) => num(r.QA1a));
  out[2008] = sumJurisdictions(objectsFromSheet("2008/County_Excel/Combined_SectionA.xls"), (r) => String(r.STATE_).trim(), (r) => num(r.A1));

  // 2006: county rows carry q022006total; a few states report one state-level row (county blank).
  {
    const rows = sheetRows("2006/Copy of eacdata(3).xls", "juri_02_34");
    const header = rows[0].map(String);
    const iState = header.indexOf("state");
    const iCounty = header.indexOf("county");
    const iTotal = header.indexOf("q022006total");
    const per = {};
    for (const r of rows.slice(1)) {
      const abbr = abbrFromName(r[iState]);
      if (!abbr) continue;
      const s = (per[abbr] ||= { stateRow: 0, total: 0, n: 0, missing: 0 });
      const v = num(r[iTotal]);
      if (!r[iCounty]) {
        if (v != null && v > 0) s.stateRow += v;
        continue;
      }
      if (v == null || v <= 0) s.missing += 1;
      else {
        s.total += v;
        s.n += 1;
      }
    }
    out[2006] = {};
    for (const [abbr, s] of Object.entries(per)) {
      if (s.total > 0) out[2006][abbr] = { total: s.total, n: s.n, missing: s.missing };
      else if (s.stateRow > 0) out[2006][abbr] = { total: s.stateRow, n: 1, missing: 0 };
    }
  }

  // 2004: state-level summary. Columns: FIPS, name, jurisdictions, total registration, cases reporting.
  {
    const rows = sheetRows("2004/StateLevelSummary_For_Release_20050919.xls", "Registration");
    out[2004] = {};
    for (const r of rows) {
      const abbr = FIPS_TO_ABBR[String(r[0]).padStart(2, "0")];
      if (!abbr) continue;
      const total = num(r[3]);
      const juris = num(r[2]) ?? 0;
      const cases = num(r[4]) ?? 0;
      if (total != null && total > 0) out[2004][abbr] = { total, n: cases, missing: Math.max(0, juris - cases) };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Assemble
// ---------------------------------------------------------------------------

const president = loadPresident();
const senate = loadSenate();
const house = loadHouse();
const cand = loadCandidates();
// Fill Senate state-years missing from the MEDSL file (e.g. Connecticut 2022) from the candidates dataset.
let senateFilled = 0;
for (const [abbr, years] of Object.entries(cand.senateFill)) {
  for (const [y, contests] of Object.entries(years)) {
    if (senate[abbr]?.[y]) continue;
    const regular = contests.sort((a, b) => b.total - a.total)[0];
    (senate[abbr] ||= {})[y] = [{ special: false, ...regular, filled: true }];
    senateFilled += 1;
  }
}
const partyReg = loadPartyRegistration();
const legislature = loadLegislature();
const legSeats = loadLegislatureSeats();
for (const [abbr, cycles] of Object.entries(legSeats)) for (const [y, chambers] of Object.entries(cycles)) if (!legislature[abbr]?.[y]) (legislature[abbr] ||= {})[y] = chambers;
const wiki = loadWikipediaStatewide();
// Governors before 2006 come from Wikipedia; the candidates dataset keeps precedence where both exist.
let wikiGovernors = 0;
for (const [abbr, years] of Object.entries(wiki.governor)) {
  for (const [y, rec] of Object.entries(years)) {
    if (cand.governor[abbr]?.[y]) continue;
    (cand.governor[abbr] ||= {})[y] = rec;
    wikiGovernors += 1;
  }
}
// Fill House years the MEDSL file lacks (2024) from the candidates dataset.
for (const y of cand.houseYears) {
  if (house.years.includes(y)) continue;
  for (const abbr of Object.keys(cand.house)) if (cand.house[abbr][y]) (house.data[abbr] ||= {})[y] = cand.house[abbr][y];
  house.years.push(y);
  house.filledFrom = [...(house.filledFrom ?? []), y];
}
house.years.sort();
// ---------------------------------------------------------------------------
// Senate composition after each cycle, from election winners tracked per (state, Senate class).
// The regular election in year Y is for one class; a special election fills the state's other class.
// Holders keep the party they were elected under: later party switches and appointments are not tracked.
// ---------------------------------------------------------------------------

/** Each state's two Senate classes (class 1: elected 2024, 2018, ...; class 2: 2026, 2020, ...; class 3: 2022, 2016, ...). */
const SENATE_CLASSES = {
  AL: [2, 3], AK: [2, 3], AZ: [1, 3], AR: [2, 3], CA: [1, 3], CO: [2, 3], CT: [1, 3], DE: [1, 2], FL: [1, 3], GA: [2, 3],
  HI: [1, 3], ID: [2, 3], IL: [2, 3], IN: [1, 3], IA: [2, 3], KS: [2, 3], KY: [2, 3], LA: [2, 3], ME: [1, 2], MD: [1, 3],
  MA: [1, 2], MI: [1, 2], MN: [1, 2], MS: [1, 2], MO: [1, 3], MT: [1, 2], NE: [1, 2], NV: [1, 3], NH: [2, 3], NJ: [1, 2],
  NM: [1, 2], NY: [1, 3], NC: [2, 3], ND: [1, 3], OH: [1, 3], OK: [2, 3], OR: [2, 3], PA: [1, 3], RI: [1, 2], SC: [2, 3],
  SD: [2, 3], TN: [1, 2], TX: [1, 2], UT: [1, 3], VT: [1, 3], VA: [1, 2], WA: [1, 3], WV: [1, 2], WI: [1, 3], WY: [1, 2],
};
{
  const count = { 1: 0, 2: 0, 3: 0 };
  for (const [abbr] of STATES) {
    if (abbr === "DC") continue;
    const cls = SENATE_CLASSES[abbr];
    if (!cls || cls.length !== 2 || cls[0] === cls[1]) throw new Error(`senate classes: bad entry for ${abbr}`);
    for (const c of cls) count[c] += 1;
  }
  if (Object.keys(SENATE_CLASSES).length !== 50 || count[1] !== 33 || count[2] !== 33 || count[3] !== 34)
    throw new Error(`senate classes: expected 33/33/34 states, got ${count[1]}/${count[2]}/${count[3]}`);
}

/** The Senate class whose regular election falls in an even year: 2024 -> 1, 2026 -> 2, 2022 -> 3. */
const senateClassUp = (year) => ((((year - 2024) / 2) % 3) + 3) % 3 + 1;

/**
 * Specials whose class the general rule cannot settle: the state has neither class regularly up that year
 * (the seat is named), or the special filled the remainder of the same term as that year's regular race.
 */
const SPECIAL_CLASS = new Map([
  ["1990|HI", 1], // Akaka, Matsunaga's seat
  ["1990|IN", 3], // Coats, Quayle's seat
  ["1994|OK", 2], // Inhofe, Boren's seat
  ["2000|GA", 3], // Zell Miller, Coverdell's seat
  ["2002|MO", 1], // Talent, Carnahan's seat
  ["2010|DE", 2], // Coons, Biden's seat
  ["2010|WV", 1], // Manchin, Byrd's seat
  ["2014|HI", 3], // Schatz, Inouye's seat
  ["2020|AZ", 3], // Kelly, McCain's seat
  ["2022|CA", 3], // Padilla: remainder of Harris's term, same seat as the 2022 regular race
  ["2024|CA", 1], // Schiff: remainder of Feinstein's term, same seat as the 2024 regular race
]);

/**
 * Senate specials held outside the November general election, missing from the MEDSL file. Each is applied at
 * the start of the next even cycle (a January special in an even year, at the start of that cycle), before that
 * November's races. 2010 onward come from the candidates dataset; earlier ones are hard-coded as holders only.
 */
const OFF_CYCLE_SPECIALS_BEFORE_2006 = [
  { abbr: "WA", year: 1983, cls: 1, party: "R", name: "Daniel J. Evans" }, // November 1983, Henry Jackson's seat
  { abbr: "PA", year: 1991, cls: 1, party: "D", name: "Harris Wofford" }, // November 1991, John Heinz's seat
  { abbr: "TX", year: 1993, cls: 1, party: "R", name: "Kay Bailey Hutchison" }, // June 1993, Lloyd Bentsen's seat
  { abbr: "OR", year: 1996, cls: 3, party: "D", name: "Ron Wyden" }, // January 1996, Bob Packwood's seat
];
const offCycleSpecials = [
  ...OFF_CYCLE_SPECIALS_BEFORE_2006,
  // Odd-year specials, and even-year specials that the MEDSL file (November elections) does not carry.
  ...cand.senateSpecials.filter((x) => x.year % 2 !== 0 || !senate[x.abbr]?.[x.year]?.some((c) => c.special)),
].map((x) => ({ ...x, cycle: x.year % 2 ? x.year + 1 : x.year }));
console.log(`senate: off-cycle specials: ${offCycleSpecials.map((x) => `${x.abbr} ${x.year} class ${x.cls} ${x.party} ${x.name}`).join("; ")}`);

/** Results missing from every source, hard-coded as holders only (no vote counts are invented). */
const SENATE_HOLDER_PATCHES = [
  // North Dakota 1980 (class 3) is absent from the MEDSL file: Mark Andrews (R) won the open seat.
  { abbr: "ND", year: 1980, cls: 3, party: "R" },
];

/**
 * Senators who changed party between elections in a way that changes a post-election composition. Each applies
 * from the composition after the cycle `from` to the seat holder elected in `elected`, until that seat is next filled.
 * (Specter 2009 and Manchin 2024 switched in a seat's final cycle, so they never change a composition here.)
 */
const SENATE_SWITCHES = [
  { abbr: "AL", cls: 3, elected: 1992, party: "R", from: 1994 }, // Richard Shelby, November 9, 1994
  { abbr: "CO", cls: 3, elected: 1992, party: "R", from: 1996 }, // Ben Nighthorse Campbell, March 1995
  { abbr: "VT", cls: 1, elected: 2000, party: "I", from: 2002 }, // Jim Jeffords, June 2001
  { abbr: "AZ", cls: 1, elected: 2018, party: "I", from: 2022 }, // Kyrsten Sinema, December 2022
];

function buildSenateHolders() {
  const out = {}; // year -> abbr -> [{party, year, cls}] sorted by class
  const current = {}; // abbr -> cls -> holder
  for (let y = 1976; y <= 2024; y += 2) {
    const up = senateClassUp(y);
    out[y] = {};
    for (const [abbr] of STATES) {
      if (abbr === "DC") continue;
      const classes = SENATE_CLASSES[abbr];
      const held = (current[abbr] ||= {});
      const regularUp = classes.includes(up);
      const contests = [...(senate[abbr]?.[y] ?? [])].sort((a, b) => Number(a.special) - Number(b.special));
      // A lone "special" in a year when the state's own class is up is that year's regular race (NC 1986, IL 2010).
      const loneSpecial = regularUp && contests.length === 1 && contests[0].special;
      for (const x of offCycleSpecials) {
        if (x.abbr !== abbr || x.cycle !== y) continue;
        if (!classes.includes(x.cls)) throw new Error(`senate: off-cycle special ${abbr} ${x.year} for class ${x.cls}, not one of ${classes}`);
        held[x.cls] = { party: x.party === "L" || x.party === "G" ? "O" : x.party, year: x.year, cls: x.cls };
      }
      let sawRegular = false;
      for (const c of contests) {
        let cls;
        if (!c.special || loneSpecial) {
          if (!regularUp) throw new Error(`senate: regular race in ${abbr} ${y} but class ${up} is not one of ${abbr}'s classes`);
          cls = up;
          sawRegular = true;
        } else if (SPECIAL_CLASS.has(`${y}|${abbr}`)) {
          cls = SPECIAL_CLASS.get(`${y}|${abbr}`);
        } else if (regularUp) {
          cls = classes.find((k) => k !== up);
        } else {
          throw new Error(`senate: special in ${abbr} ${y} with no regular class up; add it to SPECIAL_CLASS`);
        }
        if (!classes.includes(cls)) throw new Error(`senate: ${abbr} ${y} special assigned to class ${cls}, not one of ${classes}`);
        if (!c.winner) {
          warn(`senate: ${abbr} ${y}${c.special ? " special" : ""} has no winner`);
          continue;
        }
        held[cls] = { party: c.winner === "L" || c.winner === "G" ? "O" : c.winner, year: y, cls };
      }
      for (const p of SENATE_HOLDER_PATCHES) {
        if (p.abbr !== abbr || p.year !== y) continue;
        if (sawRegular && p.cls === up) throw new Error(`senate patch ${abbr} ${y}: source now has the race; remove the patch`);
        held[p.cls] = { party: p.party, year: y, cls: p.cls };
        if (p.cls === up) sawRegular = true;
      }
      for (const sw of SENATE_SWITCHES) {
        if (sw.abbr === abbr && y >= sw.from && held[sw.cls]?.year === sw.elected) held[sw.cls] = { ...held[sw.cls], party: sw.party };
      }
      if (regularUp && !sawRegular && y >= 1980) warn(`senate: no result for ${abbr} ${y} (class ${up}); previous holder carried over`);
      out[y][abbr] = Object.values(held).sort((a, b) => a.cls - b.cls).map((h) => ({ ...h }));
      if (y >= 1980 && out[y][abbr].length !== 2) throw new Error(`senate: ${abbr} has ${out[y][abbr].length} seat holders after ${y}`);
    }
  }
  return out;
}

function senateComposition(year) {
  const seats = { D: 0, R: 0, I: 0, O: 0, states: 0 };
  for (const holders of Object.values(senateHolders[year] ?? {})) {
    if (holders.length !== 2) continue;
    for (const h of holders) seats[h.party] += 1;
    seats.states += 1;
  }
  return seats;
}

const senateHolders = buildSenateHolders();

const turnout = loadTurnout();
const cps = loadCps();
const eavs = loadEavs();

const YEARS = [];
for (let y = 1976; y <= 2024; y += 2) YEARS.push(y);

const data = {};
for (const [abbr] of STATES) {
  const byYear = {};
  for (const y of YEARS) {
    const t = turnout[abbr]?.[y] ?? {};
    const e = eavs[y]?.[abbr];
    const regCpsPct = cps.reg[abbr]?.[y] ?? null;
    const voteCpsPct = cps.vote[abbr]?.[y] ?? null;
    const pres = president[abbr]?.[y] ?? null;
    const sen = senate[abbr]?.[y] ?? null;
    const hse = house.data[abbr]?.[y] ?? null;
    const gov = cand.governor[abbr]?.[y] ?? null;
    const senRegular = sen ? (sen.find((x) => !x.special) ?? sen[0]).total : 0;
    const medslHighest = Math.max(pres?.total ?? 0, senRegular, hse?.total ?? 0, gov?.total ?? 0) || null;
    const hasReg = e && e.total > 0 && abbr !== "ND"; // North Dakota has no voter registration
    const cell = {
      reg: hasReg ? e.total : null,
      regN: hasReg ? e.n : null,
      regMissing: hasReg ? e.missing : null,
      regCpsPct,
      voteCpsPct,
      ballots: t.ballots ?? null,
      highest: t.highest ?? null,
      // One "voters" number per cycle: ballots counted when the state published one,
      // otherwise the vote for the highest office on the ballot.
      voters: t.ballots ?? t.highest ?? medslHighest,
      votersKind: t.ballots != null ? "ballots" : t.highest != null ? "highest" : medslHighest ? "highest-medsl" : null,
      vap: t.vap ?? null,
      vep: t.vep ?? null,
      // UF leaves the rate blank when it has no ballots-counted figure; fall back to voters / VEP.
      vepRate: t.vepRate ?? (t.vep && (t.ballots ?? t.highest ?? medslHighest) ? Math.round(((t.ballots ?? t.highest ?? medslHighest) / t.vep) * 10000) / 100 : null),
      president: pres,
      senate: sen,
      house: hse,
      governor: gov,
      partyReg: partyReg.data[abbr]?.[y] ?? null,
      legislature: legislature[abbr]?.[y] ?? null,
      senateSeats: abbr !== "DC" && y >= 1980 ? (senateHolders[y]?.[abbr] ?? null) : null,
      statewide: wiki.statewide[abbr]?.[y] ?? null,
    };
    byYear[y] = cell;
  }
  const t26 = turnout[abbr]?.[2026];
  if (t26) byYear[2026] = { vap: t26.vap, vep: t26.vep, pending: true, partyReg: partyReg.data[abbr]?.[2026] ?? null, legislature: legislature[abbr]?.[2026] ?? null };
  data[abbr] = byYear;
}


// National aggregate: sums over the states that have a value, with the count of contributing states.
function aggregate(year) {
  const cell = { reg: 0, regStates: 0, ballots: 0, ballotsStates: 0, voters: 0, votersStates: 0, votersBallots: 0, vap: 0, vep: 0, president: null, senate: null, house: null, governor: null };
  const gov = { total: 0, parties: Object.fromEntries(PARTIES.map((p) => [p, 0])), states: 0 };
  const preg = { D: 0, R: 0, I: 0, L: 0, G: 0, O: 0, total: 0, states: 0, abbrs: [] };
  const leg = { votes: { D: 0, R: 0, O: 0 }, seats: { D: 0, R: 0, O: 0 }, states: 0, chambers: 0 };
  const pres = { total: 0, parties: Object.fromEntries(PARTIES.map((p) => [p, 0])), states: 0 };
  const sen = { total: 0, parties: Object.fromEntries(PARTIES.map((p) => [p, 0])), states: 0, contests: 0 };
  const hse = { total: 0, parties: Object.fromEntries(PARTIES.map((p) => [p, 0])), seats: Object.fromEntries(PARTIES.map((p) => [p, 0])), states: 0, districts: 0 };
  for (const [abbr] of STATES) {
    const c = data[abbr][year];
    if (!c) continue;
    if (c.reg != null) { cell.reg += c.reg; cell.regStates += 1; }
    if (c.ballots != null) { cell.ballots += c.ballots; cell.ballotsStates += 1; }
    if (c.voters != null) { cell.voters += c.voters; cell.votersStates += 1; if (c.votersKind === "ballots") cell.votersBallots += 1; }
    if (c.vap != null) cell.vap += c.vap;
    if (c.vep != null) cell.vep += c.vep;
    if (c.president) { pres.total += c.president.total; pres.states += 1; for (const p of PARTIES) pres.parties[p] += c.president.parties[p]; }
    if (c.senate) {
      const regular = c.senate.find((x) => !x.special) ?? c.senate[0];
      sen.total += regular.total; sen.states += 1; sen.contests += c.senate.length;
      for (const p of PARTIES) sen.parties[p] += regular.parties[p];
    }
    if (c.house) { hse.total += c.house.total; hse.states += 1; hse.districts += c.house.districts; for (const p of PARTIES) { hse.parties[p] += c.house.parties[p]; hse.seats[p] += c.house.seats[p]; } }
    if (c.governor) { gov.total += c.governor.total; gov.states += 1; for (const p of PARTIES) gov.parties[p] += c.governor.parties[p]; }
    if (c.partyReg) { for (const k of ["D", "R", "I", "L", "G", "O", "total"]) preg[k] += c.partyReg[k]; preg.states += 1; preg.abbrs.push(abbr); }
    if (c.legislature) {
      leg.states += 1;
      for (const ch of Object.values(c.legislature)) { leg.chambers += 1; for (const p of ["D", "R", "O"]) { if (ch.votes) leg.votes[p] += ch.votes[p]; leg.seats[p] += ch.seats[p]; } }
    }
  }
  if (preg.states) cell.partyReg = preg;
  if (leg.states) cell.legislature = leg;
  if (gov.states) cell.governor = gov;
  if (year >= 1980) {
    const seats = senateComposition(year);
    if (seats.D + seats.R + seats.I + seats.O !== 100 || seats.states !== 50) throw new Error(`senate ${year}: composition sums to ${seats.D + seats.R + seats.I + seats.O} seats in ${seats.states} states`);
    cell.senateSeats = seats;
  }
  if (pres.states) cell.president = pres;
  if (sen.states) cell.senate = sen;
  if (hse.states) cell.house = hse;
  // VAP and VEP: UF's national row (its VEP includes eligible voters overseas), not the sum of the states.
  const nat = turnout.national?.[year];
  if (nat?.vap) cell.vap = nat.vap;
  if (nat?.vep) cell.vep = nat.vep;
  if (!cell.regStates) cell.reg = null;
  if (!cell.ballotsStates) cell.ballots = null;
  if (!cell.votersStates) cell.voters = null;
  return cell;
}
const us = {};
for (const y of YEARS) us[y] = aggregate(y);
{
  const nat = turnout.national?.[2026];
  const vap = nat?.vap ?? STATES.reduce((s, [a]) => s + (data[a][2026]?.vap ?? 0), 0);
  const vep = nat?.vep ?? STATES.reduce((s, [a]) => s + (data[a][2026]?.vep ?? 0), 0);
  if (vap) us[2026] = { vap, vep, pending: true };
}

// Sanity checks that would indicate a parsing regression.
for (const y of YEARS) {
  const u = us[y];
  const nat = turnout.national?.[y];
  if (y >= 1980 && !nat?.vep) warn(`turnout ${y}: no UF national row; national VEP is the sum of the states`);
  if (nat?.vepRate != null && u.voters && u.vep && Math.abs((u.voters / u.vep) * 100 - nat.vepRate) > 0.5)
    warn(`turnout ${y}: national VEP rate ${((u.voters / u.vep) * 100).toFixed(2)}% differs from UF's ${nat.vepRate}%`);
  if (y % 4 === 0 && (!u.president || u.president.states < 51)) warn(`president ${y}: only ${u.president?.states ?? 0} states`);
  if (u.house && u.house.states < 50) warn(`house ${y}: only ${u.house.states} states`);
  if (u.senate && (u.senate.states < 30 || u.senate.states > 37)) warn(`senate ${y}: ${u.senate.states} states with a regular race`);
  if (y >= 2004 && u.regStates < 48) warn(`eavs ${y}: registration for only ${u.regStates} states`);
}
// Every House cycle should seat 435 members.
{
  const totals = [];
  for (const y of YEARS) {
    const seats = us[y].house?.seats;
    if (!seats) continue;
    const n = PARTIES.reduce((sum, p) => sum + seats[p], 0);
    totals.push(`${y}: ${n} (D${seats.D} R${seats.R}${seats.I ? ` I${seats.I}` : ""}${seats.O + seats.L + seats.G ? ` O${seats.O + seats.L + seats.G}` : ""})`);
    if (n !== 435) warn(`house ${y}: ${n} seats, expected 435`);
  }
  console.log(`house seats by cycle: ${totals.join("; ")}`);
}
console.log(
  `senate composition after each cycle: ${YEARS.filter((y) => y >= 1980)
    .map((y) => {
      const s = us[y].senateSeats;
      return `${y} R${s.R} D${s.D} I${s.I}${s.O ? ` O${s.O}` : ""}`;
    })
    .join("; ")}`,
);
console.log(`president 2024 national: D ${us[2024].president.parties.D.toLocaleString("en-US")}, R ${us[2024].president.parties.R.toLocaleString("en-US")}, O ${us[2024].president.parties.O.toLocaleString("en-US")}`);
if (!house.years.includes(2024)) warn("house 2024: missing from both the MEDSL file and the candidates dataset");
if (senateFilled) warn(`senate: ${senateFilled} state-years filled from the candidates dataset`);
if (wikiGovernors) console.log(`governors: ${wikiGovernors} state-years before 2006 from Wikipedia; ${wiki.count} Wikipedia statewide contests cached`);
const govYears = [...new Set(Object.values(cand.governor).flatMap((g) => Object.keys(g).map(Number)))].sort();

const output = {
  meta: {
    built: new Date().toISOString().slice(0, 10),
    years: YEARS,
    parties: PARTIES,
    houseFile: house.file,
    houseYears: house.years,
    houseFilledFrom: house.filledFrom ?? [],
    governorYears: govYears,
    partyRegSnapshots: partyReg.snapshots,
    statewideOffices: [...new Set(Object.values(wiki.statewide).flatMap((y) => Object.values(y).flat().map((c) => c.label)))].sort(),
    legislatureYears: [...new Set(Object.values(legislature).flatMap((g) => Object.keys(g).map(Number)))].sort(),
    eavsYears: Object.keys(eavs).map(Number).sort(),
    warnings,
    sources: [
      { id: "medsl-president", name: "MIT Election Data + Science Lab, U.S. President 1976–2024", url: "https://doi.org/10.7910/DVN/42MVDX", license: "CC0" },
      { id: "medsl-senate", name: "MIT Election Data + Science Lab, U.S. Senate statewide 1976–2024", url: "https://doi.org/10.7910/DVN/PEJ5QU", license: "CC0" },
      { id: "medsl-house", name: `MIT Election Data + Science Lab, U.S. House (${house.file})`, url: "https://doi.org/10.7910/DVN/IG0UN2", license: "CC0" },
      { id: "candidates", name: "Candidates in American General Elections, 2006–2024 (Snyder et al.): 2024 House and all governor races", url: "https://doi.org/10.7910/DVN/DGDRDT", license: "CC0" },
      { id: "wikipedia-statewide", name: "Wikipedia election-result tables (compiled from state canvasses): governors before 2006 and other statewide offices from 2000", url: "https://en.wikipedia.org/wiki/Category:State_elections_in_the_United_States", license: "CC BY-SA 4.0" },
      { id: "slers", name: "Klarner, State Legislative Election Returns 1967–2022: state house and senate votes and seats by party", url: "https://doi.org/10.7910/DVN/FJOGJB", license: "CC0" },
      { id: "ballotpedia-reg", name: "Ballotpedia, Partisan affiliations of registered voters (state election offices), snapshots 2000–2026", url: "https://ballotpedia.org/Partisan_affiliations_of_registered_voters", license: "CC BY-SA 3.0" },
      { id: "uf-turnout", name: "University of Florida Election Lab, General Election Turnout Rates 1980–2024 (Michael McDonald)", url: "https://election.lab.ufl.edu/voter-turnout/", license: "CC BY 4.0" },
      { id: "eavs", name: "U.S. Election Assistance Commission, Election Administration and Voting Survey 2004–2024", url: "https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys", license: "Public domain" },
      { id: "cps", name: "U.S. Census Bureau, Current Population Survey Voting and Registration Supplement, historical tables A-3 and A-5", url: "https://www.census.gov/data/tables/time-series/demo/voting-and-registration/voting-historical-time-series.html", license: "Public domain" },
    ],
  },
  states: STATES.map(([abbr, name, fips]) => ({ abbr, name, fips })),
  us,
  states_data: data,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(output));
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
for (const w of warnings) console.log("warning:", w);
