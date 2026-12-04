// Shared pieces of the 2028 electoral-vote, odds and unit pages: theme ramp, page frame, scenario line, sub-navigation,
// links for units, candidates and numbers, a scrolling table wrapper and the Source block.
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { DatumRef } from "../../lib/links";
import { nameSlug } from "../../lib/links";
import { getSource } from "../../lib/sources";
import { fmtMargin, fmtStamp } from "../../lib/format";
import { navigate, toHash, type F2028Route } from "../../lib/route";
import type { F2028Plain } from "../../lib/route";
import { OVERRIDES } from "../../lib/forecast/model";
import type { MatchupCandidate, Scenario, UnitProjection } from "../../lib/forecast/types";
import { REGIONS } from "../../lib/forecast/units";
import { DrillLink } from "../DrillLink";
import { onStickyFocus } from "../forecast/stickyFocus";
import { SectionNav } from "../forecast/SectionNav";
import { DataStatus } from "../ErrorBoundary";
import { rampStyle, ratingText, ratingFill, shownRating } from "../forecast/colors";
import { sidesOf, type Sides } from "../forecast/shared";
import type { ScenarioState, ScenarioRun } from "../../lib/f2028-odds/useScenarioForecast";
import "../../styles/f2028-odds.css";

export type { Sides };

// ---------------------------------------------------------------------------
// Theme: the forecast ramp is set on the page root (the 2028 sub-pages are not given the theme as a prop).
// ---------------------------------------------------------------------------

const DARK_QUERY = "(prefers-color-scheme: dark)";
function subscribeTheme(cb: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener("change", cb);
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    mq.removeEventListener("change", cb);
    mo.disconnect();
  };
}
function darkSnapshot(): boolean {
  const forced = document.documentElement.dataset.theme;
  return forced ? forced === "dark" : window.matchMedia(DARK_QUERY).matches;
}
/** True when the site is shown in dark mode (forced by the toggle or following the system). */
export function useIsDark(): boolean {
  return useSyncExternalStore(subscribeTheme, darkSnapshot, () => false);
}

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------

/** The query with some parameters set (string) or removed (null), other parameters kept in place. */
export function withParams(q: string, patch: Record<string, string | null>): string {
  const p = new URLSearchParams(q);
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") p.delete(k);
    else p.set(k, v);
  }
  return p.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",").replace(/%7C/gi, "|");
}

/** Replace the current 2028 page's query (a view change: no new history entry). */
export function replaceQuery(route: F2028Route, q: string): void {
  navigate(toHash({ ...route, q } as F2028Route), { replace: true });
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export const unitRef = (code: string, q?: string): DatumRef => (q === undefined ? { kind: "unit", code } : { kind: "unit", code, q });
export const subRef = (sub: F2028Plain, q?: string): DatumRef => (q === undefined ? { kind: "f2028", sub } : { kind: "f2028", sub, q });

const GENERIC = new Set(["Democrat", "Republican"]);
/** A matchup candidate's name as a link to their 2028 page (plain text for the generic placeholders). */
export function CandidateLink({ c, short }: { c: MatchupCandidate; short?: boolean }) {
  const label = short ? c.short : c.name;
  if (GENERIC.has(c.name)) return <>{label}</>;
  return <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name) }}>{label}</DrillLink>;
}

/** A margin in candidate terms: "Newsom +3.2". */
export const marginOf = (m: number | null | undefined, s: Sides) => fmtMargin(m, { D: s.D.short, R: s.R.short });

/** A rating chip (filled with the rating's shade), as a link to the units with that rating. */
export function RatingChip({ u, to }: { u: UnitProjection; to?: DatumRef }) {
  const r = shownRating(u);
  const style = { background: ratingFill(r), color: ratingText(r) };
  const body = (
    <span className="f2o-chip" style={style}>
      {r}
      {u.override ? <span className="f2o-chip-pick"> (your pick)</span> : null}
    </span>
  );
  return to ? (
    <DrillLink to={to} className="f2o-chip-link">
      {body}
    </DrillLink>
  ) : (
    body
  );
}

