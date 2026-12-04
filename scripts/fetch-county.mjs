#!/usr/bin/env node
// County-level results and county maps.
//
//   node scripts/fetch-county.mjs                 download what is missing, then build everything
//   node scripts/fetch-county.mjs --no-download   build from data/raw/county only
//   node scripts/fetch-county.mjs --refresh       re-download every raw file
//   node scripts/fetch-county.mjs --geo           geometry only     --results  results only
//   node scripts/fetch-county.mjs --by-state      only rebuild public/data/county/by-state/ from the national files
//
// Writes (see src/lib/datafiles.ts):
//   public/data/county/<office>-<YYYY>.json   CountyResults (president, senate, governor): every county, for the national map
//   public/data/county/by-state/<office>/XX.json  CountyStateFile: every year of one office in one state (county pages,
//                                             state-scope maps and race pages load this instead of N national files)
//   public/data/geo/counties-us.json          CountyGeo, national, pre-projected (us-atlas Albers USA, 975x610)
//   public/data/geo/counties-XX.json          CountyGeo, one state fitted to its own viewBox
//   public/data/geo/ak-house-2013.json        CountyGeo, Alaska state House districts, 2013 plan (2014-2020 elections), in the
//                                             same viewBox and transform as counties-AK.json
//   public/data/geo/ak-house-2022.json        CountyGeo, Alaska state House districts, 2022 plan (2022- elections)
//   public/data/geo/fips-crosswalk.json       FIPS changes applied to the data so it joins the 2017 county outlines
//
// Sources (all CC0 or public domain; raw files go to data/raw/county/, git-ignored):
//   - Algara & Amlani, "Replication Data for: Partisanship & Nationalization in American Elections: Evidence from
//     Presidential, Senatorial, & Gubernatorial Elections in the U.S. Counties, 1872-2020", Harvard Dataverse,
//     doi:10.7910/DVN/DGUMFI, CC0 1.0, no guestbook. R .Rdata files, read here with a small pure-JS RData reader.
//     Democratic, Republican and total votes plus nominee names; no Alaska.
//   - MIT Election Data + Science Lab precinct returns, CC0: 2016 (github.com/MEDSL/official-precinct-returns),
//     2022 (github.com/MEDSL/2022-elections-official) and 2024 (github.com/MEDSL/2024-elections-official),
//     summed to counties. No guestbook (the MEDSL county presidential file on Dataverse has one and is NOT used).
//   - us-atlas 3 (ISC), counties-albers-10m.json, from the Census Bureau 2017 cartographic boundary files.
//   - Census Bureau cartographic boundary files (public domain) for Alaska state House districts.
//
// Which source feeds which file:
//   president 1976-2012, 2020: Algara & Amlani      president 2016, 2024: MEDSL precincts
//   senate, governor 1976-2020 (incl. odd years): Algara & Amlani, except 2016: MEDSL precincts
//   senate, governor 2022, governor 2024: MEDSL precincts
//   senate 2024: MEDSL's county file 2024-senate-county.csv (state totals match the certified results), except Virginia
//     (that file folds Richmond and Roanoke cities into their counties) and California's partial-term special: precincts
//   A state missing from a MEDSL year falls back to Algara & Amlani where that covers the year (2016).
//   Algara & Amlani's Senate/governor rows for Missouri 2004-2018 leave out Kansas City; the statewide residual is added
//   to Jackson County as a labelled estimate. Validation against src/data/elections.json (and public/data/races/XX.json
//   when present, to tell a summary gap from a county gap) goes to data/raw/county/out/validation.txt.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import yauzl from "yauzl";
import { geoPath, geoIdentity, geoConicEqualArea } from "d3-geo";
import * as topojson from "topojson-client";
import { STATES, FIPS_TO_ABBR } from "./lib.mjs";

/** "Jan 5, 2021" from "2021-01-05" (the site's date format, src/lib/format.ts fmtDate). */
const noteDate = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW = path.join(ROOT, "data/raw/county");
const OUT_COUNTY = path.join(ROOT, "public/data/county");
const OUT_GEO = path.join(ROOT, "public/data/geo");
const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";

const args = new Set(process.argv.slice(2));
const DO_DOWNLOAD = !args.has("--no-download");
const REFRESH = args.has("--refresh");
const ONLY_GEO = args.has("--geo");
const ONLY_RESULTS = args.has("--results");
const ONLY_BY_STATE = args.has("--by-state");

const SRC_AA = "algara-amlani";
const SRC_MEDSL = "medsl-precinct";
const AA_URL = "https://doi.org/10.7910/DVN/DGUMFI";
const SRC_MEDSL_COUNTY_SENATE = "medsl-county-senate";
const MEDSL_COUNTY_SENATE_URL = "https://github.com/MEDSL/2024-elections-official/blob/main/2024-senate-county.csv";
const MEDSL_URL = {
  2016: "https://github.com/MEDSL/official-precinct-returns",
  2022: "https://github.com/MEDSL/2022-elections-official",
  2024: "https://github.com/MEDSL/2024-elections-official",
};

const ABBR_BY_FIPS = FIPS_TO_ABBR; // "01" -> "AL"
const STATE_ABBRS = STATES.map((s) => s[0]);
const lc = (s) => s.toLowerCase();

// ---------------------------------------------------------------------------
// Raw files
// ---------------------------------------------------------------------------

const RAW_FILES = [
  { dir: "aa", name: "pres_elections_release.Rdata", url: "https://dataverse.harvard.edu/api/access/datafile/5028532" },
  { dir: "aa", name: "senate_elections_release.Rdata", url: "https://dataverse.harvard.edu/api/access/datafile/5028534" },
  { dir: "aa", name: "gov_elections_release.Rdata", url: "https://dataverse.harvard.edu/api/access/datafile/5028535" },
  { dir: "aa", name: "manual.pdf", url: "https://dataverse.harvard.edu/api/access/datafile/5028533" },
  ...["president", "senate", "state"].map((o) => ({
    dir: "medsl-2016",
    name: `2016-precinct-${o}.zip`,
    url: `https://raw.githubusercontent.com/MEDSL/official-precinct-returns/master/2016-precinct-${o}/2016-precinct-${o}.zip`,
  })),
  ...STATE_ABBRS.map((s) => ({
    dir: "medsl-2022",
    name: `2022-${lc(s)}-local-precinct-general.zip`,
    url: `https://raw.githubusercontent.com/MEDSL/2022-elections-official/main/individual_states/2022-${lc(s)}-local-precinct-general.zip`,
  })),
  ...STATE_ABBRS.map((s) => ({
    dir: "medsl-2024",
    name: `${lc(s)}24.zip`,
    url: `https://raw.githubusercontent.com/MEDSL/2024-elections-official/main/individual_states/${lc(s)}24.zip`,
  })),
  { dir: "medsl-2024", name: "2024-senate-county.csv", url: "https://raw.githubusercontent.com/MEDSL/2024-elections-official/main/2024-senate-county.csv" },
  { dir: "census", name: "cb_2016_02_sldl_500k.zip", url: "https://www2.census.gov/geo/tiger/GENZ2016/shp/cb_2016_02_sldl_500k.zip" },
  { dir: "census", name: "cb_2023_02_sldl_500k.zip", url: "https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_02_sldl_500k.zip" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, dest) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
      if (res.status === 404) throw Object.assign(new Error(`404 ${url}`), { fatal: true });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest + ".part", buf);
      fs.renameSync(dest + ".part", dest);
      return buf.length;
    } catch (e) {
      if (e.fatal || attempt === 4) throw e;
      const wait = 2000 * 4 ** (attempt - 1);
      console.warn(`  retry ${attempt} in ${wait / 1000}s: ${e.message}`);
      await sleep(wait);
    }
  }
}

async function fetchRaw() {
  let got = 0;
  for (const f of RAW_FILES) {
    const dir = path.join(RAW, f.dir);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, f.name);
    if (!REFRESH && fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
    try {
      const n = await download(f.url, dest);
      got++;
      console.log(`  downloaded ${f.dir}/${f.name} (${(n / 1e6).toFixed(1)} MB)`);
    } catch (e) {
      console.warn(`  could not download ${f.dir}/${f.name}: ${e.message}`);
    }
    await sleep(700); // be polite
  }
  console.log(`raw: ${got} file(s) downloaded into data/raw/county/`);
}

// ---------------------------------------------------------------------------
// Minimal reader for R's XDR serialization (RData v2/v3): data frames of int / double / string / factor / logical.
// ---------------------------------------------------------------------------

