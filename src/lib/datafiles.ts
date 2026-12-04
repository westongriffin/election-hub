// Contract for the lazy-loaded data files under public/data/ (fetched at runtime, never imported into the bundle).
// Written by the data scripts in scripts/, read by src/lib/fetchData.ts and the entity pages.
// Only erasable TypeScript here (Node scripts may import it with type stripping).
//
// Layout (all paths relative to the site root):
//   data/index.json                      DataIndex: what exists, coverage, sizes (small; loaded by pages that list coverage)
//   data/offices.json                    OfficeDef[]: the office registry (slugs used in race ids and routes)
//   data/races/XX.json                   StateRaces: every federal and governor contest in a state, all candidates, 1976-2026
//   data/statewide/XX.json               StateRaces: every other statewide contest (executive offices, judicial, retention,
//                                        ballot measures; primaries/runoffs where available)
//   data/local/YYYY/XX.json              StateRaces: local contests on the November ballot (MEDSL, 2016-2026)
//   data/local/YYYY/XX-renamed.json      LocalRenamed: local race ids an earlier build published -> the current id
//   data/local/index.json                LocalIndex: local coverage by year and state, with the reasons for gaps
//   data/people.json                     PeopleFile: one row per person (federal + statewide candidates); for scripts and
//                                        download only: the site loads the shards below (people.json is several MB)
//   data/people/index.json               PeopleIndexFile: shard list and redirects (small)
//   data/people/XX.json                  PeopleShard: the people whose id starts with XX (personShard(id))
//   data/people/bioguide.json            PeopleBioguide: Bioguide id -> person id (#/candidate/bioguide/<id>)
//   data/years/YYYY.json                 StateRaces (kind "year"): one year's federal and statewide contests, every state
//   data/office/<slug>.json              StateRaces (kind "office"): every contest of one office, every state and year
//                                        (national office pages); the House is split by year:
//   data/office/house-YYYY.json          StateRaces (kind "office"): one year's House contests, plus 8 earlier years (winners only)
//   data/search.json                     SearchIndex: compact index for the global search box
//   data/search-local.json               SearchIndex: local offices (listed in search.json "more"; load on demand)
//   data/county/<office>-<YYYY>.json     CountyResults: county-level results for one office and year (every county; the
//                                        national county map)
//   data/county/by-state/<office>/XX.json  CountyStateFile: every year of one office in one state (county pages,
//                                        state-scope maps, race pages)
//   data/geo/counties-us.json            CountyGeo: pre-projected county outlines for the national county map
//   data/geo/counties-XX.json            CountyGeo: pre-projected county outlines for one state (state pages)
//   data/geo/ak-house-2013.json          CountyGeo: Alaska state House districts (keys 029NN), 2013 plan, same viewBox as counties-AK
//   data/geo/ak-house-2022.json          CountyGeo: the same for the 2022 plan (Alaska county results are by House district)
//   data/geo/fips-crosswalk.json         FIPS changes applied to the county data so it joins the 2017 outlines (reference)
//   data/baselines-2028.json             Baselines2028: 2020/2024 presidential two-party results by state (for #/2028 only)
//   data/forecast-history.json           ForecastHistory: one snapshot per day, appended by the daily workflow
//   data/approval.json                   ApprovalFile: approval and favorability polls
//   data/markets.json                    MarketsFile: prediction-market prices with attribution
//   data/primaries-2028.json             Primaries2028: calendar and delegate allocation
//   data/downballot-2028.json            Downballot2028: 2028 Senate, governor and House seats with baselines

import type { Party } from "./types";

export type StateCode = string; // "PA", "DC", "US" for national contests

// ---------------------------------------------------------------------------
// Offices
// ---------------------------------------------------------------------------

export type OfficeLevel = "federal" | "state" | "local";
export type OfficeKind = "executive" | "legislative" | "judicial" | "retention" | "measure" | "other";
export type SeatKind = "national" | "statewide" | "district" | "class" | "local";

export type OfficeDef = {
  /** Stable slug used in race ids and routes: "president", "senate", "house", "governor", "attorney_general",
   *  "supreme_court", "ballot_measure", "state_house", "state_senate"; local offices use "local-<normalised name>". */
  slug: string;
  label: string;
  level: OfficeLevel;
  kind: OfficeKind;
  seat: SeatKind;
};

