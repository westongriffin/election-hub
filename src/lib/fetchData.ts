// Typed, cached loaders for the runtime data files under public/data/ (contract: src/lib/datafiles.ts).
// Each loader resolves (never rejects) to a Loaded<T>:
//   { status: "ok", data }       the file loaded and parsed
//   { status: "missing" }        HTTP 404/410, or the dev server's HTML fallback: the data has not been built yet
//   { status: "error", message } network failure, no answer (20 s to the first byte, or 20 s without any new byte while
//                                the body downloads), 5xx or invalid JSON; retried once unless the body was arriving
// A slow download that keeps receiving bytes is never cut off. At most a few files download at once (fewer on 2G/3G
// connections), so a page that asks for many files does not starve each of them of bandwidth.
// Results are cached per path for the session ("error" is not cached, so a later call retries).
// In components use useData(loader, key), e.g. useData(() => loadRaces(st), `races/${st}`).

import { useEffect, useState } from "react";
import type {
  ApprovalFile,
  Baselines2028,
  CountyGeo,
  CountyResults,
  CountyStateFile,
  DataIndex,
  Downballot2028,
  ForecastHistory,
  LocalIndex,
  LocalRenamed,
  MarketsFile,
  OfficeDef,
  PeopleBioguide,
  PeopleFile,
  PeopleIndexFile,
  PeopleShard,
  Person,
  Primaries2028,
  SearchIndex,
  StateRaces,
} from "./datafiles";
import { personShard } from "./datafiles.ts";
import type { PollsFile } from "./forecast/types";
import { nameSlug, personLabel, rememberNames } from "./links.ts";

export type Loaded<T> =
  | { status: "ok"; data: T; url: string }
  | { status: "missing"; url: string; message: string }
  | { status: "error"; url: string; message: string };

export type DataState<T> = { status: "idle" } | { status: "loading" } | Loaded<T>;

/** Longest wait for the server to answer, and longest wait between two chunks of a body that is downloading. */
const TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 800;

/** Absolute URL of a site-relative data path ("data/races/PA.json"). The document always sits at the site root (hash routing). */
export function dataUrl(path: string): string {
  const p = path.replace(/^\.?\//, "");
  if (typeof document === "undefined") return p;
  return new URL(p, document.baseURI).href;
}

type Attempt<T> = Loaded<T> & { retry?: boolean };

/**
 * Read a response body as text, failing only when no byte arrives for `idleMs` (a slow but steady download always
 * finishes). `onProgress` is told when the first byte arrives.
 */
async function readBody(res: Response, ctrl: AbortController, idleMs: number, onProgress: () => void): Promise<string> {
  const body = res.body;
  if (!body || typeof body.getReader !== "function" || typeof TextDecoder === "undefined") {
    // No streaming body (old browsers): no progress to watch, so a generous overall limit instead.
    const t = setTimeout(() => ctrl.abort(), idleMs * 6);
    try {
      return await res.text();
    } finally {
      clearTimeout(t);
    }
  }
  const reader = body.getReader();
  const dec = new TextDecoder();
  let text = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stalled = false;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      ctrl.abort();
      // Also end the pending read where aborting the request does not reach the body stream.
      void reader.cancel().catch(() => {});
    }, idleMs);
  };
  try {
    arm();
    for (;;) {
      const { done, value } = await reader.read();
      if (stalled) throw new DOMException("The download stalled.", "AbortError");
      if (done) break;
      if (value && value.length) {
        onProgress();
        arm();
        text += dec.decode(value, { stream: true });
      }
    }
    text += dec.decode();
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function attempt<T>(url: string, cache: RequestCache): Promise<Attempt<T>> {
  const ctrl = new AbortController();
  // Until the headers arrive; then readBody's idle timer takes over.
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let progressed = false;
  try {
    const res = await fetch(url, { cache, signal: ctrl.signal });
    clearTimeout(timer);
    timer = undefined;
    if (res.status === 404 || res.status === 410) return { status: "missing", url, message: "This data has not been published yet." };
    if (!res.ok) return { status: "error", url, message: `The server answered HTTP ${res.status}.`, retry: res.status >= 500 || res.status === 429 };
    const text = await readBody(res, ctrl, TIMEOUT_MS, () => {
      progressed = true;
    });
    // The Vite dev server (and some hosts) answer unknown paths with the HTML page instead of a 404.
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("text/html") || /^\s*</.test(text)) return { status: "missing", url, message: "This data has not been published yet." };
    try {
      return { status: "ok", url, data: JSON.parse(text) as T };
    } catch {
      return { status: "error", url, message: "The file is not valid JSON." };
    }
  } catch (e) {
    const aborted = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    // A download that stalled after part of the file arrived is not started over (the same link would stall again).
    return {
      status: "error",
      url,
      message: aborted ? (progressed ? `The download stopped for ${TIMEOUT_MS / 1000} seconds.` : `No answer after ${TIMEOUT_MS / 1000} seconds.`) : "The network request failed.",
      retry: !progressed,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// How many files download at once: 6, or 3 on a slow connection (Network Information API, where the browser has it).
// ---------------------------------------------------------------------------

type NetInfo = { effectiveType?: string; saveData?: boolean };
function maxConcurrent(): number {
  const c = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: NetInfo }).connection : undefined;
  if (c && (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType ?? ""))) return 3;
  return 6;
}
let active = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= maxConcurrent()) await new Promise<void>((ok) => waiting.push(ok));
  active += 1;
  try {
    return await run();
  } finally {
    active -= 1;
    const next = waiting.shift();
    if (next) next();
  }
}

