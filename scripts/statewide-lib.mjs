// Shared helpers for the statewide-elections pipeline (scripts/fetch-statewide.mjs and scripts/statewide-*.mjs):
// the office registry, office classification of free-text office names, party buckets, name casing and race ids.

export const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
export const NAME_TO_ABBR = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n, a]));

// ---------------------------------------------------------------------------
// Office registry. Order matters: the first pattern that matches an office name wins.
// kind uses OfficeKind from src/lib/datafiles.ts.
// ---------------------------------------------------------------------------
export const OFFICES = [
  { slug: "lieutenant_governor", label: "Lieutenant Governor", kind: "executive", re: /LIEUTENANT GOVERNOR|LT\.? GOVERNOR|LIEUTENANT GUBERNATORIAL|LIEUTENANT-GOVERNOR/ },
  { slug: "court_of_criminal_appeals", label: "Court of Criminal Appeals", kind: "judicial", re: /COURT OF CRIMINAL APPEALS|CRIMINAL (COURT OF )?APPEALS/ },
  { slug: "court_of_civil_appeals", label: "Court of Civil Appeals", kind: "judicial", re: /COURT OF CIVIL APPEALS|CIVIL (COURT OF )?APPEALS/ },
  { slug: "commonwealth_court", label: "Commonwealth Court", kind: "judicial", re: /COMMONWEALTH COURT/ },
  { slug: "superior_court", label: "Superior Court", kind: "judicial", re: /SUPERIOR COURT/ },
  { slug: "court_of_appeals", label: "Court of Appeals", kind: "judicial", re: /COURT OF APPEALS?\b|APPELLATE COURT|APPEALS COURT|COURT OF SPECIAL APPEALS|INTERMEDIATE COURT/ },
  { slug: "supreme_court", label: "Supreme Court", kind: "judicial", re: /SUPREME COURT|SUPREME JUDICIAL COURT|CHIEF JUSTICE|ASSOCIATE JUSTICE|\bJUSTICE\b/ },
  { slug: "governor", label: "Governor", kind: "executive", re: /^(?!.*BOARD OF GOVERNORS).*(\bGOVERNOR\b|GUBERNATORIAL)/ },
  { slug: "attorney_general", label: "Attorney General", kind: "executive", re: /ATTORNEY GENERAL/ },
  { slug: "secretary_of_state", label: "Secretary of State", kind: "executive", re: /SECRETARY OF (THE )?STATE|SECRETARY OF THE COMMONWEALTH/ },
  { slug: "chief_financial_officer", label: "Chief Financial Officer", kind: "executive", re: /CHIEF FINANCIAL OFFICER/ },
  { slug: "treasurer", label: "Treasurer", kind: "executive", re: /TREASURER/ },
  { slug: "auditor", label: "Auditor", kind: "executive", re: /AUDITOR/ },
  { slug: "comptroller", label: "Comptroller", kind: "executive", re: /COMPTROLLER|CONTROLLER/ },
  { slug: "superintendent_of_public_instruction", label: "Superintendent of Public Instruction", kind: "executive", re: /SUPERINTENDENT|COMMISSIONER OF EDUCATION|SCHOOLS CHIEF/ },
  { slug: "agriculture_commissioner", label: "Commissioner of Agriculture", kind: "executive", re: /AGRICULTUR/ },
  { slug: "insurance_commissioner", label: "Insurance Commissioner", kind: "executive", re: /INSURANCE/ },
  { slug: "labor_commissioner", label: "Labor Commissioner", kind: "executive", re: /\bLABOU?R\b/ },
  { slug: "land_commissioner", label: "Land Commissioner", kind: "executive", re: /PUBLIC LANDS|STATE LANDS|LAND COMMISSIONER|LAND OFFICE|COMMISSIONER OF (THE )?(GENERAL )?LAND|SCHOOL AND PUBLIC LANDS/ },
  { slug: "railroad_commission", label: "Railroad Commission", kind: "executive", re: /RAILROAD/ },
  { slug: "corporation_commission", label: "Corporation Commission", kind: "executive", re: /CORPORATION COMMISSION/ },
  { slug: "public_service_commission", label: "Public Service Commission", kind: "executive", re: /PUBLIC SERVICE COMMISSION|PUBLIC UTILIT|PUBLIC REGULATION COMMISSION|UTILITIES COMMISSION|\bPSC\b|PUBLIC SERVICE COMMISSIONER/ },
  { slug: "mine_inspector", label: "Mine Inspector", kind: "executive", re: /MINE INSPECTOR/ },
  { slug: "tax_commissioner", label: "Tax Commissioner", kind: "executive", re: /TAX COMMISSIONER|COMMISSIONER OF REVENUE/ },
  { slug: "adjutant_general", label: "Adjutant General", kind: "executive", re: /ADJUTANT GENERAL/ },
  { slug: "board_of_education", label: "State Board of Education", kind: "executive", re: /BOARD OF (ELEMENTARY AND SECONDARY )?EDUCATION|EDUCATION BOARD/ },
  { slug: "university_regents", label: "University Regents and Trustees", kind: "executive", re: /REGENT|UNIVERSITY|BOARD OF TRUSTEES|BOARD OF GOVERNORS|COMMUNITY COLLEGE/ },
  { slug: "hawaiian_affairs_trustee", label: "Office of Hawaiian Affairs Trustee", kind: "executive", re: /HAWAIIAN AFFAIRS/ },
  { slug: "mayor", label: "Mayor", kind: "executive", re: /^MAYOR/ },
  { slug: "council_chair", label: "Council Chair", kind: "legislative", re: /CHAIRMAN OF THE COUNCIL|COUNCIL CHAIR/ },
  { slug: "council_at_large", label: "Council At-Large", kind: "legislative", re: /AT[- ]LARGE MEMBER OF THE COUNCIL|COUNCIL AT[- ]LARGE|AT-LARGE COUNCIL/ },
  { slug: "retention", label: "Judicial retention", kind: "retention", re: /RETENTION|\bRETAIN/ },
  { slug: "ballot_measure", label: "Ballot measure", kind: "measure", re: null },
];
export const OFFICE_BY_SLUG = Object.fromEntries(OFFICES.map((o) => [o.slug, o]));

