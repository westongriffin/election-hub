// Colors for the 2028 forecast: the one place the forecast page, map, legend, EV bar, chips, the embed and the
// downloadable map image read their shades from. The page root sets these as CSS variables; components use var(--…),
// and the image export (src/lib/f2028-main/mapSvg.ts) uses the resolved hex values from RAMP_HEX.
//
// The ramps match the past-elections map (src/styles/maps-tables.css, --mt-D-4 …): in both themes the intensity rises
// with the margin, so Safe is the strongest color (the old dark ramp ran the other way). Text drawn on a fill uses
// whichever of white or near-black has the higher contrast with that fill (computed below), so map labels, chips and
// phone buttons meet WCAG AA on every shade.
import type { CSSProperties } from "react";
import { PICK_RATING } from "../../lib/forecast/model";
import type { Rating, UnitProjection } from "../../lib/forecast/types";

export { PICK_RATING };

export type RampKey = "D-4" | "D-3" | "D-2" | "D-1" | "mid" | "R-1" | "R-2" | "R-3" | "R-4";
export const RAMP_KEYS: RampKey[] = ["D-4", "D-3", "D-2", "D-1", "mid", "R-1", "R-2", "R-3", "R-4"];

/** Resolved fills per theme. */
export const RAMP_HEX: Record<"light" | "dark", Record<RampKey, string>> = {
  light: {
    "D-4": "#184f95", "D-3": "#256fc8", "D-2": "#6da7ec", "D-1": "#b7d3f6",
    mid: "#dcdbd3",
    "R-1": "#f6c3c2", "R-2": "#ef8a89", "R-3": "#e34948", "R-4": "#a52a29",
  },
  dark: {
    "D-4": "#4f9bff", "D-3": "#3a86ea", "D-2": "#22579a", "D-1": "#1f3a5c",
    mid: "#6e6d67",
    "R-1": "#4f2626", "R-2": "#8a2f2f", "R-3": "#cc3d3c", "R-4": "#ff5a52",
  },
};

/** Page colors used by the image export and the embed (same values as the site's light and dark themes). */
export const THEME_HEX = {
  light: { page: "#fcfcfb", ink: "#0b0b0b", ink2: "#52514e", muted: "#6b6964", border: "#e1e0d9", stroke: "#fcfcfb", D: "#1f66bd", R: "#c0302f" },
  dark: { page: "#1a1a19", ink: "#f0efec", ink2: "#c3c2b7", muted: "#a8a69e", border: "#2c2c2a", stroke: "#1a1a19", D: "#5b9df0", R: "#f07a7a" },
} as const;

const HATCH = { light: "rgba(255, 255, 255, 0.6)", dark: "rgba(11, 11, 11, 0.55)" } as const;
const DARK_TEXT = "#0b0b0b";
const LIGHT_TEXT = "#ffffff";

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
/** WCAG relative luminance of "#rrggbb". */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** White or near-black, whichever reads better on the fill. */
export function textOn(fill: string): string {
  return contrast(fill, LIGHT_TEXT) >= contrast(fill, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT;
}

function rampVars(theme: "light" | "dark"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of RAMP_KEYS) {
    out[`--${k}`] = RAMP_HEX[theme][k];
    out[`--fc-on-${k}`] = textOn(RAMP_HEX[theme][k]);
  }
  out["--fc-hatch"] = HATCH[theme];
  // Kept for older rules in styles.css; components set the exact text color inline.
  out["--fc-on-strong"] = theme === "light" ? LIGHT_TEXT : DARK_TEXT;
  return out;
}

export const FORECAST_RAMP = { light: rampVars("light"), dark: rampVars("dark") };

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

/** The ramp entry of a rating. */
export function ratingKey(r: Rating): RampKey {
  const { side, step } = ratingStep(r);
  return side ? (`${side}-${step}` as RampKey) : "mid";
}

/** Fill for a rating (map, legend, chips, EV bar): Tossup is the neutral gray. */
export function ratingFill(r: Rating): string {
  return `var(--${ratingKey(r)})`;
}

/** Text color on a rating's fill. */
export function ratingText(r: Rating): string {
  return `var(--fc-on-${ratingKey(r)})`;
}

/** The rating a unit is shown with: the user's pick when there is one, else the model's rating. */
export function shownRating(u: UnitProjection): Rating {
  return u.override ? PICK_RATING[u.override] : u.rating;
}

/** Fill for a unit: a pick uses its rating's shade (the map hatches it on top), else the model's rating. */
export function unitFill(u: UnitProjection): string {
  return ratingFill(shownRating(u));
}

/** Text color on a unit's fill. */
export function unitText(u: UnitProjection): string {
  return ratingText(shownRating(u));
}

/** Whether a unit's fill is one of the two strongest shades (kept for class names). */
export function strongFill(u: UnitProjection): boolean {
  return ratingStep(shownRating(u)).step >= 3;
}

/** Inline style for an HTML swatch of a unit (chips, phone buttons): its fill (also as --fc-fill, so hatched picks can
 * halo their text in the same color and stay legible) and the text color that reads on it. */
export function unitSwatch(u: UnitProjection): CSSProperties {
  const fill = unitFill(u);
  return { background: fill, color: unitText(u), "--fc-fill": fill } as CSSProperties;
}
