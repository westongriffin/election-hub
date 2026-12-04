// Loading many per-state data files at once (office, year and balance pages), with progress, and the local-results
// index (data/local/index.json), which src/lib/fetchData.ts has no loader for.
import { useEffect, useRef, useState } from "react";
import { STATE_TABLE } from "../route";
import {
  forgetData,
  loadLocal,
  loadRaces,
  loadStatewide,
  peekData,
  type Loaded,
} from "../fetchData";
import type { LocalIndex, StateRaces } from "../datafiles";

/** The 50 states and D.C. */
export const STATES: string[] = STATE_TABLE.map(([c]) => c);

/** Offices kept in data/races/XX.json (every other office is in data/statewide/XX.json; governors elected in odd years too). */
export const RACE_FILE_OFFICES = new Set([
  "president",
  "senate",
  "house",
  "governor",
]);

export type FileReq<T> = { path: string; load: () => Promise<Loaded<T>> };

export const racesReq = (st: string): FileReq<StateRaces> => ({
  path: `data/races/${st}.json`,
  load: () => loadRaces(st),
});
export const statewideReq = (st: string): FileReq<StateRaces> => ({
  path: `data/statewide/${st}.json`,
  load: () => loadStatewide(st),
});
export const localReq = (year: number, st: string): FileReq<StateRaces> => ({
  path: `data/local/${year}/${st}.json`,
  load: () => loadLocal(year, st),
});

export type Many<T> = {
  /** Files settled (ok, missing or failed). */
  done: number;
  total: number;
  finished: boolean;
  /** Loaded files by path. */
  ok: Map<string, T>;
  missing: string[];
  failed: { path: string; message: string }[];
  /** Load the failed files again. */
  retry: () => void;
};

const CONCURRENCY = 8;

function settledNow<T>(reqs: FileReq<T>[]) {
  const ok = new Map<string, T>();
  const missing: string[] = [];
  let done = 0;
  for (const r of reqs) {
    const hit = peekData<T>(r.path);
    if (!hit) continue;
    done += 1;
    if (hit.status === "ok") ok.set(r.path, hit.data);
    else missing.push(r.path);
  }
  return { ok, missing, done };
}

/**
 * Load a set of data files with a few requests in flight at a time. Files already loaded this session render at once.
 * The returned maps change identity only when a file settles, so callers can memoise on them. `key` identifies the set.
 */
export function useMany<T>(reqs: FileReq<T>[], key: string): Many<T> {
  const reqsRef = useRef(reqs);
  reqsRef.current = reqs;
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState(() => {
    const s = settledNow(reqs);
    return { key, ...s, failed: [] as { path: string; message: string }[] };
  });

  useEffect(() => {
    const list = reqsRef.current;
    const first = settledNow(list);
    let alive = true;
    const ok = new Map(first.ok);
    const missing = [...first.missing];
    const failed: { path: string; message: string }[] = [];
    let done = first.done;
    setState({ key, ok: new Map(ok), missing: [...missing], failed: [], done });
    const queue = list.filter((r) => !peekData(r.path));
    let timer = 0;
    // Batch re-renders: many small files settle within a few milliseconds of each other.
    const flush = () => {
      timer = 0;
      if (alive)
        setState({
          key,
          ok: new Map(ok),
          missing: [...missing],
          failed: [...failed],
          done,
        });
    };
    const schedule = (now: boolean) => {
      if (now) {
        if (timer) clearTimeout(timer);
        flush();
      } else if (!timer) timer = window.setTimeout(flush, 120);
    };
    const worker = async () => {
      while (alive && queue.length) {
        const r = queue.shift()!;
        const res = await r.load();
        if (!alive) return;
        done += 1;
        if (res.status === "ok") ok.set(r.path, res.data);
        else if (res.status === "missing") missing.push(r.path);
        else failed.push({ path: r.path, message: res.message });
        schedule(done === list.length);
      }
    };
    for (let i = 0; i < Math.min(CONCURRENCY, queue.length); i++) void worker();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [key, nonce]);

  const s = state.key === key ? state : { ...settledNow(reqs), failed: [] };
  return {
    done: s.done,
    total: reqs.length,
    finished: s.done >= reqs.length,
    ok: s.ok,
    missing: s.missing,
    failed: s.failed,
    retry: () => {
      for (const f of s.failed) forgetData(f.path);
      setNonce((n) => n + 1);
    },
  };
}

// ---------------------------------------------------------------------------
// Local results index (data/local/index.json, written by scripts/fetch-local.mjs)
// ---------------------------------------------------------------------------

export type { LocalIndex } from "../datafiles";
export { LOCAL_INDEX_PATH, loadLocalIndex } from "../fetchData";

/** How local coverage stands for one state and year, in words. */
export function localCoverage(
  idx: LocalIndex | null,
  year: number,
  st: string,
): { races: number; text: string } {
  const y = String(year);
  if (!idx) return { races: 0, text: "Local coverage unknown" };
  if (year % 2 === 1 || year < 2016)
    return {
      races: 0,
      text: "Not covered (local data starts in 2016, even years only)",
    };
  const n = idx.local[y]?.[st]?.races ?? 0;
  if (n > 0)
    return { races: n, text: `${n.toLocaleString("en-US")} local contests` };
  if (idx.notPublished?.[y]?.includes(st))
    return {
      races: 0,
      // Only the current cycle can still be on its way; for past years the release simply has no file.
      text: year >= 2026 ? "Not yet published by MEDSL" : "No local file in MEDSL's release",
    };
  if (idx.noLocalRows?.[y]?.includes(st))
    return { races: 0, text: "No local contests in the source" };
  if (!idx.local[y]) return { races: 0, text: "Not covered this year" };
  return { races: 0, text: "No local contests in the source" };
}