// ---------------------------------------------------------------------------
// Races (contests)
// ---------------------------------------------------------------------------

/** Where a number came from: an id from SOURCES in src/lib/sources.ts (e.g. "medsl-house", "wikipedia", "kritzer"). */
export type SourceId = string;

export type RaceCand = {
  /** Display name: the person's name (Person.name) when the line is linked to a person, else the source's spelling. */
  name: string;
  /** The source's own spelling when it differs from `name` ("Thomas Jonathan (Jon) Ossoff"); set by build-catalog. */
  ballot?: string;
  /** Person id (Person.id) when the candidate is linked to people.json. Absent for local candidates and non-people. */
  pid?: string;
  party: Party;
  /** The party as the source names it ("Democratic-Farmer-Labor", "Working Families", "Nonpartisan"). */
  partyLabel?: string;
  votes: number | null;
  /** Share of the contest total, 0-100. */
  pct: number | null;
  winner?: true;
  /** Incumbent, when the source says so. */
  inc?: true;
  writein?: true;
  /** Advanced to a runoff (or next round) without winning this contest. Never set together with winner. */
  advanced?: true;
  /** Optional (races agent): the ballot lines behind a fusion candidate, largest first, e.g. Democrat + Working Families. */
  lines?: { label?: string; votes: number }[];
  /** Optional (races agent): electoral votes received, on the national presidential contest (races/US.json) only.
   *  Electoral-vote-only recipients (faithless electors' picks) appear with votes null. */
  ev?: number;
};

export type Race = {
  /**
   * Canonical id: "<year>-<STATE>-<office>[-<seat>][-<stage>]", e.g. "2022-PA-house-07", "2020-GA-senate-special-runoff",
   * "2024-US-president", "2024-CA-ballot_measure-prop-1", "2022-NC-local-alamance-county-sheriff". Unique across all files.
   */
  id: string;
  year: number;
  /** ISO date when it differs from the November general election day (runoffs, specials, odd-year races). */
  date?: string;
  state: StateCode;
  office: string;
  /** Display label of the office as on the ballot ("U.S. House", "Attorney General", "Alamance County Sheriff"). */
  officeLabel: string;
  /** District number ("07"), "special", a court seat ("seat-3"), a measure number ("prop-1"), or a local district. */
  seat?: string;
  stage: "general" | "primary" | "runoff";
  special?: true;
  /** For primaries: the party whose primary this is. */
  primaryParty?: Party;
  cands: RaceCand[];
  /** Total votes cast in the contest (null when unknown). */
  total: number | null;
  /** Ballot measures and retention votes. */
  measure?: { title: string; yes: number | null; no: number | null; passed: boolean | null };
  /** Counties the contest covers (5-digit FIPS), for local and county drill-downs. */
  counties?: string[];
  /** Local races: where the contest is, in words ("Wake County", "Coventry, Tolland County", "Ellis County, Gove County
   *  and 2 more counties"). Added by scripts/fetch-local.mjs; generic office names ("City Council") also carry it in
   *  officeLabel as "City Council (Kings County)" when the same name is used in several places. */
  place?: string;
  /** Per-county votes: fips -> votes per candidate, in cands order (yes/no for measures). Optional. */
  byCounty?: Record<string, (number | null)[]>;
  /** Number of seats filled (multi-member races). */
  seats?: number;
  /** Redistricting era (first election year of the district map) for House and legislative districts. */
  era?: number;
  src: SourceId;
  /** Exact page or file the numbers came from, when one exists. */
  url?: string;
  note?: string;
  /** Optional (races agent): presidential contests only. Electoral votes cast per state: D and R for the Democratic and
   *  Republican nominees, other for any other recipient (faithless electors); abstentions are not counted. The national
   *  contest (races/US.json) has every state; a state's contest has its own entry. Source in evSrc/evUrl. */
  ev?: Record<StateCode, { D: number; R: number; other?: number; note?: string }>;
  /** Optional (races agent): source of `ev` ("nara-ev", the National Archives Electoral College results). */
  evSrc?: SourceId;
  evUrl?: string;
};

