// #/county/<fips>?office=&year=: one county's results in every election in the data.
// Tabs (office=): president | senate | governor (county files), statewide (byCounty in data/statewide/XX.json),
// local (data/local/<year>/XX.json, Race.counties). year= picks the map year (and the local year on the local tab).

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import "../styles/county.css";
import type { RouteOf } from "../lib/route";
import { navigate } from "../lib/route";
import type { CountyGeo } from "../lib/datafiles";
import { fetchJson, loadIndex, loadRaces, useData, type Loaded } from "../lib/fetchData";
import { fipsState, officeLabel, stateLabel, type DatumRef } from "../lib/links";
import { fmtInt, fmtMargin, fmtPct, fmtStamp } from "../lib/format";
import { akPlan, countyFullName, countyLabel, isAkDistrict, isCountyOffice, rowMargin, share, type CountyOffice } from "../lib/county/county";
import { usePageMeta } from "../components/Shell";
import { DataStatus, lazyWithRetry } from "../components/ErrorBoundary";
import { DrillLink } from "../components/DrillLink";
import { OfficeHistory, useOfficeRows } from "../components/county/OfficeHistory";
import { StatewideTab } from "../components/county/StatewideTab";
import { LocalTab } from "../components/county/LocalTab";
import { SourceCredit, type CreditItem } from "../components/county/SourceCredit";

const CountyMapCard = lazyWithRetry(() => import("../components/county/CountyMapCard"));

export type CountyPageProps = { route: RouteOf<"county"> };

type Tab = CountyOffice | "statewide" | "local";
const TABS: { id: Tab; label: string }[] = [
  { id: "president", label: "President" },
  { id: "senate", label: "U.S. Senate" },
  { id: "governor", label: "Governor" },
  { id: "statewide", label: "Other statewide" },
  { id: "local", label: "Local" },
];
const isTab = (s: string | null): s is Tab => !!s && TABS.some((t) => t.id === s);

const hasCounties = (d: unknown) =>
  d && typeof d === "object" && "counties" in d ? null : 'The file is not in the expected format (no "counties").';
const loadGeoFile = (p: string): Promise<Loaded<CountyGeo>> => fetchJson<CountyGeo>(p, { check: hasCounties });
type Crosswalk = { map?: Record<string, string> };
const loadCrosswalk = () => fetchJson<Crosswalk>("data/geo/fips-crosswalk.json");

