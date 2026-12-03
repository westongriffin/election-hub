import { Suspense, lazy, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { UsMap } from "./components/UsMap";
import { LineChart, type Series } from "./components/LineChart";
import { PartyChart } from "./components/PartyChart";
import { Tiles, type Tile } from "./components/Tiles";
import { GovernorCard, HouseCard, PartyChips, PresidentCard, SenateCard } from "./components/Contests";
import { CycleTable, StateTable } from "./components/Tables";
import { Notes } from "./components/Notes";
import { LiveBanner } from "./components/LiveBanner";
import { RegistrationChart, registrationCells } from "./components/RegistrationChart";
import { LegislatureCard } from "./components/LegislatureCard";
import { BalanceCard } from "./components/BalanceCard";
import { StatewideCard } from "./components/StatewideCard";
import { raceSummary } from "./components/Tables";
import { governorPrior, liveHouseSeats, senatePrior, senatePriorFor } from "./lib/balance";
import { LIVE_YEAR, OFFICE_META, PARTY_META, YEARS, liveFile, margin, n, stateCycle, stateList, stateName, statePartyVotes, usCycle, usPartyVotes, yearsFor } from "./lib/data";
import { getSnapshot, startLive, subscribe } from "./lib/liveStore";
import { usePage, useRoute } from "./lib/route";
import type { Office } from "./lib/types";

const OFFICES: Office[] = ["house", "senate", "president", "governor", "legislature"];

// The 2028 forecast is its own chunk: the history pages never load the model or the poll file.
const Forecast2028 = lazy(() => import("./pages/Forecast2028").then((m) => ({ default: m.Forecast2028 })));

const DARK_QUERY = "(prefers-color-scheme: dark)";
function subscribeSystemDark(cb: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const systemDarkSnapshot = () => window.matchMedia(DARK_QUERY).matches;

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark" | null>(() => {
    try {
      return (localStorage.getItem("theme") as "light" | "dark" | null) ?? null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try {
      if (theme) localStorage.setItem("theme", theme);
      else localStorage.removeItem("theme");
    } catch {
      /* private mode */
    }
  }, [theme]);
  // Follow the system setting live when no theme is forced (the 2028 map ramp is chosen from this).
  const systemDark = useSyncExternalStore(subscribeSystemDark, systemDarkSnapshot);
  const isDark = theme ? theme === "dark" : systemDark;
  return { isDark, toggle: () => setTheme(isDark ? "light" : "dark") };
}

type Theme = ReturnType<typeof useTheme>;

export function App() {
  const page = usePage();
  const theme = useTheme();
  if (page === "forecast")
    return (
      <Suspense fallback={<div className="app muted">Loading the 2028 forecast…</div>}>
        <Forecast2028 isDark={theme.isDark} onToggleTheme={theme.toggle} />
      </Suspense>
    );
  return <HistoryApp theme={theme} />;
}

