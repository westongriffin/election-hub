// The segments of the electoral-vote bar, shared by the page's EV bar, the embed and the image export.
import { PICK_RATING } from "../forecast/model";
import type { Override, Rating, UnitProjection } from "../forecast/types";

export type EvSide = "D" | "R" | "T";
/** One run of the bar. rating null = the neutral gray (tossup picks and exact ties in the middle). */
export type EvSeg = { key: string; ev: number; rating: Rating | null; hatch: boolean; side: EvSide };

function pickSide(o: Override): "D" | "R" | null {
  return o === "T" ? null : o === "D" || o.endsWith("D") ? "D" : "R";
}

/** Which side a unit counts for in the electoral-vote tally (same rule as the model). */
export function countedSide(u: UnitProjection): EvSide {
  if (u.override) return pickSide(u.override) ?? "T";
  return u.margin > 0 ? "D" : u.margin < 0 ? "R" : "T";
}

/** The bar band a unit is drawn in: its picked rating, or the model's rating on the side it is counted for. */
function band(u: UnitProjection, s: "D" | "R"): Rating {
  const r = u.override ? PICK_RATING[u.override] : u.rating;
  // A model rating that leans the other way than the counted side (only near an even margin) is drawn as Tossup.
  return r === "Tossup" || r.endsWith(s) ? r : "Tossup";
}

/**
 * Segments in the same colors as the map and legend, outside in: Safe, Likely, Lean and Tossup-rated units on the side
 * they are counted for, each rating with the user's picks of it (hatched) on its outer edge, then uncounted units in the
 * middle (tossup picks hatched, exact ties plain gray).
 */
export function evSegments(units: UnitProjection[]): EvSeg[] {
  const sum = (pred: (u: UnitProjection) => boolean) => units.filter(pred).reduce((a, u) => a + u.ev, 0);
  const counted = (s: "D" | "R", r: Rating, picked: boolean) => sum((u) => countedSide(u) === s && !!u.override === picked && band(u, s) === r);
  const out: EvSeg[] = [];
  const push = (seg: EvSeg) => {
    if (seg.ev) out.push(seg);
  };
  for (const r of ["Safe D", "Likely D", "Lean D", "Tossup"] as Rating[]) {
    push({ key: `D-${r}-pick`, ev: counted("D", r, true), rating: r, hatch: true, side: "D" });
    push({ key: `D-${r}`, ev: counted("D", r, false), rating: r, hatch: false, side: "D" });
  }
  push({ key: "T-pick", ev: sum((u) => u.override === "T"), rating: null, hatch: true, side: "T" });
  push({ key: "T-even", ev: sum((u) => !u.override && countedSide(u) === "T"), rating: null, hatch: false, side: "T" });
  for (const r of ["Tossup", "Lean R", "Likely R", "Safe R"] as Rating[]) {
    push({ key: `R-${r}`, ev: counted("R", r, false), rating: r, hatch: false, side: "R" });
    push({ key: `R-${r}-pick`, ev: counted("R", r, true), rating: r, hatch: true, side: "R" });
  }
  return out;
}

/** "Safe D" -> "safe-d", "Tossup" -> "tossup": the rating= query parameter the EV page reads (one spelling site-wide). */
export { ratingParam } from "../f2028-odds/analysis";
