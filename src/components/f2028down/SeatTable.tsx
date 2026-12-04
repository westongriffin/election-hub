import { forwardRef, useMemo, type ChangeEvent } from "react";
import { DrillLink } from "../DrillLink";
import { fmtChance, fmtMargin } from "../../lib/format";
import { nameSlug, stateLabel, type DatumRef } from "../../lib/links";
import { navigate } from "../../lib/route";
import {
  FILTER_PARAM,
  PICKS,
  RATINGS,
  SEAT_PARAM,
  STATE_PARAM,
  filterParam,
  isPick,
  patchQuery,
  type DbChamber,
  type Pick,
  type SeatProjection,
  type TableFilter,
} from "../../lib/downballot/model";
import { onStickyFocus } from "../forecast/stickyFocus";
import { chanceText, onFillClass, pickLabel, ratingFill, seatName } from "./shared";

type Props = {
  chamber: DbChamber;
  seats: SeatProjection[];
  filter: TableFilter;
  /** House only: one state's districts, or null for every state. */
  state: string | null;
  q: string;
  onSet: (code: string, o: Pick | undefined) => void;
};

const FILTERS: { id: TableFilter; label: string }[] = [
  { id: "all", label: "All seats" },
  { id: "close", label: "Competitive (not Safe)" },
  { id: "picked", label: "Your picks" },
  ...RATINGS.map((r) => ({ id: r as TableFilter, label: r })),
];

function matches(p: SeatProjection, f: TableFilter): boolean {
  if (f === "all") return true;
  if (f === "close") return !p.shown.startsWith("Safe");
  if (f === "picked") return !!p.pick;
  return p.shown === f;
}

/** The incumbent's person page: the pid when the data has one, else the site's person-id pattern (name + state). */
function personRef(p: SeatProjection): DatumRef | null {
  const i = p.seat.incumbent;
  if (!i) return null;
  return { kind: "candidate", slug: i.pid ?? `${nameSlug(i.name)}-${p.seat.state.toLowerCase()}` };
}

/** True when the last race's margin is the two parties' totals because both of the top two were from one party. */
const partyTotals = (p: SeatProjection) => /same party/i.test(p.seat.note ?? "");

const TWO_PARTY_TIP =
  "Two-party margin: the Democratic minus the Republican share of the votes for the two parties only. The race page shows the margin between the top two candidates among all votes, which can differ.";