export default function CountyPage({ route }: CountyPageProps) {
  const fips = route.fips;
  const st = fipsState(fips) ?? "";
  const tab: Tab = isTab(route.office) ? route.office : "president";
  const akDistrict = isAkDistrict(fips);

  // Old codes (Dade 12025, Shannon 46113...) move to today's county.
  const cross = useData(loadCrosswalk, "data/geo/fips-crosswalk.json");
  const moved = cross.status === "ok" ? cross.data.map?.[fips] : undefined;
  useEffect(() => {
    if (moved && moved !== fips && /^\d{5}$/.test(moved)) navigate({ ...route, fips: moved }, { replace: true });
  }, [moved, fips, route]);

  const geoPath = akDistrict ? "data/geo/ak-house-2022.json" : `data/geo/counties-${st}.json`;
  const geo = useData(() => loadGeoFile(geoPath), geoPath);
  const index = useData(loadIndex, "data/index.json");
  const races = useData(() => loadRaces(st), `data/races/${st}.json`);
  const racesSettled = races.status === "ok" || races.status === "missing" || races.status === "error";
  const racesData = races.status === "ok" ? races.data : null;

  const entry = geo.status === "ok" ? geo.data.counties.find((c) => c.fips === fips) : undefined;
  const name = entry?.name ?? (akDistrict ? `House District ${Number(fips.slice(3))}` : null);
  const label = name ? countyLabel(name, st, fips) : `County ${fips}`;
  const full = name ? countyFullName(name, st, fips) : `County ${fips}, ${stateLabel(st)}`;
  const unknown = geo.status === "ok" && !entry && !akDistrict;

  // Crumbs from the first paint (the county's name fills in when the outlines arrive), so the trail does not appear
  // later and push the page down.
  usePageMeta({
    title: full,
    crumbs: [{ label: "United States", href: "#/us" }, { label: stateLabel(st), href: `#/state/${st}` }, { label }],
  });

  const idx = index.status === "ok" ? index.data : null;
  const countyYears = (o: CountyOffice) => (idx ? (idx.county?.[o] ?? []) : null);
  const pres = useOfficeRows(fips, st, "president", countyYears("president"), racesData, racesSettled);
  const otherOffice: CountyOffice = tab === "governor" ? "governor" : "senate";
  const other = useOfficeRows(fips, st, otherOffice, tab === otherOffice ? countyYears(otherOffice) : null, racesData, racesSettled);
  const localYears = useMemo(
    () =>
      idx
        ? Object.entries(idx.local ?? {})
            .filter(([, s]) => (s?.[st]?.races ?? 0) > 0)
            .map(([y]) => Number(y))
            .filter(Number.isFinite)
            .sort((a, b) => a - b)
        : [],
    [idx, st],
  );

  const [tabSources, setTabSources] = useState<CreditItem[]>([]);
  const onSources = useCallback((items: CreditItem[]) => setTabSources(items), []);

  // Map: the tab's office (president for the other tabs), in the chosen year or the latest one with figures here.
  const mapOffice: CountyOffice = isCountyOffice(tab) ? tab : "president";
  const mapRows = mapOffice === "president" ? pres.rows : other.rows;
  const officeYears = countyYears(mapOffice) ?? [];
  const mapYear =
    tab !== "local" && route.year != null && officeYears.includes(route.year)
      ? route.year
      : (mapRows[0]?.year ?? (officeYears.length ? officeYears[officeYears.length - 1] : null));

  const setTab = (t: Tab) =>
    navigate(
      {
        ...route,
        office: t,
        year: t === "local" ? route.year : isCountyOffice(t) ? null : route.year,
      },
      { replace: true },
    );
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let j = -1;
    if (e.key === "ArrowRight") j = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = TABS.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setTab(TABS[j].id);
    tabRefs.current[TABS[j].id]?.focus();
  };

  if (!st) return null; // the router only lets valid state prefixes through

  const latest = pres.rows.find((r) => !r.special);
  const prev = latest
    ? pres.rows.find((r) => r.year < latest.year && !r.special && (!akDistrict || akPlan(r.year) === akPlan(latest.year)))
    : undefined;
  const m = latest ? rowMargin(latest.row) : null;
  const mPrev = prev ? rowMargin(prev.row) : null;
  // The tiles' place is held from the first paint (four "…" tiles) until the presidential rows are in.
  const presLoading = !unknown && geo.status !== "error" && (pres.years === null || pres.pending > 0);
  const raceTo = (id: string): DatumRef => ({ kind: "race", id });

  const credits: CreditItem[] = [...tabSources, { id: "us-atlas", role: "County outlines and names" }];

  return (
    <div className="app eh-page cp-page">
      <h1>{full}</h1>
      <p className="cp-lede">
        {akDistrict
          ? "Alaska reports election results by state House district rather than by borough, so this page covers one House district. "
          : st === "AK"
            ? "Alaska reports election results by state House district, not by borough; county-level files have no figures for boroughs. Open a House district on the map below. "
            : `Every result in the data for ${label}: President, U.S. Senate and governor by year, other statewide contests, and local contests on its ballot. `}
        Each number opens the contest it comes from.
      </p>
      <nav className="cp-links" aria-label="Related pages">
        <DrillLink to={{ kind: "state", state: st }}>{stateLabel(st)} overview</DrillLink>
        <DrillLink to={{ kind: "office", office: "president", state: st }}>President in {stateLabel(st)}</DrillLink>
        <DrillLink to={{ kind: "office", office: "senate", state: st }}>U.S. Senate in {stateLabel(st)}</DrillLink>
        <DrillLink to={{ kind: "office", office: "governor", state: st }}>Governor of {stateLabel(st)}</DrillLink>
        {localYears.length ? (
          <DrillLink
            to={{
              kind: "local",
              state: st,
              year: localYears[localYears.length - 1],
            }}
          >
            {stateLabel(st)} local contests
          </DrillLink>
        ) : null}
      </nav>

      {/* Only problems are said here: a "Loading…" line above the tiles would vanish and pull everything up. */}
      {geo.status === "loading" ? null : <DataStatus state={geo} what="the county list" retry={geo.retry} />}
      {unknown ? (
        <div className="card eh-missing" role="status">
          <strong>
            There is no county with code {fips} in {stateLabel(st)}.
          </strong>{" "}
          The code may belong to a county that was merged or renamed. <DrillLink to={{ kind: "state", state: st }}>Go to {stateLabel(st)}</DrillLink>
        </div>
      ) : null}
      {index.status === "loading" ? null : <DataStatus state={index} what="the list of available data" retry={index.retry} />}

      {presLoading ? (
        <div className="cp-tiles cp-tiles-wait" aria-hidden="true">
          {["President here", "Votes cast", "Shift since", "Lean vs. the state"].map((k) => (
            <div className="cp-tile" key={k}>
              <div className="k">{k}</div>
              <div className="v">…</div>
              <div className="s">&nbsp;</div>
            </div>
          ))}
        </div>
      ) : latest && m != null ? (
        <div className="cp-tiles">
          <div className="cp-tile">
            <div className="k">{latest.year} President here</div>
            <div className="v">
              <DrillLink to={raceTo(latest.raceId)}>{fmtMargin(m)}</DrillLink>
            </div>
            <div className="s">
              Statewide: {latest.stateMargin != null ? <DrillLink to={raceTo(latest.raceId)}>{fmtMargin(latest.stateMargin)}</DrillLink> : "—"}
            </div>
          </div>
          <div className="cp-tile">
            <div className="k">Votes cast, {latest.year}</div>
            <div className="v">
              <DrillLink to={raceTo(latest.raceId)}>{fmtInt(latest.row.total)}</DrillLink>
            </div>
            <div className="s">
              {latest.race?.total ? (
                <>
                  <DrillLink to={raceTo(latest.raceId)}>{fmtPct(share(latest.row.total, latest.race.total))}</DrillLink> of the state&apos;s vote
                </>
              ) : (
                "Share of state vote not available"
              )}
            </div>
          </div>
          {mPrev != null && prev ? (
            <div className="cp-tile">
              <div className="k">Shift since {prev.year}</div>
              <div className="v">
                <DrillLink to={raceTo(latest.raceId)}>{fmtMargin(m - mPrev)}</DrillLink>
              </div>
              <div className="s">
                {prev.year}: <DrillLink to={raceTo(prev.raceId)}>{fmtMargin(mPrev)}</DrillLink>
              </div>
            </div>
          ) : null}
          {latest.stateMargin != null ? (
            <div className="cp-tile">
              <div className="k">
                Lean vs. {stateLabel(st)}, {latest.year}
              </div>
              <div className="v">
                <DrillLink to={raceTo(latest.raceId)}>{fmtMargin(m - latest.stateMargin)}</DrillLink>
              </div>
              <div className="s">Margin here minus the statewide margin</div>
            </div>
          ) : null}
        </div>
      ) : null}

      {unknown ? null : (
        <section className="card" aria-labelledby="cp-results-h">
          <h2 id="cp-results-h" className="sr-only">
            Results in {label}
          </h2>
          <div className="cp-tabs" role="tablist" aria-label="Offices" onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                type="button"
                role="tab"
                id={`cp-tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls="cp-panel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div id="cp-panel" role="tabpanel" aria-labelledby={`cp-tab-${tab}`}>
            {tab === "president" || tab === "senate" || tab === "governor" ? (
              <>
                <h3 className="cp-panel-h">
                  {officeLabel(tab)} in {label}
                </h3>
                <OfficeHistory
                  fips={fips}
                  state={st}
                  office={tab}
                  countyName={label}
                  data={tab === "president" ? pres : other}
                  onSources={onSources}
                />
              </>
            ) : tab === "statewide" ? (
              <StatewideTab fips={fips} state={st} countyName={label} onSources={onSources} />
            ) : (
              <LocalTab
                fips={fips}
                state={st}
                countyName={label}
                years={localYears}
                year={route.year}
                onYear={(y) => navigate({ ...route, year: y }, { replace: true })}
                onSources={onSources}
              />
            )}
          </div>
        </section>
      )}

      {mapYear != null && !unknown ? (
        <Suspense
          fallback={
            <section className="card cm-card cm-card-wait" aria-busy="true">
              <p className="muted small">Loading the map…</p>
            </section>
          }
        >
          <CountyMapCard office={mapOffice} year={mapYear} state={st} focus={fips} />
        </Suspense>
      ) : null}

      <section className="card" aria-label="Sources">
        <SourceCredit
          items={credits}
          asOf={
            idx
              ? `Data files rebuilt ${fmtStamp(idx.generatedAt)}. County figures are final returns for each election as the source publishes them.`
              : null
          }
        />
      </section>
    </div>
  );
}