// ---------------------------------------------------------------------------
// Page frame
// ---------------------------------------------------------------------------

/** Links between the 2028 pages, keeping the scenario: the section navigation every 2028 page shows. */
export function SubNav({ current }: { current: F2028Plain | null }) {
  return <SectionNav current={current === "embed" ? null : current} />;
}

function shiftLabel(v: number, s: Sides): string {
  return `${v > 0 ? s.D.short : s.R.short} +${Math.abs(v).toFixed(1)}`;
}

/** One line naming the scenario the numbers come from, with a link back to change it. */
export function ScenarioLine({ run }: { run: ScenarioRun }) {
  const s = sidesOf(run.fc.matchup);
  const sc: Scenario = run.scenario;
  const bits: ReactNode[] = [];
  bits.push(sc.base === "polls" ? "starting from the polls" : `starting from the ${sc.base} result`);
  if (sc.nationalShift) bits.push(`national shift ${shiftLabel(sc.nationalShift, s)}`);
  const regions = REGIONS.filter((r) => sc.regionShift[r]);
  if (regions.length) bits.push(regions.map((r) => `${r} ${shiftLabel(sc.regionShift[r], s)}`).join(", "));
  const picks = Object.keys(sc.overrides).filter((k) => OVERRIDES.includes(sc.overrides[k]));
  if (picks.length) bits.push(`${picks.length} state${picks.length === 1 ? "" : "s"} picked by you`);
  return (
    <p className="f2o-scenario">
      <span className="f2o-scenario-label">Scenario:</span> <CandidateLink c={s.R} /> vs. <CandidateLink c={s.D} />
      {s.I ? (
        <>
          {" "}
          vs. <CandidateLink c={s.I} />
        </>
      ) : null}
      {run.fc.matchup.estimate ? " (estimated, not yet polled)" : ""}, {bits.map((b, i) => (
        <Fragment key={i}>
          {i > 0 ? ", " : null}
          {b}
        </Fragment>
      ))}
      . <DrillLink to={subRef("main")}>Change the scenario on the map</DrillLink>
    </p>
  );
}

export type FrameProps = {
  title: string;
  intro: ReactNode;
  current: F2028Plain | null;
  state: ScenarioState;
  children: (run: ScenarioRun) => ReactNode;
};

