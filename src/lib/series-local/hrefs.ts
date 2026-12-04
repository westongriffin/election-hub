// Routes with view settings for the series and local pages. The route parser keeps unknown query keys in `extra`
// (src/lib/route.ts takeQuery), so a point on a series page is #/state/PA/turnout?year=2022&section=vep and a filtered
// local list is #/local/NC/2024?type=school&county=37001&q=smith. Built with toHash, never by hand.

import { toHash, type Extra, type Route, type SeriesKind } from "../route";

/** Sections of the series pages that can be linked to (?section=). */
export type SeriesSection = "eavs" | "party" | "cps" | "vep" | "vap" | "states" | "source";

export function seriesRoute(state: string, series: SeriesKind, opts: { year?: number | null; section?: SeriesSection | null } = {}): Route {
  const extra: Extra = {};
  if (opts.year != null) extra.year = String(opts.year);
  if (opts.section) extra.section = opts.section;
  return { page: "series", state: state.toUpperCase(), series, ...(Object.keys(extra).length ? { extra } : {}) };
}

export const seriesHref = (state: string, series: SeriesKind, opts: { year?: number | null; section?: SeriesSection | null } = {}) =>
  toHash(seriesRoute(state, series, opts));

/** The local page's filters, as kept in the address. */
export type LocalFilters = { type: string | null; county: string | null; q: string };

export function localRoute(state: string, year: number, f: Partial<LocalFilters> = {}): Route {
  const extra: Extra = {};
  if (f.type) extra.type = f.type;
  if (f.county) extra.county = f.county;
  if (f.q && f.q.trim()) extra.q = f.q;
  return { page: "local", state: state.toUpperCase(), year, ...(Object.keys(extra).length ? { extra } : {}) };
}

export const localHref = (state: string, year: number, f: Partial<LocalFilters> = {}) => toHash(localRoute(state, year, f));

/** Read a year from a route's extra (?year=). */
export function extraYear(extra: Extra | undefined): number | null {
  const y = extra?.year;
  return y && /^\d{4}$/.test(y) ? Number(y) : null;
}
