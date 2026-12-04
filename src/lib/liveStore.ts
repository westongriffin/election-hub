// Loads the 2026 results file (public/live/2026.json), which scripts/fetch-live-2026.mjs rebuilds once a day at
// 7 a.m. Central from Open America's official state feeds and Wikipedia's race calls, until the count is final.
// The page reads that file once; it does not poll Open America from the browser.
import type { LiveFile } from "./live";

type Listener = () => void;

export type LiveStatus = {
  file: LiveFile | null;
  loading: boolean;
  error: string | null;
};

let status: LiveStatus = { file: null, loading: true, error: null };
const listeners = new Set<Listener>();
let started = false;

function emit(next: Partial<LiveStatus>) {
  status = { ...status, ...next };
  for (const l of listeners) l();
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function getSnapshot() {
  return status;
}

/** Load the file once per page. Safe to call repeatedly. */
export function startLive() {
  if (started) return;
  started = true;
  (async () => {
    try {
      const res = await fetch("./live/2026.json", { cache: "no-cache" });
      if (res.ok) emit({ file: (await res.json()) as LiveFile, loading: false });
      else emit({ loading: false, error: `HTTP ${res.status}` });
    } catch {
      emit({ loading: false, error: "the results file could not be loaded" });
    }
  })();
}

/** Try the file again after a failed load (the banner's "Try again" button). */
export function retryLive() {
  if (status.loading) return;
  started = false;
  emit({ loading: true, error: null });
  startLive();
}
