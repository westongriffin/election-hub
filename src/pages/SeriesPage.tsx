import { useEffect, useMemo, type ReactNode } from "react";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { RouteLink } from "../components/series/RouteLink";
import { SeriesChart } from "../components/series/SeriesChart";
import { PartyTable, RegistrationTable, StatesTable, TurnoutTable } from "../components/series/SeriesTables";
import { SourceBlock, type SourceUse } from "../components/series/SourceBlock";
import { fmtCompact, fmtDate, fmtInt, fmtPct } from "../lib/format";
import { stateLabel } from "../lib/links";
import { STATE_TABLE, navigate, useRouteSnapshot, type RouteOf, type SeriesKind } from "../lib/route";
import { extraYear, seriesHref, seriesRoute, type SeriesSection } from "../lib/series-local/hrefs";
import { datasetBuilt, hasRegistration, hasTurnout, partyRegSnapshots, seriesRows, type SeriesRow } from "../lib/series-local/series";
import "../styles/series-local.css";

export type SeriesPageProps = { route: RouteOf<"series"> };

const SECTIONS: SeriesSection[] = ["eavs", "party", "cps", "vep", "vap", "states", "source"];
/** Where each linkable section lives on the page (several share a table). */
const SECTION_TARGET: Record<SeriesSection, string> = { eavs: "sec-eavs", party: "sec-party", cps: "sec-table", vep: "sec-table", vap: "sec-table", states: "sec-states", source: "sec-source" };

const pageTitle = (series: SeriesKind) => (series === "registration" ? "Registered voters" : "Turnout");

/** Latest row that has the series' headline figure. */
function latest(rows: SeriesRow[], pick: (r: SeriesRow) => unknown): SeriesRow | null {
  for (let i = rows.length - 1; i >= 0; i--) if (pick(rows[i]) != null) return rows[i];
  return null;
}

/** Scroll the asked-for point or section into view (not on Back/Forward or a reload, where the Shell restores the position). */
function useScrollToPoint(year: number | null, section: string | null) {
  const snap = useRouteSnapshot();
  useEffect(() => {
    if (snap.kind === "pop" || (snap.kind === "initial" && snap.restoreY)) return;
    if (year == null && section == null) return;
    const target = section && (SECTIONS as string[]).includes(section) ? SECTION_TARGET[section as SeriesSection] : null;
    const go = () => {
      const row = year != null ? document.getElementById(section === "party" ? `p-${year}` : `y-${year}`) : null;
      const el = row ?? (target ? document.getElementById(target) : null);
      if (!el) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: row ? "nearest" : "start", behavior: reduce ? "auto" : "smooth" });
    };
    // After the Shell's own scroll-to-top for a new page.
    const t = window.setTimeout(go, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, section]);
}

function Stat({ label, value, sub, to }: { label: string; value: string; sub?: ReactNode; to: ReturnType<typeof seriesRoute> }) {
  return (
    <div className="sl-stat">
      <span className="sl-stat-label">{label}</span>
      <RouteLink route={to} className="sl-stat-value">
        {value}
      </RouteLink>
      {sub ? <span className="sl-stat-sub">{sub}</span> : null}
    </div>
  );
}

