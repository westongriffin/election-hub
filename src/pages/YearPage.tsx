import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { RouteOf } from "../lib/route";
import type { Race, StateRaces } from "../lib/datafiles";
import { officeLabel, stateLabel, type DatumRef } from "../lib/links";
import { loadYear, useData } from "../lib/fetchData";
import { fmtInt, fmtPct } from "../lib/format";
import { LIVE_YEAR } from "../lib/data";
import { balanceOfPower, sum } from "../lib/balance";
import { getSnapshot, startLive, subscribe } from "../lib/liveStore";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import {
  CandName,
  FlipBadge,
  LoadProblems,
  LoadProgress,
  PartyTag,
  SourceBlock,
  YearStepper,
} from "../components/office/common";
import { SortTable } from "../components/office/SortTable";
import {
  LOCAL_INDEX_PATH,
  STATES,
  loadLocalIndex,
  localCoverage,
  useMany,
  type FileReq,
  type LocalIndex,
} from "../lib/office-year-balance/load";
import {
  byYearDesc,
  candPct,
  contestTitle,
  findFlips,
  isFinal,
  isMeasure,
  marginText,
  outcome,
  stageLabel,
  type Flip,
} from "../lib/office-year-balance/races";
import { senateFlipFor } from "../lib/office-year-balance/seats";
import { extraOf, setExtra } from "../lib/office-year-balance/view";
import "../styles/office-year-balance.css";

export type YearPageProps = { route: RouteOf<"year"> };

const FIRST = 1976;
const LAST = LIVE_YEAR;
const CHAMBER_OF: Record<string, "senate" | "house" | "governor"> = {
  senate: "senate",
  house: "house",
  governor: "governor",
};

/** Roughly how many offices a year's table lists (even years since 2006 have about 26), to reserve its height. */
function expectedOffices(year: number): number {
  if (year % 2) return year >= 2003 ? 13 : 7;
  return year >= 2006 ? 26 : 15;
}

const fileLabel = (path: string) => {
  const y = /data\/years\/(\d{4})\.json$/.exec(path);
  if (y) return `the ${y[1]} results file`;
  if (/data\/races\/US\.json$/.test(path)) return "the national presidential results";
  const m = /data\/(races|statewide)\/([A-Z]{2})\.json$/.exec(path);
  return m
    ? `${stateLabel(m[2])} ${m[1] === "races" ? "federal and governor results" : "statewide results"}`
    : path;
};

type StateYear = {
  st: string;
  races: Race[];
  president: Race[];
  senate: Race[];
  house: Race[];
  governor: Race[];
  statewide: Race[];
  measures: Race[];
  primaries: Race[];
};

function group(st: string, races: Race[]): StateYear {
  const g: StateYear = {
    st,
    races,
    president: [],
    senate: [],
    house: [],
    governor: [],
    statewide: [],
    measures: [],
    primaries: [],
  };
  for (const r of races) {
    if (r.stage === "primary") g.primaries.push(r);
    else if (r.office === "president") g.president.push(r);
    else if (r.office === "senate") g.senate.push(r);
    else if (r.office === "house") g.house.push(r);
    else if (r.office === "governor") g.governor.push(r);
    else if (isMeasure(r)) g.measures.push(r);
    else g.statewide.push(r);
  }
  return g;
}

