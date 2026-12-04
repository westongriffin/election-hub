// What the source pages say beyond the registry in src/lib/sources.ts: the fields the site takes from each source, its
// known gaps, the data files it feeds and the pages that show it. Pure data.

import type { DatumRef } from "../links";

export type SourceCategory = "returns" | "statewide" | "local" | "turnout" | "live" | "2028" | "people";

export const SOURCE_CATEGORIES: { key: SourceCategory; label: string }[] = [
  { key: "returns", label: "Federal and governor returns" },
  { key: "statewide", label: "Other statewide offices, courts and measures" },
  { key: "local", label: "Local and county results" },
  { key: "turnout", label: "Turnout and registration" },
  { key: "live", label: "2026 results" },
  { key: "2028", label: "2028 forecast inputs" },
  { key: "people", label: "People and maps" },
];

export type SourceDetail = {
  category: SourceCategory;
  /** The fields the site takes from it. */
  fields: string[];
  /** Known gaps and caveats, in plain language. */
  gaps?: string[];
  /** Data files on this site built from it (paths under the site root). */
  files?: string[];
  /** Pages that show its numbers. */
  usedBy: { label: string; to: DatumRef }[];
};

const US = (label: string, office?: string): { label: string; to: DatumRef } => ({ label, to: { kind: "us", office: office ?? null } });

