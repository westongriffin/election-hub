// Local races: the coverage index (data/local/index.json, written by scripts/fetch-local.mjs), an office-type
// classifier for the filters, and small helpers for the local page.

import type { LocalIndex, Race } from "../datafiles";

export type { LocalIndex } from "../datafiles";
export { loadLocalIndex } from "../fetchData";

/** The even years the local data spans (2016-2026). */
export const LOCAL_YEARS = [2016, 2018, 2020, 2022, 2024, 2026] as const;

export type Coverage = "covered" | "empty" | "noLocal" | "notPublished" | "unknown";

/** Coverage of one state-year, from the index. */
export function coverageOf(ix: LocalIndex | null, year: number, state: string): { status: Coverage; races: number } {
  if (!ix) return { status: "unknown", races: 0 };
  const cell = ix.local[String(year)]?.[state];
  if (cell && cell.races > 0) return { status: "covered", races: cell.races };
  if (ix.notPublished?.[String(year)]?.includes(state)) return { status: "notPublished", races: 0 };
  if (ix.noLocalRows?.[String(year)]?.includes(state)) return { status: "noLocal", races: 0 };
  return { status: cell ? "empty" : "unknown", races: 0 };
}

export const COVERAGE_TEXT: Record<Coverage, string> = {
  covered: "local races",
  empty: "no local races found",
  noLocal: "no local contests in the returns",
  notPublished: "returns not published",
  unknown: "not in the data",
};

// ---------------------------------------------------------------------------
// Office types
// ---------------------------------------------------------------------------

export type OfficeType = "county" | "municipal" | "school" | "judicial" | "special" | "measure" | "other";

export const OFFICE_TYPES: { key: OfficeType; label: string }[] = [
  { key: "county", label: "County offices" },
  { key: "municipal", label: "City and town" },
  { key: "school", label: "School boards and colleges" },
  { key: "judicial", label: "Courts and prosecutors" },
  { key: "special", label: "Special districts" },
  { key: "measure", label: "Local measures" },
  { key: "other", label: "Other offices" },
];
export const OFFICE_TYPE_LABEL: Record<OfficeType, string> = Object.fromEntries(OFFICE_TYPES.map((t) => [t.key, t.label])) as Record<OfficeType, string>;
export const isOfficeType = (s: string | null | undefined): s is OfficeType => !!s && s in OFFICE_TYPE_LABEL;

const RE_JUDICIAL = /\b(judge|judges|circuit|subcircuit|vacancy|surrogate|jp|judicial|court|courts|justice|justices|magistrate|district attorney|state'?s attorney|commonwealth'?s attorney|prosecut|solicitor|public defender|county attorney|city attorney|attorney general|retain|retention|clerk of (the )?(superior|circuit|district|supreme|court))/i;
const RE_SCHOOL = /\b(school|schools|education[a-z]*|educational|[a-z]*csc|college|university|regents|isd|usd|unified|academ|superintendent of schools|board of ed|bd of ed|boe|sb|elementary|elem|[a-z]*usd ?#?\d*|[a-z]*hsd|uhsd|sd \d+|learning community|institute of technology|trustee area|community college)\b/i;
const RE_SPECIAL =
  /\b(water|soil|conservation|hospital|health ?care|fire|utility|utilities|park district|parks? and recreation|recreation (and park )?district|library|sanitation|sanitary|drainage|levee|port|transit|cemetery|irrigation|mosquito|airport|reclamation|flood|sewer|wastewater|power district|public power|harbor|ambulance|emergency services|esd|mud|municipal utility|special district|improvement district|community services district|resort|memorial district|weed|pest|groundwater|vector control|navigation|watershed|pud|zone board|rural improvement|lmprovement|community development district|transportation district|natural resources district|regional transportation|swimming pool|tv district|power|highway|highways|sanita|authority|services district|public service district|stewardship district|health system|farm board)\b/i;
const RE_MUNICIPAL = /\b(city|town|township|village|borough|mayor|alder|aldermen|alderman|alderperson|council|councilmember|selectboard|select board|selectmen|municipal|ward|common council|board of trustees|town meeting|chief of police|police|councilor|councillor|councilors|councilperson|coucilmember|twnshp|twp|proposal|ald|recall)\b/i;
const RE_COUNTY =
  /\b(county|parish|sheriff|coroner|register of deeds|recorder|assessor|treasurer|clerk|surveyor|constable|probate|auditor|supervisor|freeholder|commissioner|commission|jury commissioner|tax collector|property appraiser|prothonotary|register of wills|jailer|magistrate district|legislat|executive|comptroller|collector|trustee|high bailiff|justice of the peace|supv|supervisors?|property valuation|psc|chief of law enforcement|government study)/i;

/** Rough office type from the office name (MEDSL's labels vary by state; see research-local.md). */
export function officeType(r: Pick<Race, "officeLabel" | "measure" | "office">): OfficeType {
  if (r.measure) return "measure";
  const s = r.officeLabel || r.office;
  if (/\b(measure|proposition|question|referendum|initiative|charter amendment|bond|levy|millage|ordinance|tax)\b/i.test(s) && !/\b(collector|assessor|commissioner)\b/i.test(s)) return "measure";
  if (/\bjudge[- ]executive\b/i.test(s)) return "county";
  if (RE_SCHOOL.test(s)) return "school";
  if (RE_JUDICIAL.test(s)) return "judicial";
  if (RE_SPECIAL.test(s)) return "special";
  if (RE_MUNICIPAL.test(s) && !/\bcounty council\b/i.test(s)) return "municipal";
  if (RE_COUNTY.test(s)) return "county";
  return "other";
}

/** Lower-case, accent-free text for search. */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