/** Registration / turnout switch, state picker and section links. */
function SeriesNav({ state, series, year }: { state: string; series: SeriesKind; year: number | null }) {
  const other: SeriesKind = series === "registration" ? "turnout" : "registration";
  return (
    <nav className="sl-nav" aria-label="Series">
      <div className="sl-tabs">
        {(["registration", "turnout"] as SeriesKind[]).map((k) => (
          <a
            key={k}
            href={seriesHref(state, k, { year })}
            className="sl-tab"
            aria-current={k === series ? "page" : undefined}
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              navigate(seriesHref(state, k, { year }));
            }}
          >
            {pageTitle(k)}
          </a>
        ))}
      </div>
      <label className="sl-field">
        <span>Place</span>
        <select className="select" value={state} onChange={(e) => navigate(seriesHref(e.target.value, series, { year }))} aria-label={`Show ${pageTitle(series).toLowerCase()} for another state`}>
          <option value="US">United States</option>
          {STATE_TABLE.map(([c, n]) => (
            <option key={c} value={c}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <span className="sl-muted sl-nav-note">
        Also: <RouteLink route={seriesRoute(state, other, { year })}>{pageTitle(other).toLowerCase()}</RouteLink>
        {" · "}
        {state === "US" ? <DrillLink to={{ kind: "us" }}>national results</DrillLink> : <DrillLink to={{ kind: "state", state }}>{stateLabel(state)} results</DrillLink>}
      </span>
    </nav>
  );
}

function RegistrationBody({ state, rows, selYear }: { state: string; rows: SeriesRow[]; selYear: number | null }) {
  const us = state === "US";
  const reg = rows.filter(hasRegistration);
  const eavs = rows.filter((r) => r.year >= 2004 && r.year <= 2024);
  const last = latest(rows, (r) => r.reg);
  const lastCps = latest(rows, (r) => r.regCpsPct);
  const lastParty = latest(rows, (r) => r.partyReg);
  const hasParty = rows.some((r) => r.partyReg);
  const sel = selYear ?? last?.year ?? null;
  return (
    <>
      <div className="sl-stats">
        {last ? (
          <Stat
            label={`Registered, ${last.year}`}
            value={fmtInt(last.reg)}
            to={seriesRoute(state, "registration", { year: last.year, section: "eavs" })}
            sub={last.regChange != null ? `${last.regChange >= 0 ? "+" : "−"}${fmtCompact(Math.abs(last.regChange))} since ${last.regPrevYear}` : undefined}
          />
        ) : null}
        {last?.regOfVep != null ? (
          <Stat label={`Share of eligible, ${last.year}`} value={fmtPct(last.regOfVep)} sub="registered ÷ VEP" to={seriesRoute(state, "registration", { year: last.year, section: "eavs" })} />
        ) : null}
        {lastCps ? (
          <Stat label={`Said registered, ${lastCps.year}`} value={fmtPct(lastCps.regCpsPct)} sub="Census survey" to={seriesRoute(state, "registration", { year: lastCps.year, section: "eavs" })} />
        ) : null}
        {lastParty?.partyReg ? (
          <Stat
            label={`Party rolls, ${lastParty.partyReg.asOf}`}
            value={`D ${fmtPct((lastParty.partyReg.D / lastParty.partyReg.total) * 100, 0)} · R ${fmtPct((lastParty.partyReg.R / lastParty.partyReg.total) * 100, 0)}`}
            sub={`${fmtInt(lastParty.partyReg.total)} on the party rolls`}
            to={seriesRoute(state, "registration", { year: lastParty.year, section: "party" })}
          />
        ) : null}
      </div>

      <section className="card sl-card" id="sec-eavs" aria-labelledby="sec-eavs-h">
        <h2 id="sec-eavs-h">Registered voters, every two years</h2>
        <p className="sl-note">
          Official counts from state and local election offices (the <DrillLink to={{ kind: "source", id: "eavs" }}>Election Administration and Voting Survey</DrillLink>,
          2004–2024), set against the voting-eligible population.
          {us ? " The national figure adds up the states that reported." : " Before 2004 there is no official count, so only the Census survey rate is shown."}
          {state === "ND" ? " North Dakota has no voter registration." : ""}
        </p>
        {eavs.some((r) => r.reg != null) ? (
          <SeriesChart
            title={`${stateLabel(state)}: registered voters and voting-eligible population, 2004–2024`}
            years={eavs.map((r) => r.year)}
            lines={[
              { id: "reg", label: "Registered (EAVS)", color: "var(--accent)", values: eavs.map((r) => r.reg) },
              { id: "vep", label: "Voting-eligible population", color: "var(--ink-2)", dashed: true, values: eavs.map((r) => r.vep) },
            ]}
            format={(v) => fmtInt(v)}
            axisFormat={(v) => fmtCompact(v)}
            hrefFor={(y) => seriesHref(state, "registration", { year: y, section: "eavs" })}
            selectedYear={sel}
          />
        ) : null}
        {reg.length ? <RegistrationTable state={state} rows={rows} selYear={sel} /> : <p>No registration figures for {stateLabel(state)}.</p>}
      </section>

      <section className="card sl-card" id="sec-party" aria-labelledby="sec-party-h">
        <h2 id="sec-party-h">Registered voters by party</h2>
        {hasParty ? (
          <>
            <p className="sl-note">
              The rolls of the states that record a party when people register, compiled by{" "}
              <DrillLink to={{ kind: "source", id: "ballotpedia-reg" }}>Ballotpedia</DrillLink> from each state's election office, using the snapshot nearest each
              November election (the "As of" date). "Unaffiliated" counts voters who chose no party.
              {us ? " The national figures add up only the states that register by party, so they are not the whole country." : ""} Each count opens that party's
              page.
            </p>
            <PartyTable state={state} rows={rows} selYear={selYear} />
          </>
        ) : (
          <p className="sl-note">
            {stateLabel(state)} does not record party when voters register, so there are no party rolls. About 30 states do; see the{" "}
            <RouteLink route={seriesRoute("US", "registration", { section: "party" })}>national party rolls</RouteLink>.
          </p>
        )}
      </section>
    </>
  );
}

function TurnoutBody({ state, rows, selYear }: { state: string; rows: SeriesRow[]; selYear: number | null }) {
  const us = state === "US";
  const list = rows.filter(hasTurnout);
  const last = latest(rows, (r) => r.vepRate);
  const lastCps = latest(rows, (r) => r.voteCpsPct);
  const sel = selYear ?? last?.year ?? null;
  const chartRows = list.filter((r) => r.vepRate != null || r.voteCpsPct != null || r.vapRate != null);
  return (
    <>
      <div className="sl-stats">
        {last ? (
          <>
            <Stat label={`Voters, ${last.year}`} value={fmtInt(last.voters)} sub={last.votersKind === "ballots" ? "ballots counted" : "top-office vote"} to={seriesRoute(state, "turnout", { year: last.year, section: "vep" })} />
            <Stat label={`Turnout, ${last.year}`} value={fmtPct(last.vepRate)} sub="voters ÷ eligible (VEP)" to={seriesRoute(state, "turnout", { year: last.year, section: "vep" })} />
            {last.vapRate != null ? <Stat label={`VAP turnout, ${last.year}`} value={fmtPct(last.vapRate)} sub="voters ÷ adults 18+" to={seriesRoute(state, "turnout", { year: last.year, section: "vap" })} /> : null}
          </>
        ) : null}
        {lastCps ? <Stat label={`Said they voted, ${lastCps.year}`} value={fmtPct(lastCps.voteCpsPct)} sub="Census survey" to={seriesRoute(state, "turnout", { year: lastCps.year, section: "cps" })} /> : null}
      </div>
      <section className="card sl-card" id="sec-table" aria-labelledby="sec-table-h">
        <h2 id="sec-table-h">Turnout, every two years</h2>
        <p className="sl-note">
          <strong>Turnout = voters ÷ voting-eligible population (VEP).</strong> Voters are ballots counted where the state publishes that number, and otherwise the vote for
          the highest office on the ballot (from the <DrillLink to={{ kind: "source", id: "uf-turnout" }}>UF Election Lab</DrillLink>, 1980–2024; 1976 and 1978 from the{" "}
          <DrillLink to={{ kind: "source", id: "medsl-president" }}>MIT returns</DrillLink>). VEP is adult citizens who may vote; VAP is everyone 18 or older.
          {us ? "" : " The Census survey rate is what people said, which runs higher than the counts."} Select any number to see its working.
        </p>
        {chartRows.length > 1 ? (
          <SeriesChart
            title={`${stateLabel(state)}: turnout, ${chartRows[0].year}–${chartRows[chartRows.length - 1].year}`}
            years={chartRows.map((r) => r.year)}
            lines={[
              { id: "vep", label: "Turnout (voters ÷ VEP)", color: "var(--accent)", values: chartRows.map((r) => r.vepRate) },
              { id: "vap", label: "Voters ÷ VAP", color: "var(--ink-2)", dashed: true, values: chartRows.map((r) => r.vapRate) },
              ...(us ? [] : [{ id: "cps", label: "Said they voted (Census)", color: "var(--L)", values: chartRows.map((r) => r.voteCpsPct) }]),
            ]}
            format={(v) => fmtPct(v)}
            axisFormat={(v) => `${Math.round(v)}%`}
            hrefFor={(y) => seriesHref(state, "turnout", { year: y, section: "vep" })}
            selectedYear={sel}
            pendingYears={chartRows.filter((r) => r.pending).map((r) => r.year)}
          />
        ) : null}
        {list.length ? <TurnoutTable state={state} rows={rows} selYear={sel} /> : <p>No turnout figures for {stateLabel(state)}.</p>}
      </section>
    </>
  );
}

/**
 * #/state/XX/registration, #/state/XX/turnout, #/us/registration, #/us/turnout: the whole series with its sources and the
 * working of every rate. ?year=YYYY opens that year's working (every number links there); ?section= scrolls to a part.
 */
export default function SeriesPage({ route }: SeriesPageProps) {
  const { state, series } = route;
  const us = state === "US";
  const rows = useMemo(() => seriesRows(state), [state]);
  const selYear = extraYear(route.extra);
  const section = route.extra?.section ?? null;
  useScrollToPoint(selYear, section);
  const title = `${pageTitle(series)} · ${stateLabel(state)}`;
  usePageMeta({ title: selYear ? `${title} · ${selYear}` : title });

  const regRows = rows.filter(hasRegistration);
  const yearsWith = (series === "registration" ? regRows.filter((r) => r.reg != null) : rows.filter((r) => r.voters != null)).map((r) => r.year);
  const statesYear = selYear && yearsWith.includes(selYear) ? selYear : (yearsWith[yearsWith.length - 1] ?? null);
  const snaps = partyRegSnapshots();
  const built = datasetBuilt();

  const sources: SourceUse[] =
    series === "registration"
      ? [
          { id: "eavs", what: "Registered voters (question A1a), 2004–2024, summed from local jurisdictions.", asOf: fmtDate(built) },
          ...(us ? [] : [{ id: "cps", what: "Share of the voting-age population who said they were registered, 1976–2024 (tables A-3 and A-5).", asOf: fmtDate(built) } as SourceUse]),
          {
            id: "ballotpedia-reg",
            what: "Registered voters by party, one snapshot per cycle.",
            asOf: snaps.length ? `${snaps[snaps.length - 1].asOf} (latest snapshot)` : null,
          },
          { id: "uf-turnout", what: "Voting-eligible population, used for the share of eligible voters.", asOf: fmtDate(built) },
        ]
      : [
          { id: "uf-turnout", what: "Ballots counted, highest-office vote, voting-eligible and voting-age population, 1980–2024 (2026 populations are estimates).", asOf: fmtDate(built) },
          { id: "medsl-president", what: "Highest-office vote for 1976 and 1978 (presidential, Senate and House returns).", asOf: fmtDate(built) },
          ...(us ? [] : [{ id: "cps", what: "Share of the voting-age population who said they voted, 1976–2024.", asOf: fmtDate(built) } as SourceUse]),
          { id: "eavs", what: "Registered voters, for turnout of registered voters.", asOf: fmtDate(built) },
        ];
  const working =
    series === "registration"
      ? [
          <>Share of eligible = registered ÷ voting-eligible population. It can pass 100% because rolls keep inactive voters until they are removed.</>,
          <>Change = registered this cycle − registered in the previous cycle with a count.</>,
          <>A total marked “partial” is missing jurisdictions that did not report to the EAVS, so it runs low.</>,
          ...(us ? [<>The national total adds every state with an EAVS count; party rolls add only the states that register by party ({snaps.map((s) => `${s.cycle}: ${s.states}`).join(", ")}).</>] : []),
        ]
      : [
          <>Turnout (VEP) = voters ÷ voting-eligible population; VAP turnout = voters ÷ voting-age population; turnout of registered = voters ÷ registered.</>,
          <>Voters = ballots counted where published, otherwise the vote for the highest office on the ballot (lower, because some voters skip the top race).</>,
          ...(us ? [<>The national count adds the states; before 2010 some states report only the highest-office vote, so the national figure mixes both.</>] : []),
          <>Rates are recomputed from the counts shown, rounded to one decimal.</>,
        ];

  if (!rows.length) {
    return (
      <div className="app eh-page sl-page">
        <h1>{title}</h1>
        <div className="card eh-missing" role="status">
          <strong>No {pageTitle(series).toLowerCase()} figures for {stateLabel(state)}.</strong>
          <span>The history dataset has no rows for this place.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="app eh-page sl-page">
      <h1>
        {pageTitle(series)} <span className="sl-h1-sub">· {stateLabel(state)}</span>
      </h1>
      <p className="eh-lede">
        {series === "registration"
          ? `How many people in ${us ? "the United States" : stateLabel(state)} were registered to vote at each federal election, how that compares with the people eligible, and how the rolls split by party.`
          : `How many people in ${us ? "the United States" : stateLabel(state)} voted at each federal election since 1976, and what share of those eligible that is.`}{" "}
        Every number opens its year below, with the working.
      </p>
      <SeriesNav state={state} series={series} year={selYear} />
      {series === "registration" ? <RegistrationBody state={state} rows={rows} selYear={selYear} /> : <TurnoutBody state={state} rows={rows} selYear={selYear} />}
      {us && statesYear != null ? (
        <section className="card sl-card" id="sec-states" aria-labelledby="sec-states-h">
          <h2 id="sec-states-h">
            {series === "registration" ? "Registered voters" : "Turnout"} by state, {statesYear}
          </h2>
          <p className="sl-note">Each state opens its own series at the same year. Sort by a column with its header button.</p>
          <StatesTable series={series} year={statesYear} years={yearsWith} />
        </section>
      ) : null}
      <SourceBlock uses={sources} working={working} />
    </div>
  );
}
