import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  CHAMBERS,
  updateRoute,
  type Chamber as ChamberKey,
  type RouteOf,
} from "../lib/route";
import type { Race, StateRaces } from "../lib/datafiles";
import { houseYearPath, loadHouseYear, loadIndex, loadOffice, officePath, useData } from "../lib/fetchData";
import { districtShort, stateLabel, type DatumRef } from "../lib/links";
import {
  PARTY_NAME,
  fmtInt,
  fmtLead,
  fmtMargin,
  fmtPct,
  fmtStamp,
} from "../lib/format";
import { LIVE_YEAR, YEARS, dataset } from "../lib/data";
import { ODD_YEAR_GOVERNOR_HISTORY, balanceOfPower } from "../lib/balance";
import { getSnapshot, startLive, subscribe } from "../lib/liveStore";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import {
  FlipBadge,
  LoadProblems,
  LoadProgress,
  PartyTag,
  SourceBlock,
  Stat,
  YearStepper,
} from "../components/office/common";
import { SortTable, type Col } from "../components/office/SortTable";
import {
  STATES,
  racesReq,
  statewideReq,
  useMany,
  type FileReq,
} from "../lib/office-year-balance/load";
import { candPct, finalRace, outcome } from "../lib/office-year-balance/races";
import {
  balanceYears,
  seatList,
  seatMatches,
  type Seat,
  type SeatStatus,
} from "../lib/office-year-balance/seats";
import { extraOf, setExtra } from "../lib/office-year-balance/view";
import { normName } from "../lib/live";
import "../styles/office-year-balance.css";

export type BalancePageProps = { route: RouteOf<"balance"> };

const CHAMBER_LABEL: Record<ChamberKey, string> = {
  senate: "U.S. Senate",
  house: "U.S. House",
  governor: "Governors",
};
const CHAMBER_TAB: Record<ChamberKey, string> = {
  senate: "Senate",
  house: "House",
  governor: "Governors",
};
const STATUS_TEXT: Record<SeatStatus, string> = {
  held: "Not up",
  called: "Decided",
  leading: "Leading",
  runoff: "Runoff",
  undecided: "Undecided",
  untracked: "Not tracked",
};
const STATUS_LIVE: Partial<Record<SeatStatus, string>> = { called: "Called" };
const FILTER_TEXT: Record<string, string> = {
  held: "Not up this cycle",
  called: "Decided",
  leading: "Leading, not called",
  runoff: "In a runoff",
  undecided: "Undecided or no data",
  untracked: "Not tracked",
  up: "On the ballot",
  flipped: "Flipped party",
};
const PARTY_FILTERS = ["D", "R", "I", "O"] as const;
const OFFICE: Record<ChamberKey, string> = {
  senate: "senate",
  house: "house",
  governor: "governor",
};

type Enriched = Seat & {
  pid: string | null;
  era: number | null;
  drFile: number | null;
  liveRace: Race | null;
};

/** Same person? (the history file and the race files spell some names differently). */
function sameName(a: string, b: string): boolean {
  const na = normName(a);
  const nb = normName(b);
  if (na === nb) return true;
  const la = na.split(" ").pop();
  const lb = nb.split(" ").pop();
  return Boolean(la && la === lb);
}

function useLive(year: number) {
  const live = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (year === LIVE_YEAR) startLive();
  }, [year]);
  return live;
}

function statusText(s: Seat, final: boolean): string {
  if (s.status === "called" && !final) return STATUS_LIVE.called!;
  if (s.status === "called" && final)
    return s.up ? `Won ${s.elected ?? ""}`.trim() : "Held";
  return STATUS_TEXT[s.status];
}

