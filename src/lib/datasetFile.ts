// The certified history dataset (src/data/elections.json, written by scripts/build-data.mjs), fetched as JSON.
//
// It used to be imported into src/lib/data.ts, which made Vite emit it as a 2.1 MB JavaScript chunk: evaluated as an
// object literal, re-downloaded on every code deploy, and only requested after the page chunk that imports it had
// loaded. Now Vite copies it to dist/assets as a content-hashed .json file (cached until the data changes), the app
// starts the request as soon as the route is known (prefetchDataset in App.tsx, in parallel with the page chunk), and
// lib/data.ts awaits the same request at module top level, so every synchronous accessor there keeps working.
// This module is small and lives in the entry chunk; the JSON itself is never bundled.
import datasetUrl from "../data/elections.json?url";

let pending: Promise<unknown> | null = null;

async function fetchOnce(): Promise<unknown> {
  const res = await fetch(datasetUrl, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Election history data: HTTP ${res.status}`);
  return res.json();
}

/** The parsed dataset. One request per page load; transient failures are retried twice before giving up. */
export function loadDataset(): Promise<unknown> {
  if (!pending) {
    pending = (async () => {
      let last: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await fetchOnce();
        } catch (e) {
          last = e;
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }
      pending = null; // a later page visit may try again
      throw last instanceof Error ? last : new Error(String(last));
    })();
  }
  return pending;
}

/** Start the request without waiting (pages that read lib/data.ts call this from the router). */
export function prefetchDataset(): void {
  void loadDataset().catch(() => {
    /* reported by the page that awaits it */
  });
}
