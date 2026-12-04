import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { forgetData, loadBaselines2028, loadPolls2028, useData, type DataState } from "../lib/fetchData";
import { DataStatus } from "../components/ErrorBoundary";
import { decodeScenario, defaultMatchup, defaultScenario, encodeScenario, resolveMatchup } from "../lib/forecast/model";
import { useForecastRun } from "../lib/forecast/run";
import type { PollsFile, Scenario, UnitCode } from "../lib/forecast/types";
import { ELECTION_DAY } from "../lib/forecast/units";
import { forecastQuery, replaceForecastQuery, useRouteSnapshot } from "../lib/route";
import { nameSlug } from "../lib/links";
import { TERMS } from "../lib/format";
import { SIMS, baselinesFrom } from "../lib/f2028-main/forecastData";
import { DrillLink } from "../components/DrillLink";
import { SectionNav } from "../components/forecast/SectionNav";
import { EvBar } from "../components/forecast/EvBar";
import { ForecastMap } from "../components/forecast/ForecastMap";
import { ScenarioPanel } from "../components/forecast/ScenarioPanel";
import { ProjectionTable } from "../components/forecast/ProjectionTable";
import { PollList } from "../components/forecast/PollList";
import { NominationCards } from "../components/forecast/NominationCards";
import { Methodology } from "../components/forecast/Methodology";
import { Candidates } from "../components/forecast/Candidates";
import { SharePanel } from "../components/forecast/SharePanel";
import { More2028 } from "../components/forecast/More2028";
import { rampStyle } from "../components/forecast/colors";
import { fmtCheck, fmtDate, isGeneric, marginText, sidesOf, type Override } from "../components/forecast/shared";
import "../styles/f2028-main.css";

const POLLS_PATH = "data/polls-2028.json";
const BASELINES_PATH = "data/baselines-2028.json";
/** Least time between two looks for a newer poll file when the tab is shown again. */
const MIN_GAP_MS = 60 * 60_000;
/** A recompute slower than this switches the sliders to debounced commits. */
const SLOW_MS = 80;
const RUN_OPTS = { sims: SIMS };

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

/**
 * The label of the matchup shown instead, when the link's m= names a pairing that is neither in the poll file nor
 * estimable from it (checked on the raw parameter, before decodeScenario falls back to the default); else null.
 */
function lostMatchupNote(query: string, file: PollsFile, asOf: Date): string | null {
  const m = new URLSearchParams(query).get("m");
  if (m == null || m === "" || file.matchups.some((x) => x.key === m) || resolveMatchup(file, m, asOf)) return null;
  return defaultMatchup(file, asOf)?.label ?? "a generic Democrat against a generic Republican";
}

type Props = { isDark: boolean; onToggleTheme: () => void };

