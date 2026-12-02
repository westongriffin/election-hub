import { useEffect, useState } from "react";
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