function HistoryApp({ theme }: { theme: Theme }) {
  const [route, go] = useRoute();
  const { abbr, office } = route;
  const { isDark, toggle } = theme;
  const [mode, setMode] = useState<"votes" | "share">("votes");
  const live = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => startLive(), []);

  const years = yearsFor(office);
  const liveSettling = route.year === LIVE_YEAR && (live.loading || !live.file);
  const year = route.year != null && (years.includes(route.year) || liveSettling) ? route.year : years[years.length - 1];
  const isLive = year === LIVE_YEAR;

  // Keep an explicit year valid for the office (president = every four years). Wait for the live file before judging 2026.
  useEffect(() => {
    if (liveSettling) return;
    if (route.year != null && !years.includes(route.year)) {
      const nearest = [...years].sort((a, b) => Math.abs(a - route.year!) - Math.abs(b - route.year!))[0];
      go({ year: nearest });
    }
  }, [office, route.year, years, go, liveSettling]);

  useEffect(() => {
    document.title = abbr ? `${stateName[abbr]} · Election Hub` : "Election Hub";
  }, [abbr]);

  const yearIdx = years.indexOf(year);
  const prevYear = years[yearIdx - 1];
  const title = abbr ? stateName[abbr] : "United States";

  // Series for the voters-over-time chart (certified cycles only).
  const voterSeries = useMemo<Series[]>(() => {
    const get = (y: number) => (abbr ? stateCycle(abbr, y) : usCycle(y));
    return [
      { id: "reg", label: "Registered voters (official)", color: "var(--I)", values: YEARS.map((y) => get(y)?.reg ?? null) },
      { id: "vep", label: "Voting-eligible population", color: "var(--O)", dashed: true, values: YEARS.map((y) => get(y)?.vep || null) },
      { id: "voters", label: "Voters (ballots counted)", color: "var(--G)", values: YEARS.map((y) => get(y)?.voters ?? null) },
    ];
  }, [abbr]);

  const partyCells = useMemo(
    () =>
      years.map((y) => {
        const c = abbr ? stateCycle(abbr, y) : usCycle(y);
        const pv = abbr ? statePartyVotes(c as ReturnType<typeof stateCycle>, office) : usPartyVotes(c as ReturnType<typeof usCycle>, office);
        return pv ? { year: y, parties: pv.parties, total: pv.total } : { year: y, parties: null, total: null };
      }),
    // live.file changes the 2026 cell
    [abbr, office, years, live.file],
  );

  const regCells = useMemo(() => registrationCells(abbr, office, years.filter((y) => y >= 2000)), [abbr, office, years, live.file]);
  const regStatesNote = abbr
    ? stateCycle(abbr, 2024)?.partyReg || stateCycle(abbr, 2022)?.partyReg
      ? `${stateName[abbr]} registers voters by party.`
      : `${stateName[abbr]} does not register voters by party, so there is nothing to compare.`
    : "Sum of the roughly 30 states that register voters by party, counting only states with this race that cycle.";

  const cur = abbr ? stateCycle(abbr, year) : usCycle(year);
  const prev = prevYear != null ? (abbr ? stateCycle(abbr, prevYear) : usCycle(prevYear)) : undefined;
  const curPv = abbr ? statePartyVotes(cur as ReturnType<typeof stateCycle>, office) : usPartyVotes(cur as ReturnType<typeof usCycle>, office);
  const prevPv = abbr ? statePartyVotes(prev as ReturnType<typeof stateCycle>, office) : usPartyVotes(prev as ReturnType<typeof usCycle>, office);
  const sc = abbr ? (cur as ReturnType<typeof stateCycle>) : undefined;
  const uc = !abbr ? (cur as ReturnType<typeof usCycle>) : undefined;

  const vepRate = sc ? sc.vepRate : uc && uc.vep && uc.voters ? (uc.voters / uc.vep) * 100 : null;
  const prevSc = abbr ? (prev as ReturnType<typeof stateCycle>) : undefined;
  const prevUc = !abbr ? (prev as ReturnType<typeof usCycle>) : undefined;
  const prevVepRate = prevSc ? prevSc.vepRate : prevUc && prevUc.vep && prevUc.voters ? (prevUc.voters / prevUc.vep) * 100 : null;
  const liveState = abbr && isLive ? liveFile()?.states[abbr] : undefined;

  // The office-vote tile names an independent or third-party winner's lead rather than a D-R margin.
  const tileMargin = () => {
    if (abbr && (office === "senate" || office === "governor")) {
      const r = raceSummary(abbr, office, year);
      if (r && r.party !== "D" && r.party !== "R" && r.marginPct != null) return `${PARTY_META[r.party].label} +${r.marginPct.toFixed(1)} pts`;
      if (r && r.status === "Decided in runoff") return `${PARTY_META[r.party].label} won the runoff`;
    }
    return marginText(margin(curPv));
  };

  const tiles: Tile[] = [
    {
      label: "Registered voters",
      value: cur?.reg,
      prev: prev?.reg,
      prevLabel: String(prevYear),
      sub: isLive
        ? "Official 2026 registration counts are published by the EAC in 2027."
        : cur?.reg == null
          ? year < 2004
            ? sc?.regCpsPct != null
              ? `No official count before 2004. CPS survey: ${sc.regCpsPct.toFixed(1)}% of adults reported registered.`
              : "No official count before 2004."
            : abbr === "ND"
              ? "North Dakota has no voter registration."
              : "Not reported."
          : sc?.regMissing
            ? `${sc.regN} of ${(sc.regN ?? 0) + sc.regMissing} jurisdictions reporting (EAC).`
            : uc
              ? uc.regStates >= 50
                ? "Official EAC counts. North Dakota has no registration."
                : `Official EAC counts, ${uc.regStates} of 50 states reporting.`
              : "Official EAC count, all jurisdictions.",
    },
    {
      label: "Voters",
      value: cur?.voters,
      prev: isLive ? null : prev?.voters,
      prevLabel: String(prevYear),
      sub: isLive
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
            ? uc.votersBallots === uc.votersStates
              ? "Ballots counted, all states."
              : `${uc.votersBallots} states' ballots counted; ${uc.votersStates - uc.votersBallots} use highest-office vote.`
            : "—",
    },
    {
      label: "Turnout (VEP)",
      value: vepRate ?? null,
      prev: isLive ? null : (prevVepRate ?? null),
      prevLabel: String(prevYear),
      format: "percent",
      sub: isLive ? `Partial. Eligible population ${n(cur?.vep)} (UF estimate).` : cur?.vep ? `Voting-eligible population ${n(cur.vep)}.` : "No eligible-population estimate before 1980.",
    },
    {
      label: `${OFFICE_META[office].short} vote`,
      value: curPv?.total ?? null,
      prev: isLive ? null : (prevPv?.total ?? null),
      prevLabel: String(prevYear),
      sub: curPv
        ? `${tileMargin()}${uc?.[office] && "states" in uc[office]! ? ` · ${(uc[office] as { states: number }).states} states${isLive ? " counted" : ""}` : ""}`
        : isLive
          ? "No count for this state yet."
          : "Not on the ballot.",
    },
  ];

  const mapCaption = isLive
    ? `${year} ${OFFICE_META[office].short} count so far. Gray states have no feed or no race yet.`
    : office === "senate"
      ? `${year} Senate races. Gray states had no regular Senate election.`
      : office === "president"
        ? `${year} presidential vote by state.`
        : office === "governor"
          ? `${year} governor races. Gray states had no governor election.`
          : office === "legislature"
            ? `${year} state legislative vote, both chambers combined. Gray states had no even-year election or no data.`
            : `${year} U.S. House vote, all districts combined.`;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Election Hub
        </div>
        <nav className="crumbs" aria-label="Breadcrumb">
          {abbr ? (
            <>
              <button type="button" onClick={() => go({ abbr: null })}>
                United States
              </button>
              <span aria-hidden="true">›</span>
              <strong>{stateName[abbr]}</strong>
            </>
          ) : (
            <strong>United States</strong>
          )}
        </nav>
        <div className="topbar-right">
          <a className="fc-navlink fc-navlink-2028" href="#/2028">
            2028 forecast
          </a>
          <select className="select" value={abbr ?? ""} aria-label="Jump to a state" onChange={(e) => go({ abbr: e.target.value || null })}>
            <option value="">All states (national)</option>
            {stateList.map((s) => (
              <option key={s.abbr} value={s.abbr}>
                {s.name}
              </option>
            ))}
          </select>
          <button type="button" className="icon-btn" onClick={toggle} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} title="Toggle theme">
            {isDark ? "☀︎" : "☾"}
          </button>
        </div>
      </header>

      <LiveBanner status={live} onOpen={() => go({ year: LIVE_YEAR, office: office === "president" ? "house" : office })} active={isLive} />

      <div className="filters" role="group" aria-label="Filters">
        <div className="seg" role="group" aria-label="Office">
          {OFFICES.map((o) => (
            <button key={o} type="button" aria-pressed={office === o} onClick={() => go({ office: o })}>
              {OFFICE_META[o].label}
            </button>
          ))}
        </div>
        <div className="yearctl">
          <button type="button" aria-label="Previous cycle" disabled={yearIdx <= 0} onClick={() => go({ year: years[yearIdx - 1] })}>
            ‹
          </button>
          <input type="range" min={0} max={years.length - 1} step={1} value={Math.max(0, yearIdx)} aria-label="Election year" aria-valuetext={String(year)} onChange={(e) => go({ year: years[Number(e.target.value)] })} />
          <button type="button" aria-label="Next cycle" disabled={yearIdx >= years.length - 1} onClick={() => go({ year: years[yearIdx + 1] })}>
            ›
          </button>
          <span className="year">
            {year}
            {isLive ? <span className="live-dot" title="Live, unofficial" /> : null}
          </span>
        </div>
        <div className="seg" role="group" aria-label="Party chart units">
          <button type="button" aria-pressed={mode === "votes"} onClick={() => setMode("votes")}>
            Votes
          </button>
          <button type="button" aria-pressed={mode === "share"} onClick={() => setMode("share")}>
            Share
          </button>
        </div>
        <p className="filter-note">{OFFICE_META[office].note}</p>
      </div>

      <h1 style={{ marginBottom: 12 }}>
        {title} · {year}
        {isLive ? <span className="badge-live">Unofficial · counting</span> : null}
      </h1>
      <Tiles tiles={tiles} />

      <div className="grid" style={{ marginTop: 16 }}>
        {!abbr && office !== "legislature" ? <BalanceCard year={year} /> : null}
        {!abbr ? (
          <div className="card span-7">
            <div className="card-head">
              <h2>
                {OFFICE_META[office].label} margin by state, {year}
              </h2>
              <p>Click a state to drill in.</p>
            </div>
            <UsMap
              selected={abbr}
              onSelect={(a) => go({ abbr: a })}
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
                    return { margin: null, total: null, leader: `${hs.seats.D} D – ${hs.seats.R} R`, leaderLabel: "Seats", sub: `${hs.called} of ${hs.seatsTotal} called, no vote totals yet` };
                }
                // A historical race decided in a runoff: the November vote does not show the winner, so paint by winner.
                if (!isLive && race?.status === "Decided in runoff")
                  return { margin: null, total: pv?.total ?? null, status: "called" as const, leader: race.name, party: race.party, byWinner: true, sub: "Won the runoff; shaded by winner, not the November vote" };
                // An independent or third-party winner has no D-R sign: no margin shade, its own color, lead in `sub`.
                const nonMajor = race != null && dr == null;
                return {
                  margin: isLive || nonMajor ? m : margin(pv),
                  sub: race && dr == null && race.marginPct != null ? `${isLive && !race.called ? "Leads" : "Won"} by ${race.marginPct.toFixed(1)} pts` : undefined,
                  total: pv?.total ?? null,
                  status: race ? (race.runoff ? "runoff" : race.called ? "called" : "leading") : null,
                  leader: race ? race.name : undefined,
                  party: race ? race.party : null,
                };
              }}
            />
          </div>
        ) : null}

        <div className={`card ${abbr ? "span-6" : "span-5"}`}>
          <div className="card-head">
            <h2>{OFFICE_META[office].label} vote by party</h2>
            <p>
              {mode === "share" ? "Share of the office vote" : "Votes"} · every cycle {years[0]}–{years[years.length - 1]}
              {years.includes(LIVE_YEAR) ? " (2026 partial)" : ""}
            </p>
          </div>
          <PartyChart cells={partyCells} mode={mode} highlightYear={year} onPickYear={(y) => go({ year: y })} height={abbr ? 260 : 300} />
          {curPv ? (
            <div style={{ marginTop: 12 }}>
              <PartyChips parties={curPv.parties} total={curPv.total} seats={office === "house" && sc?.house ? sc.house.seats : office === "house" && uc?.house ? uc.house.seats : undefined} />
            </div>
          ) : null}
        </div>

        <div className={`card ${abbr ? "span-6" : "span-12"}`}>
          <div className="card-head">
            <h2>Registered voters and voters, every two years</h2>
            <p>Official registration from 2004. Ballots counted from 1980; highest-office vote before that. 2026 is added once certified.</p>
          </div>
          <LineChart years={YEARS} series={voterSeries} highlightYear={year} onPickYear={(y) => go({ year: y })} height={abbr ? 260 : 280} />
        </div>

        <div className="card span-12">
          <div className="card-head">
            <h2>Registered by party vs. votes by party · {OFFICE_META[office].label}</h2>
            <p>{regStatesNote} Registration is the state's roll nearest each election (Ballotpedia compilation of state election offices).</p>
          </div>
          <RegistrationChart cells={regCells} highlightYear={year} onPickYear={(y) => go({ year: y })} />
        </div>

        {abbr ? (
          <>
            {isLive ? (
              <>
                <SenateCard c={sc?.senate ?? null} year={year} live={liveState?.senate} prior={(special) => senatePrior(abbr, special)} />
                <HouseCard c={sc?.house ?? null} year={year} live={liveState?.house} />
                <GovernorCard c={sc?.governor ?? null} live={liveState?.governor} year={year} prior={governorPrior(abbr, year)} />
              </>
            ) : (
              <>
                <PresidentCard c={sc?.president ?? null} year={year} />
                <SenateCard
                  c={sc?.senate ?? null}
                  year={year}
                  prior={(special) => senatePriorFor(abbr, year, special)}
                />
                <HouseCard c={sc?.house ?? null} year={year} />
                <GovernorCard c={sc?.governor ?? null} year={year} prior={governorPrior(abbr, year)} />
              </>
            )}
            {!isLive ? <StatewideCard list={sc?.statewide} year={year} /> : null}
            <LegislatureCard l={sc?.legislature} year={year} abbr={abbr} />
            <div className="card span-12">
              <div className="card-head">
                <h2>{stateName[abbr]}, cycle by cycle</h2>
                <p>Party columns are the {OFFICE_META[office].label} vote. Click a row to change the year.</p>
              </div>
              <CycleTable abbr={abbr} office={office} year={year} years={years} onPickYear={(y) => go({ year: y })} />
            </div>
          </>
        ) : (
          <>
            <div className="card span-12">
              <div className="card-head">
                <h2>States in {year}</h2>
                <p>Click a column to sort, a row to open the state.</p>
              </div>
              <StateTable office={office} year={year} selected={abbr} onPick={(a) => go({ abbr: a })} />
            </div>
            <div className="card span-12">
              <div className="card-head">
                <h2>Nation, cycle by cycle</h2>
                <p>Sums of the 50 states and D.C. Party columns are the {OFFICE_META[office].label} vote.</p>
              </div>
              <CycleTable abbr={null} office={office} year={year} years={years} onPickYear={(y) => go({ year: y })} />
            </div>
          </>
        )}
        <Notes />
      </div>
    </div>
  );
}

function marginText(m: number | null) {
  if (m == null) return "";
  if (Math.abs(m) < 0.0005) return "Tied";
  return `${m > 0 ? "Republican" : "Democratic"} +${(Math.abs(m) * 100).toFixed(1)} pts`;
}
