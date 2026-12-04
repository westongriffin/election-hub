#!/usr/bin/env node
// Validates the whole public/data/ tree against the contract in src/lib/datafiles.ts (re-runnable, read-only).
//
//   node scripts/validate-data.mjs            errors and warnings, first 15 of each kind
//   node scripts/validate-data.mjs --all      every message
//   node scripts/validate-data.mjs --quiet    counts only
//   node scripts/validate-data.mjs --data <dir>   validate a copy of the tree
//
// Exits 1 when there is any error; warnings are printed but do not fail. Checks:
//   - every StateRaces file (races/, statewide/, local/YYYY/): shape, kind, state and year match the path
//   - every Race and RaceCand: required fields and types, id prefix "<year>-<STATE>-<office>", stage, party codes,
//     date format, seat counts, byCounty row lengths, measure shape, source ids known to src/lib/sources.ts
//   - race ids unique across races/, statewide/ and local/; office slugs in offices.json
//   - people.json: unique ids, every race id exists, the race really carries that person's pid, redirects land on people;
//     every RaceCand.pid resolves
//   - winners: at most `seats` (default 1) winners; no candidate both winner and advanced; the winner of a single-seat
//     contest is the top vote-getter (except the national presidential contest, decided by electoral votes, and contests
//     whose note explains it); multi-seat winners are the top N
//   - numbers: votes non-negative integers, pct within 0-100 and consistent with votes/total, candidate votes not above
//     the total, measures that pass with more no than yes
//   - search.json and the files in its "more": every link parses (src/lib/route.ts) and resolves to an existing race,
//     person (or redirect), office, district, county or state
//   - index.json matches the files on disk (counts, bytes, years, county years, people)
//   - county codes join the outlines: local `counties` and `byCounty`, county/ rows (Alaska House districts against
//     their own outline file), with the codes from geo/fips-crosswalk.json
//   - 2028 files: forecast probabilities add to 1, approval shares, market prices, delegate totals, downballot links
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const ARGS = new Set(argv);
// --data <dir>: validate another copy of the tree (default public/data)
const DATA = argv.includes("--data") ? path.resolve(argv[argv.indexOf("--data") + 1]) : path.join(ROOT, "public", "data");
const LIMIT = ARGS.has("--all") ? Infinity : 15;
const QUIET = ARGS.has("--quiet");

const { parseHash, isStateCode, STATE_BY_FIPS } = await import("../src/lib/route.ts");
const { getSource } = await import("../src/lib/sources.ts");

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
const errors = new Map(); // kind -> [messages]
const warnings = new Map();
const err = (kind, msg) => (errors.get(kind) || errors.set(kind, []).get(kind)).push(msg);
const warn = (kind, msg) => (warnings.get(kind) || warnings.set(kind, []).get(kind)).push(msg);
const stats = {};

