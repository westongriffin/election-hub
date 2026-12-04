// Data helpers for the candidate page: find a person in people.json, load the race files behind their races, and turn
// each race into one row (result, votes, share, gap to the winner or runner-up).
import type { Person, PeopleFile, Race, RaceCand, StateRaces } from "../../lib/datafiles";
import { loadRaces, loadStatewide, type Loaded } from "../../lib/fetchData";
import { raceIdParts } from "../../lib/route";
import { shareOf } from "../../lib/race-district/race";

/** Offices whose general elections live in data/races/XX.json (everything else is in data/statewide/XX.json). */
const FEDERAL = new Set(["president", "senate", "house", "governor"]);
/** Sources whose numbers are unofficial (the live 2026 count). */
const LIVE_SOURCES = new Set(["wikipedia-live", "live-2026", "openamerica"]);
/** Load the state files of a candidate's presidential state contests only when there are this few (minor candidates). */
const MAX_PRES_STATE_FILES = 6;

// ---------------------------------------------------------------------------
// Finding the person
// ---------------------------------------------------------------------------

type PeopleIndex = { byId: Map<string, Person>; byBioguide: Map<string, Person>; redirects: Record<string, string> };
const indexes = new WeakMap<PeopleFile, PeopleIndex>();

export function peopleIndex(file: PeopleFile): PeopleIndex {
  let ix = indexes.get(file);
  if (!ix) {
    const byId = new Map<string, Person>();
    const byBioguide = new Map<string, Person>();
    for (const p of Array.isArray(file.people) ? file.people : []) {
      if (!p || !p.id) continue;
      byId.set(p.id, p);
      const bg = p.ids?.bioguide;
      if (bg) byBioguide.set(bg.toUpperCase(), p);
    }
    ix = { byId, byBioguide, redirects: file.redirects ?? {} };
    indexes.set(file, ix);
  }
  return ix;
}

export type Lookup = { person: Person; redirectedFrom: string | null } | { person: null; redirectTo: string | null };

/** Resolve a slug (following people.json redirects, up to 5 hops) or a Bioguide id. */
export function findPerson(file: PeopleFile, slug: string, bioguide: string | null): Lookup {
  const ix = peopleIndex(file);
  if (bioguide) {
    const p = ix.byBioguide.get(bioguide.toUpperCase());
    return p ? { person: p, redirectedFrom: null } : { person: null, redirectTo: null };
  }
  const direct = ix.byId.get(slug);
  if (direct) return { person: direct, redirectedFrom: null };
  let cur = slug;
  for (let i = 0; i < 5 && ix.redirects[cur]; i++) cur = ix.redirects[cur];
  if (cur !== slug && ix.byId.has(cur)) return { person: null, redirectTo: cur };
  return { person: null, redirectTo: null };
}

