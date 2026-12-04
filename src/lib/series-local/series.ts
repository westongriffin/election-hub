// Registration and turnout series for one state or the nation, read from the history dataset (src/data/elections.json
// through src/lib/data.ts). Pure: one row per cycle with every figure the series pages show and the working behind
// each rate, so the page, its chart and its table agree.

import { dataset } from "../data";
import type { PartyReg, StateCycle, UsCycle } from "../types";

export type VotersKind = "ballots" | "highest" | "highest-medsl" | null;

/** Party registration in a cycle: the counts, the snapshot date and (nationally) the states summed. */
export type PartyRegRow = PartyReg & { states?: number; abbrs?: string[] };

export type SeriesRow = {
  year: number;
  /** 2026: unofficial or not yet published; populations are estimates. */
  pending: boolean;
  /** EAVS registered voters (A1a), summed by state. */
  reg: number | null;
  /** States: jurisdictions that reported A1a, and jurisdictions that did not (the total runs low when > 0). */
  regN: number | null;
  regMissing: number | null;
  /** Nation: states with an EAVS registration total. */
  regStates: number | null;
  /** CPS self-reported registration and voting rates (percent). States only. */
  regCpsPct: number | null;
  voteCpsPct: number | null;
  /** UF ballots counted, highest-office vote, and the figure used as "voters" (ballots when published). */
  ballots: number | null;
  highest: number | null;
  voters: number | null;
  votersKind: VotersKind;
  /** Nation: states summed into voters, and how many of those are ballots counted (the rest are highest-office votes). */
  votersStates: number | null;
  votersBallots: number | null;
  vap: number | null;
  vep: number | null;
  /** voters ÷ VEP and voters ÷ VAP, percent. */
  vepRate: number | null;
  vapRate: number | null;
  /** voters ÷ registered, percent. */
  regTurnout: number | null;
  /** registered ÷ VEP, percent (can pass 100: rolls include inactive voters). */
  regOfVep: number | null;
  /** Change in registered voters since the previous cycle with a count. */
  regPrevYear: number | null;
  regChange: number | null;
  partyReg: PartyRegRow | null;
};

const pos = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) && v > 0 ? v : null);
const rate = (a: number | null, b: number | null): number | null => (a != null && b != null && b > 0 ? (a / b) * 100 : null);

/** Every cycle the dataset has for a state or the nation, oldest first (the certified years plus 2026 when present). */
export function seriesYears(state: string): number[] {
  const src = state === "US" ? dataset.us : dataset.states_data[state];
  if (!src) return [];
  return Object.keys(src)
    .map(Number)
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => a - b);
}

function stateRow(year: number, c: StateCycle): Omit<SeriesRow, "regPrevYear" | "regChange"> {
  const reg = pos(c.reg);
  const voters = pos(c.voters);
  const vep = pos(c.vep);
  const vap = pos(c.vap);
  return {
    year,
    pending: Boolean(c.pending),
    reg,
    regN: c.regN ?? null,
    regMissing: c.regMissing ?? null,
    regStates: null,
    regCpsPct: c.regCpsPct ?? null,
    voteCpsPct: c.voteCpsPct ?? null,
    ballots: pos(c.ballots),
    highest: pos(c.highest),
    voters,
    votersKind: voters ? (c.votersKind ?? null) : null,
    votersStates: null,
    votersBallots: null,
    vap,
    vep,
    vepRate: rate(voters, vep),
    vapRate: rate(voters, vap),
    regTurnout: rate(voters, reg),
    regOfVep: rate(reg, vep),
    partyReg: c.partyReg && c.partyReg.total > 0 ? c.partyReg : null,
  };
}