const inflight = new Map<string, Promise<Loaded<unknown>>>();
const settled = new Map<string, Loaded<unknown>>();

export type FetchOptions = {
  /** "no-cache" revalidates with the server (files rebuilt daily); default lets the browser cache apply. */
  cache?: RequestCache;
  /** Shape check: return an error message when the parsed JSON is not what the page expects. */
  check?: (data: unknown) => string | null;
};

/** Fetch and parse one data file, with timeout, one retry and session caching. Never rejects. */
export function fetchJson<T>(path: string, opts: FetchOptions = {}): Promise<Loaded<T>> {
  const hit = settled.get(path);
  if (hit) return Promise.resolve(hit as Loaded<T>);
  const running = inflight.get(path);
  if (running) return running as Promise<Loaded<T>>;
  const url = dataUrl(path);
  const p = (async (): Promise<Loaded<T>> => {
    let r = await withSlot(() => attempt<T>(url, opts.cache ?? "default"));
    if (r.status === "error" && r.retry) {
      await new Promise((ok) => setTimeout(ok, RETRY_DELAY_MS));
      r = await withSlot(() => attempt<T>(url, opts.cache ?? "default"));
    }
    let out: Loaded<T> = r.status === "ok" ? { status: "ok", url, data: r.data } : { status: r.status, url, message: r.message };
    if (out.status === "ok" && opts.check) {
      const bad = opts.check(out.data);
      if (bad) out = { status: "error", url, message: bad };
    }
    inflight.delete(path);
    if (out.status !== "error") settled.set(path, out);
    return out;
  })();
  inflight.set(path, p);
  return p;
}

/** The cached result for a path, if it has already loaded (for instant renders). */
export function peekData<T>(path: string): Loaded<T> | undefined {
  return settled.get(path) as Loaded<T> | undefined;
}

/** Forget cached results (all, or paths starting with a prefix) so the next load refetches. */
export function forgetData(prefix?: string): void {
  for (const k of [...settled.keys()]) if (!prefix || k.startsWith(prefix)) settled.delete(k);
  for (const k of [...hookResults.keys()]) if (!prefix || k.startsWith(prefix)) hookResults.delete(k);
}