const rel = (f) => path.relative(DATA, f);
const readJson = (f) => {
  try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { err("unreadable file", `${rel(f)}: ${e.message}`); return null; }
};
const exists = (f) => fs.existsSync(f);
const listJsonFiles = (dir) => (exists(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : []);
// state files only ("PA.json"; local years also hold "PA-renamed.json", the old-id -> new-id map)
const listStateFiles = (dir) => listJsonFiles(dir).filter((f) => /^[A-Z]{2}\.json$/.test(f));

const PARTIES = new Set(["D", "R", "L", "G", "I", "O"]);
const STAGES = new Set(["general", "primary", "runoff"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isInt = (x) => Number.isInteger(x);
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const isStr = (x) => typeof x === "string" && x.length > 0;
const isState = (s) => s === "US" || isStateCode(s);
// tallies that are not votes for anyone (New York's MEDSL rows, for example)
const TALLY = /^(public counter|blank\s*\/\s*void|voids?|absentee\s*\/\s*military|affidavit( ballots)?|special votes|federal( ballots)?|manually counted emergency|under\s*\/\s*over( ?votes)?|over ?votes?|under ?votes?|invalid( votes)?|spoiled|rejected)$/i;
const AGGREGATE = /^(write-?ins?\b.*|.*\bwrite-?ins?( \(other\))?|scatter(ing|ed)?|all others|others?|other candidates|miscellaneous|none of (these|the above).*|blank.*|void|over ?votes?|under ?votes?)$/i;

// ---------------------------------------------------------------------------
// Geo (county outlines and the FIPS crosswalk)
// ---------------------------------------------------------------------------
const geoDir = path.join(DATA, "geo");
const geoUS = readJson(path.join(geoDir, "counties-us.json"));
const usFips = new Set((geoUS?.counties ?? []).map((c) => c.fips));
const geoFiles = new Map(); // file name -> Set(fips)
for (const f of listJsonFiles(geoDir)) {
  if (f === "fips-crosswalk.json") continue;
  const g = readJson(path.join(geoDir, f));
  if (!g) continue;
  if (!isStr(g.scope) || !isStr(g.viewBox) || !Array.isArray(g.counties)) { err("geo shape", `${f}: scope, viewBox and counties are required`); continue; }
  const set = new Set();
  for (const c of g.counties) {
    if (!/^\d{5}$/.test(c.fips) || !isStr(c.d) || typeof c.name !== "string" || !isStr(c.state)) err("geo shape", `${f}: bad county ${JSON.stringify({ fips: c.fips, name: c.name, state: c.state })}`);
    if (set.has(c.fips)) err("geo shape", `${f}: duplicate fips ${c.fips}`);
    set.add(c.fips);
  }
  geoFiles.set(f, set);
  if (/^counties-[A-Z]{2}\.json$/.test(f)) for (const x of set) if (!usFips.has(x)) err("geo shape", `${f}: ${x} is not in counties-us.json`);
}
const crosswalk = readJson(path.join(geoDir, "fips-crosswalk.json"));
const crossMap = crosswalk?.map ?? {};
stats.geo = `${usFips.size} counties in counties-us.json, ${geoFiles.size} outline files, ${Object.keys(crossMap).length} crosswalk entries`;

// ---------------------------------------------------------------------------
// offices.json
// ---------------------------------------------------------------------------
const offices = readJson(path.join(DATA, "offices.json")) ?? [];
const officeSet = new Set();
for (const o of offices) {
  if (!isStr(o.slug) || !isStr(o.label) || !["federal", "state", "local"].includes(o.level) || !["executive", "legislative", "judicial", "retention", "measure", "other"].includes(o.kind) || !["national", "statewide", "district", "class", "local"].includes(o.seat))
    err("offices.json shape", JSON.stringify(o));
  if (officeSet.has(o.slug)) err("offices.json shape", `duplicate slug ${o.slug}`);
  officeSet.add(o.slug);
}

// ---------------------------------------------------------------------------
// Race files
// ---------------------------------------------------------------------------
const raceById = new Map(); // id -> { race, where }
const raceFiles = []; // { kind, file, st, year?, doc, bytes }
function loadKind(kind, dir, year) {
  for (const f of listStateFiles(dir)) {
    const file = path.join(dir, f);
    const doc = readJson(file);
    if (!doc) continue;
    raceFiles.push({ kind, file, st: f.replace(/\.json$/, ""), year, doc, bytes: fs.statSync(file).size });
  }
}
loadKind("races", path.join(DATA, "races"));
loadKind("statewide", path.join(DATA, "statewide"));
const localDir = path.join(DATA, "local");
const localYears = exists(localDir) ? fs.readdirSync(localDir).filter((y) => /^\d{4}$/.test(y)).sort() : [];
for (const y of localYears) loadKind("local", path.join(localDir, y), Number(y));

const unknownSources = new Map();
let nRaces = 0, nCands = 0;
const pctOff = { n: 0, examples: [] };
for (const rf of raceFiles) {
  const { kind, file, st, doc } = rf;
  const where = rel(file);
  if (!/^[A-Z]{2}$/.test(st)) err("file layout", `${where}: file name is not a state code`);
  if (doc.state !== st) err("file layout", `${where}: state ${doc.state} does not match the file name`);
  if (doc.kind !== kind) err("file layout", `${where}: kind ${doc.kind}, expected ${kind}`);
  if (!isStr(doc.generatedAt)) err("file layout", `${where}: generatedAt missing`);
  if (kind === "local" && doc.year !== rf.year) err("file layout", `${where}: year ${doc.year}, expected ${rf.year}`);
  if (!Array.isArray(doc.races)) { err("file layout", `${where}: races is not an array`); continue; }
  for (const r of doc.races) {
    nRaces++;
    const id = r.id;
    const at = `${id} (${where})`;
    // --- required fields and types
    if (!isStr(id)) { err("race fields", `${where}: race without id`); continue; }
    if (raceById.has(id)) err("duplicate race id", `${id} in ${where} and ${raceById.get(id).where}`);
    else raceById.set(id, { race: r, where, kind });
    if (!isInt(r.year)) err("race fields", `${at}: year`);
    if (r.state !== doc.state && !(kind === "races" && r.state === "US" && doc.state === "US")) err("race fields", `${at}: state ${r.state} in a ${doc.state} file`);
    if (kind === "local" && r.year !== rf.year) err("race fields", `${at}: year ${r.year} in the ${rf.year} folder`);
    if (!isStr(r.office)) err("race fields", `${at}: office`);
    else if (!officeSet.has(r.office)) err("unknown office", `${at}: office ${r.office} not in offices.json`);
    if (!isStr(r.officeLabel)) err("race fields", `${at}: officeLabel`);
    if (!STAGES.has(r.stage)) err("race fields", `${at}: stage ${r.stage}`);
    if (!Array.isArray(r.cands)) { err("race fields", `${at}: cands`); continue; }
    if (!(r.total === null || (isInt(r.total) && r.total >= 0))) err("race fields", `${at}: total ${r.total}`);
    if (!isStr(r.src)) err("race fields", `${at}: src`);
    else if (!getSource(r.src)) unknownSources.set(r.src, (unknownSources.get(r.src) ?? 0) + 1);
    if (isStr(r.office) && isInt(r.year) && !id.startsWith(`${r.year}-${r.state}-${r.office}`)) err("race id form", `${at}: id does not start with ${r.year}-${r.state}-${r.office}`);
    // --- optional fields
    if (r.date != null) {
      if (!ISO_DATE.test(r.date) || Number.isNaN(Date.parse(r.date))) err("race fields", `${at}: date ${r.date}`);
      else if (Math.abs(+r.date.slice(0, 4) - r.year) > 1 || (+r.date.slice(0, 4) !== r.year && r.stage !== "runoff")) warn("date year differs from year", `${at}: date ${r.date}`);
    }
    if (r.special != null && r.special !== true) err("race fields", `${at}: special must be true when present`);
    if (r.seat != null && typeof r.seat !== "string") err("race fields", `${at}: seat`);
    if (r.office === "house" && r.state !== "US" && r.seat != null && r.seat !== "special" && !/^\d{2}$/.test(r.seat)) err("race fields", `${at}: House seat ${r.seat} is not two digits`);
    if (r.primaryParty != null && !PARTIES.has(r.primaryParty)) err("race fields", `${at}: primaryParty ${r.primaryParty}`);
    if (r.primaryParty != null && r.stage === "general") warn("primaryParty on a general election", at);
    if (r.seats != null && !(isInt(r.seats) && r.seats >= 1)) err("race fields", `${at}: seats ${r.seats}`);
    if (r.era != null && !isInt(r.era)) err("race fields", `${at}: era`);
    if (r.measure != null) {
      const m = r.measure;
      if (typeof m.title !== "string" || !(m.yes === null || (isInt(m.yes) && m.yes >= 0)) || !(m.no === null || (isInt(m.no) && m.no >= 0)) || !(m.passed === null || typeof m.passed === "boolean"))
        err("measure shape", `${at}: ${JSON.stringify(m).slice(0, 160)}`);
      else if (m.passed === true && m.yes != null && m.no != null && m.yes < m.no) err("measure outcome", `${at}: passed with yes ${m.yes} < no ${m.no}`);
      else if (m.passed === false && m.yes != null && m.no != null && m.yes > m.no) warn("measure failed with more yes than no (supermajority or other rule)", `${at}: yes ${m.yes} no ${m.no}`);
    }
    if (r.counties != null) {
      if (!Array.isArray(r.counties)) err("race fields", `${at}: counties`);
      else for (const c of r.counties) {
        if (!/^\d{5}$/.test(c)) err("county codes", `${at}: county ${c} is not 5 digits`);
        else if (!usFips.has(c)) err("county codes", `${at}: county ${c} is not in counties-us.json${crossMap[c] ? ` (crosswalk says ${crossMap[c]})` : ""}`);
        else if (r.state !== "US" && STATE_BY_FIPS[c.slice(0, 2)] !== r.state) err("county codes", `${at}: county ${c} is not in ${r.state}`);
      }
    }
    if (r.byCounty != null) {
      const width = r.measure ? 2 : r.cands.length;
      for (const [fips, row] of Object.entries(r.byCounty)) {
        if (!usFips.has(fips)) err("county codes", `${at}: byCounty ${fips} is not in counties-us.json`);
        if (!Array.isArray(row) || (row.length !== width && row.length !== r.cands.length)) err("byCounty shape", `${at}: ${fips} has ${row?.length} values for ${r.cands.length} candidates`);
        else if (row.some((v) => !(v === null || (isInt(v) && v >= 0)))) err("byCounty shape", `${at}: ${fips} has a bad value`);
      }
      if (r.counties && Object.keys(r.byCounty).some((f) => !r.counties.includes(f))) warn("byCounty county not in counties", at);
    }
    // --- candidates
    let winners = 0;
    let sumVotes = 0;
    let allVotes = r.cands.length > 0;
    let incs = 0;
    const pidSeen = new Set();
    for (const c of r.cands) {
      nCands++;
      if (!isStr(c.name)) err("candidate fields", `${at}: candidate without a name`);
      if (!PARTIES.has(c.party)) err("candidate fields", `${at}: ${c.name} party ${c.party}`);
      if (!(c.votes === null || (isInt(c.votes) && c.votes >= 0))) err("candidate fields", `${at}: ${c.name} votes ${c.votes}`);
      if (!(c.pct === null || (isNum(c.pct) && c.pct >= 0 && c.pct <= 100.05))) err("candidate fields", `${at}: ${c.name} pct ${c.pct}`);
      for (const k of ["winner", "inc", "writein", "advanced"]) if (c[k] != null && c[k] !== true) err("candidate fields", `${at}: ${c.name} ${k} must be true when present`);
      if (c.pid != null && !isStr(c.pid)) err("candidate fields", `${at}: ${c.name} pid`);
      if (c.pid != null && kind === "local") warn("pid on a local candidate", at);
      if (c.winner && c.advanced) err("winner and advanced", `${at}: ${c.name}`);
      if (c.pid) { if (pidSeen.has(c.pid)) err("one person twice in a contest", `${at}: ${c.pid}`); pidSeen.add(c.pid); }
      if (!r.measure && TALLY.test(c.name ?? "")) warn("ballot tally listed as a candidate", `${at}: ${c.name}`);
      if (c.winner) winners++;
      if (c.inc) incs++;
      if (c.votes == null) allVotes = false; else sumVotes += c.votes;
      if (c.ev != null && !(isInt(c.ev) && c.ev >= 0)) err("candidate fields", `${at}: ${c.name} ev ${c.ev}`);
      if (c.lines != null && (!Array.isArray(c.lines) || c.lines.some((l) => !isInt(l.votes)))) err("candidate fields", `${at}: ${c.name} lines`);
      // pct against votes/total
      if (c.pct != null && c.votes != null && r.total) {
        pctOff.checked = (pctOff.checked ?? 0) + 1;
        const exp = (c.votes / r.total) * 100;
        if (Math.abs(exp - c.pct) > 0.5) { pctOff.n++; (exp - c.pct > 5 || c.pct - exp > 5 ? err : warn)("pct does not match votes/total", `${at}: ${c.name} pct ${c.pct}, votes/total ${exp.toFixed(2)}`); }
      }
    }
    const seats = r.seats ?? 1;
    if (winners > seats) (/\btie\b/i.test(r.note ?? "") ? warn : err)(/\btie\b/i.test(r.note ?? "") ? "more winners than seats (tie noted)" : "too many winners", `${at}: ${winners} winners for ${seats} seat(s)`);
    if (r.total != null && allVotes && sumVotes > r.total * 1.001 + 1) err("votes above total", `${at}: candidates ${sumVotes} > total ${r.total}`);
    if (r.total === 0 && r.cands.some((c) => c.votes > 0)) err("votes above total", `${at}: total 0`);
    if (seats === 1 && incs > 1 && (r.office === "senate" || r.office === "governor") && !r.special) err("two incumbents", `${at}: ${r.cands.filter((c) => c.inc).map((c) => c.name).join(", ")}`);
    else if (seats === 1 && incs > 1 && !(r.office === "house" && r.stage === "general")) warn("two incumbents", `${at}: ${r.cands.filter((c) => c.inc).map((c) => c.name).join(", ")}`);
    // winner is the top vote-getter
    const yesNo = r.cands.length === 2 && r.cands.every((c) => /^(yes|no)$/i.test(c.name));
    if (r.measure && yesNo && winners === 1 && typeof r.measure.passed === "boolean") {
      const w = r.cands.find((c) => c.winner).name.toLowerCase();
      if ((w === "yes") !== r.measure.passed) err("measure winner contradicts passed", `${at}: winner ${w}, passed ${r.measure.passed}`);
    }
    // the winner is the top vote-getter: measures follow their own rule (checked above), the national presidential
    // contest is decided by electoral votes, and lumped lines ("Write-ins and others", "Scattering") are not candidates
    if (winners && !(r.office === "president" && r.state === "US") && !(r.measure && yesNo)) {
      const voted = r.cands.filter((c) => c.votes != null && (c.winner || !(c.writein || AGGREGATE.test(c.name ?? ""))));
      const ws = voted.filter((c) => c.winner);
      const losers = voted.filter((c) => !c.winner);
      if (ws.length && losers.length) {
        const minW = Math.min(...ws.map((c) => c.votes));
        const top = losers.reduce((a, c) => (c.votes > a.votes ? c : a));
        if (top.votes > minW) {
          const explained = r.note && /ranked|instant|rcv|final round|tie|lot|court|recount|electoral|legislature|disqualif|withdr|died|death|decided|overturn|fusion/i.test(r.note);
          (explained ? warn : err)(explained ? "winner not top vote-getter (note explains)" : "winner not top vote-getter", `${at}: winner ${ws.find((c) => c.votes === minW).name} ${minW} < ${top.name} ${top.votes}`);
        }
      }
    }
  }
}
stats.races = `${raceFiles.length} race files, ${nRaces} contests, ${nCands} candidate lines, ${raceById.size} unique ids; ${pctOff.checked ?? 0} pct values checked against votes/total, ${pctOff.n} off by more than 0.5`;
for (const [s, n] of unknownSources) err("unknown source id", `${s} (${n} contests) is not in src/lib/sources.ts`);

// ---------------------------------------------------------------------------
// people.json
// ---------------------------------------------------------------------------
const peopleFile = path.join(DATA, "people.json");
const people = readJson(peopleFile);
const personById = new Map();
const pidsInRaces = new Map(); // pid -> Set(race id)
for (const { race } of raceById.values()) for (const c of race.cands) if (c.pid) (pidsInRaces.get(c.pid) || pidsInRaces.set(c.pid, new Set()).get(c.pid)).add(race.id);
if (people) {
  if (!isStr(people.generatedAt) || !Array.isArray(people.people)) err("people.json shape", "generatedAt and people are required");
  for (const p of people.people ?? []) {
    if (personById.has(p.id)) err("people.json shape", `duplicate id ${p.id}`);
    personById.set(p.id, p);
    if (!isStr(p.id) || !/^[a-z0-9][a-z0-9-]*$/.test(p.id)) err("people.json shape", `bad id ${p.id}`);
    if (!isStr(p.name) || !Array.isArray(p.states) || !Array.isArray(p.span) || p.span.length !== 2 || !Array.isArray(p.offices) || !PARTIES.has(p.party) || !Array.isArray(p.races) || !p.races.length)
      err("people.json shape", `${p.id}: required fields`);
    if (p.span?.[0] > p.span?.[1]) err("people.json shape", `${p.id}: span ${p.span}`);
    for (const s of p.states ?? []) if (!isState(s)) err("people.json shape", `${p.id}: state ${s}`);
    for (const id of p.races ?? []) {
      const hit = raceById.get(id);
      if (!hit) { err("person race id not found", `${p.id}: ${id}`); continue; }
      if (!hit.race.cands.some((c) => c.pid === p.id)) err("person race without the person", `${p.id}: ${id} has no candidate with this pid`);
    }
    const ys = (p.races ?? []).map((id) => raceById.get(id)?.race.year).filter(isInt);
    if (ys.length && (Math.min(...ys) !== p.span[0] || Math.max(...ys) !== p.span[1])) warn("person span differs from races", `${p.id}: span ${p.span}, races ${Math.min(...ys)}-${Math.max(...ys)}`);
    const own = pidsInRaces.get(p.id);
    if (own) for (const id of own) if (!p.races.includes(id)) err("race pid not listed by person", `${p.id}: ${id}`);
  }
  for (const [pid, ids] of pidsInRaces) if (!personById.has(pid)) err("unresolved pid", `${pid} in ${[...ids].slice(0, 3).join(", ")}`);
  for (const [from, to] of Object.entries(people.redirects ?? {})) {
    if (personById.has(from)) err("people redirects", `${from} is a current id and a redirect`);
    if (!personById.has(to)) err("people redirects", `${from} -> ${to}, which is not a person`);
  }
  stats.people = `${personById.size} people, ${[...pidsInRaces.keys()].length} distinct pids in race files, ${Object.keys(people.redirects ?? {}).length} redirects`;
}

// ---------------------------------------------------------------------------
// Search indexes
// ---------------------------------------------------------------------------
const houseSeats = new Set(); // ST-NN with a House race
const houseEras = new Map(); // ST-NN -> Set(era)
for (const { race } of raceById.values()) if (race.office === "house" && race.seat && /^\d{2}$/.test(race.seat)) {
  const k = `${race.state}-${race.seat}`;
  houseSeats.add(k);
  if (race.era) (houseEras.get(k) || houseEras.set(k, new Set()).get(k)).add(race.era);
}
const SEARCH_KINDS = new Set(["person", "state", "race", "office", "district", "county", "page"]);
function checkSearch(file, isMain) {
  const doc = readJson(file);
  if (!doc) return 0;
  const name = rel(file);
  if (!isStr(doc.generatedAt) || !Array.isArray(doc.rows)) { err("search shape", `${name}: generatedAt and rows are required`); return 0; }
  const seen = new Set();
  for (const row of doc.rows) {
    if (!Array.isArray(row) || row.length !== 4 || !isStr(row[0]) || !isStr(row[1]) || !SEARCH_KINDS.has(row[2]) || typeof row[3] !== "string") { err("search shape", `${name}: ${JSON.stringify(row).slice(0, 120)}`); continue; }
    const [label, href, kind] = row;
    const dead = (why) => err("dead search link", `${name}: ${href} (${label}): ${why}`);
    if (seen.has(href) && kind !== "page") warn("duplicate search link", `${name}: ${href}`);
    seen.add(href);
    const r = parseHash(href);
    switch (r.page) {
      case "notFound": dead(`the router does not accept it${r.reason ? ` (${r.reason})` : ""}`); break;
      case "race": if (!raceById.has(r.id)) dead(`race ${r.id} not found`); else if (href !== `#/race/${r.id}`) warn("search link not canonical", `${name}: ${href} -> #/race/${r.id}`); break;
      case "candidate": if (r.slug && !personById.has(r.slug)) dead(people?.redirects?.[r.slug] ? `person ${r.slug} is a redirect` : `person ${r.slug} not found`); break;
      case "office": if (!officeSet.has(r.office)) dead(`office ${r.office} not found`); break;
      case "district": {
        if (!houseSeats.has(r.code)) dead(`no House race for ${r.code}`);
        else if (r.era != null && !houseEras.get(r.code)?.has(r.era)) dead(`no ${r.code} race in the ${r.era} map`);
        break;
      }
      case "county": if (!usFips.has(r.fips)) dead(`county ${r.fips} not in counties-us.json`); break;
      case "state": case "series": if (r.state !== "US" && !isStateCode(r.state)) dead("not a state"); break;
      case "local": if (!exists(path.join(localDir, String(r.year), `${r.state}.json`))) dead(`no local file ${r.year}/${r.state}`); break;
      default: break;
    }
  }
  if (isMain && doc.more != null) {
    if (!Array.isArray(doc.more)) err("search shape", `${name}: more is not an array`);
    else for (const m of doc.more) {
      if (!/^data\/[a-z0-9_.-]+\.json$/.test(m)) err("search shape", `${name}: more entry ${m} is not a data/*.json path`);
      else if (!exists(path.join(DATA, m.slice(5)))) err("search shape", `${name}: more entry ${m} does not exist`);
      else stats[`search rows (${m})`] = checkSearch(path.join(DATA, m.slice(5)), false);
    }
  }
  return doc.rows.length;
}
stats["search rows (search.json)"] = checkSearch(path.join(DATA, "search.json"), true);

// ---------------------------------------------------------------------------
// index.json against the disk
// ---------------------------------------------------------------------------
const index = readJson(path.join(DATA, "index.json"));
if (index) {
  const cmp = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) err("index.json out of date", `${what}: index ${JSON.stringify(got)}, disk ${JSON.stringify(want)}`); };
  for (const kind of ["races", "statewide"]) {
    const disk = raceFiles.filter((f) => f.kind === kind);
    const onDisk = new Set(disk.map((f) => f.st));
    for (const st of Object.keys(index[kind] ?? {})) if (!onDisk.has(st)) err("index.json out of date", `${kind}/${st}.json listed but missing`);
    for (const f of disk) {
      const want = { contests: f.doc.races.length, bytes: f.bytes };
      if (kind === "statewide") {
        const ys = f.doc.races.map((r) => r.year);
        want.years = ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
        // byYear (contests per year) is written by build-catalog.mjs since Dec 2026; older index files lack it.
        if (index[kind]?.[f.st]?.byYear) { want.byYear = {}; for (const y of ys) want.byYear[y] = (want.byYear[y] || 0) + 1; }
      }
      cmp(`${kind}/${f.st}`, index[kind]?.[f.st] ?? null, want);
    }
  }
  const disk = raceFiles.filter((f) => f.kind === "local");
  for (const [y, sts] of Object.entries(index.local ?? {})) for (const st of Object.keys(sts)) if (!disk.some((f) => String(f.year) === y && f.st === st)) err("index.json out of date", `local/${y}/${st}.json listed but missing`);
  for (const f of disk) cmp(`local/${f.year}/${f.st}`, index.local?.[f.year]?.[f.st] ?? null, { races: f.doc.races.length, bytes: f.bytes });
  const countyDisk = {};
  const countyDir = path.join(DATA, "county");
  for (const f of exists(countyDir) ? fs.readdirSync(countyDir) : []) { const m = f.match(/^([a-z_]+)-(\d{4})\.json$/); if (m) (countyDisk[m[1]] ||= []).push(+m[2]); }
  for (const k of Object.keys(countyDisk)) countyDisk[k].sort((a, b) => a - b);
  cmp("county", Object.fromEntries(Object.entries(index.county ?? {}).sort()), Object.fromEntries(Object.entries(countyDisk).sort()));
  cmp("people", index.people, people ? { count: people.people.length, bytes: fs.statSync(peopleFile).size } : null);
}

// local/index.json: fetch-local.mjs's coverage manifest (not in the contract, but it lists counts and sizes too)
const localManifest = exists(path.join(localDir, "index.json")) ? readJson(path.join(localDir, "index.json")) : null;
if (localManifest?.local) {
  const disk = raceFiles.filter((f) => f.kind === "local");
  for (const f of disk) {
    const got = localManifest.local[f.year]?.[f.st];
    if (!got || got.races !== f.doc.races.length || got.bytes !== f.bytes) err("local/index.json out of date", `${f.year}/${f.st}: manifest ${JSON.stringify(got ?? null)}, disk ${JSON.stringify({ races: f.doc.races.length, bytes: f.bytes })}`);
  }
  for (const [y, sts] of Object.entries(localManifest.local)) for (const st of Object.keys(sts)) if (!disk.some((f) => String(f.year) === y && f.st === st)) err("local/index.json out of date", `${y}/${st} listed but missing`);
}

// ---------------------------------------------------------------------------
// County results
// ---------------------------------------------------------------------------
const countyDir = path.join(DATA, "county");
let nCountyFiles = 0;
for (const f of exists(countyDir) ? fs.readdirSync(countyDir).filter((x) => x.endsWith(".json")).sort() : []) {
  const m = f.match(/^(president|senate|governor|house)-(\d{4})\.json$/);
  if (!m) { err("county shape", `county/${f}: unexpected file name`); continue; }
  const doc = readJson(path.join(countyDir, f));
  if (!doc) continue;
  nCountyFiles++;
  if (doc.office !== m[1] || doc.year !== +m[2] || !isStr(doc.src) || typeof doc.rows !== "object") err("county shape", `county/${f}: office, year, src and rows`);
  if (doc.src && !getSource(doc.src)) err("unknown source id", `county/${f}: ${doc.src}`);
  for (const [st, meta] of Object.entries(doc.states ?? {})) {
    if (!isState(st)) err("county shape", `county/${f}: states key ${st}`);
    if (meta.src && !getSource(meta.src)) err("unknown source id", `county/${f} ${st}: ${meta.src}`);
    if (meta.geo && !geoFiles.has(path.basename(meta.geo))) err("county codes", `county/${f} ${st}: geo file ${meta.geo} not found`);
  }
  const geoFor = (fips) => {
    const st = STATE_BY_FIPS[fips.slice(0, 2)];
    const g = doc.states?.[st]?.geo;
    return g ? geoFiles.get(path.basename(g)) : usFips;
  };
  for (const [which, rows] of [["rows", doc.rows], ["specialRows", doc.specialRows]]) {
    if (!rows) continue;
    for (const [fips, row] of Object.entries(rows)) {
      if (!/^\d{5}$/.test(fips)) { err("county codes", `county/${f} ${which}: key ${fips}`); continue; }
      const set = geoFor(fips);
      if (!set?.has(fips)) err("county codes", `county/${f} ${which}: ${fips} does not join the outlines${crossMap[fips] ? ` (crosswalk says ${crossMap[fips]})` : ""}`);
      if (!isNum(row.D) || !isNum(row.R) || !isNum(row.total) || row.D < 0 || row.R < 0) err("county shape", `county/${f} ${fips}: D, R, total`);
      else if (row.D + row.R + (row.O ?? 0) > row.total * 1.001 + 1) err("county shape", `county/${f} ${fips}: D+R+O ${row.D + row.R + (row.O ?? 0)} > total ${row.total}`);
      if (row.w != null && !PARTIES.has(row.w)) err("county shape", `county/${f} ${fips}: w ${row.w}`);
    }
  }
}
stats.county = `${nCountyFiles} county result files`;

// ---------------------------------------------------------------------------
// 2028 and other single files
// ---------------------------------------------------------------------------
const one = (f) => (exists(path.join(DATA, f)) ? readJson(path.join(DATA, f)) : (err("missing file", f), null));
const hist = one("forecast-history.json");
if (hist) {
  let prev = "";
  for (const s of hist.snapshots ?? []) {
    if (!ISO_DATE.test(s.date) || s.date <= prev) err("forecast-history", `snapshot ${s.date} out of order or bad date`);
    prev = s.date;
    if (!s.matchups?.some((m) => m.key === s.defaultKey)) err("forecast-history", `${s.date}: default matchup ${s.defaultKey} missing`);
    for (const m of s.matchups ?? []) {
      const sum = m.pDwin + m.pRwin + (m.pTie ?? 0);
      if (Math.abs(sum - 1) > 1e-9) err("forecast-history", `${s.date} ${m.key}: pDwin+pRwin+pTie = ${sum}`);
      if (Math.abs(m.evD + m.evR - 538) > 1) warn("forecast-history", `${s.date} ${m.key}: evD+evR = ${m.evD + m.evR}`);
    }
  }
}
const appr = one("approval.json");
if (appr) for (const s of appr.series ?? []) for (const p of s.polls ?? []) {
  if (p.yes + p.no > 101) err("approval", `${s.subject} ${s.kind} ${p.pollster} ${p.end}: ${p.yes}+${p.no}`);
  else if (p.yes + p.no > 100) warn("approval shares add to 101", `${s.subject} ${s.kind} ${p.pollster} ${p.end}: ${p.yes}+${p.no}`);
  if (!ISO_DATE.test(p.start) || !ISO_DATE.test(p.end) || p.start > p.end) err("approval", `${s.subject} ${p.pollster}: dates ${p.start} ${p.end}`);
}
const markets = one("markets.json");
if (markets) for (const m of markets.markets ?? []) {
  for (const o of m.outcomes ?? []) if (!(o.price >= 0 && o.price <= 1)) err("markets", `${m.id} ${o.name}: price ${o.price}`);
  for (const h of m.history ?? []) for (const [d, v] of h.points) if (!ISO_DATE.test(d) || !(v >= 0 && v <= 1)) err("markets", `${m.id} ${h.name}: ${d} ${v}`);
}
const prim = one("primaries-2028.json");
if (prim) {
  const sum = (arr, k) => arr.reduce((a, c) => a + (c[k] ?? 0), 0);
  if (prim.D?.totalPledged != null && sum(prim.D.contests, "pledged") !== prim.D.totalPledged) err("primaries-2028", `D pledged ${sum(prim.D.contests, "pledged")} != ${prim.D.totalPledged}`);
  if (prim.D?.totalAuto != null && sum(prim.D.contests, "auto") !== prim.D.totalAuto) err("primaries-2028", `D auto ${sum(prim.D.contests, "auto")} != ${prim.D.totalAuto}`);
  if (prim.R?.total != null && sum(prim.R.contests, "pledged") !== prim.R.total) warn("primaries-2028", `R delegates ${sum(prim.R.contests, "pledged")} != ${prim.R.total}`);
}
const down = one("downballot-2028.json");
if (down) for (const ch of ["senate", "governor", "house"]) for (const s of down[ch] ?? []) {
  if (s.raceId && !raceById.has(s.raceId)) err("downballot-2028", `${ch} ${s.code}: raceId ${s.raceId} not found`);
  if (s.incumbent?.pid && !personById.has(s.incumbent.pid)) err("downballot-2028", `${ch} ${s.code}: pid ${s.incumbent.pid} not found`);
  if (s.src && !getSource(s.src)) warn("downballot-2028 source id", `${ch} ${s.code}: ${s.src}`);
}
const base = one("baselines-2028.json");
if (base) for (const y of ["2020", "2024"]) { const p = base.president?.[y]; if (!p || !isNum(p.national?.D) || Object.keys(p.states ?? {}).length < 51) err("baselines-2028", `${y}: national or states missing`); }

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const show = (label, map) => {
  const total = [...map.values()].reduce((a, v) => a + v.length, 0);
  console.log(`\n${label}: ${total} in ${map.size} kinds`);
  for (const [kind, msgs] of [...map].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  [${kind}] ${msgs.length}`);
    if (!QUIET) for (const m of msgs.slice(0, LIMIT)) console.log(`      ${m}`);
    if (!QUIET && msgs.length > LIMIT) console.log(`      ... ${msgs.length - LIMIT} more (--all)`);
  }
  return total;
};
console.log("validate-data:");
for (const [k, v] of Object.entries(stats)) console.log(`  ${k}: ${v}`);
show("warnings", warnings);
const nErr = show("errors", errors);
console.log(nErr ? `\nFAILED: ${nErr} errors` : "\nOK: no errors");
process.exit(nErr ? 1 : 0);
