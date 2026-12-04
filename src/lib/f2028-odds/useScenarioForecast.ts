// The forecast behind #/2028/ev, #/2028/odds and #/2028/state/<code>: the same poll file, baselines, scenario
// (decoded from the page's query, as on #/2028), simulation count and seed as the main forecast page, so the
// numbers match it, run once with the model's detail output (per-simulation tallies). Results are cached per
// scenario, so moving between these pages with the same scenario does not simulate again.
import { useEffect, useMemo, useState } from "react";
import districtResults from "../../data/district-results.json";
import type { Baselines2028 } from "../datafiles";
import { loadBaselines2028, loadPolls2028, useData, type UseData } from "../fetchData";
import { buildBaselines, decodeScenario, defaultMatchup, encodeScenario, forecast, resolveMatchup, type ForecastWithDetail } from "../forecast/model";
import type { Baseline, DistrictResults, PollsFile, Scenario, UnitCode } from "../forecast/types";
import { UNITS } from "../forecast/units";
import { runForecast } from "../forecast/run";

/** As the main forecast page (src/pages/Forecast2028.tsx): 10,000 simulations, default seed. */
export const SIMS = 10_000;
export const POLLS_PATH = "data/polls-2028.json";
export const BASELINES_PATH = "data/baselines-2028.json";

const baselineCache = new WeakMap<Baselines2028, Record<2020 | 2024, Baseline>>();
/** 2020 and 2024 two-party baselines, built exactly as the main forecast page builds them. */
export function baselinesOf(file: Baselines2028): Record<2020 | 2024, Baseline> {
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

/** 2024 two-party votes (D + R) per unit: states from the baselines file, Maine and Nebraska districts from the district results. */
export function votes2024(file: Baselines2028): Record<UnitCode, number> {
  const out: Record<UnitCode, number> = {};
  const states = file.president?.["2024"]?.states ?? {};
  const dists = (districtResults as DistrictResults)["2024"] as Record<string, { D: number; R: number }>;
  for (const u of UNITS) {
    const v = u.district ? dists?.[u.code] : states[u.state];
    out[u.code] = v ? v.D + v.R : 0;
  }
  return out;
}

export type ScenarioRun = {
  file: PollsFile;
  baseFile: Baselines2028;
  scenario: Scenario;
  /** The scenario as written in links (encodeScenario), "" for the default. */
  scenarioQ: string;
  asOf: Date;
  fc: ForecastWithDetail;
  /** 2024 two-party votes per unit (popular-vote weights and voter power). */
  votes: Record<UnitCode, number>;
  /** Label of the matchup shown instead when the link's m= could not be used, else null. */
  lostMatchup: string | null;
};

const runCache = new Map<string, ScenarioRun>();
const CACHE_MAX = 6;
const stampOf = (f: PollsFile) => `${f.checkedAt ?? ""}|${f.generatedAt}`;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

function lostMatchupNote(query: string, file: PollsFile, asOf: Date): string | null {
  const m = new URLSearchParams(query).get("m");
  if (m == null || m === "" || file.matchups.some((x) => x.key === m) || resolveMatchup(file, m, asOf)) return null;
  return defaultMatchup(file, asOf)?.label ?? "a generic Democrat against a generic Republican";
}

export type ScenarioState = {
  polls: UseData<PollsFile>;
  base: UseData<Baselines2028>;
  run: ScenarioRun | null;
  /** True while the simulations for the current scenario are running. */
  computing: boolean;
};

/** Load the poll file and baselines, decode the scenario from `q` (the route's query) and run the forecast with detail. */
export function useScenarioForecast(q: string): ScenarioState {
  const polls = useData(loadPolls2028, POLLS_PATH);
  const base = useData(loadBaselines2028, BASELINES_PATH);
  const [asOf] = useState(() => new Date());
  const file = polls.status === "ok" ? polls.data : null;
  const baseFile = base.status === "ok" ? base.data : null;

  const prep = useMemo(() => {
    if (!file || !baseFile) return null;
    const scenario = decodeScenario(q, file, asOf);
    const scenarioQ = encodeScenario(scenario, file, asOf);
    const key = `${stampOf(file)}|${baseFile.generatedAt ?? ""}|${dayOf(asOf)}|${scenarioQ}`;
    return { scenario, scenarioQ, key, lost: lostMatchupNote(q, file, asOf) };
  }, [file, baseFile, q, asOf]);

  const [run, setRun] = useState<ScenarioRun | null>(() => (prep ? (runCache.get(prep.key) ?? null) : null));
  const [runKey, setRunKey] = useState<string | null>(() => (prep && runCache.has(prep.key) ? prep.key : null));

  useEffect(() => {
    if (!prep || !file || !baseFile) return;
    const hit = runCache.get(prep.key);
    if (hit) {
      setRun({ ...hit, lostMatchup: prep.lost });
      setRunKey(prep.key);
      return;
    }
    // Simulate off the main thread (src/lib/forecast/run.ts: a Web Worker, or the main thread when workers are not
    // available), so the page stays responsive and paints its "running the simulations" state.
    let alive = true;
    const votes = votes2024(baseFile);
    const weights: Record<UnitCode, number> = {};
    for (const u of UNITS) weights[u.code] = u.district ? 0 : votes[u.code];
    const opts = { sims: SIMS, detail: { voteWeights: weights } };
    const go = (tries: number) => {
      void runForecast(file, baselinesOf(baseFile), prep.scenario, asOf, opts).then((res) => {
        if (!alive) return;
        // null: a newer run (another page section) took the worker's turn; ask again.
        if (!res) {
          if (tries < 5) go(tries + 1);
          else {
            const fc = forecast(file, baselinesOf(baseFile), prep.scenario, asOf, opts);
            done(fc);
          }
          return;
        }
        done(res.fc as ForecastWithDetail);
      });
    };
    const done = (fc: ForecastWithDetail) => {
      const r: ScenarioRun = { file, baseFile, scenario: prep.scenario, scenarioQ: prep.scenarioQ, asOf, fc, votes, lostMatchup: prep.lost };
      runCache.set(prep.key, r);
      while (runCache.size > CACHE_MAX) runCache.delete(runCache.keys().next().value as string);
      setRun(r);
      setRunKey(prep.key);
    };
    go(0);
    return () => {
      alive = false;
    };
  }, [prep, file, baseFile, asOf]);

  const current = prep && runKey === prep.key ? run : null;
  return { polls, base, run: current ?? (prep ? null : null), computing: !!prep && !current };
}