const has = (k: string) => (d: unknown) => (d && typeof d === "object" && k in (d as object) ? null : `The file is not in the expected format (no "${k}").`);
const isArray = (d: unknown) => (Array.isArray(d) ? null : "The file is not in the expected format (expected a list).");
const code = (s: string) => s.toUpperCase();

// ---------------------------------------------------------------------------
// Loaders, one per file in src/lib/datafiles.ts
// ---------------------------------------------------------------------------

export const loadIndex = () => fetchJson<DataIndex>("data/index.json", { cache: "no-cache", check: has("races") });
export const loadOffices = () => fetchJson<OfficeDef[]>("data/offices.json", { check: isArray });
/** Every federal and governor contest in a state (all candidates), 1976-2026. */
export const loadRaces = (state: string) => fetchJson<StateRaces>(`data/races/${code(state)}.json`, { check: has("races") });
/** Every other statewide contest in a state. */
export const loadStatewide = (state: string) => fetchJson<StateRaces>(`data/statewide/${code(state)}.json`, { check: has("races") });
/** Local contests on the November ballot. */
/** data/local/index.json: local coverage by year and state (the local, year, office and source pages). */
export const LOCAL_INDEX_PATH = "data/local/index.json";
export const loadLocalIndex = () => fetchJson<LocalIndex>(LOCAL_INDEX_PATH, { cache: "no-cache", check: has("local") });
export const loadLocal = (year: number, state: string) => fetchJson<StateRaces>(`data/local/${year}/${code(state)}.json`, { check: has("races") });
/** data/local/YYYY/XX-renamed.json: local race ids an earlier build published -> the current id ("missing" when none changed). */
export const loadLocalRenamed = (year: number, state: string) => fetchJson<LocalRenamed>(`data/local/${year}/${code(state)}-renamed.json`, { check: has("renamed") });
/** data/years/YYYY.json: every federal and statewide contest of one year in every state (the year page), plus the
 *  earlier general elections of the same offices (8 years back, slimmed) for party flips. */
export const loadYear = (year: number) => fetchJson<StateRaces>(`data/years/${Math.trunc(year)}.json`, { check: has("races") });
/** data/office/<slug>.json: every contest of one office in every state and year (national office pages). Not for the House. */
export const officePath = (office: string) => `data/office/${office.replace(/[^a-z0-9_-]/gi, "")}.json`;
export const loadOffice = (office: string) => fetchJson<StateRaces>(officePath(office), { check: has("races") });
/** data/office/house-YYYY.json: one year's House contests in every state, plus 8 earlier years' winners (party flips). */
export const houseYearPath = (year: number) => `data/office/house-${Math.trunc(year)}.json`;
export const loadHouseYear = (year: number) => fetchJson<StateRaces>(houseYearPath(year), { check: has("races") });
// Display names seen in loaded files, so titles and breadcrumbs built from a slug use the real name (slugLabel).
const named = new WeakSet<object>();
function remember<T>(r: Loaded<T>, pairs: (data: T) => Iterable<readonly [string, string]>): Loaded<T> {
  if (r.status === "ok" && r.data && typeof r.data === "object" && !named.has(r.data)) {
    named.add(r.data);
    try {
      rememberNames(pairs(r.data));
    } catch {
      /* a malformed row only costs the nicer label */
    }
  }
  return r;
}

const personNames = (list: Person[] | undefined) =>
  (Array.isArray(list) ? list : []).filter((p) => p && p.id && p.name).map((p) => [p.id, personLabel(p.id, p.name)] as const);

/**
 * The whole people list (data/people.json, several MB). Pages do not need it: use loadPersonFile (one person) or
 * loadPeopleNamed (by name), which read the small shards under data/people/.
 */
