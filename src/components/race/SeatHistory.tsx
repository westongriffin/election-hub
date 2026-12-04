import { useId, type ReactNode } from "react";
import type { Race } from "../../lib/datafiles";
import { fmtDate, fmtInt, partyVar } from "../../lib/format";
import { districtShort } from "../../lib/links";
import { isUnofficial, raceDate, raceMargin, sortCands, stageInline, stageShort, type SeatChain } from "../../lib/race-district/race";
import { DrillLink } from "../DrillLink";
import { CandName } from "./CandidateTable";
import { partyRef } from "./refs";
import { TableScroll } from "./TableScroll";

/** Winner names of a race ("A and B" for multi-seat races); the runoff note when nobody won outright. */
export function Winners({ race }: { race: Race }) {
  const sorted = sortCands(race.cands);
  const w = sorted.filter((c) => c.winner);
  if (!w.length) {
    const adv = sorted.filter((c) => c.advanced);
    if (adv.length)
      return (
        <span>
          Runoff:{" "}
          {adv.map((c, i) => (
            <span key={c.name}>
              {i > 0 ? " vs " : ""}
              <CandName c={c} race={race} />
            </span>
          ))}
        </span>
      );
    return <span className="rc-dim">No winner recorded</span>;
  }
  if (race.measure) return <span>{race.measure.passed == null ? "Result not recorded" : race.measure.passed ? "Passed" : "Failed"}</span>;
  return (
    <span className="rc-winners">
      {w.map((c, i) => (
        <span key={c.name} className="rc-winner">
          {i > 0 ? ", " : ""}
          <span className="rc-chip" style={{ background: partyVar(c.party) }} aria-hidden="true" />
          <CandName c={c} race={race} />
          {" ("}
          <DrillLink to={partyRef(race, c.party)}>{c.party}</DrillLink>
          {")"}
        </span>
      ))}
    </span>
  );
}

function NavCard({ dir, race }: { dir: "prev" | "next"; race: Race | null }) {
  if (!race)
    return (
      <div className={`rc-nav-card rc-nav-${dir} is-empty`}>
        <span className="rc-nav-kicker">{dir === "prev" ? "Previous" : "Next"} race for this seat</span>
        <span className="rc-dim">{dir === "prev" ? "None earlier in the data" : "None later in the data"}</span>
      </div>
    );
  const m = raceMargin(race);
  return (
    <DrillLink to={{ kind: "race", id: race.id }} className={`rc-nav-card rc-nav-${dir}`}>
      <span className="rc-nav-kicker">
        {dir === "prev" ? "← Previous" : "Next →"}: {race.year}
        {race.special ? " special" : ""}
        {race.stage === "runoff" ? " runoff" : ""}
      </span>
      <span className="rc-nav-main">
        {sortCands(race.cands)
          .filter((c) => c.winner)
          .map((c) => `${c.name} (${c.party})`)
          .join(", ") ||
          (sortCands(race.cands).some((c) => c.advanced)
            ? `Runoff: ${sortCands(race.cands)
                .filter((c) => c.advanced)
                .map((c) => `${c.name} (${c.party})`)
                .join(" vs ")}`
            : "No winner recorded")}
      </span>
      <span className="rc-nav-sub">{m.text}</span>
    </DrillLink>
  );
}

/** Previous and next race for the same seat. */
export function SeatNav({ chain }: { chain: SeatChain }) {
  return (
    <nav className="rc-nav" aria-label="Previous and next race for this seat">
      <NavCard dir="prev" race={chain.prev} />
      <NavCard dir="next" race={chain.next} />
    </nav>
  );
}