/** One contest as a line: what it was (link), the winner (candidate) and the margin (link). */
function ContestLine({ r, flip }: { r: Race; flip?: Flip }) {
  const o = outcome(r);
  const m = marginText(r, o);
  return (
    <li>
      <span className="oyb-what">
        <DrillLink to={{ kind: "race", id: r.id }}>{contestTitle(r)}</DrillLink>
        {r.stage !== "general" || r.special ? (
          <span className="oyb-sub"> · {stageLabel(r)}</span>
        ) : null}
      </span>
      {isMeasure(r) ? (
        <DrillLink to={{ kind: "race", id: r.id }}>
          {r.measure?.passed == null
            ? "Result unknown"
            : r.measure.passed
              ? "Passed"
              : "Failed"}
        </DrillLink>
      ) : o.winner ? (
        <span className="oyb-cand">
          <CandName c={o.winner} race={r} />{" "}
          <PartyTag
            party={o.winner.party}
            to={{ office: r.office, year: r.year, state: r.state }}
          />
          {o.others.length ? (
            <span className="oyb-muted">and {o.others.length} more</span>
          ) : null}
        </span>
      ) : o.advanced.length ? (
        <span className="oyb-muted">To a runoff</span>
      ) : (
        <span className="oyb-muted">No winner recorded</span>
      )}
      {m !== "—" ? (
        <DrillLink to={{ kind: "race", id: r.id }}>{m}</DrillLink>
      ) : null}
      {flip ? (
        <FlipBadge from={flip.from} to={flip.to} prevRaceId={flip.prevId} />
      ) : null}
    </li>
  );
}

