// Shared plumbing for the main 2028 page and its embed: the 2020/2024 baselines built from data/baselines-2028.json,
// the scenario forecast for a query string, and small helpers for scenario queries and absolute site addresses.
import districtResults from "../../data/district-results.json";
import type { Baselines2028 } from "../datafiles";
import { buildBaselines, decodeScenario, forecast } from "../forecast/model";
import type { Baseline, DistrictResults, Forecast, PollsFile } from "../forecast/types";

/** Simulations per forecast (the main page and the embed use the same count, so they agree). */
export const SIMS = 10_000;

const baselineCache = new WeakMap<Baselines2028, Record<2020 | 2024, Baseline>>();

/** 2020 and 2024 two-party baselines from the certified returns, built once per loaded file. */
export function baselinesFrom(file: Baselines2028): Record<2020 | 2024, Baseline> {
  const hit = baselineCache.get(file);
  if (hit) return hit;
  const p = file.president;
  const dr = (v: { D: number; R: number } | undefined | null) => (v ? { D: v.D, R: v.R } : null);
  const built = buildBaselines(
    (abbr, year) => dr(p[String(year) as "2020" | "2024"]?.states[abbr]),
    { 2020: dr(p["2020"]?.national) ?? { D: 0, R: 0 }, 2024: dr(p["2024"]?.national) ?? { D: 0, R: 0 } },
    districtResults as DistrictResults,
  );
  baselineCache.set(file, built);
  return built;
}

/** The forecast for a scenario query ("m=Vance|Newsom&o=PA:LeanD"), as the main page would show it. */
export function forecastForQuery(polls: PollsFile, base: Baselines2028, q: string, asOf: Date): Forecast {
  return forecast(polls, baselinesFrom(base), decodeScenario(q, polls, asOf), asOf, { sims: SIMS });
}

/** Set or remove query parameters on a raw query (no "?"), keeping the others in order. Values are encoded. */
export function withParams(q: string, set: Record<string, string | null | undefined>): string {
  const parts = (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((p) => p && !(decodeURIComponent(p.split("=")[0]) in set));
  for (const [k, v] of Object.entries(set)) if (v != null && v !== "") parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%7C/gi, "|").replace(/%3A/gi, ":").replace(/%2C/gi, ",")}`);
  return parts.join("&");
}

/** One parameter of a raw query, or null. */
export function getParam(q: string, key: string): string | null {
  return new URLSearchParams((q ?? "").replace(/^[?#]/, "")).get(key);
}

/** The site's address without the hash ("https://election.wes-griffin.com/"), from the page the visitor is on. */
export function siteBase(): string {
  if (typeof window === "undefined") return "https://election.wes-griffin.com/";
  return `${window.location.origin}${window.location.pathname}`;
}

/** Absolute address of the full forecast for a scenario query. */
export function forecastUrl(q: string): string {
  return `${siteBase()}#/2028${q ? `?${q}` : ""}`;
}

/** Absolute address of the embeddable map for a scenario query. */
export function embedUrl(q: string): string {
  return `${siteBase()}#/2028/embed${q ? `?${q}` : ""}`;
}

/** Scenario parameters only (drops view settings such as theme, side or rating) for links back to the main page. */
export function scenarioOnly(q: string): string {
  const keep = new Set(["m", "b", "s", "rN", "rM", "rS", "rW", "o"]);
  return (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((p) => p && keep.has(decodeURIComponent(p.split("=")[0])))
    .join("&");
}
