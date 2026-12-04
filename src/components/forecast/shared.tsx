// Formatting helpers shared by the 2028 forecast components (colors live in colors.ts). Numbers, margins, chances and
// dates go through src/lib/format.ts so the forecast reads like the rest of the site.
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { DrillLink } from "../DrillLink";
import { nameSlug } from "../../lib/links";
import { PICK_CHANCE } from "../../lib/forecast/model";
import type { Matchup, MatchupCandidate, Override, Rating, UnitProjection } from "../../lib/forecast/types";
import { MONTH_UTC, fmtChance, fmtDate as siteDate, fmtMargin, fmtStamp } from "../../lib/format";
import { unitSwatch } from "./colors";

export type { Override };
export type Sides = { D: MatchupCandidate; R: MatchupCandidate; I: MatchupCandidate | null };

/** Every pick, in color order from the Democrat's strongest to the Republican's strongest. */
export const PICKS: Override[] = ["D", "LikelyD", "LeanD", "T", "LeanR", "LikelyR", "R"];

/** The party a pick favors, or null for a tossup pick. */
export function pickSide(o: Override): "D" | "R" | null {
  return o === "T" ? null : o === "D" || o.endsWith("D") ? "D" : "R";
}

/** A pick's rating label, in the same words as the model's ratings: "Safe D", "Lean R", "Tossup". */
export function pickLabel(o: Override, _s?: Sides): string {
  const side = pickSide(o);
  if (!side) return "Tossup";
  const strength = o === "D" || o === "R" ? "Safe" : o.startsWith("Likely") ? "Likely" : "Lean";
  return `${strength} ${side}`;
}

/** A pick's label with the candidate it favors: "Lean D (Newsom)", "Tossup". */
export function pickLabelLong(o: Override, s: Sides): string {
  const side = pickSide(o);
  return side ? `${pickLabel(o)} (${s[side].short})` : "Tossup";
}

/** True for a pick that locks the unit (Safe); Likely, Lean and Tossup picks set a win chance instead. */
export function isLockPick(o: Override | undefined): o is "D" | "R" {
  return o === "D" || o === "R";
}

/** For a Likely, Lean or Tossup pick: the favored party's win chance (0.5 for Tossup). */
export function pickChance(o: Exclude<Override, "D" | "R">): number {
  const c = PICK_CHANCE[o];
  return c >= 0.5 ? c : 1 - c;
}

export function sidesOf(m: Matchup): Sides {
  const D = m.candidates.find((c) => c.party === "D") ?? { name: "Democrat", short: "Democrat", party: "D" as const };
  const R = m.candidates.find((c) => c.party === "R") ?? { name: "Republican", short: "Republican", party: "R" as const };
  const I = m.candidates.find((c) => c.party === "I") ?? null;
  return { D, R, I };
}

/** True for the placeholder candidates of a generic matchup (no candidate page). */
export const isGeneric = (c: MatchupCandidate): boolean => c.name === "Democrat" || c.name === "Republican";

/**
 * A 2028 candidate's name as a link to their page (#/2028/candidate/<slug>). `name` is the full name the slug is built
 * from; `children` is what shows (often the short name). Generic placeholders ("Democrat") stay plain text.
 */
export function Cand2028({ name, children, className }: { name: string; children?: ReactNode; className?: string }) {
  const label = children ?? name;
  if (!name || name === "Democrat" || name === "Republican") return className ? <span className={className}>{label}</span> : <>{label}</>;
  return (
    <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(name) }} className={className}>
      {label}
    </DrillLink>
  );
}

export const RATINGS: Rating[] = ["Safe D", "Likely D", "Lean D", "Tossup", "Lean R", "Likely R", "Safe R"];

/** True while the media query matches (e.g. "(max-width: 600px)"); follows resizes and rotation. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** Two-party margin (D minus R) in candidate terms, e.g. "Newsom +3.2" (the site's fmtMargin with names). */
export function marginText(m: number | null | undefined, s: Sides): string {
  return fmtMargin(m, { D: s.D.short, R: s.R.short });
}

export function shiftText(v: number, s: Sides): string {
  if (v === 0) return "No shift";
  return `${v > 0 ? s.D.short : s.R.short} +${Math.abs(v).toFixed(1)}`;
}

/** Probability 0–1 as "68%", "<1%", ">99%". */
export function pctText(p: number): string {
  return fmtChance(p);
}

/**
 * Favorite and its win chance, e.g. "Newsom 64%"; with a pick, the pick's chance:
 * "Newsom (your pick)" for a Safe pick, "Newsom 68% (your pick)" for Likely/Lean, "50–50 (your pick)" for Tossup.
 */
