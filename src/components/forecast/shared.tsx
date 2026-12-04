// Formatting helpers shared by the 2028 forecast components (colours live in colors.ts).
import { useCallback, useSyncExternalStore } from "react";
import type { Matchup, MatchupCandidate, Rating, UnitProjection } from "../../lib/forecast/types";
import { strongFill, unitSwatch } from "./colors";

export type Sides = { D: MatchupCandidate; R: MatchupCandidate; I: MatchupCandidate | null };
export type Override = "D" | "R" | "T";

export function sidesOf(m: Matchup): Sides {
  const D = m.candidates.find((c) => c.party === "D") ?? { name: "Democrat", short: "Democrat", party: "D" as const };
  const R = m.candidates.find((c) => c.party === "R") ?? { name: "Republican", short: "Republican", party: "R" as const };
  const I = m.candidates.find((c) => c.party === "I") ?? null;
  return { D, R, I };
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

/** Two-party margin (D minus R) in candidate terms, e.g. "Newsom +3.2". */
export function marginText(m: number | null | undefined, s: Sides): string {
  if (m == null || !Number.isFinite(m)) return "—";
  if (Math.abs(m) < 0.05) return "Even";
  return `${m > 0 ? s.D.short : s.R.short} +${Math.abs(m).toFixed(1)}`;
}

export function shiftText(v: number, s: Sides): string {
  if (v === 0) return "No shift";
  return `${v > 0 ? s.D.short : s.R.short} +${Math.abs(v).toFixed(1)}`;
}

export function pctText(p: number): string {
  if (p >= 0.995 && p < 1) return ">99%";
  if (p > 0 && p < 0.005) return "<1%";
  return `${Math.round(p * 100)}%`;
}

/** Favourite and its win probability, e.g. "Newsom 64%"; for a D or R pick, "Newsom (your pick)". */
export function winText(u: UnitProjection, s: Sides): string {
  if (u.override === "D" || u.override === "R") return `${s[u.override].short} (your pick)`;
  return u.pD >= 0.5 ? `${s.D.short} ${pctText(u.pD)}` : `${s.R.short} ${pctText(1 - u.pD)}`;
}

/** "Your pick: Newsom" / "Your pick: tossup" for an overridden unit, else null. */
export function pickText(u: UnitProjection, s: Sides): string | null {
  if (u.override === "D" || u.override === "R") return `Your pick: ${s[u.override].short}`;
  if (u.override === "T") return "Your pick: tossup";
  return null;
}

/** The model's margin, labelled as the model's when the user has picked the unit: "model: Vance +3.5". */
export function unitMarginText(u: UnitProjection, s: Sides): string {
  const m = marginText(u.margin, s);
  return u.override ? `model: ${m}` : m;
}

export function sourceText(u: UnitProjection): string {
  if (u.statePolls > 0 && u.source === "state polls + national") return `${u.statePolls} state poll${u.statePolls === 1 ? "" : "s"} + national`;
  return u.source;
}

/** Click order: model -> D -> R -> tossup -> model. */
export function nextOverride(o: Override | undefined): Override | undefined {
  return o === undefined ? "D" : o === "D" ? "R" : o === "R" ? "T" : undefined;
}

/** One-line description used for aria-labels. */
export function unitFacts(u: UnitProjection, s: Sides): string {
  const pick = pickText(u, s);
  const bits = [
    `${u.name}, ${u.ev} electoral vote${u.ev === 1 ? "" : "s"}`,
    pick,
    `${u.override ? "model's projected margin" : "projected margin"} ${marginText(u.margin, s)}`,
    u.override === "D" || u.override === "R" ? null : `win probability ${winText(u, s)}`,
    pick ? null : `rating ${u.rating}`,
    `source ${sourceText(u)}`,
  ].filter(Boolean);
  return `${bits.join("; ")}. Press Enter to change.`;
}

function utc(iso: string): Date {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
}

export function fmtDate(iso: string): string {
  const d = utc(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: iso.length === 10 ? "UTC" : undefined });
}

/** "Dec 4, 7:06 a.m. CST": a refresh timestamp in Central time, the zone the daily check is scheduled in. */
export function fmtCheck(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d
    .toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    .replace(" AM", " a.m.")
    .replace(" PM", " p.m.");
}

/** "Dec 4, 2026": the Central-time date of a refresh timestamp (date-only strings are shown as is). */
export function fmtCheckDate(iso: string): string {
  if (iso.length === 10) return fmtDate(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
}

/** "Nov 20–23, 2026", "Oct 30 – Nov 2, 2026" or "Dec 3, 2026". */
export function fmtRange(start: string, end: string): string {
  const a = utc(start);
  const b = utc(end);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${start}–${end}`;
  const opt = { timeZone: "UTC" } as const;
  const year = b.getUTCFullYear();
  if (start === end) return fmtDate(end);
  const am = a.toLocaleDateString("en-US", { month: "short", ...opt });
  const bm = b.toLocaleDateString("en-US", { month: "short", ...opt });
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

/** Rating chip coloured like the map; an overridden unit shows the user's pick, hatched. */
export function Chip({ u, sides }: { u: UnitProjection; sides: Sides }) {
  const pick = pickText(u, sides);
  const strong = strongFill(u);
  return (
    <span className={`fc-chip${strong ? " strong" : ""}${pick ? " hatch" : ""}`} style={unitSwatch(u)}>
      {pick ?? u.rating}
    </span>
  );
}
