// County breakdown of one race: from Race.byCounty (statewide and local contests summed from precincts) or from the
// county files (President, Senate and governor general elections). Pure: turns loaded data into rows and columns.

import type { CountyGeo, CountyResults, CountyRow, Race, RaceCand } from "../datafiles";
import { STATE_TABLE } from "../route";
import { isNonPerson, sortCands, shareOf } from "./race";

export type CountyCol = {
  key: string;
  label: string;
  /** Party colour of the column (O for "others", nonpartisan, measures). */
  party: string;
  cand: RaceCand | null;
  /** Colour group: party colours when every column has its own party, else candidate slots; measures yes/no. */
  tone: string;
};

export type CountyLine = {
  fips: string;
  name: string;
  vals: (number | null)[];
  total: number | null;
  /** Index of the leading column, -1 when tied or empty. */
  lead: number;
  /** Lead in points over the second column. */
  pts: number | null;
  /** D minus R in points, when the columns are a Democrat and a Republican. */
  dr: number | null;
};

export type CountyModel = {
  cols: CountyCol[];
  lines: CountyLine[];
  unassigned: { vals: (number | null)[]; total: number | null } | null;
  /** True when the columns are D and R (margins are written "D +4.2"). */
  drPair: boolean;
  dIdx: number;
  rIdx: number;
};

export const stateFips = (st: string): string | null => STATE_TABLE.find(([c]) => c === st)?.[2] ?? null;

function namesFrom(geo: CountyGeo | null): Map<string, string> {
  return new Map((geo?.counties ?? []).map((c) => [c.fips, c.name]));
}

function finish(
  cols: CountyCol[],
  raw: { fips: string; vals: (number | null)[]; total: number | null }[],
  geo: CountyGeo | null,
  unassigned: CountyModel["unassigned"],
): CountyModel {
  // A column the source left empty everywhere (no votes recorded for that party) is dropped, not shown as zeros.
  const keepIdx = cols.map((_, i) => i).filter((i) => cols[i].tone === "yes" || cols[i].tone === "no" || raw.some((r) => (r.vals[i] ?? 0) > 0));
  if (keepIdx.length < cols.length && keepIdx.length > 0) {
    cols = keepIdx.map((i) => cols[i]);
    raw = raw.map((r) => ({ ...r, vals: keepIdx.map((i) => r.vals[i]) }));
    if (unassigned) unassigned = { ...unassigned, vals: keepIdx.map((i) => unassigned!.vals[i]) };
  }
  const names = namesFrom(geo);
  const dIdx = cols.findIndex((c) => c.party === "D");
  const rIdx = cols.findIndex((c) => c.party === "R");
  const drPair = dIdx >= 0 && rIdx >= 0 && cols.filter((c) => c.party === "D").length === 1 && cols.filter((c) => c.party === "R").length === 1;
  const lines: CountyLine[] = raw.map((r) => {
    const total = r.total ?? r.vals.reduce<number>((s, v) => s + (v ?? 0), 0);
    let lead = -1;
    let a = -1;
    let b = -1;
    r.vals.forEach((v, i) => {
      if (cols[i]?.key === "other-sum") return; // a lump of others never "leads"
      const x = v ?? -1;
      if (x > a) {
        b = a;
        a = x;
        lead = i;
      } else if (x > b) b = x;
    });
    if (a <= 0 || a === b) lead = -1;
    const pts = total && a >= 0 ? ((a - Math.max(0, b)) / total) * 100 : null;
    const dr = drPair && total ? (((r.vals[dIdx] ?? 0) - (r.vals[rIdx] ?? 0)) / total) * 100 : null;
    return { fips: r.fips, name: names.get(r.fips) ?? r.fips, vals: r.vals, total: total || null, lead, pts, dr };
  });
  return { cols, lines, unassigned, drPair, dIdx, rIdx };
}

function tones(cols: CountyCol[], measure: boolean): CountyCol[] {
  if (measure) return cols.map((c) => ({ ...c, tone: /^(yes|for)$/i.test(c.label) ? "yes" : /^(no|against)$/i.test(c.label) ? "no" : "O" }));
  const real = cols.filter((c) => c.key !== "other-sum");
  const distinct = new Set(real.map((c) => c.party)).size === real.length && real.every((c) => c.party !== "O");
  let slot = 0;
  return cols.map((c) => (c.key === "other-sum" ? { ...c, tone: "O" } : { ...c, tone: distinct ? c.party : `c${(slot++ % 4) + 1}` }));
}

/** Columns and rows from Race.byCounty (values in cands order). At most four candidates, the rest summed. */
export function fromByCounty(race: Race, geo: CountyGeo | null): CountyModel {
  const by = race.byCounty ?? {};
  const totals = race.cands.map((_, i) => Object.values(by).reduce((s, v) => s + (v[i] ?? 0), 0));
  const order = race.cands.map((c, i) => ({ c, i })).sort((x, y) => totals[y.i] - totals[x.i]);
  const keep = race.measure ? order : order.filter((o) => !isNonPerson(o.c)).slice(0, 4);
  const keepIdx = new Set(keep.map((k) => k.i));
  const rest = race.cands.map((_, i) => i).filter((i) => !keepIdx.has(i));
  const cols: CountyCol[] = keep.map(({ c, i }) => ({ key: `c${i}`, label: c.name, party: c.party, cand: c, tone: "" }));
  if (rest.length) cols.push({ key: "other-sum", label: rest.length === 1 ? race.cands[rest[0]].name : "All others", party: "O", cand: null, tone: "" });
  const raw = Object.entries(by).map(([fips, v]) => {
    const vals: (number | null)[] = keep.map(({ i }) => v[i] ?? null);
    if (rest.length) vals.push(rest.reduce((s, i) => s + (v[i] ?? 0), 0));
    return { fips, vals, total: v.reduce<number>((s, x) => s + (x ?? 0), 0) };
  });
  return finish(tones(cols, !!race.measure), raw, geo, null);
}

