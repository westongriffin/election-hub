// Election dates for statewide contests whose sources give none: primary runoffs, general-election runoffs, Louisiana's
// odd-year rounds and special elections (Race.date, src/lib/datafiles.ts). Used by scripts/fetch-statewide.mjs, which
// fills a contest's date from here only when no source supplied one.
//
// Every date below is a state's official election calendar date. Sources: the state's Wikipedia election pages (the
// cached pages in data/raw/statewide/wiki carry most of them, e.g. "Primary elections were held on May 19, and the
// primary runoff election was held on June 16"), checked against the states' calendar rules:
//   - Texas primary runoff: the first Saturday in June until 1986, the second Tuesday in April 1988-2010, then the
//     fourth Tuesday in May (2012 and 2020 were moved by a court order and by the pandemic).
//   - Louisiana: the open primary on a Saturday in October and the general (runoff) four to five weeks later in
//     odd years; party primaries (from 2026) in May with their runoff in June.
// Contests whose date could not be established from such a source are left without one (some Kritzer judicial
// runoffs before 1992 and NCSL special-election ballot measures, which NCSL records by year only).
import { electionDay } from "./statewide-lib.mjs";

/** Statewide party-primary runoffs, by state and year. */
const PRIMARY_RUNOFF = {
  AL: { 1982: "09-28", 1986: "06-24", 1990: "06-26", 1994: "06-28", 2002: "06-25", 2006: "07-18", 2008: "07-15", 2010: "07-13", 2012: "04-24", 2014: "07-15", 2018: "07-17", 2020: "07-14", 2022: "06-21", 2026: "06-16" },
  AR: { 2010: "06-08", 2014: "06-10", 2026: "03-31" },
  GA: { 1982: "08-31", 1990: "08-07", 1998: "08-11", 2002: "09-10", 2006: "08-08", 2010: "08-10", 2014: "07-22", 2018: "07-24", 2022: "06-21", 2026: "06-16" },
  LA: { 2026: "06-27" },
  MS: { 1979: "08-28", 1983: "08-23", 1987: "08-25", 2003: "08-26", 2007: "08-28", 2011: "08-23", 2015: "08-25", 2019: "08-27" },
  NC: { 1984: "06-05", 2024: "05-14" },
  OK: { 2014: "08-26", 2018: "08-28", 2022: "08-23", 2026: "08-25" },
  SC: { 2002: "06-25", 2006: "06-27", 2010: "06-22", 2014: "06-24", 2022: "06-28", 2026: "06-23" },
  TX: {
    1976: "06-05", 1980: "06-07", 1982: "06-05", 1984: "06-02", 1986: "06-07", 1988: "04-12", 1990: "04-10", 1992: "04-14", 1994: "04-12", 1996: "04-09", 1998: "04-14", 2000: "04-11",
    2002: "04-09", 2004: "04-13", 2006: "04-11", 2008: "04-08", 2010: "04-13", 2012: "07-31", 2014: "05-27", 2016: "05-24", 2018: "05-22", 2020: "07-14", 2022: "05-24", 2024: "05-28", 2026: "05-26",
  },
};

/** Louisiana's odd-year statewide elections: [open primary, general election (runoff)]. */
const LA_ODD = {
  1979: ["10-27", "12-08"], 1983: ["10-22", "11-19"], 1987: ["10-24", "11-21"], 1991: ["10-19", "11-16"], 1995: ["10-21", "11-18"], 1999: ["10-23", "11-20"],
  2003: ["10-04", "11-15"], 2007: ["10-20", "11-17"], 2011: ["10-22", "11-19"], 2015: ["10-24", "11-21"], 2019: ["10-12", "11-16"], 2023: ["10-14", "11-18"],
};

/** General-election runoffs (no party), by state and year. */
const GENERAL_RUNOFF = {
  GA: { 2008: "12-02", 2018: "12-04" },
  LA: { 2020: "12-05" },
};

/**
 * Single contests, by id: specials (their own calendar) and nonpartisan runoffs decided on the November general
 * election day (Arkansas, California, Idaho and Oregon judicial and top-two contests). A date equal to election day is
 * still written for a runoff or special, so it is plain which day the round was held.
 */