/** The page frame: ramp colors, h1, intro, sub-navigation, the scenario, and loading / missing / error states. */
export function Frame({ title, intro, current, state, children }: FrameProps) {
  const isDark = useIsDark();
  const { polls, base, run, computing } = state;
  return (
    <div className="app eh-page f2o-page" style={rampStyle(isDark)}>
      <SubNav current={current} />
      <header className="f2o-head">
        <h1>{title}</h1>
        <div className="f2o-intro">{intro}</div>
      </header>
      <DataStatus state={polls} what="the 2028 poll file" retry={polls.retry} />
      <DataStatus state={base} what="the 2020 and 2024 presidential baselines" retry={base.retry} />
      {computing ? (
        <p className="f2o-computing muted" role="status">
          Running 10,000 simulated elections…
        </p>
      ) : null}
      {run ? (
        <>
          {run.lostMatchup ? (
            <p className="card f2o-note" role="status">
              The matchup in this link is no longer in the poll file and cannot be estimated from it, so the numbers below use {run.lostMatchup}.
            </p>
          ) : null}
          <ScenarioLine run={run} />
          {children(run)}
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** A horizontally scrolling table: a focusable, labelled region with edge shadows and a visible hint while there is more to see. */
export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 1;
    const right = max - el.scrollLeft > 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [measure]);
  const more = edges.left || edges.right;
  return (
    <div className="f2o-table">
      <p className={`f2o-scroll-hint${more ? "" : " is-hidden"}`} aria-hidden="true">
        Scroll sideways for more →
      </p>
      <div className={`f2o-tscroll-wrap${edges.left ? " can-left" : ""}${edges.right ? " can-right" : ""}`}>
        <div ref={ref} className="f2o-tscroll" role="region" tabIndex={0} aria-label={label} onScroll={measure} onFocus={onStickyFocus}>
          {children}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Source block
// ---------------------------------------------------------------------------

/** A source row: a registry id (src/lib/sources.ts), or for the site's own model a name and where it is explained. */
export type SourceEntry = { id: string | null; name?: string; to?: DatumRef; what: string; url?: string | null; asOf?: string | null; note?: ReactNode };

const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The "Source" block every entity page ends with: source, publisher, license, exact page, as-of date. */
export function SourceBlock({ entries, children }: { entries: SourceEntry[]; children?: ReactNode }) {
  return (
    <section className="card f2o-card f2o-source" aria-labelledby="f2o-source-h">
      <h2 id="f2o-source-h">Source</h2>
      {entries.map((e) => {
        const s = getSource(e.id);
        const url = e.url || s?.url || null;
        return (
          <dl className="f2o-facts" key={`${e.id ?? e.name}|${e.what}`}>
            <dt>{e.what}</dt>
            <dd>
              <DrillLink to={s ? { kind: "source", id: s.id } : (e.to ?? { kind: "source", id: e.id })}>{s?.name ?? e.name ?? e.id}</DrillLink>
              {s?.publisher ? <span>, {s.publisher}</span> : null}
            </dd>
            {s ? (
              <>
                <dt>License</dt>
                <dd>{s.licenceUrl ? <DrillLink to={{ kind: "external", url: s.licenceUrl }}>{s.licence}</DrillLink> : s.licence}</dd>
              </>
            ) : null}
            {url ? (
              <>
                <dt>{e.url ? "Exact page or file" : "Where"}</dt>
                <dd className="f2o-break">
                  <DrillLink to={{ kind: "external", url }}>{shortUrl(url)}</DrillLink>
                </dd>
              </>
            ) : null}
            {e.asOf ? (
              <>
                <dt>Site data as of</dt>
                <dd>{fmtStamp(e.asOf)}</dd>
              </>
            ) : null}
            {e.note ? (
              <>
                <dt>Note</dt>
                <dd>{e.note}</dd>
              </>
            ) : null}
          </dl>
        );
      })}
      {children}
    </section>
  );
}

/** Source entries shared by the three pages: the poll file, the baselines, the district results and the model. */
export function standardSources(run: ScenarioRun): SourceEntry[] {
  const f = run.file;
  const wiki = f.sources?.find((x) => /United_States_presidential_election$/.test(x.url)) ?? f.sources?.[0];
  const vias = new Set<string>();
  for (const m of f.matchups) for (const p of m.national) if (p.via) vias.add(p.via.toLowerCase());
  const out: SourceEntry[] = [
    { id: "wikipedia-polls", what: "2028 polls", url: wiki?.url ?? null, asOf: f.checkedAt ?? f.generatedAt },
  ];
  if (vias.has("pollcheck")) out.push({ id: "pollcheck", what: "Further 2028 polls", asOf: f.checkedAt ?? f.generatedAt });
  if (vias.has("votehub")) out.push({ id: "votehub", what: "Further 2028 polls", asOf: f.checkedAt ?? f.generatedAt });
  out.push({ id: "medsl-president", what: "2020 and 2024 presidential results (baselines)", asOf: run.baseFile.generatedAt ?? null });
  out.push({ id: "wikipedia", what: "Maine and Nebraska district results", note: "Compiled from Wikipedia's district result tables and bundled with the site." });
  out.push({
    id: null,
    name: "Election Hub 2028 model (method on the forecast map page)",
    to: subRef("main"),
    what: "Model",
    note: (
      <>
        Election Hub's 2028 model, run in your browser: 10,000 simulated elections, the same seed as the{" "}
        <DrillLink to={subRef("main")}>forecast map</DrillLink>, so the numbers match it. Computed {fmtStamp(run.asOf.toISOString())}.
      </>
    ),
  });
  return out;
}
