import { useCallback, useEffect, useMemo, useState } from "react";
import districtResults from "../data/district-results.json";
import { stateCycle, usCycle } from "../lib/data";
import { buildBaselines, decodeScenario, defaultMatchup, defaultScenario, encodeScenario, forecast, resolveMatchup } from "../lib/forecast/model";
import type { Baseline, DistrictResults, PollsFile, Scenario, UnitCode } from "../lib/forecast/types";
import { ELECTION_DAY } from "../lib/forecast/units";
import { forecastQuery, isForecastHash, replaceForecastQuery } from "../lib/route";
import { EvBar } from "../components/forecast/EvBar";
import { ForecastMap } from "../components/forecast/ForecastMap";
import { ScenarioPanel } from "../components/forecast/ScenarioPanel";
import { ProjectionTable } from "../components/forecast/ProjectionTable";
import { PollList } from "../components/forecast/PollList";
import { NominationCards } from "../components/forecast/NominationCards";
import { Methodology } from "../components/forecast/Methodology";
import { Candidates } from "../components/forecast/Candidates";
import { rampStyle } from "../components/forecast/colors";
import { fmtCheck, fmtDate, marginText, sidesOf, type Override } from "../components/forecast/shared";

const POLLS_URL = "./data/polls-2028.json";
const SIMS = 10_000;
/** Least time between two looks for a newer poll file when the tab is shown again. */
const MIN_GAP_MS = 60 * 60_000;

/** Date and hour of an instant in Central time. */
function central(d: Date): { date: string; hour: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** True when a 7 a.m. Central refresh has come due since the loaded file was checked (same rule as scripts/polls-due.mjs). */
function dailyRefreshDue(f: PollsFile, now: Date): boolean {
  const n = central(now);
  if (n.hour < 7) return false;
  const t = new Date(f.checkedAt ?? f.generatedAt);
  if (Number.isNaN(t.getTime())) return false;
  const c = central(t);
  return c.date < n.date || (c.date === n.date && c.hour < 7);
}
/** Identifies one refresh of the poll file. */
const stamp = (f: PollsFile) => `${f.checkedAt ?? ""}|${f.generatedAt}`;
/** A recompute slower than this switches the sliders to debounced commits. */
const SLOW_MS = 80;

let baselineCache: Record<2020 | 2024, Baseline> | null = null;
/** 2020 and 2024 two-party baselines from the certified returns, built once. */
function baselines(): Record<2020 | 2024, Baseline> {
  if (baselineCache) return baselineCache;
  const dr = (p: { D: number; R: number } | undefined | null) => (p ? { D: p.D, R: p.R } : null);
  const national = (y: 2020 | 2024) => dr(usCycle(y)?.president?.parties) ?? { D: 0, R: 0 };
  baselineCache = buildBaselines((abbr, year) => dr(stateCycle(abbr, year)?.president?.parties), { 2020: national(2020), 2024: national(2024) }, districtResults as DistrictResults);
  return baselineCache;
}

/**
 * The label of the matchup shown instead, when the link's m= names a pairing that is neither in the poll file nor
 * estimable from it (checked on the raw parameter, before decodeScenario falls back to the default); else null.
 */
function lostMatchupNote(query: string, file: PollsFile, asOf: Date): string | null {
  const m = new URLSearchParams(query).get("m");
  if (m == null || m === "" || file.matchups.some((x) => x.key === m) || resolveMatchup(file, m, asOf)) return null;
  return defaultMatchup(file, asOf)?.label ?? "a generic Democrat against a generic Republican";
}

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; file: PollsFile };

type Props = { isDark: boolean; onToggleTheme: () => void };

