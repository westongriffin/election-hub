// Shared contract for the 2028 forecast: the polls file written by scripts/fetch-polls-2028.mjs,
// the model in model.ts, and the page in src/pages/Forecast2028.tsx.
// Only erasable TypeScript here (Node imports it directly with type stripping).

export type FParty = "D" | "R" | "I";
export type Population = "LV" | "RV" | "A" | "V";
export type Region = "Northeast" | "Midwest" | "South" | "West";

/** A voting unit that awards electoral votes: a state, DC, or a Maine/Nebraska congressional district. */
export type UnitCode = string; // "PA", "DC", "ME-2", "NE-2"

export type PollCandidate = { name: string; party: FParty; pct: number };

export type Poll = {
  /** Stable id: pollster|end|matchupKey|geo. */
  id: string;
  pollster: string;
  url: string | null;
  /** ISO dates (YYYY-MM-DD). start === end for one-day polls. */
  start: string;
  end: string;
  sample: number | null;
  population: Population | null;
  /** In table order. pct is 0–100. */
  results: PollCandidate[];
  undecided: number | null;
  /** Set when the poll came from a source other than Wikipedia's tables (a PollSource name, e.g. "PollCheck"). */
  via?: string;
};

export type MatchupCandidate = { name: string; short: string; party: FParty };

/**
 * A head-to-head built for a pairing nobody has polled yet: its national margin is estimated from the polled
 * matchups of the same candidates (see model.ts estimateMargin). Such a matchup has national: [] and states: {},
 * except a stale one (stale: true), which keeps its old polls.
 */
export type MatchupEstimate = {
  /** Estimated two-party margin, D minus R, in points. */
  margin: number;
  /** Keys of the polled two-way matchups the estimate draws on (those including either candidate). */
  basis: string[];
  /** National polls behind those matchups. */
  polls: number;
  /**
   * Each candidate's own evidence: national polls and summed poll weight (W) of the polled two-way matchups that
   * include the Republican (rPolls/rWeight) or the Democrat (dPolls/dWeight). A side with weight well under 0.5
   * is estimated as roughly a generic candidate of the party, however large `polls` is.
   */
  rPolls?: number;
  rWeight?: number;
  dPolls?: number;
  dWeight?: number;
  /** True when the pairing was polled but every national poll is past the 730-day cutoff, so it is estimated. */
  stale?: boolean;
};

export type Matchup = {
  /** Candidate surnames ordered R, D, I and joined by "|", e.g. "Vance|Newsom" or "Vance|Newsom|Rodgers". */
  key: string;
  /** As Wikipedia titles it, e.g. "JD Vance vs. Gavin Newsom". */
  label: string;
  candidates: MatchupCandidate[];
  national: Poll[];
  /** State or district polls keyed by UnitCode. */
  states: Record<UnitCode, Poll[]>;
  /** Present only on a matchup built by the model for an unpolled pairing. Never in the polls file. */
  estimate?: MatchupEstimate;
};

export type PrimaryPoll = {
  pollster: string;
  url: string | null;
  start: string;
  end: string;
  sample: number | null;
  population: Population | null;
  /** Every candidate column with a number; pct 0–100. */
  results: { name: string; pct: number }[];
  /** Set when the poll came from a source other than Wikipedia's tables (a PollSource name, e.g. "VoteHub"). */
  via?: string;
};

/** Where the file's data came from, for attribution. */
export type PollSource = {
  /** Short name, used as Poll.via ("Wikipedia", "VoteHub", "PollCheck", "FEC"). */
  name: string;
  /** Page or endpoint title as shown in the credits. */
  title: string;
  url: string;
  /** e.g. "CC BY-SA 4.0", "CC BY 4.0", "Public domain". */
  licence: string;
  licenceUrl: string | null;
};

/** How each source fared in the last refresh. */
export type SourceStatus = {
  name: string;
  ok: boolean;
  /** Polls from this source in the file (after duplicates of Wikipedia polls were dropped). */
  polls: number;
  /** True when the source failed and its polls were carried over from the previous file. */
  kept: boolean;
  note?: string;
};

export type CandidateStatus = "declared" | "exploratory" | "unclear" | "interest";

export type Candidate = {
  name: string;
  status: CandidateStatus;
  /** ISO date the campaign or committee was announced, when listed. */
  announced: string | null;
  /** Most recent office or role, as listed. */
  role: string | null;
  /** FEC candidate id and total receipts (dollars) when matched to an FEC filing. */
  fecId: string | null;
  receipts: number | null;
};

export type PollsFile = {
  /** When the general-election polls last changed source data (kept from the previous file when they were kept). */
  generatedAt: string;
  /** When the refresh last ran successfully (daily at 7 a.m. Central). Absent in older files. */
  checkedAt?: string;
  /** Pages and feeds the data was read from, with their licences. Older files lack publisher fields. */
  sources: (Partial<PollSource> & { title: string; url: string })[];
  matchups: Matchup[];
  primaries: { D: PrimaryPoll[]; R: PrimaryPoll[] };
  /** Per-source outcome of the last refresh. Absent in older files. */
  sourceStatus?: SourceStatus[];
  /** Declared, exploratory and interested candidates per party (Wikipedia, with FEC filings). Absent in older files. */
  candidates?: { D: Candidate[]; R: Candidate[] };
};

