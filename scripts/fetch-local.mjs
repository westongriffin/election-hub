#!/usr/bin/env node
// Local election results (county, municipal, school, judicial, special-district contests and local ballot measures)
// from MIT Election Data and Science Lab (MEDSL) official precinct returns, 2016-2026. CC0 data (the 2016 repo is MIT).
//
// Writes public/data/local/YYYY/XX.json (StateRaces, kind "local"; see src/lib/datafiles.ts) for every state and DC in
// every covered year, plus public/data/local/index.json (coverage manifest). Raw files are cached under data/raw/local/.
//
// Sources (all on GitHub, no guestbook, no login):
//   2016  MEDSL/official-precinct-returns  2016-precinct-local/2016-precinct-local.zip   (national, local contests only)
//   2018  MEDSL/2018-elections-official    LOCAL/LOCAL_precinct_general.zip              (national LOCAL file)
//         + individual_states/2018-{in,il}-precinct-general.zip (IN and IL local races are labelled STATE in 2018)
//   2020  MEDSL/2020-elections-official @ 2e7d3ae50e (deleted folder, March 2022 version; 31 states)
//         individual_states/2020-xx-local-precinct-general.zip
//   2022  MEDSL/2022-elections-official    individual_states/2022-xx-local-precinct-general.zip (all offices; local rows
//         have a blank dataverse field)
//   2024  MEDSL/2024-elections-official    individual_states/xx24.zip (all offices)
//   2026  MEDSL/2026-elections-official    individual_states/xx26.parquet (states added as MEDSL publishes them)
//
// Offices are classified by name (federal, state legislature and state-level offices are dropped; everything else is
// local) rather than trusting MEDSL's dataverse column, which is blank in 2022 and mislabelled in places.
//
// Incremental: the file list and git blob SHAs come from a blobless shallow git fetch (no API rate limit; falls back to
// the GitHub trees API). A state-year is skipped when its source SHA and this script's PIPELINE_VERSION are unchanged and
// the output exists. Zips are streamed (yauzl); no CSV is loaded whole.
//
// Usage:
//   node scripts/fetch-local.mjs                       # all years, incremental
//   node scripts/fetch-local.mjs --years 2026          # just 2026 (daily while MEDSL adds states)
//   node scripts/fetch-local.mjs --years 2024 --states NC,CA --force
//   node scripts/fetch-local.mjs --offline             # no network: use cached raw files only
//   options: --jobs N (worker threads, default min(6, cpus-1)), --diag (write data/raw/local/diag-YYYY.json)

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { StringDecoder } from "node:string_decoder";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fmtDate as fmtDay } from "../src/lib/format.ts";

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), "..");
const RAW = path.join(ROOT, "data/raw/local");
const OUT = path.join(ROOT, "public/data/local");
const MANIFEST = path.join(RAW, "manifest.json");
const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";
/** Bump when the parsing/classification logic changes, to force every state-year to be rebuilt. */
const PIPELINE_VERSION = 22; // 18: NAME - YES/NO typo merge, retention thresholds; 19: NYC ballot-type tally rows; 20-22: place-first office slugs (county offices only), site date format in notes
const SRC_ID = "medsl-local";

// FIPS crosswalk shared with the county maps: scripts/fetch-county.mjs writes public/data/geo/fips-crosswalk.json
// (data FIPS -> 2017 outline FIPS, e.g. 46113 Shannon -> 46102 Oglala Lakota, 02063/02066 Chugach/Copper River -> 02261
// Valdez-Cordova). Local `counties`/`byCounty` codes go through the same map so they join counties-us.json. A code is
// rewritten only when its target is in the row's state (the map also carries MEDSL's Kansas City pseudo-codes).
const GEO = path.join(ROOT, "public/data/geo");
const XW = (() => {
  const doc = JSON.parse(fs.readFileSync(path.join(GEO, "fips-crosswalk.json"), "utf8"));
  const us = JSON.parse(fs.readFileSync(path.join(GEO, "counties-us.json"), "utf8"));
  const outline = new Map(us.counties.map((c) => [c.fips, c]));
  const map = new Map();
  for (const [from, to] of Object.entries(doc.map || {})) {
    const o = outline.get(to);
    if (!o || from.length !== 5) continue; // only 5-digit county codes apply here (padFips truncates longer codes)
    const suffix = o.state === "AK" ? " Census Area" : o.state === "LA" ? " Parish" : /city$/i.test(o.name) ? "" : " County";
    map.set(from, { to, state: o.state, name: o.name + suffix, note: doc.notes?.[from] || "" });
  }
  const hash = crypto.createHash("sha1").update(JSON.stringify([...map].map(([k, v]) => [k, v.to]))).digest("hex").slice(0, 8);
  return { map, hash };
})();
/** Build version recorded in the manifest: logic version plus the crosswalk, so a crosswalk change forces a rebuild. */
const BUILD_VERSION = `${PIPELINE_VERSION}-xw${XW.hash}`;

const STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"],
  ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"],
  ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"],
  ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"],
  ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
  ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"],
  ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"],
  ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];
const STATE_NAME = Object.fromEntries(STATES);
const ALL_ST = STATES.map((s) => s[0]);

const ELECTION_DAY = { 2016: "2016-11-08", 2018: "2018-11-06", 2020: "2020-11-03", 2022: "2022-11-08", 2024: "2024-11-05", 2026: "2026-11-03" };

// Per-year source definitions. `national` = one file for all states; `perState` = one file per state (regex captures
// the state code). `only` limits a per-state set (2018 IN/IL supplement). `pinned` = fixed commit (never changes).
const YEARS = {
  2016: { repo: "MEDSL/official-precinct-returns", ref: "master", national: "2016-precinct-local/2016-precinct-local.zip", schema: 2016 },
  2018: {
    repo: "MEDSL/2018-elections-official", ref: "master", national: "LOCAL/LOCAL_precinct_general.zip",
    perState: /^individual_states\/2018-([a-z]{2})-precinct-general\.zip$/, only: ["IN", "IL"],
  },
  2020: { repo: "MEDSL/2020-elections-official", ref: "2e7d3ae50e32e4208419c9410fc91fcbbd9edbe4", pinned: true, perState: /^individual_states\/2020-([a-z]{2})-local-precinct-general\.zip$/ },
  2022: { repo: "MEDSL/2022-elections-official", ref: "main", perState: /^individual_states\/2022-([a-z]{2})-local-precinct-general\.zip$/ },
  2024: { repo: "MEDSL/2024-elections-official", ref: "main", perState: /^individual_states\/([a-z]{2})24\.zip$/ },
  2026: { repo: "MEDSL/2026-elections-official", ref: "main", perState: /^individual_states\/([a-z]{2})26\.parquet$/ },
};

// ---------------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------------

const SMALL = new Set(["of", "the", "and", "or", "for", "to", "in", "on", "at", "by", "with", "from", "per", "vs"]);
const ACRONYMS = new Set([
  "US", "USA", "USD", "ISD", "CISD", "CUSD", "UHSD", "UESD", "ESD", "SD", "PUD", "MUD", "WCID", "FWSD", "CCD", "BOE", "DA",
  "JP", "NE", "NW", "SE", "SW", "EMS", "EMC", "PSC", "PUC", "RTA", "HOA", "CSD", "UFSD", "CSU", "MSD", "SWCD", "NRD", "PPD",
  "HD", "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII", "XIII", "LLC", "UMC", "AME", "TIF", "BID", "GID", "CDD",
  "RSD", "USD", "VFD", "RFD", "FPD", "CFD", "PRD", "MWD", "WD", "ID", "SID", "CID", "RD", "LID", "TBD", "NYC", "DC", "OSD",
  "GSD", "AAA", "YMCA", "WSD", "PSD", "CCSD", "CSAD", "SAD", "RSU", "MSAD", "SAU", "AOS", "CUSD", "UD", "HSD", "ESC", "JC",
]);
const ROMAN = /^(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii)$/;