export function Forecast2028({ isDark, onToggleTheme }: Props) {
  const [asOf, setAsOf] = useState(() => new Date());
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [slow, setSlow] = useState(false);
  const [lostMatchup, setLostMatchup] = useState<string | null>(null);
  const file = load.status === "ok" ? load.file : null;

  useEffect(() => {
    document.title = "2028 Forecast · Election Hub";
  }, []);

  // Load the poll file once. The polls refresh daily at 7 a.m. Central, so a page left open looks for the new file
  // only when its tab is shown again after that day's refresh has come due (at most once an hour).
  useEffect(() => {
    let alive = true;
    let lastTry = 0;
    let current: PollsFile | null = null;
    const get = async (): Promise<PollsFile> => {
      const res = await fetch(POLLS_URL, { cache: "no-cache" });
      if (!res.ok) throw new Error(`The poll file could not be loaded (HTTP ${res.status}).`);
      let f: PollsFile;
      try {
        f = (await res.json()) as PollsFile;
      } catch {
        throw new Error("The poll file is missing or is not valid JSON.");
      }
      if (!f || !Array.isArray(f.matchups)) throw new Error("The poll file is not in the expected format.");
      return f;
    };
    const apply = (f: PollsFile) => {
      const now = new Date();
      const q = forecastQuery(window.location.hash);
      current = f;
      setAsOf(now);
      setLoad({ status: "ok", file: f });
      setLostMatchup(lostMatchupNote(q, f, now));
      setScenario(decodeScenario(q, f, now));
    };
    const check = async () => {
      if (Date.now() - lastTry < MIN_GAP_MS || !current || !dailyRefreshDue(current, new Date())) return;
      lastTry = Date.now();
      try {
        const f = await get();
        if (!alive || !current) return;
        if (stamp(f) !== stamp(current)) apply(f);
      } catch {
        // Keep showing the polls already loaded.
      }
    };
    (async () => {
      lastTry = Date.now();
      try {
        const f = await get();
        if (alive) apply(f);
      } catch (e) {
        if (alive) setLoad({ status: "error", message: e instanceof Error ? e.message : String(e) });
      }
    })();
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // A pasted or edited link: read the scenario from the hash again.
  useEffect(() => {
    if (!file) return;
    const onHash = () => {
      if (!isForecastHash(window.location.hash)) return;
      const q = forecastQuery(window.location.hash);
      setLostMatchup(lostMatchupNote(q, file, asOf));
      setScenario(decodeScenario(q, file, asOf));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [file, asOf]);

  // Keep the address shareable without adding history entries.
  useEffect(() => {
    if (file && scenario) replaceForecastQuery(encodeScenario(scenario, file, asOf));
  }, [file, scenario, asOf]);

  const result = useMemo(() => {
    if (!file || !scenario) return null;
    const t0 = performance.now();
    const fc = forecast(file, baselines(), scenario, asOf, { sims: SIMS });
    return { fc, ms: performance.now() - t0 };
  }, [file, scenario, asOf]);

  useEffect(() => {
    if (result && result.ms > SLOW_MS) setSlow(true);
  }, [result]);

  const setOverride = useCallback((code: UnitCode, o: Override | undefined) => setScenario((s) => (s ? { ...s, overrides: withOverride(s.overrides, code, o) } : s)), []);

  const fc = result?.fc ?? null;
  const sides = fc ? sidesOf(fc.matchup) : null;
  const unitsByCode = useMemo(() => (fc ? Object.fromEntries(fc.units.map((u) => [u.code, u])) : {}), [fc]);
  const ramp = rampStyle(isDark);

  return (
    <div className="app fc-page" style={ramp}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Election Hub
        </div>
        <nav className="crumbs" aria-label="Breadcrumb">
          <a className="fc-navlink" href="#/us">
            Past elections
          </a>
          <span aria-hidden="true">›</span>
          <strong>2028 forecast</strong>
        </nav>
        <div className="topbar-right">
          <button type="button" className="icon-btn" onClick={onToggleTheme} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} title="Toggle theme">
            {isDark ? "☀︎" : "☾"}
          </button>
        </div>
      </header>

      <div className="fc-title">
        <h1>
          2028 presidential forecast <span className="fc-badge">Early, hypothetical matchups</span>
        </h1>
        <p className="fc-caveat">
          Unofficial scenario tool, not a prediction: there are no nominees yet, and polls this early have a weak record. Win chances describe this
          model only.
        </p>
        <p className="muted small tabular">
          {file ? `Polls checked daily at 7 a.m. Central, last ${fmtCheck(file.checkedAt ?? file.generatedAt)} · ` : ""}
          {fc ? `${fc.daysToElection} days to Election Day, ${fmtDate(ELECTION_DAY)}` : `Election Day ${fmtDate(ELECTION_DAY)}`}
          {fc ? ` · ${fc.matchup.label}${fc.matchup.estimate ? " (estimated, not yet polled)" : ""}` : ""}
        </p>
      </div>

      {load.status === "loading" ? (
        <div className="card fc-state" role="status">
          Loading the latest 2028 polls…
        </div>
      ) : load.status === "error" ? (
        <div className="card fc-state fc-error" role="alert">
          <h2>The 2028 polls could not be loaded</h2>
          <p>{load.message}</p>
          <p className="muted small">
            The page reads <code>{POLLS_URL.slice(2)}</code>, which the data script writes. Try reloading, or go back to the{" "}
            <a href="#/us">past elections</a>.
          </p>
        </div>
      ) : null}

      {fc && sides && scenario && file ? (
        <>
          {lostMatchup ? (
            <div className="card fc-state fc-note" role="status">
              <span>The matchup in this link is no longer in the poll file and cannot be estimated from it; showing {lostMatchup} instead.</span>
              <button type="button" className="fc-note-close" onClick={() => setLostMatchup(null)} aria-label="Dismiss this note">
                ×
              </button>
            </div>
          ) : null}
          <EvBar fc={fc} sides={sides} />
          {file.matchups.length === 0 ? (
            <p className="card fc-state small">The poll file has no 2028 matchups yet, so the map shows a generic Democrat against a generic Republican on the 2024 map.</p>
          ) : null}
          <div className="grid fc-grid">
            <div className="card span-8 fc-map-card">
              <div className="card-head">
                <h2>Electoral map</h2>
                <p>
                  {fc.matchup.label}
                  {fc.matchup.estimate ? (scenario.base === "polls" ? " (estimated)" : " (unpolled)") : ""} · popular vote {marginText(fc.nationalMargin, sides)}
                </p>
              </div>
              <ForecastMap units={unitsByCode} sides={sides} onSet={setOverride} />
            </div>

            <div className="card span-4">
              <div className="card-head">
                <h2>Your scenario</h2>
              </div>
              <ScenarioPanel
                file={file}
                asOf={asOf}
                matchup={fc.matchup}
                scenario={scenario}
                sides={sides}
                slow={slow}
                onChange={setScenario}
                onReset={() => setScenario(defaultScenario(file, asOf))}
              />
            </div>

            <div className="card span-12">
              <div className="card-head">
                <h2>Projections by state</h2>
                <p>Most {sides.D.short} to most {sides.R.short}. Change a pick here or on the map.</p>
              </div>
              <ProjectionTable units={fc.units} sides={sides} tippingPoint={fc.tippingPoint} onSet={setOverride} />
            </div>

            <div className="card span-12">
              <div className="card-head">
                <h2>Polls · {fc.matchup.label}</h2>
                <p>Newest first</p>
              </div>
              <PollList matchup={fc.matchup} national={fc.national} sides={sides} asOf={asOf} />
            </div>

            <NominationCards file={file} asOf={asOf} />
            <Candidates file={file} />
            <Methodology file={file} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function withOverride(overrides: Scenario["overrides"], code: UnitCode, o: Override | undefined): Scenario["overrides"] {
  const next = { ...overrides };
  if (o) next[code] = o;
  else delete next[code];
  return next;
}
