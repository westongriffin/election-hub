export type Party = "D" | "R" | "L" | "G" | "I" | "O";
export type Office = "house" | "senate" | "president" | "governor" | "legislature";

export type PartyVotes = Record<Party, number>;

/** [name, party, votes] */
export type TopLine = [string, Party, number];

export type PresidentContest = { total: number; parties: PartyVotes; top: TopLine[] };
export type SenateContest = {
  special: boolean;
  total: number;
  parties: PartyVotes;
  top: TopLine[];
  uncontested: boolean;
  unofficial?: boolean;
  winner?: Party | null;
  marginPct?: number | null;
  runoff?: string;
  filled?: boolean;
};
/** District winners: district -> [party, name, margin in points]. */
export type HouseWinners = Record<string, [Party, string, number | null]>;
export type HouseContest = { total: number; parties: PartyVotes; seats: PartyVotes; districts: number; winners?: HouseWinners };
export type GovernorContest = { total: number; parties: PartyVotes; top: TopLine[]; winner?: Party | null; marginPct?: number | null; source?: string };
export type StatewideContest = GovernorContest & { office: string; label: string };
/** A Senate seat holder after an election: party, year elected, and Senate class (1, 2 or 3) of the seat. */
export type SeatHolder = { party: Party; year: number; cls?: 1 | 2 | 3 };
/** Registered voters by party at the snapshot nearest the election (states that register by party). */
export type PartyReg = { D: number; R: number; I: number; L: number; G: number; O: number; total: number; asOf: string };
export type Chamber = {
  /** Null when only seat counts are known (2023 onward, from Wikipedia summaries). */
  votes: { D: number; R: number; O: number } | null;
  seats: { D: number; R: number; O: number };
  seatsBefore?: { D: number; R: number; O: number };
  contests: number | null;
  seatsUp: number | null;
  totalSeats: number | null;
  noVotes: number;
  flagged: number;
  electedIn?: number;
  source?: string;
};
export type Legislature = { house?: Chamber; senate?: Chamber };

export type StateCycle = {
  reg: number | null;
  regN: number | null;
  regMissing: number | null;
  regCpsPct: number | null;
  voteCpsPct: number | null;
  ballots: number | null;
  highest: number | null;
  voters: number | null;
  votersKind: "ballots" | "highest" | "highest-medsl" | null;
  vap: number | null;
  vep: number | null;
  vepRate: number | null;
  president: PresidentContest | null;
  senate: SenateContest[] | null;
  house: HouseContest | null;
  governor?: GovernorContest | null;
  partyReg?: PartyReg | null;
  legislature?: Legislature | null;
  senateSeats?: SeatHolder[] | null;
  statewide?: StatewideContest[] | null;
  pending?: boolean;
};

export type UsPresident = { total: number; parties: PartyVotes; states: number };
export type UsSenate = { total: number; parties: PartyVotes; states: number; contests: number };
export type UsHouse = { total: number; parties: PartyVotes; seats: PartyVotes; states: number; districts: number };
export type UsGovernor = { total: number; parties: PartyVotes; states: number };
export type UsPartyReg = { D: number; R: number; I: number; L: number; G: number; O: number; total: number; states: number; abbrs: string[] };
export type UsLegislature = { votes: { D: number; R: number; O: number }; seats: { D: number; R: number; O: number }; states: number; chambers: number };

export type UsCycle = {
  reg: number | null;
  regStates: number;
  ballots: number | null;
  ballotsStates: number;
  voters: number | null;
  votersStates: number;
  votersBallots: number;
  vap: number;
  vep: number;
  president: UsPresident | null;
  senate: UsSenate | null;
  house: UsHouse | null;
  governor?: UsGovernor | null;
  partyReg?: UsPartyReg | null;
  legislature?: UsLegislature | null;
  senateSeats?: { D: number; R: number; I: number; O: number; states: number } | null;
  pending?: boolean;
};

export type Source = { id: string; name: string; url: string; license: string };

export type Dataset = {
  meta: {
    built: string;
    years: number[];
    parties: Party[];
    houseFile: string;
    houseYears: number[];
    houseFilledFrom?: number[];
    governorYears?: number[];
    partyRegSnapshots?: { cycle: number; asOf: string; states: number }[];
    legislatureYears?: number[];
    statewideOffices?: string[];
    eavsYears: number[];
    warnings: string[];
    sources: Source[];
  };
  states: { abbr: string; name: string; fips: string }[];
  us: Record<string, UsCycle>;
  states_data: Record<string, Record<string, StateCycle>>;
};