export default function BalancePage({ route }: BalancePageProps) {
  const { year, chamber } = route;
  const live = useLive(year);
  const list = useMemo(
    () => seatList(year, chamber),
    [year, chamber, live.file],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const years = useMemo(
    () => balanceYears([...YEARS, LIVE_YEAR], chamber),
    [chamber],
  );
  const bar = useMemo(
    () =>
      balanceOfPower(year).find((c) => c.label === CHAMBER_LABEL[chamber]) ??
      null,
    [year, chamber, live.file],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  // Race files for names with candidate links, exact D-R margins and district maps: one office file
  // (data/office/senate.json, governor.json, or house-YYYY.json, which also holds earlier years' House winners)
  // when the index lists it, else every state's race file.
  const idx = useData(loadIndex, list ? "data/index.json" : null);
  const offIdx = idx.status === "ok" ? idx.data.offices : undefined;
  const idxDone = idx.status === "ok" || idx.status === "error" || idx.status === "missing";
  const oneFile: FileReq<StateRaces> | null = !offIdx
    ? null
    : chamber === "house"
      ? offIdx.house?.years?.[String(year)]
        ? { path: houseYearPath(year), load: () => loadHouseYear(year) }
        : null
      : offIdx[chamber]
        ? { path: officePath(chamber), load: () => loadOffice(chamber) }
        : null;
  const reqs = useMemo<FileReq<StateRaces>[]>(() => {
    if (!list || !idxDone) return [];
    if (oneFile) return [oneFile];
    const out = STATES.filter((s) => s !== "DC" || chamber === "house").map(
      racesReq,
    );
    if (chamber === "governor")
      for (const st of Object.keys(ODD_YEAR_GOVERNOR_HISTORY))
        out.push(statewideReq(st));
    return out;
  }, [list, chamber, idxDone, oneFile?.path]); // eslint-disable-line react-hooks/exhaustive-deps
  const many = useMany(
    reqs,
    `balance|${chamber}|${list ? "y" : "n"}|${idxDone ? (oneFile?.path ?? "states") : "wait"}`,
  );
  const byId = useMemo(() => {
    const m = new Map<string, Race>();
    for (const f of many.ok.values()) for (const r of f.races) m.set(r.id, r);
    return m;
  }, [many.ok]);

  const seats = useMemo<Enriched[]>(() => {
    if (!list) return [];
    return list.seats.map((s) => {
      const base = s.raceId ? byId.get(s.raceId) : undefined;
      const race = base ? finalRace(base, byId) : undefined;
      let pid: string | null = null;
      let drFile: number | null = null;
      if (race) {
        const o = outcome(race);
        const cand =
          (s.name
            ? race.cands.find((c) => c.winner && sameName(c.name, s.name!))
            : null) ??
          (s.name ? race.cands.find((c) => sameName(c.name, s.name!)) : null) ??
          (s.status === "called" || s.status === "held" ? o.winner : null);
        pid = cand?.pid ?? null;
        if (cand === o.winner) drFile = o.dr;
      }
      let flip = s.flip;
      // House flips across a map change compare different districts: drop them once both contests are known.
      if (flip && chamber === "house" && flip.prevRaceId && race) {
        const prev = byId.get(flip.prevRaceId);
        if (prev && prev.era !== race.era) flip = null;
      }
      return {
        ...s,
        flip,
        pid,
        era: race?.era ?? null,
        drFile,
        liveRace: race ?? null,
      };
    });
  }, [list, byId, chamber]);

  const party = route.party?.toUpperCase() ?? null;
  const shown = useMemo(
    () => seats.filter((s) => seatMatches(s, party, route.status)),
    [seats, party, route.status],
  );

  const counts = useMemo(() => {
    const byParty: Record<string, number> = { D: 0, R: 0, I: 0, O: 0 };
    const byStatus: Record<string, number> = {};
    let flips = 0;
    let up = 0;
    for (const s of seats) {
      if (s.bucket) byParty[s.bucket] += 1;
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
      if (s.flip) flips += 1;
      if (s.up) up += 1;
    }
    return { byParty, byStatus, flips, up };
  }, [seats]);

  useEffect(() => {
    if (!import.meta.env.DEV || !bar || !list) return;
    const sum = (k: "D" | "R" | "I" | "O") =>
      bar.called[k] + bar.leading[k] + bar.holdover[k];
    for (const k of PARTY_FILTERS)
      if (sum(k) !== counts.byParty[k])
        console.warn(
          `[balance page] ${chamber} ${year}: ${k} ${counts.byParty[k]} seats listed, bar has ${sum(k)}`,
        );
  }, [bar, list, counts, chamber, year]);

  const title = `${year} ${CHAMBER_LABEL[chamber]} balance of power`;
  usePageMeta({ title });

  const filtered = party || route.status;
  const filterText = [
    party ? (party === "OTHER" ? "Independent and other seats" : `${PARTY_NAME[party] ?? party} seats`) : null,
    route.status
      ? (FILTER_TEXT[route.status] ?? route.status).toLowerCase()
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const final = list?.final ?? true;
  const office = OFFICE[chamber];
  const ref = (p: {
    party?: string | null;
    status?: string | null;
    year?: number;
    chamber?: ChamberKey;
  }) => ({
    kind: "balance" as const,
    year: p.year ?? year,
    chamber: p.chamber ?? chamber,
    party: p.party === undefined ? route.party : p.party,
    status: p.status === undefined ? route.status : p.status,
  });

  const cols: Col<Enriched>[] = [
    {
      key: "seat",
      label: chamber === "house" ? "District" : "State",
      rowHeader: true,
      sort: (s) =>
        chamber === "house"
          ? `${s.state}-${s.district ?? ""}`
          : `${stateLabel(s.state)} ${s.cls ?? ""}`,
      cell: (s) =>
        !s.state ? (
          <span className="oyb-muted">{s.note ?? "Unknown"}</span>
        ) : chamber === "house" && s.district ? (
          <DrillLink
            to={{
              kind: "district",
              code: `${s.state}-${s.district}`,
              era: s.era,
            }}
          >
            {districtShort(`${s.state}-${s.district}`)}
          </DrillLink>
        ) : (
          <DrillLink to={{ kind: "state", state: s.state, office, year }}>
            {stateLabel(s.state)}
          </DrillLink>
        ),
    },
  ];
  if (chamber === "senate")
    cols.push({
      key: "cls",
      label: "Class",
      align: "center",
      sort: (s) => s.cls ?? null,
      cell: (s) =>
        s.cls ? (
          <DrillLink
            to={{ kind: "office", office: "senate", state: s.state }}
            aria-label={`Class ${s.cls}: every ${stateLabel(s.state)} Senate race`}
          >
            {s.cls}
          </DrillLink>
        ) : (
          <span className="oyb-muted">—</span>
        ),
    });
  cols.push(
    {
      key: "holder",
      label: final ? "Holder" : "Holder or leader",
      align: "left",
      sort: (s) => s.name,
      cell: (s) =>
        s.name ? (
          s.pid ? (
            <DrillLink to={{ kind: "candidate", slug: s.pid }}>
              {s.name}
            </DrillLink>
          ) : s.raceId ? (
            <DrillLink to={{ kind: "race", id: s.raceId }}>{s.name}</DrillLink>
          ) : (
            <span>{s.name}</span>
          )
        ) : (
          <span className="oyb-muted">{s.note ?? "Not known"}</span>
        ),
    },
    {
      key: "party",
      label: "Party",
      align: "left",
      sort: (s) => s.bucket,
      cell: (s) => <PartyTag party={s.party} to={{ office, year }} />,
    },
    {
      key: "elected",
      label: "Elected",
      sort: (s) => s.elected,
      descFirst: true,
      cell: (s) =>
        s.elected == null ? (
          <span className="oyb-muted">—</span>
        ) : s.raceId && s.status !== "leading" ? (
          <DrillLink
            to={{ kind: "race", id: s.raceId }}
            aria-label={`Elected ${s.elected}: open that contest`}
          >
            {s.elected}
          </DrillLink>
        ) : (
          <span>{s.elected}</span>
        ),
    },
    {
      key: "status",
      label: "Status",
      align: "left",
      sort: (s) => statusText(s, final),
      cell: (s) => {
        const t = statusText(s, final);
        return (
          <span className={`oyb-status oyb-status-${s.status}`}>
            {s.raceId ? (
              <DrillLink to={{ kind: "race", id: s.raceId }}>{t}</DrillLink>
            ) : (
              t
            )}
          </span>
        );
      },
    },
    {
      key: "margin",
      label: "Margin",
      sort: (s) => {
        const d = s.drFile ?? s.dr;
        return d != null ? Math.abs(d) : s.lead;
      },
      cell: (s) => {
        const d = s.drFile ?? s.dr;
        const t =
          d != null ? fmtMargin(d) : s.lead != null ? fmtLead(s.lead) : null;
        if (!t) return <span className="oyb-muted">—</span>;
        return s.raceId ? (
          <DrillLink to={{ kind: "race", id: s.raceId }}>{t}</DrillLink>
        ) : (
          <span>{t}</span>
        );
      },
    },
  );
  if (seats.some((s) => s.flip))
    cols.push({
      key: "flip",
      label: "Flip",
      name: "Party flip",
      align: "left",
      sort: (s) => (s.flip ? 1 : null),
      descFirst: true,
      cell: (s) =>
        s.flip && s.party ? (
          <FlipBadge
            from={s.flip.from}
            to={s.party}
            prevRaceId={s.flip.prevRaceId}
            tentative={s.status === "leading"}
          />
        ) : null,
    });

  if (!list) {
    return (
      <div className="app eh-page oyb">
        <h1>{title}</h1>
        <ChamberTabs
          chamber={chamber}
          make={(c) => ref({ chamber: c, party: null, status: null })}
        />
        <div className="card oyb-empty-card" role="status">
          <p>
            <strong>
              No seat list for {CHAMBER_LABEL[chamber]} in {year}.
            </strong>{" "}
            {year === LIVE_YEAR && live.loading
              ? "The 2026 results file is still loading."
              : year === LIVE_YEAR && live.error
                ? `The 2026 results file could not be loaded (${live.error}).`
                : chamber === "senate" && year < 1980
                  ? "Senate seat holders are tracked from 1980, when every seat had been filled by an election in this data."
                  : "The data covers even-year November elections from 1976 to 2026."}
          </p>
        </div>
        <YearStepper
          years={years}
          current={null}
          refFor={(y) => ref({ year: y, party: null, status: null })}
          label="Year"
        />
        <SourceBlock ids={["medsl-senate", "medsl-house", "candidates"]} />
      </div>
    );
  }

  const presentStatuses = Object.keys(counts.byStatus) as SeatStatus[];
  return (
    <div className="app eh-page oyb">
      <h1>{title}</h1>
      <p className="eh-lede">
        Every seat behind the balance-of-power bar
        {year === LIVE_YEAR ? " (unofficial 2026 count)" : ""}: who holds it,
        since when, and the contest that decided it. {list.note}
      </p>
      <ChamberTabs chamber={chamber} make={(c) => ref({ chamber: c })} />
      <YearStepper
        years={years}
        current={year}
        refFor={(y) => ref({ year: y })}
        label="Year"
      />
      {year === LIVE_YEAR && live.loading && !live.file ? (
        <p className="oyb-progress" role="status">
          Loading the 2026 results…
        </p>
      ) : null}
      {year === LIVE_YEAR && live.error ? (
        <div className="card eh-error" role="alert">
          <strong>The 2026 results could not be loaded.</strong>{" "}
          <span>
            Seats on the 2026 ballot show as undecided ({live.error}).
          </span>
        </div>
      ) : null}
      <div className="oyb-bal-summary">
        {bar ? (
          <Stat
            value={fmtInt(bar.majority)}
            label={`seats for control of ${bar.total}`}
          />
        ) : null}
        {PARTY_FILTERS.filter((p) => counts.byParty[p]).map((p) => (
          <Stat
            key={p}
            value={fmtInt(counts.byParty[p])}
            to={ref({ party: p, status: null })}
            label={
              <>
                <PartyTag party={p} short={false} />
                {!final &&
                seats.some((s) => s.bucket === p && s.status === "leading")
                  ? ` (${seats.filter((s) => s.bucket === p && s.status === "leading").length} leading)`
                  : ""}
              </>
            }
          />
        ))}
        {counts.up && counts.up !== seats.length ? (
          <Stat
            value={fmtInt(counts.up)}
            to={ref({ party: null, status: "up" })}
            label="on the ballot"
          />
        ) : null}
        {counts.flips ? (
          <Stat
            value={fmtInt(counts.flips)}
            to={ref({ party: null, status: "flipped" })}
            label="flipped party"
          />
        ) : null}
        {(["leading", "runoff", "undecided", "untracked"] as const)
          .filter((k) => counts.byStatus[k])
          .map((k) => (
            <Stat
              key={k}
              value={fmtInt(counts.byStatus[k])}
              to={ref({ party: null, status: k })}
              label={FILTER_TEXT[k].toLowerCase()}
            />
          ))}
      </div>
      <div className="oyb-filters">
        <label className="oyb-field">
          Party
          <select
            className="select"
            value={party ?? ""}
            onChange={(e) =>
              updateRoute((r) =>
                r.page === "balance"
                  ? { ...r, party: e.target.value || null }
                  : r,
              )
            }
          >
            <option value="">Every party</option>
            {party === "OTHER" ? (
              <option value="OTHER">
                Independent or other ({counts.byParty.I + counts.byParty.O})
              </option>
            ) : null}
            {PARTY_FILTERS.map((p) => (
              <option key={p} value={p}>
                {PARTY_NAME[p]} ({counts.byParty[p]})
              </option>
            ))}
          </select>
        </label>
        <label className="oyb-field">
          Status
          <select
            className="select"
            value={route.status ?? ""}
            onChange={(e) =>
              updateRoute((r) =>
                r.page === "balance"
                  ? { ...r, status: e.target.value || null }
                  : r,
              )
            }
          >
            <option value="">Every seat</option>
            {(["up", "flipped", ...presentStatuses] as string[])
              .filter((k, i, a) => a.indexOf(k) === i)
              .filter((k) =>
                k === "up"
                  ? counts.up && counts.up !== seats.length
                  : k === "flipped"
                    ? counts.flips
                    : true,
              )
              .map((k) => (
                <option key={k} value={k}>
                  {FILTER_TEXT[k] ?? k}
                </option>
              ))}
            {route.status &&
            !presentStatuses.includes(route.status as SeatStatus) &&
            !["up", "flipped"].includes(route.status) ? (
              <option value={route.status}>
                {FILTER_TEXT[route.status] ?? route.status}
              </option>
            ) : null}
          </select>
        </label>
        {filtered ? (
          <DrillLink
            to={ref({ party: null, status: null })}
            className="oyb-step"
          >
            Show every seat
          </DrillLink>
        ) : null}
      </div>
      <LoadProgress
        done={idxDone ? many.done : 0}
        total={idxDone ? many.total : 1}
        what="contest details for candidate links"
        slot
      />
      <LoadProblems
        failed={many.failed}
        missing={[]}
        retry={many.retry}
        label={(p) => p.replace(/^data\//, "")}
      />
      <SortTable
        rows={shown}
        cols={cols}
        rowKey={(s) => s.key}
        caption={`${chamber === "governor" ? "Governors" : `${CHAMBER_LABEL[chamber]} seats`} after the ${year} election${filtered ? `: ${filterText}` : ""} (${fmtInt(shown.length)} of ${fmtInt(seats.length)})`}
        sort={extraOf(route, "sort")}
        onSort={(s) => setExtra("sort", s)}
        tall={shown.length > 25}
        empty={`No seats match: ${filterText}.`}
      />
      <p className="oyb-note">
        Margins are the D share minus the R share when the top two were a
        Democrat and a Republican, otherwise the winner's lead over the
        runner-up. Names open the candidate's page where the contest files link
        them, otherwise the contest.
      </p>
      {chamber === "governor" ? <OddYearGovernors byId={byId} /> : null}
      <p className="oyb-note">
        Also:{" "}
        <DrillLink to={{ kind: "office", office, year }}>
          every{" "}
          {CHAMBER_LABEL[chamber] === "Governors"
            ? "governor"
            : CHAMBER_LABEL[chamber]}{" "}
          contest in {year}
        </DrillLink>{" "}
        · <DrillLink to={{ kind: "us", office, year }}>national map</DrillLink>{" "}
        ·{" "}
        <DrillLink to={{ kind: "year", year }}>
          everything on the ballot in {year}
        </DrillLink>
      </p>
      <SourceBlock
        ids={
          chamber === "senate"
            ? [
                "medsl-senate",
                "candidates",
                "congress-legislators",
                ...(year === LIVE_YEAR
                  ? ["wikipedia-live", "openamerica"]
                  : []),
              ]
            : chamber === "house"
              ? [
                  "medsl-house",
                  "candidates",
                  ...(year === LIVE_YEAR
                    ? ["wikipedia-live", "openamerica"]
                    : []),
                ]
              : [
                  "candidates",
                  "wikipedia-statewide",
                  "wikipedia",
                  ...(year === LIVE_YEAR
                    ? ["wikipedia-live", "openamerica"]
                    : []),
                ]
        }
        asOf={list.asOf ?? dataset.meta.built}
        notes={[
          list.asOf
            ? `2026 results file built ${fmtStamp(list.asOf)}; the count is unofficial until certified.`
            : null,
        ]}
      />
    </div>
  );
}

function ChamberTabs({
  chamber,
  make,
}: {
  chamber: ChamberKey;
  make: (c: ChamberKey) => DatumRef;
}) {
  return (
    <nav className="oyb-seg oyb-bal-tabs" aria-label="Chamber">
      {CHAMBERS.map((c) =>
        c === chamber ? (
          <span key={c} aria-current="page" className="oyb-tab-on">
            {CHAMBER_TAB[c]}
          </span>
        ) : (
          <DrillLink key={c} to={make(c)}>
            {CHAMBER_TAB[c]}
          </DrillLink>
        ),
      )}
    </nav>
  );
}

/** KY, LA, MS, NJ and VA elect governors in odd years: the full table the balance uses, with links to each contest. */
function OddYearGovernors({ byId }: { byId: Map<string, Race> }) {
  type Row = {
    st: string;
    elected: number;
    party: string;
    name: string;
    id: string;
  };
  const rows: Row[] = Object.entries(ODD_YEAR_GOVERNOR_HISTORY).flatMap(
    ([st, list]) =>
      list.map((g) => ({
        st,
        elected: g.elected,
        party: g.party,
        name: g.name,
        id: `${g.elected}-${st}-governor`,
      })),
  );
  return (
    <section className="oyb-section" aria-labelledby="oyb-odd">
      <h2 id="oyb-odd">Governors elected in odd years</h2>
      <p className="oyb-sub-lede">
        Kentucky, Louisiana and Mississippi elect governors the year before a
        presidential election; New Jersey and Virginia the year after. The
        balance counts the latest winner before each even-year election.
      </p>
      <SortTable
        rows={rows}
        rowKey={(r) => r.id}
        caption="Odd-year governor elections, 1971 to 2025"
        captionHidden
        sort={null}
        onSort={() => {}}
        tall
        cols={[
          {
            key: "st",
            label: "State",
            rowHeader: true,
            cell: (r) => (
              <DrillLink
                to={{ kind: "office", office: "governor", state: r.st }}
              >
                {stateLabel(r.st)}
              </DrillLink>
            ),
          },
          {
            key: "y",
            label: "Elected",
            cell: (r) =>
              byId.has(r.id) ? (
                <DrillLink to={{ kind: "race", id: r.id }}>
                  {r.elected}
                </DrillLink>
              ) : (
                <span>{r.elected}</span>
              ),
          },
          {
            key: "n",
            label: "Governor",
            align: "left",
            cell: (r) => {
              const race = byId.get(r.id);
              const w = race ? outcome(finalRace(race, byId)).winner : null;
              if (w?.pid)
                return (
                  <DrillLink to={{ kind: "candidate", slug: w.pid }}>
                    {r.name}
                  </DrillLink>
                );
              return race ? (
                <DrillLink to={{ kind: "race", id: r.id }}>{r.name}</DrillLink>
              ) : (
                <span>{r.name}</span>
              );
            },
          },
          {
            key: "p",
            label: "Party",
            align: "left",
            cell: (r) => (
              <PartyTag
                party={r.party}
                to={{ office: "governor", state: r.st }}
              />
            ),
          },
          {
            key: "m",
            label: "Share",
            cell: (r) => {
              const race = byId.get(r.id);
              const w = race ? outcome(finalRace(race, byId)).winner : null;
              const p = race && w ? candPct(finalRace(race, byId), w) : null;
              return p == null ? (
                <span className="oyb-muted">—</span>
              ) : (
                <DrillLink to={{ kind: "race", id: r.id }}>
                  {fmtPct(p)}
                </DrillLink>
              );
            },
          },
        ]}
      />
      <p className="oyb-note">
        Party is the winner's party when elected. Contests without a link are
        not in the statewide results files yet.
      </p>
    </section>
  );
}