/** Office names that are never statewide offices for this file (federal, legislative, local or bookkeeping rows). */
export const NOT_STATEWIDE = /UNITED STATES|U\.S\.|^US |PRESIDENT|CONGRESS|SENATE|HOUSE OF|STATE HOUSE|STATE REPRESENTATIVE|ASSEMBLY|DELEGATE|LEGISLAT|STRAIGHT|REGISTERED|BALLOTS CAST|TURNOUT|TOTAL VOTES|TIMES (CAST|COUNTED)|COUNTY|CITY|MUNICIPAL|SHERIFF|CORONER|CLERK|DISTRICT ATTORNEY|STATE'S ATTORNEY|PROSECUTING|SCHOOL DISTRICT|TOWNSHIP|VILLAGE|PARISH|CONSTABLE|JUSTICE OF THE PEACE|PROBATE|MAGISTRATE|ALDERM|SOIL AND WATER|CIRCUIT|FAMILY COURT|JUVENILE|DISTRICT COURT|COMMON PLEAS|CHANCERY|MUNICIPAL COURT|COUNTY COURT|TRIAL COURT|REGISTER OF|RECORDER|ASSESSOR|SURVEYOR|SHADOW|NEIGHBORHOOD|ADVISORY NEIGHBORHOOD|WARD|PRECINCT|COMMITTEE|CONVENTION DELEGATE|PARTY/;