const BY_ID = {
  "1993-AR-lieutenant_governor-special": "1993-07-27",
  "1995-KY-supreme_court-district-1-special": "1995-11-07", // Kentucky fills a judicial vacancy at the next November election
  "2024-AR-ballot_measure-issue-2-special": "2024-11-05",
  "2024-AR-supreme_court-chief-justice-runoff": "2024-11-05",
  "2026-KY-court_of_appeals-district-5-special": "2026-11-03",
  "1996-AR-lieutenant_governor-special": "1996-11-05",
  "1996-LA-supreme_court-district-4-runoff": "1996-04-20", // Kritzer: "special general election, 4-20-96"
  "2001-LA-supreme_court-district-6": "2001-10-20", // Kritzer: "special primary, 10-20-2001"
  "2001-LA-supreme_court-district-6-runoff": "2001-11-17", // Kritzer: "special election at general election"
  "2006-OR-supreme_court-runoff": "2006-11-07",
  "2008-OH-attorney_general-special": "2008-11-04",
  "2010-LA-lieutenant_governor-special": "2010-10-02",
  "2010-LA-lieutenant_governor-special-runoff": "2010-11-02",
  "2010-OR-treasurer-special": "2010-11-02",
  "2010-OR-treasurer-special-primary-d": "2010-05-18",
  "2010-OR-treasurer-special-primary-r": "2010-05-18",
  "2011-WV-governor-special": "2011-10-04",
  "2011-WV-governor-special-primary-d": "2011-05-14",
  "2011-WV-governor-special-primary-r": "2011-05-14",
  "1990-WV-attorney_general-special": "1990-11-06",
  "1990-WV-treasurer-special": "1990-11-06",
  "1990-WV-attorney_general-special-primary-d": "1990-05-08",
  "1990-WV-treasurer-special-primary-d": "1990-05-08",
  "1990-WV-treasurer-special-primary-r": "1990-05-08",
  "2014-ND-public_service_commission-special": "2014-11-04",
  "2014-UT-attorney_general-special": "2014-11-04",
  "2016-ID-supreme_court-runoff": "2016-11-08",
  "2016-IL-comptroller-special-primary-d": "2016-03-15",
  "2016-IL-comptroller-special-primary-r": "2016-03-15",
  "2016-NM-secretary_of_state-special-primary-d": "2016-06-07",
  "2016-NM-secretary_of_state-special-primary-r": "2016-06-07",
  "2017-LA-treasurer-special": "2017-10-14",
  "2017-LA-treasurer-special-runoff": "2017-11-18",
  "2018-AR-supreme_court-seat-3-runoff": "2018-11-06",
  "2018-WV-supreme_court-seat-1-special": "2018-11-06",
  "2018-WV-supreme_court-seat-2-special": "2018-11-06",
  "2019-KY-court_of_appeals-division-1-special": "2019-11-05",
  "2020-KY-court_of_appeals-district-1-special": "2020-11-03",
  "2020-KY-court_of_appeals-district-1-special-primary": "2020-06-23",
  "2022-CA-superintendent_of_public_instruction-runoff": "2022-11-08",
  "2022-WA-secretary_of_state-special-primary": "2022-08-02",
  "2024-MI-supreme_court-special": "2024-11-05",
  "2024-OH-supreme_court-special": "2024-11-05",
  "2025-GA-public_service_commission-district-2-special": "2025-11-04",
  "2025-GA-public_service_commission-district-3-special": "2025-11-04",
  "2025-GA-public_service_commission-district-2-special-primary-d": "2025-06-17",
  "2025-GA-public_service_commission-district-2-special-primary-r": "2025-06-17",
  "2025-GA-public_service_commission-district-3-special-primary-d": "2025-06-17",
  "2025-GA-public_service_commission-district-3-special-primary-r": "2025-06-17",
  "2025-GA-public_service_commission-district-3-special-runoff-d": "2025-07-15",
  "2026-LA-board_of_education-district-1-special": "2026-11-03",
  "2026-LA-board_of_education-special-primary-r": "2026-05-16",
  "2026-LA-board_of_education-special-runoff-r": "2026-06-27",
  "2026-ND-superintendent_of_public_instruction-special": "2026-11-03",
  "2026-ND-superintendent_of_public_instruction-special-primary": "2026-06-09",
  "2026-TX-board_of_education-district-4-special": "2026-11-03",
};

// Nonpartisan offices whose second round is the November general election (Wikipedia calls it the runoff): California's
// superintendent, Oregon's labor commissioner and judges, Idaho's and Washington's judges.
const NOVEMBER_RUNOFF = new Set(["CA", "ID", "OR", "WA"]);

/** The date of a finished contest (with its id) when the tables know it, else null. */
export function knownDate(r) {
  if (BY_ID[r.id]) return BY_ID[r.id];
  if (r.office === "ballot_measure" || r.office === "retention") return null;
  const y = r.year;
  if (r.stage === "runoff" && r.primaryParty && !r.special) {
    const d = PRIMARY_RUNOFF[r.state]?.[y];
    return d ? `${y}-${d}` : null;
  }
  if (r.state === "LA" && LA_ODD[y] && !r.special) {
    if (r.stage === "general") return `${y}-${LA_ODD[y][0]}`;
    if (r.stage === "runoff" && !r.primaryParty) return `${y}-${LA_ODD[y][1]}`;
  }
  if (r.stage === "runoff" && !r.primaryParty && !r.special && NOVEMBER_RUNOFF.has(r.state)) return electionDay(y);
  if (r.stage === "runoff" && !r.primaryParty && !r.special) {
    const d = GENERAL_RUNOFF[r.state]?.[y];
    return d ? `${y}-${d}` : null;
  }
  return null;
}
