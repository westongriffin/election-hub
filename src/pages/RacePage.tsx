import { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { RouteOf } from "../lib/route";
import { navigate, raceIdParts } from "../lib/route";
import { loadLocalRenamed, useData } from "../lib/fetchData";
import type { Race } from "../lib/datafiles";
import { districtShort, officeLabel, raceLabel, stateLabel, type Crumb } from "../lib/links";
import { fmtDate, fmtInt, fmtPct, TERMS } from "../lib/format";
import {
  FEDERAL_OFFICES,
  isUnofficial,
  measureRule,
  officeName,
  raceDate,
  raceHeading,
  raceMargin,
  raceTitle,
  seatChain,
  seatLabel,
  siblings,
  sortCands,
  stageInline,
  stageLabel,
} from "../lib/race-district/race";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import { CandName, CandidateTable } from "../components/race/CandidateTable";
import { CountySection } from "../components/race/CountySection";
import { NationalEv, StateEv } from "../components/race/EvSection";
import { OtherStages, SeatHistory, Winners } from "../components/race/SeatHistory";
import { SourceBlock, type SourceEntry } from "../components/race/SourceBlock";
import { officeRef, partyRef, placeRef } from "../components/race/refs";
import { LOCAL_YEARS, useRace, type LoadedFile } from "../components/race/useRace";
import { localChain } from "../components/race/localChain";
import "../styles/race-district.css";

export type RacePageProps = { route: RouteOf<"race"> };

function crumbsFor(r: Race): Crumb[] {
  const trail: Crumb[] = [{ label: "United States", href: "#/us" }];
  if (r.state !== "US") trail.push({ label: stateLabel(r.state), href: `#/state/${r.state}?year=${r.year}` });
  if (r.office.startsWith("local-")) trail.push({ label: `Local races ${r.year}`, href: `#/local/${r.state}/${r.year}` });
  else if (r.state !== "US") trail.push({ label: officeLabel(r.office), href: `#/state/${r.state}/office/${encodeURIComponent(r.office)}` });
  else trail.push({ label: officeLabel(r.office), href: `#/office/${r.office}` });
  if (r.office === "house" && r.seat)
    trail.push({ label: districtShort(`${r.state}-${r.seat}`), href: `#/district/${r.state}-${r.seat}${r.era ? `?era=${r.era}` : ""}` });
  const stage = r.stage === "general" && !r.special ? "" : ` ${stageInline(r)}`;
  trail.push({ label: r.office.startsWith("local-") ? `${r.officeLabel}${stage}` : `${r.year}${stage}` });
  return trail;
}

/** #/race/<id>: one contest with every candidate, the margin, county results, the seat's history and the source. */
export default function RacePage({ route }: RacePageProps) {
  const [wideId, setWideId] = useState<string | null>(null);
  const load = useRace(route.id, wideId === route.id);
  const race = load.status === "ok" ? load.race : null;
  usePageMeta(race ? { title: raceTitle(race), crumbs: crumbsFor(race) } : null);

  if (load.status === "bad-id") return <BadId id={route.id} />;
  if (load.status === "loading" || load.status === "failed") {
    const p = raceIdParts(route.id);
    return (
      <div className="app eh-page rc-page">
        <h1>{raceLabel(route.id)}</h1>
        <DataStatus
          state={load.status === "loading" ? { status: "loading" } : load.state}
          what={`${p && p.state !== "US" ? `${stateLabel(p.state)}'s ` : ""}${load.what}`}
          retry={load.status === "failed" ? load.state.retry : undefined}
        />
      </div>
    );
  }
  if (load.status === "not-found")
    return <NotFound id={route.id} files={load.files} missing={load.missing} year={load.loc.year} state={load.loc.state} office={load.loc.officeGuess} />;
  return (
    <RaceView
      race={load.race}
      file={load.file}
      files={load.files}
      all={load.all}
      extraLoading={load.extraLoading}
      widen={load.canWiden ? () => setWideId(route.id) : null}
      target={route.extra?.cand ?? null}
    />
  );
}

function RaceView({
  race,
  file,
  all,
  extraLoading,
  widen,
  target,
}: {
  race: Race;
  file: LoadedFile;
  files: LoadedFile[];
  all: Race[];
  extraLoading: boolean;
  widen: (() => void) | null;
  /** ?cand= : the candidate row a link pointed at */
  target: string | null;
}) {
  const candHead = useId();
  const [countySrc, setCountySrc] = useState<SourceEntry | null>(null);
  const onCountySource = useCallback((e: SourceEntry | null) => setCountySrc(e), []);
  const m = useMemo(() => raceMargin(race), [race]);
  const chain = useMemo(() => {
    const exact = seatChain(race, all);
    if (!race.office.startsWith("local-")) return exact;
    // Local office names change between years: match by county and office words when that finds more years.
    const loose = localChain(race, all);
    return loose && loose.races.length > (exact?.races.length ?? 0) ? loose : exact;
  }, [race, all]);
  // Four-year local terms have no contest two years either side: look in every year at once when those found nothing.
  const lonely = !extraLoading && !!widen && (!chain || chain.races.length <= 1);
  useEffect(() => {
    if (lonely) widen?.();
  }, [lonely, widen]);
  const sibs = useMemo(() => siblings(race, all), [race, all]);
  const date = raceDate(race);
  const unofficial = isUnofficial(race);
  const seat = seatLabel(race);
  const local = race.office.startsWith("local-");
  const isPresident = race.office === "president";
  const sorted = sortCands(race.cands);
  const winners = sorted.filter((c) => c.winner);

  const sources: SourceEntry[] = [{ id: race.src, what: race.measure ? "Votes" : "Candidate votes", url: race.url ?? null, asOf: file.data.generatedAt }];
  if (race.evSrc) sources.push({ id: race.evSrc, what: "Electoral votes", url: race.evUrl ?? null });
  if (countySrc) sources.push(countySrc);
  if (race.office === "house" || race.office === "senate") sources.push({ id: "congress-legislators", what: "Incumbent marks before 2006" });

  return (
    <div className="app eh-page rc-page">
      <header className="rc-head">
        <h1>{raceHeading(race)}</h1>
        <div className="rc-badges">
          <span className="rc-badge">{stageLabel(race)}</span>
          {seat ? (
            race.office === "house" && race.seat ? (
              <DrillLink className="rc-badge rc-badge-link" to={{ kind: "district", code: `${race.state}-${race.seat}`, era: race.era ?? null }}>
                {seat}
              </DrillLink>
            ) : (
              <span className="rc-badge">{seat}</span>
            )
          ) : null}
          {race.place ? (
            race.counties?.length === 1 ? (
              <DrillLink className="rc-badge rc-badge-link" to={{ kind: "county", fips: race.counties[0], year: race.year }}>
                {race.place}
              </DrillLink>
            ) : (
              <span className="rc-badge">{race.place}</span>
            )
          ) : null}
          {race.seats && race.seats > 1 ? <span className="rc-badge">{race.seats} seats</span> : null}
          {unofficial ? <span className="rc-badge rc-badge-warn">{TERMS.unofficial} count</span> : null}
          {date ? (
            <DrillLink className="rc-badge rc-badge-link" to={{ kind: "year", year: race.year }} aria-label={`${date.known ? "" : "Election day: "}${fmtDate(date.iso)}: every race in ${race.year}`}>
              {date.known ? "" : "Election day:\u00a0"}
              <time dateTime={date.iso}>{fmtDate(date.iso)}</time>
            </DrillLink>
          ) : null}
        </div>
      </header>

      <dl className="rc-facts">
        <div className="rc-fact">
          <dt>{race.measure || !winners.length ? "Result" : winners.length > 1 ? "Elected" : unofficial ? `${TERMS.called} for` : "Winner"}</dt>
          <dd className="rc-fact-main">
            <Winners race={race} />
          </dd>
        </div>
        {!race.measure ? (
          <div className="rc-fact">
            <dt>{!winners.length && sorted.some((c) => c.advanced) ? "First-round lead" : `Margin${race.seats && race.seats > 1 ? " (last seat)" : ""}`}</dt>
            <dd className="rc-fact-main">{m.text !== "—" ? <DrillLink to={officeRef(race)}>{m.text}</DrillLink> : m.text}</dd>
            {m.votes != null && !m.unopposed ? (
              <dd className="rc-fact-sub">
                <DrillLink to={officeRef(race)}>{fmtInt(m.votes)}</DrillLink> votes
                {m.runnerUp ? (
                  <>
                    {" "}
                    over <CandName c={m.runnerUp} race={race} />
                  </>
                ) : null}
              </dd>
            ) : null}
          </div>
        ) : null}
        <div className="rc-fact">
          <dt>Total votes</dt>
          <dd className="rc-fact-main">{race.total != null ? <DrillLink to={officeRef(race)}>{fmtInt(race.total)}</DrillLink> : "Not recorded"}</dd>
          {race.total == null && sorted.every((c) => c.votes == null) ? <dd className="rc-fact-sub">The source gives shares only</dd> : null}
        </div>
        {isPresident && race.state !== "US" && race.ev?.[race.state] ? (
          <div className="rc-fact">
            <dt>Electoral votes</dt>
            <dd className="rc-fact-main">
              <DrillLink to={{ kind: "race", id: `${race.year}-US-president` }}>
                {fmtInt(race.ev[race.state].D + race.ev[race.state].R + (race.ev[race.state].other ?? 0))}
              </DrillLink>
            </dd>
            <dd className="rc-fact-sub">
              <DrillLink to={{ kind: "race", id: `${race.year}-US-president` }}>National result</DrillLink>
            </dd>
          </div>
        ) : null}
      </dl>

      {race.measure ? <MeasureCard race={race} /> : null}

      <section className="card rc-card" aria-labelledby={candHead}>
        <div className="rc-card-head">
          <h2 id={candHead}>
            {race.measure ? "Votes" : `Candidates (${race.cands.filter((c) => !/^(other|others|scattering|write-?ins?)$/i.test(c.name)).length})`}
          </h2>
          {unofficial ? (
            <p className="rc-sub">
              {TERMS.unofficial}: not yet certified. “{TERMS.called}” means a media race call, not a certified result.
            </p>
          ) : null}
        </div>
        <CandidateTable race={race} headingId={candHead} target={target} />
        {isPresident && race.state !== "US" ? <StateEv race={race} /> : null}
        {sorted.some((c) => c.advanced) ? (
          <p className="rc-note">
            No candidate won outright; those marked “Advanced to runoff” went on to a later round
            {sibs.some((s) => s.stage === "runoff") ? " (listed under other contests below)" : ""}.
          </p>
        ) : null}
      </section>

      {isPresident && race.state === "US" ? <NationalEv race={race} /> : null}

      <CountySection race={race} onSource={onCountySource} />

      {chain && chain.races.length > 1 ? (
        <SeatHistory
          chain={chain}
          current={race}
          title={
            race.office === "senate"
              ? `This Senate seat (class ${chain.key.slice(-1)}) over time`
              : race.office === "house"
                ? `${districtShort(`${race.state}-${race.seat}`)} over time`
                : local
                  ? "This office in other years"
                  : `${officeName(race)} over time`
          }
          showEra={race.office === "house"}
          footer={
            widen ? (
              <p className="rc-note">
                Only the local results two years either side are loaded.{" "}
                <button type="button" className="rc-toggle" onClick={widen}>
                  Look in every year, {LOCAL_YEARS[0]}–{LOCAL_YEARS[1]}
                </button>
              </p>
            ) : null
          }
        />
      ) : (
        <section className="card rc-card">
          <h2>This seat over time</h2>
          <p className="rc-note">
            {race.office === "ballot_measure"
              ? "Ballot measures are one-off questions, so there is no earlier or later race for the same seat. "
              : extraLoading
                ? "Looking for this office in other years… "
                : local
                  ? widen
                    ? "Looking for this office in other years… "
                    : `No other year of this office (matched by county and office name) is in the local results, ${LOCAL_YEARS[0]}–${LOCAL_YEARS[1]} (even-year November ballots). The source may name the office differently in other years: `
                  : race.office === "senate" && !chain
                    ? "The Senate class of this seat could not be worked out from the data, so earlier and later races are not linked. "
                    : "No earlier or later race for this seat is in the data. "}
            <DrillLink to={officeRef(race)}>
              {local
                ? `Every local race in ${stateLabel(race.state)}, ${race.year}`
                : race.office === "ballot_measure"
                  ? `Every ballot measure in ${stateLabel(race.state)}`
                  : race.office === "retention"
                    ? `Every retention vote in ${stateLabel(race.state)}`
                    : `Every ${officeLabel(race.office)} race in ${race.state === "US" ? "the country" : stateLabel(race.state)}`}
            </DrillLink>
          </p>
          {widen ? (
            <p className="rc-note">
              Only the local results two years either side are loaded.{" "}
              <button type="button" className="rc-toggle" onClick={widen}>
                Look in every year, {LOCAL_YEARS[0]}–{LOCAL_YEARS[1]}
              </button>
            </p>
          ) : null}
        </section>
      )}

      <OtherStages races={sibs} year={race.year} />

      <Notes race={race} file={file} />

      <nav className="rc-more" aria-label="Related pages">
        <h2 className="sr-only">Related pages</h2>
        <DrillLink to={{ kind: "year", year: race.year }}>Every race in {race.year}</DrillLink>
        {race.state !== "US" ? (
          <DrillLink to={placeRef(race)}>
            {stateLabel(race.state)} in {race.year}
          </DrillLink>
        ) : null}
        {race.state !== "US" && !local && race.year % 2 === 0 && race.year >= LOCAL_YEARS[0] && race.year <= LOCAL_YEARS[1] ? (
          <DrillLink to={{ kind: "local", state: race.state, year: race.year }}>
            Local races in {stateLabel(race.state)}, {race.year}
          </DrillLink>
        ) : null}
        {isPresident && race.state !== "US" ? (
          <DrillLink to={{ kind: "race", id: `${race.year}-US-president` }}>National presidential result, {race.year}</DrillLink>
        ) : null}
        {FEDERAL_OFFICES.has(race.office) && winners[0] ? (
          <DrillLink to={partyRef(race, winners[0].party)}>
            {winners[0].party === "D" ? "Democrats" : winners[0].party === "R" ? "Republicans" : "Party"} in {officeLabel(race.office)} races
          </DrillLink>
        ) : null}
      </nav>

      <SourceBlock entries={sources} />
    </div>
  );
}

function MeasureCard({ race }: { race: Race }) {
  const id = useId();
  const ms = race.measure!;
  const yes = ms.yes ?? race.cands.find((c) => /^(yes|for)$/i.test(c.name))?.votes ?? null;
  const no = ms.no ?? race.cands.find((c) => /^(no|against)$/i.test(c.name))?.votes ?? null;
  const yesPct = yes != null && no != null && yes + no > 0 ? (yes / (yes + no)) * 100 : (race.cands.find((c) => /^(yes|for)$/i.test(c.name))?.pct ?? null);
  const ref = officeRef(race);
  return (
    <section className="card rc-card rc-measure" aria-labelledby={id}>
      <div className="rc-card-head">
        <h2 id={id}>{ms.title || race.officeLabel}</h2>
      </div>
      <p className={`rc-measure-result ${ms.passed == null ? "" : ms.passed ? "is-pass" : "is-fail"}`}>
        {ms.passed == null ? "Result not recorded" : race.office === "retention" ? (ms.passed ? "Retained" : "Not retained") : ms.passed ? "Passed" : "Failed"}
      </p>
      <div className="rc-yesno" aria-hidden="true">
        <span className="rc-yes" style={{ width: `${yesPct ?? 50}%` }} />
        <span className="rc-no" style={{ width: `${100 - (yesPct ?? 50)}%` }} />
        <span className="rc-yesno-half" />
      </div>
      <dl className="rc-yesno-legend">
        <div>
          <dt>Yes</dt>
          <dd>
            <DrillLink to={ref}>{yesPct != null ? fmtPct(yesPct) : "—"}</DrillLink>
            {yes != null ? (
              <>
                {" "}
                · <DrillLink to={ref}>{fmtInt(yes)}</DrillLink> votes
              </>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>No</dt>
          <dd>
            <DrillLink to={ref}>{yesPct != null ? fmtPct(100 - yesPct) : "—"}</DrillLink>
            {no != null ? (
              <>
                {" "}
                · <DrillLink to={ref}>{fmtInt(no)}</DrillLink> votes
              </>
            ) : null}
          </dd>
        </div>
      </dl>
      <p className="rc-note">{measureRule(race)} The midline marks 50%.</p>
    </section>
  );
}

function Notes({ race, file }: { race: Race; file: LoadedFile }) {
  const id = useId();
  return (
    <section className="card rc-card" aria-labelledby={id}>
      <h2 id={id}>Notes and coverage</h2>
      {race.note ? <p className="rc-note-strong">{race.note}</p> : <p className="rc-note">No notes from the source for this contest.</p>}
      {file.data.coverage ? (
        <details className="rc-details">
          <summary>
            What the {file.kind === "local" ? "local" : file.kind === "statewide" ? "statewide" : "race"} results for {stateLabel(race.state)} cover
          </summary>
          <p>{file.data.coverage}</p>
        </details>
      ) : null}
    </section>
  );
}

function BadId({ id }: { id: string }) {
  usePageMeta({ title: "Race not found" });
  return (
    <div className="app eh-page rc-page">
      <h1>Race not found</h1>
      <div className="card eh-missing">
        <p>
          “{id}” is not a race address. Races look like <code>#/race/2022-PA-house-07</code>.
        </p>
        <DrillLink to={{ kind: "search", q: id }}>Search for it</DrillLink>
      </div>
    </div>
  );
}

function NotFound({
  id,
  files,
  missing,
  year,
  state,
  office,
}: {
  id: string;
  files: LoadedFile[];
  missing: string[];
  year: number;
  state: string;
  office: string;
}) {
  usePageMeta({ title: "Race not found" });
  // Local race ids changed when office names were normalized across years (scripts/fetch-local.mjs): an old link
  // opens the contest's current id (data/local/YYYY/XX-renamed.json), replacing the entry so Back still works.
  const isLocal = /-local-/.test(id);
  const renamed = useData(() => loadLocalRenamed(year, state), isLocal ? `data/local/${year}/${state}-renamed.json` : null);
  const moved = renamed.status === "ok" ? (renamed.data.renamed[id] ?? null) : null;
  useEffect(() => {
    if (moved && moved !== id) navigate({ page: "race", id: moved }, { replace: true });
  }, [moved, id]);
  const near = files
    .flatMap((f) => f.data.races)
    .filter((r) => r.year === year && (r.office === office || r.id.startsWith(id.split("-").slice(0, 3).join("-"))))
    .slice(0, 12);
  const sameYear = near.length
    ? near
    : files
        .flatMap((f) => f.data.races)
        .filter((r) => r.year === year && FEDERAL_OFFICES.has(r.office))
        .slice(0, 12);
  const localGap = /-local-/.test(id) && (year < LOCAL_YEARS[0] || year > LOCAL_YEARS[1] || year % 2 === 1);
  return (
    <div className="app eh-page rc-page">
      <h1>No race at this address</h1>
      <div className="card rc-card">
        <p>
          The data has no contest with the id <code>{id}</code>.
          {localGap ? ` Local results cover November ballots in even years, ${LOCAL_YEARS[0]}–${LOCAL_YEARS[1]}, only.` : ""}
          {missing.length
            ? ` ${missing.length === 1 ? "One data file" : "Some data files"} for ${state === "US" ? "the country" : stateLabel(state)} ${missing.length === 1 ? "has" : "have"} not been published yet.`
            : ""}
        </p>
        {sameYear.length ? (
          <>
            <h2 className="rc-h3">
              Contests in {state === "US" ? "the country" : stateLabel(state)} in {year}
            </h2>
            <ul className="rc-stage-list">
              {sameYear.map((r) => (
                <li key={r.id}>
                  <DrillLink to={{ kind: "race", id: r.id }}>{raceTitle(r)}</DrillLink>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="eh-links">
          {state !== "US" ? (
            <DrillLink to={{ kind: "state", state, year }}>
              {stateLabel(state)} in {year}
            </DrillLink>
          ) : null}
          <DrillLink to={{ kind: "year", year }}>Every race in {year}</DrillLink>
          <DrillLink to={{ kind: "search", q: raceLabel(id) }}>Search</DrillLink>
        </p>
      </div>
    </div>
  );
}
