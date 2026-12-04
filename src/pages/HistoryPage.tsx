// The history page (#/us and #/state/XX, with ?office=&year=): results for one office and year, nationally or in one
// state. Its own chunk, because it imports the whole history dataset (src/data/elections.json, through src/lib/data.ts).
// Per-state files (data/races/XX.json, data/statewide/XX.json, data/local/<year>/XX.json) and data/races/US.json add
// person links, every House district, statewide offices, ballot measures, local counts and electoral votes.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { UsMap } from "../components/UsMap";
import { LineChart, type Series } from "../components/LineChart";
import { PartyChart } from "../components/PartyChart";
import { Tiles, type Tile } from "../components/Tiles";
import { GovernorCard, HouseCard, PartyChips, PresidentCard, SenateCard, type CardCtx } from "../components/Contests";
import { CycleTable, StateTable, raceSummary } from "../components/Tables";
import { Notes } from "../components/Notes";
import { LiveBanner } from "../components/LiveBanner";
import { RegistrationChart, registrationCells } from "../components/RegistrationChart";
import { LegislatureCard } from "../components/LegislatureCard";
import { BalanceCard } from "../components/BalanceCard";
import { BallotMeasuresCard, StatewideCard } from "../components/StatewideCard";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { LocalCard } from "../components/history-page/LocalCard";
import { DownballotCard } from "../components/history-page/DownballotCard";
import { EvStrip } from "../components/history-page/EvStrip";
import { CountyMapSlot, type CountyOffice } from "../components/history-page/CountyMapSlot";
import { contestedSenateHolder, governorPrior, holderClass, liveHouseSeats, senateClassOf, senatePrior, senatePriorFor } from "../lib/balance";
import {
  LIVE_YEAR,
  OFFICE_META,
  PARTY_META,
  YEARS,
  liveFile,
  margin,
  stateCycle,
  statePartyVotes,
  stateName,
  usCycle,
  usPartyVotes,
  yearsFor,
} from "../lib/data";
import { getSnapshot, startLive, subscribe } from "../lib/liveStore";
import { getRouteSnapshot, navigate, raceId, type Extra, type RouteOf } from "../lib/route";
import { loadIndex, loadRaces, loadStatewide, useData } from "../lib/fetchData";
import { fmtDate, fmtInt, fmtMargin } from "../lib/format";
import type { DatumRef } from "../lib/links";
import type { DataIndex, StateRaces } from "../lib/datafiles";
import { findGeneral, leadLabel, raceRef } from "../lib/history-page/refs";
import { registrationRef, turnoutRef as turnoutRefFor, voteSources, votersRef } from "../lib/maps-tables/refs";
import type { Office, StateCycle, UsCycle } from "../lib/types";
import "../styles/history-page.css";

const OFFICES: Office[] = ["house", "senate", "president", "governor", "legislature"];
const COUNTY_OFFICES: Office[] = ["president", "senate", "governor"];

type Patch = {
  abbr?: string | null;
  office?: Office;
  year?: number | null;
  map?: "counties" | null;
};

/**
 * Change the history view. A different state is a new page (pushes a history entry); office, year and the map view
 * are view settings (replace the entry), so the year slider and office buttons never flood the Back button.
 * Other view settings in the address (the States table's sort and filter) are kept.
 */
function go(patch: Patch, opts: { replace?: boolean } = {}) {
  const cur = getRouteSnapshot().route;
  const view = cur.page === "state" || cur.page === "us" ? cur : null;
  const curAbbr = cur.page === "state" ? cur.state : null;
  const abbr = "abbr" in patch ? (patch.abbr ?? null) : curAbbr;
  const office = patch.office ?? view?.office ?? null;
  const year = "year" in patch ? (patch.year ?? null) : (view?.year ?? null);
  const extra: Extra = { ...(view?.extra ?? {}) };
  if ("map" in patch) {
    if (patch.map) extra.map = patch.map;
    else delete extra.map;
  }
  const ex = Object.keys(extra).length ? { extra } : {};
  navigate(abbr ? { page: "state", state: abbr, office, year, ...ex } : { page: "us", office, year, ...ex }, opts);
}

/** States that elect governors in odd years (their races are in data/statewide/XX.json). */
const ODD_GOVERNOR_STATES = new Set(["KY", "LA", "MS", "NJ", "VA"]);

/** The year nearest to `y` that has a race for the office. */
function nearestYear(years: number[], y: number): number {
  return [...years].sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0];
}

/** "D +4.2" for a party-vote margin (margin() is R minus D as a fraction of the total). */
const marginText = (m: number | null): string => (m == null ? "" : fmtMargin(-m * 100));