function usRow(year: number, c: UsCycle): Omit<SeriesRow, "regPrevYear" | "regChange"> {
  const reg = pos(c.reg);
  const voters = pos(c.voters);
  const vep = pos(c.vep);
  const vap = pos(c.vap);
  return {
    year,
    pending: Boolean(c.pending),
    reg,
    regN: null,
    regMissing: null,
    regStates: reg ? (c.regStates ?? null) : null,
    regCpsPct: null,
    voteCpsPct: null,
    ballots: pos(c.ballots),
    highest: null,
    voters,
    votersKind: voters ? (c.votersBallots && c.votersBallots === c.votersStates ? "ballots" : "highest") : null,
    votersStates: voters ? (c.votersStates ?? null) : null,
    votersBallots: voters ? (c.votersBallots ?? null) : null,
    vap,
    vep,
    vepRate: rate(voters, vep),
    vapRate: rate(voters, vap),
    regTurnout: rate(voters, reg),
    regOfVep: rate(reg, vep),
    partyReg:
      c.partyReg && c.partyReg.total > 0
        ? { ...c.partyReg, asOf: (dataset.meta.partyRegSnapshots ?? []).find((s) => s.cycle === year)?.asOf ?? String(year) }
        : null,
  };
}

/** One row per cycle for a state code or "US", oldest first. */
export function seriesRows(state: string): SeriesRow[] {
  const out: SeriesRow[] = [];
  let prev: { year: number; reg: number } | null = null;
  for (const year of seriesYears(state)) {
    const base =
      state === "US"
        ? dataset.us[String(year)]
          ? usRow(year, dataset.us[String(year)])
          : null
        : dataset.states_data[state]?.[String(year)]
          ? stateRow(year, dataset.states_data[state][String(year)])
          : null;
    if (!base) continue;
    const row: SeriesRow = { ...base, regPrevYear: null, regChange: null };
    if (row.reg != null) {
      if (prev) {
        row.regPrevYear = prev.year;
        row.regChange = row.reg - prev.reg;
      }
      prev = { year, reg: row.reg };
    }
    out.push(row);
  }
  return out;
}

/** Rows that carry any registration figure (EAVS count, CPS rate or party rolls). */
export const hasRegistration = (r: SeriesRow) => r.reg != null || r.regCpsPct != null || r.partyReg != null;
/** Rows that carry any turnout figure (voters, populations or the CPS vote rate). */
export const hasTurnout = (r: SeriesRow) => r.voters != null || r.vep != null || r.vap != null || r.voteCpsPct != null;

/** Plain-language name of what "voters" counts. */
export function votersKindLabel(k: VotersKind, us = false): string {
  if (us) return "ballots counted where published, highest-office vote elsewhere";
  switch (k) {
    case "ballots":
      return "ballots counted";
    case "highest":
      return "vote for the highest office on the ballot";
    case "highest-medsl":
      return "vote for the highest office (MIT returns)";
    default:
      return "no count";
  }
}

/** Source id behind "voters" for a row: UF turnout series, or the MIT returns for 1976-1978 highest-office votes. */
export function votersSource(k: VotersKind): string {
  return k === "highest-medsl" ? "medsl-president" : "uf-turnout";
}

/** Party snapshots per cycle (Ballotpedia), from the dataset's meta. */
export function partyRegSnapshots(): { cycle: number; asOf: string; states: number }[] {
  return dataset.meta.partyRegSnapshots ?? [];
}

/** When the history dataset was built (YYYY-MM-DD). */
export const datasetBuilt = (): string => dataset.meta.built;

/** Known build warnings (plain text), for the source pages' "Known gaps". */
export const datasetWarnings = (): string[] => dataset.meta.warnings ?? [];

/** States and D.C. in the dataset: [code, name]. */
export const seriesStates = (): [string, string][] => dataset.states.map((s) => [s.abbr, s.name]);

/** One state's row in a given year (for the national page's state breakdown). */
export function stateRowFor(state: string, year: number): SeriesRow | null {
  const c = dataset.states_data[state]?.[String(year)];
  return c ? { ...stateRow(year, c), regPrevYear: null, regChange: null } : null;
}
