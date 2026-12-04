// Reading contests (src/lib/datafiles.ts Race) for the office, year and balance pages: winners, margins, stage labels,
// seat keys and party flips. Pure (no React).
import type { Race, RaceCand } from "../datafiles";
import type { Party } from "../types";
import { PARTY_LABELS, officeLabel } from "../links";
import { fmtLead, fmtMargin, fmtPct } from "../format";
import { shareOf } from "../race-district/race";

/** Candidate rows that are not a person: never linked to a candidate page. */
const NOT_A_PERSON =
  /^(write-?ins?|scattering|scatter|other|others|blank|blanks|void|none of these candidates|none of the above|over ?votes?|under ?votes?|yes|no|all others|miscellaneous|total)$/i;
export const isPerson = (c: RaceCand): boolean =>
  !NOT_A_PERSON.test(c.name.trim());

export const isMeasure = (r: Race): boolean => r.measure != null;

const byVotes = (a: RaceCand, b: RaceCand) =>
  (b.votes ?? -1) - (a.votes ?? -1) || (b.pct ?? -1) - (a.pct ?? -1);

/** The share of a candidate (0-100): votes / total where known, else the file's pct (see shareOf). */
export function candPct(
  r: Race,
  c: RaceCand | null | undefined,
): number | null {
  if (!c) return null;
  return shareOf(c, r.total ?? null);
}

export type Outcome = {
  winner: RaceCand | null;
  /** Further winners in multi-seat contests. */
  others: RaceCand[];
  /** Best non-winning candidate. */
  runnerUp: RaceCand | null;
  /** Winner's share minus runner-up's share, points (null when unknown). */
  lead: number | null;
  /** D share minus R share when the top two are a Democrat and a Republican. */
  dr: number | null;
  /** Candidates advanced to a runoff (no winner yet). */
  advanced: RaceCand[];
};

export function outcome(r: Race): Outcome {
  const sorted = r.cands.slice().sort(byVotes);
  const wins = sorted.filter((c) => c.winner);
  const winner = wins[0] ?? null;
  const advanced = sorted.filter((c) => c.advanced);
  const runnerUp = winner ? (sorted.find((c) => !c.winner) ?? null) : null;
  const wp = candPct(r, winner);
  const rp = candPct(r, runnerUp);
  const lead = winner && wp != null ? wp - (rp ?? 0) : null;
  let dr: number | null = null;
  const top = winner ? [winner, runnerUp] : sorted.slice(0, 2);
  if (top[0] && top[1] && wins.length <= 1) {
    const d = top.find((c) => c?.party === "D");
    const rr = top.find((c) => c?.party === "R");
    const dp = candPct(r, d);
    const rp2 = candPct(r, rr);
    if (d && rr && dp != null && rp2 != null) dr = dp - rp2;
  }
  return { winner, others: wins.slice(1), runnerUp, lead, dr, advanced };
}

/** The margin as the site writes it: "D +4.2" for a Democrat-Republican race, else the winner's lead "+4.2 pts". */
export function marginText(r: Race, o: Outcome = outcome(r)): string {
  if (isMeasure(r)) {
    const yes = r.cands.find((c) => /^yes$/i.test(c.name));
    const p = candPct(r, yes);
    return p == null ? "—" : `Yes ${fmtPct(p)}`;
  }
  if (o.dr != null) return fmtMargin(o.dr);
  if (o.lead != null && o.winner)
    return o.runnerUp ? fmtLead(o.lead) : "Unopposed";
  return "—";
}

/** Signed sort value for margins: D minus R where known, else the lead (always positive). */
export const marginSort = (o: Outcome): number | null =>
  o.dr != null ? Math.abs(o.dr) : o.lead;

/** A winner's party in the D/R/I/O sense used for flips (third parties as themselves, nonpartisan as null). */
function flipParty(c: RaceCand | null | undefined): Party | null {
  if (!c) return null;
  if (
    c.party === "O" &&
    (!c.partyLabel || /nonpartisan|non-partisan|no party/i.test(c.partyLabel))
  )
    return null;
  return c.party;
}

export function stageLabel(r: Race): string {
  const party = r.primaryParty
    ? `${PARTY_LABELS[r.primaryParty as keyof typeof PARTY_LABELS] ?? r.primaryParty} `
    : "";
  const sp = r.special ? "Special " : "";
  if (r.stage === "primary")
    return `${sp}${party}primary`.replace(/^./, (c) => c.toUpperCase());
  if (r.stage === "runoff")
    return `${sp}${party}runoff`.replace(/^./, (c) => c.toUpperCase());
  return r.special ? "Special election" : "General election";
}

