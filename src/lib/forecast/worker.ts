// Web Worker for the 2028 model's 10,000-run simulation (src/lib/forecast/model.ts forecast()), so a rating pick or a
// slider change never blocks the page while the simulations run. Used through runForecast() in ./run.ts.
//
// Protocol: { type: "file", fileId, file, baselines } stores the poll file and baselines once (they are large);
// { type: "run", id, fileId, scenario, asOf, opts } runs the model. Runs are taken newest first: a run that was still
// waiting when a newer one arrived is answered { id, superseded: true } without simulating (slider drags).
import { forecast } from "./model";
import type { Baseline, PollsFile, Scenario } from "./types";

type FileMsg = { type: "file"; fileId: number; file: PollsFile; baselines: Record<2020 | 2024, Baseline> };
export type RunOpts = { sims?: number; seed?: number; detail?: boolean | { voteWeights?: Record<string, number> } };
type RunMsg = { type: "run"; id: number; fileId: number; scenario: Scenario; asOf: number; opts: RunOpts };

const ctx = self as unknown as { onmessage: ((e: MessageEvent<FileMsg | RunMsg>) => void) | null; postMessage: (m: unknown) => void };
const files = new Map<number, { file: PollsFile; baselines: Record<2020 | 2024, Baseline> }>();
let queue: RunMsg[] = [];
let scheduled = false;

function drain() {
  scheduled = false;
  const latest = queue[queue.length - 1];
  for (const m of queue.slice(0, -1)) ctx.postMessage({ id: m.id, superseded: true });
  queue = [];
  if (!latest) return;
  const f = files.get(latest.fileId);
  if (!f) {
    ctx.postMessage({ id: latest.id, error: "The poll file was not sent to the worker." });
    return;
  }
  try {
    const t0 = performance.now();
    const fc = forecast(f.file, f.baselines, latest.scenario, new Date(latest.asOf), latest.opts as Parameters<typeof forecast>[4]);
    ctx.postMessage({ id: latest.id, fc, ms: performance.now() - t0 });
  } catch (e) {
    ctx.postMessage({ id: latest.id, error: e instanceof Error ? e.message : String(e) });
  }
}

ctx.onmessage = (e) => {
  const m = e.data;
  if (m.type === "file") {
    // Keep only the newest file (a refreshed poll file replaces the old one).
    files.clear();
    files.set(m.fileId, { file: m.file, baselines: m.baselines });
    return;
  }
  if (m.type === "run") {
    queue.push(m);
    if (!scheduled) {
      scheduled = true;
      setTimeout(drain, 0);
    }
  }
};