/** Every race for the same seat, oldest first, the current one marked. */
export function SeatHistory({
  chain,
  current,
  title,
  showEra,
  footer,
}: {
  chain: SeatChain;
  current: Race | null;
  title: string;
  showEra?: boolean;
  footer?: ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="card rc-card" aria-labelledby={headingId}>
      <div className="rc-card-head">
        <h2 id={headingId}>{title}</h2>
        <p className="rc-sub">
          {chain.races.length} contest{chain.races.length === 1 ? "" : "s"}, {chain.races[0]?.year}–{chain.races[chain.races.length - 1]?.year}
        </p>
      </div>
      {current ? <SeatNav chain={chain} /> : null}
      <RaceList races={chain.races} current={current} headingId={headingId} showEra={showEra} />
      {footer}
    </section>
  );
}

/** A table of races: year, stage, winner, margin, total, (map era). */
export function RaceList({
  races,
  current,
  headingId,
  showEra,
  showDistrict,
}: {
  races: Race[];
  current: Race | null;
  headingId: string;
  showEra?: boolean;
  showDistrict?: boolean;
}) {
  return (
    <TableScroll labelledBy={headingId}>
      <table className="rc-table rc-list">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col" className="rc-td-left">
              Winner
            </th>
            <th scope="col">Margin</th>
            <th scope="col">Total votes</th>
            {showEra ? <th scope="col">Map</th> : null}
          </tr>
        </thead>
        <tbody>
          {[...races].reverse().map((r) => {
            const m = raceMargin(r);
            const here = current?.id === r.id;
            const d = raceDate(r);
            return (
              <tr key={r.id} className={here ? "rc-row-here" : undefined} aria-current={here ? "page" : undefined}>
                <th scope="row">
                  <DrillLink to={{ kind: "race", id: r.id }}>
                    {r.year}
                    {r.stage !== "general" || r.special ? ` ${stageInline(r)}` : ""}
                  </DrillLink>
                  {here ? <span className="rc-mark rc-mark-here">This page</span> : null}
                  {isUnofficial(r) ? <span className="rc-mark">Unofficial</span> : null}
                  {d?.known && (r.stage !== "general" || r.special) ? <span className="rc-cell-sub">{fmtDate(d.iso)}</span> : null}
                  {showDistrict && r.seat ? <span className="rc-cell-sub">{districtShort(`${r.state}-${r.seat}`)}</span> : null}
                </th>
                <td className="rc-td-left">
                  <Winners race={r} />
                </td>
                <td className="rc-num">
                  <DrillLink to={{ kind: "race", id: r.id }}>{m.text}</DrillLink>
                </td>
                <td className="rc-num">
                  {r.total != null ? <DrillLink to={{ kind: "race", id: r.id }}>{fmtInt(r.total)}</DrillLink> : <span className="rc-dim">—</span>}
                </td>
                {showEra ? (
                  <td className="rc-num">
                    {r.era && r.seat ? (
                      <DrillLink to={{ kind: "district", code: `${r.state}-${r.seat}`, era: r.era }}>{r.era} map</DrillLink>
                    ) : (
                      <span className="rc-dim">—</span>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** Other contests for the same office on the same year's calendar (primaries, runoffs, specials). */
export function OtherStages({ races, year }: { races: Race[]; year: number }) {
  const headingId = useId();
  if (!races.length) return null;
  return (
    <section className="card rc-card" aria-labelledby={headingId}>
      <div className="rc-card-head">
        <h2 id={headingId}>Other contests for this office in {year}</h2>
        <p className="rc-sub">Primaries, runoffs and special elections in the data</p>
      </div>
      <ul className="rc-stage-list">
        {races.map((r) => {
          const d = raceDate(r);
          const m = raceMargin(r);
          return (
            <li key={r.id}>
              <DrillLink to={{ kind: "race", id: r.id }} className="rc-stage-link">
                {stageShort(r)}
                {r.office === "house" && r.seat ? ` · ${districtShort(`${r.state}-${r.seat}`)}` : ""}
              </DrillLink>
              <span className="rc-stage-meta">
                {d?.known ? `${fmtDate(d.iso)} · ` : ""}
                <Winners race={r} /> · <DrillLink to={{ kind: "race", id: r.id }}>{m.text}</DrillLink>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
