// Loads the baseline live file (public/live/2026.json, built by scripts/fetch-live-2026.mjs) and then
// polls Open America's official state feeds directly from the browser until the count is final.
import { mergeLive, normalizeOpenAmerica, type LiveFile, type OaPayload } from "./live";

type Listener = () => void;

export type LiveStatus = {
  file: LiveFile | null;
  loading: boolean;
  error: string | null;
  lastPoll: string | null;
  polling: boolean;
};

let status: LiveStatus = { file: null, loading: true, error: null, lastPoll: null, polling: false };
const listeners = new Set<Listener>();
let started = false;
let timer: number | null = null;
/** The file as built by the fetch script; every poll is merged onto this, never onto a previous merge. */
let baseline: LiveFile | null = null;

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

const OA = "https://openamerica.io/elections/results.json?year=2026&office=";

const MIN = 60_000;
const FAST = MIN; // while counting
const SLOW = 10 * MIN; // final, quiet, or after errors
const MAX_BACKOFF = 10 * MIN;
const QUIET_AFTER = 3 * 60 * MIN; // live=false and as_of unchanged this long -> poll slowly

/** Backoff state: while Date.now() < backoffUntil nothing (not even a tab coming back) polls early. */
let backoffMs = 0;
let backoffUntil = 0;
/** When the current as_of was first seen (for "unchanged for 3 hours"). */
let lastAsOf: string | null | undefined = undefined;
let asOfSeenAt = 0;

type Fetched = { data: OaPayload | null; status: number; retryAfterMs: number };

function retryAfterMs(h: string | null): number {
  if (!h) return 0;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_BACKOFF) : 0;
}

/** AbortSignal.timeout where available (Safari 16+, Chrome 103+); an AbortController fallback elsewhere. */
function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  if (typeof AbortController === "undefined") return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function get(office: string): Promise<Fetched> {
  try {
    // A stalled request must not freeze the polling chain.
    const r = await fetch(`${OA}${office}`, { headers: { Accept: "application/json" }, signal: timeoutSignal(20_000) });
    if (!r.ok) return { data: null, status: r.status, retryAfterMs: retryAfterMs(r.headers.get("Retry-After")) };
    return { data: (await r.json()) as OaPayload, status: r.status, retryAfterMs: 0 };
  } catch {
    return { data: null, status: 0, retryAfterMs: 0 }; // network error, CORS, bad JSON
  }
}

type PollResult = { meta: NonNullable<LiveFile["openamerica"]> | null; throttled: boolean; retryAfterMs: number };

/** One poll at a time; when the last poll started (for the tab-return minimum interval). */
let inFlight = false;
let lastPollAt = 0;

async function pollOpenAmerica(): Promise<PollResult> {
  inFlight = true;
  lastPollAt = Date.now();
  try {
    return await pollOnce();
  } finally {
    inFlight = false;
  }
}

async function pollOnce(): Promise<PollResult> {
  // Note: Retry-After is not a CORS-safelisted header, so cross-origin it is read only if Open America exposes it;
  // the doubling backoff applies either way.
  const results = await Promise.all([get("Senate"), get("House"), get("Governor")]);
  const throttled = results.some((r) => r.status === 429 || r.status >= 500);
  const retry = Math.max(0, ...results.map((r) => r.retryAfterMs));
  const [sen, hse, gov] = results.map((r) => r.data);
  if (!sen && !hse) {
    emit({ error: "Open America unavailable", lastPoll: new Date().toISOString() });
    return { meta: null, throttled, retryAfterMs: retry };
  }
  const meta = {
    asOf: [sen?.as_of, hse?.as_of].filter((x): x is string => Boolean(x)).sort().pop() ?? null,
    live: Boolean(sen?.live || hse?.live),
    stale: Boolean(sen?.stale || hse?.stale),
    final: Boolean((sen ? sen.final : true) && (hse ? hse.final : true)),
  };
  const base: LiveFile = baseline ?? status.file ?? { year: 2026, generatedAt: new Date().toISOString(), openamerica: null, wikipedia: null, states: {} };
  const merged = mergeLive(base, normalizeOpenAmerica(sen, hse, gov), meta);
  emit({ file: merged, lastPoll: new Date().toISOString(), error: null, polling: true });
  return { meta, throttled, retryAfterMs: retry };
}

/** Delay until the next poll, updating the backoff state. */
function nextDelay(r: PollResult): number {
  if (r.throttled || !r.meta) {
    // 429/5xx or nothing usable: back off, doubling up to 10 minutes, at least what Retry-After asks.
    backoffMs = Math.min(Math.max(backoffMs ? backoffMs * 2 : FAST, r.retryAfterMs), MAX_BACKOFF);
    backoffUntil = Date.now() + backoffMs;
    return backoffMs;
  }
  backoffMs = 0;
  backoffUntil = 0;
  const m = r.meta;
  if (m.final) return SLOW;
  if (m.asOf !== lastAsOf) {
    lastAsOf = m.asOf;
    asOfSeenAt = Date.now();
  }
  // Quiet: not live and the feed's as_of has not moved for 3 hours (by its own timestamp or since we first saw it).
  const stamped = m.asOf ? Date.parse(m.asOf) : NaN;
  const unchangedFor = Date.now() - Math.min(asOfSeenAt, Number.isFinite(stamped) ? stamped : asOfSeenAt);
  if (!m.live && unchangedFor >= QUIET_AFTER) return SLOW;
  return FAST;
}

function schedule(delayMs: number) {
  if (timer != null) window.clearTimeout(timer);
  timer = window.setTimeout(async () => {
    timer = null;
    schedule(nextDelay(await pollOpenAmerica()));
  }, delayMs);
}

/** Start once per page. Safe to call repeatedly. */
export function startLive() {
  if (started) return;
  started = true;
  (async () => {
    try {
      const res = await fetch("./live/2026.json", { cache: "no-cache" });
      if (res.ok) {
        baseline = (await res.json()) as LiveFile;
        emit({ file: baseline, loading: false });
      } else emit({ loading: false });
    } catch {
      emit({ loading: false });
    }
    const r = await pollOpenAmerica();
    emit({ loading: false });
    schedule(nextDelay(r));
  })();
  document.addEventListener("visibilitychange", () => {
    // Refresh soon when the tab comes back, unless the count is final or a backoff is in force.
    if (document.visibilityState !== "visible" || !status.file || status.file.openamerica?.final) return;
    if (Date.now() < backoffUntil || inFlight) return;
    // At most one early poll per FAST interval, however often the tab is switched.
    if (Date.now() - lastPollAt < FAST) return;
    schedule(1_000);
  });
}
