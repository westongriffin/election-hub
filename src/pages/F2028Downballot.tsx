import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { getSnapshot as liveSnapshot, startLive, subscribe as liveSubscribe } from "../lib/liveStore";
import { NoteText } from "../components/f2028down/shared";
import type { F2028Of } from "../lib/route";
import { navigate } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { loadDownballot2028, useData } from "../lib/fetchData";
import { fmtInt, fmtStamp } from "../lib/format";
import { districtShort, stateLabel } from "../lib/links";
import type { Downballot2028, DownballotSeat } from "../lib/datafiles";
import {
  FILTER_PARAM,
  PICK_PARAM,
  STATE_PARAM,
  SWING_PARAM,
  chamberOdds,
  decodeFilter,
  decodeScenario,
  decodeSeat,
  SEAT_PARAM,
  withLive2026House,
  decodeState,
  encodePicks,
  encodeSwing,
  patchQuery,
  projectSeats,
  type ChamberRules,
  type DbChamber,
  type Pick,
} from "../lib/downballot/model";
import { ChamberSummary } from "../components/f2028down/ChamberSummary";
import { Controls } from "../components/f2028down/Controls";
import { HouseGrid } from "../components/f2028down/HouseGrid";
import { Method } from "../components/f2028down/Method";
import { SeatTable } from "../components/f2028down/SeatTable";
import { SourceBlock, type SourceEntry } from "../components/f2028down/SourceBlock";
import { StateSeatMap } from "../components/f2028down/StateSeatMap";
import { DbShare } from "../components/f2028down/DbShare";
import "../styles/f2028-downballot.css";

export type F2028DownballotProps = { route: F2028Of<"senate"> | F2028Of<"house"> | F2028Of<"governor"> };

const TITLE: Record<DbChamber, string> = { senate: "2028 Senate map", governor: "2028 governor map", house: "2028 House map" };
const WIKI: Record<DbChamber, string> = {
  senate: "https://en.wikipedia.org/wiki/2028_United_States_Senate_elections",
  governor: "https://en.wikipedia.org/wiki/2028_United_States_gubernatorial_elections",
  house: "https://en.wikipedia.org/wiki/2028_United_States_House_of_Representatives_elections",
};
const SRC_WHAT: Record<string, string> = {
  "medsl-senate": "Last Senate results (2022, 2024)",
  "live-2026": "2026 results (specials and two-year terms)",
  "cand-governor": "Last governor results (2024)",
  candidates: "Last governor results (2024)",
  wikipedia: "2026 House results (Wikipedia tables)",
  openamerica: "2026 House results (state election offices)",
};

/** Seats with a usable shape (the data file is checked at runtime: a bad row is dropped, not fatal). */
function validSeats(list: unknown): DownballotSeat[] {
  if (!Array.isArray(list)) return [];
  return list.filter((s): s is DownballotSeat => !!s && typeof s === "object" && typeof (s as DownballotSeat).code === "string" && typeof (s as DownballotSeat).state === "string" && !!(s as DownballotSeat).prior);
}

/**
 * #/2028/senate, #/2028/governor, #/2028/house: editable maps of the seats up in 2028. Each seat starts from a simple,
 * explained model (last result + 2024 presidential margin + a national swing slider, with uncertainty); any seat can be set
 * to any of the seven ratings. The scenario lives in the address (ds, sp/gp/hp; see src/lib/downballot/model.ts).
 */
export default function F2028Downballot({ route }: F2028DownballotProps) {
  const chamber = route.sub as DbChamber;
  const file = useData(loadDownballot2028, "data/downballot-2028.json");
  usePageMeta({ title: TITLE[chamber] });

  return (
    <div className="app eh-page db-page">
      <SectionNav current={chamber} q={route.q} />
      <h1>{TITLE[chamber]}</h1>
      <DataStatus state={file} what="the 2028 Senate, governor and House seat list" retry={file.retry} />
      {file.status === "ok" ? <Body route={route} chamber={chamber} data={file.data} url={file.url} /> : null}
    </div>
  );
}

