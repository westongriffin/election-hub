// Where each number on a race page drills to (one place, so the race and district pages agree).
import type { Race, RaceCand } from "../../lib/datafiles";
import type { DatumRef } from "../../lib/links";
import type { PartyCode } from "../../lib/route";
import { PARTY_PAGE_OFFICES, isNonPerson } from "../../lib/race-district/race";

const isLocal = (r: Race) => r.office.startsWith("local-");

/**
 * A candidate's name: their person page. Local candidates have no person pages, so their name opens that year's local
 * list filtered to the name (every local contest they were on the ballot for, with their votes). Labels such as
 * "Other", and the few non-local names with no person id, return null (plain text): a site search for them finds nothing.
 */
export function nameRef(c: RaceCand, r?: Race | null): DatumRef | null {
  if (c.pid) return { kind: "candidate", slug: c.pid };
  if (isNonPerson(c)) return null;
  if (r && isLocal(r)) return { kind: "local", state: r.state, year: r.year, q: c.name };
  return null;
}

/** A party: the party page for this office, year and state. */
export function partyRef(r: Race, party: string): DatumRef {
  return {
    kind: "party",
    party: (["D", "R", "G", "L", "I", "O"].includes(party) ? party : "O") as PartyCode,
    office: PARTY_PAGE_OFFICES.has(r.office) ? r.office : null,
    year: r.year,
    state: r.state === "US" ? null : r.state,
  };
}

/** This office's history in this state (or nationally for the national presidential race; the local list for local races). */
export function officeRef(r: Race): DatumRef {
  if (isLocal(r)) return { kind: "local", state: r.state, year: r.year };
  if (r.state === "US") return { kind: "office", office: r.office, year: r.year };
  return { kind: "office", office: r.office, state: r.state, year: r.year };
}

/** The dataset this race's figures come from (the source page). */
export function sourceRef(r: Race): DatumRef {
  return { kind: "source", id: r.src };
}

/**
 * One candidate's vote count. It opens a page that shows that same number for that one candidate, never a figure that
 * sums several lines: the person page (its race table has this contest's votes); for a local candidate, the local list
 * filtered to their name (which lists their votes); for a measure, the office's list of measures. Labels ("Other",
 * "Write-ins") and names with no page open the source the number was taken from.
 */
export function votesRef(r: Race, c: RaceCand): DatumRef {
  if (c.pid) return { kind: "candidate", slug: c.pid };
  if (r.measure) return isLocal(r) ? { kind: "local", state: r.state, year: r.year, q: r.officeLabel } : officeRef(r);
  if (isLocal(r) && !isNonPerson(c)) return { kind: "local", state: r.state, year: r.year, q: c.name };
  return sourceRef(r);
}

/** The state (or the nation) in that year. */
export function placeRef(r: Race): DatumRef {
  return r.state === "US"
    ? { kind: "us", office: r.office === "president" ? "president" : null, year: r.year }
    : { kind: "state", state: r.state, year: r.year, office: PARTY_PAGE_OFFICES.has(r.office) ? r.office : null };
}