/** "District 7", "Seat 3", "Proposition 1": the seat part of a contest, when there is one. */
export function seatText(r: Race): string {
  if (r.office === "house") {
    const s = r.seat?.replace(/-.*$/, "") ?? "";
    return s === "00" ? "At-large" : s ? `District ${Number(s)}` : "";
  }
  if (isMeasure(r)) return r.measure?.title || r.officeLabel;
  const seat = (r.seat ?? "").replace(/^special$/, "");
  if (!seat) return "";
  return seat
    .replace(/[-_]+/g, " ")
    .replace(/^c(\d+)$/, "Seat $1")
    .replace(/^./, (c) => c.toUpperCase());
}

/** What a contest is, in words: "Attorney General", "U.S. House District 7", "Proposition 1, ...". */
export function contestTitle(r: Race): string {
  if (isMeasure(r)) return r.measure?.title || r.officeLabel;
  const seat = seatText(r);
  const base = r.officeLabel || officeLabel(r.office);
  return seat && !base.toLowerCase().includes(seat.toLowerCase())
    ? `${base}, ${seat}`
    : base;
}

/** The seat a contest fills, for flip tracking: office plus seat, ignoring stage and party. */
export function seatKey(r: Race): string {
  let seat = r.seat ?? "";
  if (r.office === "house") seat = `${seat.replace(/-.*$/, "")}@${r.era ?? ""}`;
  return `${r.state}|${r.office}|${seat}`;
}

export const isFinal = (r: Race) => r.stage !== "primary";

/**
 * Party flips: for each general or runoff contest with a winner, the previous contest with a winner for the same seat
 * (same office and seat; House seats on the same district map). Senate seats are matched by the caller (class logic).
 * Returns race id -> previous race and the parties.
 */
export type Flip = { prevId: string | null; from: Party; to: Party };

export function findFlips(races: Race[]): Map<string, Flip> {
  const out = new Map<string, Flip>();
  const bySeat = new Map<string, Race[]>();
  for (const r of races) {
    if (
      !isFinal(r) ||
      isMeasure(r) ||
      r.office === "senate" ||
      r.office.startsWith("local-")
    )
      continue;
    const k = seatKey(r);
    const list = bySeat.get(k);
    if (list) list.push(r);
    else bySeat.set(k, [r]);
  }
  for (const list of bySeat.values()) {
    list.sort(
      (a, b) =>
        (a.date ?? `${a.year}-11`).localeCompare(b.date ?? `${b.year}-11`) ||
        a.year - b.year,
    );
    let prev: { r: Race; p: Party } | null = null;
    for (const r of list) {
      const w = outcome(r).winner;
      if (!w || outcome(r).others.length) continue;
      const p = flipParty(w);
      if (!p) {
        prev = null;
        continue;
      }
      if (prev && prev.p !== p)
        out.set(r.id, { prevId: prev.r.id, from: prev.p, to: p });
      prev = { r, p };
    }
  }
  return out;
}

/** Sort key for a contest inside a year: general first, then runoff, then primaries; specials after regular. */
export function stageOrder(r: Race): number {
  return (
    (r.stage === "general" ? 0 : r.stage === "runoff" ? 1 : 2) +
    (r.special ? 0.5 : 0)
  );
}

/** House seat number for sorting ("07" -> 7, "00" -> 0). */
export const seatNum = (r: Race) => {
  const n = Number((r.seat ?? "").replace(/-.*$/, ""));
  return Number.isFinite(n) ? n : 0;
};

/** The winner of a seat after any runoff: the runoff's winner when the general had none. */
export function finalRace(r: Race, byId: Map<string, Race>): Race {
  if (outcome(r).winner) return r;
  const ro = byId.get(`${r.id}-runoff`);
  return ro && outcome(ro).winner ? ro : r;
}

/** Winners of general elections and runoffs by party (each winner of a multi-seat contest counts). */
export function winsByParty(races: Race[]): Record<Party, number> {
  const out: Record<Party, number> = { D: 0, R: 0, G: 0, L: 0, I: 0, O: 0 };
  for (const r of races) {
    if (!isFinal(r) || isMeasure(r)) continue;
    for (const c of r.cands)
      if (c.winner) out[c.party] = (out[c.party] ?? 0) + 1;
  }
  return out;
}

/** Contest order inside a list: newest year first, then general before runoff before primaries, then seat. */
export function byYearDesc(a: Race, b: Race): number {
  return (
    b.year - a.year ||
    stageOrder(a) - stageOrder(b) ||
    seatNum(a) - seatNum(b) ||
    a.id.localeCompare(b.id)
  );
}