function readRData(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  if (!/^RDX[23]\n$/.test(buf.subarray(0, 5).toString("latin1"))) throw new Error("not an RData file");
  if (buf.subarray(5, 7).toString("latin1") !== "X\n") throw new Error("only XDR RData is supported");
  let p = 7;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const int = () => { const v = dv.getInt32(p); p += 4; return v; };
  const dbl = () => { const v = dv.getFloat64(p); p += 8; return v; };
  const version = int(); int(); int();
  if (version === 3) { const n = int(); p += n; } // native encoding name
  const refs = [];
  const NA_INT = -2147483648;
  const len = () => { const n = int(); if (n !== -1) return n; const hi = int(), lo = int(); return hi * 2 ** 32 + lo; };
  const attrsToObj = (pl) => { const o = {}; for (let c = pl; c && c.type === "pairlist"; c = c.cdr) o[c.tag ?? ""] = c.car; return o; };
  function item() {
    const flags = int();
    const type = flags & 0xff, hasAttr = (flags >> 9) & 1, hasTag = (flags >> 10) & 1;
    const withAttr = (a) => { if (hasAttr) a.attrs = attrsToObj(item()); return a; };
    switch (type) {
      case 254: case 252: case 251: return null; // NILVALUE, UNBOUNDVALUE, MISSINGARG
      case 242: case 241: case 253: case 250: return { type: "env" };
      case 255: { let i = flags >> 8; if (i === 0) i = int(); return refs[i - 1]; }
      case 247: { const r = { type: "persist", s: item() }; refs.push(r); return r; }
      case 249: case 248: { int(); const n = int(); const v = []; for (let i = 0; i < n; i++) v.push(item()); const r = { type: "ns", v }; refs.push(r); return r; }
      case 1: { const s = item(); refs.push(s); return s; } // SYMSXP: its name
      case 2: case 3: case 5: case 6: case 17: case 239: case 240: {
        const attr = hasAttr ? item() : null;
        const tag = hasTag ? item() : null;
        const car = item();
        return { type: "pairlist", tag, car, cdr: item(), attr };
      }
      case 4: { const env = { type: "env" }; refs.push(env); int(); item(); item(); item(); item(); return env; }
      case 9: { const n = int(); if (n === -1) return null; const s = buf.subarray(p, p + n).toString("utf8"); p += n; return s; }
      case 10: case 13: { const n = len(); const a = new Array(n); for (let i = 0; i < n; i++) { const v = int(); a[i] = v === NA_INT ? null : v; } return withAttr(a); }
      case 14: { const n = len(); const a = new Array(n); for (let i = 0; i < n; i++) { const v = dbl(); a[i] = Number.isNaN(v) ? null : v; } return withAttr(a); }
      case 15: { const n = len(); p += 16 * n; return withAttr([]); }
      case 16: case 19: case 20: { const n = len(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = item(); return withAttr(a); }
      case 24: { const n = len(); p += n; return withAttr([]); }
      case 238: { // ALTREP
        const info = item(), state = item(), attr = item();
        const cls = info?.car;
        let v;
        if (cls === "compact_intseq" || cls === "compact_realseq") { const [n, start, step] = state; v = Array.from({ length: n }, (_, i) => start + i * step); }
        else if (typeof cls === "string" && cls.startsWith("wrap_")) v = state[0];
        else if (cls === "deferred_string") v = state.car.map(String);
        else throw new Error("unsupported ALTREP class " + cls);
        if (attr) v.attrs = attrsToObj(attr);
        return v;
      }
      default: throw new Error(`unsupported R object type ${type} at byte ${p}`);
    }
  }
  const out = {};
  for (let c = item(); c && c.type === "pairlist"; c = c.cdr) out[c.tag] = c.car;
  return out;
}

/** The first data frame in an RData file as { columns, nrow }; factors become strings. */
function readFrame(file) {
  const objs = readRData(fs.readFileSync(file));
  const df = Object.values(objs).find((v) => Array.isArray(v) && v.attrs?.names && v.attrs?.class?.includes?.("data.frame"));
  if (!df) throw new Error("no data frame in " + file);
  const columns = {};
  df.attrs.names.forEach((nm, i) => {
    let col = df[i];
    const lv = col?.attrs?.levels;
    if (lv) col = col.map((k) => (k == null ? null : lv[k - 1]));
    columns[nm] = col;
  });
  return { columns, nrow: columns[df.attrs.names[0]].length };
}

// ---------------------------------------------------------------------------
// CSV inside zips (streamed: unzipped files reach 500 MB)
// ---------------------------------------------------------------------------

function splitCsvLine(line) {
  if (line.indexOf('"') < 0) return line.split(",");
  const out = [];
  let f = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(f); f = ""; }
    else f += c;
  }
  out.push(f);
  return out;
}

/** Stream CSV rows (objects) from a readable; resolves when done. Handles quoted newlines by joining lines. */
function eachCsvStream(input, onRow) {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    let head = null, pending = "";
    rl.on("line", (line) => {
      if (pending) line = pending + "\n" + line;
      if ((line.match(/"/g)?.length ?? 0) % 2 === 1) { pending = line; return; }
      pending = "";
      if (head === null) { head = splitCsvLine(line.replace(/^﻿/, "")); return; }
      if (!line) return;
      const v = splitCsvLine(line);
      const o = {};
      for (let i = 0; i < head.length; i++) o[head[i]] = v[i];
      onRow(o);
    });
    rl.on("close", resolve);
    input.on("error", reject);
  });
}

function eachZipCsv(file, onRow, filter = (n) => /\.csv$/i.test(n) && !/__MACOSX/.test(n)) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (e) => {
        if (!filter(e.fileName)) return zip.readEntry();
        zip.openReadStream(e, (err2, rs) => {
          if (err2) return reject(err2);
          eachCsvStream(rs, onRow).then(() => zip.readEntry(), reject);
        });
      });
      zip.readEntry();
    });
  });
}

function readZipEntries(file, filter) {
  return new Promise((resolve, reject) => {
    const out = {};
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      zip.on("error", reject);
      zip.on("end", () => resolve(out));
      zip.on("entry", (e) => {
        if (!filter(e.fileName)) return zip.readEntry();
        zip.openReadStream(e, (err2, rs) => {
          if (err2) return reject(err2);
          const chunks = [];
          rs.on("data", (c) => chunks.push(c));
          rs.on("end", () => { out[e.fileName] = Buffer.concat(chunks); zip.readEntry(); });
        });
      });
      zip.readEntry();
    });
  });
}

// ---------------------------------------------------------------------------
// FIPS crosswalk: data FIPS -> us-atlas (Census 2017) FIPS
// ---------------------------------------------------------------------------

const CROSSWALK = {
  "12025": { to: "12086", note: "Dade County was renumbered as Miami-Dade County (12086) in 1997." },
  "46113": { to: "46102", note: "Shannon County, SD was renamed Oglala Lakota County (46102) in 2015; sources keep 46113 until then." },
  "46131": { to: "46071", note: "Washabaugh County, SD merged into Jackson County (46071) in 1983." },
  "51515": { to: "51019", note: "Bedford city, VA became part of Bedford County (51019) in 2013; earlier results are added to the county." },
  "51560": { to: "51005", note: "Clifton Forge city, VA became part of Alleghany County (51005) in 2001; earlier results are added to the county." },
  "51780": { to: "51083", note: "South Boston city, VA became part of Halifax County (51083) in 1995; earlier results are added to the county." },
  "02270": { to: "02158", note: "Wade Hampton Census Area, AK was renamed Kusilvak Census Area (02158) in 2015." },
  "02063": { to: "02261", note: "Chugach Census Area, AK (02063) was split from Valdez-Cordova Census Area in 2019; the 2017 outlines only have Valdez-Cordova (02261), so its votes are shown there." },
  "02066": { to: "02261", note: "Copper River Census Area, AK (02066) was split from Valdez-Cordova Census Area in 2019; the 2017 outlines only have Valdez-Cordova (02261), so its votes are shown there." },
  "36000": { to: "29095", note: "Kansas City, MO reports separately (MEDSL code 36000, Census place 2938000). Its votes are added to Jackson County (29095), although the city also reaches into Clay, Platte and Cass counties." },
  "2938000": { to: "29095", note: "Kansas City, MO (Census place 2938000), added to Jackson County (29095)." },
  "29380": { to: "29095", note: "Kansas City, MO as coded in the MEDSL 2016 precinct files, added to Jackson County (29095)." },
  "23099": { to: "23005", note: "Chebeague Island, ME as coded in the MEDSL 2016 precinct files; it is in Cumberland County (23005)." },
  "36122": { to: "36123", note: "A MEDSL 2016 coding slip for Yates County, NY (36123)." },
};

const CROSSWALK_DOC = {
  generatedAt: null,
  note:
    "County outlines are the Census Bureau 2017 cartographic boundaries (via us-atlas 3). Data FIPS are rewritten with `map` before joining. " +
    "Connecticut: results use the 8 historical counties (09001-09015), which the outlines also use; the 9 planning regions Census adopted in 2022 (09110-09190) are not used because towns would have to be re-aggregated. " +
    "Alaska: elections are reported by state House district, not borough. Results key districts as 029NN (district NN; codes 029xx are unused by real Alaska boroughs) and their outlines are in ak-house-2013.json (2014-2020 elections) and ak-house-2022.json (2022 onward), drawn in the same viewBox as counties-AK.json; Algara & Amlani has no Alaska data. " +
    "Virginia: independent cities are separate county-equivalents (FIPS 51510-51840) in both data and outlines. " +
    "The same `map` is applied to local results (public/data/local, `counties` and `byCounty`), where a code is rewritten only when its target is in the same state as the row. " +
    "Kalawao County, HI (15005) does not administer elections: MEDSL counts its few votes in Maui County (15009); Algara & Amlani lists them separately in some years. " +
    "La Paz, AZ (04012, created 1983), Cibola, NM (35006, 1981) and Broomfield, CO (08014, 2001) have outlines but no data before they existed.",
  map: Object.fromEntries(Object.entries(CROSSWALK).map(([k, v]) => [k, v.to])),
  notes: Object.fromEntries(Object.entries(CROSSWALK).map(([k, v]) => [k, v.note])),
  noElections: { "15005": "15009" },
  alaskaDistrictCode: "029NN = Alaska state House district NN",
};

const xw = (fips) => CROSSWALK[fips]?.to ?? fips;

// ---------------------------------------------------------------------------
// Party classification (kept in step with scripts/build-data.mjs)
// ---------------------------------------------------------------------------

/** Rows that are not votes for anyone (blank, void, over/under votes) and ballot or turnout counters some states put in
 *  the candidate column (NY "PUBLIC COUNTER", "AFFIDAVIT"; MI/OR "CAST VOTES"; NJ "CONTEST TOTAL"). */
const NON_VOTE =
  /^(BLANK|VOID|OVER ?VOTES?|UNDER ?VOTES?|EXHAUSTED|SPOILED|TOTAL|BLANKS|NOT DESIGNATED|REGISTERED|BALLOTS|CAST VOTES|VOTES CAST|CONTEST TOTAL|TIMES (CAST|COUNTED|BLANK|OVER)|NO VOTE|NONE OF THE ABOVE$|REJECTED|INVALID|UNQUALIFIED|UNRESOLVED|PUBLIC COUNTER|ABSENTEE|AFFIDAVIT|FEDERAL$|SPECIAL VOTES|MANUALLY COUNTED|EMERGENCY|MILITARY|PROVISIONAL)/;