export type StateRaces = {
  state: StateCode;
  generatedAt: string;
  /** "races" | "statewide" | "local"; "year" for data/years/YYYY.json (state "US": every state's contests of one year). */
  kind: "races" | "statewide" | "local" | "year" | "office";
  /** For local files. */
  year?: number;
  races: Race[];
  /** Plain-language coverage note shown with the data ("No local rows in the source for 2022"). */
  coverage?: string;
};

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export type Person = {
  /** Stable slug: "bernie-sanders-vt"; national candidates (president/VP) use no state suffix. */
  id: string;
  name: string;
  aliases?: string[];
  states: StateCode[];
  /** First and last election year in the data. */
  span: [number, number];
  /** Office slugs the person ran for. */
  offices: string[];
  /** Main party (most frequent). */
  party: Party;
  /** Race ids, oldest first. */
  races: string[];
  ids?: { bioguide?: string; fec?: string[]; wikidata?: string; ballotpedia?: string; wikipedia?: string };
};

export type PeopleFile = {
  generatedAt: string;
  people: Person[];
  /** Optional (races agent): retired person ids -> current id (after merges or renames), so old links keep working. */
  redirects?: Record<string, string>;
};

/** data/people/XX.json: the Person rows whose id starts with XX (see personShard). */
export type PeopleShard = { generatedAt: string; shard: string; people: Person[] };
/** data/people/index.json: which shards exist, and retired ids -> current ids. */
export type PeopleIndexFile = { generatedAt: string; count: number; shards: string[]; redirects?: Record<string, string> };
/** data/people/bioguide.json: Bioguide id (upper case) -> person id. */
export type PeopleBioguide = { generatedAt: string; bioguide: Record<string, string> };

/** The shard a person id lives in: its first two characters, lower case, anything but a-z0-9 as "_" ("bernie-sanders-vt" -> "be"). */
export function personShard(id: string): string {
  return String(id ?? "")
    .toLowerCase()
    .slice(0, 2)
    .replace(/[^a-z0-9]/g, "_")
    .padEnd(2, "_");
}

/** data/local/YYYY/XX-renamed.json: local race ids published by an earlier build -> the id the same contest has now. */
export type LocalRenamed = { generatedAt: string; renamed: Record<string, string> };

/** Compact search index: [label, route hash, kind, extra] rows, e.g. ["Bernie Sanders", "#/candidate/bernie-sanders-vt", "person", "VT · Senate 2006–2024"]. */
export type SearchIndex = {
  generatedAt: string;
  rows: [string, string, "person" | "state" | "race" | "office" | "district" | "county" | "page", string][];
  /** Optional (races agent): further SearchIndex files to load on demand, e.g. ["data/search-local.json"] with every
   *  local office (tens of thousands of rows, kept out of the main index). */
  more?: string[];
  /** Optional: local candidates, one file per first two letters of a name word. `path` has "{k}" for the key
   *  ("data/search-local-names/{k}.json"); `keys` lists the files that exist. Built by scripts/build-catalog.mjs. */
  localNames?: { path: string; keys: string[] };
};

// ---------------------------------------------------------------------------
// Counties
// ---------------------------------------------------------------------------

export type CountyRow = { D: number; R: number; total: number; O?: number; /** winner party when known */ w?: Party; /** top candidates when the source has names */ c?: [string, Party, number][] };

export type CountyResults = {
  office: "president" | "senate" | "governor" | "house";
  year: number;
  src: SourceId;
  /** Keyed by 5-digit FIPS. Connecticut uses the 8 historical counties; Alaska uses state-house districts where noted. */
  rows: Record<string, CountyRow>;
  note?: string;
  // Optional additions written by scripts/fetch-county.mjs:
  /** Dataset page the numbers came from (DOI or repository). */
  url?: string;
  /** When scripts/fetch-county.mjs wrote the file (ISO time). Absent in files written before it was added. */
  generatedAt?: string;
  /** Per-state metadata: a different source for this state (src/url, e.g. a gap filled from Algara & Amlani), whether `rows`
   *  hold a special election (the only Senate race in that state that year), plain-language notes (gaps, straight-party
   *  handling, county sums that differ from the certified statewide result by more than 0.5%), diffPct = county-sum total
   *  minus the statewide total in elections.json as a percent, and geo = the outline file when it is not the county file
   *  (Alaska House districts). */
  states?: Record<StateCode, { src?: SourceId; url?: string; special?: true; note?: string; diffPct?: number | null; geo?: string }>;
  /** Senate only: county rows of a special election in a state that also held a regular Senate race that year. */
  specialRows?: Record<string, CountyRow>;
  /** Votes the source could not place in any county (overseas/UOCAVA ballots, statewide write-ins), by state. */
  unassigned?: Record<StateCode, CountyRow>;
};