function StateDetails({
  g,
  year,
  open,
  onToggle,
  local,
  flips,
  loading,
}: {
  g: StateYear;
  year: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  local: LocalIndex | null;
  flips: Map<string, Flip>;
  /** The state files are still loading: counts show "…" (the row keeps its place and height). */
  loading: boolean;
}) {
  const loc = localCoverage(local, year, g.st);
  const houseWins = { D: 0, R: 0, other: 0 };
  for (const r of g.house) {
    const w = outcome(r).winner;
    if (!w || r.stage === "primary") continue;
    if (w.party === "D") houseWins.D += 1;
    else if (w.party === "R") houseWins.R += 1;
    else houseWins.other += 1;
  }
  const houseGenerals = g.house.filter(
    (r) => r.stage === "general" && !r.special,
  ).length;
  const office = (o: string): DatumRef => ({ kind: "office", office: o, state: g.st, year });
  const stateYear: DatumRef = { kind: "state", state: g.st, year };
  const nSenate = g.senate.length;
  // Each count opens its list: the office in this state that year, the state's page, or the local list.
  const facts: { key: string; text: string; to: DatumRef }[] = [];
  if (g.president.length)
    facts.push({ key: "p", text: "President", to: g.president.length === 1 ? { kind: "race", id: g.president[0].id } : office("president") });
  if (nSenate) facts.push({ key: "s", text: `Senate${nSenate > 1 ? ` (${nSenate})` : ""}`, to: office("senate") });
  if (houseGenerals) facts.push({ key: "h", text: `${houseGenerals} House`, to: office("house") });
  if (g.governor.length) facts.push({ key: "g", text: "Governor", to: office("governor") });
  if (g.statewide.length) facts.push({ key: "sw", text: `${g.statewide.length} statewide`, to: stateYear });
  if (g.measures.length)
    facts.push({ key: "m", text: `${g.measures.length} ${g.measures.length === 1 ? "measure" : "measures"}`, to: office("ballot_measure") });
  if (g.primaries.length)
    facts.push({ key: "pr", text: `${g.primaries.length} ${g.primaries.length === 1 ? "primary" : "primaries"}`, to: stateYear });
  if (loc.races) facts.push({ key: "l", text: `${fmtInt(loc.races)} local`, to: { kind: "local", state: g.st, year } });
  const nothing = !g.races.length && !loc.races;
  const bodyId = `oyb-st-body-${g.st}`;
  return (
    // A disclosure with the state's name and counts as links beside the toggle (links cannot sit inside <summary>).
    <div className={`oyb-details oyb-state${open ? " is-open" : ""}`} id={`oyb-st-${g.st}`}>
      <div className="oyb-state-head">
        <button
          type="button"
          className="oyb-state-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={`${stateLabel(g.st)}: ${open ? "hide" : "show"} every contest`}
          onClick={() => onToggle(!open)}
        >
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <strong>
          <DrillLink to={stateYear}>{stateLabel(g.st)}</DrillLink>
        </strong>
        <span className="oyb-summary-facts">
          {loading
            ? "…"
            : nothing
            ? "Nothing in the data"
            : facts.map((f, i) => (
                <span key={f.key}>
                  {i ? " · " : ""}
                  <DrillLink to={f.to}>{f.text}</DrillLink>
                </span>
              ))}
        </span>
      </div>
      {open && loading ? (
        <div className="oyb-details-body" id={bodyId}>
          <p className="oyb-muted">Loading {stateLabel(g.st)}'s {year} contests…</p>
        </div>
      ) : open ? (
        <div className="oyb-details-body" id={bodyId}>
          <p className="oyb-note">
            <DrillLink to={{ kind: "state", state: g.st, year }}>
              {stateLabel(g.st)} in {year}
            </DrillLink>
            {" · "}
            <DrillLink to={{ kind: "local", state: g.st, year }}>
              Local contests
            </DrillLink>
            {": "}
            {loc.text}
          </p>
          {g.president.length || g.senate.length || g.governor.length ? (
            <div>
              <h3>Federal and governor</h3>
              <ul className="oyb-contest-list">
                {[...g.president, ...g.senate, ...g.governor]
                  .sort(byYearDesc)
                  .map((r) => (
                    <ContestLine key={r.id} r={r} flip={flips.get(r.id)} />
                  ))}
              </ul>
            </div>
          ) : null}
          {g.house.length ? (
            <div>
              <h3>
                <DrillLink
                  to={{ kind: "office", office: "house", state: g.st, year }}
                >
                  U.S. House
                </DrillLink>
                :{" "}
                {houseWins.D ? (
                  <DrillLink
                    to={{
                      kind: "party",
                      party: "D",
                      office: "house",
                      year,
                      state: g.st,
                    }}
                  >
                    {houseWins.D} D
                  </DrillLink>
                ) : (
                  "0 D"
                )}
                {", "}
                {houseWins.R ? (
                  <DrillLink
                    to={{
                      kind: "party",
                      party: "R",
                      office: "house",
                      year,
                      state: g.st,
                    }}
                  >
                    {houseWins.R} R
                  </DrillLink>
                ) : (
                  "0 R"
                )}
                {houseWins.other ? `, ${houseWins.other} other` : ""}
              </h3>
              <ul className="oyb-contest-list">
                {g.house
                  .slice()
                  .sort(byYearDesc)
                  .map((r) => (
                    <ContestLine key={r.id} r={r} flip={flips.get(r.id)} />
                  ))}
              </ul>
            </div>
          ) : null}
          {g.statewide.length ? (
            <div>
              <h3>Other statewide offices</h3>
              <ul className="oyb-contest-list">
                {g.statewide
                  .slice()
                  .sort((a, b) =>
                    contestTitle(a).localeCompare(contestTitle(b)),
                  )
                  .map((r) => (
                    <ContestLine key={r.id} r={r} flip={flips.get(r.id)} />
                  ))}
              </ul>
            </div>
          ) : null}
          {g.measures.length ? (
            <div>
              <h3>
                <DrillLink
                  to={{
                    kind: "office",
                    office: "ballot_measure",
                    state: g.st,
                    year,
                  }}
                >
                  Ballot measures
                </DrillLink>
              </h3>
              <ul className="oyb-contest-list">
                {g.measures.map((r) => (
                  <ContestLine key={r.id} r={r} />
                ))}
              </ul>
            </div>
          ) : null}
          {g.primaries.length ? (
            <details className="oyb-details">
              <summary>
                <strong>
                  {g.primaries.length} {g.primaries.length === 1 ? "primary" : "primaries"}
                </strong>
              </summary>
              <div className="oyb-details-body">
                <ul className="oyb-contest-list">
                  {g.primaries.map((r) => (
                    <ContestLine key={r.id} r={r} />
                  ))}
                </ul>
              </div>
            </details>
          ) : null}
          {!g.races.length ? (
            <p className="oyb-note">
              No federal, governor or statewide contests for {stateLabel(g.st)}{" "}
              in {year} are in the data.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function YearPage({ route }: YearPageProps) {
  const { year } = route;
  const live = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (year === LIVE_YEAR) startLive();
  }, [year]);
  const inRange = year >= FIRST && year <= LAST;
  // One file for the whole year (data/years/YYYY.json: every state's contests of the year, plus the earlier general
  // elections of the same offices for flips), not the 103 race and statewide files.
  const reqs = useMemo<FileReq<StateRaces>[]>(
    // The year file includes data/races/US.json's contests too (the national presidential contest for the President
    // card), so loading races/US.json as well would list that contest twice.
    () => (inRange ? [{ path: `data/years/${year}.json`, load: () => loadYear(year) }] : []),
    [inRange, year],
  );
  const many = useMany(reqs, inRange ? `year-${year}` : "none");
  const idx = useData(
    loadLocalIndex,
    inRange && year >= 2016 && year % 2 === 0 ? LOCAL_INDEX_PATH : null,
  );
  const local = idx.status === "ok" ? idx.data : null;
  const files = useMemo(() => [...many.ok.values()], [many.ok]);
  const races = useMemo(
    () =>
      many.finished
        ? files.flatMap((f) => f.races.filter((r) => r.year === year))
        : [],
    [files, year, many.finished],
  );
  const flips = useMemo(() => {
    // Flips need the contest history, not just this year's: use every final contest of the offices on the ballot.
    if (!many.finished) return new Map<string, Flip>();
    const offices = new Set(races.map((r) => r.office));
    const hist = files.flatMap((f) =>
      f.races.filter(
        (r) => offices.has(r.office) && r.year <= year && r.year >= year - 8,
      ),
    );
    const out = findFlips(hist);
    for (const r of races) {
      if (r.office !== "senate" || !isFinal(r)) continue;
      const w = outcome(r);
      if (!w.winner || w.others.length) continue;
      const f = senateFlipFor(
        r.state,
        r.year,
        Boolean(r.special),
        w.winner.party,
      );
      if (f) out.set(r.id, f);
    }
    return out;
  }, [files, races, year, many.finished]);
  const groups = useMemo(() => {
    const by = new Map<string, Race[]>();
    for (const r of races) {
      if (r.state === "US") continue;
      const l = by.get(r.state);
      if (l) l.push(r);
      else by.set(r.state, [r]);
    }
    return STATES.map((st) => group(st, by.get(st) ?? []));
  }, [races]);
  const usPres = races.find(
    (r) => r.state === "US" && r.office === "president",
  );
  const bop = useMemo(
    () => (inRange ? balanceOfPower(year) : []),
    [year, inRange, live.file],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  const openParam = extraOf(route, "state")?.toUpperCase() ?? null;
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(openParam ? [openParam] : []),
  );
  useEffect(() => {
    if (openParam)
      setOpen((s) => (s.has(openParam) ? s : new Set([...s, openParam])));
  }, [openParam]);
  useEffect(() => {
    if (!openParam || !many.finished) return;
    document
      .getElementById(`oyb-st-${openParam}`)
      ?.scrollIntoView({ block: "start" });
  }, [openParam, many.finished]);

  usePageMeta({ title: `${year} elections` });

  const officeTable = useMemo(() => {
    const m = new Map<
      string,
      { office: string; label: string; contests: number; states: Set<string> }
    >();
    for (const r of races) {
      if (r.stage === "primary" || r.state === "US") continue;
      const e = m.get(r.office) ?? {
        office: r.office,
        label:
          r.office === "ballot_measure"
            ? "Ballot measures"
            : r.office === "retention"
              ? "Judicial retention"
              : officeLabel(r.office),
        contests: 0,
        states: new Set<string>(),
      };
      e.contests += 1;
      e.states.add(r.state);
      m.set(r.office, e);
    }
    const order = ["president", "senate", "house", "governor"];
    return [...m.values()].sort((a, b) => {
      const ia = order.indexOf(a.office);
      const ib = order.indexOf(b.office);
      return (
        (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) ||
        b.contests - a.contests ||
        a.label.localeCompare(b.label)
      );
    });
  }, [races]);

  const years: number[] = [];
  for (let y = FIRST; y <= LAST; y++) years.push(y);
  const yearRef = (y: number): DatumRef => ({ kind: "year", year: y });

  if (!inRange) {
    return (
      <div className="app eh-page oyb">
        <h1>{year} elections</h1>
        <div className="card oyb-empty-card" role="status">
          <p>
            <strong>No results for {year}.</strong> The data covers {FIRST} to{" "}
            {LAST}.{" "}
            {year === 2028 ? (
              <>
                For 2028, see the{" "}
                <DrillLink to={{ kind: "f2028" }}>
                  2028 presidential forecast
                </DrillLink>{" "}
                and the{" "}
                <DrillLink to={{ kind: "f2028", sub: "senate" }}>
                  2028 Senate map
                </DrillLink>
                .
              </>
            ) : null}
          </p>
        </div>
        <YearStepper years={years} current={null} refFor={yearRef} />
      </div>
    );
  }

  const fed = bop.length > 0;
  const total = races.filter((r) => r.state !== "US").length;
  const finals = races.filter(
    (r) => r.state !== "US" && r.stage !== "primary",
  ).length;
  const srcIds = [...new Set(races.map((r) => r.src))];
  if (local && year >= 2016 && year % 2 === 0) srcIds.push("medsl-local");
  const localTotal = local?.totals?.[String(year)];
  const presW = usPres ? outcome(usPres).winner : null;

  return (
    <div className="app eh-page oyb">
      <h1>{year} elections</h1>
      <p className="eh-lede">
        {many.finished
          ? total
            ? `Everything on the ballot in ${year} that this site has: ${fmtInt(finals)} general-election contests and runoffs${total - finals ? ` and ${fmtInt(total - finals)} primaries` : ""} in ${groups.filter((g) => g.races.length).length} states${localTotal?.races ? `, plus ${fmtInt(localTotal.races)} local contests` : ""}. Every name, number and state opens its page.`
            : `No contests from ${year} are in the data.`
          : `Everything on the ballot in ${year} that this site has: … general-election contests and runoffs and … primaries in … states${localTotal?.races ? `, plus ${fmtInt(localTotal.races)} local contests` : ""}. Every name, number and state opens its page.`}
        {year % 2 === 1
          ? " Odd years have few contests: governors in Kentucky, Louisiana, Mississippi, New Jersey and Virginia, some state courts and ballot measures, and special elections."
          : ""}
      </p>
      <YearStepper years={years} current={year} refFor={yearRef} />
      <LoadProblems
        failed={many.failed}
        missing={many.missing}
        retry={many.retry}
        label={fileLabel}
      />
      {year === LIVE_YEAR ? (
        <p className="oyb-note">
          2026 results are unofficial until certified.{" "}
          <DrillLink to={{ kind: "us", year: LIVE_YEAR }}>
            2026 national map
          </DrillLink>
        </p>
      ) : null}

      {fed || usPres ? (
        <section className="oyb-section" aria-labelledby="oyb-fed-h">
          <h2 id="oyb-fed-h">Federal offices and governors</h2>
          <p className="oyb-sub-lede">
            Seats after the election; each count opens the seat-by-seat list.
          </p>
          <div className="oyb-cards">
            {usPres ? (
              <div className="card oyb-fed">
                <h3>
                  <DrillLink to={{ kind: "office", office: "president", year }}>
                    President
                  </DrillLink>
                </h3>
                {presW ? (
                  <p>
                    <span className="oyb-big">
                      <CandName c={presW} race={usPres} />
                    </span>{" "}
                    <PartyTag
                      party={presW.party}
                      to={{ office: "president", year }}
                    />
                  </p>
                ) : null}
                <dl className="oyb-kv">
                  {presW?.ev != null ? (
                    <>
                      <dt>Electoral votes</dt>
                      <dd>
                        <DrillLink to={{ kind: "race", id: usPres.id }}>
                          {presW.ev} of{" "}
                          {usPres.cands.reduce((a, c) => a + (c.ev ?? 0), 0)}
                        </DrillLink>
                      </dd>
                    </>
                  ) : null}
                  <dt>Popular vote</dt>
                  <dd>
                    <DrillLink to={{ kind: "race", id: usPres.id }}>
                      {marginText(usPres)} ({fmtPct(candPct(usPres, presW))})
                    </DrillLink>
                  </dd>
                  <dt>States won</dt>
                  <dd>
                    <DrillLink
                      to={{ kind: "office", office: "president", year }}
                    >
                      {
                        groups.filter((g) =>
                          g.president.some(
                            (r) => outcome(r).winner?.party === presW?.party,
                          ),
                        ).length
                      }{" "}
                      of 51
                    </DrillLink>
                  </dd>
                </dl>
              </div>
            ) : null}
            {bop.map((c) => {
              const key =
                c.label === "U.S. House"
                  ? "house"
                  : c.label === "Governors"
                    ? "governor"
                    : "senate";
              const D = c.called.D + c.leading.D + c.holdover.D;
              const R = c.called.R + c.leading.R + c.holdover.R;
              const other =
                sum(c.called) + sum(c.leading) + sum(c.holdover) - D - R;
              const contests = races.filter(
                (r) =>
                  r.office === key && r.stage !== "primary" && r.state !== "US",
              ).length;
              const nFlips = races.filter(
                (r) => r.office === key && flips.has(r.id),
              ).length;
              // First cycle on new district maps (2012, 2022, ...): seats can't be matched to the previous map, so a
              // same-seat flip count would be far too low. Say so instead of showing it (as the balance page does).
              const houseGen = races.filter(
                (r) => key === "house" && r.office === "house" && r.stage === "general" && r.state !== "US",
              );
              const newMap =
                houseGen.length > 0 &&
                houseGen.filter((r) => Number(r.era) === year).length > houseGen.length / 2;
              const leading = sum(c.leading);
              return (
                <div className="card oyb-fed" key={c.label}>
                  <h3>
                    <DrillLink to={{ kind: "balance", year, chamber: key }}>
                      {c.label}
                    </DrillLink>
                  </h3>
                  <p>
                    <span className="oyb-big">
                      <DrillLink
                        to={{ kind: "balance", year, chamber: key, party: "D" }}
                        aria-label={`${D} Democratic seats`}
                      >
                        D {D}
                      </DrillLink>
                      {" · "}
                      <DrillLink
                        to={{ kind: "balance", year, chamber: key, party: "R" }}
                        aria-label={`${R} Republican seats`}
                      >
                        R {R}
                      </DrillLink>
                      {other ? (
                        <>
                          {" · "}
                          <DrillLink
                            to={{
                              kind: "balance",
                              year,
                              chamber: key,
                              // The balance page filters I, O, or both ("other").
                              party:
                                c.called.O + c.leading.O + c.holdover.O === 0
                                  ? "I"
                                  : c.called.I + c.leading.I + c.holdover.I === 0
                                    ? "O"
                                    : "other",
                            }}
                            aria-label={`${other} independent and other seats`}
                          >
                            Other {other}
                          </DrillLink>
                        </>
                      ) : null}
                    </span>
                  </p>
                  <div className="oyb-bar" aria-hidden="true">
                    <i
                      style={{
                        width: `${(D / c.total) * 100}%`,
                        background: "var(--D)",
                      }}
                    />
                    <i
                      style={{
                        width: `${(other / c.total) * 100}%`,
                        background: "var(--I)",
                      }}
                    />
                    <i style={{ flex: 1 }} />
                    <i
                      style={{
                        width: `${(R / c.total) * 100}%`,
                        background: "var(--R)",
                      }}
                    />
                  </div>
                  <dl className="oyb-kv">
                    <dt>Contests</dt>
                    <dd>
                      {contests ? (
                        <DrillLink to={{ kind: "office", office: key, year }}>
                          {fmtInt(contests)}
                        </DrillLink>
                      ) : (
                        <span className="oyb-muted">
                          {many.finished ? "None" : "…"}
                        </span>
                      )}
                    </dd>
                    <dt>Majority</dt>
                    <dd>
                      <DrillLink to={{ kind: "balance", year, chamber: key }}>
                        {c.majority}
                      </DrillLink>
                    </dd>
                    {newMap ? (
                      <>
                        <dt>Flips</dt>
                        <dd className="oyb-muted">Not comparable (new district maps)</dd>
                      </>
                    ) : nFlips ? (
                      <>
                        <dt>Flips</dt>
                        <dd>
                          <DrillLink
                            to={{
                              kind: "balance",
                              year,
                              chamber: key,
                              status: "flipped",
                            }}
                          >
                            {fmtInt(nFlips)}
                          </DrillLink>
                        </dd>
                      </>
                    ) : null}
                    {leading ? (
                      <>
                        <dt>Leading only</dt>
                        <dd>
                          <DrillLink
                            to={{
                              kind: "balance",
                              year,
                              chamber: key,
                              status: "leading",
                            }}
                          >
                            {leading}
                          </DrillLink>
                        </dd>
                      </>
                    ) : null}
                    {c.uncalled ? (
                      <>
                        <dt>
                          {c.uncalledLabel
                            ? c.uncalledLabel.replace(/^./, (x) =>
                                x.toUpperCase(),
                              )
                            : "Undecided"}
                        </dt>
                        <dd>
                          <DrillLink
                            to={{
                              kind: "balance",
                              year,
                              chamber: key,
                              status: "undecided",
                            }}
                          >
                            {c.uncalled}
                          </DrillLink>
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {!many.finished ? (
        // The offices table's place while the files load (its estimated height), with the progress line inside it,
        // so the state list below is already where it will stay.
        <section className="oyb-section" aria-labelledby="oyb-off-h">
          <h2 id="oyb-off-h">Every office on the ballot</h2>
          <p className="oyb-sub-lede">
            General elections and runoffs by office; each opens the
            state-by-state list for {year}.
          </p>
          <div
            className="oyb-table-wait"
            style={{ ["--rows" as string]: String(expectedOffices(year)) }}
          >
            <LoadProgress
              done={many.done}
              total={many.total}
              what={`${year} results from every state`}
            />
          </div>
        </section>
      ) : officeTable.length ? (
        <section className="oyb-section" aria-labelledby="oyb-off-h">
          <h2 id="oyb-off-h">Every office on the ballot</h2>
          <p className="oyb-sub-lede">
            General elections and runoffs by office; each opens the
            state-by-state list for {year}.
          </p>
          <SortTable
            rows={officeTable}
            rowKey={(o) => o.office}
            caption={`Offices on the ballot in ${year}`}
            captionHidden
            sort={extraOf(route, "sort")}
            onSort={(s) => setExtra("sort", s)}
            tall={officeTable.length > 25}
            cols={[
              {
                key: "office",
                label: "Office",
                rowHeader: true,
                sort: (o) => o.label,
                cell: (o) => (
                  <DrillLink to={{ kind: "office", office: o.office, year }}>
                    {o.label}
                  </DrillLink>
                ),
              },
              {
                key: "n",
                label: "Contests",
                sort: (o) => o.contests,
                descFirst: true,
                cell: (o) => (
                  <DrillLink to={{ kind: "office", office: o.office, year }}>
                    {fmtInt(o.contests)}
                  </DrillLink>
                ),
              },
              {
                key: "s",
                label: "States",
                sort: (o) => o.states.size,
                descFirst: true,
                cell: (o) => (
                  <DrillLink to={{ kind: "office", office: o.office, year }}>
                    {fmtInt(o.states.size)}
                  </DrillLink>
                ),
              },
              ...(fed && officeTable.some((o) => CHAMBER_OF[o.office])
                ? [
                    {
                      key: "bal",
                      label: "Seats",
                      align: "left" as const,
                      cell: (o: { office: string }) =>
                        CHAMBER_OF[o.office] ? (
                          <DrillLink
                            to={{
                              kind: "balance",
                              year,
                              chamber: CHAMBER_OF[o.office],
                            }}
                          >
                            Balance of power
                          </DrillLink>
                        ) : null,
                    },
                  ]
                : []),
            ]}
          />
        </section>
      ) : null}

      <section className="oyb-section" aria-labelledby="oyb-states-h">
        <h2 id="oyb-states-h">State by state</h2>
        <p className="oyb-sub-lede">
          Open a state for every contest on its {year} ballot, with winners and
          margins, and its local coverage.
        </p>
        <div className="oyb-statebar">
          <button
            type="button"
            className="eh-btn"
            onClick={() => setOpen(new Set(STATES))}
            disabled={!many.finished}
          >
            Open every state
          </button>
          <button
            type="button"
            className="eh-btn"
            onClick={() => setOpen(new Set())}
            disabled={!open.size}
          >
            Close all
          </button>
        </div>
        {groups.map((g) => (
            <StateDetails
              key={g.st}
              g={g}
              year={year}
              local={local}
              flips={flips}
              loading={!many.finished}
              open={open.has(g.st)}
              onToggle={(o) =>
                setOpen((s) => {
                  if (o === s.has(g.st)) return s;
                  const n = new Set(s);
                  if (o) n.add(g.st);
                  else n.delete(g.st);
                  return n;
                })
              }
            />
          ))}
      </section>

      {year >= 2016 && year % 2 === 0 ? (
        <section className="oyb-section" aria-labelledby="oyb-local-h">
          <h2 id="oyb-local-h">
            <DrillLink to={{ kind: "office", office: "local" }}>
              Local contests
            </DrillLink>
          </h2>
          <DataStatus
            state={idx}
            what="the local results index"
            retry={idx.retry}
          />
          {local ? (
            <>
              <p className="oyb-sub-lede">
                {localTotal
                  ? `${fmtInt(localTotal.races)} local contests in ${localTotal.states} states, from MIT's Election Data and Science Lab.`
                  : "Local coverage for this year."}{" "}
                {local.note}
              </p>
              <nav
                className="oyb-chips"
                aria-label={`Local contests by state, ${year}`}
              >
                <ul>
                  {STATES.map((st) => {
                    const c = localCoverage(local, year, st);
                    return c.races ? (
                      <li key={st}>
                        <DrillLink
                          className="oyb-chip"
                          to={{ kind: "local", state: st, year }}
                          aria-label={`${stateLabel(st)}: ${c.text}`}
                        >
                          {st}{" "}
                          <span className="oyb-chip-n">{fmtInt(c.races)}</span>
                        </DrillLink>
                      </li>
                    ) : null;
                  })}
                </ul>
              </nav>
              <p className="oyb-note">
                Not covered in {year}:{" "}
                {STATES.filter((st) => !localCoverage(local, year, st).races)
                  .map(
                    (st) =>
                      `${stateLabel(st)} (${localCoverage(local, year, st).text.toLowerCase()})`,
                  )
                  .join("; ") || "none"}
                .
              </p>
            </>
          ) : null}
        </section>
      ) : (
        <p className="oyb-note">
          Local contests are covered for even years from 2016 only (November
          ballots, from MIT's Election Data and Science Lab).
        </p>
      )}

      <SourceBlock
        ids={srcIds}
        asOf={
          files
            .map((f) => f.generatedAt)
            .sort()
            .pop() ?? null
        }
        notes={[
          fed
            ? "Seat totals come from the same counts as the balance-of-power bars: election winners, with party switches applied for the Senate and the odd-year governor table."
            : null,
        ]}
      />
    </div>
  );
}
