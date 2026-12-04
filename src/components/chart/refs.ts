// Default drill targets for chart marks, and the plain-language "Opens …" text that goes with them.
import { OFFICE_LABELS, PARTY_LABELS, officeLabel, stateLabel, type DatumRef } from "../../lib/links";
import type { PartyCode } from "../../lib/route";

const isState = (s: string | null | undefined): s is string => !!s && s.toUpperCase() !== "US";

/**
 * The page behind one cycle of an office: a state's president or governor race goes to that race; anything with
 * several contests in a state (House districts, a regular plus a special Senate race, the legislature) goes to the
 * state's office page for that year; the national view goes to the office page for that year.
 */
export function cycleRef(office: string | null | undefined, state: string | null | undefined, year: number): DatumRef | null {
  if (!office) return null;
  if (isState(state)) {
    if (office === "president" || office === "governor") return { kind: "race", year, state: state.toUpperCase(), office };
    return { kind: "office", office, state: state.toUpperCase(), year };
  }
  return { kind: "office", office, year };
}

/** One party's votes in one cycle: #/party/<P>?office=&year=&state=. */
export function partyRef(party: PartyCode, office: string | null | undefined, state: string | null | undefined, year: number | null): DatumRef {
  return { kind: "party", party, office: office ?? null, year, state: isState(state) ? state.toUpperCase() : null };
}

/** The registration or turnout series page of a state, or of the nation; with a year it opens that year's working
 *  (and section, e.g. "vep", scrolls to that part). */
export function seriesRef(state: string | null | undefined, series: "registration" | "turnout", year?: number | null, section?: string | null): DatumRef {
  return { kind: "series", state: isState(state) ? state.toUpperCase() : "US", series, year: year ?? null, section: section ?? null };
}

/** The series page section a line-chart series id belongs to ("reg" -> eavs, "vep" / "vap" / "cps" as named). */
export function seriesSection(id: string): string | null {
  if (/^reg/i.test(id)) return "eavs";
  const m = /^(vep|vap|cps)/i.exec(id);
  return m ? m[1].toLowerCase() : null;
}

/** "Opens the U.S. House page for 2022." and the like (for aria-labels and the tooltip footer). */
export function opensText(ref: DatumRef | null | undefined): string {
  if (!ref) return "";
  switch (ref.kind) {
    case "race":
      return "id" in ref ? "Opens the race page." : `Opens the ${ref.year} ${officeLabel(ref.office)} race in ${stateLabel(ref.state)}.`;
    case "office":
      return `Opens the ${OFFICE_LABELS[ref.office] ?? officeLabel(ref.office)} page${ref.state ? ` for ${stateLabel(ref.state)}` : ""}${ref.year ? `, ${ref.year}` : ""}.`;
    case "party":
      return `Opens the ${PARTY_LABELS[ref.party]} Party page${ref.year ? ` for ${ref.year}` : ""}.`;
    case "series":
      return `Opens the ${ref.series === "registration" ? "registered voters" : "turnout"} page${ref.state === "US" ? " for the nation" : ` for ${stateLabel(ref.state)}`}${ref.year ? `, ${ref.year}` : ""}.`;
    case "state":
      return `Opens ${stateLabel(ref.state)}${ref.year ? ` in ${ref.year}` : ""}.`;
    case "us":
      return `Opens the national view${ref.year ? ` for ${ref.year}` : ""}.`;
    case "source":
      return "Opens the source page.";
    default:
      return "Opens the page behind this number.";
  }
}