const NAME_OVERRIDES = [
  [/HARRIS, KAMALA|KAMALA D\.? HARRIS/, "D"], [/TRUMP, DONALD|DONALD J\.? TRUMP/, "R"], [/KENNEDY, ROBERT F|ROBERT F\.? KENNEDY/, "I"],
  [/ROGER F\.? WICKER/, "R"], [/TY PINKINS/, "D"], [/JACKY S\.? ROSEN/, "D"], [/^SAM BROWN$/, "R"],
  [/CYNTHIA M\.? LUMMIS/, "R"], [/MERAV BEN DAVID/, "D"],
  [/MURKOWSKI/, "R"], [/TSHIBAKA/, "R"], [/CHESBRO/, "D"], [/KELLEY, BUZZ|BUZZ KELLEY/, "R"],
];
const PARTY_LABELS = new Map([
  ["DFL", "D"], ["DEMOCRATIC-FARMER-LABOR", "D"], ["DEMOCRATIC-FARM-LABOR", "D"],
  ["GOP", "R"], ["INDEPENDENT-REPUBLICAN", "R"], ["RE", "R"],
  ["CONNECTICUT FOR LIEBERMAN", "I"], ["BY PETITION", "I"], ["RICK BECKER", "I"],
]);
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

function bucketParty(partyRaw, candidateRaw, simplifiedRaw) {
  const p = String(partyRaw || "").toUpperCase().trim();
  const c = String(candidateRaw || "").toUpperCase().trim();
  const s = String(simplifiedRaw || "").toUpperCase().trim();
  if (p !== "" && p !== "NA") { const b = bucketDetailed(p); if (b) return b; }
  if (SIMPLIFIED[s]) return SIMPLIFIED[s];
  for (const [re, bucket] of NAME_OVERRIDES) if (re.test(c)) return bucket;
  return "O";
}

const WRITE_IN = /^(WRITE[- ]?INS?( VOTES| TOTALS?)?|SCATTER(ING|ED)?|ALL OTHERS?|OTHERS?|MISC(ELLANEOUS)?)$/i;
const isNonVote = (cand) => NON_VOTE.test(String(cand || "").toUpperCase().trim());
const normName = (n) => String(n || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const SUFFIX_RE = /^(JR|SR|II|III|IV)$/;

function titleCase(name) {
  let s = String(name || "").trim().replace(/\s+/g, " ");
  const m = s.match(/^([^,]+),\s*(.+)$/);
  if (m && !/\//.test(s)) {
    let first = m[2].trim(), suffix = "";
    const trail = first.match(/^(.*?)[\s,]+(JR\.?|SR\.?|II|III|IV)$/i);
    if (/^(JR\.?|SR\.?|II|III|IV)$/i.test(first)) s = `${m[1]} ${first}`;
    else {
      if (trail) [, first, suffix] = trail;
      s = `${first} ${m[1]}${suffix ? ` ${suffix}` : ""}`;
    }
  }
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s; // already mixed case
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase())
    .replace(/\bMc([a-z])/g, (_, ch) => `Mc${ch.toUpperCase()}`)
    .replace(/\b(Ii|Iii|Iv)$/, (w) => w.toUpperCase())
    .replace(/\b(Jr|Sr)\b\.?/g, (_, w) => `${w}.`);
}

/** Last name token used to match county candidates to the statewide candidate list. */
function lastName(n) {
  const s = String(n || "");
  const ticket = s.split(/\s+(?:&|AND)\s+|\s*\/\s*/i)[0]; // "Doug Burgum & Brent Sanford" -> "Doug Burgum"
  const base = /,/.test(ticket) ? ticket.split(",")[0] : ticket; // "BURGUM, DOUG" -> "BURGUM"
  const toks = normName(base).split(" ").filter((t) => t && !SUFFIX_RE.test(t));
  return toks[toks.length - 1] || "";
}

// ---------------------------------------------------------------------------
// Statewide reference totals (src/data/elections.json) for validation and display names
// ---------------------------------------------------------------------------

const ELECTIONS = JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/elections.json"), "utf8"));

function stateContest(office, year, st, special) {
  const c = ELECTIONS.states_data?.[st]?.[String(year)];
  if (!c) return null;
  if (office === "president") return c.president ?? null;
  if (office === "governor") return c.governor ?? null;
  if (office === "senate") return (c.senate ?? []).find((s) => !!s.special === !!special) ?? null;
  return null;
}

/** Second reference: the candidate-level contests in public/data/races/XX.json (written by scripts/build-races.mjs), when
 *  present. Returns the general and runoff stages as { id, stage, date, total, parties: { D, R } }. Used only to explain a
 *  difference from elections.json (whose statewide summary sometimes leaves out candidates, fusion lines or counties). */
