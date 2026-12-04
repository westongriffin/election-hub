// Helpers for the county map and county pages (pure; no React).
// Margin convention matches src/lib/format.ts fmtMargin: D minus R, in points of the county's total vote.

import type { CountyGeo, CountyResults, CountyRow, Race, RaceCand } from "../datafiles";
import type { Party } from "../types";
import { STATE_NAMES, STATE_TABLE } from "../route";

export type CountyOffice = "president" | "senate" | "governor";
export const COUNTY_OFFICES: readonly CountyOffice[] = ["president", "senate", "governor"];
export const isCountyOffice = (s: string | null | undefined): s is CountyOffice => s === "president" || s === "senate" || s === "governor";

/** Share of the total, 0-100 (null when the total is unknown or zero). */
export function share(votes: number | null | undefined, total: number | null | undefined): number | null {
  return votes == null || !total ? null : (votes / total) * 100;
}

/** D minus R in points of the county total. */
export function rowMargin(r: CountyRow | null | undefined): number | null {
  if (!r || !r.total) return null;
  return ((r.D - r.R) / r.total) * 100;
}

/** Votes for everyone but the two major parties (O when given, else total - D - R). */
export function rowOther(r: CountyRow): number {
  return r.O ?? Math.max(0, r.total - r.D - r.R);
}

/** The winner's party: w when the source names it, else the larger of D and R. */
export function rowWinner(r: CountyRow): Party | null {
  if (r.w) return r.w;
  if (!r.total) return null;
  return r.D === r.R ? null : r.D > r.R ? "D" : "R";
}

/** Margin bucket, the same steps as the state map (src/components/UsMap.tsx): within 2, 8, 16, 28 points. */
export function marginStep(m: number): 0 | 1 | 2 | 3 | 4 {
  const a = Math.abs(m);
  return a < 2 ? 0 : a < 8 ? 1 : a < 16 ? 2 : a < 28 ? 3 : 4;
}

/** CSS fill for a county: the D/R ramp, a party colour for an independent or other winner, or null (no data). */
export function rowFill(r: CountyRow | undefined): string | null {
  if (!r || !r.total) return null;
  const w = rowWinner(r);
  if (w && w !== "D" && w !== "R") return `var(--cm-${w === "I" ? "I" : w === "G" ? "G" : w === "L" ? "L" : "O"})`;
  const m = rowMargin(r)!;
  const s = marginStep(m);
  return s === 0 ? "var(--cm-mid)" : `var(--cm-${m > 0 ? "D" : "R"}${s})`;
}

/** Legend steps, strongest Democratic to strongest Republican. */
export const RAMP_STEPS: { v: string; label: string }[] = [
  { v: "D4", label: "D +28 or more" },
  { v: "D3", label: "D +16 to 28" },
  { v: "D2", label: "D +8 to 16" },
  { v: "D1", label: "D +2 to 8" },
  { v: "mid", label: "Within 2 points" },
  { v: "R1", label: "R +2 to 8" },
  { v: "R2", label: "R +8 to 16" },
  { v: "R3", label: "R +16 to 28" },
  { v: "R4", label: "R +28 or more" },
];

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** "Fulton County", "Orleans Parish", "Richmond city", "Anchorage", "House District 12", "District of Columbia". */
export function countyLabel(name: string, state: string, fips: string): string {
  if (/^02 ?9\d\d$/.test(fips) || /district/i.test(name)) return name;
  if (/\b(city|City|County|Parish|Borough|Municipality|Census Area|District of Columbia)$/.test(name)) return name;
  if (state === "LA") return `${name} Parish`;
  if (state === "AK") return name; // boroughs and census areas
  return `${name} County`;
}

/** "Fulton County, Georgia". */
export function countyFullName(name: string, state: string, fips: string): string {
  const l = countyLabel(name, state, fips);
  return state === "DC" ? l : `${l}, ${STATE_NAMES[state] ?? state}`;
}

/** Alaska House-district keys in the county files: 029NN. */
export const isAkDistrict = (fips: string): boolean => /^029\d\d$/.test(fips);

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export type Box = [number, number, number, number];