function Body({ route, chamber, data, url }: { route: F2028DownballotProps["route"]; chamber: DbChamber; data: Downballot2028; url: string }) {
  const listed = useMemo(() => validSeats(data[chamber]), [data, chamber]);
  // House seats the list has as undecided take the hourly 2026 results file's leader (see withLive2026House).
  const undecided = chamber === "house" && listed.some((s) => s.prior.year === 2026 && !s.prior.winner);
  useEffect(() => {
    if (undecided) startLive();
  }, [undecided]);
  const live = useSyncExternalStore(liveSubscribe, liveSnapshot, liveSnapshot);
  const seats = useMemo(() => (undecided ? withLive2026House(listed, live.file) : listed), [listed, undecided, live.file]);
  const order = useMemo(() => seats.map((s) => s.code), [seats]);
  const codes = useMemo(() => new Set(order), [order]);
  const sc = useMemo(() => decodeScenario(route.q, chamber, codes), [route.q, chamber, codes]);
  const projections = useMemo(() => projectSeats(seats, sc, chamber), [seats, sc, chamber]);

  const rules: ChamberRules = useMemo(() => {
    const h = chamber === "house" ? {} : (data.holdovers?.[chamber] ?? {});
    const holdD = Number(h.D) || 0;
    const holdR = Number(h.R) || 0;
    const holdI = Number(h.I) || 0;
    const total = chamber === "house" ? 435 : seats.length + holdD + holdR + holdI;
    return { total, majority: Math.floor(total / 2) + 1, holdD, holdR, holdI, vpTie: chamber === "senate" };
  }, [chamber, data, seats.length]);
  const odds = useMemo(() => chamberOdds(projections, rules), [projections, rules]);

  const filter = decodeFilter(route.q) ?? (chamber === "house" ? "close" : "all");
  const state = chamber === "house" ? decodeState(route.q) : null;
  const tableHead = useRef<HTMLHeadingElement>(null);
  const jumpTable = useCallback(() => {
    tableHead.current?.scrollIntoView({ block: "start" });
    tableHead.current?.focus({ preventScroll: true });
  }, []);

  const write = useCallback(
    (patch: Record<string, string | null>) => navigate({ page: "f2028", sub: chamber, q: patchQuery(route.q, patch) }, { replace: true }),
    [route.q, chamber],
  );
  const setPicks = (picks: Record<string, Pick>) => write({ [PICK_PARAM[chamber]]: encodePicks(picks, order) });
  const onSet = (code: string, o: Pick | undefined) => {
    const next = { ...sc.picks };
    if (o) next[code] = o;
    else delete next[code];
    setPicks(next);
  };

  const pickCount = Object.keys(sc.picks).length;
  // The worked example: the seat named in dbseat= (the table's model columns link there), else the closest seat.
  const seatCode = decodeSeat(route.q, codes);
  const example = useMemo(() => {
    const asked = seatCode ? projections.find((p) => p.code === seatCode) : undefined;
    if (asked) return asked;
    const pool = projections.filter((p) => p.inputs.base != null);
    return pool.length ? pool.reduce((a, b) => (Math.abs(b.margin) < Math.abs(a.margin) ? b : a)) : null;
  }, [projections, seatCode]);

  if (seats.length === 0)
    return (
      <div className="card eh-missing" role="status">
        <strong>No {chamber === "house" ? "House districts" : chamber === "governor" ? "governor's races" : "Senate seats"} in the data file yet.</strong>{" "}
        <span>The 2028 seat list for this map has not been built. Check back after the next data update.</span>
      </div>
    );

  const noun = chamber === "house" ? "districts" : chamber === "governor" ? "races" : "seats";
  const special = seats.filter((s) => s.special).length;
  const notes = projections.filter((p) => p.seat.note);

  // Sources: the last results (by source id), incumbents (Wikipedia's 2028 page), presidential margins, the file itself.
  const srcCount = new Map<string, number>();
  for (const s of seats) if (s.src) srcCount.set(s.src, (srcCount.get(s.src) ?? 0) + 1);
  const entries: SourceEntry[] = [
    ...[...srcCount.entries()].map(([id, n]) => ({ id, what: `${SRC_WHAT[id] ?? "Last results"}: ${fmtInt(n)} ${n === 1 ? noun.replace(/s$/, "") : noun}`, asOf: data.generatedAt })),
    { id: "wikipedia", what: chamber === "house" ? "Seats up and redistricting notes" : "Incumbents and whether they are running", url: WIKI[chamber] },
  ];
  if (seats.some((s) => s.pres2024 != null)) entries.push({ id: "medsl-president", what: "2024 presidential margins" });

  return (
    <>
      <p className="db-lead">
        {chamber === "senate" ? (
          <>
            <DrillLink to={{ kind: "office", office: "senate" }}>{fmtInt(seats.length)} Senate seats</DrillLink> are up in 2028
            {special ? ` (${seats.length - special} regular class 3 seats and ${special} special election${special === 1 ? "" : "s"})` : ""};{" "}
            <DrillLink to={{ kind: "balance", year: 2026, chamber: "senate" }}>{fmtInt(rules.holdD + rules.holdR + rules.holdI)} are not</DrillLink>.
          </>
        ) : chamber === "governor" ? (
          <>
            <DrillLink to={{ kind: "office", office: "governor" }}>{fmtInt(seats.length)} states</DrillLink> elect a governor in 2028;{" "}
            <DrillLink to={{ kind: "balance", year: 2026, chamber: "governor" }}>{fmtInt(rules.holdD + rules.holdR + rules.holdI)} governors</DrillLink> are not up.
          </>
        ) : (
          <>
            All <DrillLink to={{ kind: "office", office: "house" }}>{fmtInt(seats.length)} House seats</DrillLink> are up in 2028. Members are the{" "}
            <DrillLink to={{ kind: "balance", year: 2026, chamber: "house" }}>2026 winners</DrillLink> (unofficial until certified); some states may redraw their
            districts before 2028.
          </>
        )}{" "}
        Each {noun.replace(/s$/, "")} starts from a simple model; {chamber === "house" ? "click or tap a district" : "click or tap a state"} to set your own rating.
      </p>

      <ChamberSummary chamber={chamber} seats={projections} rules={rules} odds={odds} q={route.q} onJumpTable={jumpTable} />

      <Controls
        swing={sc.swing}
        pickCount={pickCount}
        noun={noun}
        onSwing={(v) => write({ [SWING_PARAM]: encodeSwing(v) })}
        onBlank={() => setPicks(Object.fromEntries(order.map((c) => [c, "T" as Pick])))}
        onClear={() => setPicks({})}
        onReset={() => write({ [SWING_PARAM]: null, [PICK_PARAM[chamber]]: null, [FILTER_PARAM]: null, [STATE_PARAM]: null })}
      />

      <section className="card db-card" aria-labelledby="db-map-h">
        <h2 id="db-map-h" className="db-h2">
          {chamber === "house" ? "Districts by state" : "Map"}
        </h2>
        {chamber === "house" ? (
          <HouseGrid seats={projections} onSet={onSet} onSkip={jumpTable} />
        ) : (
          <StateSeatMap chamber={chamber} seats={projections} onSet={onSet} onSkip={jumpTable} />
        )}
        <Legend house={chamber === "house"} />
      </section>

      <DbShare chamber={chamber} seats={projections} rules={rules} odds={odds} swing={sc.swing} q={route.q} />

      <SeatTable ref={tableHead} chamber={chamber} seats={projections} filter={filter} state={state} q={route.q} onSet={onSet} />

      <Method
        chamber={chamber}
        example={example}
        swing={sc.swing}
        chosen={seatCode}
        closeRef={{ kind: "f2028", sub: chamber, q: patchQuery(route.q, { [SEAT_PARAM]: null }) }}
      />

      <section className="card db-card db-notes" aria-labelledby="db-notes-h">
        <h2 id="db-notes-h" className="db-h2">
          About the data
        </h2>
        {notes.length ? (
          <ul>
            {notes.map((p) => (
              <li key={p.code}>
                <DrillLink to={chamber === "house" ? { kind: "district", code: p.code } : { kind: "state", state: p.seat.state }}>
                  {chamber === "house" ? districtShort(p.code) : stateLabel(p.seat.state)}
                </DrillLink>
                : <NoteText p={p} chamber={chamber} />
              </li>
            ))}
          </ul>
        ) : null}
        {data.note ? <p className="small muted">{data.note}</p> : null}
        <p className="small muted">
          No 2028 {chamber === "house" ? "House" : chamber === "senate" ? "Senate" : "governor"} general-election polls are used: almost none exist yet.
        </p>
      </section>

      <SourceBlock entries={entries}>
        <p className="small">
          Seat list: <DrillLink to={{ kind: "external", url }}>downballot-2028.json</DrillLink>, built {fmtStamp(data.generatedAt)}.
        </p>
      </SourceBlock>
    </>
  );
}

function Legend({ house }: { house: boolean }) {
  const items: [string, string][] = [
    ["Safe D", "var(--db-D-4)"],
    ["Likely D", "var(--db-D-3)"],
    ["Lean D", "var(--db-D-2)"],
    ["Tossup", "var(--db-mid)"],
    ["Lean R", "var(--db-R-2)"],
    ["Likely R", "var(--db-R-3)"],
    ["Safe R", "var(--db-R-4)"],
  ];
  return (
    <div className="db-maplegend" aria-hidden="true">
      {items.map(([l, c]) => (
        <span key={l} className="db-maplegend-item">
          <span className="db-swatch" style={{ background: c }} />
          {l}
        </span>
      ))}
      <span className="db-maplegend-item">
        <span className="db-swatch hatch" style={{ background: "var(--db-D-3)" }} />
        <span className="db-swatch hatch" style={{ background: "var(--db-R-3)" }} />
        Your picks (hatched)
      </span>
      {house ? null : (
        <span className="db-maplegend-item">
          <span className="db-swatch" style={{ background: "var(--db-none)" }} />
          No race in 2028
        </span>
      )}
    </div>
  );
}