const racesCache = new Map();
function raceFileRefs(office, year, st, kind) {
  if (!racesCache.has(st)) {
    let v = null;
    try { v = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/races", `${st}.json`), "utf8")); } catch { /* not built yet */ }
    racesCache.set(st, v);
  }
  const f = racesCache.get(st);
  if (!f?.races) return [];
  const base = `${year}-${st}-${office}${kind === "special" ? "-special" : ""}`;
  return f.races
    .filter((r) => (r.id === base || r.id === `${base}-runoff`) && r.total)
    .map((r) => {
      let D = 0, R = 0;
      for (const c of r.cands) { if (c.party === "D") D += c.votes ?? 0; else if (c.party === "R") R += c.votes ?? 0; }
      return { id: r.id, stage: r.stage, date: r.date, total: r.total, parties: { D, R } };
    });
}

/** County outlines by state (us-atlas), for "no figures for ..." notes. */
let COUNTY_NAMES = null;
function countyNames() {
  if (COUNTY_NAMES) return COUNTY_NAMES;
  const topo = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/us-atlas/counties-albers-10m.json"), "utf8"));
  COUNTY_NAMES = {};
  for (const g of topo.objects.counties.geometries) {
    const st = ABBR_BY_FIPS[g.id.slice(0, 2)];
    if (st) (COUNTY_NAMES[st] ??= {})[g.id] = CITY_FIPS(g.id) ? `${g.properties.name} city` : g.properties.name;
  }
  return COUNTY_NAMES;
}
/** First election year each outline can have data (counties created after 1976); Kalawao (15005) holds no elections. */
const COUNTY_FROM = { "04012": 1984, "35006": 1982, "08014": 2002 };
const listNames = (a) => (a.length <= 2 ? a.join(" and ") : a.length <= 6 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : `${a.slice(0, 5).join(", ")} and ${a.length - 5} more`);

/** Map a county candidate name to the statewide candidate (display name and party) by last name. */
function matchStatewide(contest, rawName) {
  if (!contest?.top) return null;
  const ln = lastName(rawName);
  if (!ln) return null;
  const hits = contest.top.filter(([n]) => lastName(n) === ln);
  if (hits.length === 1) return { name: hits[0][0], party: hits[0][1] };
  if (hits.length > 1) {
    const fi = normName(rawName)[0];
    const h2 = hits.filter(([n]) => normName(n)[0] === fi);
    if (h2.length === 1) return { name: h2[0][0], party: h2[0][1] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Race accumulator: state -> { regular, special } -> fips -> candidates
// ---------------------------------------------------------------------------

/** One contest's county tallies: fips -> Map(candKey -> { name, party, votes }). */
class Tally {
  constructor() { this.counties = new Map(); this.unassigned = new Map(); }
  add(fips, candKey, name, party, votes, labels) {
    const tgt = fips ? (this.counties.get(fips) ?? this.counties.set(fips, new Map()).get(fips)) : this.unassigned;
    const c = tgt.get(candKey);
    if (c) {
      c.votes += votes;
      if (labels) for (const l of labels) c.labels.add(l);
      // Fusion: a candidate with any D or R line is credited to that party; otherwise keep the first non-O party.
      if ((party === "D" || party === "R") && c.party !== "D" && c.party !== "R") c.party = party;
      else if (c.party === "O" && party !== "O") c.party = party;
    } else tgt.set(candKey, { name, party, votes, labels: new Set(labels ?? []) });
  }
}

/** A county row from candidate tallies, in the CountyRow shape. */
function rowFromCands(cands, { names = true } = {}) {
  const list = [...cands.values()].filter((c) => c.votes > 0).sort((a, b) => b.votes - a.votes);
  let D = 0, R = 0, total = 0;
  for (const c of list) { total += c.votes; if (c.party === "D") D += c.votes; else if (c.party === "R") R += c.votes; }
  const row = { D, R, total };
  if (total - D - R > 0) row.O = total - D - R;
  if (list.length && (list.length < 2 || list[0].votes > list[1].votes)) row.w = list[0].party;
  if (names && list.length) {
    row.c = list.filter((c, i) => i < 3 || c.votes >= total * 0.05).slice(0, 5).map((c) => [c.name, c.party, c.votes]);
  }
  return row;
}

// ---------------------------------------------------------------------------
// Algara & Amlani
// ---------------------------------------------------------------------------

/** Returns office -> year -> state -> { regular?: rows, special?: rows, ids } where rows: fips -> row. */
function loadAA() {
  const files = { president: "pres_elections_release.Rdata", senate: "senate_elections_release.Rdata", governor: "gov_elections_release.Rdata" };
  const out = {};
  for (const [office, file] of Object.entries(files)) {
    const f = path.join(RAW, "aa", file);
    if (!fs.existsSync(f)) { console.warn(`  missing ${f}`); continue; }
    const { columns: c, nrow } = readFrame(f);
    const res = (out[office] = {});
    const dupes = new Set();
    for (let i = 0; i < nrow; i++) {
      const year = c.election_year[i];
      if (year < 1976) continue;
      const st = c.state[i];
      const special = c.election_type[i] === "S";
      const id = c.election_id ? c.election_id[i] : `${year} ${st}`;
      const yr = (res[year] ??= {});
      const s = (yr[st] ??= {});
      const kind = special ? "special" : "regular";
      if (s[kind + "Id"] && s[kind + "Id"] !== id) { dupes.add(`${office} ${id} vs ${s[kind + "Id"]}`); continue; }
      s[kind + "Id"] = id;
      const rows = (s[kind] ??= new Map());
      const fips = xw(String(c.fips[i]).padStart(5, "0"));
      const D = c.democratic_raw_votes[i] ?? 0, R = c.republican_raw_votes[i] ?? 0;
      let total = c.raw_county_vote_totals[i];
      if (total == null) total = D + R;
      const dn = c.dem_nominee[i], rn = c.rep_nominee[i];
      const prev = rows.get(fips);
      if (prev) { prev.D += D; prev.R += R; prev.total += total; prev.merged = true; }
      else rows.set(fips, { D, R, total, dn: dn && D ? dn : null, rn: rn && R ? rn : null });
    }
    if (dupes.size) console.warn(`  A&A: skipped second race of the same kind: ${[...dupes].slice(0, 8).join("; ")}`);
  }
  return out;
}

function aaRow(r, contest) {
  const total = Math.max(r.total, r.D + r.R);
  // Nominees are matched to the statewide candidate list, which fixes the party where the source files an independent
  // or a second Democrat under its "Democratic"/"Republican" columns (Angus King, CA 2018's de Leon).
  const cands = [];
  for (const [raw, party, votes] of [[r.dn, "D", r.D], [r.rn, "R", r.R]]) {
    if (!votes) continue;
    const hit = raw ? matchStatewide(contest, raw) : null;
    cands.push({ name: raw ? hit?.name ?? titleCase(raw) : null, party: hit?.party ?? party, votes });
  }
  let D = 0, R = 0;
  for (const c of cands) { if (c.party === "D") D += c.votes; else if (c.party === "R") R += c.votes; }
  const row = { D, R, total };
  if (total - D - R > 0) row.O = total - D - R;
  cands.sort((a, b) => b.votes - a.votes);
  const named = cands.reduce((a, c) => a + c.votes, 0);
  if (cands.length && cands[0].votes > (cands[1]?.votes ?? 0) && cands[0].votes > total - named) row.w = cands[0].party;
  const c = cands.filter((x) => x.name).map((x) => [x.name, x.party, x.votes]);
  if (c.length) row.c = c;
  return row;
}

/**
 * Algara & Amlani county totals sometimes disagree with the statewide total while the Democratic and Republican votes
 * match. Repairs, in order:
 *  1. one county holds the whole excess (St. Louis County, MO lists about twice its real total in every year): take the
 *     excess off that county's other-candidate votes;
 *  2. the source omits most minor-candidate votes (scale factor above 2): spread the statewide other-candidate votes in
 *     proportion to each county's D+R;
 *  3. otherwise scale each county's other-candidate votes to the statewide figure.
 * Apart from case 1, no repair when the statewide data itself has (almost) no minor-candidate votes, since it is then
 * the reference that is incomplete. Returns a description of what was done, or null.
 */
function repairOther(rows, contest) {
  const list = Object.values(rows);
  const sum = sumRows(list);
  const target = contest.total - sum.D - sum.R;
  const have = sum.total - sum.D - sum.R;
  const setO = (r, O) => {
    r.O = Math.max(0, Math.round(O));
    r.total = r.D + r.R + r.O;
    if (!r.O) delete r.O;
    const top = r.c?.[0];
    if (top && top[2] > (r.c[1]?.[2] ?? 0) && top[2] > r.total - r.c.reduce((a, x) => a + x[2], 0)) r.w = top[1];
  };
  const excess = have - target;
  if (excess > 0) {
    const [fips, top] = Object.entries(rows).sort((a, b) => (b[1].O ?? 0) - (a[1].O ?? 0))[0];
    if ((top.O ?? 0) >= excess && (top.O ?? 0) / top.total > 0.3) {
      setO(top, top.O - excess);
      return `the total for county ${fips} was ${excess.toLocaleString("en-US")} votes too high (more than every minor candidate in the state received), so the excess was removed from its other-candidate votes`;
    }
  }
  if (target <= Math.max(0, have) * 0.05) return null;
  const k = have > 0 ? target / have : Infinity;
  if (k > 2) {
    const dr = sum.D + sum.R;
    for (const r of list) setO(r, (target * (r.D + r.R)) / dr);
    return `the source omits most minor-candidate votes, so the statewide other-candidate total was spread across counties in proportion to their Democratic and Republican votes (an estimate)`;
  }
  for (const r of list) if (r.O) setO(r, r.O * k);
  return `each county's other-candidate votes were scaled by ${k.toFixed(3)} to match the statewide total (an estimate; the source's totals appear to include blank ballots or to omit some candidates)`;
}

// ---------------------------------------------------------------------------
// MEDSL precincts
// ---------------------------------------------------------------------------

/**
 * Office of a MEDSL row, or null. Returns { office, special }.
 * 2016 labels: "US President", "US Senate", "Governor"; 2022/2024: "US PRESIDENT", "US SENATE", "US SENATE PARTIAL",
 * "US SENATE - 2 YEAR TERM", "GOVERNOR", "GOVERNOR AND LIEUTENANT GOVERNOR".
 */
function officeOf(o) {
  const off = String(o.office || "").toUpperCase().trim();
  const special = /^TRUE$/i.test(o.special);
  if (off === "US PRESIDENT") return { office: "president", special: false };
  if (/^US SENATE\b/.test(off) || off === "UNITED STATES SENATOR") return { office: "senate", special: special || /PARTIAL|UNEXPIRED|2 YEAR/.test(off) };
  if (/^GOVERNOR( (AND|&) (LIEUTENANT|LT\.?) GOVERNOR)?$/.test(off)) return { office: "governor", special };
  return null;
}

/**
 * Sum one MEDSL year to counties. Returns { races: office -> state -> { regular?: Tally, special?: Tally },
 * straight: state -> fips -> party -> votes, info }.
 */
async function loadMedslYear(year) {
  const races = {};
  const straight = {}; // 2016 straight-party rows (AL, IN, KY, SC)
  const info = { suppressed: {}, unassignedRows: {}, files: [] };
  const fipsByName = {}; // `${st}|${county or jurisdiction name}` -> fips, learned from rows that have one
  // Per precinct mode handling: if a precinct has a TOTAL row for the race, use only TOTAL rows there.
  const pre = new Map(); // key -> { total: Map, modes: Map, meta }

  const files = [];
  if (year === 2016) for (const o of ["president", "senate", "state"]) files.push(path.join(RAW, "medsl-2016", `2016-precinct-${o}.zip`));
  if (year === 2022) for (const s of STATE_ABBRS) files.push(path.join(RAW, "medsl-2022", `2022-${lc(s)}-local-precinct-general.zip`));
  if (year === 2024) for (const s of STATE_ABBRS) files.push(path.join(RAW, "medsl-2024", `${lc(s)}24.zip`));

  const seen2016 = new Set(); // 2016: the three files repeat the straight-party rows; count each once

  for (const file of files) {
    if (!fs.existsSync(file)) { console.warn(`  missing ${path.relative(ROOT, file)}`); continue; }
    info.files.push(path.basename(file));
    const fileTag = path.basename(file);
    await eachZipCsv(
      file,
      (o) => {
        const stage = String(o.stage || "").toUpperCase();
        if (stage !== "GEN") return;
        const st = o.state_po || o.state_postal;
        if (!st || !ABBR_BY_FIPS[String(o.state_fips).padStart(2, "0")]) return;
        const offU = String(o.office || "").toUpperCase();
        const isStraight = year === 2016 && /^STRAIGHT (PARTY|TICKET)$/.test(offU);
        const off = isStraight ? null : officeOf(o);
        if (!off && !isStraight) return;
        if (isStraight && !fileTag.includes("president")) return; // identical copies in the other two files

        const fips = resolveFips(o, st, year, fipsByName);
        const precinctKey = `${o.jurisdiction_name ?? o.jurisdiction}|${o.precinct}|${o.county_name}`;
        const raceKey = isStraight ? `${st}|straight` : `${st}|${off.office}|${off.special ? "S" : "R"}`;
        const mode = String(o.mode || "").toUpperCase().trim();
        let votes = o.votes;
        if (votes === "*") { info.suppressed[st] = (info.suppressed[st] ?? 0) + 1; votes = 0; }
        votes = Number(votes);
        if (!Number.isFinite(votes)) votes = 0;
        const cand = String(o.candidate || "").trim();
        if (!isStraight && (isNonVote(cand) || cand === "")) return;
        // Generic write-in and scattering lines go to Other even when the file gives them a party label (WY 2022 lists
        // "WRITE-IN" as Independent).
        const party = isStraight
          ? bucketParty(o.party, "", "")
          : WRITE_IN.test(cand) ? "O" : bucketParty(o.party_detailed ?? o.party, cand, o.party_simplified);
        const key = `${raceKey}#${fips ?? ""}#${precinctKey}`;
        let p = pre.get(key);
        if (!p) pre.set(key, (p = { st, raceKey, fips, precinct: String(o.precinct ?? "").trim(), modeSet: new Set(), total: new Map(), modes: new Map() }));
        p.modeSet.add(mode);
        const tgt = mode === "TOTAL" ? p.total : p.modes;
        const label = String(o.party_detailed ?? o.party ?? "").toUpperCase().trim();
        const ck = isStraight ? label || party : normName(cand) || `__${party}`;
        const c = tgt.get(ck);
        if (c) {
          c.votes += votes;
          if ((party === "D" || party === "R") && c.party !== "D" && c.party !== "R") c.party = party;
          else if (c.party === "O" && party !== "O") c.party = party;
          if (label) c.labels.add(label);
        } else tgt.set(ck, { name: cand, party, votes, labels: new Set(label ? [label] : []) });
        if (!fips) info.unassignedRows[st] = (info.unassignedRows[st] ?? 0) + 1;
      },
      year === 2016 ? (n) => /2016-precinct-.*\.csv$/.test(n) && !/__MACOSX/.test(n) : undefined,
    );
    void seen2016;
  }

  /** Per candidate in a precinct: the TOTAL row when there is one, else the sum of the vote-mode rows (CA 2016 lists
   *  write-ins as TOTAL and everyone else by mode in the same precinct). */
  function pick(p) {
    if (!p.total.size) return p.modes;
    if (!p.modes.size) return p.total;
    const m = new Map(p.total);
    for (const [k, c] of p.modes) if (!m.has(k)) m.set(k, c);
    return m;
  }
  // Aggregate rows mixed in with precincts: "COUNTY TOTAL" precincts (ID, NJ 2022/2024) and, in NJ 2024, municipal
  // totals next to their election districts ("Cliffside Park" beside "Cliffside Park ED 1", per the MEDSL readme).
  const groups = new Map();
  for (const p of pre.values()) {
    const g = `${p.raceKey}#${p.fips}`;
    (groups.get(g) ?? groups.set(g, []).get(g)).push(p);
  }
  const TOTAL_PRECINCT = /^(COUNTY TOTALS?|TOTALS?|GRAND TOTAL|COUNTY ?WIDE TOTAL)$/i;
  const sumOf = (list) => list.reduce((s, p) => s + [...pick(p).values()].reduce((a, c) => a + c.votes, 0), 0);
  const overlaps = (a, b) => { const ma = new Set(a.flatMap((p) => [...p.modeSet])); return b.some((p) => [...p.modeSet].some((m) => ma.has(m))); };
  /** parent duplicates children when it has the same modes and about the same votes; it replaces them when larger. */
  function resolve(parents, children) {
    if (!overlaps(parents, children)) return; // complementary modes (MD 2016 "Total" rows hold early/absentee votes)
    const a = sumOf(parents), r = sumOf(children);
    const drop = a > r * 1.02 ? children : parents;
    for (const p of drop) p.dropped = true;
    info.aggregatesDropped = (info.aggregatesDropped ?? 0) + drop.length;
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const tot = list.filter((p) => TOTAL_PRECINCT.test(p.precinct));
    const rest = list.filter((p) => !TOTAL_PRECINCT.test(p.precinct));
    if (tot.length && rest.length) resolve(tot, rest);
    if (year === 2024 && list[0].st === "NJ") {
      const live = list.filter((p) => !p.dropped && p.precinct);
      for (const p of live) {
        const n = p.precinct.toUpperCase();
        const kids = live.filter((m) => m !== p && !m.dropped && m.precinct.toUpperCase().startsWith(n + " ") && /\d|PROVISIONAL|MAIL/i.test(m.precinct.slice(n.length)));
        if (kids.length && !p.dropped) resolve([p], kids);
      }
    }
  }

  for (const p of pre.values()) {
    if (p.dropped) continue;
    const use = pick(p);
    if (p.raceKey.endsWith("|straight")) {
      const s = (straight[p.st] ??= {});
      const f = (s[p.fips ?? ""] ??= {});
      for (const [party, c] of use) f[party] = (f[party] ?? 0) + c.votes;
      continue;
    }
    const [st, office, kind] = p.raceKey.split("|");
    const r = ((races[office] ??= {})[st] ??= {});
    const t = (r[kind === "S" ? "special" : "regular"] ??= new Tally());
    for (const [ck, c] of use) t.add(p.fips, ck, c.name, c.party, c.votes, c.labels);
  }
  return { races, straight, info };
}

/**
 * MEDSL's own county file for the 2024 Senate races (GitHub, no guestbook). Its state totals match the certified results
 * where the precinct files fall short (Indiana double counts, Mercer County NJ without early votes, Maine), so it is
 * preferred for senate-2024. Kansas City, MO is coded 29105 (Laclede County's FIPS) there with county_name "KANSAS CITY";
 * it is moved to Jackson County like everywhere else. Returns state -> { regular?: Tally, special?: Tally } or null.
 */
async function loadSenateCounty2024() {
  const f = path.join(RAW, "medsl-2024", "2024-senate-county.csv");
  if (!fs.existsSync(f)) return null;
  const races = {};
  await eachCsvStream(fs.createReadStream(f), (o) => {
    if (String(o.stage).toUpperCase() !== "GEN") return;
    const st = o.state_po;
    if (!st || st === "AK" || !STATE_ABBRS.includes(st)) return;
    const cand = String(o.candidate || "").trim();
    if (!cand || isNonVote(cand)) return;
    let fips = String(o.county_fips || "").trim();
    const cn = String(o.county_name || "").toUpperCase().trim();
    if (st === "MO" && cn === "KANSAS CITY") fips = "29095";
    else if (/^\d{1,5}$/.test(fips)) {
      fips = xw(fips.padStart(5, "0"));
      if (ABBR_BY_FIPS[fips.slice(0, 2)] !== st || fips.endsWith("000")) fips = "";
    } else fips = "";
    const party = WRITE_IN.test(cand) ? "O" : bucketParty(o.party_detailed, cand, o.party_simplified);
    const label = String(o.party_detailed || "").toUpperCase().trim();
    const t = ((races[st] ??= {})[/^TRUE$/i.test(o.special) ? "special" : "regular"] ??= new Tally());
    t.add(fips || null, normName(cand) || `__${party}`, cand, party, Number(o.votes) || 0, label && label !== "NA" ? [label] : []);
  });
  return races;
}

const AK_DISTRICT = (name) => {
  const m = String(name || "").match(/DISTRICT\s*0*(\d{1,2})\b/i);
  return m ? `029${m[1].padStart(2, "0")}` : null;
};

/** New Hampshire's 13 cities report without a county code in the 2016 files. */
const NH_CITIES = {
  BERLIN: "33007", CLAREMONT: "33019", CONCORD: "33013", DOVER: "33017", FRANKLIN: "33013", KEENE: "33005", LACONIA: "33001",
  LEBANON: "33009", MANCHESTER: "33011", NASHUA: "33011", PORTSMOUTH: "33015", ROCHESTER: "33017", SOMERSWORTH: "33017",
};

function resolveFips(o, st, year, fipsByName) {
  if (st === "AK") return AK_DISTRICT(o.jurisdiction_name ?? o.jurisdiction);
  let f = String(o.county_fips ?? "").trim();
  if (f === "NA") f = "";
  if (/^\d+$/.test(f)) {
    if (f === "36000" || f === "2938000") f = "29095"; // Kansas City, MO -> Jackson County
    else if (f.length <= 5) f = f.padStart(5, "0");
    else if (f.length === 10) f = f.slice(0, 5); // county subdivision codes (WI town FIPS)
    else if (f.length === 7) f = ""; // place codes
    f = xw(f);
    if (f && (ABBR_BY_FIPS[f.slice(0, 2)] !== st || f.endsWith("000"))) f = ""; // other state, or a statewide pseudo-county (ME 23000)
  } else f = "";
  const cn = String(o.county_name ?? "").toUpperCase().trim();
  const jn = String(o.jurisdiction_name ?? o.jurisdiction ?? "").toUpperCase().trim();
  if (f) {
    if (cn && cn !== "NA") fipsByName[`${st}|${cn}`] = f;
    if (jn && jn !== "NA") fipsByName[`${st}|${jn}`] ??= f;
    return f;
  }
  return fipsByName[`${st}|${cn}`] ?? fipsByName[`${st}|${jn}`] ?? (st === "NH" ? NH_CITIES[jn.replace(/ (CITY|WARD.*)$/, "")] : null) ?? null;
}

/** Straight-party votes (2016) added to the candidate of the same party in each county. */
function addStraight(tally, straightByFips) {
  const t = new Tally();
  for (const [fips, cands] of tally.counties) {
    const sp = straightByFips[fips] ?? {};
    const m = new Map([...cands].map(([k, c]) => [k, { ...c, labels: c.labels }]));
    for (const [label, v] of Object.entries(sp)) {
      // The candidate on that party's line (fusion lines included), else the party bucket's leading candidate.
      let hit = [...m.values()].find((c) => c.labels?.has(label));
      if (!hit) {
        const bucket = bucketParty(label, "", "");
        if (bucket !== "O" && bucket !== "I") hit = [...m.values()].filter((c) => c.party === bucket).sort((a, b) => b.votes - a.votes)[0];
      }
      if (hit) hit.votes += v;
    }
    t.counties.set(fips, m);
  }
  t.unassigned = tally.unassigned;
  return t;
}

/**
 * public/data/county/by-state/<office>/XX.json (CountyStateFile in src/lib/datafiles.ts), split from the national
 * <office>-<YYYY>.json files: a county page needs one state's rows for every year, not every county in the country
 * (about 75 KB gzip per national file, 17 to 34 files per tab). Same rows, notes and sources as the national files.
 */
function writeByState() {
  const FIPS_ST = Object.fromEntries(STATES.map((s) => [String(s[2]).padStart(2, "0"), s[0]]));
  const files = fs.readdirSync(OUT_COUNTY).filter((f) => /^(president|senate|governor|house)-\d{4}\.json$/.test(f)).sort();
  const out = new Map(); // office|ST -> CountyStateFile
  let newest = "";
  for (const f of files) {
    const doc = JSON.parse(fs.readFileSync(path.join(OUT_COUNTY, f), "utf8"));
    if (doc.generatedAt && doc.generatedAt > newest) newest = doc.generatedAt;
    const byState = new Map();
    const take = (field) => {
      for (const [fips, row] of Object.entries(doc[field] ?? {})) {
        const st = FIPS_ST[fips.slice(0, 2)];
        if (!st) continue;
        const y = byState.get(st) || byState.set(st, {}).get(st);
        (y[field] ||= {})[fips] = row;
      }
    };
    take("rows");
    take("specialRows");
    for (const st of Object.keys(doc.unassigned ?? {})) (byState.get(st) || byState.set(st, {}).get(st)).unassigned = doc.unassigned[st];
    // per-state notes and sources travel too, also for a state with no county rows that year (the note says why)
    for (const st of Object.keys(doc.states ?? {})) (byState.get(st) || byState.set(st, {}).get(st)).meta = doc.states[st];
    for (const [st, part] of byState) {
      const k = `${doc.office}|${st}`;
      const file = out.get(k) || out.set(k, { office: doc.office, state: st, generatedAt: null, years: {} }).get(k);
      const y = { src: doc.src, rows: part.rows ?? {} };
      if (doc.url) y.url = doc.url;
      if (doc.note) y.note = doc.note;
      if (doc.generatedAt) y.generatedAt = doc.generatedAt;
      if (part.meta) y.meta = part.meta;
      if (part.specialRows) y.specialRows = part.specialRows;
      if (part.unassigned) y.unassigned = part.unassigned;
      file.years[String(doc.year)] = y;
    }
  }
  const dir = path.join(OUT_COUNTY, "by-state");
  const keep = new Set();
  let bytes = 0, largest = ["", 0];
  for (const [, file] of out) {
    file.generatedAt = newest || new Date().toISOString();
    const rel = path.join(file.office, `${file.state}.json`);
    keep.add(rel);
    fs.mkdirSync(path.join(dir, file.office), { recursive: true });
    const json = JSON.stringify(file);
    fs.writeFileSync(path.join(dir, rel), json);
    bytes += json.length;
    if (json.length > largest[1]) largest = [rel, json.length];
  }
  if (fs.existsSync(dir)) for (const o of fs.readdirSync(dir)) {
    const od = path.join(dir, o);
    if (!fs.statSync(od).isDirectory()) continue;
    for (const f of fs.readdirSync(od)) if (!keep.has(path.join(o, f))) fs.unlinkSync(path.join(od, f));
  }
  console.log(`by-state: wrote ${out.size} files to public/data/county/by-state/ (${(bytes / 1e6).toFixed(2)} MB; largest ${largest[0]} ${(largest[1] / 1024).toFixed(0)} KB)`);
}
// ---------------------------------------------------------------------------

function sumRows(rows) {
  const s = { D: 0, R: 0, total: 0 };
  for (const r of rows) { s.D += r.D; s.R += r.R; s.total += r.total; }
  return s;
}
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);

function compare(sum, contest) {
  if (!contest) return null;
  return { D: pct(sum.D, contest.parties?.D ?? 0), R: pct(sum.R, contest.parties?.R ?? 0), total: pct(sum.total, contest.total) };
}
const worst = (d) => (d ? Math.max(...[d.D, d.R, d.total].filter((x) => x != null).map(Math.abs), 0) : 0);

// ---------------------------------------------------------------------------
// Results build
// ---------------------------------------------------------------------------

/** Known problems in the source files, from the MEDSL readmes and our checks (year|state -> note). */
const KNOWN = {
  "2024|LA": "Louisiana reports early votes only parish-wide, so the MEDSL precinct file (and these county figures) leaves them out: roughly half of all votes are missing, and the margins lean toward election-day voters.",
  "2024|IN": "MEDSL warns that Indiana's 2024 county sources are incomplete and that some fold straight-party votes into candidate totals; a few counties are double-counted or short.",
  "2022|IN": "Many Indiana counties publish no precinct results; the MEDSL 2022 file covers only part of the state.",
  "2016|DE": "The MEDSL 2016 precinct file places some precincts in the wrong county (Kent vs New Castle); the state total is right.",
  "2024|ND": "Two counties are missing from the MEDSL 2024 governor rows.",
};

const AK_NOTE = (plan) => `Alaska reports by state House district, not borough: keys 029NN are House districts (${plan} plan), outlines in data/geo/ak-house-${plan}.json.`;

async function buildResults() {
  console.log("results: reading Algara & Amlani (RData)...");
  const aa = loadAA();
  const medsl = {};
  for (const y of [2016, 2022, 2024]) {
    console.log(`results: summing MEDSL ${y} precincts to counties...`);
    const t0 = Date.now();
    medsl[y] = await loadMedslYear(y);
    console.log(`  ${y}: ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }

  // Senate 2024: MEDSL's county file replaces the precinct sums state by state (a special race only in the precinct files,
  // California's partial term, is kept from them).
  const senateCounty24 = new Set();
  const sc24 = await loadSenateCounty2024();
  if (sc24) {
    const cur = (medsl[2024].races.senate ??= {});
    const kept = [];
    for (const [st, r] of Object.entries(sc24)) {
      // Keep the precinct sums where the county file has fewer counties (it folds Richmond city into Richmond County
      // and Roanoke city into Roanoke County, VA).
      const nPre = cur[st]?.regular?.counties.size ?? 0, nCty = r.regular?.counties.size ?? 0;
      if (nCty < nPre) { kept.push(`${st} (${nCty} vs ${nPre} counties)`); continue; }
      cur[st] = { ...cur[st], ...r };
      senateCounty24.add(st);
    }
    console.log(`  senate 2024: MEDSL county file used for ${senateCounty24.size} states; precinct sums kept for ${kept.join(", ") || "none"}`);
  }

  fs.mkdirSync(OUT_COUNTY, { recursive: true });

  const report = [];
  const written = [];
  const offices = ["president", "senate", "governor"];
  const years = new Set();
  for (const o of offices) for (const y of Object.keys(aa[o] ?? {})) years.add(+y);
  for (const y of [2016, 2022, 2024]) years.add(y);

  for (const office of offices) {
    for (const year of [...years].sort()) {
      if (office === "president" && year % 4 !== 0) continue;
      const useMedsl = year === 2016 || year === 2022 || year === 2024;
      const aaYear = aa[office]?.[year];
      if (!useMedsl && !aaYear) continue;
      const countyFile = office === "senate" && year === 2024 && senateCounty24.size > 0;
      const file = countyFile
        ? { office, year, src: SRC_MEDSL_COUNTY_SENATE, url: MEDSL_COUNTY_SENATE_URL, generatedAt: new Date().toISOString(), rows: {} }
        : { office, year, src: useMedsl ? SRC_MEDSL : SRC_AA, url: useMedsl ? MEDSL_URL[year] : AA_URL, generatedAt: new Date().toISOString(), rows: {} };
      const states = {};
      const specialRows = {};
      const unassigned = {};
      const stList = new Set();
      if (useMedsl) for (const st of Object.keys(medsl[year].races[office] ?? {})) stList.add(st);
      if (aaYear) for (const st of Object.keys(aaYear)) stList.add(st);

      for (const st of [...stList].sort()) {
        const meta = {};
        const viaCountyFile = countyFile && senateCounty24.has(st);
        const m = useMedsl ? medsl[year].races[office]?.[st] : null;
        const a = aaYear?.[st];
        // Which source for this state
        let fromMedsl = !!m && (m.regular || m.special);
        if (useMedsl && !fromMedsl && a) { meta.src = SRC_AA; meta.url = AA_URL; meta.note = `Not in the MEDSL ${year} precinct files; Democratic and Republican county votes from Algara & Amlani.`; }
        if (useMedsl && !fromMedsl && !a) continue;

        const kinds = [];
        if (fromMedsl) {
          if (m.regular) kinds.push(["regular", m.regular]);
          if (m.special) kinds.push(["special", m.special]);
        } else {
          if (a.regular) kinds.push(["regular", a.regular]);
          if (a.special) kinds.push(["special", a.special]);
        }
        const onlySpecial = kinds.length === 1 && kinds[0][0] === "special";
        if (onlySpecial) meta.special = true;

        for (const [kind, data] of kinds) {
          const contest = stateContest(office, year, st, kind === "special");
          let rows = {};
          let un = null;
          if (fromMedsl) {
            let tally = data;
            // 2016 straight-party: add when it brings the county sums closer to the certified totals.
            const sp = medsl[year].straight[st];
            if (sp && contest) {
              const plain = sumRows([...tally.counties.values()].map((c) => rowFromCands(c, { names: false })));
              const withSp = addStraight(tally, sp);
              const added = sumRows([...withSp.counties.values()].map((c) => rowFromCands(c, { names: false })));
              const dPlain = Math.abs(plain.total - contest.total), dAdded = Math.abs(added.total - contest.total);
              if (dAdded < dPlain) { tally = withSp; meta.note = joinNote(meta.note, "Straight-party votes in the precinct file were added to each party's candidate."); }
            }
            for (const [fips, cands] of tally.counties) {
              for (const c of cands.values()) {
                const hit = matchStatewide(contest, c.name);
                c.name = hit?.name ?? titleCase(c.name);
                if (hit) c.party = hit.party; // the statewide candidate list decides the party (MD 2016 has a Johnson line coded Democratic)
              }
              rows[fips] = rowFromCands(cands);
            }
            if (tally.unassigned.size) {
              for (const c of tally.unassigned.values()) { const hit = matchStatewide(contest, c.name); c.name = hit?.name ?? titleCase(c.name); if (hit) c.party = hit.party; }
              const u = rowFromCands(tally.unassigned);
              if (u.total > 0) un = u;
            }
          } else {
            for (const [fips, r] of data) rows[fips] = aaRow(r, contest);
          }
          // Counties missing from a MEDSL file, filled from Algara & Amlani when it covers the year (2016 NH governor: Sullivan County).
          const aaSame = fromMedsl ? aa[office]?.[year]?.[st]?.[kind] : null;
          if (aaSame) {
            let filled = 0;
            for (const [fips, r] of aaSame) if (!rows[fips] && r.total > 0 && !fips.startsWith("02") && fips !== "15005") { rows[fips] = aaRow(r, contest); filled++; }
            if (filled) {
              meta.note = joinNote(meta.note, `${filled} ${filled === 1 ? "county is" : "counties are"} missing from the MEDSL precinct file and ${filled === 1 ? "was" : "were"} filled from Algara & Amlani (Democratic, Republican and total votes only).`);
              report.push(`${office} ${year} ${st}: filled ${filled} missing counties from A&A`);
            }
          }
          // drop empty rows
          for (const [f, r] of Object.entries(rows)) if (!r.total) delete rows[f];
          if (!Object.keys(rows).length) continue;

          // Validation against the statewide totals in elections.json (regular race; specials too when present).
          const label = `${office} ${year} ${st}${kind === "special" ? " (special)" : ""}`;
          const prefix = kind === "special" && !onlySpecial ? "(Special election) " : "";
          const usable = contest && contest.total >= 1000;
          const sumAll = () => {
            const s = sumRows(Object.values(rows));
            if (un) { s.D += un.D; s.R += un.R; s.total += un.total; }
            return s;
          };
          let d = usable ? compare(sumAll(), contest) : null;
          // Kansas City, MO: Algara & Amlani's Senate and governor rows for 2004-2018 leave out the Kansas City Board of
          // Election Commissioners, so Jackson County holds only its suburbs. The statewide total minus every other county
          // (about Kansas City's size) is added to Jackson County as an estimate, the way the MEDSL-based files place it.
          if (d && !fromMedsl && st === "MO" && office !== "president" && rows["29095"] && d.D < -3) {
            const s0 = sumAll();
            const res = { D: (contest.parties?.D ?? 0) - s0.D, R: (contest.parties?.R ?? 0) - s0.R, total: contest.total - s0.total };
            if (res.D > 0 && res.R > 0 && res.total >= res.D + res.R && res.total / contest.total > 0.02 && res.total / contest.total < 0.09) {
              const j = rows["29095"];
              j.D += res.D; j.R += res.R; j.total += res.total;
              const O = j.total - j.D - j.R;
              if (O > 0) j.O = O; else delete j.O;
              for (const c of j.c ?? []) c[2] += c[1] === "D" ? res.D : c[1] === "R" ? res.R : 0;
              j.c?.sort((a, b) => b[2] - a[2]);
              if (j.c?.length) j.w = j.c[0][1];
              report.push(`${label}: Kansas City missing from A&A; added statewide residual (${res.total.toLocaleString("en-US")} votes) to Jackson County [estimate]`);
              meta.note = joinNote(meta.note, `${prefix}The source leaves out Kansas City, which reports separately from Jackson County. The statewide result minus all other counties (${res.total.toLocaleString("en-US")} votes, ${Math.round((res.D / res.total) * 100)}% Democratic) was added to Jackson County as an estimate; Kansas City also reaches into Clay, Platte and Cass counties.`);
              d = compare(sumAll(), contest);
            }
          }
          if (d && !fromMedsl && Math.abs(d.total) > 0.5 && Math.abs(d.D) <= 0.5 && Math.abs(d.R) <= 0.5) {
            const before = d.total;
            const what = repairOther(rows, contest);
            if (what) {
              report.push(`${label}: A&A total ${fmtPct(before)} vs statewide with D and R matching; ${what} [repaired]`);
              meta.note = joinNote(meta.note, `${prefix}The source's county totals differed from the statewide total by ${fmtPct(before)} while the Democratic and Republican votes matched: ${what}.`);
              d = compare(sumAll(), contest);
            }
          }
          if (d) {
            if (kind === "regular" || onlySpecial) meta.diffPct = d.total;
            if (worst(d) > 0.5) {
              // Does the candidate-level race file agree (general election or runoff)?
              const alt = raceFileRefs(office, year, st, kind).map((r) => ({ r, d: compare(sumAll(), r) })).filter((x) => worst(x.d) <= 0.5);
              const gen = alt.find((x) => x.r.stage === "general"), run = alt.find((x) => x.r.stage === "runoff");
              const tag = gen ? ` | matches ${gen.r.id} in races/${st}.json` : run ? ` | matches ${run.r.id} (runoff) in races/${st}.json` : "";
              report.push(`${label}: county sum vs statewide D ${fmtPct(d.D)}, R ${fmtPct(d.R)}, total ${fmtPct(d.total)} [${fromMedsl ? "MEDSL" : "A&A"}]${tag}`);
              if (gen)
                meta.note = joinNote(meta.note, `${prefix}County votes match the full candidate results for this race (within 0.5%); the statewide summary used on the map pages has ${describeRefDiff(compare({ D: contest.parties?.D ?? 0, R: contest.parties?.R ?? 0, total: contest.total }, { parties: sumAll(), total: sumAll().total }))}, so the difference lies in that summary (which can leave out candidates, fusion ballot lines or counties), not in these county figures.`);
              else if (run)
                meta.note = joinNote(meta.note, `${prefix}These are the runoff results${run.r.date ? ` (${noteDate(run.r.date)})` : ""}: the source records the runoff, not the first round, so they do not match the first-round statewide figures.`);
              else meta.note = joinNote(meta.note, `${prefix}County votes add up to ${describeDiff(d)} the statewide result used elsewhere on this site.`);
            }
          } else if (year % 2 === 0) {
            report.push(`${label}: no usable statewide total in elections.json to compare${contest ? " (listed as unopposed)" : ""}`);
            if (contest && !usable) meta.note = joinNote(meta.note, `${prefix}The statewide data lists this race as unopposed with no vote count; these county figures are what the source recorded${st === "LA" ? " (Louisiana's open primary, which decided the seat)" : ""}.`);
          }

          if (kind === "regular" || onlySpecial) {
            Object.assign(file.rows, rows);
            if (un) unassigned[st] = un;
          } else {
            Object.assign(specialRows, rows);
            meta.specialNote = "This state also held a special election; its county rows are in specialRows.";
          }
        }
        if (st !== "AK") {
          const have = new Set([...Object.keys(file.rows), ...Object.keys(specialRows)].filter((f) => ABBR_BY_FIPS[f.slice(0, 2)] === st));
          if (have.size) {
            const names = countyNames()[st] ?? {};
            const miss = Object.keys(names).filter((f) => !have.has(f) && f !== "15005" && year >= (COUNTY_FROM[f] ?? 0)).sort();
            if (miss.length) {
              meta.note = joinNote(meta.note, `No county figures in the source for ${listNames(miss.map((f) => names[f]))}.`);
              report.push(`${office} ${year} ${st}: no rows for ${miss.length} count${miss.length === 1 ? "y" : "ies"} (${miss.join(",")})`);
            }
          }
        }
        if (fromMedsl && !viaCountyFile && KNOWN[`${year}|${st}`] && (meta.diffPct == null || Math.abs(meta.diffPct) > 0.5 || st === "DE")) meta.note = joinNote(KNOWN[`${year}|${st}`], meta.note);
        if (st === "AK" && fromMedsl) { meta.note = joinNote(AK_NOTE(year >= 2022 ? 2022 : 2013), meta.note); meta.geo = `data/geo/ak-house-${year >= 2022 ? 2022 : 2013}.json`; }
        if (countyFile && !viaCountyFile && fromMedsl) { meta.src = SRC_MEDSL; meta.url = MEDSL_URL[2024]; }
        if (countyFile && viaCountyFile && m?.special && !sc24[st]?.special) meta.note = joinNote(meta.note, "The special election's county rows are summed from the MEDSL precinct file.");
        if (useMedsl && fromMedsl && !viaCountyFile && medsl[year].info.suppressed[st]) meta.note = joinNote(meta.note, `${medsl[year].info.suppressed[st]} precinct rows have counts suppressed by the county for ballot secrecy (counted as 0).`);
        if (meta.specialNote) { meta.note = joinNote(meta.note, meta.specialNote); delete meta.specialNote; }
        if (Object.keys(meta).length) states[st] = meta;
      }

      if (!Object.keys(file.rows).length) continue;
      if (Object.keys(states).length) file.states = states;
      if (Object.keys(specialRows).length) file.specialRows = specialRows;
      if (Object.keys(unassigned).length) file.unassigned = unassigned;
      file.note = countyFile ? fileNoteSenateCounty2024() : fileNote(office, year, useMedsl);
      const name = `${office}-${year}.json`;
      const json = JSON.stringify(file);
      fs.writeFileSync(path.join(OUT_COUNTY, name), json);
      written.push({ name, bytes: json.length, counties: Object.keys(file.rows).length, states: new Set(Object.keys(file.rows).map((f) => f.slice(0, 2))).size });
    }
  }

  // Remove files from earlier runs that this run did not produce (overwrite in place first: deleting and re-creating
  // files in a synced folder such as an iCloud Desktop leaves "name 2.json" conflict copies).
  const keep = new Set(written.map((w) => w.name));
  for (const f of fs.readdirSync(OUT_COUNTY)) if (/^(president|senate|governor)-\d{4}\.json$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(OUT_COUNTY, f));


  const total = written.reduce((s, w) => s + w.bytes, 0);
  console.log(`results: wrote ${written.length} files to public/data/county/ (${(total / 1e6).toFixed(2)} MB)`);
  for (const w of written) console.log(`  ${w.name.padEnd(20)} ${String(w.counties).padStart(5)} counties, ${String(w.states).padStart(2)} states, ${(w.bytes / 1024).toFixed(0)} KB`);
  fs.mkdirSync(path.join(RAW, "out"), { recursive: true });
  fs.writeFileSync(path.join(RAW, "out", "validation.txt"), report.join("\n") + "\n");
  console.log(`validation: ${report.length} state-races differ from elections.json by more than 0.5% (or have no reference); see data/raw/county/out/validation.txt`);
  for (const r of report) console.log("  " + r);
  return written;
}

