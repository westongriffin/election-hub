#!/usr/bin/env node
// Statewide contests other than President, Congress and even-year governors, 1976-2026, one file per state:
// public/data/statewide/XX.json (StateRaces, kind "statewide"; see src/lib/datafiles.ts).
//
// Sources, in merge priority (a contest found in a higher source is kept from it; lower sources only fill gaps,
// names, pass/fail status and measure titles, and disagreements are logged):
//   1. MEDSL State Precinct-Level Returns 2016-2024 (+ 2026 where published), CC0 1.0   src "medsl-state"
//   2. Kritzer, State Supreme Court Election Data, 1976-2023, CC0 1.0                     src "kritzer"
//   3. Wikipedia election boxes, infoboxes and ballot-measure tables, CC BY-SA 4.0       src "wikipedia"
//   4. NCSL ballot measures database via MSU IPPSR, before 2012: pass/fail and % yes only src "ncsl"
//
// Usage:
//   node scripts/fetch-statewide.mjs              full run: aggregate missing MEDSL years (slow, 1-2 GB streams),
//                                                 fetch missing Wikipedia pages, rebuild every state file
//   node scripts/fetch-statewide.mjs --recent     daily: re-fetch Wikipedia pages for this year and last (new titles
//                                                 found with list=allpages) and rebuild. Inputs that are not on
//                                                 disk (MEDSL aggregates, the Wikipedia cache for older years, NCSL)
//                                                 are carried forward from the existing public/data/statewide files.
//   --offline                                     no network: use only what is cached
//   --no-medsl                                    do not run the MEDSL aggregator for missing years
//   --no-county                                   leave out byCounty/counties on MEDSL contests (about 25% smaller)
//
// Raw inputs and logs live in data/raw/statewide/ (git-ignored): medsl/agg-YYYY.json, kritzer/, wiki/pages.json.gz,
// ncsl/ncslballotmeasures.csv, merge-log.txt, stats.json.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { OFFICE_BY_SLUG, STATE_NAMES, raceId, slugify, surname, letters, measureKey, tidyCand, MONTHS, r2, electionDay, classifyOffice, tidyMeasure } from "./statewide-lib.mjs";
import { loadMedsl, loadNcsl } from "./statewide-sources.mjs";
import { loadKritzer } from "./statewide-kritzer.mjs";
import { fetchWiki, loadRedirects, classifyTitle } from "./statewide-wiki-fetch.mjs";
import { parseWiki, wikiUrl, MULTI_SEAT_OFFICES, DISTRICT_SEAT } from "./statewide-wiki.mjs";
import { knownDate } from "./statewide-dates.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const OUT_DIR = path.join(ROOT, "public", "data", "statewide");
const RAW = path.join(ROOT, "data", "raw", "statewide");
const args = new Set(process.argv.slice(2));
const RECENT = args.has("--recent");
const OFFLINE = args.has("--offline");
const COUNTY = !args.has("--no-county");
const MEDSL_YEARS = [2016, 2018, 2020, 2022, 2024, 2026];
const PRIORITY = { "medsl-state": 0, kritzer: 1, wikipedia: 2, ncsl: 3 };
// States whose MEDSL statewide file is not a usable count where Wikipedia has the contest: New York's lists the canvass
// tallies (public counter, absentee/military, affidavit, blank/void) and some counties' fusion lines under other names,
// so its candidate sums differ from the certified results by 1-3%. Wikipedia's boxes there carry the New York State
// Board of Elections certified totals: those are used, and MEDSL's county figures are kept for the map.
const CERTIFIED_FROM_WIKIPEDIA = new Set(["NY"]);

// FIPS crosswalk shared with the county maps (scripts/fetch-county.mjs writes it; scripts/fetch-local.mjs applies the
// same map): data codes that do not join the 2017 outlines (46113 Shannon -> 46102 Oglala Lakota, 02063/02066 Chugach
// and Copper River -> 02261 Valdez-Cordova, MEDSL's Kansas City codes 36000/29380 -> 29095 Jackson) are rewritten. A
// code is rewritten only when its target is in the contest's state; votes of codes that land on one county are added.
const CROSSWALK = (() => {
  const geo = path.join(ROOT, "public", "data", "geo");
  const map = new Map();
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(geo, "fips-crosswalk.json"), "utf8"));
    const us = JSON.parse(fs.readFileSync(path.join(geo, "counties-us.json"), "utf8"));
    const stateOf = new Map(us.counties.map((c) => [c.fips, c.state]));
    for (const [from, to] of Object.entries(doc.map ?? {})) if (from.length === 5 && stateOf.has(to)) map.set(from, { to, state: stateOf.get(to) });
  } catch (e) {
    console.warn(`crosswalk: ${e.message}; county codes are written as the sources give them`);
  }
  return map;
})();
const fipsFor = (fips, state) => {
  const x = CROSSWALK.get(fips);
  return x && x.state === state ? x.to : fips;
};
const log = [];
const note = (s) => log.push(s);

// ---------------------------------------------------------------------------
// 1. Load sources. `loaded` records which (source, year) pairs were rebuilt from raw inputs in this run.
// ---------------------------------------------------------------------------
const loaded = new Set();
const protos = [];

// MEDSL
const missingMedsl = MEDSL_YEARS.filter((y) => !fs.existsSync(path.join(RAW, "medsl", `agg-${y}.json`)));
if (missingMedsl.length && !OFFLINE && !RECENT && !args.has("--no-medsl")) {
  console.log(`medsl: aggregating ${missingMedsl.join(", ")} (slow)`);
  try {
    execFileSync(process.execPath, ["--max-old-space-size=8192", path.join(ROOT, "scripts", "statewide-medsl.mjs"), ...missingMedsl.map(String)], { stdio: "inherit" });
  } catch {
    console.warn("medsl: the aggregator failed for some years; they are carried forward if present in the output");
  }
}
const medslDropped = {};
for (const y of MEDSL_YEARS) {
  const r = loadMedsl(y);
  if (!r.file) continue;
  loaded.add(`medsl-state|${y}`);
  protos.push(...r.races);
  for (const d of r.dropped) {
    const st = d.slice(0, 2);
    (medslDropped[st] ??= []).push(`${y} ${d.slice(3)}`);
  }
  console.log(`medsl ${y}: ${r.races.length} statewide contests (${r.dropped.length} partial or district contests left out)`);
}

// Kritzer
try {
  // The daily (--recent) run does not download Kritzer (it ends in 2023); it is carried forward when not on disk.
  const k = (OFFLINE || RECENT) && !fs.existsSync(path.join(RAW, "kritzer", "ElectionDataset")) ? [] : await loadKritzer();
  if (k.length) {
    for (let y = 1976; y <= 2023; y++) loaded.add(`kritzer|${y}`);
    protos.push(...k);
  }
  console.log(`kritzer: ${k.length} contests and retention votes`);
} catch (e) {
  console.warn(`kritzer: ${e.message}; carried forward`);
}

// Wikipedia
try {
  const { cache, sel, years } = await fetchWiki({ recent: RECENT, offline: OFFLINE });
  if (years && sel.size < 100) throw new Error(`only ${sel.size} titles listed for ${[...years].join(", ")} (no title inventory and no list=allpages result)`);
  const w = parseWiki(cache, years ? new Map([...sel].filter(([, c]) => years.has(c.year))) : sel, loadRedirects());
  for (let y = 1976; y <= 2026; y++) if (!years || years.has(y)) loaded.add(`wikipedia|${y}`);
  protos.push(...w.races);
  console.log(`wikipedia: ${w.pages} pages, ${w.races.length} contests${years ? ` (years ${[...years].join(", ")} only)` : ""}`);
} catch (e) {
  console.warn(`wikipedia: ${e.message}; carried forward`);
}