/** Every seat with its inputs, the model's numbers and a pick control. Rows are in state order (districts in order). */
export const SeatTable = forwardRef<HTMLHeadingElement, Props>(function SeatTable({ chamber, seats, filter, state, q, onSet }, headingRef) {
  const states = useMemo(() => [...new Set(seats.map((p) => p.seat.state))].sort((a, b) => stateLabel(a).localeCompare(stateLabel(b))), [seats]);
  const rows = useMemo(
    () =>
      seats
        .filter((p) => matches(p, filter) && (!state || p.seat.state === state))
        .sort((a, b) => stateLabel(a.seat.state).localeCompare(stateLabel(b.seat.state)) || a.code.localeCompare(b.code)),
    [seats, filter, state],
  );
  const setView = (patch: Record<string, string | null>) => navigate({ page: "f2028", sub: chamber, q: patchQuery(q, patch) }, { replace: true });
  const house = chamber === "house";
  const seatHead = house ? "District" : "State";
  const incHead = house ? "Member" : chamber === "governor" ? "Governor" : "Senator";
  /** The seat's own 2028 numbers: this map with dbseat=, which the method card below works through. */
  const seatRef = (p: SeatProjection): DatumRef => ({ kind: "f2028", sub: chamber, q: patchQuery(q, { [SEAT_PARAM]: p.code }) });

  return (
    <section className="card db-card" aria-labelledby="db-table-h">
      <div className="db-table-head">
        <h2 id="db-table-h" className="db-h2" tabIndex={-1} ref={headingRef}>
          {house ? "Districts" : "Seats"}
        </h2>
        <div className="db-table-controls">
          <label className="db-field">
            <span>Show</span>
            <select value={filter} onChange={(e: ChangeEvent<HTMLSelectElement>) => setView({ [FILTER_PARAM]: filterParam(e.target.value as TableFilter) })}>
              {FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          {house ? (
            <label className="db-field">
              <span>State</span>
              <select value={state ?? ""} onChange={(e) => setView({ [STATE_PARAM]: e.target.value || null })}>
                <option value="">Every state</option>
                {states.map((s) => (
                  <option key={s} value={s}>
                    {stateLabel(s)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </div>
      <p className="small muted db-table-count" role="status">
        Showing {rows.length} of {seats.length} {house ? "districts" : chamber === "governor" ? "races" : "seats"}.
        <span className="db-scroll-hint"> Scroll sideways for more columns.</span>
      </p>
      <div className="db-table-scroll" tabIndex={0} role="region" onFocus={onStickyFocus} aria-label={`${house ? "District" : "Seat"} table, scrolls sideways`}>
        <table className="db-table db-table-stack">
          <thead>
            <tr>
              <th scope="col" className="left">
                {seatHead}
              </th>
              <th scope="col" className="left">
                {incHead}
              </th>
              {house ? null : (
                <th scope="col" className="left">
                  Status
                </th>
              )}
              <th scope="col" title={TWO_PARTY_TIP}>
                Last race <span className="db-th-sub">two-party margin</span>
              </th>
              <th scope="col" title={TWO_PARTY_TIP}>
                2024 president <span className="db-th-sub">two-party margin</span>
              </th>
              <th scope="col">Baseline</th>
              <th scope="col">Model</th>
              <th scope="col">Chance</th>
              <th scope="col" className="left">
                Rating
              </th>
              <th scope="col" className="left">
                Your pick
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={house ? 9 : 10} className="left muted db-td-empty">
                  No {house ? "districts" : "seats"} match this filter.{" "}
                  <button type="button" className="db-linkbtn" onClick={() => setView({ [FILTER_PARAM]: "all", [STATE_PARAM]: null })}>
                    Show every {house ? "district" : "seat"}
                  </button>
                </td>
              </tr>
            ) : null}
            {rows.map((p) => {
              const s = p.seat;
              const person = personRef(p);
              const own = seatRef(p);
              const presRace: DatumRef = { kind: "race", id: `2024-${s.state}-president` };
              const lastRace: DatumRef = { kind: "race", id: s.raceId ?? `${s.prior.year}-${s.state}-${chamber}` };
              return (
                <tr key={p.code} className={p.pick ? "db-picked" : undefined}>
                  <th scope="row" className="left">
                    <DrillLink to={house ? { kind: "district", code: p.code } : { kind: "state", state: s.state }}>{seatName(p, chamber)}</DrillLink>
                    {s.special ? <span className="db-tag">Special</span> : null}
                    {s.note ? (
                      <span className="db-note-mark" title={s.note}>
                        <span aria-hidden="true">*</span>
                        <span className="sr-only">Note: {s.note}</span>
                      </span>
                    ) : null}
                  </th>
                  <td className="left" data-label={incHead}>
                    {s.incumbent && person ? (
                      <>
                        <DrillLink to={person}>{s.incumbent.name}</DrillLink>{" "}
                        <DrillLink to={{ kind: "party", party: s.incumbent.party, office: chamber }} className="db-party" aria-label={`${s.incumbent.party === "D" ? "Democratic" : s.incumbent.party === "R" ? "Republican" : s.incumbent.party} ${chamber} results`}>
                          ({s.incumbent.party})
                        </DrillLink>
                      </>
                    ) : (
                      <DrillLink to={lastRace}>{s.special ? "Appointee or vacant" : "No 2026 winner yet"}</DrillLink>
                    )}
                  </td>
                  {house ? null : (
                    <td className="left small wrap" data-label="Status">
                      {s.status ? <DrillLink to={{ kind: "source", id: "wikipedia" }}>{s.status}</DrillLink> : <span className="muted">Unknown</span>}
                    </td>
                  )}
                  <td className="db-last" data-label="Last race (two-party)">
                    <DrillLink to={lastRace} title={partyTotals(p) ? `${TWO_PARTY_TIP} Both of the top two were from one party, so this uses the parties' totals.` : TWO_PARTY_TIP}>
                      {s.prior.year}: {s.prior.margin == null ? (s.prior.winner ? `${s.prior.winner} won, no two-party race` : "undecided") : fmtMargin(s.prior.margin)}
                      {partyTotals(p) ? <span className="db-cell-note"> party totals</span> : null}
                    </DrillLink>
                  </td>
                  <td data-label="2024 president (two-party)">
                    {s.pres2024 == null ? (
                      <span className="muted" title="2024 presidential votes by 2026 district are not in the data">
                        n/a
                      </span>
                    ) : (
                      <DrillLink to={presRace} title={TWO_PARTY_TIP}>
                        {fmtMargin(s.pres2024)}
                      </DrillLink>
                    )}
                  </td>
                  <td data-label="Baseline">
                    <DrillLink to={own}>{p.inputs.base == null ? "Even (no data)" : fmtMargin(p.inputs.base)}</DrillLink>
                  </td>
                  <td data-label="Model">
                    <DrillLink to={own}>{fmtMargin(p.margin)}</DrillLink>
                  </td>
                  <td data-label="Chance">
                    <DrillLink to={own} aria-label={`${p.pD >= 0.5 ? "Democratic" : "Republican"} chance ${fmtChance(p.pD >= 0.5 ? p.pD : 1 - p.pD)}`}>
                      {chanceText(p.pD)}
                    </DrillLink>
                  </td>
                  <td className="left" data-label="Rating">
                    <DrillLink to={{ kind: "f2028", sub: chamber, q: patchQuery(q, { [FILTER_PARAM]: filterParam(p.shown) }) }} className={`db-chip ${onFillClass(p.shown)}${p.pick ? " hatch" : ""}`} style={{ background: ratingFill(p.shown), ["--db-fill" as string]: ratingFill(p.shown) }}>
                      {p.shown}
                    </DrillLink>
                  </td>
                  <td className="left db-td-pick" data-label="Your pick">
                    <select
                      className="db-pick-select"
                      aria-label={`Your pick for ${seatName(p, chamber)}`}
                      value={p.pick ?? ""}
                      onChange={(e) => onSet(p.code, isPick(e.target.value) ? e.target.value : undefined)}
                    >
                      <option value="">Use model ({p.rating})</option>
                      {PICKS.map((o) => (
                        <option key={o} value={o}>
                          {pickLabel(o)}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted db-table-foot">
        The last-race and 2024 margins are two-party margins (the Democratic minus the Republican share of the votes for the two parties), the numbers the model
        uses. A race page shows the margin between the top two candidates among all votes, so it can differ, most where third-party or same-party candidates did
        well. The baseline, model and chance link to the worked example below for that {house ? "district" : "seat"}.
      </p>
    </section>
  );
});