export const loadPeople = () => fetchJson<PeopleFile>("data/people.json", { check: has("people") }).then((r) => remember(r, (d) => personNames(d.people)));
/** data/people/index.json: shard list and redirects. */
export const loadPeopleIndex = () => fetchJson<PeopleIndexFile>("data/people/index.json", { check: has("shards") });
/** data/people/<shard>.json: the people whose id starts with the shard's two characters (personShard). */
export const loadPeopleShard = (shard: string) =>
  /^[a-z0-9_]{2}$/.test(shard)
    ? fetchJson<PeopleShard>(`data/people/${shard}.json`, { check: has("people") }).then((r) => remember(r, (d) => personNames(d.people)))
    : Promise.resolve<Loaded<PeopleShard>>({ status: "missing", url: shard, message: "No such person." });
/** data/people/bioguide.json: Bioguide id -> person id. */
export const loadPeopleBioguide = () => fetchJson<PeopleBioguide>("data/people/bioguide.json", { check: has("bioguide") });

/** A PeopleFile made of the given shards (a shard that does not exist adds nobody). */
async function peopleFromShards(shards: string[], redirects: Record<string, string> | undefined, generatedAt: string, url: string): Promise<Loaded<PeopleFile>> {
  const loaded = await Promise.all([...new Set(shards)].map(loadPeopleShard));
  const bad = loaded.find((r) => r.status === "error");
  if (bad) return bad as Loaded<PeopleFile>;
  const people: Person[] = [];
  for (const r of loaded) if (r.status === "ok") people.push(...r.data.people);
  return { status: "ok", url, data: { generatedAt, people, redirects } };
}

const personFiles = new Map<string, Promise<Loaded<PeopleFile>>>();
/**
 * The candidate page's people list: a PeopleFile holding the person behind a slug (and, for an old slug, the person it
 * redirects to), or behind a Bioguide id, plus everyone else in the same shard (for "Did you mean"). About 1-60 KB
 * instead of the whole people.json. Falls back to people.json where the shards have not been published.
 */
export function loadPersonFile(slug: string, bioguide: string | null = null): Promise<Loaded<PeopleFile>> {
  const key = bioguide ? `bioguide:${bioguide.toUpperCase()}` : `slug:${slug}`;
  const hit = personFiles.get(key);
  if (hit) return hit;
  const p = (async (): Promise<Loaded<PeopleFile>> => {
    const idx = await loadPeopleIndex();
    if (idx.status === "missing") return loadPeople();
    if (idx.status === "error") return idx;
    const redirects = idx.data.redirects ?? {};
    let ids: string[];
    if (bioguide) {
      const bg = await loadPeopleBioguide();
      if (bg.status === "error") return bg;
      const id = bg.status === "ok" ? bg.data.bioguide?.[bioguide.toUpperCase()] : undefined;
      ids = id ? [id] : [];
    } else {
      ids = [slug];
      let cur = slug;
      for (let i = 0; i < 5 && redirects[cur]; i++) ids.push((cur = redirects[cur]));
    }
    return peopleFromShards(ids.map(personShard), redirects, idx.data.generatedAt, idx.url);
  })();
  personFiles.set(key, p);
  // An error is not kept, so a retry loads again (fetchJson does not cache errors either).
  void p.then((r) => {
    if (r.status === "error") personFiles.delete(key);
  });
  return p;
}

/** "Ronald D. (Ron) DeSantis" -> ["ronald-d-ron-desantis", "ron-desantis", "ronald-desantis"]: the slugs a person id may start with. */
function nameSlugs(name: string): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const x = nameSlug(s);
    if (x) out.add(x);
  };
  add(name);
  const words = name.replace(/\([^)]*\)|"[^"]*"/g, " ").split(/\s+/).filter(Boolean);
  const nick = /\(([^)]+)\)|"([^"]+)"/.exec(name);
  const last = words[words.length - 1];
  if (nick && last) add(`${nick[1] ?? nick[2]} ${last}`);
  if (words.length > 1) add(`${words[0]} ${last}`);
  return [...out];
}

