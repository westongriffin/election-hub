// Running the 2028 model off the main thread, with one cache shared by every page that uses it.
//
// runForecast() posts the run to a Web Worker (./worker.ts), sending the poll file and baselines once per file; when
// workers are not available (or the worker fails) it runs the same forecast() on the main thread instead.
// useForecastRun() wraps it for React: it keeps showing the previous result while a new run is in flight, and reuses
// a cached result for a scenario it has already run (an LRU of CACHE_MAX runs), so going back and forth between
// scenarios, or between pages that ask for the same run, does not simulate again.
// Small runs (sims: 1, the national blend in lib/f2028-trends) should keep calling forecast() directly.
import { useEffect, useState } from "react";
import { forecast } from "./model";
import type { Baseline, Forecast, PollsFile, Scenario } from "./types";
import type { RunOpts } from "./worker";

type Baselines = Record<2020 | 2024, Baseline>;
type Result = { fc: Forecast; ms: number };
type Reply = { id: number; fc?: Forecast; ms?: number; error?: string; superseded?: boolean };

const CACHE_MAX = 12;
const cache = new Map<string, Result>();

const ids = new WeakMap<object, number>();
let nextObjId = 1;
const idOf = (o: object) => {
  let v = ids.get(o);
  if (v == null) ids.set(o, (v = nextObjId++));
  return v;
};

let worker: Worker | null | undefined;
let sentFile: string | null = null;
let nextRun = 1;
const waiting = new Map<number, (r: Reply) => void>();

function failAll(message: string) {
  for (const [id, done] of waiting) done({ id, error: message });
  waiting.clear();
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    if (typeof Worker === "undefined") return (worker = null);
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Reply>) => {
      const done = waiting.get(e.data.id);
      if (!done) return;
      waiting.delete(e.data.id);
      done(e.data);
    };
    w.onerror = () => {
      worker = null;
      failAll("The simulation worker failed.");
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

function runHere(file: PollsFile, baselines: Baselines, scenario: Scenario, asOf: Date, opts: RunOpts): Result {
  const t0 = performance.now();
  const fc = forecast(file, baselines, scenario, asOf, opts as Parameters<typeof forecast>[4]);
  return { fc, ms: performance.now() - t0 };
}

/** The cache key of a run (same file objects, scenario, date and options give the same numbers: the seed is fixed). */
export function runKey(file: PollsFile, baselines: Baselines, scenario: Scenario, asOf: Date, opts: RunOpts): string {
  return `${idOf(file)}|${idOf(baselines)}|${asOf.getTime()}|${JSON.stringify(scenario)}|${JSON.stringify(opts)}`;
}

/** Run the model (in the worker when possible). Resolves null when a newer run replaced this one before it started. */
export function runForecast(file: PollsFile, baselines: Baselines, scenario: Scenario, asOf: Date, opts: RunOpts): Promise<Result | null> {
  const key = runKey(file, baselines, scenario, asOf, opts);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const keep = (r: Result) => {
    cache.delete(key);
    cache.set(key, r);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return r;
  };
  const w = getWorker();
  if (!w) return new Promise((res) => setTimeout(() => res(keep(runHere(file, baselines, scenario, asOf, opts))), 0));
  const fileKey = `${idOf(file)}|${idOf(baselines)}`;
  const fileId = idOf(file) * 100_000 + idOf(baselines);
  if (sentFile !== fileKey) {
    w.postMessage({ type: "file", fileId, file, baselines });
    sentFile = fileKey;
  }
  const id = nextRun++;
  return new Promise((res) => {
    waiting.set(id, (r) => {
      if (r.superseded) res(null);
      else if (r.fc) res(keep({ fc: r.fc, ms: r.ms ?? 0 }));
      // The worker could not run it: do it here so the page still gets its numbers.
      else res(keep(runHere(file, baselines, scenario, asOf, opts)));
    });
    w.postMessage({ type: "run", id, fileId, scenario, asOf: asOf.getTime(), opts });
  });
}

/**
 * The model's result for a scenario, computed off the main thread. While a run is in flight the previous result stays
 * on screen (`pending` is true); a cached scenario comes back at once.
 */
export function useForecastRun(
  file: PollsFile | null,
  baselines: Baselines | null,
  scenario: Scenario | null,
  asOf: Date,
  opts: RunOpts,
): { fc: Forecast | null; ms: number; pending: boolean } {
  const key = file && baselines && scenario ? runKey(file, baselines, scenario, asOf, opts) : null;
  const [shown, setShown] = useState<(Result & { key: string }) | null>(null);
  const hit = key ? cache.get(key) : undefined;
  useEffect(() => {
    if (!key || !file || !baselines || !scenario || cache.has(key)) return;
    let alive = true;
    void runForecast(file, baselines, scenario, asOf, opts).then((r) => {
      if (alive && r) setShown({ ...r, key });
    });
    return () => {
      alive = false;
    };
    // The key covers file, baselines, scenario, asOf and opts.
  }, [key]);
  const cur = hit ? { ...hit, key: key! } : shown;
  return { fc: cur?.fc ?? null, ms: cur?.ms ?? 0, pending: !!key && !hit };
}