export function Forecast2028({ isDark }: Props) {
  const polls = useData(loadPolls2028, POLLS_PATH);
  const baseState = useData(loadBaselines2028, BASELINES_PATH);
  const baseFile = baseState.status === "ok" ? baseState.data : null;
  // A newer poll file found after the tab was shown again (replaces the loaded one without a loading flash).
  const [fresh, setFresh] = useState<PollsFile | null>(null);
  const loaded = polls.status === "ok" && polls.data && Array.isArray(polls.data.matchups) ? polls.data : null;
  const file = fresh ?? loaded;
  const [asOf, setAsOf] = useState(() => new Date());
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [slow, setSlow] = useState(false);
  const [lostMatchup, setLostMatchup] = useState<string | null>(null);
  const snap = useRouteSnapshot();
  /** The query this page last wrote to the address, so its own rewrite is not read back as a pasted link. */
  const written = useRef<string | null>(null);

  // A new poll file (first load or the daily refresh): read the scenario from the address against it.
  useEffect(() => {
    if (!file) return;
    const now = new Date();
    const q = forecastQuery(window.location.hash);
    setAsOf(now);
    setLostMatchup(lostMatchupNote(q, file, now));
    setScenario(decodeScenario(q, file, now));
  }, [file]);

  // The polls refresh daily at 7 a.m. Central, so a page left open looks for the new file only when its tab is shown
  // again after that day's refresh has come due (at most once an hour).
  useEffect(() => {
    if (!file) return;
    let alive = true;
    let lastTry = Date.now();
    const onVisible = async () => {
      if (document.visibilityState !== "visible" || Date.now() - lastTry < MIN_GAP_MS || !dailyRefreshDue(file, new Date())) return;
      lastTry = Date.now();
      forgetData(POLLS_PATH);
      const r = await loadPolls2028();
      if (alive && r.status === "ok" && Array.isArray(r.data.matchups) && stamp(r.data) !== stamp(file)) setFresh(r.data);
      // On failure keep showing the polls already loaded.
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [file]);

  // A pasted or edited link, or an in-page link to another matchup: read the scenario from the address again.
  useEffect(() => {
    if (!file || snap.route.page !== "f2028" || snap.route.sub !== "main") return;
    const q = forecastQuery(snap.hash);
    if (q === written.current) return;
    setLostMatchup(lostMatchupNote(q, file, asOf));
    setScenario(decodeScenario(q, file, asOf));
    // asOf only changes together with the file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.hash, file]);

  const q = file && scenario ? encodeScenario(scenario, file, asOf) : forecastQuery(snap.hash);

  // Keep the address shareable without adding history entries.
  useEffect(() => {
    if (!file || !scenario) return;
    written.current = q;
    replaceForecastQuery(q);
  }, [file, scenario, q]);

  // The 10,000 simulations run in a Web Worker (src/lib/forecast/run.ts); the previous map stays up while a pick or a
  // slider change is simulated, so input never waits on the model.
  const baselines = useMemo(() => (baseFile ? baselinesFrom(baseFile) : null), [baseFile]);
  const run = useForecastRun(file, baselines, scenario, asOf, RUN_OPTS);
  const result = run.fc ? { fc: run.fc, ms: run.ms } : null;

  useEffect(() => {
    if (run.ms > SLOW_MS) setSlow(true);
  }, [run.ms]);

  const setOverride = useCallback((code: UnitCode, o: Override | undefined) => setScenario((s) => (s ? { ...s, overrides: withOverride(s.overrides, code, o) } : s)), []);

  const fc = result?.fc ?? null;
  const sides = fc ? sidesOf(fc.matchup) : null;
  const unitsByCode = useMemo(() => (fc ? Object.fromEntries(fc.units.map((u) => [u.code, u])) : {}), [fc]);

  // The EV bar sticks to the top of the window; the map card sticks just below it (wide screens), so measure it.
  const evWrap = useRef<HTMLDivElement>(null);
  const [evH, setEvH] = useState(110);
  useLayoutEffect(() => {
    const el = evWrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setEvH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fc != null]);
  const style = { ...rampStyle(isDark), "--fcm-ev-h": `${evH}px` } as CSSProperties;

  // Loading, missing and failed files, in the site's standard wording.
  const pollState: DataState<unknown> =
    polls.status === "ok" && !loaded ? { status: "error", url: polls.url, message: "The poll file is not in the expected format." } : polls;
  const checked = file ? (file.checkedAt ?? file.generatedAt) : null;

  return (
    <div className="app fc-page fcm-page" style={style}>
      <SectionNav current="main" q={q} />
      <div className="fc-title">
        <h1>
          2028 presidential forecast <span className="fc-badge">Early, hypothetical matchups</span>
        </h1>
        <p className="fc-caveat">
          Early and very uncertain: there are no nominees yet, and polls this far out have a weak record. Every number is a {TERMS.projection.toLowerCase()}, and
          the win chances describe this model only.
        </p>
        <p className="muted small tabular">
          {checked ? (
            <>
              Polls checked daily at 7 a.m. Central, last <DrillLink to={{ kind: "source", id: "wikipedia-polls" }}>{fmtCheck(checked)}</DrillLink> ·{" "}
            </>
          ) : null}
          {fc ? `${fc.daysToElection} days to Election Day, ${fmtDate(ELECTION_DAY)}` : `Election Day ${fmtDate(ELECTION_DAY)}`}
          {fc && sides ? (
            <>
              {" · "}
              {isGeneric(sides.R) ? (
                fc.matchup.label
              ) : (
                <>
                  <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(sides.R.name), q }}>{sides.R.name}</DrillLink> vs.{" "}
                  <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(sides.D.name), q }}>{sides.D.name}</DrillLink>
                  {sides.I ? (
                    <>
                      {" "}
                      vs. <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(sides.I.name), q }}>{sides.I.name}</DrillLink>
                    </>
                  ) : null}
                </>
              )}
              {fc.matchup.estimate ? " (estimated, not yet polled)" : ""}
            </>
          ) : null}
        </p>
      </div>

      <DataStatus state={pollState} what="the 2028 polls" retry={polls.retry} />
      {polls.status === "ok" ? <DataStatus state={baseState} what="the 2020 and 2024 baseline results" retry={baseState.retry} /> : null}
      {polls.status === "error" || polls.status === "missing" ? (
        <p className="muted small">
          The forecast needs the poll file, which the daily data update writes. Meanwhile, see <DrillLink to={{ kind: "office", office: "president" }}>past presidential results</DrillLink>.
        </p>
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
          <div ref={evWrap} className="fcm-evwrap">
            <EvBar fc={fc} sides={sides} q={q} />
          </div>
          {file.matchups.length === 0 ? (
            <p className="card fc-state small">The poll file has no 2028 matchups yet, so the map shows a generic Democrat against a generic Republican on the 2024 map.</p>
          ) : null}
          <div className="grid fc-grid fcm-top">
            <div className="card span-8 fc-map-card">
              <div className="card-head">
                <h2>Electoral map</h2>
                <p>
                  {fc.matchup.label}
                  {fc.matchup.estimate ? (scenario.base === "polls" ? " (estimated)" : " (unpolled)") : ""} · popular vote{" "}
                  <DrillLink to={{ kind: "f2028", sub: "national", q }}>{marginText(fc.nationalMargin, sides)}</DrillLink>
                </p>
              </div>
              <ForecastMap units={unitsByCode} sides={sides} onSet={setOverride} q={q} />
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
          </div>

          {/* A separate grid, so the sticky map card stops at the end of its own row. */}
          <div className="grid fc-grid fcm-rest">
            <div className="card span-12" id="fc-projections">
              <div className="card-head">
                <h2>{TERMS.projection} by state</h2>
                <p>
                  Most {sides.D.short} to most {sides.R.short}. Change a pick here or on the map; each name and number opens that state's page.
                </p>
              </div>
              <ProjectionTable units={fc.units} sides={sides} tippingPoint={fc.tippingPoint} onSet={setOverride} q={q} />
            </div>

            <More2028 fc={fc} sides={sides} q={q} />

            <SharePanel fc={fc} sides={sides} scenario={scenario} asOf={asOf} q={q} isDark={isDark} />

            <div className="card span-12">
              <div className="card-head">
                <h2>Polls · {fc.matchup.label}</h2>
                <p>Newest first</p>
              </div>
              <PollList matchup={fc.matchup} national={fc.national} sides={sides} asOf={asOf} q={q} />
            </div>

            <NominationCards file={file} asOf={asOf} q={q} />
            <Candidates file={file} q={q} />
            <Methodology file={file} baselinesAsOf={baseFile?.generatedAt ?? null} />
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
