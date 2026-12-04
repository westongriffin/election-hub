// Drill targets and labels shared by the history map (UsMap), the state and cycle tables (Tables) and the balance card.
import { LIVE_YEAR, stateCycle } from "../data";
import { SENATE_REGULAR_2026, SENATE_SPECIAL_2026, GOVERNOR_2026 } from "../live";
import { fmtMargin } from "../format";
import type { DatumRef } from "../links";
import type { Office, StateCycle, UsCycle } from "../types";

/** True when the state's Senate race shown for `year` is the special election (2026: FL and OH; else only a special that year). */
export function senateSpecial(abbr: string, year: number): boolean {
  if (year === LIVE_YEAR) return SENATE_SPECIAL_2026.has(abbr) && !SENATE_REGULAR_2026.has(abbr);
  const list = stateCycle(abbr, year)?.senate;
  if (!list?.length) return false;
  return !list.some((x) => !x.special);
}

/** True when the office is on the 2026 ballot in the state (senate, governor; every state elects the House). */
export function up2026(abbr: string, office: Office): boolean {
  if (office === "senate") return SENATE_REGULAR_2026.has(abbr) || SENATE_SPECIAL_2026.has(abbr);
  if (office === "governor") return GOVERNOR_2026.includes(abbr);
  if (office === "house") return abbr !== "DC";
  return false;
}

/**
 * The page behind a state's (or the nation's) vote for an office in a year: the race page when there is one contest
 * (president, senate, governor), else the office page for that state and year (house, legislature: many contests).
 * The national president row opens the national race; other national totals open the office overview.
 */
export function officeRef(abbr: string | null, office: Office, year: number, opts: { runoff?: boolean } = {}): DatumRef {
  if (!abbr) return office === "president" ? { kind: "race", year, state: "US", office } : { kind: "office", office, year };
  if (office === "president" || office === "governor") return { kind: "race", year, state: abbr, office, stage: opts.runoff ? "runoff" : null };
  if (office === "senate") return { kind: "race", year, state: abbr, office, seat: senateSpecial(abbr, year) ? "special" : null, stage: opts.runoff ? "runoff" : null };
  return { kind: "office", office, state: abbr, year };
}

/** The history view (#/us or #/state/XX) for an office and year. */
export function viewRef(abbr: string | null, office: string | null, year: number | null): DatumRef {
  return abbr ? { kind: "state", state: abbr, office, year } : { kind: "us", office, year };
}

/**
 * The page that shows a state's (or the nation's) total vote, margin and party shares for an office in a year: the
 * race page when there is one contest, else the history view, whose office-vote tile shows the sum (the office page
 * lists the separate contests, not their total).
 */
export function totalRef(abbr: string | null, office: Office, year: number): DatumRef {
  const r = officeRef(abbr, office, year);
  return r.kind === "race" ? r : viewRef(abbr, office, year);
}

/** The office whose vote is a live state's "voters" figure (2026: the highest-office vote, as computed in data.ts). */
export function highestOffice(c: StateCycle | null | undefined): Office | null {
  if (!c || c.votersKind === "ballots" || c.voters == null) return null;
  const sen = c.senate?.length ? (c.senate.find((x) => !x.special) ?? c.senate[0]).total : null;
  if (sen === c.voters) return "senate";
  if (c.governor?.total === c.voters) return "governor";
  if (c.house?.total === c.voters) return "house";
  return null;
}

/**
 * Where a cycle's "voters" figure drills to. Live 2026 rows have no ballots-counted total yet, so the number is the
 * highest-office vote: it opens the race (or the House total) it comes from. Other cycles open the turnout series at
 * that year's working.
 */
export function votersRef(abbr: string | null, office: Office, year: number, c: StateCycle | UsCycle | null | undefined): DatumRef {
  if (year === LIVE_YEAR) {
    if (!abbr || !c || !("votersKind" in c)) return viewRef(abbr, office, year);
    const from = highestOffice(c);
    return from ? totalRef(abbr, from, year) : viewRef(abbr, office, year);
  }
  return { kind: "series", state: abbr ?? "US", series: "turnout", year, section: "vep" };
}

/** Where a cycle's turnout rate drills to: the turnout series at that year (live 2026: the view, whose turnout tile shows the partial rate and its working). */
export function turnoutRef(abbr: string | null, office: Office, year: number): DatumRef {
  if (year === LIVE_YEAR) return viewRef(abbr, office, year);
  return { kind: "series", state: abbr ?? "US", series: "turnout", year, section: "vep" };
}

/** Where a cycle's registration figure drills to: the registration series at that year's working. */
export function registrationRef(abbr: string | null, year: number): DatumRef {
  return { kind: "series", state: abbr ?? "US", series: "registration", year, section: "eavs" };
}

/** R-minus-D margin (-1..1, positive = Republican) in the site's one format: "R +4.2", "D +0.3", "Even"; "—" when null. */
export function rdMargin(m: number | null | undefined): string {
  return m == null ? "—" : fmtMargin(-m * 100);
}

/** A winner's lead over the runner-up in points, written with the winner's party: "I +5.7". */
export function leadLabel(party: string, points: number | null | undefined): string {
  if (points == null || !Number.isFinite(points)) return "—";
  const r = Math.round(Math.abs(points) * 10) / 10;
  return r === 0 ? "Even" : `${party} +${r.toFixed(1)}`;
}

/** Source ids (src/lib/sources.ts) behind an office's vote counts in a year. */
export function voteSources(office: Office, year: number): string[] {
  if (year === LIVE_YEAR) return ["live-2026", "openamerica", "wikipedia-live"];
  switch (office) {
    case "president":
      return ["medsl-president"];
    case "senate":
      return ["medsl-senate"];
    case "house":
      return year >= 2024 ? ["medsl-house", "candidates"] : ["medsl-house"];
    case "governor":
      return year >= 2006 ? ["candidates", "wikipedia"] : ["wikipedia"];
    case "legislature":
      return ["slers", "wikipedia-legislature"];
  }
}

/** Short display names for source links in table and card footers. */
export const SOURCE_SHORT: Record<string, string> = {
  "medsl-president": "MIT Election Lab (president)",
  "medsl-senate": "MIT Election Lab (Senate)",
  "medsl-house": "MIT Election Lab (House)",
  candidates: "Candidates in American General Elections",
  wikipedia: "Wikipedia",
  "wikipedia-legislature": "Wikipedia legislative summaries",
  "wikipedia-live": "Wikipedia 2026 results",
  slers: "State Legislative Election Returns",
  "live-2026": "Election Hub live file",
  openamerica: "Open America",
  eavs: "EAC EAVS (registration)",
  "uf-turnout": "UF Election Lab (turnout, VEP)",
  cps: "Census CPS (survey rates)",
  "us-atlas": "us-atlas (state shapes)",
  "congress-legislators": "congress-legislators",
};
