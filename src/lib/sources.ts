// Registry of every data source the site uses or plans to use. Race.src and the other SourceId fields in
// src/lib/datafiles.ts hold an `id` from this list; #/source/<id> renders the entry (src/pages/SourcePage.tsx).
// Pure data (Node scripts may import it with type stripping).

export type Source = {
  /** Stable id used in data files (Race.src) and routes (#/source/<id>). */
  id: string;
  name: string;
  /** Landing page, DOI or API base. */
  url: string;
  licence: string;
  licenceUrl: string | null;
  /** What it covers, in plain language. */
  coverage: string;
  notes?: string;
  /** Who publishes it (for the attribution line). */
  publisher?: string;
  /** "in use" today; "planned" when a data script for it is being added. */
  status?: "in use" | "planned";
};

const CC0 = { licence: "CC0 1.0 (public domain dedication)", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/" };
const CC_BY = { licence: "CC BY 4.0", licenceUrl: "https://creativecommons.org/licenses/by/4.0/" };
const CC_BY_SA = { licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };
const PD = { licence: "Public domain (U.S. government work)", licenceUrl: "https://www.usa.gov/government-copyright" };
const MEDSL = "MIT Election Data and Science Lab";

export const SOURCES: Source[] = [
  // ---- MIT Election Data and Science Lab (one entry per dataset) ----
  {
    id: "medsl-president",
    name: "U.S. President 1976–2024 (state returns)",
    publisher: MEDSL,
    url: "https://doi.org/10.7910/DVN/42MVDX",
    ...CC0,
    coverage: "Presidential general-election votes by state, candidate and party, 1976–2024.",
    status: "in use",
  },
  {
    id: "medsl-senate",
    name: "U.S. Senate statewide 1976–2024",
    publisher: MEDSL,
    url: "https://doi.org/10.7910/DVN/PEJ5QU",
    ...CC0,
    coverage: "U.S. Senate general, special and runoff votes by state and candidate, 1976–2024.",
    status: "in use",
  },
  {
    id: "medsl-house",
    name: "U.S. House 1976–2022 (district returns)",
    publisher: MEDSL,
    url: "https://doi.org/10.7910/DVN/IG0UN2",
    ...CC0,
    coverage: "U.S. House votes by district and candidate, 1976–2022 (2024 comes from Candidates in American General Elections).",
    notes: "Names are stored upper case as in the source; some typos are inherited (corrected in the build where found).",
    status: "in use",
  },
  {
    id: "medsl-statewide",
    name: "State precinct-level returns 2016–2024 (statewide contests)",
    publisher: MEDSL,
    url: "https://electionlab.mit.edu/data",
    ...CC0,
    coverage: "Every statewide contest on the November ballot (executive offices, courts, ballot measures), summed from precinct returns, 2016–2024.",
    notes: "Some states are missing in some years. The 2018 and 2020 Dataverse copies sit behind a guestbook form, which the scripts never fill in; GitHub copies are used instead.",
    status: "in use",
  },
  {
    id: "medsl-local",
    name: "Official precinct returns: local contests 2016–2026",
    publisher: MEDSL,
    url: "https://github.com/MEDSL",
    ...CC0,
    coverage: "Local contests that share the November even-year ballot (county, municipal, school board, judicial, special district, local measures).",
    notes: "Even-year November elections only. 2020 covers 31 states (older GitHub copy). Odd-year and spring local elections are not in any open national source.",
    status: "in use",
  },
  {
    id: "medsl-county-president",
    name: "County Presidential Election Returns 2000–2024",
    publisher: MEDSL,
    url: "https://doi.org/10.7910/DVN/VOQCHQ",
    ...CC0,
    coverage: "Presidential votes by county, 2000–2024.",
    notes: "Dataverse requires a guestbook form; the owner downloads the file once by hand. The 2000–2016 GitHub mirror has no guestbook.",
    status: "planned",
  },
  {
    id: "medsl-precinct",
    name: "Official precinct returns 2016, 2022 and 2024, summed to counties",
    publisher: MEDSL,
    url: "https://github.com/MEDSL/2024-elections-official",
    ...CC0,
    coverage: "County votes for President (2016, 2024), U.S. Senate (2016, 2022, 2024) and governor (2016, 2022, 2024), summed from precinct returns.",
    notes: "GitHub repositories, no guestbook: MEDSL/official-precinct-returns (2016), MEDSL/2022-elections-official and MEDSL/2024-elections-official. A state missing from a year falls back to Algara & Amlani where that covers the year.",
    status: "in use",
  },
  {
    id: "medsl-county-senate",
    name: "U.S. Senate 2024 by county",
    publisher: MEDSL,
    url: "https://github.com/MEDSL/2024-elections-official/blob/main/2024-senate-county.csv",
    ...CC0,
    coverage: "2024 U.S. Senate votes by county (state totals match the certified results).",
    notes: "Virginia and California's partial-term special come from the precinct returns instead, because this file folds Richmond and Roanoke cities into their counties.",
    status: "in use",
  },
  // ---- Other election returns ----
  {
    id: "candidates",
    name: "Candidates in American General Elections, 2006–2024",
    publisher: "Snyder et al., Harvard Dataverse",
    url: "https://doi.org/10.7910/DVN/DGDRDT",
    ...CC0,
    coverage: "Every candidate in federal and gubernatorial general elections, with incumbency; used for the 2024 House and all governor races 2006–2024.",
    status: "in use",
  },
  {
    id: "slers",
    name: "State Legislative Election Returns 1967–2022",
    publisher: "Carl Klarner, Harvard Dataverse",
    url: "https://doi.org/10.7910/DVN/FJOGJB",
    ...CC0,
    coverage: "State house and senate votes and seats by party, by district, 1967–2022.",
    notes: "No candidate names in the district file. Nebraska's nonpartisan legislature is excluded.",
    status: "in use",
  },
  {
    id: "kritzer",
    name: "State Supreme Court Election Data",
    publisher: "Herbert M. Kritzer, Harvard Dataverse",
    url: "https://doi.org/10.7910/DVN/1P1JFG",
    ...CC0,
    coverage: "Statewide totals for state supreme court elections 1946–2023 and retention votes 1936–2022.",
    status: "in use",
  },
  {
    id: "algara-amlani",
    name: "Replication data: county-level election returns 1868–2020",
    publisher: "Carlos Algara and Sharif Amlani, Harvard Dataverse",
    url: "https://doi.org/10.7910/DVN/DGUMFI",
    ...CC0,
    coverage: "County-level Democratic, Republican and total votes for President (1976–2012 and 2020 here), Senate and governor through 2020.",
    notes: "No Alaska. Distributed as R .Rdata files, converted once.",
    status: "in use",
  },
  {
    id: "ncsl",
    name: "NCSL Ballot Measures Database (via MSU IPPSR)",
    publisher: "National Conference of State Legislatures; file hosted by the Institute for Public Policy and Social Research, Michigan State University",
    url: "https://ippsr.msu.edu/sites/default/files/ncsl/ncslballotmeasures.csv",
    licence: "Facts only (measure name, year, pass/fail and percent yes); no data licence stated",
    licenceUrl: null,
    coverage: "Statewide ballot measures before 2012: title, pass/fail and percent yes (no vote counts).",
    notes: "Used only where no MEDSL, Kritzer or Wikipedia result exists for the measure.",
    status: "in use",
  },
  {
    id: "nara-ev",
    name: "Electoral College results",
    publisher: "U.S. National Archives and Records Administration",
    url: "https://www.archives.gov/electoral-college",
    ...PD,
    coverage: "Electoral votes by state and candidate for every presidential election; each race links its year's page.",
    status: "in use",
  },
  // ---- Turnout and registration ----
  {
    id: "uf-turnout",
    name: "General Election Turnout Rates 1980–2024",
    publisher: "University of Florida Election Lab (Michael McDonald)",
    url: "https://election.lab.ufl.edu/voter-turnout/",
    ...CC_BY,
    coverage: "Ballots counted, highest-office vote, voting-age and voting-eligible population by state, 1980–2024, plus 2026 population estimates.",
    notes: "Attribution required.",
    status: "in use",
  },
  {
    id: "eavs",
    name: "Election Administration and Voting Survey (EAVS) 2004–2024",
    publisher: "U.S. Election Assistance Commission",
    url: "https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys",
    ...PD,
    coverage: "Registered voters (question A1a) by jurisdiction, summed per state, every federal election 2004–2024.",
    notes: "North Dakota has no voter registration. Low totals flag jurisdictions that did not report.",
    status: "in use",
  },
  {
    id: "cps",
    name: "Current Population Survey, Voting and Registration Supplement (tables A-3, A-5)",
    publisher: "U.S. Census Bureau",
    url: "https://www.census.gov/data/tables/time-series/demo/voting-and-registration/voting-historical-time-series.html",
    ...PD,
    coverage: "Self-reported registration and voting rates by state, 1974–2024 (a survey, not official counts).",
    status: "in use",
  },
  {
    id: "ballotpedia-reg",
    name: "Partisan affiliations of registered voters",
    publisher: "Ballotpedia (compiled from state election offices)",
    url: "https://ballotpedia.org/Partisan_affiliations_of_registered_voters",
    licence: "Facts from state election offices; Ballotpedia's own text is GNU FDL",
    licenceUrl: "https://ballotpedia.org/Ballotpedia:Copyrights",
    coverage: "Registered voters by party in the roughly 30 states that register by party, one snapshot per cycle, 2000–2026.",
    notes:
      "Only the numbers (facts published by state election offices) are used. Ballotpedia's copyright page names the GNU Free Documentation License for its wiki text, not CC BY-SA as the README said. Ballotpedia now serves a bot challenge, so the counts are not re-fetched automatically.",
    status: "in use",
  },
  // ---- Wikipedia ----
  {
    id: "wikipedia",
    name: "Wikipedia election articles",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/",
    ...CC_BY_SA,
    coverage: "Results tables that editors compile from official canvasses; used where no open dataset exists. Each race links its exact article.",
    notes: "Share-alike: data derived from Wikipedia stays under CC BY-SA 4.0.",
    status: "in use",
  },
  {
    id: "wikipedia-statewide",
    name: "Wikipedia statewide results tables",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/Category:State_elections_in_the_United_States",
    ...CC_BY_SA,
    coverage: "Governors before 2006 and other statewide offices from 2000, from per-office results pages.",
    notes: "Coverage depends on a results page existing for the office, state and year.",
    status: "in use",
  },
  {
    id: "wikipedia-legislature",
    name: "Wikipedia state legislative election summaries",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/2024_United_States_state_legislative_elections",
    ...CC_BY_SA,
    coverage: "State legislative seats by party from 2023 (no vote totals).",
    status: "in use",
  },
  {
    id: "wikipedia-live",
    name: "Wikipedia 2026 results tables and race calls",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/2026_United_States_elections",
    ...CC_BY_SA,
    coverage: "Unofficial 2026 counts for states without an official feed, and race calls (the winner marks editors add when citing AP or other media calls).",
    notes: "Unofficial; refreshed once a day until certified returns replace it.",
    status: "in use",
  },
  {
    id: "wikipedia-polls",
    name: "Wikipedia 2028 polling tables",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/Nationwide_opinion_polling_for_the_2028_United_States_presidential_election",
    ...CC_BY_SA,
    coverage: "2028 head-to-head, state and primary polls.",
    status: "in use",
  },
  // ---- Live 2026 ----
  {
    id: "openamerica",
    name: "Open America elections API",
    publisher: "Open America (from official state election offices)",
    url: "https://openamerica.io/elections/api/",
    licence: "Open America API terms (credit Open America and the state election offices)",
    licenceUrl: "https://openamerica.io/elections/api/",
    coverage: "Unofficial 2026 counts from state election offices that publish machine-readable feeds. Counts only, no race calls.",
    status: "in use",
  },
  {
    id: "live-2026",
    name: "Election Hub live 2026 results file",
    publisher: "Election Hub (compiled from Open America and Wikipedia)",
    url: "https://election.wes-griffin.com/live/2026.json",
    licence: "Counts from state election offices via Open America (credit required); counts and calls from Wikipedia under CC BY-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    coverage: "This site's merged 2026 results (counts and race calls), used for 2028 baselines where the 2026 race decides the seat.",
    notes: "Unofficial until certified; see Open America elections API and Wikipedia 2026 results tables for the underlying sources.",
    status: "in use",
  },
  // ---- 2028 ----
  {
    id: "votehub",
    name: "VoteHub polling API",
    publisher: "VoteHub",
    url: "https://votehub.com/polls/api/",
    ...CC_BY,
    coverage: "2028 primary polls; presidential approval and favorability (Trump, Vance, Congress, Supreme Court).",
    notes: "Credit VoteHub and each poll's original source. VoteHub's licence page could not be read (Cloudflare); confirmation by email is pending.",
    status: "in use",
  },
  {
    id: "wikipedia-approval",
    name: "Wikipedia: Opinion polling on the second Trump presidency",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/Opinion_polling_on_the_second_Trump_presidency",
    ...CC_BY_SA,
    coverage: "Approval polls VoteHub lacks, and approval of cabinet members (Rubio, Hegseth, RFK Jr. and others).",
    status: "in use",
  },
  {
    id: "wikipedia-primaries-2028",
    name: "Wikipedia: 2028 presidential primaries (calendar)",
    publisher: "Wikipedia contributors",
    url: "https://en.wikipedia.org/wiki/2028_Democratic_Party_presidential_primaries",
    ...CC_BY_SA,
    coverage: "2028 primary and caucus dates as states set them; 2024 dates and delegates for reference.",
    status: "in use",
  },
  {
    id: "rnc-rules",
    name: "Rules of the Republican Party, Rule No. 14",
    publisher: "Republican National Committee",
    url: "https://prod-static.gop.com/media/Rules_Of_The_Republican_Party.pdf",
    licence: "Published party rules (facts: delegate formula)",
    licenceUrl: null,
    coverage: "The delegate formula behind this site's 2028 Republican delegate estimate.",
    status: "in use",
  },
  {
    id: "forecast-history",
    name: "Election Hub 2028 forecast history",
    publisher: "Election Hub (computed from the 2028 poll file)",
    url: "https://election.wes-griffin.com/data/forecast-history.json",
    licence: "Computed from CC BY-SA 4.0 and CC BY 4.0 poll data",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    coverage: "Daily model snapshots per 2028 matchup; early ones reconstructed.",
    status: "in use",
  },
  {
    id: "pollcheck",
    name: "PollCheck 2028 presidential polls",
    publisher: "PollCheck (derived from Wikipedia)",
    url: "https://www.pollcheck.com/president-2028/",
    ...CC_BY_SA,
    coverage: "2028 presidential polls with source links.",
    status: "in use",
  },
  {
    id: "fec",
    name: "OpenFEC: 2028 presidential candidates",
    publisher: "Federal Election Commission",
    url: "https://www.fec.gov/data/candidates/president/?election_year=2028",
    ...PD,
    coverage: "Registered 2028 presidential candidates and committees.",
    status: "in use",
  },
  {
    id: "polymarket",
    name: "Polymarket (international) prediction markets",
    publisher: "Polymarket",
    url: "https://polymarket.com/",
    licence: "Polymarket terms of service (no data licence; prices shown with credit and a link to each market)",
    licenceUrl: "https://polymarket.com/tos",
    coverage: "2028 winner, party, nomination and state markets; daily price history.",
    notes: "polymarket.com is closed to U.S. residents. Market prices are not probabilities from this site's model.",
    status: "in use",
  },
  {
    id: "predictit",
    name: "PredictIt markets",
    publisher: "PredictIt (Aristotle / Victoria University of Wellington)",
    url: "https://www.predictit.org/",
    licence: "PredictIt API terms: non-commercial use with attribution",
    licenceUrl: "https://www.predictit.org/",
    coverage: "2028 winner, party, nomination and early-state primary markets.",
    notes: "History from the API goes back only 90 days, so the site keeps its own daily copy.",
    status: "in use",
  },
  {
    id: "dnc-rbc",
    name: "DNC Rules and Bylaws Committee report, August 2026",
    publisher: "Democratic National Committee, Office of the Secretary",
    url: "https://demrulz.org/?p=6619",
    licence: "Published party rules (facts: dates and delegate counts)",
    licenceUrl: null,
    coverage: "2028 Democratic calendar and delegate allocation by state (3,774 pledged, 741 automatic).",
    status: "in use",
  },
  // ---- People and geography ----
  {
    id: "congress-legislators",
    name: "congress-legislators",
    publisher: "The unitedstates project on GitHub",
    url: "https://github.com/unitedstates/congress-legislators",
    ...CC0,
    coverage: "Every member of Congress with Bioguide, FEC, Wikidata, Ballotpedia and Wikipedia ids and official display names; used to link candidates and fix name casing.",
    status: "planned",
  },
  {
    id: "us-atlas",
    name: "us-atlas (Census cartographic boundaries as TopoJSON)",
    publisher: "Mike Bostock",
    url: "https://github.com/topojson/us-atlas",
    licence: "ISC",
    licenceUrl: "https://github.com/topojson/us-atlas/blob/master/LICENSE.md",
    coverage: "State and county outlines (Census 2017 edition, Albers projection) for the county maps.",
    status: "in use",
  },
];

/** Other ids that data files or older links may use. */
export const SOURCE_ALIASES: Record<string, string> = {
  klarner: "slers",
  medsl: "medsl-president",
  "medsl-senate-runoff": "medsl-senate",
  "wikipedia-history": "wikipedia-statewide",
  "polls-2028": "wikipedia-polls",
  snyder: "candidates",
  bioguide: "congress-legislators",
  // Ids the data scripts write (scripts/fetch-statewide.mjs, scripts/fetch-2028-extras.mjs, markets.json `source`).
  "medsl-state": "medsl-statewide",
  "cand-governor": "candidates",
  Polymarket: "polymarket",
  PredictIt: "predictit",
};

export const SOURCE_BY_ID: Record<string, Source> = Object.fromEntries(SOURCES.map((s) => [s.id, s]));

/** The source for an id (aliases resolved), or null. */
export function getSource(id: string | null | undefined): Source | null {
  if (!id) return null;
  return SOURCE_BY_ID[id] ?? SOURCE_BY_ID[SOURCE_ALIASES[id] ?? ""] ?? null;
}
