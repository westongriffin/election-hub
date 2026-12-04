import { useEffect, useState } from "react";
import { fetchJson, peekData, type Loaded } from "../fetchData";

/**
 * Load several data files (cached by fetchJson) with at most `limit` requests at a time. Returns what has settled so far
 * and how many are still pending. Pass null to load nothing.
 */
export function useFiles<T>(
  paths: string[] | null,
  check?: (d: unknown) => string | null,
  limit = 4,
): { got: Record<string, Loaded<T>>; pending: number; retry: () => void } {
  const key = paths ? paths.join("|") : null;
  const initial = (): Record<string, Loaded<T>> => {
    const out: Record<string, Loaded<T>> = {};
    for (const p of paths ?? []) {
      const hit = peekData<T>(p);
      if (hit) out[p] = hit;
    }
    return out;
  };
  const [state, setState] = useState<{
    key: string | null;
    got: Record<string, Loaded<T>>;
  }>(() => ({ key, got: initial() }));
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!paths || key == null) return;
    let alive = true;
    const got: Record<string, Loaded<T>> = { ...initial() };
    setState({ key, got: { ...got } });
    const queue = paths.filter((p) => !got[p] || got[p].status === "error");
    let i = 0;
    let timer = 0;
    const flush = () => {
      timer = 0;
      if (alive) setState({ key, got: { ...got } });
    };
    const worker = async () => {
      while (i < queue.length && alive) {
        const p = queue[i++];
        got[p] = await fetchJson<T>(p, check ? { check } : {});
        // Batch re-renders while many small files arrive.
        if (!timer) timer = window.setTimeout(flush, 60);
      }
    };
    void Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker)).then(() => {
      clearTimeout(timer);
      flush();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // paths are identified by key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  const got = state.key === key ? state.got : initial();
  const pending = (paths ?? []).filter((p) => !got[p]).length;
  return { got, pending, retry: () => setNonce((n) => n + 1) };
}
