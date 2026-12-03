import { useEffect, useState, useSyncExternalStore } from "react";
import type { Office } from "./types";
import { YEARS, dataset } from "./data";

export type Route = { abbr: string | null; office: Office; year: number | null };

const DEFAULT: Route = { abbr: null, office: "house", year: null };
const OFFICES: Office[] = ["house", "senate", "president", "governor", "legislature"];

function parse(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const [pathPart, query = ""] = h.split("?");
  const params = new URLSearchParams(query);
  const segs = pathPart.split("/").filter(Boolean);
  let abbr: string | null = null;
  if (segs[0] === "state" && segs[1]) {
    const a = segs[1].toUpperCase();
    if (dataset.states_data[a]) abbr = a;
  }
  const o = params.get("office") as Office | null;
  const office = o && OFFICES.includes(o) ? o : DEFAULT.office;
  const y = Number(params.get("year"));
  const year = YEARS.includes(y) || y === 2026 ? y : DEFAULT.year;
  return { abbr, office, year };
}

export function toHash(r: Route): string {
  const path = r.abbr ? `/state/${r.abbr}` : "/us";
  return `#${path}?office=${r.office}${r.year != null ? `&year=${r.year}` : ""}`;
}

export function useRoute(): [Route, (patch: Partial<Route>) => void] {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const update = (patch: Partial<Route>) => {
    const next = { ...route, ...patch };
    const hash = toHash(next);
    if (hash !== window.location.hash) window.location.hash = hash;
    else setRoute(next);
  };
  return [route, update];
}

// ---------------------------------------------------------------------------
// 2028 forecast page: "#/2028", with the scenario as the query ("#/2028?m=Vance%7CNewsom&s=2&o=PA:R").
// ---------------------------------------------------------------------------

export type Page = "history" | "forecast";
export const FORECAST_HASH = "#/2028";

/** True for "#/2028", "#2028", "#/2028?…" and "#/2028/…". */
export function isForecastHash(hash: string): boolean {
  return /^#\/?2028(?:[/?]|$)/.test(hash);
}

/** The scenario query of a forecast hash, without "?" ("" when there is none). */
export function forecastQuery(hash: string): string {
  if (!isForecastHash(hash)) return "";
  const i = hash.indexOf("?");
  return i >= 0 ? hash.slice(i + 1) : "";
}

/** Rewrite the forecast scenario in the address without adding a history entry (no hashchange fires). */
export function replaceForecastQuery(query: string): void {
  const hash = query ? `${FORECAST_HASH}?${query}` : FORECAST_HASH;
  if (window.location.hash === hash) return;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
}

function subscribeHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
const pageSnapshot = (): Page => (isForecastHash(window.location.hash) ? "forecast" : "history");

/** Which page the hash points at. */
export function usePage(): Page {
  return useSyncExternalStore(subscribeHash, pageSnapshot);
}
