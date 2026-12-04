// Square tile-grid layout of the 50 states and D.C. (12 columns x 8 rows), plus a row for the territories and
// Democrats Abroad, which take part in the presidential nominating contests.

export const TILE_COLS = 12;
export const TILE_ROWS = 8;

/** code -> [column, row] */
export const TILES: Record<string, [number, number]> = {
  AK: [0, 0], ME: [11, 0],
  WI: [5, 1], VT: [9, 1], NH: [10, 1],
  WA: [0, 2], ID: [1, 2], MT: [2, 2], ND: [3, 2], MN: [4, 2], IL: [5, 2], MI: [6, 2], NY: [8, 2], MA: [9, 2],
  OR: [0, 3], NV: [1, 3], WY: [2, 3], SD: [3, 3], IA: [4, 3], IN: [5, 3], OH: [6, 3], PA: [7, 3], NJ: [8, 3], CT: [9, 3], RI: [10, 3],
  CA: [0, 4], UT: [1, 4], CO: [2, 4], NE: [3, 4], MO: [4, 4], KY: [5, 4], WV: [6, 4], VA: [7, 4], MD: [8, 4], DE: [9, 4],
  AZ: [1, 5], NM: [2, 5], KS: [3, 5], AR: [4, 5], TN: [5, 5], NC: [6, 5], SC: [7, 5], DC: [8, 5],
  OK: [3, 6], LA: [4, 6], MS: [5, 6], AL: [6, 6], GA: [7, 6],
  HI: [0, 7], TX: [3, 7], FL: [8, 7],
};

/** Contests outside the 50 states and D.C., in display order. */
export const EXTRA_UNITS: { code: string; name: string }[] = [
  { code: "PR", name: "Puerto Rico" },
  { code: "GU", name: "Guam" },
  { code: "VI", name: "U.S. Virgin Islands" },
  { code: "AS", name: "American Samoa" },
  { code: "MP", name: "Northern Mariana Islands" },
  { code: "DA", name: "Democrats Abroad" },
];
export const EXTRA_NAMES: Record<string, string> = Object.fromEntries(EXTRA_UNITS.map((u) => [u.code, u.name]));