export const SOURCE_DETAILS: Record<string, SourceDetail> = {
  "medsl-president": {
    category: "returns",
    fields: ["Candidate", "Party", "Votes by state", "Total votes", "Year"],
    gaps: ["Write-ins and scattered votes are grouped as Other.", "Electoral votes come from the National Archives, not this file."],
    files: ["data/races/XX.json (president rows)", "data/races/US.json", "data/baselines-2028.json"],
    usedBy: [US("National presidential results", "president"), { label: "President, every state", to: { kind: "office", office: "president" } }, { label: "2028 baselines", to: { kind: "f2028" } }],
  },
  "medsl-senate": {
    category: "returns",
    fields: ["Candidate", "Party", "Votes by state", "Special and runoff flags"],
    gaps: ["Fusion candidates' ballot lines are merged into the major party.", "A few runoffs are filled from other sources (see each race)."],
    files: ["data/races/XX.json (senate rows)"],
    usedBy: [US("National Senate results", "senate"), { label: "U.S. Senate, every state", to: { kind: "office", office: "senate" } }, { label: "Senate balance of power, 2024", to: { kind: "balance", year: 2024, chamber: "senate" } }],
  },
  "medsl-house": {
    category: "returns",
    fields: ["Candidate", "Party", "Votes by district", "District number", "Special flag"],
    gaps: ["Ends with 2022; 2024 House returns come from Candidates in American General Elections.", "Names are upper case in the source and some typos are inherited."],
    files: ["data/races/XX.json (house rows)"],
    usedBy: [US("National House results", "house"), { label: "U.S. House, every state", to: { kind: "office", office: "house" } }, { label: "Pennsylvania's 7th District", to: { kind: "district", code: "PA-07" } }],
  },
  "medsl-statewide": {
    category: "statewide",
    fields: ["Office", "Candidate", "Party", "Votes (precinct returns summed to the state)", "Ballot measure yes and no"],
    gaps: ["Some states are missing in some years.", "Only offices on the November ballot."],
    files: ["data/statewide/XX.json"],
    usedBy: [{ label: "Attorney General, every state", to: { kind: "office", office: "attorney_general" } }, { label: "Ballot measures", to: { kind: "office", office: "ballot_measure" } }],
  },
  "medsl-local": {
    category: "local",
    fields: ["Office as on the ballot", "District or seat", "Candidate", "Party (or nonpartisan)", "Votes summed from precincts", "Counties covered", "Number of seats (approximate)"],
    gaps: [
      "Only the November ballot in even years, 2016–2026: odd-year, spring and runoff local elections are not covered.",
      "Local contests are told apart from state and federal ones by office name, so a few may be misfiled.",
      "Winners are the top vote-getters for MEDSL's seat count, which it calls approximate for local offices.",
      "Some counties suppress small vote counts (shown as missing).",
    ],
    files: ["data/local/YYYY/XX.json", "data/local/index.json", "data/search-local.json"],
    usedBy: [{ label: "North Carolina local races, 2024", to: { kind: "local", state: "NC", year: 2024 } }, { label: "Kentucky local races, 2022", to: { kind: "local", state: "KY", year: 2022 } }],
  },
  "medsl-county-president": {
    category: "local",
    fields: ["Presidential votes by county and candidate"],
    gaps: ["Behind a Dataverse guestbook form, which the site's scripts never fill in."],
    usedBy: [],
  },
  "medsl-precinct": {
    category: "local",
    fields: ["County votes for President, U.S. Senate and governor, summed from precinct returns"],
    gaps: ["A state missing from a year falls back to Algara and Amlani where that covers the year."],
    files: ["data/county/<office>-<year>.json"],
    usedBy: [{ label: "Philadelphia County, 2024", to: { kind: "county", fips: "42101", office: "president", year: 2024 } }],
  },
  "medsl-county-senate": {
    category: "local",
    fields: ["2024 U.S. Senate votes by county"],
    gaps: ["Virginia and California's partial-term special come from the precinct returns instead."],
    files: ["data/county/senate-2024.json"],
    usedBy: [{ label: "Maricopa County, Senate 2024", to: { kind: "county", fips: "04013", office: "senate", year: 2024 } }],
  },
  candidates: {
    category: "returns",
    fields: ["Candidate", "Party", "Votes", "Incumbency", "Office"],
    gaps: ["Federal and governor races only."],
    files: ["data/races/XX.json (2024 House, governors 2006–2024)"],
    usedBy: [US("National governor results", "governor"), { label: "Governor, every state", to: { kind: "office", office: "governor" } }],
  },
  slers: {
    category: "statewide",
    fields: ["State house and senate votes and seats by party, by district"],
    gaps: ["No candidate names in the district file.", "Nebraska's nonpartisan legislature is not included.", "Ends with 2022."],
    usedBy: [US("State legislatures", "legislature")],
  },
  kritzer: {
    category: "statewide",
    fields: ["Supreme court candidates and statewide totals", "Retention yes and no"],
    gaps: ["Contested elections through 2023 and retention votes through 2022."],
    files: ["data/statewide/XX.json (supreme_court, retention rows)"],
    usedBy: [{ label: "State supreme courts", to: { kind: "office", office: "supreme_court" } }, { label: "Judicial retention", to: { kind: "office", office: "retention" } }],
  },
  "algara-amlani": {
    category: "local",
    fields: ["County Democratic, Republican and total votes for President, Senate and governor"],
    gaps: ["No Alaska.", "Through 2020."],
    files: ["data/county/<office>-<year>.json"],
    usedBy: [{ label: "Cook County, President 2008", to: { kind: "county", fips: "17031", office: "president", year: 2008 } }],
  },
  ncsl: {
    category: "statewide",
    fields: ["Measure title", "Year", "Passed or failed", "Percent yes"],
    gaps: ["No vote counts; used only where no other source has the measure."],
    files: ["data/statewide/XX.json (ballot_measure rows before 2012)"],
    usedBy: [{ label: "Ballot measures", to: { kind: "office", office: "ballot_measure" } }],
  },
  "nara-ev": {
    category: "returns",
    fields: ["Electoral votes by state and candidate", "Faithless electors"],
    usedBy: [{ label: "2024 presidential race", to: { kind: "race", id: "2024-US-president" } }],
  },
  "uf-turnout": {
    category: "turnout",
    fields: ["Ballots counted", "Vote for the highest office", "Voting-eligible population (VEP)", "Voting-age population (VAP)"],
    gaps: ["Before 2010 many states report only the highest-office vote.", "A few recent figures are rounded estimates pending certification.", "2026 has population estimates only."],
    usedBy: [{ label: "National turnout", to: { kind: "series", state: "US", series: "turnout" } }, { label: "Pennsylvania turnout", to: { kind: "series", state: "PA", series: "turnout" } }],
  },
  eavs: {
    category: "turnout",
    fields: ["Registered voters, active and inactive (question A1a), by jurisdiction, summed by state", "Jurisdictions reporting"],
    gaps: ["Starts in 2004.", "North Dakota has no voter registration.", "Where jurisdictions did not report, the state total runs low (marked “partial”)."],
    usedBy: [{ label: "National registration", to: { kind: "series", state: "US", series: "registration" } }, { label: "Pennsylvania registration", to: { kind: "series", state: "PA", series: "registration" } }],
  },
  cps: {
    category: "turnout",
    fields: ["Percent of the voting-age population who said they were registered", "Percent who said they voted"],
    gaps: ["A survey with a margin of error, not a count; it runs higher than official turnout.", "State figures only (no national row here)."],
    usedBy: [{ label: "Pennsylvania turnout", to: { kind: "series", state: "PA", series: "turnout" } }, { label: "Pennsylvania registration", to: { kind: "series", state: "PA", series: "registration" } }],
  },
  "ballotpedia-reg": {
    category: "turnout",
    fields: ["Registered voters by party (Democratic, Republican, unaffiliated, minor parties)", "As-of date of each snapshot"],
    gaps: ["Only the roughly 30 states that register by party.", "One snapshot per cycle, sometimes months from Election Day.", "Not re-fetched automatically (the site serves a bot challenge)."],
    usedBy: [{ label: "National party rolls", to: { kind: "series", state: "US", series: "registration" } }, { label: "Pennsylvania party rolls", to: { kind: "series", state: "PA", series: "registration" } }],
  },
  wikipedia: {
    category: "statewide",
    fields: ["Results tables from official canvasses: candidate, party, votes"],
    gaps: ["Coverage depends on an article existing for the race."],
    files: ["data/statewide/XX.json", "data/races/XX.json (some rows)"],
    usedBy: [{ label: "Secretary of State, every state", to: { kind: "office", office: "secretary_of_state" } }],
  },
  "wikipedia-statewide": {
    category: "statewide",
    fields: ["Candidate", "Party", "Votes", "Page title"],
    gaps: ["Offices without a results page are absent, not zero."],
    usedBy: [{ label: "Governor, every state", to: { kind: "office", office: "governor" } }, { label: "Lieutenant Governor", to: { kind: "office", office: "lieutenant_governor" } }],
  },
  "wikipedia-legislature": {
    category: "statewide",
    fields: ["State legislative seats by party (no votes)"],
    usedBy: [US("State legislatures", "legislature")],
  },
  "wikipedia-live": {
    category: "live",
    fields: ["Unofficial 2026 counts", "Race calls (winner marks citing AP or other outlets)"],
    gaps: ["Unofficial; refreshed once a day until certified returns replace it."],
    usedBy: [US("2026 results", "senate"), { label: "2026 Senate balance of power", to: { kind: "balance", year: 2026, chamber: "senate" } }],
  },
  "wikipedia-polls": {
    category: "2028",
    fields: ["Pollster", "Field dates", "Sample", "Candidate shares"],
    usedBy: [{ label: "National polling average", to: { kind: "f2028", sub: "national" } }],
  },
  openamerica: {
    category: "live",
    fields: ["Unofficial 2026 counts from state election offices"],
    gaps: ["Counts only, never race calls.", "Only states that publish machine-readable feeds."],
    usedBy: [US("2026 results", "senate")],
  },
  "live-2026": {
    category: "live",
    fields: ["Merged 2026 counts and calls"],
    files: ["live/2026.json"],
    usedBy: [{ label: "2028 Senate map baselines", to: { kind: "f2028", sub: "senate" } }],
  },
  votehub: {
    category: "2028",
    fields: ["Primary polls", "Approval and favorability polls"],
    gaps: ["Licence confirmation pending."],
    files: ["data/polls-2028.json", "data/approval.json"],
    usedBy: [{ label: "Primaries and delegates", to: { kind: "f2028", sub: "primaries" } }, { label: "Approval and favorability", to: { kind: "f2028", sub: "approval" } }],
  },
  pollcheck: {
    category: "2028",
    fields: ["2028 presidential polls with source links"],
    files: ["data/polls-2028.json"],
    usedBy: [{ label: "National polling average", to: { kind: "f2028", sub: "national" } }],
  },
  fec: {
    category: "2028",
    fields: ["Registered 2028 presidential candidates and committees"],
    usedBy: [{ label: "2028 forecast", to: { kind: "f2028" } }],
  },
  polymarket: {
    category: "2028",
    fields: ["Market question", "Outcome prices", "Daily price history", "Volume"],
    gaps: ["Prices are traders' bets, not this site's model; closed to U.S. residents."],
    files: ["data/markets.json"],
    usedBy: [{ label: "Prediction markets", to: { kind: "f2028", sub: "markets" } }],
  },
  predictit: {
    category: "2028",
    fields: ["Market question", "Outcome prices"],
    gaps: ["The API keeps only 90 days of history, so the site saves its own daily copy."],
    files: ["data/markets.json"],
    usedBy: [{ label: "Prediction markets", to: { kind: "f2028", sub: "markets" } }],
  },
  "dnc-rbc": {
    category: "2028",
    fields: ["Primary and caucus dates", "Pledged and automatic delegates by state"],
    files: ["data/primaries-2028.json"],
    usedBy: [{ label: "Primaries and delegates", to: { kind: "f2028", sub: "primaries" } }],
  },
  "congress-legislators": {
    category: "people",
    fields: ["Bioguide, FEC, Wikidata, Ballotpedia and Wikipedia ids", "Official display names"],
    usedBy: [],
  },
  "us-atlas": {
    category: "people",
    fields: ["State and county outlines (Census 2017, Albers projection)", "County names"],
    files: ["data/geo/counties-us.json", "data/geo/counties-XX.json"],
    usedBy: [{ label: "County pages", to: { kind: "county", fips: "42101" } }, { label: "Local races (county filter)", to: { kind: "local", state: "NC", year: 2024 } }],
  },
};
