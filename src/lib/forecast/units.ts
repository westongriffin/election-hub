// Electoral units for 2028: the 2020-census apportionment (unchanged from 2024 until the 2030 census).
// Maine and Nebraska award 2 votes statewide and 1 per congressional district.
// Only erasable TypeScript here (Node imports it directly with type stripping).
import type { Region, UnitCode } from "./types.ts";

export type Unit = { code: UnitCode; state: string; name: string; ev: number; region: Region; district?: number };

const REGION: Record<string, Region> = {
  CT: "Northeast", ME: "Northeast", MA: "Northeast", NH: "Northeast", RI: "Northeast", VT: "Northeast", NJ: "Northeast", NY: "Northeast", PA: "Northeast",
  IL: "Midwest", IN: "Midwest", MI: "Midwest", OH: "Midwest", WI: "Midwest", IA: "Midwest", KS: "Midwest", MN: "Midwest", MO: "Midwest", NE: "Midwest", ND: "Midwest", SD: "Midwest",
  DE: "South", DC: "South", FL: "South", GA: "South", MD: "South", NC: "South", SC: "South", VA: "South", WV: "South", AL: "South", KY: "South", MS: "South", TN: "South", AR: "South", LA: "South", OK: "South", TX: "South",
  AZ: "West", CO: "West", ID: "West", MT: "West", NV: "West", NM: "West", UT: "West", WY: "West", AK: "West", CA: "West", HI: "West", OR: "West", WA: "West",
};

/** [abbr, name, electoral votes] — statewide votes; ME and NE list only their 2 at-large votes here. */
const STATEWIDE: [string, string, number][] = [
  ["AL", "Alabama", 9], ["AK", "Alaska", 3], ["AZ", "Arizona", 11], ["AR", "Arkansas", 6], ["CA", "California", 54], ["CO", "Colorado", 10],
  ["CT", "Connecticut", 7], ["DE", "Delaware", 3], ["DC", "District of Columbia", 3], ["FL", "Florida", 30], ["GA", "Georgia", 16], ["HI", "Hawaii", 4],
  ["ID", "Idaho", 4], ["IL", "Illinois", 19], ["IN", "Indiana", 11], ["IA", "Iowa", 6], ["KS", "Kansas", 6], ["KY", "Kentucky", 8],
  ["LA", "Louisiana", 8], ["ME", "Maine", 2], ["MD", "Maryland", 10], ["MA", "Massachusetts", 11], ["MI", "Michigan", 15], ["MN", "Minnesota", 10],
  ["MS", "Mississippi", 6], ["MO", "Missouri", 10], ["MT", "Montana", 4], ["NE", "Nebraska", 2], ["NV", "Nevada", 6], ["NH", "New Hampshire", 4],
  ["NJ", "New Jersey", 14], ["NM", "New Mexico", 5], ["NY", "New York", 28], ["NC", "North Carolina", 16], ["ND", "North Dakota", 3], ["OH", "Ohio", 17],
  ["OK", "Oklahoma", 7], ["OR", "Oregon", 8], ["PA", "Pennsylvania", 19], ["RI", "Rhode Island", 4], ["SC", "South Carolina", 9], ["SD", "South Dakota", 3],
  ["TN", "Tennessee", 11], ["TX", "Texas", 40], ["UT", "Utah", 6], ["VT", "Vermont", 3], ["VA", "Virginia", 13], ["WA", "Washington", 12],
  ["WV", "West Virginia", 4], ["WI", "Wisconsin", 10], ["WY", "Wyoming", 3],
];

const DISTRICTS: Unit[] = [
  { code: "ME-1", state: "ME", name: "Maine 1st district", ev: 1, region: "Northeast", district: 1 },
  { code: "ME-2", state: "ME", name: "Maine 2nd district", ev: 1, region: "Northeast", district: 2 },
  { code: "NE-1", state: "NE", name: "Nebraska 1st district", ev: 1, region: "Midwest", district: 1 },
  { code: "NE-2", state: "NE", name: "Nebraska 2nd district", ev: 1, region: "Midwest", district: 2 },
  { code: "NE-3", state: "NE", name: "Nebraska 3rd district", ev: 1, region: "Midwest", district: 3 },
];

export const UNITS: Unit[] = [...STATEWIDE.map(([code, name, ev]) => ({ code, state: code, name, ev, region: REGION[code] })), ...DISTRICTS];
export const UNIT_BY_CODE: Record<UnitCode, Unit> = Object.fromEntries(UNITS.map((u) => [u.code, u]));
export const TOTAL_EV = 538;
export const EV_TO_WIN = 270;
export const REGIONS: Region[] = ["Northeast", "Midwest", "South", "West"];
/** Election day 2028. */
export const ELECTION_DAY = "2028-11-07";

const total = UNITS.reduce((s, u) => s + u.ev, 0);
if (total !== TOTAL_EV) throw new Error(`units: electoral votes sum to ${total}, expected ${TOTAL_EV}`);
if (UNITS.some((u) => !u.region)) throw new Error("units: a unit has no region");