/** Title case with fixes for Mc/O' names, roman numerals, ordinals and district codes. `label` lowercases small words. */
function titleCase(s, label = false) {
  if (!s) return s;
  const lower = s.toLowerCase();
  let out = "";
  let wordStart = true;
  for (let i = 0; i < lower.length; i++) {
    const c = lower[i];
    out += wordStart ? c.toUpperCase() : c;
    wordStart = /[\s\-\/("“.&,]/.test(c) || (c === "'" && i > 0 && /\s/.test(lower[i - 1]));
  }
  // words: fix per token
  out = out.replace(/[A-Za-z0-9'’]+/g, (w, idx) => {
    const lw = w.toLowerCase();
    if (ROMAN.test(lw) && (label || idx > 0)) return lw.toUpperCase();
    if (label && ACRONYMS.has(w.toUpperCase()) && w.length > 1) return w.toUpperCase();
    if (label && idx > 0 && SMALL.has(lw)) return lw;
    if (/^\d+[a-z]$/i.test(w)) return w.toUpperCase(); // 1A, 12B
    if (/^\d+(st|nd|rd|th)$/i.test(w)) return lw; // 1st
    if (/^mc[a-z]{2,}/i.test(w)) return "Mc" + w[2].toUpperCase() + w.slice(3);
    if (/^o['’][a-z]/i.test(w)) return "O'" + w[2].toUpperCase() + w.slice(3);
    return w;
  });
  return out;
}

function slug(s) {
  return s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90)
    .replace(/-+$/, "");
}

function normOffice(s) {
  return String(s || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .trim()
    .replace(/^[,;.\s-]+|[,;:\s-]+$/g, "");
}

/** Office name for display/slug: drop "(VOTE FOR 2)" style suffixes. */
/** Source typos fixed in office names: MEDSL's cleaning expanded "LIB" inside "LIBRARY" (CA 2024: "LIBERTARIANRARY"). */
const OFFICE_TYPOS = [[/LIBERTARIANRARY/g, "LIBRARY"]];
function cleanOfficeLabel(s) {
  for (const [re, to] of OFFICE_TYPOS) s = s.replace(re, to);
  return s.replace(/\(?\s*\b(VOTE FOR|ELECT)\s+(NOT MORE THAN\s+|UP TO\s+|NO MORE THAN\s+)?(\d+|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN)\b\s*\)?/g, "").replace(/\s+/g, " ").replace(/[,;:\s-]+$/, "").trim() || s;
}

// Office names put the place first ("WAKE COUNTY SHERIFF"), so the same office has one slug in every year. Some MEDSL
// years and states write the place last instead ("COUNTY SHERIFF - WAKE COUNTY" in North Carolina 2018), which gave the
// same office a different slug each year and broke "this office in other years" on race and office pages.
const PLACE_NAME = /^(?:(?:CITY|TOWN|VILLAGE|BOROUGH|TOWNSHIP) OF [A-Z0-9 .'&-]+|[A-Z0-9 .'&-]+ (?:COUNTY|PARISH|BOROUGH|CITY|TOWN|TOWNSHIP|VILLAGE|CENSUS AREA))$/;
// Offices that belong to the county itself, so "<county> <office>" names them truly. A county named next to any other
// office (a city mayor, a township trustee, a school board) only says where it is, and stays in brackets.
const COUNTY_OFFICE = /\b(COUNTY|PARISH|BOROUGH)\b|^(SHERIFF|CORONER|REGISTER OF DEEDS|RECORDER OF DEEDS|CLERK OF (THE )?(SUPERIOR|CIRCUIT) COURT|BOARD OF (COUNTY )?COMMISSIONERS|COMMISSIONERS'? COURT|PROBATE JUDGE|JUDGE OF PROBATE|TAX COLLECTOR|PROPERTY APPRAISER|SUPERVISOR OF ELECTIONS)( (DISTRICT|PRECINCT|SEAT|PLACE|POST) [A-Z0-9-]+)?$/;
function placeFirst(label) {
  const m = label.match(/^(.+?)\s+[-–]\s+(.+)$/) ?? label.match(/^(.+?),\s+(.+)$/);
  if (!m) return label;
  const [, office, place] = m;
  if (!PLACE_NAME.test(place) || PLACE_NAME.test(office) || /\b(COUNTY|PARISH|CITY|TOWN|TOWNSHIP|VILLAGE|BOROUGH) OF\b/.test(office)) return label;
  if (/ (COUNTY|PARISH|BOROUGH|CENSUS AREA)$/.test(place) && !COUNTY_OFFICE.test(office)) return label;
  // "COUNTY SHERIFF" in "WAKE COUNTY": the place already says county
  const kind = place.match(/\b(COUNTY|PARISH|BOROUGH)$/)?.[1];
  const rest = kind ? office.replace(new RegExp(`^${kind}\\s+`), "") : office;
  return `${place} ${rest}`.replace(/\s+/g, " ").trim();
}
/** Office slug: the place-first label, with leading zeros dropped from numbers ("district-01" and "district-1" are one office). */
function officeSlugOf(label) {
  return slug(label).replace(/((?:district|ward|seat|position|zone|division|area|subdistrict|precinct|place|post|commissioner|member)-)0+(\d)/g, "$1$2");
}

const NUMWORD = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10 };
function magFromOffice(s) {
  const m = s.match(/\b(?:VOTE FOR|ELECT)\s+(?:NOT MORE THAN\s+|UP TO\s+|NO MORE THAN\s+)?(\d+|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN)\b/);
  if (!m) return 0;
  return /^\d+$/.test(m[1]) ? Number(m[1]) : NUMWORD[m[1]] || 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------------------------------

const META_OFFICE = /VOTING STATISTICS$|^(REGISTERED VOTERS|BALLOTS\b|BALLOTS? (CAST|COUNTED)|TOTAL BALLOTS|TOTAL VOTES|VOTERS\b|VOTING STATISTICS|TURNOUT|BLANK BALLOTS|STRAIGHT[- ](PARTY|TICKET)|TIMES (CAST|BLANK|OVER|UNDER)|OVER ?VOTES|UNDER ?VOTES|PROVISIONAL|NUMBER OF (VOTERS|BALLOTS)|POLL BOOK|ABSENTEE BALLOTS|CARDS CAST)/;
const FEDERAL = /^(US |U\.S\.|UNITED STATES|PRESIDENT( AND VICE PRESIDENT| OF THE UNITED STATES)?$|PRESIDENTIAL ELECTORS?|PRESIDENT\/VICE|VICE PRESIDENT$|CONGRESS|REPRESENTATIVE IN CONGRESS|DELEGATE TO THE HOUSE OF REPRESENTATIVES|SHADOW (US )?(SENAT|REPRESENTATIVE|HOUSE))/;
const LEGISLATURE = /\b(STATE (HOUSE|SENATE|SENATOR|REPRESENTATIVE|ASSEMBLY|LEGISLAT\w*)|GENERAL ASSEMBLY|HOUSE OF DELEGATES|HOUSE OF REPRESENTATIVES|STATE ASSEMBLYMEMBER|MEMBER OF (THE )?(STATE )?ASSEMBLY|ASSEMBLY ?MEMBER|LEGISLATIVE DISTRICT|LEGISLATOR, STATE|UNICAMERAL|STATE LEGISLATURE)\b|^(ASSEMBLY|SENATE|STATE SEN|STATE REP|REPRESENTATIVE|SENATOR|DELEGATE)$/;
// State-level offices (statewide, or districted state boards and appellate courts). Dropped unless a local qualifier
// overrides. Statewide contests are covered by public/data/statewide/.
const STATE_LEVEL = new RegExp(
  [
    "\\bGOVERNOR\\b", "^LT\\.? GOV", "ATTORNEY GENERAL", "SECRETARY OF STATE", "SECRETARY OF THE COMMONWEALTH",
    "\\bSTATE (TREASURER|AUDITOR|COMPTROLLER|CONTROLLER|SUPERINTENDENT|BOARD|SCHOOL BOARD|MINE INSPECTOR|LAND|SURVEYOR|SUPREME|INSURANCE|TAX|CORPORATION|RAILROAD|PUBLIC|UNIVERSITY|COURT|QUESTION|ISSUE|MEASURE|PROPOSITION|AMENDMENT|REFERENDUM|INITIATIVE|BALLOT|CONSTITUTION)",
    "^(TREASURER|AUDITOR|COMPTROLLER|CONTROLLER) OF (THE )?STATE", "AUDITOR OF PUBLIC ACCOUNTS", "^STATE (TREASURER|AUDITOR)$",
    "SUPERINTENDENT OF PUBLIC INSTRUCTION",
    "COMMISSIONER OF (AGRICULTURE|INSURANCE|LABOR|PUBLIC LANDS|SCHOOL AND PUBLIC LANDS|STATE LANDS|EDUCATION)",
    "\\b(AGRICULTURE|INSURANCE|LABOR|LAND|LANDS|RAILROAD|CORPORATION) COMMISSIONER", "RAILROAD COMMISSION", "CORPORATION COMMISSION",
    "PUBLIC SERVICE COMMISSION", "PUBLIC REGULATION COMMISSION", "PUBLIC UTILITIES COMMISSION", "UTILITY COMMISSION",
    "SUPREME COURT", "SUPREME JUDICIAL", "COURT OF (CRIMINAL )?APPEALS", "APPELLATE", "COMMONWEALTH COURT", "COURT OF CHANCERY",
    "TAX COURT", "WORKERS'? COMPENSATION", "^JUSTICE OF THE SUPREME", "^(ASSOCIATE )?JUSTICE,? (PLACE|SEAT|POSITION)", "CHIEF JUSTICE",
    "GOVERNOR'?S COUNCIL", "EXECUTIVE COUNCIL", "COUNCILLOR", "BOARD OF REGENTS", "UNIVERSITY OF", "REGENTS? OF THE UNIVERSITY",
    "STATE BOARD OF EDUCATION", "BOARD OF EDUCATION, STATE", "UNIVERSITY REGENT", "\\bREGENTS?\\b(?!.*(COLLEGE|COMMUNITY))",
    "BOARD OF EQUALIZATION", "CONSTITUTIONAL AMENDMENT", "CONSTITUTIONAL CONVENTION", "LEGISLATIVELY REFERRED", "^AMENDMENT\\b",
    "^(STATEWIDE|STATE) ", "^CONSTITUTIONAL ", "UNIVERSITY BOARD", "TRUSTEES? OF (THE )?UNIVERSITY",
    "BOARD OF GOVERNORS", "STATE'S? (ATTORNEY )?GENERAL", "^CA NO\\.? ?\\d+", "^(CONSTITUTIONAL )?AMENDMENT NO\\.? ?\\d+",
    "^STATE QUESTION", "BOARD OF ELEMENTARY AND SECONDARY EDUCATION",
  ].join("|"),
);
// Words that make an office local even when it also matches a state-level pattern (e.g. COUNTY BOARD OF EDUCATION).
const LOCAL_QUAL = /\b(COUNTY|COUNTIES|CITY|TOWN|TOWNSHIP|TWP|VILLAGE|BOROUGH|PARISH|MUNICIPAL|MUNICIPALITY|SCHOOL|SCHOOLS|WARD|PRECINCT|CIRCUIT|DISTRICT COURT|DISTRICT JUDGE|PROBATE|MAGISTRATE|JUSTICE OF (THE )?PEACE|JUSTICE COURT|CONSTABLE|SHERIFF|CORONER|MAYOR|ALDERM[AE]N|ALDERPERSON|COMMISSIONER OF (THE )?REVENUE|COUNCIL ?MEMBER|COUNCILMAN|COMMON COUNCIL|SELECTM[AE]N|SELECT BOARD|SELECTBOARD|ASSESSOR|RECORDER|REGISTER OF|CLERK|COMMISSIONERS? COURT|FREEHOLDER|SUPERVISOR|SURROGATE|HIGH BAILIFF|STATE'?S ATTORNEY|DISTRICT ATTORNEY|PROSECUTING ATTORNEY|PROSECUTOR|SOLICITOR|PUBLIC DEFENDER|ASSISTANT JUDGE|SOIL|WATER|SEWER|SANITARY|SANITATION|FIRE|HOSPITAL|LIBRARY|PARK|CEMETERY|DRAINAGE|IRRIGATION|LEVEE|PORT|TRANSIT|AIRPORT|MOSQUITO|AMBULANCE|EMS|UTILITY|UTILITIES|COMMUNITY COLLEGE|JUNIOR COLLEGE|ISD|USD|BOARD OF EDUCATION MEMBER|TRUSTEE|LOCAL|RURAL|METROPOLITAN|REGIONAL|AUTHORITY|NEIGHBORHOOD|ADVISORY NEIGHBORHOOD|DISTRICT \d+ (COMMISSIONER|SUPERVISOR)|COMMISSIONER DISTRICT|COMMISSION DISTRICT|CHANCERY CLERK|TAX COLLECTOR|PROPERTY APPRAISER|JURY COMMISSION|BAILIFF|SURVEYOR|TREASURER|AUDITOR|COMPTROLLER|CONTROLLER|LEGISLATURE MEMBER|COUNTY LEGISLATOR|HIGHWAY|ROAD)\b/;

// Stricter qualifier for rows MEDSL labels STATE (district-level judges and prosecutors, mislabelled county/town offices).
const LOCAL_QUAL_STRONG = /\b(COUNTY|CITY|TOWN|TOWNSHIP|TWP|VILLAGE|BOROUGH|PARISH|MUNICIPAL|SCHOOL|WARD|CIRCUIT|DISTRICT COURT|DISTRICT JUDGE|FAMILY COURT|JUVENILE COURT|PROBATE|MAGISTRATE|JUSTICE OF (THE )?PEACE|JUSTICE COURT|CONSTABLE|SHERIFF|CORONER|MAYOR|ALDERM[AE]N|COUNCIL|SELECTM[AE]N|SELECTBOARD|SELECT BOARD|ASSESSOR|RECORDER|REGISTER OF|CLERK|SURROGATE|HIGH BAILIFF|STATE'?S ATTORNEY|DISTRICT ATTORNEY|PROSECUTING ATTORNEY|PROSECUTOR|SOLICITOR|PUBLIC DEFENDER|ASSISTANT JUDGE|TRUSTEE|FREEHOLDER|SUPERVISOR|COMMISSIONERS? COURT|SUPERIOR COURT|EDUCATIONAL SERVICE UNIT|FIRE DISTRICT|WATER DEVELOPMENT|DISTRICT DIRECTOR|SOIL AND WATER)\b/;
// Offices that are never statewide, even when MEDSL gives them district "STATEWIDE" (VT high bailiffs in 2024).
const ALWAYS_LOCAL = /\b(COUNTY|CITY|TOWN|TOWNSHIP|VILLAGE|BOROUGH|PARISH|MUNICIPAL|MAYOR|HIGH BAILIFF|SHERIFF|CORONER|PROBATE|STATE'?S ATTORNEY|ASSISTANT JUDGE|JUSTICE OF THE PEACE|CONSTABLE|ALDERM[AE]N|SELECTBOARD|SCHOOL DISTRICT|SCHOOL BOARD)\b/;

// State-level no matter what local-sounding words follow ("STATE SCHOOL SUPERINTENDENT").
const STRICT_STATE = /^(STATE|STATEWIDE)\b(?!'?S? ATTORNEY|.*DISTRICT COURT)|\bAPPEALS COURT\b|\bCRT OF APPEALS\b|\bSTATEWIDE\b|^CA NO\.? ?\d|SECRETARY OF STATE|ATTORNEY GENERAL|LIEUTENANT GOVERNOR|^GOVERNOR\b|SUPREME COURT|COURT OF (CRIMINAL |CIVIL )?APPEALS?\b|\bAPPELLATE\b|CONSTITUTIONAL AMENDMENT|SCHOOL AND PUBLIC LANDS|OFFICE OF HAWAIIAN AFFAIRS|^(HAWAII|KAUAI|MAUI|MOLOKAI|OAHU|AT-LARGE) RESIDENT TRUSTEE|^AT-LARGE TRUSTEE$|BOARD OF ELEMENTARY AND SECONDARY EDUCATION/;

/** Returns "local" or a reason string for dropping the row. */
function classify(office, dv, district) {
  if (dv === "PRESIDENT" || dv === "SENATE" || dv === "HOUSE") return "federal";
  if (META_OFFICE.test(office)) return "meta";
  if (FEDERAL.test(office)) return "federal";
  const statewideDist = district === "STATEWIDE";
  const localQ = LOCAL_QUAL.test(office);
  if (LEGISLATURE.test(office) && !/\b(COUNTY|CITY|TOWN|VILLAGE|BOROUGH)\b/.test(office)) return "legislature";
  if (STRICT_STATE.test(office) && !/^(COUNTY|CITY|TOWN|VILLAGE)\b/.test(office)) return "state-level";
  if (STATE_LEVEL.test(office) && !localQ) return "state-level";
  if (statewideDist && ALWAYS_LOCAL.test(office) && office.length < 160) return "local";
  if (dv === "STATE") {
    if (statewideDist) return "statewide";
    return LOCAL_QUAL_STRONG.test(office) && office.length < 160 ? "local" : "state-unclassified";
  }
  // LOCAL or blank dataverse (or 2016 local file)
  if (statewideDist && !localQ) return "statewide";
  return "local";
}

// New York City's canvass also lists ballot counts by type (Public Counter, Absentee/Military, Affidavit, Federal,
// Special Presidential, ...) as rows of each contest; they are tallies, not candidates (whole-name match only).
const NONCAND = /^(PUBLIC COUNTER|ABSENTEE ?\/ ?MILITARY|AFFIDAVIT( BALLOTS)?|FEDERAL( BALLOTS)?|SPECIAL PRESIDENTIAL|SPECIAL VOTES|MANUALLY COUNTED EMERGENCY|EMERGENCY BALLOTS|BLANK ?\/ ?VOID)$|(^|\s[-\u2013:]\s*)(OVER ?VOTES?|UNDER ?VOTES?|OVERVOTED?|UNDERVOTED?|OVER-VOTES?|UNDER-VOTES?|BLANK( VOTES?| BALLOTS?)?|BLANKS|VOID|SPOILED|REJECTED( BALLOTS)?|TOTAL( VOTES)?( CAST)?|TOTAL BALLOTS( CAST)?|REGISTERED VOTERS|BALLOTS CAST|TIMES (CAST|BLANK|OVER ?VOTED|UNDER ?VOTED)|EXHAUSTED.*|INVALID.*|NOT ASSIGNED|N\/A|NO VOTE|NOT VOTED|UNRESOLVED WRITE[- ]?INS?|UNASSIGNED WRITE[- ]?INS?)$/;
const GENERIC_WRITEIN = /^(\[?WRITE[- ]?INS?\]?|WRITE[- ]?INS? ?VOTES?|ALL OTHERS|OTHERS?|SCATTER(ING|ED)?|(UN)?QUALIFIED WRITE[- ]?INS?|UNREGISTERED WRITE[- ]?INS?|UN(CERTIFIED|DECLARED) WRITE[- ]?INS?|NON[- ]?CERTIFIED.*|WRITE[- ]?IN \(.*\)|TOTAL WRITE[- ]?INS?.*|.*\bWRITE[- ]?INS|MISC(ELLANEOUS)?|PERSONAL CHOICE|WRITE[- ]?IN CANDIDATES?|ALL WRITE[- ]?INS?|WRITEIN|WI|WRITE IN)$/;
const PREFIXED_YN = /^(.*?\S)\s*[-\u2013:,]+\s*(YES|NO)$/;
const NOTA = /^NONE OF (THESE|THE) CANDIDATES/;

/** "yes" | "no" | null for a ballot-measure choice. */
function yesNo(n) {
  // "TERRY MACCARTHY - YES", "LEVY...YES", "BONDS - NO"
  if (/(^|[\s\-\u2013.:,(])(YES|SI)\)?$/.test(n) && !/\bNO\b/.test(n)) return "yes";
  if (/(^|[\s\-\u2013.:,(])NO\)?$/.test(n) && !/\bYES\b/.test(n)) return "no";
  if (/^(YES|SI|SÍ)\b/.test(n) || /^FOR\b/.test(n) || /^(APPROVE|APPROVAL|IN FAVOR|RETAIN\b|ACCEPT|ADOPT|RATIFY|BONDS?,? YES|TAX,? YES|LEVY,? YES|SHALL BE RETAINED)/.test(n)) return "yes";
  if (/^NO\b/.test(n) || /^(AGAINST|REJECT|DISAPPROVE|NOT RETAIN|DO NOT RETAIN|DON'?T RETAIN|OPPOSED|DENY|BONDS?,? NO|TAX,? NO|LEVY,? NO|SHALL NOT BE RETAINED|REMOVE)/.test(n)) return "no";
  return null;
}
/** Yes share a judge needs to be retained, where it is not a simple majority. */
const RETENTION_SHARE = { IL: 0.6, NM: 0.57 };
/** Edit distance (small strings only). */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Merge "NAME - YES" / "NAME - NO" prefix groups whose names differ only by a source typo ("WILLIAM A YODER - YES" with
 *  "WILLAM A YODER - NO"): a group holding only one side joins the closest group (edit distance <= 2, same surname) that
 *  holds only the other side. The merged contest keeps the Yes line's spelling and lists the other in `spellings`. */
function mergeYnPrefixes(subsets) {
  const sides = (sub) => new Set(sub.real.map((x) => yesNo(x.c.u)));
  const last = (p) => p.replace(/[^A-Z ]/g, "").trim().split(/\s+/).pop();
  const out = [];
  const used = new Set();
  for (let i = 0; i < subsets.length; i++) {
    if (used.has(i)) continue;
    const a = subsets[i];
    const sa = sides(a);
    if (sa.size === 1 && a.prefix.length >= 6) {
      let best = -1, bestD = 3;
      for (let j = i + 1; j < subsets.length; j++) {
        if (used.has(j)) continue;
        const b = subsets[j];
        const sb = sides(b);
        if (sb.size !== 1 || [...sb][0] === [...sa][0] || last(a.prefix) !== last(b.prefix)) continue;
        const d = editDistance(a.prefix, b.prefix);
        if (d < bestD) { best = j; bestD = d; }
      }
      if (best >= 0) {
        used.add(best);
        const b = subsets[best];
        const [yesSub, noSub] = sa.has("yes") ? [a, b] : [b, a];
        out.push({ prefix: yesSub.prefix, real: [...a.real, ...b.real], spellings: [noSub.prefix] });
        continue;
      }
    }
    out.push(a);
  }
  return out;
}
const MEASURE_WORDS = /\b(MEASURE|PROPOSITION|PROP|QUESTION|REFERENDUM|INITIATIVE|AMENDMENT|BOND|BONDS|LEVY|MILLAGE|TAX|ISSUE|CHARTER|ORDINANCE|ANNEX\w*|ALCOHOL|LIQUOR|BEER|WINE|SALES OF|RECALL|ADVISORY|RETENTION|RETAIN|PROPOSAL|REFERRAL|QUESTION)\b/;

function partyOf(pd, ps) {
  const d = (pd || "").toUpperCase().trim();
  const s = (ps || "").toUpperCase().trim();
  if (s === "DEMOCRAT" || /^DEMOCRAT/.test(d)) return "D";
  if (s === "REPUBLICAN" || /^REPUBLICAN/.test(d)) return "R";
  if (s === "LIBERTARIAN" || /^LIBERTARIAN/.test(d)) return "L";
  if (/^GREEN/.test(d)) return "G";
  if (/^(INDEPENDENT|NO PARTY|UNAFFILIATED|NONE$|NO PARTY AFFILIATION|NPA$|INDEPENDENT CANDIDATE)/.test(d)) return "I";
  return "O";
}
function partyLabelOf(pd, party) {
  const d = (pd || "").trim();
  if (!d || d.toUpperCase() === "NA") return undefined;
  const u = d.toUpperCase();
  if ((party === "D" && /^DEMOCRAT(IC)?$/.test(u)) || (party === "R" && u === "REPUBLICAN") || (party === "L" && u === "LIBERTARIAN") || (party === "G" && u === "GREEN")) return undefined;
  if (u === "NONE") return undefined;
  return titleCase(d, true);
}

// ---------------------------------------------------------------------------------------------------------------------
// Streaming readers
// ---------------------------------------------------------------------------------------------------------------------

function parseCsvLine(line) {
  if (line.indexOf('"') < 0) return line.split(",");
  const out = [];
  let f = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(f); f = ""; }
    else f += c;
  }
  out.push(f);
  return out;
}
function countQuotes(s) {
  let n = 0;
  for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) n++;
  return n;
}

/** Stream every CSV/TAB entry of a zip; calls onRow(getter) per data row. */
async function streamZip(file, onRow) {
  const yauzl = (await import("yauzl")).default;
  const zip = await new Promise((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (e, z) => (e ? rej(e) : res(z))));
  const entries = [];
  await new Promise((res, rej) => {
    zip.on("entry", (e) => { entries.push(e); zip.readEntry(); });
    zip.on("end", res);
    zip.on("error", rej);
    zip.readEntry();
  });
  let rows = 0;
  for (const e of entries) {
    if (/^__MACOSX|\/\._/.test(e.fileName) || !/\.(csv|tab|txt)$/i.test(e.fileName)) continue;
    const stream = await new Promise((res, rej) => zip.openReadStream(e, (err, s) => (err ? rej(err) : res(s))));
    const dec = new StringDecoder("utf8");
    let buf = "";
    let header = null;
    let delim = ",";
    let idx = null;
    let pending = "";
    const handle = (line) => {
      if (pending) { line = pending + "\n" + line; pending = ""; }
      if ((countQuotes(line) & 1) === 1) { pending = line; return; }
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (!header) {
        if (line.charCodeAt(0) === 0xfeff) line = line.slice(1);
        delim = (line.split("\t").length > line.split(",").length) ? "\t" : ",";
        header = (delim === "\t" ? line.split("\t") : parseCsvLine(line)).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
        idx = Object.fromEntries(header.map((h, i) => [h, i]));
        return;
      }
      if (!line) return;
      const r = delim === "\t" ? line.split("\t") : parseCsvLine(line);
      if (r.length < header.length - 1) return;
      rows++;
      onRow(r, idx);
    };
    for await (const chunk of stream) {
      buf += dec.write(chunk);
      let start = 0;
      let nl;
      while ((nl = buf.indexOf("\n", start)) >= 0) {
        handle(buf.slice(start, nl));
        start = nl + 1;
      }
      buf = buf.slice(start);
    }
    buf += dec.end();
    if (buf) handle(buf);
    if (pending) { const p = pending; pending = ""; handle(p + '"'); }
  }
  zip.close();
  return rows;
}

async function streamParquet(file, onRow) {
  const hp = await import("hyparquet");
  const f = await hp.asyncBufferFromFile(file);
  const md = await hp.parquetMetadataAsync(f);
  const total = Number(md.num_rows);
  const cols = md.schema.slice(1).map((s) => s.name);
  const idx = Object.fromEntries(cols.map((c, i) => [c.toLowerCase(), i]));
  const STEP = 100000;
  for (let start = 0; start < total; start += STEP) {
    const rows = await hp.parquetReadObjects({ file: f, metadata: md, rowStart: start, rowEnd: Math.min(total, start + STEP) });
    for (const o of rows) onRow(cols.map((c) => (o[c] == null ? "" : String(o[c]))), idx);
  }
  return total;
}

// ---------------------------------------------------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------------------------------------------------

function padFips(v) {
  if (v == null) return "";
  let s = String(v).trim();
  if (!s || s === "NA" || s === "NaN") return "";
  if (/^\d+(\.0+)?$/.test(s)) s = String(parseInt(s, 10));
  if (!/^\d+$/.test(s)) return "";
  return s.length <= 5 ? s.padStart(5, "0") : s.slice(0, 5);
}

/** Per-state accumulator of local rows. */
class StateAcc {
  constructor(st) {
    this.st = st;
    this.races = new Map();
    this.rows = 0;
    this.localRows = 0;
    this.countyNames = new Map(); // fips -> name
    this.allFips = new Set(); // every county seen in the state's rows (any office)
  }
}

function makeRowHandler(year, schema, accFor, diag, ignoreStateDv = false) {
  const genDay = ELECTION_DAY[year];
  return (r, idx) => {
    const g = (k) => { const i = idx[k]; return i === undefined ? "" : (r[i] ?? ""); };
    let st, office, district, dv, cand, pd, ps, mode, votesRaw, fips, county, juris, precinct, stage, special, writein, date, magRaw;
    if (schema === 2016) {
      st = g("state_postal"); office = g("office"); district = g("district"); dv = "LOCAL"; cand = g("candidate");
      pd = g("party"); ps = ""; mode = g("mode"); votesRaw = g("votes"); fips = g("county_fips"); county = g("county_name");
      juris = g("jurisdiction"); precinct = g("precinct"); stage = g("stage"); special = g("special"); writein = g("writein");
      date = genDay; magRaw = "";
    } else {
      st = g("state_po"); office = g("office"); district = g("district"); dv = g("dataverse"); cand = g("candidate");
      pd = g("party_detailed"); ps = g("party_simplified"); mode = g("mode"); votesRaw = g("votes"); fips = g("county_fips");
      county = g("county_name"); juris = g("jurisdiction_name"); precinct = g("precinct"); stage = g("stage"); special = g("special");
      writein = g("writein"); date = g("date") || genDay; magRaw = g("magnitude");
    }
    st = st.trim().toUpperCase();
    const acc = accFor(st);
    if (!acc) return;
    acc.rows++;
    let f5 = padFips(fips);
    const xw = f5 && XW.map.get(f5);
    if (xw && xw.state === st) f5 = xw.to;
    if (f5) acc.allFips.add(f5);
    office = normOffice(office);
    dv = dv.trim().toUpperCase();
    district = district.trim().toUpperCase();
    if (district === "NA" || district === "NULL" || district === "NAN") district = "";
    const cls = classify(office, ignoreStateDv && dv === "STATE" ? "" : dv, district);
    if (diag) {
      const k = cls + "\t" + (dv || "-") + "\t" + office + (cls === "state-unclassified" || cls === "statewide" ? "" : "");
      diag.set(k, (diag.get(k) || 0) + 1);
    }
    if (cls !== "local" || !office) return;
    cand = cand.replace(/\s+/g, " ").trim();
    if (!cand) return;
    const candU = cand.toUpperCase();
    acc.localRows++;
    const stg = /RUNOFF|RUN-OFF/i.test(stage) ? "runoff" : /^PRI/i.test(stage) ? "primary" : "general";
    const recount = /RECOUNT/i.test(stage);
    const sp = /^(TRUE|T|1)$/i.test(special.trim());
    const wi = /^(TRUE|T|1)$/i.test(writein.trim());
    date = (date || genDay).slice(0, 10);
    const key = office + "\x1f" + district + "\x1f" + stg + "\x1f" + (sp ? 1 : 0) + "\x1f" + date + "\x1f" + (recount ? 1 : 0);
    let R = acc.races.get(key);
    if (!R) {
      R = { office, district, stage: stg, special: sp, date, recount, dvLocal: false, mag: 0, cands: [], candIdx: new Map(), pIdx: new Map(), pF: [], pJ: [], votes: new Map() };
      acc.races.set(key, R);
    }
    if (dv === "LOCAL") R.dvLocal = true;
    const mg = parseFloat(magRaw);
    if (mg > R.mag) R.mag = Math.round(mg);
    const ck = candU + (wi ? "\x1fW" : "");
    let ci = R.candIdx.get(ck);
    if (ci === undefined) {
      ci = R.cands.length;
      R.candIdx.set(ck, ci);
      R.cands.push({ u: candU, name: cand, wi, parties: new Map() });
    }
    if (xw && xw.state === st) {
      acc.countyNames.set(f5, xw.name); // the outline's name, not the source's old or split name
      if (!R.xw) R.xw = new Map();
      R.xw.set(f5, (R.xw.get(f5) ?? new Set()).add(xw.note));
    } else if (f5 && !acc.countyNames.has(f5) && county) acc.countyNames.set(f5, county.trim());
    const pk = f5 + "\x1f" + juris.trim().toUpperCase() + "\x1f" + precinct.trim().toUpperCase();
    let pi = R.pIdx.get(pk);
    if (pi === undefined) {
      pi = R.pF.length;
      R.pIdx.set(pk, pi);
      R.pF.push(f5);
      R.pJ.push(juris.trim());
    }
    const vk = pi * 1048576 + ci;
    let v = R.votes.get(vk);
    if (!v) { v = [-1, 0, 0, 0]; R.votes.set(vk, v); } // [TOTAL, other modes, suppressed rows, numeric rows]
    const vr = String(votesRaw).trim();
    if (vr === "*" || vr.toUpperCase() === "S" || vr === "**") v[2]++;
    else {
      let n = parseFloat(vr.replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 0) n = 0;
      n = Math.round(n);
      v[3]++;
      if (/^TOTAL$/i.test(mode.trim())) v[0] = (v[0] < 0 ? 0 : v[0]) + n;
      else v[1] += n;
      const pkey = partyOf(pd, ps) + "\x1f" + (pd || "").trim().toUpperCase();
      const c = R.cands[ci];
      c.parties.set(pkey, (c.parties.get(pkey) || 0) + n + 1);
    }
    if (!R.cands[ci].parties.size && vr) {
      const pkey = partyOf(pd, ps) + "\x1f" + (pd || "").trim().toUpperCase();
      R.cands[ci].parties.set(pkey, 1);
    }
  };
}

function resolved(v) {
  if (v[0] >= 0) return v[0];
  return v[1];
}

/** Split a race key into contests: precincts linked by shared real candidates (union-find), orphans by county. */
function groupPrecincts(R) {
  const n = R.pF.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const linkable = R.cands.map((c) => !c.wi && !NONCAND.test(c.u) && !GENERIC_WRITEIN.test(c.u) && !yesNo(c.u) && !NOTA.test(c.u));
  const owner = new Int32Array(R.cands.length).fill(-1);
  const linked = new Uint8Array(n);
  const pVotes = new Float64Array(n);
  for (const [vk, v] of R.votes) {
    const pi = Math.floor(vk / 1048576);
    const ci = vk - pi * 1048576;
    if (!NONCAND.test(R.cands[ci].u) && !GENERIC_WRITEIN.test(R.cands[ci].u)) pVotes[pi] += resolved(v);
  }
  // a candidate links a precinct only with a real presence there (>= 2 votes and >= 5% of the precinct's votes in this
  // contest), so scattered named write-ins (VT, NJ) do not chain separate county contests together
  for (const [vk, v] of R.votes) {
    const pi = Math.floor(vk / 1048576);
    const ci = vk - pi * 1048576;
    if (!linkable[ci]) continue;
    const val = resolved(v);
    const present = v[3] === 0 && v[2] > 0 ? true : val >= 2 && val >= 0.05 * pVotes[pi];
    if (!present) continue;
    linked[pi] = 1;
    if (owner[ci] < 0) owner[ci] = pi;
    else union(owner[ci], pi);
  }
  // no candidates at all (a measure or retention vote): a named retention is one contest across its counties; other
  // measures are split by county, since generic titles ("PROPOSITION A") repeat across counties
  let anyLinked = false;
  for (let i = 0; i < n; i++) if (linked[i]) { anyLinked = true; break; }
  R.anyLinked = anyLinked;
  if (!anyLinked && /\b(RETAIN|RETENTION|JUDGE|JUSTICE)\b/.test(R.office)) return [Array.from({ length: n }, (_, i) => i)];
  // orphans: attach to the county's largest linked component, else group by county
  const compVotes = new Map();
  for (let i = 0; i < n; i++) if (linked[i]) { const r = find(i); compVotes.set(r, (compVotes.get(r) || 0) + pVotes[i]); }
  const bestByCounty = new Map();
  for (let i = 0; i < n; i++) {
    if (!linked[i]) continue;
    const r = find(i);
    const cur = bestByCounty.get(R.pF[i]);
    if (cur === undefined || compVotes.get(r) > compVotes.get(cur)) bestByCounty.set(R.pF[i], r);
  }
  const countyAnchor = new Map();
  for (let i = 0; i < n; i++) {
    if (linked[i]) continue;
    const best = bestByCounty.get(R.pF[i]);
    if (best !== undefined) { union(best, i); continue; }
    const a = countyAnchor.get(R.pF[i]);
    if (a === undefined) countyAnchor.set(R.pF[i], i);
    else union(a, i);
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let gi = groups.get(r);
    if (!gi) { gi = []; groups.set(r, gi); }
    gi.push(i);
  }
  return [...groups.values()];
}

const r2 = (x) => Math.round(x * 100) / 100;

function placeOf(acc, fipsList, jurisSet) {
  const cname = (f) => {
    const n = acc.countyNames.get(f);
    if (!n) return f;
    let t = titleCase(n, true);
    if (!/\b(County|Parish|Borough|Census Area|City|Municipality|Municipio)$/i.test(t) && acc.st !== "AK" && !(acc.st === "VA" && /City$/i.test(t))) t += acc.st === "LA" ? " Parish" : " County";
    return t;
  };
  const counties = fipsList.filter(Boolean);
  if (!counties.length) return jurisSet.size === 1 ? titleCase([...jurisSet][0], true) : undefined;
  let base = counties.length === 1 ? cname(counties[0]) : counties.length <= 3 ? counties.map(cname).join(", ") : `${counties.slice(0, 2).map(cname).join(", ")} and ${counties.length - 2} more counties`;
  if (counties.length === 1 && jurisSet.size === 1) {
    const j = [...jurisSet][0];
    const cn = (acc.countyNames.get(counties[0]) || "").toUpperCase().replace(/ COUNTY$| PARISH$/, "");
    const ju = j.toUpperCase().replace(/ COUNTY$| PARISH$/, "");
    if (j && ju !== cn) base = `${titleCase(j, true)}, ${base}`;
  }
  return base;
}

/** Build Race objects for one state. */
function buildRaces(acc, year, url, ctx) {
  const races = [];
  const stats = { keys: acc.races.size, multiCounty: 0, suppressed: 0, measures: 0, noWinner: 0, approxMag: 0, empty: 0, collapsed: 0, droppedStatewide: 0 };
  const dropped = [];
  const stCounties = acc.allFips.size;
  const idCount = new Map();
  for (const R of acc.races.values()) {
    const groups = groupPrecincts(R);
    // a measure on the ballot in at least 75% of a state's counties, not labelled LOCAL by MEDSL, is statewide
    if (!R.anyLinked && !R.dvLocal && stCounties >= 6) {
      const kf = new Set(R.pF.filter(Boolean));
      if (kf.size >= Math.max(6, 0.75 * stCounties)) {
        stats.droppedStatewide++;
        if (dropped.length < 30) dropped.push(R.office.slice(0, 100));
        continue;
      }
    }
    const split = groups.length > 1;
    const label0 = placeFirst(cleanOfficeLabel(R.office));
    const officeLabelBase = titleCase(label0, true);
    const officeSlug = "local-" + (officeSlugOf(label0) || "office");
    let mag = R.mag > 0 ? R.mag : magFromOffice(R.office);
    const magKnown = mag > 0;
    if (!magKnown) mag = 1;
    // precinct -> list of [ci, value, v]
    const byP = new Map();
    for (const [vk, v] of R.votes) {
      const pi = Math.floor(vk / 1048576);
      let a = byP.get(pi);
      if (!a) { a = []; byP.set(pi, a); }
      a.push([vk - pi * 1048576, v]);
    }
    for (const grp of groups) {
      const fipsSet = new Set();
      const jurisSet = new Set();
      const cv = new Map(); // ci -> {votes, supp, num, byCounty: Map}
      for (const pi of grp) {
        const f = R.pF[pi];
        if (f) fipsSet.add(f);
        if (R.pJ[pi]) jurisSet.add(R.pJ[pi]);
        for (const [ci, v] of byP.get(pi) || []) {
          let o = cv.get(ci);
          if (!o) { o = { votes: 0, supp: 0, num: 0, by: new Map() }; cv.set(ci, o); }
          const val = resolved(v);
          o.votes += val;
          o.supp += v[2];
          o.num += v[3];
          if (f) o.by.set(f, (o.by.get(f) || 0) + val);
        }
      }
      // candidate list (drop over/under votes, zero-vote placeholders)
      let cands = [];
      let anySupp = false;
      for (const [ci, o] of cv) {
        const c = R.cands[ci];
        if (NONCAND.test(c.u)) continue;
        if (o.votes <= 0 && o.supp === 0) continue;
        const allSupp = o.num === 0 && o.supp > 0;
        if (o.supp > 0) anySupp = true;
        let best = null;
        let bestN = -1;
        for (const [pk, n] of c.parties) if (n > bestN) { best = pk; bestN = n; }
        const [party, pdU] = (best || "O\x1f").split("\x1f");
        cands.push({ ci, c, votes: allSupp ? null : o.votes, sortV: o.votes, by: o.by, party, pdU, generic: GENERIC_WRITEIN.test(c.u), nota: NOTA.test(c.u) });
      }
      if (!cands.length) { stats.empty++; continue; }
      // safety net: a contest on the ballot in at least 75% of a state's counties is statewide, not local
      if (!R.dvLocal && stCounties >= 6 && fipsSet.size >= Math.max(6, 0.75 * stCounties)) {
        stats.droppedStatewide++;
        if (dropped.length < 30) dropped.push(R.office.slice(0, 100));
        continue;
      }
      cands.sort((a, b) => b.sortV - a.sortV);
      const countiesAll = [...fipsSet].sort();
      const realAll = cands.filter((x) => !x.generic && !x.nota);
      // "PICKRELL - YES" / "PICKRELL - NO" for one or more judges under one office name: one measure per name
      const pref = realAll.map((x) => x.c.u.match(PREFIXED_YN));
      let subsets = [{ prefix: "", real: realAll }];
      if (realAll.length && pref.every(Boolean)) {
        const byPrefix = new Map();
        realAll.forEach((x, i) => { const k = pref[i][1].trim(); if (!byPrefix.has(k)) byPrefix.set(k, []); byPrefix.get(k).push(x); });
        subsets = mergeYnPrefixes([...byPrefix].map(([prefix, real]) => ({ prefix, real })));
      }
      for (const sub of subsets) {
      const real = sub.real;
      const counties = sub.prefix ? [...new Set(real.flatMap((x) => [...x.by.keys()]))].sort() : countiesAll;
      const yn = real.map((x) => yesNo(x.c.u));
      const isMeasure = real.length > 0 && yn.every(Boolean) && (yn.includes("yes") && yn.includes("no") || MEASURE_WORDS.test(R.office));
      // place / labels / id
      const place = placeOf(acc, counties, jurisSet);
      let officeLabel = officeLabelBase;
      let raceOffice = officeSlug;
      let placeInOffice = false;
      if (split && place) {
        const pl = place.split(",")[0].replace(/ (County|Parish)$/, "").toUpperCase();
        if (!label0.includes(pl)) {
          // A generic office name used in several places ("COUNTY SHERIFF"), here in one county: the office is that
          // county's ("Wake County Sheriff"), with the same slug as in years whose source names the county itself.
          const one = /^[^,]+ (County|Parish|Borough|Census Area)$/.test(place) ? placeFirst(`${label0} - ${place.toUpperCase()}`) : null;
          if (one && !one.includes(" - ")) {
            officeLabel = titleCase(one, true);
            raceOffice = "local-" + (officeSlugOf(one) || "office");
            placeInOffice = true;
          } else officeLabel = `${officeLabelBase} (${place})`;
        }
      }
      if (sub.prefix) officeLabel += ` - ${titleCase(sub.prefix)}`;
      const seatSlug = R.district ? slug(R.district) : "";
      const parts = [String(year), acc.st, raceOffice];
      if (seatSlug) parts.push(seatSlug);
      if (sub.prefix) parts.push(slug(sub.prefix).slice(0, 40));
      if (split && place && !placeInOffice) parts.push(slug(place.replace(/ and \d+ more counties$/, "")).slice(0, 40));
      if (R.special) parts.push("special");
      if (R.stage !== "general") parts.push(R.stage);
      if (R.date && R.date !== ELECTION_DAY[year]) parts.push(R.date);
      if (R.recount) parts.push("recount");
      let id = parts.join("-");
      const seen = idCount.get(id) || 0;
      idCount.set(id, seen + 1);
      if (seen) id += "-" + (seen + 1);

      const race = { id, year, state: acc.st, office: raceOffice, officeLabel, stage: R.stage, cands: [], total: null, src: SRC_ID, url };
      if (R.date && R.date !== ELECTION_DAY[year]) race.date = R.date;
      if (R.district) race.seat = R.district;
      if (R.special) race.special = true;
      if (place) race.place = place;
      const notes = [];
      if (isMeasure) {
        stats.measures++;
        let yes = 0, no = 0, ySupp = false, nSupp = false;
        const yBy = new Map(), nBy = new Map();
        for (const x of real) {
          const side = yesNo(x.c.u);
          const tgt = side === "yes" ? yBy : nBy;
          if (x.votes === null) { if (side === "yes") ySupp = true; else nSupp = true; }
          if (side === "yes") yes += x.sortV; else no += x.sortV;
          for (const [f, n] of x.by) tgt.set(f, (tgt.get(f) || 0) + n);
        }
        const total = yes + no;
        race.cands = [
          { name: "Yes", party: "O", votes: ySupp && !yes ? null : yes, pct: total ? r2((yes / total) * 100) : null },
          { name: "No", party: "O", votes: nSupp && !no ? null : no, pct: total ? r2((no / total) * 100) : null },
        ];
        race.total = total || null;
        // judicial retention: Illinois needs three-fifths (Ill. Const. art. VI, sec. 12(d)), New Mexico 57% (N.M. Const.
        // art. VI, sec. 33); elsewhere a simple majority
        const isRetention = /\b(RETAIN|RETENTION|RETAINED)\b/.test(`${R.office} ${R.district || ""}`);
        const need = isRetention ? RETENTION_SHARE[acc.st] : undefined;
        race.measure = { title: officeLabel + (R.district ? ` (${R.district})` : ""), yes: race.cands[0].votes, no: race.cands[1].votes, passed: total ? (need ? yes / total >= need : yes > no) : null };
        if (total && need) notes.push(`A judge is retained with at least ${r2(need * 100)}% yes in ${acc.st === "IL" ? "Illinois" : "New Mexico"}; passed is judged by that rule.`);
        else if (total) notes.push("Passed is judged by simple majority; some local measures need a supermajority.");
        if (sub.spellings?.length) notes.push(`The source spells the name "${sub.spellings.map((x) => titleCase(x)).join('", "')}" on the No line and "${titleCase(sub.prefix)}" on the Yes line; both lines are this one retention vote.`);
        if (counties.length > 1) {
          race.byCounty = {};
          for (const f of counties) race.byCounty[f] = [yBy.get(f) ?? 0, nBy.get(f) ?? 0];
        }
      } else {
        // winners: top `mag` among real candidates with votes > 0. A "NAME - YES/NO" subset that is not a measure keeps
        // only its own lines (the other names' lines belong to their own contests).
        const sc = sub.prefix && subsets.length > 1 ? cands.filter((x) => real.includes(x)) : cands;
        const total = sc.reduce((s, x) => s + x.sortV, 0);
        let winners = new Set();
        const eligible = real.filter((x) => x.sortV > 0);
        if (eligible.length) {
          const cut = eligible[Math.min(mag, eligible.length) - 1].sortV;
          for (const x of eligible) if (x.sortV >= cut && winners.size < mag + 5) winners.add(x);
          if (winners.size > mag) notes.push("Tie for the last seat in the source counts.");
        }
        const majorityRule = (acc.st === "LA" || acc.st === "GA") && R.stage === "general";
        if (majorityRule && eligible.length > 1) {
          if (mag === 1) {
            if (!(total > 0 && eligible[0].sortV / total > 0.5)) {
              winners = new Set();
              notes.push(acc.st === "LA" ? "No candidate won a majority; Louisiana holds a runoff, which is not in this file." : "No candidate won a majority; Georgia holds a runoff, which is not in this file.");
            }
          } else {
            winners = new Set();
            notes.push("Multi-seat contest under a majority rule; winners are not marked.");
          }
        }
        if (!winners.size) stats.noWinner++;
        if (!magKnown && eligible.length > 1) stats.approxMag++;
        if (mag > 1) race.seats = mag;
        // collapse write-ins / tiny non-winners
        const many = sc.length > 15;
        const keep = [];
        let other = null;
        for (const x of sc) {
          const share = total > 0 ? x.sortV / total : 0;
          const collapse = !winners.has(x) && (x.generic || ((x.c.wi || many) && share < 0.005));
          if (collapse) {
            if (!other) other = { votes: 0, by: new Map(), n: 0, supp: false };
            other.votes += x.sortV;
            other.n++;
            if (x.votes === null) other.supp = true;
            for (const [f, n] of x.by) other.by.set(f, (other.by.get(f) || 0) + n);
          } else keep.push(x);
        }
        if (other && other.n > 1) stats.collapsed += other.n;
        race.cands = keep.map((x) => {
          const rc = { name: titleCase(x.c.name), party: x.party, votes: x.votes, pct: total > 0 && x.votes !== null ? r2((x.votes / total) * 100) : null };
          const pl = partyLabelOf(x.pdU, x.party);
          if (pl) rc.partyLabel = pl;
          if (winners.has(x)) rc.winner = true;
          if (x.c.wi) rc.writein = true;
          return rc;
        });
        if (other) {
          race.cands.push({ name: other.n === 1 && !GENERIC_WRITEIN.test(sc.find((x) => !keep.includes(x)).c.u) ? "Write-in" : "Write-ins and others", party: "O", votes: other.votes, pct: total > 0 ? r2((other.votes / total) * 100) : null, writein: true });
        }
        race.total = total > 0 || !anySupp ? total : null;
        if (counties.length > 1) {
          race.byCounty = {};
          for (const f of counties) {
            const row = keep.map((x) => x.by.get(f) ?? 0);
            if (other) row.push(other.by.get(f) ?? 0);
            race.byCounty[f] = row;
          }
        }
        if (!magKnown && eligible.length > 1 && year === 2016) notes.push("Seat count not in the 2016 source; one seat assumed unless the office name says otherwise.");
        else if (mag > 1) notes.push(`Winners are the top ${mag} vote-getters (MEDSL's seat count, approximate for local offices).`);
      }
      if (race.byCounty) {
        const sums = race.cands.map((_, i) => Object.values(race.byCounty).reduce((t, row) => t + (row[i] || 0), 0));
        if (sums.some((v, i) => v !== (race.cands[i].votes || 0))) notes.push("Some votes are not assigned to a county in the source, so the county figures do not add up to the total.");
      }
      if (counties.length) race.counties = counties;
      if (R.xw) {
        const xwNotes = new Set(counties.flatMap((f) => [...(R.xw.get(f) ?? [])]).filter(Boolean));
        if (xwNotes.size) notes.push(`County codes mapped to the 2017 county outlines: ${[...xwNotes].join(" ")}`);
      }
      if (counties.length > 1) stats.multiCounty++;
      if (anySupp) { stats.suppressed++; notes.push("Some precinct counts are suppressed (*) in the source; totals are lower bounds."); }
      if (R.recount) notes.push("Recount figures.");
      if (notes.length) race.note = notes.join(" ");
      races.push(race);
      }
    }
  }
  races.sort((a, b) => a.officeLabel.localeCompare(b.officeLabel) || String(a.seat || "").localeCompare(String(b.seat || ""), undefined, { numeric: true }) || a.id.localeCompare(b.id));
  if (dropped.length) stats.droppedOffices = dropped;
  return { races, stats };
}

// ---------------------------------------------------------------------------------------------------------------------
// Coverage notes
// ---------------------------------------------------------------------------------------------------------------------

const STATE_NOTES = {
  PA: "Pennsylvania elects county, municipal and school officials in odd-numbered years, so the even-year November ballot has few or no local contests.",
  WI: "Wisconsin holds most local elections in April, which MEDSL does not cover.",
  TN: "Tennessee holds most county elections in August, which MEDSL does not cover.",
  IL: "Illinois holds municipal, township and school elections in April of odd-numbered years, which are not covered.",
  MO: "Missouri holds most municipal and school elections in April, which are not covered.",
  TX: "Texas holds most city and school elections in May, which are not covered.",
  OK: "Oklahoma holds most school and municipal elections in the spring, which are not covered.",
  MI: "Many Michigan cities elect officials in odd-numbered years, which are not covered.",
  NJ: "Many New Jersey municipal and school elections are held in May or in odd-numbered years, which are not covered.",
  NY: "New York towns and cities often elect officials in odd-numbered years, which are not covered.",
  MN: "Many Minnesota cities elect officials in odd-numbered years, which are not covered.",
  OH: "Ohio elects municipal and school officials in odd-numbered years, which are not covered.",
  VA: "Many Virginia localities held elections in May or in odd-numbered years before 2022, which are not covered.",
  WA: "Washington elects city, school and special-district officials in odd-numbered years, which are not covered.",
  CO: "Colorado municipal and school elections are mostly in odd-numbered years or April, which are not covered.",
  KS: "Kansas moved city and school elections to odd-year Novembers in 2017; those are not covered.",
  LA: "Louisiana's November election is an open contest; races without a majority winner go to a December runoff, which is not in this file.",
  GA: "Georgia requires a majority in general elections; runoffs and the May nonpartisan elections (most judges and school boards) are not in this file.",
  WY: "MEDSL's Wyoming files carry almost no local contests apart from judicial retention votes.",
  CT: "Connecticut elects municipal officials in odd-numbered years, which are not covered.",
  MA: "Most Massachusetts town elections are held in the spring, which are not covered.",
  NH: "Most New Hampshire town elections are held at March town meetings, which are not covered.",
  ME: "Many Maine town elections are held in March or June, which are not covered.",
  VT: "Vermont town elections are held at March town meetings, which are not covered.",
  CA: "Some California cities and districts still hold elections outside November, which are not covered.",
  AZ: "Some Arizona cities hold elections in the spring, which are not covered.",
  NE: "Some Nebraska villages hold elections in the spring, which are not covered.",
  FL: "Many Florida cities hold elections outside November, which are not covered.",
  NC: "North Carolina cities and towns mostly elect officials in odd-numbered years, which are not covered.",
  IN: "Some Indiana towns elect officials in odd-numbered years, which are not covered.",
  KY: "",
  AL: "Alabama municipal elections are held in August, which are not covered.",
  AR: "Some Arkansas school elections are held in May, which are not covered.",
  IA: "Iowa city and school elections are held in odd-year Novembers, which are not covered.",
  ID: "Idaho city elections are held in odd-year Novembers, which are not covered.",
  UT: "Utah municipal elections are held in odd-numbered years, which are not covered.",
  MT: "Montana municipal elections are held in odd-numbered years, which are not covered.",
  OR: "Some Oregon special-district elections are held in May, which are not covered.",
  SC: "Many South Carolina municipal elections are held outside November, which are not covered.",
  MS: "Mississippi municipal elections are held in odd-numbered years, which are not covered.",
  NV: "",
  NM: "New Mexico municipal elections are held in odd-year Novembers since 2019, which are not covered.",
  SD: "Most South Dakota municipal and school elections are held in the spring, which are not covered.",
  ND: "North Dakota city and school elections are held in June, which are not covered.",
  HI: "",
  DE: "Delaware municipal and school board elections are held in the spring, which are not covered.",
  MD: "Some Maryland municipalities hold elections outside November, which are not covered.",
  RI: "",
  WV: "West Virginia municipal elections are held in the spring or odd-numbered years, which are not covered.",
  AK: "Alaska borough and city elections are held in October, which are not covered.",
  DC: "",
};

/** "Nov 8, 2022": the site's own date format (src/lib/format.ts fmtDate), so data notes read like the rest of the UI. */
function fmtDate(iso) {
  return fmtDay(String(iso).slice(0, 10));
}

/**
 * Race ids an earlier build published that this build gives another id (office names normalised, contests renamed):
 * public/data/local/YYYY/XX-renamed.json = { renamed: { oldId: newId } }, so old links can be sent on. Kept across
 * builds; a contest is matched by its seat, stage, date, counties, candidates and votes. Call before overwriting outFile.
 */
function writeRenames(outFile, races) {
  const renFile = outFile.replace(/\.json$/, "-renamed.json");
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const prev = read(outFile);
  const old = read(renFile)?.renamed ?? {};
  const now = new Set(races.map((r) => r.id));
  const sig = (r) => JSON.stringify([r.seat ?? "", r.stage, !!r.special, r.date ?? "", (r.counties ?? []).join(","), (r.cands ?? []).map((c) => [c.name, c.votes]), r.measure ? [r.measure.yes, r.measure.no] : null]);
  const bySig = new Map();
  for (const r of races) { const k = sig(r); bySig.set(k, bySig.has(k) ? null : r.id); }
  const out = {};
  for (const r of prev?.races ?? []) if (!now.has(r.id)) { const t = bySig.get(sig(r)); if (t) out[r.id] = t; }
  for (const [o, n] of Object.entries(old)) if (!now.has(o) && !out[o]) { const t = now.has(n) ? n : out[n]; if (t) out[o] = t; }
  if (Object.keys(out).length) fs.writeFileSync(renFile, JSON.stringify({ generatedAt: new Date().toISOString(), renamed: out }));
  else if (fs.existsSync(renFile) && prev) fs.unlinkSync(renFile);
}

function coverageText({ year, st, races, stats, noSource, sourceAsOf, perStateSupplement }) {
  const name = STATE_NAME[st];
  const day = fmtDate(ELECTION_DAY[year]);
  const parts = [];
  if (noSource) {
    if (year === 2026) parts.push(`MEDSL has not yet published ${year} precinct returns for ${name}${sourceAsOf ? ` (checked against its repository as of ${fmtDate(sourceAsOf)})` : ""}. MEDSL is adding states one at a time.`);
    else if (year === 2020) parts.push(`No ${year} local file for ${name} in the older (March 2022) copy of MEDSL's 2020 returns that can be downloaded without a guestbook.`);
    else if (year === 2016) parts.push(`MEDSL's 2016 local precinct file has no contests for ${name}.`);
    else if (year === 2018) parts.push(`MEDSL's 2018 national local precinct file has no contests for ${name}.`);
    else parts.push(`MEDSL has no ${year} file for ${name}.`);
  } else if (!races) {
    parts.push(`MEDSL's ${year} returns for ${name} contain no local contests.`);
  } else {
    let src;
    if (year === 2016) src = "MEDSL's 2016 precinct-level local returns";
    else if (year === 2018) src = perStateSupplement ? `MEDSL's 2018 ${name} precinct file (local races there are labelled as state races)` : "MEDSL's 2018 national local precinct file";
    else if (year === 2020) src = "an older (March 2022) version of MEDSL's 2020 precinct returns; the current version sits behind a Harvard Dataverse guestbook, so some contests and counts may differ from it";
    else if (year === 2026) src = `MEDSL's ${year} precinct returns as published so far${sourceAsOf ? ` (source updated ${fmtDate(sourceAsOf)})` : ""}; preliminary and subject to change`;
    else src = `MEDSL's ${year} precinct returns`;
    parts.push(`${races.toLocaleString("en-US")} local contests on the ${day} ballot in ${name}, from ${src}.`);
    if (year === 2022 || year === 2024 || year === 2026 || perStateSupplement) parts.push("Contests were sorted from state and federal ones by office name, so a few may be misfiled.");
    parts.push("Winners are the top vote-getters for the number of seats MEDSL lists, which it calls approximate for local offices.");
    if (stats?.suppressed) parts.push(`${stats.suppressed.toLocaleString("en-US")} contests include precinct counts the source suppresses (*); their totals are lower bounds.`);
  }
  parts.push("Only contests on the November general-election ballot are covered; odd-year, spring and runoff elections are not.");
  if (STATE_NOTES[st]) parts.push(STATE_NOTES[st]);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Worker: process one source file
// ---------------------------------------------------------------------------------------------------------------------

async function processTask(task) {
  const t0 = Date.now();
  const { year, file, url, schema, states: wantStates, excludeStates, perStateSupplement, sourceAsOf, diagOn } = task;
  const accs = new Map();
  const want = wantStates ? new Set(wantStates) : null;
  const excl = excludeStates ? new Set(excludeStates) : null;
  const accFor = (st) => {
    if (!STATE_NAME[st]) return null;
    if (want && !want.has(st)) return null;
    if (excl && excl.has(st)) return null;
    let a = accs.get(st);
    if (!a) { a = new StateAcc(st); accs.set(st, a); }
    return a;
  };
  const diag = diagOn ? new Map() : null;
  // 2018 IN/IL per-state files label local races STATE, so classify those by office name alone
  const handler = makeRowHandler(year, schema, accFor, diag, !!perStateSupplement);
  const rows = file.endsWith(".parquet") ? await streamParquet(file, handler) : await streamZip(file, handler);
  const results = {};
  const statesOut = want ? [...want] : [...accs.keys()];
  for (const st of statesOut) {
    const acc = accs.get(st) || new StateAcc(st);
    const { races, stats } = buildRaces(acc, year, url, task);
    const doc = {
      state: st, generatedAt: new Date().toISOString(), kind: "local", year, races,
      coverage: coverageText({ year, st, races: races.length, stats, sourceAsOf, perStateSupplement }),
    };
    const json = JSON.stringify(doc);
    const outFile = path.join(OUT, String(year), `${st}.json`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    writeRenames(outFile, races);
    fs.writeFileSync(outFile, json);
    results[st] = { races: races.length, bytes: Buffer.byteLength(json), rows: acc.rows, localRows: acc.localRows, stats };
  }
  return { results, rows, ms: Date.now() - t0, diag: diag ? [...diag.entries()] : null };
}

if (!isMainThread) {
  processTask(workerData).then(
    (r) => parentPort.postMessage({ ok: true, r }),
    (e) => parentPort.postMessage({ ok: false, error: String(e && e.stack || e) }),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Main: listing, downloads, incremental planning, worker pool, index
// ---------------------------------------------------------------------------------------------------------------------

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { years: Object.keys(YEARS).map(Number), states: null, force: false, offline: false, diag: false, jobs: Math.max(1, Math.min(6, os.cpus().length - 1)) };
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    const val = () => (k.includes("=") ? k.split("=")[1] : a[++i]);
    if (k.startsWith("--years")) o.years = val().split(",").map(Number).filter((y) => YEARS[y]);
    else if (k.startsWith("--states")) o.states = val().toUpperCase().split(",").filter((s) => STATE_NAME[s]);
    else if (k === "--force") o.force = true;
    else if (k === "--offline") o.offline = true;
    else if (k === "--diag") o.diag = true;
    else if (k.startsWith("--jobs")) o.jobs = Math.max(1, Number(val()) || 1);
    else if (k === "--help" || k === "-h") { console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(0, 32).join("\n")); process.exit(0); }
  }
  return o;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gitBlobSha(file) {
  const size = fs.statSync(file).size;
  const h = crypto.createHash("sha1");
  h.update(`blob ${size}\0`);
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(1 << 20);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest("hex");
}

/** List files (path -> {sha,size}) of a repo ref via a blobless shallow git fetch; falls back to the GitHub trees API. */
async function listRepo(repo, ref) {
  const dir = path.join(RAW, ".git", repo.replace("/", "__"));
  try {
    if (!fs.existsSync(path.join(dir, "HEAD"))) {
      fs.mkdirSync(dir, { recursive: true });
      execFileSync("git", ["init", "-q", "--bare", dir]);
      execFileSync("git", ["-C", dir, "remote", "add", "origin", `https://github.com/${repo}.git`]);
    }
    execFileSync("git", ["-C", dir, "-c", `http.userAgent=${UA}`, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", ref], { stdio: ["ignore", "ignore", "pipe"], timeout: 120000 });
    const commit = execFileSync("git", ["-C", dir, "rev-parse", "FETCH_HEAD"]).toString().trim();
    const date = execFileSync("git", ["-C", dir, "log", "-1", "--format=%cI", "FETCH_HEAD"]).toString().trim();
    // no "-l": asking for sizes makes git lazily fetch every blob of a partial clone
    const out = execFileSync("git", ["-C", dir, "ls-tree", "-r", "FETCH_HEAD"], { maxBuffer: 64 << 20 }).toString();
    const files = new Map();
    for (const line of out.split("\n")) {
      const m = line.match(/^\d+ blob ([0-9a-f]{40})\t(.+)$/);
      if (m) files.set(m[2], { sha: m[1], size: 0 });
    }
    return { commit, date, files };
  } catch (e) {
    console.warn(`  git listing failed for ${repo}@${ref} (${String(e.message).split("\n")[0]}); trying the GitHub API`);
  }
  const headers = { "User-Agent": UA, Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const cr = await fetchRetry(`https://api.github.com/repos/${repo}/commits/${ref}`, { headers });
  const c = await cr.json();
  const tr = await fetchRetry(`https://api.github.com/repos/${repo}/git/trees/${c.sha}?recursive=1`, { headers });
  const t = await tr.json();
  const files = new Map();
  for (const e of t.tree || []) if (e.type === "blob") files.set(e.path, { sha: e.sha, size: e.size });
  return { commit: c.sha, date: c.commit?.committer?.date || "", files };
}

async function fetchRetry(url, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { "User-Agent": UA, ...(opts.headers || {}) } });
      if (r.ok) return r;
      last = new Error(`HTTP ${r.status} for ${url}`);
      if (r.status === 404) throw last;
    } catch (e) {
      last = e;
      if (String(e.message).includes("HTTP 404")) throw e;
    }
    await sleep(2000 * 2 ** i);
  }
  throw last;
}

async function download(url, dest, expectSha) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + ".part";
  const r = await fetchRetry(url);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
  const sha = gitBlobSha(tmp);
  if (expectSha && sha !== expectSha) {
    // GitHub LFS pointer or a changed file mid-run: keep it but warn
    console.warn(`  warning: ${path.basename(dest)} blob sha ${sha.slice(0, 10)} != tree ${expectSha.slice(0, 10)}`);
  }
  fs.renameSync(tmp, dest);
  await sleep(500); // polite pacing between downloads
  return sha;
}

function readJson(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return dflt; }
}

function runWorker(task) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: task, resourceLimits: { maxOldGenerationSizeMb: 6144 } });
    w.once("message", (m) => (m.ok ? resolve(m.r) : reject(new Error(m.error))));
    w.once("error", reject);
    w.once("exit", (code) => { if (code !== 0) reject(new Error(`worker exited ${code}`)); });
  });
}

async function pool(tasks, n, fn) {
  const results = [];
  let i = 0;
  const run = async () => {
    while (i < tasks.length) {
      const k = i++;
      results[k] = await fn(tasks[k], k);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, run));
  return results;
}

async function main() {
  const opt = parseArgs();
  const T0 = Date.now();
  fs.mkdirSync(RAW, { recursive: true });
  const manifest = readJson(MANIFEST, { version: 1, entries: {} });
  manifest.entries ||= {};
  const tasks = [];
  const emptyStates = []; // [year, st, reason, sourceAsOf]
  const srcInfo = {}; // year -> st -> {url, sha}

  for (const year of opt.years) {
    const Y = YEARS[year];
    console.log(`${year}: listing ${Y.repo}@${Y.ref.slice(0, 10)}`);
    let listing = null;
    if (!opt.offline) {
      try { listing = await listRepo(Y.repo, Y.ref); } catch (e) { console.warn(`  listing failed: ${e.message}; using cached files`); }
    }
    const rawDir = path.join(RAW, String(year));
    fs.mkdirSync(rawDir, { recursive: true });
    const commit = listing?.commit || (Y.pinned ? Y.ref : manifest.entries[`${year}/commit`] || null);
    if (listing?.commit) manifest.entries[`${year}/commit`] = listing.commit;
    const asOf = listing?.date || manifest.entries[`${year}/asOf`] || "";
    if (listing?.date) manifest.entries[`${year}/asOf`] = listing.date;
    const rawUrl = (p) => `https://raw.githubusercontent.com/${Y.repo}/${commit || Y.ref}/${p}`;
    // sources: [{key, path, states|null, exclude, st}]
    const sources = [];
    if (Y.national) sources.push({ key: `${year}/national`, path: Y.national, national: true });
    if (Y.perState) {
      let paths;
      if (listing) paths = [...listing.files.keys()].filter((p) => Y.perState.test(p));
      else paths = fs.readdirSync(rawDir).filter((f) => !Y.national || path.basename(Y.national) !== f).map((f) => `individual_states/${f}`).filter((p) => Y.perState.test(p));
      for (const p of paths) {
        const st = p.match(Y.perState)[1].toUpperCase();
        if (!STATE_NAME[st]) continue;
        if (Y.only && !Y.only.includes(st)) continue;
        sources.push({ key: `${year}/${st}`, path: p, st });
      }
    }
    const supplementStates = Y.national && Y.perState ? sources.filter((s) => s.st).map((s) => s.st) : [];
    const covered = new Set();
    for (const s of sources) {
      const local = path.join(rawDir, path.basename(s.path));
      const remote = listing?.files.get(s.path);
      let sha = remote?.sha || null;
      const prev = manifest.entries[s.key];
      // ensure raw file present and current
      let have = fs.existsSync(local);
      let localSha = have ? (prev?.file === local && prev?.mtime === fs.statSync(local).mtimeMs ? prev.localSha : gitBlobSha(local)) : null;
      if (sha && localSha !== sha && !opt.offline) {
        console.log(`  downloading ${s.path}${remote.size ? ` (${(remote.size / 1e6).toFixed(1)} MB)` : ""}`);
        try { localSha = await download(rawUrl(s.path), local, sha); have = true; } catch (e) { console.warn(`  download failed: ${e.message}`); }
      }
      if (!have) { console.warn(`  missing ${s.path}; skipped`); continue; }
      if (!sha) sha = localSha;
      const url = rawUrl(s.path);
      const states = s.national ? null : [s.st];
      if (s.national) {
        // which states does this national file feed? recorded after processing; use prev or all
        for (const st of prev?.states || []) if (!supplementStates.includes(st)) covered.add(st);
      } else covered.add(s.st);
      const outsExist = (sts) => sts.every((st) => fs.existsSync(path.join(OUT, String(year), `${st}.json`)));
      const upToDate = prev && prev.sha === sha && prev.version === BUILD_VERSION && outsExist(prev.states || states || []);
      const wantThis = !opt.states || (s.national ? true : opt.states.includes(s.st));
      for (const st of s.national ? (prev?.states || []) : [s.st]) {
        if (!s.national || !supplementStates.includes(st)) { (srcInfo[year] ||= {})[st] = { url, sha }; }
      }
      if (!wantThis) continue;
      if (upToDate && !opt.force) { console.log(`  ${s.key}: unchanged (${sha.slice(0, 10)}), skipped`); continue; }
      tasks.push({
        year, key: s.key, file: local, url, sha, schema: Y.schema || 0, sourceAsOf: asOf,
        states: s.national ? (opt.states ? opt.states.filter((x) => !supplementStates.includes(x)) : null) : states,
        excludeStates: s.national ? supplementStates : null,
        perStateSupplement: !!(Y.national && !s.national), diagOn: opt.diag, localSha,
        mtime: fs.statSync(local).mtimeMs, national: !!s.national,
      });
    }
    manifest.entries[`${year}/listed`] = listing ? [...new Set(sources.map((s) => s.st).filter(Boolean))] : manifest.entries[`${year}/listed`] || [];
    emptyStates.push({ year, covered, asOf, hasNational: !!Y.national });
  }

  // national tasks are the largest: start them first
  tasks.sort((a, b) => (b.national ? 1 : 0) - (a.national ? 1 : 0) || fs.statSync(b.file).size - fs.statSync(a.file).size);
  console.log(`processing ${tasks.length} source files with ${opt.jobs} workers`);
  const diagAll = {};
  const timings = [];
  await pool(tasks, opt.jobs, async (t) => {
    const r = await runWorker(t);
    const sts = Object.keys(r.results);
    const nRaces = sts.reduce((s, st) => s + r.results[st].races, 0);
    console.log(`  ${t.key}: ${r.rows.toLocaleString()} rows -> ${nRaces.toLocaleString()} races in ${sts.length} state(s), ${(r.ms / 1000).toFixed(1)}s`);
    timings.push([t.key, r.ms, r.rows]);
    const prevStates = manifest.entries[t.key]?.states || [];
    manifest.entries[t.key] = {
      sha: t.sha, version: BUILD_VERSION, file: t.file, localSha: t.localSha, mtime: t.mtime, url: t.url,
      states: t.national ? [...new Set([...(t.states ? prevStates : []), ...sts])].sort() : sts,
      processedAt: new Date().toISOString(), rows: r.rows,
      perState: { ...(t.national && t.states ? manifest.entries[t.key]?.perState : {}), ...Object.fromEntries(sts.map((st) => [st, { races: r.results[st].races, bytes: r.results[st].bytes, stats: r.results[st].stats }])) },
    };
    for (const st of sts) (srcInfo[t.year] ||= {})[st] = { url: t.url, sha: t.sha };
    if (r.diag) {
      const d = (diagAll[t.year] ||= new Map());
      for (const [k, n] of r.diag) d.set(k, (d.get(k) || 0) + n);
    }
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1));
  });

  // empty files for states with no source file in a year (or no local rows in a national file)
  for (const { year, covered, asOf, hasNational } of emptyStates) {
    const natStates = new Set(manifest.entries[`${year}/national`]?.states || []);
    for (const st of ALL_ST) {
      if (opt.states && !opt.states.includes(st)) continue;
      const has = covered.has(st) || natStates.has(st) || Object.keys(manifest.entries).some((k) => k === `${year}/${st}`);
      const outFile = path.join(OUT, String(year), `${st}.json`);
      if (has && fs.existsSync(outFile)) continue;
      const coverage = coverageText({ year, st, races: 0, noSource: true, sourceAsOf: asOf });
      const prev = readJson(outFile, null);
      if (prev && prev.coverage === coverage && prev.races?.length === 0) continue;
      const doc = { state: st, generatedAt: new Date().toISOString(), kind: "local", year, races: [], coverage };
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(doc));
    }
    void hasNational;
  }

  // diag
  for (const [year, d] of Object.entries(diagAll)) {
    const byCls = {};
    for (const [k, n] of d) {
      const [cls, dv, office] = k.split("\t");
      (byCls[cls] ||= []).push([office, dv, n]);
    }
    for (const c of Object.keys(byCls)) byCls[c] = byCls[c].sort((a, b) => b[2] - a[2]).slice(0, c === "local" ? 600 : 1500);
    fs.writeFileSync(path.join(RAW, `diag-${year}.json`), JSON.stringify(byCls, null, 1));
  }

  // index (from files on disk, so partial runs keep the full picture). The source file of a state-year comes from this
  // run or the download manifest in data/raw; without them (a CI checkout refreshing 2026 only) the previous index has it.
  const prevIndex = readJson(path.join(OUT, "index.json"), null);
  const index = {
    generatedAt: new Date().toISOString(),
    src: SRC_ID,
    source: "MIT Election Data and Science Lab, official precinct returns (CC0 1.0; 2016 repository MIT licence)",
    sourceUrl: "https://github.com/MEDSL",
    note: "Local contests on the November general-election ballot, 2016–2026, as compiled by MEDSL. Odd-year, spring and runoff elections are not covered. 2020 comes from an older (March 2022) MEDSL version. 2026 is preliminary and grows as MEDSL adds states.",
    local: {},
    sources: {},
    noLocalRows: {},
    notPublished: {},
    totals: {},
  };
  for (const year of Object.keys(YEARS)) {
    const dir = path.join(OUT, year);
    if (!fs.existsSync(dir)) continue;
    const yl = (index.local[year] = {});
    let races = 0, bytes = 0, states = 0, multi = 0;
    for (const f of fs.readdirSync(dir).filter((f) => /^[A-Z]{2}\.json$/.test(f)).sort()) {
      const st = f.slice(0, 2);
      const full = path.join(dir, f);
      const doc = readJson(full, null);
      if (!doc) continue;
      const b = fs.statSync(full).size;
      yl[st] = { races: doc.races.length, bytes: b };
      races += doc.races.length; bytes += b;
      multi += doc.races.filter((r) => r.counties && r.counties.length > 1).length;
      if (doc.races.length) states++;
      else if (/has not yet published|No \d+ local file|has no contests|has no \d+ file/.test(doc.coverage)) (index.notPublished[year] ||= []).push(st);
      else (index.noLocalRows[year] ||= []).push(st);
      const si = srcInfo[year]?.[st] || null;
      const m = Object.values(manifest.entries).find((e) => e && e.url && e.states?.includes?.(st) && e.url.includes(YEARS[year].repo) && (!e.perState || e.perState[st]));
      const url = si?.url || m?.url || prevIndex?.sources?.[year]?.[st];
      if (url) (index.sources[year] ||= {})[st] = url;
    }
    index.totals[year] = { states, races, bytes, multiCounty: multi };
  }
  const idxJson = JSON.stringify(index);
  fs.writeFileSync(path.join(OUT, "index.json"), idxJson);
  manifest.version = 1;
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1));
  for (const [y, t] of Object.entries(index.totals)) console.log(`${y}: ${t.states} states with local contests, ${t.races.toLocaleString()} races, ${(t.bytes / 1e6).toFixed(2)} MB`);
  console.log(`done in ${((Date.now() - T0) / 1000).toFixed(1)}s`);
}

if (isMainThread) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