// The older history fetcher's cache (scripts/fetch-wikipedia-history.mjs): attorney general, secretary of state,
// lieutenant governor, treasurer, auditor and comptroller from 2000, found by guessed titles. Used only to fill
// contests the title inventory above missed (it merges as Wikipedia, below this run's own pages).
{
  const f = path.join(ROOT, "data", "raw", "wikipedia", "statewide.json");
  if (fs.existsSync(f) && (loaded.has("wikipedia|2000") || !RECENT)) {
    const old = JSON.parse(fs.readFileSync(f, "utf8")).contests ?? [];
    const redirects = loadRedirects();
    // Pages this run parsed itself (with the stricter section-to-office mapping): the older cache adds nothing there.
    const parsedUrls = new Set(protos.filter((r) => r.src === "wikipedia").map((r) => r.url));
    let n = 0;
    let skipped = 0;
    for (const c of old) {
      if (c.office === "governor" && c.year % 2 === 0) continue;
      const office = OFFICE_BY_SLUG[c.office];
      if (!office || !c.cands?.length) continue;
      // The older fetcher took the first result box of whatever page a guessed title led to. When the title redirects
      // to a page for several offices ("2016 Vermont elections") or to another office's page, that box belongs to
      // some other contest: keep a contest only when its page is this office's own page for this year.
      const target = redirects[c.title] ?? c.title;
      if (target !== c.title) {
        const cls = classifyTitle(target);
        const tOffice = cls && (cls.cat === "office" || cls.cat === "governor") ? classifyOffice(target.replace(/^\d{4} /, "").replace(STATE_NAMES[c.abbr] ?? "", "")) : null;
        if (!cls || cls.year !== c.year || !tOffice || tOffice.slug !== c.office) {
          skipped++;
          note(`HISTORY-DROPPED ${c.year} ${c.abbr} ${c.office}: "${c.title}" redirects to "${target}", which is not this office's own page`);
          continue;
        }
      }
      if (parsedUrls.has(wikiUrl(target))) continue;
      const cands = c.cands.map((x) => ({ name: x.name, party: x.party, partyLabel: x.label || undefined, votes: x.votes ?? null, pct: x.pct ?? null, winner: x.winner || undefined, inc: x.incumbent || undefined }));
      cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
      if (!cands.some((x) => x.winner)) cands[0].winner = true;
      const total = c.total ?? null;
      const named = cands.reduce((a, x) => a + (x.votes ?? 0), 0);
      if (total && total > named && cands.every((x) => x.votes != null)) cands.push({ name: "Others", party: "O", votes: total - named, pct: null });
      if (total) for (const x of cands) if (x.votes != null) x.pct = r2((x.votes / total) * 100);
      protos.push({ year: c.year, state: c.abbr, office: c.office, officeLabel: office.label, stage: "general", cands, total, src: "wikipedia", url: wikiUrl(target), _page: "history" });
      n++;
    }
    console.log(`wikipedia (history cache): ${n} contests (${skipped} dropped: their title redirects to another page)`);
  }
}

// NCSL
{
  const n = (OFFLINE || RECENT) && !fs.existsSync(path.join(RAW, "ncsl", "ncslballotmeasures.csv")) ? [] : await loadNcsl();
  if (n.length) for (let y = 1976; y < 2012; y++) loaded.add(`ncsl|${y}`);
  protos.push(...n);
  console.log(`ncsl: ${n.length} measures before 2012`);
}

// Carry forward races of sources not rebuilt in this run from the existing output. Person ids (RaceCand.pid) that
// scripts/build-catalog.mjs wrote into the existing files are remembered and put back on the same race and name.
// Years that no source was read for in this run (in the daily --recent run without data/raw: every year but this one
// and last) are kept exactly as they are in the existing files: merging them again with only part of their sources
// could merge, renumber or re-mark contests differently from the full build that wrote them.
let carried = 0;
const oldPids = new Map();
const refreshedYears = new Set([...loaded].map((k) => Number(k.split("|")[1])));
const frozen = []; // races kept as they are, with their ids
const oldCoverage = {};
if (fs.existsSync(OUT_DIR)) {
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (!/^[A-Z]{2}\.json$/.test(f)) continue;
    const d = JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8"));
    oldCoverage[d.state ?? f.slice(0, 2)] = d.coverage ?? "";
    // The first line of a name keeps its person id (a name listed twice is one line now). Under the source spelling
    // too: build-catalog moves it to `ballot` when it shows the person's display name in `name`.
    for (const r of d.races) for (const c of r.cands) for (const n of [c.name, c.ballot]) if (c.pid && n && !oldPids.has(`${r.id}|${n}`)) oldPids.set(`${r.id}|${n}`, c.pid);
    for (const r of d.races) {
      if (loaded.has(`${r.src}|${r.year}`)) continue;
      carried++;
      if (!refreshedYears.has(r.year)) {
        frozen.push(r);
        continue;
      }
      const { id, ...rest } = r;
      void id;
      // merged on the source's spelling, as the sources give it (build-catalog renames again afterwards)
      rest.cands = rest.cands.map(({ ballot, ...c }) => (ballot ? { ...c, name: ballot } : c));
      if (rest.office === "ballot_measure") rest._mkey = measureKey(rest.officeLabel) ?? measureKey(rest.measure?.title ?? "");
      if (rest.office === "retention") rest._judge = rest.measure?.title?.replace(/^Retain\s+|\s+on the .*$|\?$/g, "");
      protos.push(rest);
    }
  }
}
if (carried) console.log(`carried forward ${carried} contests from the existing files${frozen.length ? ` (${frozen.length} of them unchanged: no source was read for their year)` : ""}`);

// ---------------------------------------------------------------------------
// 2. Merge across sources
// ---------------------------------------------------------------------------
const nums = (s) => (String(s ?? "").match(/\d+/) || [null])[0];
function seatsCompatible(a, b) {
  if (!a.seat || !b.seat) return true;
  if (a.seat === b.seat) return true;
  const na = nums(a.seat);
  const nb = nums(b.seat);
  if (a.seat === "chief-justice" || b.seat === "chief-justice") return false;
  if (na && nb) return na === nb && a.seat.split("-")[0] === b.seat.split("-")[0] ? true : na === nb;
  return true;
}
const topNames = (r, n = 3) => r.cands.filter((c) => c.name !== "Write-ins" && !c.writein).slice(0, n).map((c) => surname(c.name)).filter(Boolean);
const winnerOf = (r) => r.cands.find((c) => c.winner) ?? null;

/** Edit distance, for surnames spelled differently by two sources ("Protasciewicz"/"Protasiewicz", "Syles"/"Sykes"). */
function editDistance(a, b) {
  if (a === b) return 0;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}
const sameSurname = (a, b) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 5 && editDistance(a, b) <= 2) || (Math.min(a.length, b.length) >= 3 && editDistance(a, b) <= 1));
/** Loose name match for contests with identical counts: same surname, or one name's surname is a word of the other
 *  ("Hall-Long" / "Bethany Hall-Long", MEDSL's "Treasurer of" garbage aside). */
const samePerson = (x, y) => {
  if (sameSurname(surname(x), surname(y))) return true;
  const wx = letters(x).split(" ").filter((w) => w.length >= 3);
  const wy = letters(y).split(" ").filter((w) => w.length >= 3);
  return wx.some((w) => wy.some((v) => sameSurname(w, v)));
};
const isYesNo = (r) => r.office === "ballot_measure" || r.office === "retention";
const counted = (r) => r.cands.filter((c) => (c.votes ?? 0) > 0 && !/^(write-?ins?\b|scatter|other|others|other votes|none of these)/i.test(c.name)).sort((x, y) => y.votes - x.votes);
const near = (x, y, tol) => x != null && y != null && Math.abs(x - y) <= Math.max(2, tol * Math.max(x, y));

