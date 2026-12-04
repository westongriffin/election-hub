// Link helpers for the history page (#/us, #/state/XX) and its cards: find the contest behind a number in the
// per-state race files (data/races/XX.json, data/statewide/XX.json), and turn names, parties and numbers into DatumRefs.
import type { Race } from "../datafiles";
import type { DatumRef } from "../links";
import { matchCandidate } from "../live";
import { PARTY_LETTER, fmtMargin } from "../format";
import type { Party } from "../types";

/** The general-election contest of an office in a state-year (special: the special election), or undefined. */
export function findGeneral(races: Race[] | null | undefined, year: number, office: string, special = false): Race | undefined {
  return races?.find((r) => r.year === year && r.office === office && r.stage === "general" && Boolean(r.special) === special && (office !== "house" || !r.seat));
}

/** The runoff after a general election (Georgia Senate, Louisiana), if the data has one. */
export function findRunoff(races: Race[] | null | undefined, year: number, office: string, special = false): Race | undefined {
  return races?.find((r) => r.year === year && r.office === office && r.stage === "runoff" && Boolean(r.special) === special);
}

/** Every House contest in a state-year (regular general elections first, by district, then specials and runoffs). */
export function houseRaces(races: Race[] | null | undefined, year: number): Race[] {
  const list = (races ?? []).filter((r) => r.year === year && r.office === "house" && r.seat);
  const rank = (r: Race) => (r.stage === "general" && !r.special ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b) || (a.seat ?? "").localeCompare(b.seat ?? "") || a.id.localeCompare(b.id));
}

/** A race ref from data when the contest is known, else built from its parts (the race page resolves the id). */
export function raceRef(race: Race | undefined, year: number, state: string, office: string, special = false): DatumRef {
  return race ? { kind: "race", id: race.id } : { kind: "race", year, state, office, seat: special ? "special" : null };
}

/** The person page of a candidate named in a contest, when the race file links the name to a person; else the race. */
export function candRef(race: Race | undefined, name: string, fallback: DatumRef): DatumRef {
  if (race) {
    const i = matchCandidate(race.cands, name);
    const pid = i >= 0 ? race.cands[i].pid : undefined;
    if (pid) return { kind: "candidate", slug: pid };
  }
  return fallback;
}

/** A person ref straight from a race candidate (pid), else the race. */
export function personRef(pid: string | undefined, fallback: DatumRef): DatumRef {
  return pid ? { kind: "candidate", slug: pid } : fallback;
}

/** "D +4.2" / "R +0.3" for a winner's lead over the runner-up in points; "I +4.2" for a third party or independent. */
export function leadLabel(party: Party | null | undefined, pts: number | null | undefined): string {
  if (pts == null || !Number.isFinite(pts)) return "—";
  if (party === "D") return fmtMargin(Math.abs(pts));
  if (party === "R") return fmtMargin(-Math.abs(pts));
  const r = Math.round(Math.abs(pts) * 10) / 10;
  return r === 0 ? "Even" : `${PARTY_LETTER[party ?? "O"] ?? "O"} +${r.toFixed(1)}`;
}

/** Share of a total as "48.3%" ("—" when the total is unknown). */
export function shareText(part: number | null | undefined, total: number | null | undefined): string {
  if (part == null || !total) return "—";
  const p = (part / total) * 100;
  if (p > 0 && p < 0.05) return "<0.1%";
  return `${p.toFixed(1)}%`;
}

// ---------------------------------------------------------------------------
// Statewide contests: groups for the state page
// ---------------------------------------------------------------------------

export type StatewideGroup = "executive" | "judicial" | "retention" | "measure";
export const STATEWIDE_GROUP_LABEL: Record<StatewideGroup, string> = {
  executive: "Executive offices and boards",
  judicial: "Courts",
  retention: "Judicial retention",
  measure: "Ballot measures",
};

const JUDICIAL_RE = /court|judge|justice|judicial|chancery|magistrate/i;

export function statewideGroup(r: Race): StatewideGroup {
  const text = `${r.office} ${r.officeLabel}`;
  if (r.office === "retention" || /retention|retain/i.test(text)) return "retention";
  if (r.office === "ballot_measure" || (r.measure && !JUDICIAL_RE.test(text))) return "measure";
  if (JUDICIAL_RE.test(text)) return "judicial";
  return "executive";
}

// ---------------------------------------------------------------------------
// Local contests: a rough type from the office name (for counts on the state page)
// ---------------------------------------------------------------------------

export type LocalType = "county" | "municipal" | "school" | "judicial" | "special" | "measure" | "other";
export const LOCAL_TYPE_LABEL: Record<LocalType, string> = {
  county: "County offices",
  municipal: "City, town and township",
  school: "School boards and districts",
  judicial: "Judges, prosecutors and clerks of court",
  special: "Special districts",
  measure: "Local ballot measures",
  other: "Other",
};
export const LOCAL_TYPES: LocalType[] = ["county", "municipal", "school", "judicial", "special", "measure", "other"];

export function localType(r: Race): LocalType {
  const t = `${r.officeLabel} ${r.office}`.toLowerCase();
  if (r.measure || /\b(measure|proposition|question|referendum|amendment|bond|levy|charter|initiative|ordinance|tax)\b/.test(t)) return "measure";
  if (/court|judge|justice|magistrate|district attorney|prosecut|solicitor|state'?s attorney|clerk of (the )?(superior|circuit|district)|public defender/.test(t)) return "judicial";
  if (/school|education|college|university|trustee|isd\b|usd\b/.test(t)) return "school";
  if (/water|soil|conservation|fire|hospital|park|library|utility|sewer|drainage|port|transit|cemetery|irrigation|levee|mosquito|airport|harbor|special district|reclamation/.test(t)) return "special";
  if (/city|town|village|township|borough|mayor|alder|council|selectm|municipal|ward/.test(t)) return "municipal";
  if (/county|sheriff|coroner|commissioner|supervisor|assessor|recorder|treasurer|register|surveyor|parish|freeholder|probate|constable|justice of the peace/.test(t)) return "county";
  return "other";
}
