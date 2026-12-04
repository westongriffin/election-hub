// Numbers for the party page, read from the history dataset (src/data/elections.json through src/lib/data.ts; this
// module is only imported by the lazy party page, so the dataset stays out of the entry chunk).
import { dataset, stateCycle, statePartyVotes, stateList, usCycle, usPartyVotes, yearsFor } from "../../lib/data";
import type { Office, Party, PartyVotes, StateCycle } from "../../lib/types";

export const OFFICES: Office[] = ["president", "senate", "house", "governor", "legislature"];
export const isOffice = (o: string | null | undefined): o is Office => !!o && (OFFICES as string[]).includes(o);

export type YearStat = {
  year: number;
  votes: number | null;
  total: number | null;
  /** Share of the office vote, 0-100. */
  share: number | null;
  /** D minus R, points. */
  margin: number | null;
  /** Place among parties by votes (1 = most votes). */
  place: number | null;
  /** Contests (president/senate/governor: states; house/legislature: seats) won and how many there were. */
  won: number | null;
  of: number | null;
  /** Senate seats held by the party after the election (national and state views). */
  held: number | null;
  heldOf: number | null;
  /** States with a contest in the sum (national senate/governor/house). */
  states: number | null;
  pending: boolean;
};

/** The party with most votes (null on a tie or no votes). */
function topParty(p: PartyVotes): Party | null {
  let best: Party | null = null;
  let max = 0;
  let tie = false;
  for (const k of Object.keys(p) as Party[]) {
    if (p[k] > max) {
      max = p[k];
      best = k;
      tie = false;
    } else if (p[k] === max && max > 0) tie = true;
  }
  return tie ? null : best;
}

function place(p: PartyVotes, party: Party): number | null {
  const v = p[party];
  if (!v) return null;
  return 1 + (Object.values(p) as number[]).filter((x) => x > v).length;
}

/** Contests the party won in one state-year for an office: [won, of]. */
function stateWins(c: StateCycle | undefined, office: Office, party: Party): [number, number] | null {
  if (!c) return null;
  switch (office) {
    case "president":
      return c.president ? [topParty(c.president.parties) === party ? 1 : 0, 1] : null;
    case "governor":
      return c.governor ? [(c.governor.winner ?? topParty(c.governor.parties)) === party ? 1 : 0, 1] : null;
    case "senate":
      return c.senate?.length ? [c.senate.filter((s) => (s.winner ?? topParty(s.parties)) === party).length, c.senate.length] : null;
    case "house":
      return c.house ? [c.house.seats[party] ?? 0, Object.values(c.house.seats).reduce((a, b) => a + b, 0) || c.house.districts] : null;
    case "legislature": {
      if (!c.legislature) return null;
      let won = 0;
      let of = 0;
      for (const ch of Object.values(c.legislature)) {
        if (!ch) continue;
        const k = party === "D" || party === "R" ? party : party === "O" ? "O" : null;
        won += k ? ch.seats[k] : 0;
        of += ch.seats.D + ch.seats.R + ch.seats.O;
      }
      return of ? [party === "D" || party === "R" || party === "O" ? won : 0, of] : null;
    }
  }
}

function legislatureTracks(party: Party): boolean {
  return party === "D" || party === "R" || party === "O";
}

export function yearStat(office: Office, party: Party, year: number, state: string | null): YearStat | null {
  if (state) {
    const c = stateCycle(state, year);
    const v = statePartyVotes(c, office);
    const wins = stateWins(c, office, party);
    if (!v && !wins) return null;
    const tracked = office !== "legislature" || legislatureTracks(party);
    const total = v && v.total > 0 ? v.total : null;
    // Zero votes means no candidate of this party on the ballot: shown as "—", not 0%.
    const votes = v && tracked && total && v.parties[party] > 0 ? v.parties[party] : null;
    const held = office === "senate" && c?.senateSeats ? c.senateSeats.filter((s) => s.party === party).length : null;
    return {
      year,
      votes,
      total,
      share: votes != null && total ? (votes / total) * 100 : null,
      margin: v && total ? ((v.parties.D - v.parties.R) / total) * 100 : null,
      place: votes != null && v ? place(v.parties, party) : null,
      won: wins ? wins[0] : null,
      of: wins ? wins[1] : null,
      held,
      heldOf: held != null ? (c?.senateSeats?.length ?? 2) : null,
      states: null,
      pending: !!c?.pending,
    };
  }
  const u = usCycle(year);
  const v = usPartyVotes(u, office);
  if (!u || (!v && office !== "legislature")) return null;
  const tracked = office !== "legislature" || legislatureTracks(party);
  const total = v && v.total > 0 ? v.total : null;
  const votes = v && tracked && total && v.parties[party] > 0 ? v.parties[party] : null;
  let won: number | null = null;
  let of: number | null = null;
  if (office === "house" && u.house) {
    won = u.house.seats[party] ?? 0;
    of = Object.values(u.house.seats).reduce((a, b) => a + b, 0) || u.house.districts;
  } else if (office === "legislature" && u.legislature) {
    const s = u.legislature.seats;
    won = party === "D" || party === "R" || party === "O" ? s[party] : 0;
    of = s.D + s.R + s.O;
  } else {
    let w = 0;
    let n = 0;
    for (const st of stateList) {
      const r = stateWins(stateCycle(st.abbr, year), office, party);
      if (r) {
        w += r[0];
        n += r[1];
      }
    }
    if (n) {
      won = w;
      of = n;
    }
  }
  const ss = u.senateSeats;
  const held = office === "senate" && ss ? ((ss as Record<string, number>)[party] ?? 0) : null;
  const states = office === "president" ? (u.president?.states ?? null) : office === "senate" ? (u.senate?.states ?? null) : office === "governor" ? (u.governor?.states ?? null) : office === "house" ? (u.house?.states ?? null) : (u.legislature?.states ?? null);
  return {
    year,
    votes,
    total,
    share: votes != null && total ? (votes / total) * 100 : null,
    margin: v && total ? ((v.parties.D - v.parties.R) / total) * 100 : null,
    place: votes != null && v ? place(v.parties, party) : null,
    won,
    of,
    held,
    heldOf: held != null && ss ? ss.D + ss.R + ss.I + ss.O : null,
    states,
    pending: !!u.pending,
  };
}

/** Every year with numbers for the office (oldest first). */
export function series(office: Office, party: Party, state: string | null): YearStat[] {
  return yearsFor(office)
    .map((y) => yearStat(office, party, y, state))
    .filter((s): s is YearStat => s != null && (s.total != null || s.won != null));
}

export type StateRank = { state: string; name: string; votes: number | null; total: number; share: number | null; margin: number; won: number | null; of: number | null; place: number | null };

/** States ranked by the party's share for one office and year (states without the office that year left out). */
export function rankStates(office: Office, party: Party, year: number): StateRank[] {
  const out: StateRank[] = [];
  for (const st of stateList) {
    const s = yearStat(office, party, year, st.abbr);
    if (!s || s.total == null) continue;
    out.push({ state: st.abbr, name: st.name, votes: s.votes, total: s.total, share: s.share, margin: s.margin ?? 0, won: s.won, of: s.of, place: s.place });
  }
  return out.sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || a.name.localeCompare(b.name));
}

export const datasetBuilt = () => dataset.meta.built;
export const datasetSources = () => dataset.meta.sources;
export { yearsFor };