/** One year of data/county/by-state/<office>/XX.json: the national file's rows, notes and sources for this state only. */
export type CountyStateYear = {
  src: SourceId;
  url?: string;
  note?: string;
  generatedAt?: string;
  rows: Record<string, CountyRow>;
  /** CountyResults.states[XX] of the national file. */
  meta?: NonNullable<CountyResults["states"]>[StateCode];
  specialRows?: Record<string, CountyRow>;
  /** CountyResults.unassigned[XX]. */
  unassigned?: CountyRow;
};
/** data/county/by-state/<office>/XX.json, written by scripts/fetch-county.mjs. Years as strings ("2020"). */
export type CountyStateFile = { office: CountyResults["office"]; state: StateCode; generatedAt: string; years: Record<string, CountyStateYear> };

export type CountyGeo = {
  /** "US" or a state code. */
  scope: string;
  viewBox: string;
  counties: { fips: string; name: string; state: StateCode; d: string }[];
  /** State outlines for the national file (mesh), as one path. */
  borders?: string;
};

// ---------------------------------------------------------------------------
// 2028 extras
// ---------------------------------------------------------------------------

export type Baselines2028 = {
  /** Optional (added by the foundation work): when scripts/build-baselines-2028.mjs wrote the file. */
  generatedAt?: string;
  /** Optional (added by the foundation work): source ids of the numbers (["medsl-president"]). */
  src?: SourceId[];
  /** Two-party D and R votes by state, plus national, for 2020 and 2024. */
  president: Record<"2020" | "2024", { national: { D: number; R: number }; states: Record<StateCode, { D: number; R: number }> }>;
};

export type ForecastSnapshot = {
  date: string; // YYYY-MM-DD (Central)
  /** Per matchup with at least one poll in the last 365 days, plus the default matchup. */
  matchups: {
    key: string; label: string; national: number; evD: number; evR: number; pDwin: number; pRwin: number; polls: number;
    /** Optional (scripts/forecast-snapshot.mjs): 80% range of Democratic electoral votes [p10, p90]. evD/evR are simulation means. */
    ev80?: [number, number];
    /** Optional: chance of a 269-269 tie (omitted when 0). */
    pTie?: number;
    /** Optional: tipping-point unit code ("PA"). */
    tip?: string;
  }[];
  defaultKey: string;
  /** Optional: true when the snapshot was rebuilt later from the polls that had ended by that date (back-fill), not saved on the day. */
  reconstructed?: true;
  /** Optional: short hash of src/lib/forecast/model.ts + units.ts that produced it, so a chart can mark method changes. */
  model?: string;
};
export type ForecastHistory = { generatedAt: string; snapshots: ForecastSnapshot[] };

export type ApprovalPoll = {
  pollster: string; start: string; end: string; sample: number | null; population: "LV" | "RV" | "A" | null; yes: number; no: number; url: string | null;
  /** Optional: which ApprovalFile.sources entry the row came from ("VoteHub", "Wikipedia"). */
  via?: string;
  /** Optional: VoteHub flags the sponsor as partisan ("D" or "R"). */
  partisan?: "D" | "R";
};
export type ApprovalFile = {
  generatedAt: string;
  sources: { name: string; url: string; licence: string; licenceUrl: string | null }[];
  /** e.g. { subject: "Donald Trump", kind: "approval" }, { subject: "JD Vance", kind: "favorability" } */
  series: { subject: string; kind: "approval" | "favorability"; polls: ApprovalPoll[] }[];
  /** Optional: plain-language coverage note. */
  coverage?: string;
};

export type Market = {
  source: "Polymarket" | "PredictIt";
  id: string;
  question: string;
  url: string;
  outcomes: { name: string; price: number /* 0-1 */ }[];
  /** Daily price history for the leading outcomes. */
  history?: { name: string; points: [string, number][] }[];
  updated: string;
  /** Optional: what the market is about: "winner", "party", "nominee-D", "nominee-R", "vp-D", "vp-R", "state" (presidential
   *  winner in one state), "house", "senate", "congress", "popular-vote", "early-state", "governor", "senate-primary". */
  group?: string;
  /** Optional: state code for state-level markets. */
  state?: StateCode;
  /** Optional: total traded volume in dollars (Polymarket). */
  volume?: number;
  /** Optional: caveat to show with the prices (thin market, contracts left out). */
  note?: string;
};
export type MarketsFile = { generatedAt: string; attribution: string; markets: Market[] };