/**
 * The same contest whatever its labels: the vote counts agree. Candidate contests: the two leading candidates have the
 * same surname (allowing small spelling differences) and votes within 0.3%, or a lone candidate the same votes;
 * yes/no contests: yes and no within 0.1%. Two different contests do not share both counts this closely.
 */
function sameNumbers(a, b) {
  if (a.state !== b.state || a.year !== b.year) return false;
  if (isYesNo(a) !== isYesNo(b)) return false;
  if (isYesNo(a)) {
    const ya = a.measure?.yes;
    const yb = b.measure?.yes;
    const na = a.measure?.no;
    const nb = b.measure?.no;
    return ya != null && yb != null && na != null && nb != null && ya + na > 200 && near(ya, yb, 0.001) && near(na, nb, 0.001);
  }
  const ca = counted(a);
  const cb = counted(b);
  if (!ca.length || !cb.length) return false;
  if (!samePerson(ca[0].name, cb[0].name) || !near(ca[0].votes, cb[0].votes, 0.003)) return false;
  if (ca.length >= 2 && cb.length >= 2) return samePerson(ca[1].name, cb[1].name) && near(ca[1].votes, cb[1].votes, 0.003);
  return ca.length === cb.length && ca[0].votes > 1000 && ca[0].votes === cb[0].votes;
}
const yesPct = (r) => (r.measure?.yes != null && r.measure?.no != null && r.measure.yes + r.measure.no > 0 ? (r.measure.yes / (r.measure.yes + r.measure.no)) * 100 : r.cands.find((c) => c.name === "Yes")?.pct ?? null);

const MEASURE_KINDS = new Set(["measure", "initiative", "referendum", "referral", "revision", "num"]);
function keyTypesCompatible(x, y) {
  return x === y || x === "num" || y === "num" || (MEASURE_KINDS.has(x) && MEASURE_KINDS.has(y));
}

function sameContest(a, b) {
  if (a.state !== b.state || a.year !== b.year) return false;
  if (a.office !== b.office) return false;
  if (sameNumbers(a, b)) return true;
  if (a.office === "ballot_measure") {
    const da = a.date ?? electionDay(a.year);
    const db = b.date ?? electionDay(b.year);
    const datesKnown = a._dateKnown && b._dateKnown;
    if (datesKnown && da.slice(0, 7) !== db.slice(0, 7)) return false;
    // Without dates on both sides (NCSL, tables without a date column) two measures with one number on different
    // ballots the same year must also agree on the yes share.
    const sameKey = a._mkey && b._mkey && a._mkey.num === b._mkey.num && keyTypesCompatible(a._mkey.type, b._mkey.type);
    if (!datesKnown) {
      const pa = yesPct(a);
      const pb = yesPct(b);
      // (NCSL's percent yes is sometimes of all ballots cast: with the same number and stage, the share may differ.)
      if (pa != null && pb != null && Math.abs(pa - pb) > 5 && !(sameKey && a.stage === b.stage && (a.src === "ncsl" || b.src === "ncsl"))) return false;
      if ((a.stage === "primary") !== (b.stage === "primary") && (a.src === "ncsl" || b.src === "ncsl") && (a.date || b.date)) {
        const d = a.date ?? b.date;
        if ((a.stage === "primary" || b.stage === "primary") === (d.slice(5, 7) === "11")) return false;
      }
    }
    // Same number and a compatible kind: "Bond Question 3" and "Constitutional Amendment 3" are different measures.
    if (a._mkey && b._mkey) return a._mkey.num === b._mkey.num && keyTypesCompatible(a._mkey.type, b._mkey.type);
    const ta = slugify(a.measure?.title ?? a.officeLabel);
    const tb = slugify(b.measure?.title ?? b.officeLabel);
    if (ta && ta === tb) return true;
    const ya = a.measure?.yes;
    const yb = b.measure?.yes;
    if (ya != null && yb != null && Math.abs(ya - yb) <= 0.005 * Math.max(ya, yb)) return true;
    // One record numbered and the other titled only, read from pages at different stages of a count (2026 Alaska
    // Measure 2): yes and no within 3% and the yes share within half a point.
    const na = a.measure?.no;
    const nb = b.measure?.no;
    if (!!a._mkey !== !!b._mkey && ya != null && yb != null && na != null && nb != null && near(ya, yb, 0.03) && near(na, nb, 0.03) && Math.abs(yesPct(a) - yesPct(b)) <= 0.5 && (a.date ?? "") === (b.date ?? "")) return true;
    return false;
  }
  if (a.stage !== b.stage) return false;
  if (a.primaryParty && b.primaryParty && a.primaryParty !== b.primaryParty) return false;
  if (a.office === "retention") return surname(a._judge ?? a.seat ?? "") === surname(b._judge ?? b.seat ?? "") || (a.seat && a.seat === b.seat);
  if (!seatsCompatible(a, b)) return false;
  // Two rounds with the same candidates (a March nonpartisan first round and the November runoff that one source calls
  // the general): one total several times the other is not one contest. (Incomplete and doubled MEDSL files stay
  // well inside this.)
  if (a.total && b.total && Math.max(a.total, b.total) > 2.5 * Math.min(a.total, b.total)) return false;
  const na = topNames(a);
  const nb = topNames(b);
  const shared = na.filter((n) => nb.some((m) => sameSurname(n, m))).length;
  if (!shared) return false;
  const wa = winnerOf(a);
  const wb = winnerOf(b);
  // Two contests for different seats can share a losing candidate; require the leaders to match when both have one.
  if (na.length > 1 && nb.length > 1 && shared < 2 && wa && wb && !sameSurname(surname(wa.name), surname(wb.name)) && a.cands[0] && b.cands[0] && !sameSurname(surname(a.cands[0].name), surname(b.cands[0].name))) return false;
  return true;
}

function compare(keep, other) {
  const tag = `${keep.year} ${keep.state} ${keep.office}${keep.seat ? " " + keep.seat : ""} ${keep.stage}${keep.primaryParty ? " " + keep.primaryParty : ""}`;
  if (keep.office === "ballot_measure" || keep.office === "retention") {
    const pa = yesPct(keep);
    const pb = yesPct(other);
    if (pa != null && pb != null && Math.abs(pa - pb) > 1) note(`DIFF ${tag}: ${keep.src} yes ${pa.toFixed(2)}% vs ${other.src} ${pb.toFixed(2)}% (${keep.measure?.title ?? keep.officeLabel})`);
    const xa = keep.measure?.passed;
    const xb = other.measure?.passed;
    if (xa != null && xb != null && xa !== xb) note(`OUTCOME ${tag}: ${keep.src} passed=${xa} vs ${other.src} passed=${xb} (${keep.measure?.title ?? keep.officeLabel})`);
    return;
  }
  const wa = winnerOf(keep);
  const wb = winnerOf(other);
  if (wa && wb && surname(wa.name) !== surname(wb.name) && !(keep.seats > 1 || other.seats > 1)) note(`WINNER ${tag}: ${keep.src} ${wa.name} vs ${other.src} ${wb.name}`);
  const ta = keep.cands[0];
  const tb = other.cands.find((c) => ta && surname(c.name) === surname(ta.name));
  if (ta && tb && ta.votes && tb.votes && Math.abs(ta.votes - tb.votes) > 0.01 * Math.max(ta.votes, tb.votes)) note(`DIFF ${tag}: ${ta.name} ${keep.src} ${ta.votes} vs ${other.src} ${tb.votes} (${((100 * (tb.votes - ta.votes)) / ta.votes).toFixed(1)}%)`);
}