/** Bounding box of an SVG path made of absolute M/L/Z commands with "x,y" pairs (the format the geo files use). */
export function pathBox(d: string): Box {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  const re = /(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const x = +m[1],
      y = +m[2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x0 === Infinity ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}

export function unionBox(boxes: Box[]): Box {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  return [x0, y0, x1, y1];
}

/**
 * Transform that places shapes drawn in the Alaska state file's viewBox (counties-AK.json, ak-house-*.json) onto the Alaska
 * inset of the national map: both files hold the same boroughs, so the two bounding boxes give scale and offset.
 */
export function akInsetTransform(national: CountyGeo, akState: CountyGeo): { s: number; tx: number; ty: number } | null {
  const nat = national.counties.filter((c) => c.state === "AK").map((c) => pathBox(c.d));
  const loc = akState.counties.map((c) => pathBox(c.d));
  if (!nat.length || !loc.length) return null;
  const a = unionBox(nat),
    b = unionBox(loc);
  const bw = b[2] - b[0],
    bh = b[3] - b[1];
  if (bw <= 0 || bh <= 0) return null;
  const s = ((a[2] - a[0]) / bw + (a[3] - a[1]) / bh) / 2;
  return { s, tx: a[0] - b[0] * s, ty: a[1] - b[1] * s };
}

/** Nearest shape from `from` in an arrow-key direction (a 60° cone, preferring shapes straight ahead). */
export function nearestInDirection(
  from: [number, number],
  centers: Map<string, [number, number]>,
  dx: number,
  dy: number,
  skip: string,
): string | null {
  let best: string | null = null;
  let bestScore = Infinity;
  for (const [k, c] of centers) {
    if (k === skip) continue;
    const vx = c[0] - from[0],
      vy = c[1] - from[1];
    const along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    if (across > along * 1.75) continue;
    const score = along + across * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = k;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Races and candidates
// ---------------------------------------------------------------------------

/** The contest a county file's rows belong to: rows are the regular race unless the state's entry says special. */
export function countyRaceId(office: CountyOffice, year: number, state: string, special: boolean): string {
  return `${year}-${state}-${office}${special ? "-special" : ""}`;
}

/** Rows of a county file for one fips: the regular (or only) race and, for Senate, a second special election. */
export function rowsFor(file: CountyResults, fips: string): { row: CountyRow; special: boolean }[] {
  const st = file.states?.[stateOfFips(fips) ?? ""];
  const out: { row: CountyRow; special: boolean }[] = [];
  const r = file.rows[fips];
  if (r) out.push({ row: r, special: !!st?.special });
  const s = file.specialRows?.[fips];
  if (s) out.push({ row: s, special: true });
  return out;
}

const FIPS_STATE: Record<string, string> = {};
for (const [c, , f] of STATE_TABLE) FIPS_STATE[f] = c;
export const stateOfFips = (fips: string): string | null => FIPS_STATE[fips.slice(0, 2)] ?? null;

const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv"]);
function lastName(n: string): string {
  const parts = n
    .toLowerCase()
    .replace(/["“”(][^"“”)]*["“”)]/g, " ")
    .replace(/[^a-z\s'-]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !SUFFIX.has(w));
  return parts[parts.length - 1] ?? "";
}

/** The race candidate a county-file name refers to (for the person link): same party and surname, else the only one of that party. */
export function matchCand(name: string, party: Party, cands: RaceCand[] | undefined): RaceCand | undefined {
  if (!cands?.length) return undefined;
  const ln = lastName(name);
  const byName = cands.filter((c) => lastName(c.name) === ln);
  if (byName.length === 1) return byName[0];
  const same = byName.filter((c) => c.party === party);
  if (same.length === 1) return same[0];
  if (party === "D" || party === "R") {
    const sameParty = cands.filter((c) => c.party === party);
    if (sameParty.length === 1) return sameParty[0];
  }
  return undefined;
}

/** Statewide D minus R margin of a race (top candidate of each party), in points. */
export function raceMargin(r: Race | undefined): number | null {
  if (!r || !r.total) return null;
  const top = (p: Party) => r.cands.filter((c) => c.party === p).reduce((m, c) => Math.max(m, c.votes ?? 0), 0);
  const d = top("D"),
    rr = top("R");
  if (!d && !rr) return null;
  return ((d - rr) / r.total) * 100;
}

/** The winner(s) of a race. */
export const raceWinners = (r: Race): RaceCand[] => r.cands.filter((c) => c.winner);

/** Date of the November general election in a year (first Tuesday after the first Monday). */
export function electionDay(year: number): string {
  const d = new Date(Date.UTC(year, 10, 1));
  const dow = d.getUTCDay(); // 0 Sunday
  const firstMonday = 1 + ((8 - dow) % 7);
  return `${year}-11-${String(firstMonday + 1).padStart(2, "0")}`;
}

/** Plain-language notes about what a county file can and cannot show. */
export function coverageNotes(file: CountyResults, state: string | null): string[] {
  const notes: string[] = [];
  const srcs = new Set<string>([file.src]);
  if (state && file.states?.[state]?.src) {
    srcs.clear();
    srcs.add(file.states[state].src!);
  }
  if (srcs.has("algara-amlani"))
    notes.push(
      "This year comes from Algara & Amlani, which has only the Democratic and Republican votes and each county's total. “Other” is everyone else together, and third-party candidates are not named. The source has no Alaska results.",
    );
  if (!state && file.states && Object.values(file.states).some((s) => s.src === "algara-amlani") && file.src !== "algara-amlani")
    notes.push("Some states in this year come from Algara & Amlani instead (Democratic, Republican and total votes only).");
  if (file.states?.AK?.geo && (!state || (state === "AK" && !file.states.AK.note)))
    notes.push("Alaska reports results by state House district, not by borough, so its map shows House districts.");
  if (state && file.states?.[state]?.note) notes.push(file.states[state].note!);
  if (state && file.unassigned?.[state]?.total)
    notes.push(
      `${file.unassigned[state].total.toLocaleString("en-US")} votes in this state could not be placed in any county (overseas or statewide write-in ballots); they are left off the map.`,
    );
  return notes;
}

/** Alaska House-district plan a year's results use: the 2013 plan (2014-2020) or the 2022 plan. */
export const akPlan = (year: number): number => (year >= 2022 ? 2022 : 2013);