const MEASURE_WORDS = /PROPOSITION|AMENDMENT|QUESTION|MEASURE|\bISSUE\b|REFERENDUM|INITIATIVE|BOND|PROPOSAL|CONSTITUTIONAL|BALLOT|REFERRED|\bACT\b|CONVENTION|ADVISORY|\bHJR\b|\bSJR\b|\bHCR\b|\bSCR\b|JOINT RESOLUTION|\bPROP\b|\bIM\b|^\d|LEGISLATIVE REFERRAL|CHARTER/;
const JUDICIAL = /COURT|JUSTICE|JUDGE|JUDICIAL/;
const MEASURE_ONLY = /AMENDMENT|CONSTITUTION|\bSECTION\b|\bARTICLE\b|PROPOSITION|PROPOSAL|INITIATIVE|REFERENDUM|\bBOND|MEASURE|QUESTION|\bISSUE\b|\bACT\b|\bLAW\b|\bHJR\b|\bSJR\b|\bPROP\b|MARSY|COMMISSION|POWERS/;
export const YES_WORDS = /^(YES|FOR|APPROVE[DS]?|ADOPT|ADOPTED|IN FAVOR|BONDS? YES|YES ON|RETAIN|FOR THE (AMENDMENT|PROPOSAL|ACT|BONDS?|QUESTION))\b/;
export const NO_WORDS = /^(NO|AGAINST|REJECT(ED)?|NOT RETAIN|BONDS? NO|NO ON|AGAINST THE (AMENDMENT|PROPOSAL|ACT|BONDS?|QUESTION))\b/;

/**
 * Classify a free-text office name (MEDSL office column, Wikipedia box title or heading). `yesNo` says the contest's
 * choices are yes/no. Returns an OFFICES entry, or null when it is not a statewide office this file keeps.
 */
