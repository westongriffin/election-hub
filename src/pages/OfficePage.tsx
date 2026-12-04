import { useEffect, useMemo, useState } from "react";
import type { RouteOf } from "../lib/route";
import type { Race, StateRaces } from "../lib/datafiles";
import { hrefFor, officeLabel, stateLabel, type DatumRef } from "../lib/links";
import {
  houseYearPath,
  loadHouseYear,
  loadIndex,
  loadOffice,
  officePath,
  useData,
} from "../lib/fetchData";
import { PARTY_NAME, fmtInt } from "../lib/format";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import {
  LoadProblems,
  LoadProgress,
  PartyTag,
  SourceBlock,
  Stat,
  YearStepper,
} from "../components/office/common";
import { RaceTable } from "../components/office/RaceTable";
import { SortTable } from "../components/office/SortTable";
import {
  LOCAL_INDEX_PATH,
  RACE_FILE_OFFICES,
  STATES,
  loadLocalIndex,
  localCoverage,
  localReq,
  racesReq,
  statewideReq,
  useMany,
  type FileReq,
} from "../lib/office-year-balance/load";
import {
  byYearDesc,
  findFlips,
  isFinal,
  isMeasure,
  marginSort,
  marginText,
  outcome,
  winsByParty,
  type Flip,
} from "../lib/office-year-balance/races";
import { extraOf, setExtra } from "../lib/office-year-balance/view";
import type { Party } from "../lib/types";
import "../styles/office-year-balance.css";

export type OfficePageProps = { route: RouteOf<"office"> };

const PARTIES: Party[] = ["D", "R", "I", "G", "L", "O"];
const MAP_OFFICES = new Set([
  "president",
  "senate",
  "house",
  "governor",
  "legislature",
]);
const BALANCE: Record<string, "senate" | "house" | "governor"> = {
  senate: "senate",
  house: "house",
  governor: "governor",
};

/** Which per-state files hold an office's contests. */
function filesFor(office: string): ("races" | "statewide")[] {
  if (office === "governor") return ["races", "statewide"];
  return RACE_FILE_OFFICES.has(office) ? ["races"] : ["statewide"];
}

const fileLabel = (path: string) => {
  const o = /data\/office\/(?:house-(\d{4})|([a-z_]+))\.json$/.exec(path);
  if (o) return o[1] ? `${o[1]} U.S. House results` : `${officeLabel(o[2])} results`;
  const m =
    /data\/(?:(races|statewide)|local\/(\d{4}))\/([A-Z]{2})\.json$/.exec(path);
  if (!m) return path;
  return `${stateLabel(m[3])} ${m[1] === "races" ? "federal and governor results" : m[1] === "statewide" ? "statewide results" : `${m[2]} local results`}`;
};

type SenateFlipFn =
  typeof import("../lib/office-year-balance/seats").senateFlipFor;

/** Senate flips need the seat-holder history (src/lib/balance.ts, which pulls in the history dataset): load it only for the Senate. */
function useSenateFlip(need: boolean): SenateFlipFn | null {
  const [fn, setFn] = useState<SenateFlipFn | null>(null);
  useEffect(() => {
    if (!need || fn) return;
    let alive = true;
    void import("../lib/office-year-balance/seats").then((m) => {
      if (alive) setFn(() => m.senateFlipFor);
    });
    return () => {
      alive = false;
    };
  }, [need, fn]);
  return fn;
}