/** Which rows of a county file belong to this race (regular or special Senate election), or a reason there are none. */
export function pickCountyRows(race: Race, file: CountyResults): { rows: Record<string, CountyRow> | null; why?: string; runoffInstead?: boolean } {
  const sf = stateFips(race.state);
  if (!sf) return { rows: null, why: "No county results for this jurisdiction." };
  const info = file.states?.[race.state];
  const only = (rows: Record<string, CountyRow> | undefined) => {
    const out: Record<string, CountyRow> = {};
    for (const [f, row] of Object.entries(rows ?? {})) if (f.startsWith(sf)) out[f] = row;
    return Object.keys(out).length ? out : null;
  };
  // Some sources record a runoff instead of the first round; the state note says so ("These are the runoff results").
  const runoffNote = /runoff results/i.test(info?.note ?? "");
  const noteIsSpecial = /^\(special election\)/i.test(info?.note ?? "");
  let rows: Record<string, CountyRow> | null;
  let isRunoff: boolean;
  if (race.office === "senate" && race.special) {
    if (info?.special) {
      rows = only(file.rows);
      isRunoff = runoffNote;
    } else {
      rows = only(file.specialRows);
      isRunoff = runoffNote && noteIsSpecial;
    }
    if (!rows) return { rows: null, why: "The county file has the regular Senate election only, not this special election." };
  } else {
    if (race.office === "senate" && info?.special)
      return { rows: null, why: "The county file has this state's special Senate election only, not the regular one." };
    rows = only(file.rows);
    isRunoff = runoffNote && !noteIsSpecial;
    if (!rows)
      return {
        rows: null,
        why:
          race.state === "AK"
            ? `No borough or district figures for Alaska in ${race.year}: the county source used for this year has no Alaska results. Alaska reports by state House district, and the site has those figures only for President 2016 and 2024, U.S. Senate 2016 and 2022, and governor 2022. The statewide result above is complete.`
            : "The county file has no rows for this state in this year.",
      };
  }
  if (race.stage === "runoff" && !isRunoff) return { rows: null, why: "County results cover the first round only, not this runoff." };
  if (race.stage !== "runoff" && isRunoff)
    return {
      rows: null,
      why: "The county source records the runoff, not this first round, so its county rows are shown on the runoff page.",
      runoffInstead: true,
    };
  return { rows };
}

/** Columns and rows from a county file (Democratic, Republican, everyone else). */
export function fromCountyFile(race: Race, rows: Record<string, CountyRow>, file: CountyResults, geo: CountyGeo | null): CountyModel {
  const people = sortCands(race.cands).filter((c) => !isNonPerson(c));
  const ds = people.filter((c) => c.party === "D");
  const rs = people.filter((c) => c.party === "R");
  const d = ds.length === 1 ? ds[0] : null;
  const r = rs.length === 1 ? rs[0] : null;
  // A strong third candidate (an independent who won, say) is most of the "others" column.
  const third = people.filter((c) => c.party !== "D" && c.party !== "R" && (shareOf(c, race.total) ?? 0) >= 10);
  const big = third.length === 1 ? third[0] : null;
  const cols: CountyCol[] = [
    { key: "D", label: d ? d.name : "Democratic", party: "D", cand: d, tone: "" },
    { key: "R", label: r ? r.name : "Republican", party: "R", cand: r, tone: "" },
    { key: "O", label: big ? `${big.name} and others` : "All others", party: big ? big.party : "O", cand: big, tone: "" },
  ];
  const typed = cols.map((c) => ({ ...c, tone: c.key === "O" && !big ? "O" : c.party }));
  // A big third candidate competes for the lead; a lump of minor candidates does not.
  if (!big) typed[2] = { ...typed[2], key: "other-sum" };
  const raw = Object.entries(rows).map(([fips, row]) => ({
    fips,
    vals: [row.D, row.R, row.O ?? Math.max(0, row.total - row.D - row.R)],
    total: row.total,
  }));
  const un = file.unassigned?.[race.state];
  const unassigned = un ? { vals: [un.D, un.R, un.O ?? Math.max(0, un.total - un.D - un.R)], total: un.total } : null;
  return finish(typed, raw, geo, unassigned);
}

/** Opacity step for a lead in points (rising with the lead). */
export function leadStep(pts: number | null): 1 | 2 | 3 | 4 {
  if (pts == null || pts < 5) return 1;
  if (pts < 10) return 2;
  if (pts < 20) return 3;
  return 4;
}
export const LEAD_STEPS = ["under 5", "5–10", "10–20", "20+"];