/** People whose slug shares the name part of a slug that was not found ("john-smith" -> john-smith-tx, john-smith-ny). */
export function nearMatches(file: PeopleFile, slug: string, max = 8): Person[] {
  const base = slug.replace(/-[a-z]{2}(-\d+)?$/, "");
  if (base.length < 3) return [];
  const out: Person[] = [];
  const parts = base.split("-").filter(Boolean);
  const last = parts[parts.length - 1];
  for (const p of peopleIndex(file).byId.values()) {
    if (p.id === base || p.id.startsWith(`${base}-`)) out.push(p);
    if (out.length >= max) return out;
  }
  if (out.length === 0 && parts.length > 1 && last.length > 2) {
    // Same surname and first initial ("bob-casey" finds "robert-p-casey-jr-pa" only by surname, so also try first initial).
    for (const p of peopleIndex(file).byId.values()) {
      const ps = p.id.split("-");
      if (ps.includes(last) && ps[0].charAt(0) === parts[0].charAt(0)) out.push(p);
      if (out.length >= max) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Loading the person's races
// ---------------------------------------------------------------------------

const isPresId = (id: string) => /^\d{4}-[A-Z]{2}-president(?:$|-)/.test(id);

export type RacePlan = {
  /** Race ids that get a row (presidential state contests folded into the national contest when it exists). */
  rowIds: string[];
  /** Presidential state contests folded into a national row, by year. */
  presStates: Record<number, string[]>;
  /** Files to load: "races/XX" or "statewide/XX". */
  files: string[];
};

export function planRaces(person: Person): RacePlan {
  const ids = [...new Set(person.races)];
  const nationalYears = new Set(ids.filter((id) => isPresId(id) && id.includes("-US-")).map((id) => Number(id.slice(0, 4))));
  const presStates: Record<number, string[]> = {};
  const rowIds: string[] = [];
  const presOnlyState: string[] = [];
  for (const id of ids) {
    const p = raceIdParts(id);
    if (!p) continue;
    if (isPresId(id) && p.state !== "US" && nationalYears.has(p.year)) {
      (presStates[p.year] ??= []).push(id);
      continue;
    }
    if (isPresId(id) && p.state !== "US") presOnlyState.push(id);
    rowIds.push(id);
  }
  // A minor presidential candidate on many ballots with no national row: keep the rows but only load a few files.
  const presStateCount = new Set(presOnlyState.map((id) => id.slice(5, 7))).size;
  const files = new Set<string>();
  for (const id of rowIds) {
    const p = raceIdParts(id)!;
    const office = p.rest.split("-")[0];
    if (isPresId(id) && p.state !== "US" && presStateCount > MAX_PRES_STATE_FILES) continue;
    const general = !/-(primary|runoff)(-[a-z])?$/.test(p.rest);
    if (FEDERAL.has(office)) files.add(`races/${p.state}`);
    // Governor primaries and runoffs, and every other statewide office, are in the statewide files.
    if (!FEDERAL.has(office) || !general) files.add(`statewide/${p.state}`);
  }
  return { rowIds, presStates, files: [...files].sort() };
}

export type RaceFiles = { races: Map<string, Race>; /** Files that are not published (404). */ missing: string[]; generatedAt: string[] };

/** Load every file in the plan; a missing statewide file is not an error (the state has none yet). */
export async function loadRaceFiles(files: string[]): Promise<Loaded<RaceFiles>> {
  const results = await Promise.all(
    files.map((f) => {
      const [kind, st] = f.split("/");
      return (kind === "races" ? loadRaces(st) : loadStatewide(st)).then((r) => [f, r] as const);
    }),
  );
  const races = new Map<string, Race>();
  const missing: string[] = [];
  const generatedAt: string[] = [];
  for (const [f, r] of results) {
    if (r.status === "error") return { status: "error", url: r.url, message: `${f}.json: ${r.message}` };
    if (r.status === "missing") {
      missing.push(f);
      continue;
    }
    const data: StateRaces = r.data;
    if (data.generatedAt) generatedAt.push(data.generatedAt);
    for (const race of Array.isArray(data.races) ? data.races : []) if (race && race.id && !races.has(race.id)) races.set(race.id, race);
  }
  return { status: "ok", url: "", data: { races, missing, generatedAt } };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type Result = "won" | "lost" | "advanced" | "unknown" | "measure";

export type CareerRow = {
  id: string;
  year: number;
  state: string;
  office: string;
  race: Race | null;
  cand: RaceCand | null;
  result: Result;
  /** Points ahead of the runner-up (winners) or behind the last winner (others); null when it does not apply. */
  gap: number | null;
  /** The person's share (0-100), from votes over total where known (rounded once, as on the race page). */
  share: number | null;
  unofficial: boolean;
  /** Presidential state contests folded into this national row. */
  presStates: string[];
};

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/** The person's line in a race: by pid, else by name or alias. */
export function findCand(race: Race, person: Person): RaceCand | null {
  const cands = Array.isArray(race.cands) ? race.cands : [];
  const byPid = cands.find((c) => c.pid === person.id);
  if (byPid) return byPid;
  const names = new Set([person.name, ...(person.aliases ?? [])].map(norm));
  return cands.find((c) => names.has(norm(c.name))) ?? null;
}

function resultOf(race: Race, cand: RaceCand | null): { result: Result; gap: number | null } {
  if (!cand) return { result: race.measure ? "measure" : "unknown", gap: null };
  const cands = (race.cands ?? []).filter((c) => c !== cand);
  const winners = (race.cands ?? []).filter((c) => c.winner);
  const result: Result = cand.winner ? "won" : cand.advanced ? "advanced" : winners.length ? "lost" : "unknown";
  const own = shareOf(cand, race.total ?? null);
  if (own == null) return { result, gap: null };
  const pcts = (list: RaceCand[]) => list.map((c) => shareOf(c, race.total ?? null)).filter((p): p is number => p != null);
  let gap: number | null = null;
  if (cand.winner) {
    const others = pcts(cands.filter((c) => !c.winner));
    gap = others.length ? own - Math.max(...others) : null;
  } else if (winners.length) {
    const w = pcts(winners);
    gap = w.length ? own - Math.min(...w) : null;
  } else {
    const others = pcts(cands);
    gap = others.length ? own - Math.max(...others) : null;
  }
  return { result, gap };
}

const STAGE_RANK: Record<string, number> = { runoff: 3, general: 2, primary: 1 };

export function buildRows(person: Person, plan: RacePlan, files: RaceFiles): CareerRow[] {
  const rows = plan.rowIds.map((id): CareerRow => {
    const p = raceIdParts(id)!;
    const race = files.races.get(id) ?? null;
    const cand = race ? findCand(race, person) : null;
    const { result, gap } = race ? resultOf(race, cand) : { result: "unknown" as Result, gap: null };
    const unofficial = !!race && (LIVE_SOURCES.has(race.src) || /unofficial/i.test(race.note ?? ""));
    return {
      id,
      year: p.year,
      state: p.state,
      office: race?.office ?? p.rest.split("-")[0],
      race,
      cand,
      result,
      gap,
      share: cand ? shareOf(cand, race?.total ?? null) : null,
      unofficial,
      presStates: isPresId(id) && p.state === "US" ? (plan.presStates[p.year] ?? []) : [],
    };
  });
  const stageRank = (r: CareerRow) => STAGE_RANK[r.race?.stage ?? (/-(runoff)(-[a-z])?$/.test(r.id) ? "runoff" : /-(primary)(-[a-z])?$/.test(r.id) ? "primary" : "general")] ?? 0;
  return rows.sort((a, b) => b.year - a.year || (b.race?.date ?? "").localeCompare(a.race?.date ?? "") || stageRank(b) - stageRank(a) || a.id.localeCompare(b.id));
}

/**
 * A presidential line that is not a run for the office: write-in votes in a state or two, or an electoral vote from a
 * faithless elector with no popular vote. Shown in the table, marked, and left out of the won/lost record.
 */
export function notACandidacy(row: CareerRow): boolean {
  const c = row.cand;
  if (row.office !== "president" || !c || c.winner) return false;
  return Boolean(c.writein) || (c.votes == null && c.pct == null);
}

export const RESULT_LABEL: Record<Result, string> = { won: "Won", lost: "Lost", advanced: "Advanced", unknown: "No result marked", measure: "—" };

/** "U.S. Senate", "U.S. House PA-01", "Attorney General Democratic primary", with special and runoff. */
export function contestName(row: CareerRow, partyName: (p: string) => string): string {
  const r = row.race;
  const label = r?.officeLabel ?? row.office;
  const bits = [label];
  if (r?.special) bits.push("special");
  if (r?.stage === "primary") bits.push(r.primaryParty ? `${partyName(r.primaryParty)} primary` : "primary");
  if (r?.stage === "runoff") bits.push(r.primaryParty ? `${partyName(r.primaryParty)} runoff` : "runoff");
  return bits.join(" ");
}