/** Flips for a set of contests: Senate by class (src/lib/balance.ts rules), every other office by seat. */
function flipsFor(
  races: Race[],
  senateFlip: SenateFlipFn | null,
): Map<string, Flip> {
  const out = findFlips(races);
  if (!senateFlip) return out;
  for (const r of races) {
    if (r.office !== "senate" || !isFinal(r) || r.state === "US") continue;
    const w = outcome(r);
    if (!w.winner || w.others.length) continue;
    const f = senateFlip(r.state, r.year, Boolean(r.special), w.winner.party);
    if (f) out.set(r.id, f);
  }
  return out;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "across 12 election years, 1976–2022", or "in 2018" for a single year. */
function yearSpan(years: number[]): string {
  if (!years.length) return "";
  return years.length === 1 ? `in ${years[0]}` : `across ${years.length} election years, ${years[0]}–${years[years.length - 1]}`;
}

/** "33 contests" (generals and runoffs, as the tiles and the year page count them) plus " and 47 primaries". */
function countText(races: Race[], noun: [string, string] = ["contest", "contests"]): string {
  const finals = races.filter(isFinal).length;
  const prim = races.length - finals;
  return `${fmtInt(finals)} ${plural(finals, noun[0], noun[1])}${prim ? ` (and ${fmtInt(prim)} ${plural(prim, "primary", "primaries")})` : ""}`;
}

/** "D +67.1" for a lead over a candidate of another party when D minus R does not apply; "+4.2 pts" when nonpartisan. */
function closestText(r: Race): string {
  const o = outcome(r);
  if (o.dr == null && o.lead != null && o.winner && o.runnerUp && o.winner.party !== "O" && o.winner.party !== o.runnerUp.party)
    return `${o.winner.party} +${(Math.round(o.lead * 10) / 10).toFixed(1)}`;
  return marginText(r, o);
}

/** The id of the contest table on office pages (the contests and flips tiles scroll to it). */
const TABLE_ID = "oyb-contests";

function useStageFilter(route: RouteOf<"office">, races: Race[]) {
  const stage = extraOf(route, "stage");
  const finals = races.filter(isFinal);
  const showAll = stage === "all" || finals.length === 0;
  return {
    showAll,
    shown: showAll ? races : finals,
    primaries: races.length - finals.length,
    forced: finals.length === 0 && races.length > 0,
  };
}

function StageToggle({
  showAll,
  primaries,
  forced,
}: {
  showAll: boolean;
  primaries: number;
  forced: boolean;
}) {
  if (!primaries || forced) return null;
  return (
    <fieldset className="oyb-seg">
      <legend className="sr-only">Contests to show</legend>
      <button
        type="button"
        aria-pressed={!showAll}
        onClick={() => setExtra("stage", null)}
      >
        Generals and runoffs
      </button>
      <button
        type="button"
        aria-pressed={showAll}
        onClick={() => setExtra("stage", "all")}
      >
        Include {fmtInt(primaries)} primaries
      </button>
    </fieldset>
  );
}

function WinsRow({
  races,
  ctx,
}: {
  races: Race[];
  ctx: { office: string; year?: number | null; state?: string | null };
}) {
  const wins = winsByParty(races);
  const total = PARTIES.reduce((a, p) => a + wins[p], 0);
  if (!total) return null;
  const office = ctx.office.startsWith("local-") ? null : ctx.office;
  return (
    <>
      {PARTIES.filter((p) => wins[p]).map((p) => (
        <Stat
          key={p}
          value={fmtInt(wins[p])}
          to={
            p === "O"
              ? null
              : {
                  kind: "party",
                  party: p,
                  office,
                  year: ctx.year ?? null,
                  state: ctx.state ?? null,
                }
          }
          label={
            <>
              <PartyTag
                party={p}
                short={false}
                to={{ office, year: ctx.year ?? null, state: ctx.state ?? null }}
              />{" "}
              wins
            </>
          }
        />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Offices without contest files
// ---------------------------------------------------------------------------

function NoContests({ route }: { route: RouteOf<"office"> }) {
  const label = officeLabel(route.office);
  const title = route.state
    ? `${label} · ${stateLabel(route.state)}`
    : `${label} · every state`;
  usePageMeta({ title });
  return (
    <div className="app eh-page oyb">
      <h1>{title}</h1>
      <p className="eh-lede">
        State legislative results are kept as chamber totals (seats and votes by
        party), not as individual district contests, so there is no contest list
        for this office.
      </p>
      <ul className="oyb-links">
        <li>
          <DrillLink
            to={
              route.state
                ? {
                    kind: "state",
                    state: route.state,
                    office: "legislature",
                    year: route.year,
                  }
                : { kind: "us", office: "legislature", year: route.year }
            }
          >
            {route.state
              ? `${stateLabel(route.state)} legislature by year`
              : "State legislatures, national view"}
          </DrillLink>
        </li>
        <li>
          <DrillLink
            to={{
              kind: "party",
              party: "D",
              office: "legislature",
              state: route.state,
            }}
          >
            Democratic legislative seats over time
          </DrillLink>
        </li>
        <li>
          <DrillLink
            to={{
              kind: "party",
              party: "R",
              office: "legislature",
              state: route.state,
            }}
          >
            Republican legislative seats over time
          </DrillLink>
        </li>
      </ul>
      <SourceBlock ids={["slers", "wikipedia-legislature"]} />
    </div>
  );
}

/** #/office/local and #/state/XX/office/local: where the local results are, by year. */
function LocalOverview({ route }: { route: RouteOf<"office"> }) {
  const idx = useData(loadLocalIndex, LOCAL_INDEX_PATH);
  const title = route.state
    ? `Local offices · ${stateLabel(route.state)}`
    : "Local offices · every state";
  usePageMeta({ title });
  const years =
    idx.status === "ok"
      ? Object.keys(idx.data.local)
          .map(Number)
          .sort((a, b) => b - a)
      : [];
  const states = route.state ? [route.state] : STATES;
  return (
    <div className="app eh-page oyb">
      <h1>{title}</h1>
      <p className="eh-lede">
        Local contests on the November ballot in even years from 2016, as
        compiled by MIT's Election Data and Science Lab. Odd-year, spring and
        runoff local elections are not covered.
      </p>
      <DataStatus
        state={idx}
        what="the local results index"
        retry={idx.retry}
      />
      {idx.status === "ok" ? (
        <SortTable
          rows={states}
          cols={[
            {
              key: "state",
              label: "State",
              rowHeader: true,
              cell: (st) => (
                <DrillLink to={{ kind: "state", state: st }}>
                  {stateLabel(st)}
                </DrillLink>
              ),
            },
            ...years.map((y) => ({
              key: String(y),
              label: String(y),
              cell: (st: string) => {
                const c = localCoverage(idx.data, y, st);
                return c.races ? (
                  <DrillLink
                    to={{ kind: "local", state: st, year: y }}
                    aria-label={`${stateLabel(st)} ${y}: ${c.text}`}
                  >
                    {fmtInt(c.races)}
                  </DrillLink>
                ) : (
                  <span className="oyb-muted" title={c.text}>
                    —<span className="sr-only"> {c.text}</span>
                  </span>
                );
              },
            })),
          ]}
          rowKey={(st) => st}
          caption="Local contests by state and year"
          sort={null}
          onSort={() => {}}
          tall={states.length > 25}
        />
      ) : null}
      <p className="oyb-note">
        A dash means MEDSL has not published that state's local returns for the
        year, or the file has no local contests.
      </p>
      <SourceBlock
        ids={["medsl-local"]}
        asOf={idx.status === "ok" ? idx.data.generatedAt : null}
        notes={[idx.status === "ok" ? idx.data.note : null]}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// One state's history of one office
// ---------------------------------------------------------------------------

function OfficeChips({
  files,
  state,
  current,
}: {
  files: StateRaces[];
  state: string;
  current: string;
}) {
  const counts = new Map<string, { n: number; label: string }>();
  for (const f of files) {
    if (f.kind === "local") continue;
    for (const r of f.races) {
      const e = counts.get(r.office);
      if (e) e.n += 1;
      else
        counts.set(r.office, {
          n: 1,
          label:
            r.office === "ballot_measure"
              ? "Ballot measures"
              : r.office === "retention"
                ? "Judicial retention"
                : officeLabel(r.office),
        });
    }
  }
  if (counts.size < 2) return null;
  const order = ["president", "senate", "house", "governor"];
  const list = [...counts.entries()].sort((a, b) => {
    const ia = order.indexOf(a[0]);
    const ib = order.indexOf(b[0]);
    return (
      (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) ||
      a[1].label.localeCompare(b[1].label)
    );
  });
  return (
    <nav className="oyb-chips" aria-label={`Offices in ${stateLabel(state)}`}>
      <h2 className="oyb-h3">Every office in {stateLabel(state)}</h2>
      <ul>
        {list.map(([o, { n, label }]) => (
          <li key={o}>
            {o === current ? (
              <span className="oyb-chip oyb-chip-on" aria-current="page">
                {label} <span className="oyb-chip-n">{fmtInt(n)}</span>
              </span>
            ) : (
              <DrillLink
                className="oyb-chip"
                to={{ kind: "office", office: o, state }}
              >
                {label} <span className="oyb-chip-n">{fmtInt(n)}</span>
              </DrillLink>
            )}
          </li>
        ))}
        <li>
          <DrillLink
            className="oyb-chip"
            to={{ kind: "office", office: "local", state }}
          >
            Local offices
          </DrillLink>
        </li>
      </ul>
    </nav>
  );
}

function StateOffice({
  route,
  state,
}: {
  route: RouteOf<"office">;
  state: string;
}) {
  const office = route.office;
  const isLocal = office.startsWith("local-");
  const idx = useData(loadLocalIndex, isLocal ? LOCAL_INDEX_PATH : null);
  const reqs = useMemo<FileReq<StateRaces>[]>(() => {
    if (isLocal) {
      if (idx.status !== "ok") return [];
      return Object.keys(idx.data.local)
        .map(Number)
        .filter((y) => (idx.data.local[String(y)]?.[state]?.races ?? 0) > 0)
        .map((y) => localReq(y, state));
    }
    return [racesReq(state), statewideReq(state)];
  }, [isLocal, idx.status, idx, state]);
  const many = useMany(
    reqs,
    `${state}|${isLocal ? `local:${reqs.length}` : "state"}`,
  );
  const files = useMemo(() => [...many.ok.values()], [many.ok]);
  const all = useMemo(
    () =>
      files
        .flatMap((f) => f.races.filter((r) => r.office === office))
        .sort(byYearDesc),
    [files, office],
  );
  const label =
    all[0]?.officeLabel && (isLocal || !officeLabel(office))
      ? all[0].officeLabel
      : office === "ballot_measure"
        ? "Ballot measures"
        : officeLabel(office);
  const title = `${label} · ${stateLabel(state)}`;
  usePageMeta({
    title: route.year ? `${title} · ${route.year}` : title,
    crumbs: [
      { label: "United States", href: "#/us" },
      { label: stateLabel(state), href: hrefFor({ kind: "state", state }) },
      ...(route.year
        ? [
            { label, href: hrefFor({ kind: "office", office, state }) },
            { label: String(route.year) },
          ]
        : [{ label }]),
    ],
  });
  const senateFlip = useSenateFlip(office === "senate");
  const flips = useMemo(() => flipsFor(all, senateFlip), [all, senateFlip]);
  const years = useMemo(
    () => [...new Set(all.map((r) => r.year))].sort((a, b) => a - b),
    [all],
  );
  const inYear = route.year ? all.filter((r) => r.year === route.year) : all;
  const { showAll, shown, primaries, forced } = useStageFilter(route, inYear);
  // Ballot-measure pages are in measure mode even when a stray record (an advisory question) has no measure object.
  const measures =
    shown.length > 0 &&
    (office === "ballot_measure" ? shown.some(isMeasure) : shown.every(isMeasure));
  const loading = !many.finished || (isLocal && idx.status === "loading");
  const finals = shown.filter((r) => isFinal(r) && !isMeasure(r));
  const nFlips = shown.filter((r) => flips.has(r.id)).length;
  const latest = all.find(
    (r) => isFinal(r) && outcome(r).winner && !isMeasure(r),
  );
  const coverage = files
    .filter((f) => f.races.some((r) => r.office === office))
    .map((f) => f.coverage);
  const srcIds = [...new Set(shown.map((r) => r.src))];
  const asOf =
    files
      .map((f) => f.generatedAt)
      .sort()
      .pop() ?? null;
  const passed = shown.filter(
    (r) => isMeasure(r) && r.measure?.passed === true,
  ).length;
  const failed = shown.filter(
    (r) => isMeasure(r) && r.measure?.passed === false,
  ).length;

  return (
    <div className="app eh-page oyb">
      <h1>{route.year ? `${title} · ${route.year}` : title}</h1>
      <p className="eh-lede">
        {loading
          ? `… contests in the data, … for ${label.toLowerCase().startsWith("ballot") ? "ballot measures" : label} in ${stateLabel(state)}. Every name, share and margin opens its contest.`
          : all.length
            ? `${countText(all)} in the data ${yearSpan(years)}${route.year && years.length > 1 ? `; ${countText(inYear)} in ${route.year}` : ""}. Every name, share and margin opens its contest.`
            : `No ${label} contests for ${stateLabel(state)} are in the data.`}
      </p>
      <YearStepper
        years={years}
        current={route.year}
        refFor={(y) => ({ kind: "office", office, state, year: y })}
        all={{ to: { kind: "office", office, state }, text: "All years" }}
      />
      {isLocal ? (
        <DataStatus
          state={idx}
          what="the local results index"
          retry={idx.retry}
        />
      ) : null}
      {loading ? (
        // Holds the place of the tiles and the table while the files load, so the source block below is not painted
        // in view and then pushed away.
        <div className="oyb-wait">
          <LoadProgress
            done={many.done}
            total={many.total}
            what={`${stateLabel(state)} results`}
          />
        </div>
      ) : null}
      <LoadProblems
        failed={many.failed}
        missing={isLocal ? [] : many.missing}
        retry={many.retry}
        label={fileLabel}
      />
      {!loading && all.length > 0 ? (
        <>
          <div className="oyb-stats">
            {measures ? (
              <>
                <Stat value={fmtInt(shown.length)} label={plural(shown.length, "measure", "measures")} jump={TABLE_ID} jumpLabel={`${fmtInt(shown.length)} measures: go to the table`} />
                <Stat value={fmtInt(passed)} label="passed" jump={TABLE_ID} onJump={() => setExtra("sort", "-result")} jumpLabel={`${fmtInt(passed)} passed: sort the table by result`} />
                <Stat value={fmtInt(failed)} label="failed" jump={TABLE_ID} onJump={() => setExtra("sort", "result")} jumpLabel={`${fmtInt(failed)} failed: sort the table by result`} />
              </>
            ) : (
              <>
                <Stat
                  value={fmtInt(finals.length)}
                  label={finals.length === 1 ? "contest" : "contests"}
                  jump={TABLE_ID}
                  jumpLabel={`${fmtInt(finals.length)} ${plural(finals.length, "contest", "contests")}: go to the table`}
                  sub={
                    primaries && !showAll
                      ? `${fmtInt(primaries)} ${plural(primaries, "primary", "primaries")} not shown`
                      : undefined
                  }
                />
                <WinsRow
                  races={shown}
                  ctx={{ office, state, year: route.year }}
                />
                {nFlips ? (
                  <Stat
                    value={fmtInt(nFlips)}
                    label={plural(nFlips, "party flip", "party flips")}
                    jump={TABLE_ID}
                    onJump={() => setExtra("sort", "-flip")}
                    jumpLabel={`${fmtInt(nFlips)} ${plural(nFlips, "party flip", "party flips")}: sort the table by flips`}
                  />
                ) : null}
              </>
            )}
            {latest && !route.year ? (
              <Stat
                value={<>{outcome(latest).winner?.name}</>}
                to={
                  outcome(latest).winner?.pid
                    ? { kind: "candidate", slug: outcome(latest).winner!.pid! }
                    : { kind: "race", id: latest.id }
                }
                label={
                  <>
                    latest winner,{" "}
                    <DrillLink to={{ kind: "race", id: latest.id }}>
                      {latest.year} ({marginText(latest)})
                    </DrillLink>
                  </>
                }
              />
            ) : null}
          </div>
          <div className="oyb-toolbar">
            <StageToggle
              showAll={showAll}
              primaries={primaries}
              forced={forced}
            />
            {MAP_OFFICES.has(office) ? (
              <DrillLink
                to={{ kind: "state", state, office, year: route.year }}
              >
                {stateLabel(state)} {officeLabel(office)} map and chart
              </DrillLink>
            ) : null}
            {!isLocal ? (
              <DrillLink to={{ kind: "office", office, year: route.year }}>
                {label} in every state
              </DrillLink>
            ) : null}
          </div>
          <div id={TABLE_ID} className="oyb-table-anchor">
          <RaceTable
            races={shown}
            flips={flips}
            show={{ year: true }}
            measures={measures}
            caption={`${label} contests in ${stateLabel(state)}${route.year ? `, ${route.year}` : ""}`}
            sort={extraOf(route, "sort")}
            onSort={(s) => setExtra("sort", s)}
          />
          </div>
          {nFlips ? (
            <p className="oyb-note">
              A flip is a seat won by a different party than at the previous
              election for the same seat; the badge opens that earlier contest.
            </p>
          ) : null}
        </>
      ) : null}
      {!loading && all.length === 0 && !many.failed.length ? (
        <div className="card oyb-empty-card" role="status">
          <p>
            <strong>No contests for this office in {stateLabel(state)}.</strong>{" "}
            {isLocal
              ? "This local office is not in the local results we have for this state."
              : "The statewide results for this state do not include it. Coverage is uneven: see the coverage notes below."}
          </p>
        </div>
      ) : null}
      {!isLocal && many.finished ? (
        <OfficeChips files={files} state={state} current={office} />
      ) : null}
      {isLocal && idx.status === "ok" ? (
        <p className="oyb-note">
          Local contests in {stateLabel(state)} by year:{" "}
          {Object.keys(idx.data.local)
            .map(Number)
            .sort((a, b) => b - a)
            .map((y, i) => (
              <span key={y}>
                {i ? " · " : ""}
                {(idx.data.local[String(y)]?.[state]?.races ?? 0) > 0 ? (
                  <DrillLink to={{ kind: "local", state, year: y }}>
                    {y}
                  </DrillLink>
                ) : (
                  <span className="oyb-muted">{y} (none)</span>
                )}
              </span>
            ))}
        </p>
      ) : null}
      <SourceBlock
        ids={srcIds.length ? srcIds : isLocal ? ["medsl-local"] : []}
        asOf={asOf}
        notes={coverage}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// One office in every state
// ---------------------------------------------------------------------------

type YearRow = {
  year: number;
  races: Race[];
  states: number;
  wins: Record<Party, number>;
  flips: number;
  closest: Race | null;
};

function NationalOffice({ route }: { route: RouteOf<"office"> }) {
  const office = route.office;
  const kinds = filesFor(office);
  // One file per office (data/office/<slug>.json; the House by year, data/office/house-YYYY.json) from
  // scripts/build-catalog.mjs. The index says which exist; an older deploy without them falls back to every state's
  // race and/or statewide file.
  const idx = useData(loadIndex, "data/index.json");
  const offIdx = idx.status === "ok" ? idx.data.offices : undefined;
  const idxDone = idx.status === "ok" || idx.status === "error" || idx.status === "missing";
  const houseYears = useMemo(
    () =>
      offIdx?.house?.years
        ? Object.keys(offIdx.house.years)
            .map(Number)
            .sort((a, b) => a - b)
        : null,
    [offIdx],
  );
  const mode: "wait" | "office" | "house" | "states" = !idxDone
    ? "wait"
    : office === "house"
      ? houseYears
        ? "house"
        : "states"
      : offIdx?.[office]
        ? "office"
        : "states";
  const houseKey =
    mode === "house"
      ? route.year && houseYears!.includes(route.year)
        ? String(route.year)
        : houseYears!.join(",")
      : "";
  const reqs = useMemo<FileReq<StateRaces>[]>(() => {
    const out: FileReq<StateRaces>[] = [];
    if (mode === "wait") return out;
    if (mode === "office")
      return [{ path: officePath(office), load: () => loadOffice(office) }];
    if (mode === "house")
      return houseKey
        .split(",")
        .map(Number)
        .map((y) => ({ path: houseYearPath(y), load: () => loadHouseYear(y) }));
    if (office === "president") out.push(racesReq("US"));
    for (const st of STATES)
      for (const k of kinds)
        out.push(k === "races" ? racesReq(st) : statewideReq(st));
    return out;
  }, [office, mode, houseKey, kinds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const many = useMany(
    reqs,
    `national|${office}|${mode}|${houseKey}`,
  );
  const files = useMemo(() => [...many.ok.values()], [many.ok]);
  // Contests of the office, once each. A House year file also carries earlier years' winners (slimmed, for flips):
  // those count only as flip history, never as rows.
  const pool = useMemo(() => {
    const byId = new Map<string, Race>();
    for (const f of files)
      for (const r of f.races) {
        if (r.office !== office) continue;
        const own = f.kind !== "office" || office !== "house" || r.year === (f as StateRaces & { year?: number }).year;
        if (own || !byId.has(r.id)) byId.set(r.id, r);
      }
    return byId;
  }, [files, office]);
  const finished = mode !== "wait" && many.finished;
  const all = useMemo(
    () =>
      finished
        ? files
            .flatMap((f) =>
              f.races.filter(
                (r) =>
                  r.office === office &&
                  (f.kind !== "office" ||
                    office !== "house" ||
                    r.year === (f as StateRaces & { year?: number }).year),
              ),
            )
            .sort(
              (a, b) =>
                b.year - a.year ||
                (a.state === "US"
                  ? -1
                  : b.state === "US"
                    ? 1
                    : stateLabel(a.state).localeCompare(stateLabel(b.state))) ||
                byYearDesc(a, b),
            )
        : [],
    [files, office, finished],
  );
  const senateFlip = useSenateFlip(office === "senate");
  const flips = useMemo(
    () => flipsFor(finished ? [...pool.values()] : [], senateFlip),
    [pool, finished, senateFlip],
  );
  const years = useMemo(
    () =>
      mode === "house" && houseYears
        ? houseYears
        : [...new Set(all.map((r) => r.year))].sort((a, b) => a - b),
    [all, mode, houseYears],
  );
  const label =
    office === "ballot_measure"
      ? "Ballot measures"
      : office === "retention"
        ? "Judicial retention"
        : officeLabel(office);
  // Offices held in one place only (the D.C. mayor and council) are not "every state".
  const places = new Set(all.map((r) => r.state));
  const onlyState =
    places.size === 1 && !places.has("US") ? [...places][0] : null;
  const title = route.year
    ? `${label} · ${route.year}`
    : `${label} · ${onlyState ? stateLabel(onlyState) : "every state"}`;
  usePageMeta({
    title,
    crumbs: [
      { label: "United States", href: "#/us" },
      ...(route.year
        ? [
            { label, href: hrefFor({ kind: "office", office }) },
            { label: String(route.year) },
          ]
        : [{ label }]),
    ],
  });
  const inYear = route.year ? all.filter((r) => r.year === route.year) : all;
  const { showAll, shown, primaries, forced } = useStageFilter(route, inYear);
  // Ballot-measure pages are in measure mode even when a stray record (an advisory question) has no measure object.
  const measures =
    shown.length > 0 &&
    (office === "ballot_measure" ? shown.some(isMeasure) : shown.every(isMeasure));
  const srcIds = [...new Set(shown.map((r) => r.src))];
  const asOf =
    files
      .map((f) => f.generatedAt)
      .sort()
      .pop() ?? null;
  const loading = !finished;

  const yearRows = useMemo<YearRow[]>(() => {
    if (route.year) return [];
    const by = new Map<number, Race[]>();
    for (const r of shown) {
      const l = by.get(r.year);
      if (l) l.push(r);
      else by.set(r.year, [r]);
    }
    return [...by.entries()]
      .map(([year, races]) => {
        const finals = races.filter(
          (r) =>
            isFinal(r) &&
            !isMeasure(r) &&
            r.state !== "US" &&
            outcome(r).winner,
        );
        const closest =
          finals
            .slice()
            .sort(
              (a, b) =>
                (marginSort(outcome(a)) ?? 999) -
                (marginSort(outcome(b)) ?? 999),
            )[0] ?? null;
        return {
          year,
          races,
          states: new Set(races.map((r) => r.state)).size,
          wins: winsByParty(races.filter((r) => r.state !== "US")),
          flips: races.filter((r) => flips.has(r.id)).length,
          closest,
        };
      })
      .sort((a, b) => b.year - a.year);
  }, [shown, flips, route.year]);

  const finalsInYear = shown.filter(
    (r) => isFinal(r) && !isMeasure(r) && r.state !== "US",
  );
  const nFlips = shown.filter((r) => flips.has(r.id)).length;
  const yearRef = (y: number): DatumRef => ({
    kind: "office",
    office,
    year: y,
  });
  const winCols = PARTIES.filter((p) => yearRows.some((y) => y.wins[p]));

  return (
    <div className="app eh-page oyb">
      <h1>{title}</h1>
      <p className="eh-lede">
        {loading
          ? route.year
            ? `… contests in … states in ${route.year}. Every name, share and margin opens its contest; states open their page.`
            : `… ${label} contests in the data across … election years. Pick a year for the state-by-state list.`
          : all.length
            ? route.year
              ? (() => {
                  // Count what the tile and the year page count: generals and runoffs, states only (not the national row).
                  const st = inYear.filter((r) => r.state !== "US");
                  const nStates = new Set(st.filter(isFinal).map((r) => r.state)).size;
                  return `${countText(st)} in ${fmtInt(nStates)} ${plural(nStates, onlyState ? "place" : "state", onlyState ? "places" : "states")} in ${route.year}. Every name, share and margin opens its contest; states open their page.`;
                })()
              : `${countText(all)} in the data ${yearSpan(years)}.${years.length > 1 ? " Pick a year for the state-by-state list." : ""}`
            : `No ${label} contests are in the data.`}
      </p>
      <YearStepper
        years={years}
        current={route.year}
        refFor={yearRef}
        all={{ to: { kind: "office", office }, text: "Every year" }}
      />
      {loading ? (
        <div className="oyb-wait">
          <LoadProgress
            done={many.done}
            total={many.total}
            what="results from every state"
          />
        </div>
      ) : null}
      <LoadProblems
        failed={many.failed}
        missing={many.missing}
        retry={many.retry}
        label={fileLabel}
      />
      {!loading && route.year && !inYear.length ? (
        <div className="card oyb-empty-card" role="status">
          <p>
            <strong>
              No {label} contests in {route.year}.
            </strong>{" "}
            {years.length ? "Pick another year above." : null}
          </p>
        </div>
      ) : null}
      {!loading && route.year && inYear.length ? (
        <>
          <div className="oyb-stats">
            {measures ? (
              <>
                <Stat
                  value={fmtInt(shown.length)}
                  label={plural(shown.length, "measure", "measures")}
                  to={{ kind: "year", year: route.year }}
                />
                <Stat
                  value={fmtInt(
                    shown.filter((r) => r.measure?.passed === true).length,
                  )}
                  label="passed"
                  jump={TABLE_ID}
                  onJump={() => setExtra("sort", "-result")}
                  jumpLabel="Passed: sort the table by result"
                />
                <Stat
                  value={fmtInt(
                    shown.filter((r) => r.measure?.passed === false).length,
                  )}
                  label="failed"
                  jump={TABLE_ID}
                  onJump={() => setExtra("sort", "result")}
                  jumpLabel="Failed: sort the table by result"
                />
              </>
            ) : (
              <>
                <Stat
                  value={fmtInt(finalsInYear.length)}
                  label={finalsInYear.length === 1 ? "contest" : "contests"}
                  to={{ kind: "year", year: route.year }}
                  sub={
                    primaries && !showAll
                      ? `${fmtInt(primaries)} ${plural(primaries, "primary", "primaries")} not shown`
                      : undefined
                  }
                />
                <WinsRow
                  races={shown.filter((r) => r.state !== "US")}
                  ctx={{ office, year: route.year }}
                />
                {nFlips ? (
                  <Stat
                    value={fmtInt(nFlips)}
                    label={plural(nFlips, "party flip", "party flips")}
                    to={
                      BALANCE[office]
                        ? {
                            kind: "balance",
                            year: route.year,
                            chamber: BALANCE[office],
                            status: "flipped",
                          }
                        : null
                    }
                    jump={TABLE_ID}
                    onJump={() => setExtra("sort", "-flip")}
                    jumpLabel={`${fmtInt(nFlips)} ${plural(nFlips, "party flip", "party flips")}: sort the table by flips`}
                  />
                ) : null}
              </>
            )}
          </div>
          <div className="oyb-toolbar">
            <StageToggle
              showAll={showAll}
              primaries={primaries}
              forced={forced}
            />
            {MAP_OFFICES.has(office) ? (
              <DrillLink to={{ kind: "us", office, year: route.year }}>
                National map
              </DrillLink>
            ) : null}
            {BALANCE[office] ? (
              <DrillLink
                to={{
                  kind: "balance",
                  year: route.year,
                  chamber: BALANCE[office],
                }}
              >
                Seat-by-seat balance of power
              </DrillLink>
            ) : null}
            <DrillLink to={{ kind: "year", year: route.year }}>
              Everything on the ballot in {route.year}
            </DrillLink>
          </div>
          <div id={TABLE_ID} className="oyb-table-anchor">
            <RaceTable
              races={shown}
              flips={flips}
              show={{ state: true }}
              measures={measures}
              caption={`${label} contests in ${route.year}`}
              sort={extraOf(route, "sort")}
              onSort={(s) => setExtra("sort", s)}
            />
          </div>
        </>
      ) : null}
      {!loading && !route.year && yearRows.length ? (
        <>
          <div className="oyb-toolbar">
            <StageToggle
              showAll={showAll}
              primaries={primaries}
              forced={forced}
            />
            {MAP_OFFICES.has(office) ? (
              <DrillLink to={{ kind: "us", office }}>National map</DrillLink>
            ) : null}
          </div>
          <SortTable
            rows={yearRows}
            rowKey={(y) => String(y.year)}
            caption={`${label} by election year`}
            sort={extraOf(route, "sort")}
            onSort={(s) => setExtra("sort", s)}
            tall={yearRows.length > 25}
            cols={[
              {
                key: "year",
                label: "Year",
                rowHeader: true,
                sort: (y) => y.year,
                descFirst: true,
                cell: (y) => (
                  <DrillLink to={yearRef(y.year)}>{y.year}</DrillLink>
                ),
              },
              {
                key: "n",
                label: "Contests",
                sort: (y) => y.races.length,
                descFirst: true,
                cell: (y) => (
                  <DrillLink to={yearRef(y.year)}>
                    {fmtInt(y.races.length)}
                  </DrillLink>
                ),
              },
              {
                key: "states",
                label: "States",
                sort: (y) => y.states,
                descFirst: true,
                cell: (y) => (
                  <DrillLink to={yearRef(y.year)}>{fmtInt(y.states)}</DrillLink>
                ),
              },
              ...(measures
                ? []
                : winCols.map((p) => ({
                    key: `w${p}`,
                    label: <PartyTag party={p} />,
                    name: `${PARTY_NAME[p]} wins`,
                    sort: (y: YearRow) => y.wins[p],
                    descFirst: true,
                    cell: (y: YearRow) =>
                      y.wins[p] ? (
                        p === "O" ? (
                          <span>{fmtInt(y.wins[p])}</span>
                        ) : (
                          <DrillLink
                            to={{
                              kind: "party",
                              party: p,
                              office,
                              year: y.year,
                            }}
                            aria-label={`${fmtInt(y.wins[p])} ${PARTY_NAME[p]} wins in ${y.year}`}
                          >
                            {fmtInt(y.wins[p])}
                          </DrillLink>
                        )
                      ) : (
                        <span className="oyb-muted">0</span>
                      ),
                  }))),
              ...(measures
                ? []
                : [
                    {
                      key: "flips",
                      label: "Flips",
                      sort: (y: YearRow) => y.flips,
                      descFirst: true,
                      cell: (y: YearRow) =>
                        y.flips ? (
                          <DrillLink
                            to={
                              BALANCE[office]
                                ? {
                                    kind: "balance",
                                    year: y.year,
                                    chamber: BALANCE[office],
                                    status: "flipped",
                                  }
                                : yearRef(y.year)
                            }
                          >
                            {fmtInt(y.flips)}
                          </DrillLink>
                        ) : (
                          <span className="oyb-muted">0</span>
                        ),
                    },
                    {
                      key: "closest",
                      label: "Closest contest",
                      align: "left" as const,
                      cell: (y: YearRow) =>
                        y.closest ? (
                          <DrillLink to={{ kind: "race", id: y.closest.id }}>
                            {stateLabel(y.closest.state)}
                            {y.closest.office === "house"
                              ? ` ${y.closest.seat === "00" ? "at-large" : Number(y.closest.seat?.replace(/-.*/, ""))}`
                              : ""}
                            , {closestText(y.closest)}
                          </DrillLink>
                        ) : (
                          <span className="oyb-muted">—</span>
                        ),
                    },
                  ]),
            ]}
          />
        </>
      ) : null}
      {!loading && route.year && office === "president" ? (
        <PresidentNote year={route.year} races={all} />
      ) : null}
      <SourceBlock
        ids={srcIds}
        asOf={asOf}
        notes={
          office === "president"
            ? files.filter((f) => f.state === "US").map((f) => f.coverage)
            : []
        }
      />
    </div>
  );
}

function LocalOfficeNational({ route }: { route: RouteOf<"office"> }) {
  const office = route.office;
  usePageMeta({ title: officeLabel(office) });
  return (
    <div className="app eh-page oyb">
      <h1>{officeLabel(office)}</h1>
      <p className="eh-lede">
        Local offices are listed state by state. Search for this office to find
        the state it belongs to, or browse local contests by state and year.
      </p>
      <ul className="oyb-links">
        <li>
          <DrillLink to={{ kind: "search", q: officeLabel(office) }}>
            Search for “{officeLabel(office)}”
          </DrillLink>
        </li>
        <li>
          <DrillLink to={{ kind: "office", office: "local" }}>
            Local contests by state and year
          </DrillLink>
        </li>
      </ul>
      <SourceBlock ids={["medsl-local"]} />
    </div>
  );
}

function PresidentNote({ year, races }: { year: number; races: Race[] }) {
  const us = races.find((r) => r.state === "US" && r.year === year);
  if (!us) return null;
  const evWinner = us.cands.find((c) => c.winner);
  return (
    <p className="oyb-note">
      Nationally:{" "}
      {evWinner ? (
        <>
          {evWinner.pid ? (
            <DrillLink to={{ kind: "candidate", slug: evWinner.pid }}>
              {evWinner.name}
            </DrillLink>
          ) : (
            evWinner.name
          )}{" "}
          won{" "}
          {evWinner.ev != null ? (
            <DrillLink to={{ kind: "race", id: us.id }}>
              {evWinner.ev} electoral votes
            </DrillLink>
          ) : (
            "the electoral vote"
          )}
          ; popular vote{" "}
          <DrillLink to={{ kind: "race", id: us.id }}>
            {marginText(us)}
          </DrillLink>
          .
        </>
      ) : (
        <DrillLink to={{ kind: "race", id: us.id }}>
          the national contest
        </DrillLink>
      )}
    </p>
  );
}

/**
 * #/office/<o>?year= (national) and #/state/XX/office/<o> (one state): every contest for one office, year by year.
 * Data: data/races/XX.json (president, Senate, House, governor), data/statewide/XX.json (every other statewide office,
 * judicial, retention, measures; odd-year governors), data/local/<year>/XX.json (local offices, "local-..." slugs).
 */
export default function OfficePage({ route }: OfficePageProps) {
  if (route.office === "legislature") return <NoContests route={route} />;
  if (route.office === "local") return <LocalOverview route={route} />;
  if (!route.state && route.office.startsWith("local-"))
    return <LocalOfficeNational route={route} />;
  if (route.state)
    return (
      <StateOffice
        key={`${route.state}|${route.office}`}
        route={route}
        state={route.state}
      />
    );
  return <NationalOffice key={route.office} route={route} />;
}