const fmtPct = (x) => (x == null ? "n/a" : `${x > 0 ? "+" : ""}${x}%`);
const joinNote = (a, b) => (a && b ? `${a} ${b}` : a || b || undefined);
function describeDiff(d) {
  const parts = [];
  for (const k of ["D", "R", "total"]) if (d[k] != null && Math.abs(d[k]) > 0.5) parts.push(`${Math.abs(d[k])}% ${d[k] > 0 ? "more" : "less"} ${k === "total" ? "in total" : k === "D" ? "for the Democrat(s)" : "for the Republican(s)"}`);
  return parts.length ? parts.join(", ") + " than" : "within 0.5% of";
}

/** Statewide summary relative to the county sum ("54.8% fewer votes in total"). */
function describeRefDiff(d) {
  const parts = [];
  for (const k of ["D", "R", "total"]) if (d[k] != null && Math.abs(d[k]) > 0.5) parts.push(`${Math.abs(d[k])}% ${d[k] < 0 ? "fewer" : "more"} ${k === "total" ? "votes in total" : k === "D" ? "Democratic votes" : "Republican votes"}`);
  return parts.join(", ") || "about the same votes";
}

function fileNoteSenateCounty2024() {
  return (
    "MIT Election Data + Science Lab 2024 Senate returns by county (2024-senate-county.csv, CC0), whose state totals match the " +
    "certified results. O is everyone else; votes not placed in a county (Rhode Island's federal precinct) are in unassigned. " +
    "Connecticut uses the 8 historical counties; Kansas City, MO is added to Jackson County. A state's src/url in states marks " +
    "rows summed from the MEDSL precinct files instead."
  );
}

