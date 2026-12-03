// Colours for the 2028 forecast: the one place the forecast page, map, legend, EV bar and chips
// read their shades from. The page root sets these as CSS variables; components only use var(--…).
//
// The --D-1..4, --mid and --R-1..4 values are a copy of RAMP in src/components/UsMap.tsx (the
// past-elections map). That file is the other copy: change both together so the two maps match.
import type { CSSProperties } from "react";
import type { Rating, UnitProjection } from "../../lib/forecast/types";

export const FORECAST_RAMP = {
  light: {
    "--D-4": "#184f95", "--D-3": "#2a78d6", "--D-2": "#6da7ec", "--D-1": "#b7d3f6",
    "--mid": "#dcdbd3",
    "--R-1": "#f6c3c2", "--R-2": "#ef8a89", "--R-3": "#e34948", "--R-4": "#a52a29",
    "--fc-on-strong": "#ffffff",
    "--fc-hatch": "rgba(255, 255, 255, 0.6)",
  },
  dark: {
    "--D-4": "#9ec5f4", "--D-3": "#5598e7", "--D-2": "#256abf", "--D-1": "#1c4a80",
    "--mid": "#4a4a46",
    "--R-1": "#6e2a2a", "--R-2": "#b03a3a", "--R-3": "#e66767", "--R-4": "#f3a9a8",
    "--fc-on-strong": "#0b0b0b",
    "--fc-hatch": "rgba(11, 11, 11, 0.55)",
  },
};

/** The CSS variables for the page root in the current theme. */
export function rampStyle(isDark: boolean): CSSProperties {
  return (isDark ? FORECAST_RAMP.dark : FORECAST_RAMP.light) as CSSProperties;
}

/** Shade step for a rating: Safe 4, Likely 3, Lean 2, Tossup 0. */
export function ratingStep(r: Rating): { side: "D" | "R" | null; step: number } {
  if (r === "Tossup") return { side: null, step: 0 };
  const side = r.endsWith("D") ? "D" : "R";
  const step = r.startsWith("Safe") ? 4 : r.startsWith("Likely") ? 3 : 2;
  return { side, step };
}

/** Fill for a rating (map, legend, chips, EV bar): Tossup is the neutral grey. */
export function ratingFill(r: Rating): string {
  const { side, step } = ratingStep(r);
  return side ? `var(--${side}-${step})` : "var(--mid)";
}

/** Fill for a unit: overrides use the strongest party shade (or neutral for tossup) and are hatched on top. */
export function unitFill(u: UnitProjection): string {
  if (u.override === "D") return "var(--D-4)";
  if (u.override === "R") return "var(--R-4)";
  if (u.override === "T") return "var(--mid)";
  return ratingFill(u.rating);
}

/** Whether text on top of a unit's fill should use the strong-contrast color. */
export function strongFill(u: UnitProjection): boolean {
  if (u.override === "D" || u.override === "R") return true;
  if (u.override === "T") return false;
  return ratingStep(u.rating).step >= 3;
}

/** Inline style for an HTML swatch of a unit (chips, phone buttons): its fill, also as --fc-fill so
 * hatched picks can halo their text in the same colour and stay legible. */
export function unitSwatch(u: UnitProjection): CSSProperties {
  const fill = unitFill(u);
  return { background: fill, "--fc-fill": fill } as CSSProperties;
}