export type HistoryPageProps = { route: RouteOf<"us"> | RouteOf<"state"> };

export default function HistoryPage({ route }: HistoryPageProps) {
  const abbr = route.page === "state" ? route.state : null;
  const office: Office = OFFICES.includes(route.office as Office) ? (route.office as Office) : "house";
  const [mode, setMode] = useState<"votes" | "share">("votes");
  const live = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => startLive(), []);

  const years = yearsFor(office);
  // Wait for the 2026 file before judging a 2026 address; if it fails, fall back to the latest certified year.
  const liveSettling = route.year === LIVE_YEAR && live.loading;
  const year = route.year != null && (years.includes(route.year) || liveSettling) ? route.year : years[years.length - 1];
  const isLive = year === LIVE_YEAR;
  const countiesWanted = route.extra?.map === "counties" && COUNTY_OFFICES.includes(office);

  // Per-state and national data files (cached per session; already-loaded files render at once).
  const racesFile = useData<StateRaces>(() => loadRaces(abbr!), abbr ? `data/races/${abbr}.json` : null);
  const statewideFile = useData<StateRaces>(() => loadStatewide(abbr!), abbr ? `data/statewide/${abbr}.json` : null);
  const wantUs = office === "president" || (abbr != null && year % 4 === 0 && !isLive);
  const usFile = useData<StateRaces>(() => loadRaces("US"), wantUs ? "data/races/US.json" : null);
  const index = useData<DataIndex>(loadIndex, "data/index.json");

  // Keep an explicit year valid for the office (president = every four years), replacing the entry so Back still
  // leaves the page. Wait for the live file before judging 2026. An unknown office is dropped the same way.
  useEffect(() => {
    if (route.office != null && !OFFICES.includes(route.office as Office)) {
      navigate({ ...route, office: null }, { replace: true });
      return;
    }
    if (liveSettling) return;
    // Odd-year governor races (KY, LA, MS, NJ, VA) are not in the even-year history views: open the contest (one
    // state) or the governor page for that year (national) instead of moving to an even year with no such race.
    if (route.year != null && route.year % 2 === 1 && office === "governor" && !years.includes(route.year)) {
      const id = `${route.year}-${abbr}-governor`;
      if (abbr && ODD_GOVERNOR_STATES.has(abbr) && (statewideFile.status === "idle" || statewideFile.status === "loading")) return;
      if (abbr && statewideFile.status === "ok" && statewideFile.data.races.some((r) => r.id === id)) navigate({ page: "race", id }, { replace: true });
      else if (abbr) navigate({ page: "office", office: "governor", state: abbr, year: null }, { replace: true });
      else navigate({ page: "office", office: "governor", state: null, year: route.year }, { replace: true });
      return;
    }
    if (route.year != null && !years.includes(route.year)) go({ year: nearestYear(years, route.year) }, { replace: true });
  }, [route, years, liveSettling, statewideFile.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Office buttons keep an explicit year only when the new office has a race that year (worked out before navigating).
  const pickOffice = useCallback(
    (o: Office) => {
      const ys = yearsFor(o);
      go({
        office: o,
        year: route.year != null && !ys.includes(route.year) ? nearestYear(ys, route.year) : route.year,
      });
    },
    [route.year],
  );

  const yearIdx = years.indexOf(year);
  const prevYear = years[yearIdx - 1];
  const title = abbr ? stateName[abbr] : "United States";
  usePageMeta({ title: `${title} · ${OFFICE_META[office].label} ${year}` });

  // Series for the voters-over-time chart (certified cycles only).
  const voterSeries = useMemo<Series[]>(() => {
    const get = (y: number) => (abbr ? stateCycle(abbr, y) : usCycle(y));
    return [
      {
        id: "reg",
        label: "Registered voters (official)",
        color: "var(--I)",
        values: YEARS.map((y) => get(y)?.reg ?? null),
      },
      {
        id: "vep",
        label: "Voting-eligible population",
        color: "var(--O)",
        dashed: true,
        values: YEARS.map((y) => get(y)?.vep || null),
      },
      {
        id: "voters",
        label: "Voters (ballots counted)",
        color: "var(--G)",
        values: YEARS.map((y) => get(y)?.voters ?? null),
      },
    ];
  }, [abbr]);

  const partyCells = useMemo(
    () =>
      years.map((y) => {
        const c = abbr ? stateCycle(abbr, y) : usCycle(y);
        const pv = abbr ? statePartyVotes(c as StateCycle | undefined, office) : usPartyVotes(c as UsCycle | undefined, office);
        return pv ? { year: y, parties: pv.parties, total: pv.total } : { year: y, parties: null, total: null };
      }),
    // live.file changes the 2026 cell
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [abbr, office, years, live.file],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const regCells = useMemo(
    () =>
      registrationCells(
        abbr,
        office,
        years.filter((y) => y >= 2000),
      ),
    [abbr, office, years, live.file],
  );
  const regStatesNote = abbr
    ? stateCycle(abbr, 2024)?.partyReg || stateCycle(abbr, 2022)?.partyReg
      ? `${stateName[abbr]} registers voters by party.`
      : `${stateName[abbr]} does not register voters by party, so there is nothing to compare.`
    : "Sum of the roughly 30 states that register voters by party, counting only states with this race that cycle.";

  const cur = abbr ? stateCycle(abbr, year) : usCycle(year);
  const prev = prevYear != null ? (abbr ? stateCycle(abbr, prevYear) : usCycle(prevYear)) : undefined;
  const curPv = abbr ? statePartyVotes(cur as StateCycle | undefined, office) : usPartyVotes(cur as UsCycle | undefined, office);
  const prevPv = abbr ? statePartyVotes(prev as StateCycle | undefined, office) : usPartyVotes(prev as UsCycle | undefined, office);
  const sc = abbr ? (cur as StateCycle | undefined) : undefined;
  const uc = !abbr ? (cur as UsCycle | undefined) : undefined;

  const vepRate = sc ? sc.vepRate : uc && uc.vep && uc.voters ? (uc.voters / uc.vep) * 100 : null;
  const prevSc = abbr ? (prev as StateCycle | undefined) : undefined;
  const prevUc = !abbr ? (prev as UsCycle | undefined) : undefined;
  const prevVepRate = prevSc ? prevSc.vepRate : prevUc && prevUc.vep && prevUc.voters ? (prevUc.voters / prevUc.vep) * 100 : null;
  const liveState = abbr && isLive ? liveFile()?.states[abbr] : undefined;

  // ----- Links behind the numbers -----
  const races = racesFile.status === "ok" ? racesFile.data.races : null;
  const ctx: CardCtx | null = abbr ? { state: abbr, year, races } : null;
  // The series pages at this year's working (as the year-by-year tables link), so the clicked figure is on the page.
  const regSeriesRef: DatumRef = { kind: "series", state: abbr ?? "US", series: "registration" };
  const turnoutSeriesRef: DatumRef = { kind: "series", state: abbr ?? "US", series: "turnout" };
  const regRef: DatumRef = isLive ? regSeriesRef : registrationRef(abbr, year);
  const turnoutRef: DatumRef = turnoutRefFor(abbr, office, year);
  const votersTileRef: DatumRef = votersRef(abbr, office, year, cur);
  /** The page behind the office's vote: a state's race (or House/legislature office page), or the national office page. */
  const officeVoteRef: DatumRef = abbr
    ? office === "president" || office === "senate" || office === "governor"
      ? raceRef(findGeneral(races, year, office), year, abbr, office)
      : { kind: "office", office, state: abbr, year }
    : { kind: "office", office, year };
  const prevOfficeRef: DatumRef | undefined =
    prevYear == null ? undefined : abbr ? { kind: "state", state: abbr, office, year: prevYear } : { kind: "us", office, year: prevYear };

  /** The previous race for the seat a Senate contest is for: the seat holder's election (regular or special). */
  const senatePriorRace = (special: boolean): DatumRef | undefined => {
    if (!abbr) return undefined;
    const h = contestedSenateHolder(stateCycle(abbr, year - 2)?.senateSeats, year, special);
    if (!h) return undefined;
    const regular = holderClass(h) === senateClassOf(h.year);
    const id = raceId({
      year: h.year,
      state: abbr,
      office: "senate",
      seat: regular ? null : "special",
    });
    if (races && !races.some((r) => r.id === id)) {
      const alt = raceId({
        year: h.year,
        state: abbr,
        office: "senate",
        seat: regular ? "special" : null,
      });
      return races.some((r) => r.id === alt) ? { kind: "race", id: alt } : undefined;
    }
    return { kind: "race", id };
  };

  // The office-vote tile names an independent or third-party winner's lead rather than a D-R margin.
  const tileMargin = (): string => {
    if (abbr && (office === "senate" || office === "governor")) {
      const r = raceSummary(abbr, office, year);
      if (r && r.party !== "D" && r.party !== "R" && r.marginPct != null) return leadLabel(r.party, r.marginPct);
      if (r && r.status === "Decided in runoff") return `${PARTY_META[r.party].label} won the runoff`;
    }
    return marginText(margin(curPv));
  };

  // National Senate and governor totals add up only the states with a race: say so, and compare only like with like.
  const usSumOffice = !abbr && (office === "senate" || office === "governor") && uc?.[office] ? (uc[office] as { states: number }) : null;
  const prevUsStates =
    !abbr && (office === "senate" || office === "governor") ? ((prevUc?.[office] as { states: number } | null | undefined)?.states ?? null) : null;
  const sameStates = !usSumOffice || prevUsStates === usSumOffice.states;

  const registeredSub: ReactNode = isLive ? (
    "Official 2026 registration counts are published by the EAC in 2027."
  ) : cur?.reg == null ? (
    year < 2004 ? (
      sc?.regCpsPct != null ? (
        <>
          No official count before 2004. <DrillLink to={regRef}>CPS survey: {sc.regCpsPct.toFixed(1)}%</DrillLink> of adults reported registered.
        </>
      ) : (
        "No official count before 2004."
      )
    ) : abbr === "ND" ? (
      "North Dakota has no voter registration."
    ) : (
      "Not reported."
    )
  ) : sc?.regMissing ? (
    <>
      {sc.regN} of {(sc.regN ?? 0) + sc.regMissing} jurisdictions reporting (<DrillLink to={{ kind: "source", id: "eavs" }}>EAC</DrillLink>).
    </>
  ) : uc ? (
    uc.regStates >= 50 ? (
      <>
        Official <DrillLink to={{ kind: "source", id: "eavs" }}>EAC</DrillLink> counts. North Dakota has no registration.
      </>
    ) : (
      <>
        Official <DrillLink to={{ kind: "source", id: "eavs" }}>EAC</DrillLink> counts, {uc.regStates} of 50 states reporting.
      </>
    )
  ) : (
    <>
      Official <DrillLink to={{ kind: "source", id: "eavs" }}>EAC</DrillLink> count, all jurisdictions.
    </>
  );

  const votersSub: ReactNode = isLive
    ? sc
      ? sc.voters != null
        ? "Unofficial. Highest-office vote counted so far."
        : "No count available for this state yet."
      : uc && uc.voters != null
        ? `Unofficial. Highest-office vote counted so far in ${uc.votersStates} states.`
        : "No counts yet."
    : sc
      ? sc.votersKind === "ballots"
        ? "Ballots counted."
        : sc.voters != null
          ? "Vote for highest office (no ballots-counted total published)."
          : "—"
      : uc && uc.voters != null
        ? uc.votersBallots === 0
          ? "Vote for the highest office on the ballot (no ballots-counted totals before 1980)."
          : uc.votersBallots === uc.votersStates
            ? "Ballots counted, all states."
            : `${uc.votersBallots} states' ballots counted; ${uc.votersStates - uc.votersBallots} use highest-office vote.`
        : "—";

  const turnoutSub: ReactNode = isLive ? (
    <>
      Partial. Eligible population <DrillLink to={turnoutRef}>{fmtInt(cur?.vep)}</DrillLink> (UF estimate).
    </>
  ) : cur?.vep ? (
    <>
      Voting-eligible population <DrillLink to={turnoutRef}>{fmtInt(cur.vep)}</DrillLink>.
    </>
  ) : (
    "No eligible-population estimate before 1980."
  );

  const officeSub: ReactNode = curPv ? (
    <>
      <DrillLink to={officeVoteRef}>{tileMargin()}</DrillLink>
      {usSumOffice ? (
        <>
          {" "}
          combined D–R margin across those races (not a national vote)
          {isLive ? (
            <>
              {" "}
              · <DrillLink to={{ kind: "office", office, year }}>{usSumOffice.states} states counted</DrillLink>
            </>
          ) : null}
        </>
      ) : uc?.[office] && "states" in uc[office]! ? (
        <>
          {" · "}
          <DrillLink to={{ kind: "office", office, year }}>
            {(uc[office] as { states: number }).states} states
            {isLive ? " counted" : ""}
          </DrillLink>
        </>
      ) : null}
    </>
  ) : isLive ? (
    "No count for this state yet."
  ) : (
    "Not on the ballot."
  );

  const tiles: Tile[] = [
    {
      label: "Registered voters",
      value: cur?.reg,
      prev: prev?.reg,
      prevLabel: String(prevYear),
      to: regRef,
      unit: "registered voters",
      sub: registeredSub,
    },
    {
      label: "Voters",
      value: cur?.voters,
      prev: isLive ? null : prev?.voters,
      prevLabel: String(prevYear),
      to: votersTileRef,
      unit: "voters",
      sub: votersSub,
    },
    {
      label: "Turnout (share of eligible citizens)",
      value: vepRate ?? null,
      prev: isLive ? null : (prevVepRate ?? null),
      prevLabel: String(prevYear),
      format: "percent",
      to: turnoutRef,
      unit: "of the voting-eligible population voted",
      sub: turnoutSub,
    },
    {
      label: usSumOffice ? `Votes in the ${usSumOffice.states} ${OFFICE_META[office].short} races` : `${OFFICE_META[office].short} vote`,
      value: curPv?.total ?? null,
      prev: isLive || !sameStates ? null : (prevPv?.total ?? null),
      prevLabel: String(prevYear),
      to: officeVoteRef,
      prevTo: prevOfficeRef,
      unit: "votes",
      sub: officeSub,
    },
  ];

  const mapCaption = isLive
    ? `${year} ${OFFICE_META[office].short} count so far. Hatched states have no race; dotted states have no count yet.`
    : office === "senate"
      ? `${year} Senate races. Hatched states had no regular Senate election.`
      : office === "president"
        ? `${year} presidential vote by state.`
        : office === "governor"
          ? `${year} governor races. Hatched states had no governor election.`
          : office === "legislature"
            ? `${year} state legislative vote, both chambers combined. Hatched states had no even-year election or no data.`
            : `${year} U.S. House vote, all districts combined.`;

  // County maps exist for president, Senate and governor in the years data/index.json lists (any year until it loads).
  const countyYears = index.status === "ok" ? index.data.county?.[office] : undefined;
  const countyAvailable = COUNTY_OFFICES.includes(office) && (countyYears == null || countyYears.includes(year));
  const countiesOn = countiesWanted && countyAvailable;

  const yearOptions = years.includes(year) ? years : [...years, year].sort((a, b) => a - b);
  const openLabel = office === "president" || office === "legislature" ? "View 2026 U.S. House results" : `View 2026 ${OFFICE_META[office].label} results`;

  // ----- State page: contest cards, selected office first; offices with no race collapse into one line -----
  let contestBlock: ReactNode = null;
  if (abbr && ctx) {
    const has: Record<Exclude<Office, "legislature">, boolean> = {
      president: !isLive && Boolean(sc?.president),
      senate: isLive ? Boolean(liveState?.senate?.length) : Boolean(sc?.senate?.length),
      house: isLive ? Boolean(sc?.house || liveState?.house) : Boolean(sc?.house),
      governor: isLive ? Boolean(liveState?.governor || sc?.governor) : Boolean(sc?.governor),
    };
    const usRace = usFile.status === "ok" ? usFile.data.races.find((r) => r.year === year && r.office === "president" && r.stage === "general") : null;
    const cards: Record<Exclude<Office, "legislature">, ReactNode> = {
      president: <PresidentCard key="president" c={sc?.president ?? null} ctx={ctx} ev={usRace?.ev?.[abbr] ?? null} usRace={usRace} />,
      senate: isLive ? (
        <SenateCard
          key="senate"
          c={sc?.senate ?? null}
          ctx={ctx}
          live={liveState?.senate}
          prior={(special) => senatePrior(abbr, special)}
          priorRace={senatePriorRace}
        />
      ) : (
        <SenateCard key="senate" c={sc?.senate ?? null} ctx={ctx} prior={(special) => senatePriorFor(abbr, year, special)} priorRace={senatePriorRace} />
      ),
      house: <HouseCard key="house" c={sc?.house ?? null} ctx={ctx} live={isLive ? liveState?.house : undefined} />,
      governor: (
        <GovernorCard key="governor" c={sc?.governor ?? null} ctx={ctx} live={isLive ? liveState?.governor : undefined} prior={governorPrior(abbr, year)} />
      ),
    };
    const order: Exclude<Office, "legislature">[] = ["president", "senate", "house", "governor"];
    if (office !== "legislature") order.sort((a, b) => (a === office ? -1 : b === office ? 1 : 0));
    const shown = order.filter((o) => has[o]);
    const missing = order.filter((o) => !has[o]);
    const NAMES: Record<string, string> = {
      president: "presidential",
      senate: "U.S. Senate",
      house: "U.S. House",
      governor: "governor",
    };
    contestBlock = (
      <section className="span-12 hp-contests" aria-label={`${stateName[abbr]} contests in ${year}`}>
        {racesFile.status === "error" || racesFile.status === "missing" ? (
          <DataStatus state={racesFile} what={`${stateName[abbr]}'s race file (person links and House districts)`} retry={racesFile.retry} />
        ) : null}
        {shown.length ? <div className="hp-contest-grid">{shown.map((o) => cards[o])}</div> : null}
        {missing.length ? (
          <p className="hp-empty-line">
            No{" "}
            {missing.map((o, i) => (
              <span key={o}>
                {i ? (i === missing.length - 1 ? " or " : ", ") : ""}
                <DrillLink to={{ kind: "office", office: o, state: abbr }} title={`Every ${NAMES[o]} election in ${stateName[abbr]}`}>
                  {NAMES[o]}
                </DrillLink>
              </span>
            ))}{" "}
            race{isLive ? " or no count yet" : ""} in {stateName[abbr]} in {year}
            {missing.includes("president") && year % 4 !== 0 ? " (not a presidential year)" : ""}.
            {!sc?.legislature ? (
              <>
                {" "}
                {abbr === "NE"
                  ? "Nebraska's unicameral legislature is nonpartisan and not included."
                  : `No state legislative election in the dataset for ${year}.`}
              </>
            ) : null}
          </p>
        ) : null}
      </section>
    );
  }

  const sideTiles = (
    <div className={`span-4 hp-side${office === "president" ? " hp-side--pres" : ""}`}>
      {office === "president" ? (
        <div className="card hp-ev-card">
          <EvStrip year={year} file={usFile} />
        </div>
      ) : null}
      <Tiles tiles={tiles} compact />
      {/* Down-ballot counts fill the column so it ends level with the map on wide screens. */}
      <DownballotCard year={year} index={index} placement="side" />
    </div>
  );

  return (
    <div className="app hp">
      <div className="filters hp-filters" role="group" aria-label="View settings">
        <div className="seg" role="group" aria-label="Office">
          {OFFICES.map((o) => (
            <button key={o} type="button" aria-pressed={office === o} onClick={() => pickOffice(o)}>
              {OFFICE_META[o].label}
            </button>
          ))}
        </div>
        <div className="yearctl hp-yearctl" role="group" aria-label="Election year">
          <button type="button" aria-label="Previous election year" disabled={yearIdx <= 0} onClick={() => go({ year: years[yearIdx - 1] })}>
            <span aria-hidden="true">‹</span>
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(0, years.length - 1)}
            step={1}
            value={Math.max(0, yearIdx)}
            aria-label="Election year slider"
            aria-valuetext={String(year)}
            onChange={(e) => go({ year: years[Number(e.target.value)] }, { replace: true })}
          />
          <button
            type="button"
            aria-label="Next election year"
            disabled={yearIdx < 0 || yearIdx >= years.length - 1}
            onClick={() => go({ year: years[yearIdx + 1] })}
          >
            <span aria-hidden="true">›</span>
          </button>
          <label className="hp-year-select">
            <span className="sr-only">Election year</span>
            <select className="select" value={year} onChange={(e) => go({ year: Number(e.target.value) })}>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="seg" role="group" aria-label="Party chart units">
          <button type="button" aria-pressed={mode === "votes"} onClick={() => setMode("votes")}>
            Votes
          </button>
          <button type="button" aria-pressed={mode === "share"} onClick={() => setMode("share")}>
            Share
          </button>
        </div>
        {COUNTY_OFFICES.includes(office) ? (
          abbr ? (
            <div className="seg" role="group" aria-label="Map">
              <button
                type="button"
                aria-pressed={countiesOn && countyAvailable}
                disabled={!countyAvailable}
                title={countyAvailable ? undefined : `No county results for ${year}`}
                onClick={() => go({ map: countiesOn ? null : "counties" })}
              >
                County map
              </button>
            </div>
          ) : (
            <div className="seg" role="group" aria-label="Map">
              <button type="button" aria-pressed={!countiesOn || !countyAvailable} onClick={() => go({ map: null })}>
                States
              </button>
              <button
                type="button"
                aria-pressed={countiesOn && countyAvailable}
                disabled={!countyAvailable}
                title={countyAvailable ? undefined : `No county results for ${year}`}
                onClick={() => go({ map: "counties" })}
              >
                Counties
              </button>
            </div>
          )
        ) : null}
        <p className="filter-note">
          {OFFICE_META[office].note} Years with this race: {years[0]}–{years[years.length - 1]}
          {office === "president"
            ? ", every four years"
            : office === "legislature"
              ? ", even years (odd-year states under the next even year)"
              : ", every two years"}
          .
        </p>
      </div>

      <LiveBanner
        status={live}
        onOpen={() =>
          go({
            year: LIVE_YEAR,
            office: office === "president" || office === "legislature" ? "house" : office,
          })
        }
        active={isLive}
        openLabel={openLabel}
      />

      <h1 className="hp-h1">
        <span>
          {title} · <DrillLink to={{ kind: "year", year }}>{year}</DrillLink>
        </span>
        {isLive ? (
          <span className="badge-live hp-badge">
            Unofficial
            {live.file ? ` · as of ${fmtDate(live.file.generatedAt)}` : ""}
          </span>
        ) : null}
      </h1>

      {isLive && live.loading ? (
        // The 2026 view has nothing to show until the file is in; a screen-tall placeholder keeps the page from jumping.
        <p className="muted eh-data-loading hp-wait" role="status">
          Loading the unofficial 2026 count…
        </p>
      ) : (
        <>
          {abbr ? <Tiles tiles={tiles} compact /> : null}

          <div className="grid hp-grid">
            {!abbr ? (
              <>
                {countiesOn ? (
                  <CountyMapSlot className="span-8" office={office as CountyOffice} year={year} state={null} />
                ) : (
                  <div className="card span-8 hp-map-card">
                    <div className="card-head">
                      <h2 id="hp-map-h">
                        <DrillLink to={{ kind: "office", office, year }}>{OFFICE_META[office].label}</DrillLink> margin by state, {year}
                      </h2>
                      <p>Select a state to open it.</p>
                    </div>
                    <UsMap
                      selected={abbr}
                      office={office}
                      year={year}
                      caption={mapCaption}
                      paint={isLive && office !== "house" ? "projection" : "margin"}
                      value={(a) => {
                        const pv = statePartyVotes(stateCycle(a, year), office);
                        const race = office === "senate" || office === "governor" ? raceSummary(a, office, year) : null;
                        // Live: signed lead of a D or R leader. An independent or other-party leader has no D-R sign, so the lead goes in `sub`.
                        const dr = race?.party === "D" ? -1 : race?.party === "R" ? 1 : null;
                        const m = race?.marginPct != null ? (dr != null ? dr * (race.marginPct / 100) : null) : margin(pv);
                        // Live House: a state whose districts are called but have no vote totals yet (CA, AK) shows its seat split.
                        if (isLive && office === "house" && (!pv || !pv.total)) {
                          const hs = liveHouseSeats(a);
                          if (hs && hs.seats.D + hs.seats.R + hs.seats.I + hs.seats.O > 0)
                            return {
                              margin: null,
                              total: null,
                              leader: `${hs.seats.D} D – ${hs.seats.R} R`,
                              leaderLabel: "Seats",
                              sub: `${hs.called} of ${hs.seatsTotal} called, no vote totals yet`,
                            };
                        }
                        // A historical race decided in a runoff: the November vote does not show the winner, so paint by winner.
                        if (!isLive && race?.status === "Decided in runoff")
                          return {
                            margin: null,
                            total: pv?.total ?? null,
                            status: "called" as const,
                            leader: race.name,
                            party: race.party,
                            byWinner: true,
                            sub: "Won the runoff; shaded by winner, not the November vote",
                          };
                        // An independent or third-party winner has no D-R sign: no margin shade, its own color, lead in `sub`.
                        const nonMajor = race != null && dr == null;
                        return {
                          margin: isLive || nonMajor ? m : margin(pv),
                          sub:
                            race && dr == null && race.marginPct != null
                              ? `${isLive && !race.called ? "Leads" : "Won"} by ${race.marginPct.toFixed(1)} pts`
                              : undefined,
                          total: pv?.total ?? null,
                          status: race ? (race.runoff ? "runoff" : race.called ? "called" : "leading") : null,
                          leader: race ? race.name : undefined,
                          party: race ? race.party : null,
                        };
                      }}
                    />
                  </div>
                )}
                {sideTiles}
                {office !== "legislature" ? <BalanceCard year={year} /> : null}
              </>
            ) : (
              <>
                {countiesOn ? <CountyMapSlot className="span-12" office={office as CountyOffice} year={year} state={abbr} /> : null}
                {office === "legislature" ? <LegislatureCard l={sc?.legislature} year={year} abbr={abbr} /> : null}
                {contestBlock}
                <StatewideCard state={abbr} year={year} file={statewideFile} />
                <BallotMeasuresCard state={abbr} year={year} file={statewideFile} />
                <LocalCard state={abbr} year={year} index={index} />
                {office !== "legislature" ? <LegislatureCard l={sc?.legislature} year={year} abbr={abbr} /> : null}
              </>
            )}

            <div className={`card ${abbr ? "span-6" : `span-12${office === "president" ? " hp-party--pres" : ""}`}`}>
              <div className="card-head">
                <h2 id="hp-party-h">
                  <DrillLink to={abbr ? { kind: "office", office, state: abbr } : { kind: "office", office }}>{OFFICE_META[office].label}</DrillLink> vote by
                  party
                </h2>
                <p>
                  {mode === "share" ? "Share of the office vote" : "Votes"} · every cycle {years[0]}–{years[years.length - 1]}
                  {years.includes(LIVE_YEAR) ? " (2026 partial)" : ""}
                </p>
              </div>
              <PartyChart
                cells={partyCells}
                mode={mode}
                highlightYear={year}
                onPickYear={(y) => go({ year: y })}
                height={abbr ? 260 : 300}
                office={office}
                state={abbr ?? "US"}
                sources={[...new Set([...voteSources(office, years[0] ?? 1976), ...voteSources(office, 2024), ...(years.includes(LIVE_YEAR) ? voteSources(office, LIVE_YEAR) : [])])]}
              />
              {curPv ? (
                <div className="hp-chips-wrap">
                  <PartyChips
                    parties={curPv.parties}
                    total={curPv.total}
                    seats={office === "house" && sc?.house ? sc.house.seats : office === "house" && uc?.house ? uc.house.seats : undefined}
                    ctx={{
                      state: abbr,
                      office,
                      year,
                      numbersTo: officeVoteRef,
                    }}
                  />
                  {office === "legislature" ? <p className="muted small hp-note">Shares are of both chambers' vote combined.</p> : null}
                </div>
              ) : null}
            </div>


            {/* Presidential view, 880-1159px: the side column already holds the electoral votes and tiles, so the
                down-ballot card sits here beside the party chart instead (CSS shows one of the two). */}
            {!abbr && office === "president" ? <DownballotCard year={year} index={index} placement="flow" /> : null}

            <div className={`card ${abbr ? "span-6" : "span-12"}`}>
              <div className="card-head">
                <h2>
                  <DrillLink to={regSeriesRef}>Registered voters</DrillLink> and <DrillLink to={turnoutSeriesRef}>voters</DrillLink>, every two years
                </h2>
                <p>Official registration from 2004. Ballots counted from 1980; highest-office vote before that. 2026 is added once certified.</p>
              </div>
              <LineChart
                years={YEARS}
                series={voterSeries}
                highlightYear={year}
                onPickYear={(y) => go({ year: y })}
                height={abbr ? 260 : 280}
                state={abbr ?? "US"}
                title="Registered voters and voters, every two years"
                sources={["eavs", "uf-turnout"]}
              />
            </div>

            <div className="card span-12">
              <div className="card-head">
                <h2>Registered by party vs. votes by party · {OFFICE_META[office].label}</h2>
                <p>
                  {regStatesNote} Registration is the state's roll nearest each election (
                  <DrillLink to={{ kind: "source", id: "ballotpedia-reg" }}>Ballotpedia compilation</DrillLink> of state election offices).
                </p>
              </div>
              <RegistrationChart cells={regCells} highlightYear={year} onPickYear={(y) => go({ year: y })} state={abbr ?? "US"} office={office} />
            </div>

            {abbr ? (
              <div className="card span-12">
                <div className="card-head">
                  <h2 id="hp-cycle-h">
                    <DrillLink to={{ kind: "office", office, state: abbr }}>
                      {stateName[abbr]}, {OFFICE_META[office].label}
                    </DrillLink>{" "}
                    cycle by cycle
                  </h2>
                  <p>Party columns are the {OFFICE_META[office].label} vote. Select a year to change the view.</p>
                </div>
                <CycleTable abbr={abbr} office={office} year={year} years={years} onPickYear={(y) => go({ year: y })} labelledBy="hp-cycle-h" />
              </div>
            ) : (
              <>
                <div className="card span-12">
                  <div className="card-head">
                    <h2 id="hp-states-h">States in {year}</h2>
                    <p>Select a column to sort, a state to open it.</p>
                  </div>
                  <StateTable office={office} year={year} selected={abbr} onPick={(a) => go({ abbr: a })} labelledBy="hp-states-h" />
                </div>
                <div className="card span-12">
                  <div className="card-head">
                    <h2 id="hp-nation-h">
                      <DrillLink to={{ kind: "office", office }}>Nation</DrillLink>, cycle by cycle
                    </h2>
                    <p>Sums of the 50 states and D.C. Party columns are the {OFFICE_META[office].label} vote.</p>
                  </div>
                  <CycleTable abbr={null} office={office} year={year} years={years} onPickYear={(y) => go({ year: y })} labelledBy="hp-nation-h" />
                </div>
              </>
            )}
            <Notes liveAsOf={live.file?.generatedAt ?? null} />
          </div>
        </>
      )}
    </div>
  );
}