/** Presidential results for the Maine and Nebraska districts (statewide results come from elections.json). */
export type DistrictResults = Record<"2020" | "2024", Record<"ME-1" | "ME-2" | "NE-1" | "NE-2" | "NE-3", { D: number; R: number; total: number }>>;

/** Two-party baseline margin (D minus R, percentage points of the D+R vote) per unit for one past election. */
export type Baseline = { year: 2020 | 2024; national: number; units: Record<UnitCode, number> };

export type Rating = "Safe D" | "Likely D" | "Lean D" | "Tossup" | "Lean R" | "Likely R" | "Safe R";

/**
 * A user's pick for one unit: any rating colour. "D" and "R" are Safe (the unit is locked to that party, as before);
 * "LikelyD"/"LeanD"/"LeanR"/"LikelyR" set the unit's win chance (see PICK_CHANCE in model.ts) and count for that
 * party in the electoral-vote tally; "T" (Tossup) sets it to 50% and counts for neither side in the tally.
 * The same strings are used in the URL (o=PA:LeanD,GA:R); "D", "R" and "T" keep old links working.
 */
export type Override = "D" | "LikelyD" | "LeanD" | "T" | "LeanR" | "LikelyR" | "R";

/** A user's custom situation. Shifts are percentage points of two-party margin; positive moves toward D. */
export type Scenario = {
  /**
   * Matchup key: a polled matchup's key, or for an unpolled two-way pairing the same format ("R surname|D surname",
   * using the candidates' short names), which the model resolves to an estimated matchup.
   */
  matchupKey: string;
  /** Where unit means come from: the poll model, or a past result as the starting map. */
  base: "polls" | "2024" | "2020";
  nationalShift: number;
  regionShift: Record<Region, number>;
  /** Units the user picked a rating colour for. */
  overrides: Record<UnitCode, Override>;
};

export type Average = {
  /** Weighted two-party margin, D minus R, in points. Null when no polls. */
  margin: number | null;
  /** Weighted average share (0–100) per candidate name. */
  shares: Record<string, number>;
  polls: number;
  /** sum of contributing poll weights (W in the state blend) */
  weightSum: number;
  lastPoll: string | null;
  /** Weight given to each poll id. */
  weights: Record<string, number>;
};

export type UnitProjection = {
  code: UnitCode;
  name: string;
  ev: number;
  region: Region;
  /** Mean two-party margin after shifts, D minus R. */
  margin: number;
  /** Standard deviation of the unit's margin (national, regional and state error combined). */
  sd: number;
  /** Probability the Democrat carries the unit (1 or 0 when overridden to D or R). */
  pD: number;
  rating: Rating;
  /**
   * How the mean was formed. A Maine/Nebraska district without its own polls that carries its
   * statewide unit's state-poll adjustment is "state polls + national" with statePolls 0.
   */
  source: "state polls + national" | "national swing" | "2024 result" | "2020 result";
  /** Number of the unit's own state polls that contributed (0 when none). */
  statePolls: number;
  /** The user's pick. With a pick, margin stays the model's margin and pD/rating follow the pick. */
  override?: Override;
  /** With a Likely/Lean/Tossup pick: the mean the simulation uses so the unit's chance matches the pick. */
  pickMargin?: number;
};

export type Forecast = {
  asOf: string;
  daysToElection: number;
  matchup: Matchup;
  national: Average;
  /** National mean after the scenario's national shift. */
  nationalMargin: number;
  /**
   * With base "polls": how the national mean (before the shift) was formed. pollMargin/pollWeight are the
   * matchup's national poll average and its summed weight W (null/0 without usable polls); fitMargin is the
   * additive fit's value for the pairing (null for a three-way or generic matchup); fitShare = k / (W + k) is
   * the share taken from the fit (1 for an estimated matchup, 0 without a fit); extraSd = ESTIMATE_SD * fitShare
   * is the national error added in quadrature; margin is the resulting mean. Absent for past-result bases.
   */
  nationalBlend?: { pollMargin: number | null; pollWeight: number; fitMargin: number | null; fitShare: number; extraSd: number; margin: number };
  units: UnitProjection[];
  /** Electoral votes by favoured side with picks applied (Likely/Lean picks count for their party); T = Tossup picks only. */
  ev: { D: number; R: number; T: number };
  /** Electoral votes by rating bucket (picks counted under the rating picked). */
  evByRating: Record<Rating, number>;
  sims: {
    n: number;
    pDwin: number;
    pRwin: number;
    pTie: number;
    meanD: number;
    p10D: number;
    p90D: number;
    /** histogram[k] = share of simulations with exactly k Democratic electoral votes (length 539). */
    histogram: number[];
  };
  /**
   * The unit that delivers the 270th electoral vote for the side ahead in `ev` when units are ordered
   * by margin. Null when ev.D === ev.R, when neither side reaches 270 in `ev`, or when the unit that
   * crosses 270 is a T override.
   */
  tippingPoint: UnitCode | null;
};

export type NominationAverage = { name: string; pct: number; polls: number }[];