/**
 * People whose id could belong to any of these names (the shards of the name's slug variants), as a PeopleFile, for
 * matching a name to a person (the 2028 candidate page). Falls back to people.json where the shards are not published.
 */
export function loadPeopleNamed(names: string[]): Promise<Loaded<PeopleFile>> {
  const key = `named:${names.join("|")}`;
  const hit = personFiles.get(key);
  if (hit) return hit;
  const p = (async (): Promise<Loaded<PeopleFile>> => {
    const idx = await loadPeopleIndex();
    if (idx.status === "missing") return loadPeople();
    if (idx.status === "error") return idx;
    const have = new Set(idx.data.shards ?? []);
    const shards = names.flatMap(nameSlugs).map(personShard).filter((k) => !have.size || have.has(k));
    return peopleFromShards(shards, idx.data.redirects, idx.data.generatedAt, idx.url);
  })();
  personFiles.set(key, p);
  void p.then((r) => {
    if (r.status === "error") personFiles.delete(key);
  });
  return p;
}
export const loadSearch = () => fetchJson<SearchIndex>("data/search.json", { check: has("rows") });
/** A further search file listed in search.json "more" (e.g. data/search-local.json). Only site-relative data/*.json paths. */
export const loadSearchMore = (path: string) =>
  /^data\/[a-z0-9][a-z0-9/_-]*\.json$/.test(path) && !path.includes("..")
    ? fetchJson<SearchIndex>(path, { check: has("rows") })
    : Promise.resolve<Loaded<SearchIndex>>({ status: "error", url: path, message: "Not a data file path." });
/** Every county in the country for one office and year (the national county map). For one state use loadCountyInState. */
export const loadCounty = (office: CountyResults["office"] | string, year: number) => fetchJson<CountyResults>(`data/county/${office}-${year}.json`, { check: has("rows") });
const stateCode = (st: string) => (/^[A-Za-z]{2}$/.test(st) ? code(st) : "XX");
/** Path of data/county/by-state/<office>/XX.json (use as the useData key). */
export const countyStatePath = (office: string, state: string) => `data/county/by-state/${office}/${stateCode(state)}.json`;
/** Every year of one office in one state (data/county/by-state/<office>/XX.json). */
export const loadCountyState = (office: CountyResults["office"] | string, state: string) =>
  /^[a-z_]+$/.test(office)
    ? fetchJson<CountyStateFile>(countyStatePath(office, state), { check: has("years") })
    : Promise.resolve<Loaded<CountyStateFile>>({ status: "missing", url: office, message: "No county results for this office." });

const countyViews = new WeakMap<CountyStateFile, Map<number, CountyResults>>();
/**
 * One year of a per-state county file in the shape of the national file (CountyResults), holding only that state's
 * counties, notes and sources; null when the state has no county rows that year.
 */
export function countyYearOf(file: CountyStateFile, year: number): CountyResults | null {
  let m = countyViews.get(file);
  if (!m) countyViews.set(file, (m = new Map()));
  const hit = m.get(year);
  if (hit) return hit;
  const y = file.years?.[String(year)];
  if (!y) return null;
  const out: CountyResults = { office: file.office, year, src: y.src, rows: y.rows ?? {} };
  if (y.url) out.url = y.url;
  if (y.note) out.note = y.note;
  if (y.generatedAt) out.generatedAt = y.generatedAt;
  if (y.meta) out.states = { [file.state]: y.meta };
  if (y.specialRows) out.specialRows = y.specialRows;
  if (y.unassigned) out.unassigned = { [file.state]: y.unassigned };
  m.set(year, out);
  return out;
}

/**
 * County results of one office and year for one state, shaped like the national file (CountyResults, only that state's
 * counties): one small per-state file shared by every year, instead of the national file (all ~3,150 counties). Falls
 * back to the national file when the per-state file is not published or has no entry for the year.
 */