export type PrimaryContest = { state: StateCode; date: string | null; type: "primary" | "caucus" | "unknown"; pledged: number | null; auto?: number | null; note?: string };
export type Primaries2028 = {
  generatedAt: string;
  sources: { title: string; url: string }[];
  D: { contests: PrimaryContest[]; totalPledged: number | null; totalAuto: number | null; toWin: number | null; note?: string };
  R: { contests: PrimaryContest[]; total: number | null; toWin: number | null; note?: string };
};

export type DownballotSeat = {
  /** "PA" for Senate/governor (with cls for Senate), "PA-07" for House. */
  code: string;
  state: StateCode;
  cls?: 1 | 2 | 3;
  special?: true;
  incumbent: { name: string; party: Party; pid?: string; running?: boolean | null } | null;
  /** Last result for this seat: two-party margin D minus R (points), winner party, year. */
  prior: { year: number; margin: number | null; winner: Party | null };
  /** Presidential 2024 two-party margin in the state or district (points), for a baseline. */
  pres2024: number | null;
  /** Optional: source id of the prior result ("medsl-senate", "cand-governor", "live-2026", "wikipedia", "openamerica"). */
  src?: SourceId;
  /** Optional: page or file the prior result came from. */
  url?: string;
  /** Optional: Race.id of the prior result, for drill-down ("2022-PA-senate", "2026-FL-senate-special", "2026-PA-house-07"). */
  raceId?: string;
  /** Optional: incumbent's status as Wikipedia words it ("Incumbent running", "Incumbent term-limited"). */
  status?: string;
  /** Optional: caveat (undecided 2026 race, same-party top two, appointee). */
  note?: string;
};
export type Downballot2028 = {
  generatedAt: string;
  senate: DownballotSeat[];
  governor: DownballotSeat[];
  house: DownballotSeat[];
  /** Seats not up in 2028, by party, for the chamber totals. */
  holdovers: { senate: Record<string, number>; governor: Record<string, number> };
  note?: string;
};

// ---------------------------------------------------------------------------
// Local results index (data/local/index.json, written by scripts/fetch-local.mjs)
// ---------------------------------------------------------------------------

/** data/local/index.json. A superset of DataIndex.local, with per-file sources and the reasons for empty files. */
export type LocalIndex = {
  generatedAt: string;
  src: string;
  /** Attribution line ("MIT Election Data and Science Lab, official precinct returns (CC0 1.0; …)"). */
  source?: string;
  sourceUrl?: string;
  /** Plain-language note on what is and is not covered. */
  note?: string;
  /** Year -> state -> races in the file. */
  local: Record<string, Record<StateCode, { races: number; bytes: number }>>;
  /** Year -> state -> the exact file the races came from. */
  sources?: Record<string, Record<StateCode, string>>;
  /** Year -> states whose returns hold no local contests. */
  noLocalRows?: Record<string, StateCode[]>;
  /** Year -> states MEDSL has not published (or published without local rows in any copy we can fetch). */
  notPublished?: Record<string, StateCode[]>;
  totals?: Record<string, { states: number; races: number; bytes: number; multiCounty?: number }>;
};

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

export type DataIndex = {
  generatedAt: string;
  races: Record<StateCode, { contests: number; bytes: number }>;
  /** byYear: contests per election year (written by scripts/build-catalog.mjs; absent in older index files). */
  statewide: Record<StateCode, { contests: number; bytes: number; years: [number, number] | null; byYear?: Record<string, number> }>;
  local: Record<string, Record<StateCode, { races: number; bytes: number }>>;
  county: Record<string, number[]>; // office -> years available
  people: { count: number; bytes: number } | null;
  /** data/years/YYYY.json: contests of that year and file size (written by scripts/build-catalog.mjs; absent in older files). */
  years?: Record<string, { contests: number; bytes: number }>;
  /** data/office/<slug>.json (house: data/office/house-YYYY.json, by year) written by scripts/build-catalog.mjs. */
  offices?: Record<string, { contests?: number; bytes?: number; years?: Record<string, { contests: number; bytes: number }> }>;
};