export function winText(u: UnitProjection, s: Sides): string {
  const o = u.override;
  if (isLockPick(o)) return `${s[o].short} (your pick)`;
  if (o) return `${pickChanceText(o, s)} (your pick)`;
  return u.pD >= 0.5 ? `${s.D.short} ${pctText(u.pD)}` : `${s.R.short} ${pctText(1 - u.pD)}`;
}

/** "Newsom 68%" / "50–50" for a Likely, Lean or Tossup pick. */
export function pickChanceText(o: Exclude<Override, "D" | "R">, s: Sides): string {
  const side = pickSide(o);
  return side ? `${s[side].short} ${pctText(pickChance(o))}` : "50–50";
}

/** "Your pick: Safe D", "Your pick: Lean R", "Your pick: Tossup" for a picked unit, else null. */
export function pickText(u: UnitProjection, _s?: Sides): string | null {
  const o = u.override;
  return o ? `Your pick: ${pickLabel(o)}` : null;
}

/** The label for the model's margin beside a pick, used by the table, tooltip, picker and aria-labels. */
export const MODEL_LABEL = "Model";
/** Label of the choice that clears a pick (table select and map picker). */
export const USE_MODEL_LABEL = "Use model";

/** The model's margin, labeled as the model's when the user has picked the unit: "Model: Vance +3.5". */
export function unitMarginText(u: UnitProjection, s: Sides): string {
  const m = marginText(u.margin, s);
  return u.override ? `${MODEL_LABEL}: ${m}` : m;
}

export function sourceText(u: UnitProjection): string {
  if (u.statePolls > 0 && u.source === "state polls + national") return `${u.statePolls} state poll${u.statePolls === 1 ? "" : "s"} + national`;
  return u.source;
}

/** One-line description used for aria-labels. */
export function unitFacts(u: UnitProjection, s: Sides): string {
  const pick = pickText(u, s);
  const bits = [
    `${u.name}, ${u.ev} electoral vote${u.ev === 1 ? "" : "s"}`,
    pick,
    u.override ? unitMarginText(u, s) : `model margin ${marginText(u.margin, s)}`,
    isLockPick(u.override) ? null : `model win chance ${winText(u, s)}`,
    pick ? null : `rating ${u.rating}`,
    `source ${sourceText(u)}`,
  ].filter(Boolean);
  return `${bits.join("; ")}.`;
}

function utc(iso: string): Date {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
}

/** "Nov 5, 2028" (date-only strings are calendar dates; timestamps are read in Central time). */
export function fmtDate(iso: string): string {
  return siteDate(iso);
}

/** "Dec 4, 7:06 a.m. CST": a refresh timestamp in Central time, the zone the daily check is scheduled in. */
export function fmtCheck(iso: string): string {
  return fmtStamp(iso);
}

/** "Dec 4, 2026": the Central-time date of a refresh timestamp (date-only strings are shown as is). */
export function fmtCheckDate(iso: string): string {
  return siteDate(iso);
}

/** "Nov 20–23, 2026", "Oct 30 – Nov 2, 2026" or "Dec 3, 2026". */
export function fmtRange(start: string, end: string): string {
  const a = utc(start);
  const b = utc(end);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${start}–${end}`;
  const year = b.getUTCFullYear();
  if (start === end) return fmtDate(end);
  const am = MONTH_UTC.format(a);
  const bm = MONTH_UTC.format(b);
  if (a.getUTCFullYear() !== year) return `${fmtDate(start)} – ${fmtDate(end)}`;
  if (am === bm) return `${am} ${a.getUTCDate()}–${b.getUTCDate()}, ${year}`;
  return `${am} ${a.getUTCDate()} – ${bm} ${b.getUTCDate()}, ${year}`;
}

/** A candidate's share in a poll, matching by full name, then by surname. */
export function pctFor(results: { name: string; pct: number }[], c: MatchupCandidate): number | null {
  const exact = results.find((r) => r.name === c.name);
  if (exact) return exact.pct;
  const short = c.short.toLowerCase();
  const loose = results.find((r) => r.name.toLowerCase().split(/\s+/).includes(short));
  return loose ? loose.pct : null;
}

/** Rating chip colored like the map; an overridden unit shows the user's pick, hatched. */
export function Chip({ u, sides }: { u: UnitProjection; sides: Sides }) {
  const pick = pickText(u, sides);
  return (
    <span className={`fc-chip${pick ? " hatch" : ""}`} style={unitSwatch(u)}>
      {pick ?? u.rating}
    </span>
  );
}