function fileNote(office, year, medsl) {
  if (medsl)
    return (
      `Summed from MIT Election Data + Science Lab ${year} precinct returns (CC0). Candidate lines are merged across ballot labels; ` +
      `O is everyone else. Votes the source could not place in a county are in unassigned. Connecticut uses the 8 historical counties; ` +
      `Kansas City, MO is added to Jackson County.`
    );
  return (
    `Algara & Amlani county returns (Harvard Dataverse doi:10.7910/DVN/DGUMFI, CC0). The source has Democratic and Republican votes and ` +
    `the county total only, so O is total minus D and R (all other candidates together) and c lists only the two major-party nominees. ` +
    `No Alaska. Historical FIPS are joined to current counties (see data/geo/fips-crosswalk.json).`
  );
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

const CITY_FIPS = (f) => (f.startsWith("51") && +f.slice(2) >= 510) || f === "24510" || f === "29510";

function round1(d) {
  return d; // geoPath().digits(1) already rounds
}

async function buildGeo() {
  const atlasFile = path.join(ROOT, "node_modules/us-atlas/counties-albers-10m.json");
  const topo = JSON.parse(fs.readFileSync(atlasFile, "utf8"));
  const counties = topojson.feature(topo, topo.objects.counties).features;
  const statesFc = topojson.feature(topo, topo.objects.states).features;
  fs.mkdirSync(OUT_GEO, { recursive: true });
  const written = [];
  const nameOf = (f) => (CITY_FIPS(f.id) ? `${f.properties.name} city` : f.properties.name);

  // National file: already projected (Albers USA, 975x610), so a null projection.
  const pathUS = geoPath(null).digits(1);
  const us = {
    scope: "US",
    viewBox: "0 0 975 610",
    counties: counties
      .map((f) => ({ fips: f.id, name: nameOf(f), state: ABBR_BY_FIPS[f.id.slice(0, 2)], d: round1(pathUS(f)) }))
      .filter((c) => c.d)
      .sort((a, b) => a.fips.localeCompare(b.fips)),
    borders: pathUS(topojson.mesh(topo, topo.objects.states, (a, b) => a !== b)),
  };
  written.push(writeJson(path.join(OUT_GEO, "counties-us.json"), us));

  // Per state: fit the state's counties to its own viewBox (longest side 800).
  let akFit = null;
  for (const sf of statesFc) {
    const st = ABBR_BY_FIPS[sf.id];
    if (!st) continue;
    const feats = counties.filter((f) => f.id.slice(0, 2) === sf.id);
    const fc = { type: "FeatureCollection", features: feats };
    const b = geoPath(null).bounds(fc);
    const w = b[1][0] - b[0][0], h = b[1][1] - b[0][1];
    const S = 800, pad = 4;
    const W = w >= h ? S : Math.max(200, Math.round((S * w) / h));
    const H = w >= h ? Math.max(200, Math.round((S * h) / w)) : S;
    const proj = geoIdentity().fitExtent([[pad, pad], [W - pad, H - pad]], fc);
    const p = geoPath(proj).digits(1);
    const out = {
      scope: st,
      viewBox: `0 0 ${W} ${H}`,
      counties: feats.map((f) => ({ fips: f.id, name: nameOf(f), state: st, d: p(f) })).filter((c) => c.d).sort((a, b) => a.fips.localeCompare(b.fips)),
      borders: p(sf),
    };
    written.push(writeJson(path.join(OUT_GEO, `counties-${st}.json`), out));
    if (st === "AK") akFit = { proj, viewBox: out.viewBox };
  }

  // Alaska state House districts (results for 2016, 2022 and 2024 are keyed by district).
  for (const [plan, zip] of [[2013, "cb_2016_02_sldl_500k.zip"], [2022, "cb_2023_02_sldl_500k.zip"]]) {
    const f = path.join(RAW, "census", zip);
    if (!fs.existsSync(f)) { console.warn(`  missing ${path.relative(ROOT, f)}; skipping Alaska ${plan} districts`); continue; }
    const out = akFit ? await alaskaDistricts(f, plan, akFit) : null;
    if (out) written.push(writeJson(path.join(OUT_GEO, `ak-house-${plan}.json`), out));
  }

  CROSSWALK_DOC.generatedAt = new Date().toISOString();
  written.push(writeJson(path.join(OUT_GEO, "fips-crosswalk.json"), CROSSWALK_DOC));

  const total = written.reduce((s, w) => s + w.bytes, 0);
  console.log(`geo: wrote ${written.length} files to public/data/geo/ (${(total / 1e6).toFixed(2)} MB); counties-us.json ${(written[0].bytes / 1024).toFixed(0)} KB, ${us.counties.length} counties`);
  return written;
}

function writeJson(file, obj) {
  const json = JSON.stringify(obj);
  fs.writeFileSync(file, json);
  return { name: path.basename(file), bytes: json.length };
}

// --- Alaska districts: shapefile -> Albers USA (the same projection us-atlas used) -> SVG paths ------------------

/** The Alaska inset of d3.geoAlbersUsa().scale(1300).translate([487.5, 305]), which us-atlas used. */
function alaskaProjection() {
  const k = 1300, x = 487.5, y = 305;
  return geoConicEqualArea().rotate([154, 0]).center([-2, 58.5]).parallels([55, 65]).scale(k * 0.35).translate([x - 0.307 * k, y + 0.201 * k]);
}

function readShp(buf) {
  const polys = [];
  let p = 100;
  while (p + 8 <= buf.length) {
    const lenWords = buf.readInt32BE(p + 4);
    const start = p + 8;
    const type = buf.readInt32LE(start);
    if (type === 5 || type === 15 || type === 25) {
      const nParts = buf.readInt32LE(start + 36), nPoints = buf.readInt32LE(start + 40);
      const parts = [];
      for (let i = 0; i < nParts; i++) parts.push(buf.readInt32LE(start + 44 + 4 * i));
      const pts = start + 44 + 4 * nParts;
      const rings = [];
      for (let i = 0; i < nParts; i++) {
        const a = parts[i], b = i + 1 < nParts ? parts[i + 1] : nPoints;
        const ring = [];
        for (let j = a; j < b; j++) ring.push([buf.readDoubleLE(pts + 16 * j), buf.readDoubleLE(pts + 16 * j + 8)]);
        rings.push(ring);
      }
      polys.push(rings);
    } else polys.push(null);
    p = start + lenWords * 2;
  }
  return polys;
}

function readDbf(buf) {
  const n = buf.readInt32LE(4), headLen = buf.readInt16LE(8), recLen = buf.readInt16LE(10);
  const fields = [];
  for (let p = 32; buf[p] !== 0x0d; p += 32) fields.push({ name: buf.toString("latin1", p, p + 11).replace(/\0.*$/, ""), len: buf[p + 16] });
  const rows = [];
  for (let i = 0; i < n; i++) {
    let p = headLen + i * recLen + 1;
    const r = {};
    for (const f of fields) { r[f.name] = buf.toString("latin1", p, p + f.len).trim(); p += f.len; }
    rows.push(r);
  }
  return rows;
}

/** Douglas-Peucker on a projected ring. */
function simplify(pts, tol) {
  if (pts.length < 5) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d;
      if (L === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > t2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Alaska House districts in the same viewBox and transform as counties-AK.json (so the two layers line up). */
async function alaskaDistricts(zipFile, plan, akFit) {
  const entries = await readZipEntries(zipFile, (n) => /\.(shp|dbf)$/i.test(n));
  const shpName = Object.keys(entries).find((n) => /\.shp$/i.test(n));
  const dbfName = Object.keys(entries).find((n) => /\.dbf$/i.test(n));
  if (!shpName || !dbfName) return null;
  const polys = readShp(entries[shpName]);
  const recs = readDbf(entries[dbfName]);
  const albers = alaskaProjection(); // lon/lat -> the national map's Albers USA coordinates (as us-atlas)
  const toState = akFit.proj; // national coordinates -> counties-AK.json viewBox
  const items = [];
  recs.forEach((r, i) => {
    const code = r.SLDLST ?? r.SLDL;
    if (!polys[i] || !/^\d+$/.test(code ?? "")) return; // "ZZZ" = water
    const num = String(+code).padStart(2, "0");
    const rings = [];
    for (const ring of polys[i]) {
      let pts = ring.map(([lon, lat]) => albers([lon > 0 ? lon - 360 : lon, lat])).filter(Boolean).map((xy) => toState(xy));
      pts = simplify(pts, 0.25);
      const rounded = [];
      for (const [x, y] of pts) {
        const q = [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
        const last = rounded[rounded.length - 1];
        if (!last || last[0] !== q[0] || last[1] !== q[1]) rounded.push(q);
      }
      if (rounded.length < 3) continue;
      let area = 0;
      for (let j = 0, k = rounded.length - 1; j < rounded.length; k = j++) area += (rounded[k][0] + rounded[j][0]) * (rounded[k][1] - rounded[j][1]);
      rings.push({ pts: rounded, area: Math.abs(area / 2) });
    }
    if (!rings.length) return;
    const biggest = Math.max(...rings.map((x) => x.area));
    // Drop specks under a fifth of a square unit, but always keep each district's largest ring (Anchorage districts are small).
    const d = rings
      .filter((x) => x.area >= 0.2 || x.area === biggest)
      .map((x) => "M" + x.pts.map(([px, py]) => `${px},${py}`).join("L") + "Z")
      .join("");
    items.push({ fips: `029${num}`, name: `House District ${+num}`, state: "AK", d });
  });
  items.sort((a, b) => a.fips.localeCompare(b.fips));
  return { scope: `AK-${plan}`, viewBox: akFit.viewBox, counties: items };
}

// ---------------------------------------------------------------------------

async function main() {
  if (ONLY_BY_STATE) {
    writeByState();
    return;
  }
  if (DO_DOWNLOAD) await fetchRaw();
  if (!ONLY_RESULTS) await buildGeo();
  if (!ONLY_GEO) {
    await buildResults();
    writeByState();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