/** Fill gaps of `keep` from a matching lower-priority race. */
function enrich(keep, other) {
  // Names: MEDSL names are upper case in the source (and surnames only in some states); Wikipedia's spelling wins
  // when the surname matches.
  if (keep.src === "medsl-state" || keep.src === "kritzer") {
    for (const c of keep.cands) {
      if (c.name === "Yes" || c.name === "No" || c.name === "Write-ins") continue;
      const o = other.cands.find((x) => surname(x.name) === surname(c.name) && x.name !== "Write-ins") ?? other.cands.find((x) => sameSurname(surname(x.name), surname(c.name)) && letters(x.name)[0] === letters(c.name)[0] && x.name !== "Write-ins");
      if (!o) continue;
      const one = letters(c.name).split(" ");
      const two = letters(o.name).split(" ");
      const sameFirst = one.length === 1 || two.length === 1 || one[0][0] === two[0]?.[0];
      if (other.src === "wikipedia" && sameFirst) c.name = o.name;
      // Incumbency only from the same person (a shared surname alone is not enough: "Julian Hatch" vs Orrin Hatch).
      if (o.inc && !c.inc && sameFirst && one.length > 1 && two.length > 1) c.inc = true;
      if (!c.partyLabel && o.partyLabel) c.partyLabel = o.partyLabel;
    }
  }
  if (keep.measure && other.measure) {
    const generic = !keep.measure.title || keep.measure.title.length < 30 || /^[A-Z0-9 .:#\-]+$/.test(keep.measure.title) || keep.measure.title === keep.officeLabel;
    if (other.src === "wikipedia" && other.measure.title && generic && other.measure.title.length > (keep.measure.title?.length ?? 0)) keep.measure.title = other.measure.title;
    if (other.src === "wikipedia" && other.measure.passed != null && keep.office === "ballot_measure" && keep.measure.passed !== other.measure.passed) {
      keep.measure.passed = other.measure.passed;
      for (const c of keep.cands) delete c.winner;
      const w = keep.cands.find((c) => c.name === (other.measure.passed ? "Yes" : "No"));
      if (w) w.winner = true;
      if (keep.note && /not computed here/.test(keep.note)) keep.note = undefined;
      keep._passFrom = "wikipedia";
    }
    if (keep.measure.passed == null && other.measure.passed != null) {
      keep.measure.passed = other.measure.passed;
      const w = keep.cands.find((c) => c.name === (other.measure.passed ? "Yes" : "No"));
      if (w) w.winner = true;
      keep._passFrom = other.src;
    }
    if (keep.measure.yes == null && other.measure.yes != null) {
      keep.measure.yes = other.measure.yes;
      keep.measure.no = other.measure.no;
      keep.cands = other.cands.map((c) => ({ ...c }));
      keep.total = other.total;
      keep._countsFrom = other.src;
    }
    if (!keep._altUrl && other.url && other.url !== keep.url && other.src === "wikipedia") keep._altUrl = other.url;
  }
  if (keep.src !== "wikipedia" && other.src === "wikipedia" && !keep._altUrl) keep._altUrl = other.url;
}

const STAGE_RANK = { general: 0, primary: 1, runoff: 2 };
const WIKI_PAGE_RANK = { office: 4, governor: 4, judicial: 4, recall: 3, measure: 3, "measure-list": 2, "us-measure-list": 2, summary: 1 };
const REAL_SEAT = /^(seat|place|position|group|department|office|division|district|post|term)-|^(chief-justice|presiding-judge|at-large|recall-replacement)$/;
/** Measure-number types in order of preference for the id: the ballot designation voters saw beats a bill number. */
const KEY_RANK = ["prop", "amendment", "question", "measure", "issue", "proposal", "initiative", "referendum", "revision", "constitutional", "bond", "advisory", "num", "referral", "hjr", "sjr", "hcr", "scr", "lb", "lr", "hb", "sb", "act", "article"];
const keyRank = (k) => (k ? (KEY_RANK.indexOf(k.type) < 0 ? KEY_RANK.length : KEY_RANK.indexOf(k.type)) : 99);

/**
 * Labels of one contest found twice (by vote counts or names): the kept record takes the stage, seat, party, measure
 * number and date that are best supported, so the id does not depend on which source happened to win.
 */
function reconcile(keep, other) {
  if (keep.stage !== other.stage) {
    // MEDSL files are November general-election files: a contest another source calls a runoff (Arkansas and Georgia
    // judicial runoffs) is the runoff. Otherwise identical counts filed under two stages are the decisive round that
    // one source calls the general (nonpartisan judicial elections on the primary date, Louisiana's first round).
    // Two Wikipedia pages: the contest's own page beats a "{Y} {State} elections" summary, whose untitled boxes default
    // to the general election (2022 California superintendent: the June top-two primary).
    const pr = (x) => (x.src === "wikipedia" ? (WIKI_PAGE_RANK[x._page] ?? 0) : -1);
    const byPage = keep.src === "wikipedia" && other.src === "wikipedia" && pr(keep) !== pr(other) ? (pr(keep) > pr(other) ? keep.stage : other.stage) : null;
    const st = byPage ?? (keep.src === "medsl-state" && other.stage === "runoff" ? "runoff" : other.src === "medsl-state" && keep.stage === "runoff" ? "runoff" : STAGE_RANK[keep.stage] <= STAGE_RANK[other.stage] ? keep.stage : other.stage);
    note(`STAGE ${keep.year} ${keep.state} ${keep.office}: ${keep.src} ${keep.stage} and ${other.src} ${other.stage} have the same counts; kept as ${st}`);
    keep.stage = st;
    if (st === "general") delete keep.primaryParty;
  } else if (!keep.primaryParty && other.primaryParty && keep.stage !== "general") keep.primaryParty = other.primaryParty;
  if (!isYesNo(keep) && (!keep.seat || !REAL_SEAT.test(keep.seat)) && other.seat && REAL_SEAT.test(other.seat) && other.seat !== "recall-replacement") keep.seat = other.seat;
  if (keep.office === "ballot_measure") {
    if (keyRank(other._mkey) < keyRank(keep._mkey)) {
      keep._mkey = other._mkey;
      keep.seat = `${other._mkey.type}-${other._mkey.num}`;
      if (other.officeLabel && measureKey(other.officeLabel)) keep.officeLabel = other.officeLabel;
    }
    // Dates: MEDSL's are the file's election date; otherwise a dated record beats an undated one only when the other
    // source agrees on the month (a table date read from the wrong cell must not move a November measure to March).
    const dk = keep.date ?? null;
    const dov = other.date ?? null;
    if (dk !== dov) {
      if (other.src === "medsl-state" && other._dateKnown) keep.date = dov ?? undefined;
      else if (keep.src === "medsl-state" && keep._dateKnown) void 0;
      else if (dk && !dov && !other._dateKnown) void 0;
      else if (dk && !dov && other._dateKnown) keep.date = undefined; // other says election day explicitly
      else if (!dk && dov && keep._dateKnown) void 0;
      else if (!dk && dov) keep.date = dov;
    }
  }
  // A candidate contest's round date from whichever source has one (Wikipedia's multi-round boxes give it).
  if (!isYesNo(keep) && !keep.date && other.date && keep.stage === other.stage) keep.date = other.date;
  for (const c of keep.cands) {
    if (c.advanced || c.winner) continue;
    const o = other.cands.find((x) => x.advanced && sameSurname(surname(x.name), surname(c.name)));
    if (o) c.advanced = true;
  }
  // A contest that fills several seats ("vote for 2") in one source and is listed with one winner in another
  // (MEDSL gives no seat count for some): take the seat count and the winners of the source that has them.
  if (!isYesNo(keep) && (other.seats ?? 1) > (keep.seats ?? 1)) {
    const winners = other.cands.filter((x) => x.winner);
    const match = winners.map((w) => keep.cands.find((c) => samePerson(c.name, w.name)));
    if (winners.length === other.seats && match.every(Boolean)) {
      keep.seats = other.seats;
      for (const c of keep.cands) delete c.winner;
      for (const c of match) {
        c.winner = true;
        delete c.advanced;
      }
    }
  }
}

protos.sort((a, b) => (PRIORITY[a.src] ?? 9) - (PRIORITY[b.src] ?? 9));

// A MEDSL contest that lumps two seats under one office name (Ohio's 2016 supreme court races) shows up as one
// contest holding the candidates of two or more contests from Kritzer or Wikipedia: drop it and keep those.
{
  const lower = protos.filter((r) => r.src === "kritzer" || r.src === "wikipedia");
  const drop = new Set();
  for (const r of protos) {
    if (r.src !== "medsl-state" || r.office === "ballot_measure" || r.office === "retention" || (r.seats ?? 1) > 1) continue;
    const names = new Set(r.cands.map((c) => surname(c.name)));
    if (names.size < 4) continue;
    const parts = lower.filter((o) => o.state === r.state && o.year === r.year && o.office === r.office && o.stage === r.stage && o.cands.filter((c) => c.name !== "Write-ins").slice(0, 2).every((c) => names.has(surname(c.name))));
    const winners = new Set(parts.map((o) => surname(winnerOf(o)?.name ?? o.cands[0].name)));
    if (winners.size >= 2) {
      drop.add(r);
      note(`COMBINED ${r.year} ${r.state} ${r.office}: MEDSL lists ${winners.size} contests as one; kept ${[...new Set(parts.map((p) => p.src))].join("/")} instead`);
    }
  }
  for (let i = protos.length - 1; i >= 0; i--) if (drop.has(protos[i])) protos.splice(i, 1);
}

const accepted = [];
const index = new Map(); // state|year|office -> races
const stats = { merged: {}, added: {} };
for (const r of protos) {
  if (r.office === "governor" && r.year % 2 === 0) continue;
  const k = `${r.state}|${r.year}|${r.office}`;
  const list = index.get(k) ?? [];
  const m = list.find((a) => (a.src !== r.src || r._page === "history" || sameNumbers(a, r) || (r.office === "ballot_measure" && !!a._mkey !== !!r._mkey)) && sameContest(a, r));
  // A MEDSL contest whose total falls well short of another source's is missing counties in the MEDSL file: the
  // other source's numbers are used instead (and the swap is logged).
  const tot = (x) => (x.measure ? (x.measure.yes ?? 0) + (x.measure.no ?? 0) : x.total) || 0;
  // Likewise a MEDSL total about twice another source's: precincts listed twice in the file (Idaho 2022).
  const ratio = m && tot(r) > 0 ? tot(m) / tot(r) : 1;
  if (m && m.src === "medsl-state" && r.src === "wikipedia" && CERTIFIED_FROM_WIKIPEDIA.has(m.state) && !isYesNo(m) && r.stage === m.stage && r.total && r.cands.length && r.cands.every((c) => c.votes != null)) {
    note(`CERTIFIED ${m.year} ${m.state} ${m.office}${m.seat ? " " + m.seat : ""}: MEDSL ${tot(m)} vs Wikipedia ${tot(r)}; using Wikipedia's certified counts, MEDSL's county figures`);
    compare(r, m);
    // County figures follow the candidate (MEDSL lines matched by name); candidates MEDSL does not list get none.
    for (const c of r.cands) {
      const o = m.cands.find((x) => x._county && !x.writein && x.name !== "Write-ins" && samePerson(x.name, c.name));
      if (o) c._county = o._county;
    }
    const t = "Statewide counts are the certified results as given by Wikipedia; county figures are summed from MEDSL's precinct returns and may not add up to them exactly.";
    if (!(r.note ?? "").includes(t)) r.note = [r.note, t].filter(Boolean).join(" ");
    enrich(r, m);
    reconcile(r, m);
    list[list.indexOf(m)] = r;
    accepted[accepted.indexOf(m)] = r;
    stats.merged[m.src] = (stats.merged[m.src] ?? 0) + 1;
    continue;
  }
  if (m && m.src === "medsl-state" && tot(r) > 0 && (m.seats ?? 1) === 1 && (r.seats ?? 1) === 1 && r.src === "wikipedia" && (ratio < 0.95 || (ratio > 1.85 && ratio < 2.15) || m._partial) && (r.stage === m.stage || m.office === "ballot_measure")) {
    note(`${m._partial && ratio >= 0.95 && ratio <= 1.85 ? "PARTIAL" : ratio < 1 ? "INCOMPLETE" : "DOUBLED"} ${m.year} ${m.state} ${m.office}${m.seat ? " " + m.seat : ""}: MEDSL total ${tot(m)} is ${(100 * ratio).toFixed(1)}% of ${r.src} ${tot(r)}; using ${r.src}`);
    compare(r, m);
    enrich(r, m);
    reconcile(r, m);
    list[list.indexOf(m)] = r;
    accepted[accepted.indexOf(m)] = r;
    stats.merged[m.src] = (stats.merged[m.src] ?? 0) + 1;
    continue;
  }
  if (m) {
    compare(m, r);
    enrich(m, r);
    reconcile(m, r);
    stats.merged[r.src] = (stats.merged[r.src] ?? 0) + 1;
    continue;
  }
  list.push(r);
  index.set(k, list);
  accepted.push(r);
  stats.added[r.src] = (stats.added[r.src] ?? 0) + 1;
}

// ---------------------------------------------------------------------------
// 2b. Checks across the merged contests
// ---------------------------------------------------------------------------
// A last pass over the merged contests of each office: two that share their counts are one contest (a record that
// replaced an incomplete MEDSL contest above was never compared with the others).
{
  const by = new Map();
  for (const r of accepted) {
    const k = `${r.state}|${r.year}|${r.office}`;
    (by.get(k) ?? by.set(k, []).get(k)).push(r);
  }
  const drop = new Set();
  for (const list of by.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (drop.has(a) || drop.has(b) || !sameNumbers(a, b)) continue;
        const [keep, lose] = (PRIORITY[a.src] ?? 9) <= (PRIORITY[b.src] ?? 9) ? [a, b] : [b, a];
        compare(keep, lose);
        enrich(keep, lose);
        reconcile(keep, lose);
        drop.add(lose);
      }
    }
  }
  for (let i = accepted.length - 1; i >= 0; i--) if (drop.has(accepted[i])) accepted.splice(i, 1);
}

