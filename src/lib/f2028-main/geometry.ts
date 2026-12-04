// Geometry of the 2028 electoral map (viewBox 0 0 960 600), shared by the editable map, the embed and the image export.
import shapes from "../../data/state-paths.json";

export type Shape = { abbr: string; name: string; d: string; x: number; y: number };
export const STATES = shapes as Shape[];

/**
 * Bounding box of a path written with M/L/Z and relative m/l/z commands (src/data/state-paths.json is stored as an
 * absolute move then relative lines, rounded to 0.1, to keep the bundle small).
 */
export function pathBox(d: string): { w: number; h: number } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  let x = 0, y = 0, sx = 0, sy = 0;
  const re = /([MLZmlz])([^MLZmlz]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const cmd = m[1];
    if (cmd === "Z" || cmd === "z") {
      x = sx;
      y = sy;
      continue;
    }
    const nums = (m[2].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const rel = cmd === "l" || cmd === "m";
      x = rel ? x + nums[i] : nums[i];
      y = rel ? y + nums[i + 1] : nums[i + 1];
      if (i === 0 && (cmd === "M" || cmd === "m")) {
        sx = x;
        sy = y;
      }
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return { w: x1 - x0, h: y1 - y0 };
}

/** Bounding boxes from the path coordinates, to decide which states get an on-map label. */
export const BOX: Record<string, { w: number; h: number }> = Object.fromEntries(STATES.map((s) => [s.abbr, pathBox(s.d)]));

/** Small eastern states get a callout box in the Atlantic. */
export const CALLOUTS = ["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"];
export const DISTRICTS = ["ME-1", "ME-2", "NE-1", "NE-2", "NE-3"];
export const BOX_X = 908;
export const BOX_W = 46;
export const BOX_H = 20;
export const CALLOUT_Y0 = 190;
export const STEP = 24;
export const DIST_Y0 = 438;

/** Top of a callout or district tile. */
export function tileY(code: string): number | null {
  const c = CALLOUTS.indexOf(code);
  if (c >= 0) return CALLOUT_Y0 + c * STEP;
  const d = DISTRICTS.indexOf(code);
  return d >= 0 ? DIST_Y0 + d * STEP : null;
}

export type LabelSize = "normal" | "large";

/**
 * On-map labels. "normal" (wide screens and images): every state with room, EV under the code in the bigger ones.
 * "large" (phones): bigger type, only the states big enough to hold it, no EV (the 960-unit map is drawn about
 * 300 px wide there, so 11-unit type would be 3.5 px tall).
 */
export function labelFor(abbr: string, size: LabelSize): { fontSize: number; showEv: boolean } | null {
  if (CALLOUTS.includes(abbr)) return null;
  const b = BOX[abbr];
  if (!b) return null;
  if (size === "large") return b.w >= 95 && b.h >= 62 ? { fontSize: 30, showEv: false } : null;
  if (b.w < 24 || b.h < 18) return null;
  return { fontSize: 11, showEv: b.w >= 40 && b.h >= 34 };
}