export async function loadCountyInState(office: CountyResults["office"] | string, year: number, state: string): Promise<Loaded<CountyResults>> {
  const r = await loadCountyState(office, state);
  if (r.status === "error") return r;
  if (r.status === "ok") {
    const y = countyYearOf(r.data, year);
    if (y) return { status: "ok", url: r.url, data: y };
  }
  return loadCounty(office, year);
}
/** County outlines: scope "US" for the national file, else a state code. */
export const loadGeo = (scope: string) =>
  fetchJson<CountyGeo>(code(scope) === "US" ? "data/geo/counties-us.json" : `data/geo/counties-${code(scope)}.json`, { check: has("counties") });
export const loadBaselines2028 = () => fetchJson<Baselines2028>("data/baselines-2028.json", { check: has("president") });
export const loadForecastHistory = () => fetchJson<ForecastHistory>("data/forecast-history.json", { cache: "no-cache", check: has("snapshots") });
export const loadApproval = () => fetchJson<ApprovalFile>("data/approval.json", { cache: "no-cache", check: has("series") });
export const loadMarkets = () => fetchJson<MarketsFile>("data/markets.json", { cache: "no-cache", check: has("markets") });
export const loadPrimaries2028 = () => fetchJson<Primaries2028>("data/primaries-2028.json", { cache: "no-cache", check: has("D") });
export const loadDownballot2028 = () => fetchJson<Downballot2028>("data/downballot-2028.json", { cache: "no-cache", check: has("senate") });
/** The 2028 poll file (written by scripts/fetch-polls-2028.mjs). The main forecast page loads it itself. */
export const loadPolls2028 = () =>
  fetchJson<PollsFile>("data/polls-2028.json", { cache: "no-cache", check: has("matchups") }).then((r) =>
    remember(r, (f) => {
      const names = new Set<string>();
      for (const m of f.matchups ?? []) for (const c of m.candidates ?? []) if (c?.name) names.add(c.name);
      const cands = (f as { candidates?: Record<string, { name?: string }[]> }).candidates ?? {};
      for (const list of Object.values(cands)) for (const c of list ?? []) if (c?.name) names.add(c.name);
      return [...names].map((n) => [nameSlug(n), n] as const);
    }),
  );

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

const hookResults = new Map<string, Loaded<unknown>>();
const IDLE: DataState<never> = { status: "idle" };
const LOADING: DataState<never> = { status: "loading" };

export type UseData<T> = DataState<T> & { /** Drop the cached result for this key and load again. */ retry: () => void };

/**
 * Load data for a component. `key` identifies the request: use the file path ("data/races/PA.json"), so retry() can
 * clear the cached file too. Pass null to load nothing yet.
 * Returns idle / loading / ok / missing / error; already-loaded keys render at once without a loading flash.
 */
export function useData<T>(loader: () => Promise<Loaded<T>>, key: string | null): UseData<T> {
  const [state, setState] = useState<{ key: string | null; value: DataState<T> }>(() => ({
    key,
    value: key == null ? IDLE : ((hookResults.get(key) as Loaded<T> | undefined) ?? LOADING),
  }));
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (key == null) return;
    const hit = hookResults.get(key) as Loaded<T> | undefined;
    if (hit) {
      setState((s) => (s.key === key && s.value === hit ? s : { key, value: hit }));
      return;
    }
    let alive = true;
    setState((s) => (s.key === key && s.value.status === "loading" ? s : { key, value: LOADING }));
    void loader().then((v) => {
      if (v.status !== "error") hookResults.set(key, v);
      if (alive) setState({ key, value: v });
    });
    return () => {
      alive = false;
    };
    // The loader is identified by key; a new closure for the same key must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce]);

  const value: DataState<T> = state.key === key ? state.value : key == null ? IDLE : ((hookResults.get(key) as Loaded<T> | undefined) ?? LOADING);
  const retry = () => {
    if (key == null) return;
    forgetData(key);
    setNonce((x) => x + 1);
  };
  return { ...value, retry } as UseData<T>;
}