// One contest under two offices (identical counts): Kritzer files Texas criminal-appeals seats as supreme court from
// 2020, and a misread result box can carry another office's numbers. The record whose office is better supported is
// kept: MEDSL, then Wikipedia's own pages, then Kritzer, then the older Wikipedia history cache.
{
  const trust = (r) => (r.src === "medsl-state" ? 4 : r.src === "wikipedia" && r._page !== "history" ? 3 : r.src === "kritzer" ? 2 : r.src === "ncsl" ? 1 : 0);
  const byKey = new Map();
  for (const r of accepted) {
    if (isYesNo(r)) continue;
    const k = `${r.state}|${r.year}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)).push(r);
  }
  const drop = new Set();
  for (const list of byKey.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.office === b.office || drop.has(a) || drop.has(b) || !sameNumbers(a, b)) continue;
        const [keep, lose] = trust(a) >= trust(b) ? [a, b] : [b, a];
        note(`OFFICE ${a.year} ${a.state}: ${lose.src} ${lose.office} has the counts of ${keep.src} ${keep.office} (${counted(keep)[0]?.name}); dropped the ${lose.office} copy`);
        enrich(keep, lose);
        drop.add(lose);
      }
    }
  }
  for (let i = accepted.length - 1; i >= 0; i--) if (drop.has(accepted[i])) accepted.splice(i, 1);
}

// Two retention votes for different judges with the very same yes and no counts are a copying error in the source
// (Kritzer: Florida 1988, Wyoming 1988): the counts are removed, the outcome is kept.
{
  const seen = new Map();
  for (const r of accepted) {
    if (r.office !== "retention" || r.measure?.yes == null) continue;
    const k = `${r.state}|${r.year}|${r.measure.yes}|${r.measure.no}`;
    (seen.get(k) ?? seen.set(k, []).get(k)).push(r);
  }
  for (const list of seen.values()) {
    if (list.length < 2) continue;
    for (const r of list) {
      note(`RETENTION-COPY ${r.year} ${r.state} ${r.seat}: same yes/no counts as ${list.length - 1} other judge(s); counts removed`);
      r.measure.yes = null;
      r.measure.no = null;
      r.total = null;
      for (const c of r.cands) c.votes = null;
      r.note = [r.note, "The source gives this vote the same counts as another judge's retention vote that year, so the counts are left out."].filter(Boolean).join(" ");
    }
  }
}

// Who advanced: candidates of a primary (or a first round) who appear in the runoff or, for a primary without a
// winner (nonpartisan and top-two primaries), in the general election for the same office and seat.
{
  const by = new Map();
  for (const r of accepted) {
    if (isYesNo(r)) continue;
    const k = `${r.state}|${r.year}|${r.office}`;
    (by.get(k) ?? by.set(k, []).get(k)).push(r);
  }
  for (const list of by.values()) {
    for (const p of list) {
      if (p.stage === "runoff" || (p.seats ?? 1) > 1) continue;
      const nextStage = p.stage === "primary" ? ["runoff", "general"] : ["runoff"];
      for (const st of nextStage) {
        if (st === "general" && (p.primaryParty || p.cands.some((c) => c.winner))) continue;
        const next = list.find((n) => n !== p && n.stage === st && (st === "general" || (n.primaryParty ?? "") === (p.primaryParty ?? "")) && seatsCompatible(n, p) && (n.special ?? false) === (p.special ?? false) && counted(n).length >= 1 && counted(n).slice(0, 2).every((c) => p.cands.some((x) => sameSurname(surname(x.name), surname(c.name)))));
        if (!next) continue;
        const names = counted(next).slice(0, 2).map((c) => surname(c.name));
        const adv = p.cands.filter((c) => names.some((n) => sameSurname(n, surname(c.name))));
        if (st === "runoff" && adv.length < 2) continue;
        for (const c of p.cands) delete c.winner;
        for (const c of adv) c.advanced = true;
        break;
      }
    }
  }
}

// Outcomes the result boxes cannot show, from the contest's own Wikipedia page. Each entry names its contest and sets
// the winner and advanced marks and a note (the note explains why the winner is not the top vote-getter).
const OUTCOMES = [
  {
    // "Odom withdrew from the runoff, making Strain the winner by default" (2007 Louisiana elections).
    year: 2007, state: "LA", office: "agriculture_commissioner", stage: "general",
    advanced: ["Odom"], winner: "Strain",
    note: "Bob Odom and Mike Strain advanced to the November 17 runoff; Odom withdrew, so Strain was elected without a runoff.",
  },
];
for (const o of OUTCOMES) {
  if (!refreshedYears.has(o.year)) continue; // kept as it was
  const r = accepted.find((x) => x.year === o.year && x.state === o.state && x.office === o.office && x.stage === o.stage && !x.special && !x.seat);
  if (!r) {
    note(`OUTCOME-MISSING ${o.year} ${o.state} ${o.office} ${o.stage}: no such contest`);
    continue;
  }
  for (const c of r.cands) {
    delete c.winner;
    delete c.advanced;
    if (sameSurname(surname(c.name), surname(o.winner))) c.winner = true;
    else if (o.advanced.some((n) => sameSurname(surname(c.name), surname(n)))) c.advanced = true;
  }
  if (!(r.note ?? "").includes(o.note)) r.note = [r.note, o.note].filter(Boolean).join(" ");
}

// Final checks on winners and incumbents: a one-seat contest never has two winners (several marked winners of a
// primary went on to a runoff; of a multi-seat board or court contest they are the seats; otherwise the marks are
// unreliable and only the leader keeps one), and never two incumbents.
for (const r of accepted) {
  if (isYesNo(r)) continue;
  for (const c of r.cands) if (c.winner && c.advanced) delete c.advanced;
  const w = r.cands.filter((c) => c.winner);
  if (w.length > 1 && (r.seats ?? 1) < w.length) {
    if ((r.seats ?? 1) === 1 && MULTI_SEAT_OFFICES.has(r.office) && !DISTRICT_SEAT.test(r.seat ?? "") && (r.stage === "general" || r.primaryParty) && !(r.stage === "general" && (r.state === "LA" || r.state === "GA") && w.every((c) => (c.pct ?? 0) <= 50))) {
      r.seats = w.length;
    } else if (r.stage === "primary" || (r.stage === "general" && (r.state === "LA" || r.state === "GA") && w.every((c) => (c.pct ?? 0) <= 50))) {
      for (const c of w) {
        delete c.winner;
        c.advanced = true;
      }
    } else {
      note(`WINNERS ${r.year} ${r.state} ${r.office} ${r.stage}: ${w.length} winners in a one-seat contest (${r.src}); kept the leader only`);
      const lead = [...w].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1))[0];
      for (const c of w) if (c !== lead) delete c.winner;
    }
  }
  const inc = r.cands.filter((c) => c.inc);
  if (inc.length > 1 && (r.seats ?? 1) < inc.length) {
    note(`INCUMBENTS ${r.year} ${r.state} ${r.office} ${r.stage}: ${inc.map((c) => c.name).join(", ")} all marked incumbent in a one-seat contest (${r.src}); marks removed`);
    for (const c of inc) delete c.inc;
  }
}

// Cross-contest check: a candidate line (surname and exact vote count, 1,000 votes or more) belongs to one contest. The
// same line in two contests of a state and year means a result box was merged into another contest (a box without its
// end template ran on into the next one: 2021 Pennsylvania) or one contest was filed twice (MEDSL's 2016 Michigan
// supreme court, both seats under one office name). A contest whose lines are exactly those of two or more other
// contests is a combined record and is dropped; two contests with the same lines keep the better-supported one; any
// other overlap stops the build.
const overlapErrors = [];
{
  const AGG = /^(write-?ins?\b|scatter|others?$|other votes|none of these|blank|void)/i;
  const sig = (r) => new Set(r.cands.filter((c) => c.votes != null && c.votes >= 1000 && !c.writein && !AGG.test(c.name)).map((c) => `${surname(c.name)}|${c.votes}`));
  const trust = (r) => (r.src === "medsl-state" ? 4 : r.src === "wikipedia" && r._page !== "history" ? 3 : r.src === "kritzer" ? 2 : r.src === "ncsl" ? 1 : 0);
  const tag = (r) => `${r.year} ${r.state} ${r.office}${r.seat ? " " + r.seat : ""} ${r.stage}${r.primaryParty ? " " + r.primaryParty : ""}${r.special ? " special" : ""} (${r.src})`;
  const byKey = new Map();
  for (const r of accepted) {
    if (isYesNo(r)) continue;
    const k = `${r.state}|${r.year}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)).push({ r, s: sig(r) });
  }
  const drop = new Set();
  for (const list of byKey.values()) {
    // Combined records first.
    for (const a of list) {
      if (a.s.size < 2) continue;
      const parts = list.filter((b) => b !== a && b.s.size && b.s.size < a.s.size && [...b.s].every((x) => a.s.has(x)));
      const covered = new Set(parts.flatMap((b) => [...b.s]));
      if (parts.length >= 2 && covered.size === a.s.size) {
        drop.add(a.r);
        note(`COMBINED ${tag(a.r)}: holds the candidates of ${parts.map((b) => tag(b.r)).join(" and ")}; dropped`);
      }
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (drop.has(a.r) || drop.has(b.r)) continue;
        const shared = [...a.s].filter((x) => b.s.has(x));
        if (!shared.length) continue;
        if (shared.length === a.s.size && shared.length === b.s.size) {
          const [keep, lose] = trust(a.r) >= trust(b.r) ? [a.r, b.r] : [b.r, a.r];
          drop.add(lose);
          note(`DUPLICATE ${tag(lose)}: the same candidates and counts as ${tag(keep)}; dropped`);
          continue;
        }
        // A nonpartisan judicial contest decided at the primary: Kritzer files it as the primary ("election determined
        // at primary, no general election"), Wikipedia as the general. Same office and the same two leading
        // candidates: one contest (Kritzer's other count is a copying slip: 2010 and 2016 Arkansas). Wikipedia's is kept.
        const kp = [a.r, b.r].find((x) => x.src === "kritzer" && x.stage === "primary" && /determined at primary/i.test(x.note ?? ""));
        const wg = [a.r, b.r].find((x) => x.src === "wikipedia" && x.stage === "general");
        const top2 = (x) => counted(x).slice(0, 2).map((c) => surname(c.name)).sort().join("|");
        if (kp && wg && kp.office === wg.office && top2(kp) === top2(wg)) {
          drop.add(kp);
          note(`DECIDED-AT-PRIMARY ${tag(kp)}: the same contest as ${tag(wg)} (shares ${shared.join(", ")}); kept Wikipedia's`);
          continue;
        }
        // Two different contests of one source with one candidate's count in both (Kritzer, 1996 Louisiana district 4:
        // the April special and the fall election): which one is right is unknown, so the count is left out of both.
        if (a.r.src === b.r.src && a.r.src === "kritzer") {
          for (const x of [a.r, b.r]) {
            for (const c of x.cands) if (c.votes != null && shared.includes(`${surname(c.name)}|${c.votes}`)) {
              c.votes = null;
              c.pct = null;
            }
            const t = "The source gives one candidate the same count in this contest and in another one that year, so that count is left out.";
            if (!(x.note ?? "").includes(t)) x.note = [x.note, t].filter(Boolean).join(" ");
          }
          note(`COPY ${tag(a.r)} and ${tag(b.r)}: share ${shared.join(", ")}; those counts removed`);
          continue;
        }
        overlapErrors.push(`${tag(a.r)} and ${tag(b.r)} share ${shared.join(", ")}`);
      }
    }
  }
  for (let i = accepted.length - 1; i >= 0; i--) if (drop.has(accepted[i])) accepted.splice(i, 1);
}
if (overlapErrors.length) {
  for (const e of overlapErrors) console.error(`OVERLAP ${e}`);
  console.error(`\n${overlapErrors.length} contests share candidate lines with another contest of the same state and year; nothing written.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 3. Ids, cleanup, files
// ---------------------------------------------------------------------------
function finalize(r) {
  // One candidate listed twice under the same name (MEDSL lines spelled differently in some counties, renamed to one
  // spelling from Wikipedia): one line, votes and county figures added.
  if (!isYesNo(r)) {
    const byName = new Map();
    const keep = [];
    for (const c of r.cands) {
      const k = c.name.trim().toLowerCase();
      const first = byName.get(k);
      if (!first || /^(write-?ins?|others?|other votes|scattering)$/.test(k)) {
        byName.set(k, c);
        keep.push(c);
        continue;
      }
      first.votes = first.votes == null && c.votes == null ? null : (first.votes ?? 0) + (c.votes ?? 0);
      for (const f of ["winner", "inc", "advanced"]) if (c[f]) first[f] = true;
      if (c._county) {
        first._county ??= {};
        for (const [f, v] of Object.entries(c._county)) first._county[f] = (first._county[f] ?? 0) + v;
      }
      note(`SAME-NAME ${r.year} ${r.state} ${r.office} ${r.stage}: ${c.name} listed twice (${r.src}); lines added together`);
    }
    if (keep.length < r.cands.length) {
      r.cands = keep;
      const t = r.total ?? keep.reduce((a, c) => a + (c.votes ?? 0), 0);
      for (const c of keep) if (c.votes != null && t) c.pct = r2((c.votes / t) * 100);
      keep.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
    }
  }
  const cands = r.cands.map((c) => {
    const t = tidyCand(c);
    delete t.pid; // re-attached below from the previous file when the race id is unchanged
    return t;
  });
  const out = {
    id: "",
    year: r.year,
    ...(r.date ? { date: r.date } : {}),
    state: r.state,
    office: r.office,
    officeLabel: r.officeLabel,
    ...(r.seat ? { seat: r.seat } : {}),
    stage: r.stage,
    ...(r.special ? { special: true } : {}),
    ...(r.primaryParty ? { primaryParty: r.primaryParty } : {}),
    cands,
    total: r.total ?? null,
    ...(r.measure ? { measure: { title: r.measure.title, yes: r.measure.yes ?? null, no: r.measure.no ?? null, passed: r.measure.passed ?? null } } : {}),
    ...(r.seats ? { seats: r.seats } : {}),
    src: r.src,
    ...(r.url ? { url: r.url } : {}),
  };
  // A contest whose box adds up to nothing has unknown counts, not zeros.
  if (out.total === 0 && !out.measure) {
    out.total = null;
    for (const c of cands) {
      c.votes = null;
      c.pct = null;
    }
  }
  let byCounty = null;
  if (COUNTY && r.cands.some((c) => c._county)) {
    const fips = [...new Set(r.cands.flatMap((c) => Object.keys(c._county ?? {})))];
    byCounty = Object.fromEntries(fips.map((f) => [f, r.cands.map((c) => c._county?.[f] ?? null)]));
  } else if (COUNTY && r.byCounty && r.counties) byCounty = r.byCounty; // carried forward from the previous file
  if (byCounty) {
    // Through the crosswalk; votes of two codes that land on one county are added. No figure is negative.
    const merged = {};
    for (const [f0, row] of Object.entries(byCounty)) {
      const f = fipsFor(f0, r.state);
      const clean = row.map((v) => (v == null ? null : Math.max(0, Math.round(v))));
      merged[f] = merged[f] ? merged[f].map((v, i) => (v == null && clean[i] == null ? null : (v ?? 0) + (clean[i] ?? 0))) : clean;
    }
    const fips = Object.keys(merged).sort();
    out.counties = fips;
    out.byCounty = Object.fromEntries(fips.map((f) => [f, merged[f]]));
  }
  const notes = [r.note];
  if (r._countsFrom) notes.push(`Vote counts from ${r._countsFrom === "wikipedia" ? "Wikipedia" : r._countsFrom}.`);
  if (r._passFrom) notes.push(`Pass/fail as reported by ${r._passFrom === "wikipedia" ? "Wikipedia" : r._passFrom.toUpperCase()}.`);
  if (r._altUrl) notes.push(`See also ${r._altUrl}`);
  const n = notes.filter((x, i) => x && !notes.slice(0, i).some((y) => y && y.includes(x))).join(" ");
  if (n) out.note = n;
  return out;
}

const final = accepted.map((r) => ({ r, f: finalize(r) }));
// Ids: "<year>-<STATE>-<office>[-<seat>][-<stage>[-<party>]]", built only from what identifies the contest (office,
// seat or measure number, stage, primary party), never from candidate names, so the same contest gets the same id
// whichever source supplied it. Contests that still share an id: measures on different dates get the month; other
// contests (several seats of one court with no seat numbers in the sources) get "c2", "c3" ... in order of their
// total vote, the largest keeping the plain id ("c" so the ordinal is not read as a seat or district number).
const byId = new Map();
for (const x of final) {
  x.f.id = raceId(x.f);
  (byId.get(x.f.id) ?? byId.set(x.f.id, []).get(x.f.id)).push(x);
}
for (const [, list] of byId) {
  if (list.length < 2) continue;
  const months = new Set(list.map((x) => x.f.date?.slice(5, 7) ?? "11"));
  if (list[0].f.office === "ballot_measure" && months.size > 1) {
    for (const x of list) if (x.f.date && x.f.date.slice(5, 7) !== "11") x.f.seat = `${x.f.seat ? x.f.seat + "-" : ""}${MONTHS[Number(x.f.date.slice(5, 7)) - 1]}`;
    for (const x of list) x.f.id = raceId(x.f);
  }
}
const used = new Map();
const pending = new Map();
for (const x of final) (pending.get(x.f.id) ?? pending.set(x.f.id, []).get(x.f.id)).push(x);
for (const [id, list] of pending) {
  list.sort((a, b) => (b.f.total ?? -1) - (a.f.total ?? -1) || a.f.cands.length - b.f.cands.length);
  list.forEach((x, i) => {
    if (i > 0) {
      x.f.seat = `${x.f.seat ? x.f.seat + "-" : ""}c${i + 1}`;
      x.f.id = raceId(x.f);
      note(`ID ${id}: ${list.length} contests share this id; numbered by total vote (${x.f.id})`);
    }
  });
}
for (const x of final) {
  let id = x.f.id;
  if (used.has(id)) {
    let n = 2;
    while (used.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
    x.f.id = id;
  }
  used.set(id, true);
  for (const c of x.f.cands) if (!c.pid && oldPids.has(`${id}|${c.name}`)) c.pid = oldPids.get(`${id}|${c.name}`);
}

// Dates the sources do not give: runoffs, Louisiana's odd-year rounds and specials (scripts/statewide-dates.mjs).
{
  let n = 0;
  for (const x of final) {
    if (x.f.date) continue;
    const d = knownDate(x.f);
    if (!d) continue;
    // Keep the key order of finalize(): date right after year.
    const { id, year, ...rest } = x.f;
    x.f = { id, year, date: d, ...rest };
    n++;
  }
  const undated = final.filter((x) => !x.f.date && (x.f.stage === "runoff" || x.f.special)).length;
  console.log(`dates: ${n} runoffs, odd-year Louisiana rounds and specials dated from the calendar table; ${undated} runoffs or specials still without one`);
}

// Coverage notes per state.
const medslLoaded = [...loaded].some((k) => k.startsWith("medsl-state|"));
const medslByState = {};
for (const x of final) if (x.f.src === "medsl-state") (medslByState[x.f.state] ??= new Set()).add(x.f.year);
function coverage(st, races) {
  const years = (src) => [...new Set(races.filter((r) => r.src === src).map((r) => r.year))].sort((a, b) => a - b);
  const span = (ys) => (ys.length ? (ys[0] === ys[ys.length - 1] ? `${ys[0]}` : `${ys[0]}–${ys[ys.length - 1]}`) : null);
  const parts = [];
  const my = years("medsl-state");
  const missing = [2016, 2018, 2020, 2022, 2024].filter((y) => !my.includes(y));
  parts.push(
    my.length
      ? `Official precinct returns from MIT MEDSL for ${my.join(", ")}${missing.length ? `; MEDSL has no statewide rows for this state in ${missing.join(", ")}` : ""}.`
      : "MIT MEDSL has no statewide rows for this state in 2016–2024.",
  );
  // the count of left-out contests comes from this run's MEDSL aggregates, else (none read) from the previous note
  const droppedN = medslLoaded ? medslDropped[st]?.length ?? 0 : Number(oldCoverage[st]?.match(/(\d+) MEDSL contests covering only part/)?.[1] ?? 0);
  if (droppedN) parts.push(`${droppedN} MEDSL contests covering only part of the state (district seats, or a statewide contest with counties missing from the file) are left out.`);
  const ky = years("kritzer");
  if (ky.length) parts.push(`Supreme court contests and retention votes ${span(ky)} from Kritzer's State Supreme Court Election Data.`);
  const wy = years("wikipedia");
  if (wy.length) parts.push(`Other contests ${span(wy)} from Wikipedia results pages, which exist for some offices and years only; older years are sparse.`);
  const ny = years("ncsl");
  if (ny.length) parts.push(`Ballot measures ${span(ny)} from NCSL (pass/fail and percent yes only, no vote counts).`);
  if (["KY", "LA", "MS", "NJ", "VA"].includes(st)) parts.push("Odd-year governor races are included here; even-year governors are in the main race file.");
  parts.push("Primaries and runoffs appear only where Wikipedia or Kritzer report them.");
  return parts.join(" ");
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const generatedAt = new Date().toISOString();
const sizes = {};
const counts = { byState: {}, byDecade: {}, byOffice: {}, byKind: {}, bySrc: {}, byStage: {} };
const states = [...new Set([...final.map((x) => x.f.state), ...frozen.map((r) => r.state)])].filter((s) => STATE_NAMES[s]).sort();
for (const st of states) {
  const races = final
    .filter((x) => x.f.state === st)
    .map((x) => tidyMeasure(x.f))
    .concat(frozen.filter((r) => r.state === st))
    .sort((a, b) => a.year - b.year || (OFFICE_ORDER(a.office) - OFFICE_ORDER(b.office)) || a.id.localeCompare(b.id));
  const file = { state: st, generatedAt, kind: "statewide", races, coverage: coverage(st, races) };
  const p = path.join(OUT_DIR, `${st}.json`);
  fs.writeFileSync(p, JSON.stringify(file));
  sizes[st] = fs.statSync(p).size;
  counts.byState[st] = races.length;
  for (const r of races) {
    const dec = `${Math.floor(r.year / 10) * 10}s`;
    counts.byDecade[dec] = (counts.byDecade[dec] ?? 0) + 1;
    counts.byOffice[r.office] = (counts.byOffice[r.office] ?? 0) + 1;
    const kind = OFFICE_BY_SLUG[r.office]?.kind ?? "other";
    counts.byKind[kind] = (counts.byKind[kind] ?? 0) + 1;
    counts.bySrc[r.src] = (counts.bySrc[r.src] ?? 0) + 1;
    counts.byStage[r.stage] = (counts.byStage[r.stage] ?? 0) + 1;
  }
}
// States with no contests at all still get a file, so the page can show the coverage note.
for (const st of Object.keys(STATE_NAMES)) {
  if (states.includes(st)) continue;
  const p = path.join(OUT_DIR, `${st}.json`);
  fs.writeFileSync(p, JSON.stringify({ state: st, generatedAt, kind: "statewide", races: [], coverage: coverage(st, []) }));
  sizes[st] = fs.statSync(p).size;
  counts.byState[st] = 0;
}
function OFFICE_ORDER(o) {
  const i = Object.keys(OFFICE_BY_SLUG).indexOf(o);
  return i < 0 ? 999 : i;
}

fs.mkdirSync(RAW, { recursive: true });
fs.writeFileSync(path.join(RAW, "merge-log.txt"), log.sort().join("\n") + "\n");
const total = final.length + frozen.length;
const bytes = Object.values(sizes).reduce((a, b) => a + b, 0);
const summary = { generatedAt, total, bytes, merged: stats.merged, added: stats.added, ...counts, sizes, conflicts: { winner: log.filter((l) => l.startsWith("WINNER")).length, outcome: log.filter((l) => l.startsWith("OUTCOME")).length, diff: log.filter((l) => l.startsWith("DIFF")).length } };
fs.writeFileSync(path.join(RAW, "stats.json"), JSON.stringify(summary, null, 1));
console.log(`\nwrote ${Object.keys(sizes).length} files, ${total} contests, ${(bytes / 1e6).toFixed(2)} MB -> ${path.relative(ROOT, OUT_DIR)}/`);
console.log("by source:", counts.bySrc, "merged into a higher source:", stats.merged);
console.log("by kind:", counts.byKind);
console.log("by decade:", counts.byDecade);
console.log(`conflicts logged: ${summary.conflicts.winner} winner, ${summary.conflicts.outcome} outcome, ${summary.conflicts.diff} >1% differences -> ${path.relative(ROOT, path.join(RAW, "merge-log.txt"))}`);
void r2;