export function classifyOffice(text, { yesNo = false } = {}) {
  // Party names that contain office words ("Democratic-Farmer-Labor", "Labor Party", "Working Families") are removed first.
  const t = String(text ?? "").toUpperCase().replace(/[‐-―]/g, "-").replace(/\s+/g, " ").replace(/DEMOCRATIC-? ?FARMER-? ?LABOU?R|FARMER-? ?LABOU?R|\bLABOU?R PARTY|\bDFL\b|WORKING FAMILIES/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (yesNo) {
    // A yes/no contest is a judicial retention only when it is about keeping a judge: an explicit retention question,
    // or a court/judge text that is not a numbered or titled measure. Measures that mention courts or judges
    // (New Mexico's 2024 judicial nominating commission amendment, Marsy's law, "retain revenue") are measures.
    if (/RETENTION|BE RETAINED|RETAIN(ED)?\s+(CHIEF |ASSOCIATE )?(JUSTICE|JUDGE)/.test(t)) return OFFICE_BY_SLUG.retention;
    if (MEASURE_ONLY.test(t)) return OFFICE_BY_SLUG.ballot_measure;
    if (JUDICIAL.test(t)) return OFFICE_BY_SLUG.retention;
    return OFFICE_BY_SLUG.ballot_measure;
  }
  if (/RETENTION|\bRETAIN/.test(t)) return OFFICE_BY_SLUG.retention;
  // West Virginia's highest court is the "Supreme Court of Appeals" (not an intermediate court of appeals).
  if (/SUPREME COURT OF APPEALS/.test(t)) return OFFICE_BY_SLUG.supreme_court;
  // Joint tickets ("gubernatorial and lieutenant gubernatorial election", "Governor and Lieutenant Governor").
  if (/GOVERNOR\s*(AND|&|\/)\s*(LIEUTENANT|LT\.?) GOVERNOR|(?<!LIEUTENANT )GUBERNATORIAL (AND|&) LIEUTENANT/.test(t)) return OFFICE_BY_SLUG.governor;
  for (const o of OFFICES) if (o.re && o.re.test(t)) return o;
  if (MEASURE_WORDS.test(t) && !JUDICIAL.test(t)) return OFFICE_BY_SLUG.ballot_measure;
  return null;
}

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------

/** Party bucket (types.ts Party) from a party name as a source writes it. */
export function partyBucket(label) {
  const p = String(label ?? "").toLowerCase().trim();
  if (!p) return "I";
  if (/democrat/.test(p) && !/social/.test(p)) return "D";
  if (/republican/.test(p)) return "R";
  if (/libertarian/.test(p)) return "L";
  if (/\bgreen/.test(p)) return "G";
  if (/^(independent|nonpartisan|non-partisan|unaffiliated|no party|none|no affiliation|undeclared|npa|ind\.?)\b/.test(p) && !/american|party of|alliance/.test(p)) return "I";
  return "O";
}

const PARTY_LABELS = { DEMOCRAT: "Democratic", DEMOCRATIC: "Democratic", REPUBLICAN: "Republican", LIBERTARIAN: "Libertarian", NONPARTISAN: "Nonpartisan" };
export function partyLabelCase(s) {
  const u = String(s ?? "").trim().toUpperCase();
  if (!u) return undefined;
  return PARTY_LABELS[u] ?? titleCase(u);
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const KEEP_UPPER = new Set(["II", "III", "IV", "VI", "JR", "SR", "DC", "US", "USA", "PSC", "HJR", "SJR", "HCR", "SCR", "LLC", "NO", "SB", "HB"]);
/** "NICOLE \"NIKKI\" FRIED" -> "Nicole \"Nikki\" Fried"; "MCDONALD-O'NEIL JR." -> "McDonald-O'Neil Jr." */
export function titleCase(s) {
  const str = String(s ?? "").trim();
  if (!str) return str;
  if (/[a-z]/.test(str)) return str; // already mixed case
  return str
    .toLowerCase()
    .replace(/(^|[\s"'(\-/.])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(Mc|Mac(?=[bcdfghjklmnpqrstvwxz]))([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b([A-Za-z]+)\b/g, (w) => (KEEP_UPPER.has(w.toUpperCase()) && w.length > 1 && w.toUpperCase() !== "NO" ? (w.toUpperCase() === "JR" || w.toUpperCase() === "SR" ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toUpperCase()) : w))
    .replace(/\bOf\b|\bThe\b|\bAnd\b|\bFor\b|\bOn\b|\bIn\b/g, (w, i) => (i === 0 ? w : w.toLowerCase()));
}

/** Upper-case letters only, for comparing spellings. */
export const letters = (n) =>
  String(n ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/"[^"]*"|\([^)]*\)/g, " ")
    .replace(/\b(JR|SR|II|III|IV)\b\.?/g, "")
    .replace(/[^A-Z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** Last name (upper case) of a candidate. */
export const surname = (n) => {
  const w = letters(n).split(" ").filter(Boolean);
  return w.length ? w[w.length - 1] : "";
};

export const slugify = (s, max = 60) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");

/** Seat from an office or district text: "seat-3", "place-1", "position-2", "group-14", "chief-justice", "district-2". */
export function seatFrom(text) {
  const t = String(text ?? "").toUpperCase();
  if (/CHIEF JUSTICE/.test(t)) return "chief-justice";
  if (/PRESIDING JUDGE/.test(t)) return "presiding-judge";
  // A letter seat needs a space before it ("Seat A"), so "SEATS" and "OFFICES" are not seat S.
  let m = t.match(/\b(SEAT|PLACE|POSITION|POS\.?|GROUP|DEPARTMENT|DEPT\.?|OFFICE|DIVISION)(?:\s*(?:NO\.?|NUMBER|#)\s*|\s*(?=\d)|\s+)([0-9]+|[A-Z](?![A-Z0-9'’]))/);
  if (m) {
    const kind = { "POS.": "position", POS: "position", "DEPT.": "department", DEPT: "department" }[m[1]] ?? m[1].toLowerCase();
    return `${kind}-${/^\d+$/.test(m[2]) ? Number(m[2]) : m[2].toLowerCase()}`;
  }
  m = t.match(/\bDISTRICT(?:\s*(NO\.?|#)\s*|\s*(?=\d)|\s+)([0-9]+|[A-Z](?![A-Z0-9'’]))/) || t.match(/\b()([0-9]+)(?:ST|ND|RD|TH) (?:DISTRICT|CIRCUIT)\b/);
  if (m) {
    const d = m[2];
    return `district-${/^\d+$/.test(d) ? Number(d) : d.toLowerCase()}`;
  }
  if (/AT[- ]LARGE/.test(t)) return "at-large";
  return null;
}

/** Normalised measure number: { type, num } from "Proposition 33", "Amendment 3", "Initiative Measure No. 1631", "State Question 820". */
export function measureKey(text) {
  const t = String(text ?? "")
    .toUpperCase()
    .replace(/^\s*(19|20)\d\d\b[\s-]*/, "") // a leading year ("1976-LS 1") is not the measure number
    .replace(/[‐-―]/g, "-")
    .replace(/\bNUMBER\s+[A-Z-]+\s*\((\d+)\)/g, " $1") // "AMENDMENT NUMBER NINE (9)"
    .replace(/\bNO\.\s*/g, "")
    .replace(/\bNO\s+(?=\d)/g, "")
    .replace(/\bNUMBER\s+/g, "");
  // Word types take a number, a letter-number ("C-46", "LR-130") or, after a space, a single letter ("Amendment A").
  // The one- and two-letter abbreviations (I-1631, R-74, IM-28, SQ 820, LB 1) take a number only, so "IN FAVOR",
  // "PHOTO ID" and "BONDS" are not read as initiative N, initiative D or bond S.
  const words = "PROPOSITION|PROP\\.?|AMENDMENT|MEASURE|QUESTION|ISSUE|INITIATIVE|REFERENDUM BILL|LEGISLATIVE REFERENDUM|REFERENDUM|PROPOSAL|REFERRAL|CONSTITUTIONAL REVISION|REVISION|BOND ISSUE|BOND|REFERRED MEASURE|HOUSE JOINT RESOLUTION|SENATE JOINT RESOLUTION|HOUSE BILL|SENATE BILL|ACT|ADVISORY VOTE";
  const m =
    t.match(new RegExp(`\\b(${words})(?:\\s*#\\s*|[\\s-]+#?\\s*)([A-Z]{1,2}-?[0-9]+[A-Z]?|[0-9]+[A-Z]?(?:-[0-9]+)?|([A-Z])\\3?(?![A-Z0-9'’]))`)) ||
    t.match(/\b(IM|I|R|HJR|SJR|HCR|SCR|LB|LR|SQ)[\s-]*#?\s*([0-9]+[A-Z]?)\b/) ||
    t.match(/^\s*([0-9]+[A-Z]?)\b/);
  if (!m) return null;
  const num = (x) => (/^\d+$/.test(x) ? String(Number(x)) : x.toLowerCase());
  if (m.length === 2) return { type: "num", num: num(m[1]) };
  const raw = m[1].replace(/\.$/, "");
  const type =
    { PROP: "prop", PROPOSITION: "prop", I: "initiative", IM: "initiative", R: "referendum", SQ: "question", "HOUSE JOINT RESOLUTION": "hjr", "SENATE JOINT RESOLUTION": "sjr", "BOND ISSUE": "bond", "REFERENDUM BILL": "referendum", "LEGISLATIVE REFERENDUM": "referendum", "REFERRED MEASURE": "measure", "CONSTITUTIONAL REVISION": "revision", "HOUSE BILL": "hb", "SENATE BILL": "sb", "ADVISORY VOTE": "advisory" }[raw] ?? raw.toLowerCase().replace(/\s+/g, "-");
  return { type, num: num(m[2]) };
}

export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Election day (first Tuesday after the first Monday in November) of a year, ISO. */
export function electionDay(year) {
  const d = new Date(Date.UTC(year, 10, 1));
  const dow = d.getUTCDay();
  const firstMon = 1 + ((8 - dow) % 7);
  return `${year}-11-${String(firstMon + 1).padStart(2, "0")}`;
}

/** Canonical race id per datafiles.ts: "<year>-<STATE>-<office>[-<seat>][-<stage>]". */
export function raceId(r) {
  return [r.year, r.state, r.office, r.seat || null, r.special && !/special/.test(r.seat ?? "") ? "special" : null, r.stage !== "general" ? (r.primaryParty && r.stage === "primary" ? `primary-${r.primaryParty.toLowerCase()}` : r.primaryParty && r.stage === "runoff" ? `runoff-${r.primaryParty.toLowerCase()}` : r.stage) : null]
    .filter(Boolean)
    .join("-");
}

/** Round to two decimals. */
export const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

/** Fill pct from votes/total and sort candidates by votes. */
export function finishCands(cands, total) {
  const sum = cands.reduce((a, c) => a + (c.votes ?? 0), 0);
  const tot = total ?? (cands.some((c) => c.votes != null) ? sum : null);
  for (const c of cands) if (c.votes != null && tot) c.pct = r2((c.votes / tot) * 100);
  cands.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || (b.pct ?? -1) - (a.pct ?? -1));
  return tot;
}

/** Strip undefined/false/null optional keys from a candidate so the JSON stays small. */
export function tidyCand(c) {
  const o = { name: c.name };
  if (c.pid) o.pid = c.pid;
  o.party = c.party;
  if (c.partyLabel) o.partyLabel = c.partyLabel;
  o.votes = c.votes ?? null;
  o.pct = c.pct ?? null;
  if (c.winner) o.winner = true;
  if (c.inc) o.inc = true;
  if (c.writein) o.writein = true;
  if (c.advanced && !c.winner) o.advanced = true;
  return o;
}

// ---------------------------------------------------------------------------
// Ballot-measure clean-up (run on every contest before the statewide files are written)
// ---------------------------------------------------------------------------

/** Rows a source lists as choices that are not choices: undervotes, voids, blanks, "Vote for 1". */
const NOT_A_CHOICE = /^(under ?votes?(-voids?)?|over ?votes?|undervotes-voids|voids?|blanks?|blank votes|vote for \d+|total votes?|ballots cast)$/i;

/**
 * Ballot measures and retention votes: drop non-choice rows (and their per-county columns), call "Y"/"N" "Yes"/"No",
 * and give every measure a `measure` object (yes/no votes and pass/fail where the choices are yes/no; title only for
 * other choices, such as Washington's "Repealed"/"Maintained" advisory votes or Idaho's 2026 advisory question).
 * A "ballot measure" whose choices are partisan candidates from a Wikipedia office page is moved to that office.
 * Returns the contest (changed in place).
 */
export function tidyMeasure(r) {
  if (r.office !== "ballot_measure" && r.office !== "retention") return r;
  // Partisan candidates are not a measure: Wikipedia pages such as "1998 Minnesota State Treasurer election".
  if (!r.measure && r.cands.some((c) => c.party === "D" || c.party === "R") && r.url) {
    const title = decodeURIComponent(r.url.split("/wiki/")[1] ?? "").replace(/_/g, " ");
    const o = classifyOffice(title.replace(/^\d{4}\s+/, "").replace(/\s+election.*$/i, ""));
    if (o && o.slug !== "ballot_measure" && o.slug !== "retention") {
      r.office = o.slug;
      r.officeLabel = o.label;
      r.id = raceId(r);
      return r;
    }
  }
  const drop = r.cands.map((c, i) => (NOT_A_CHOICE.test(String(c.name).trim()) ? i : -1)).filter((i) => i >= 0);
  if (drop.length) {
    const gone = new Set(drop);
    const removed = r.cands.filter((_, i) => gone.has(i)).reduce((s, c) => s + (c.votes ?? 0), 0);
    r.cands = r.cands.filter((_, i) => !gone.has(i));
    if (r.byCounty) for (const k of Object.keys(r.byCounty)) r.byCounty[k] = r.byCounty[k].filter((_, i) => !gone.has(i));
    if (r.total != null && removed) r.total -= removed;
    if (r.total) for (const c of r.cands) if (c.votes != null) c.pct = r2((c.votes / r.total) * 100);
  }
  for (const c of r.cands) {
    if (/^y$/i.test(c.name)) c.name = "Yes";
    else if (/^n$/i.test(c.name)) c.name = "No";
  }
  if (!r.measure) {
    const yes = r.cands.find((c) => /^yes$/i.test(c.name));
    const no = r.cands.find((c) => /^no$/i.test(c.name));
    const title = r.officeLabel && r.officeLabel !== "Ballot measure" ? r.officeLabel : (r.seat ?? "Ballot measure");
    if (yes && no) {
      r.measure = { title, yes: yes.votes ?? null, no: no.votes ?? null, passed: yes.winner ? true : no.winner ? false : null };
    } else {
      r.measure = { title, yes: null, no: null, passed: null };
    }
  }
  return r;
}
