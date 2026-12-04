// "Down-ballot" on the national history page: how many statewide contests (other than President, Senate, House and
// governor) and local races the data has for the selected year, with links to the year overview and the states.
import { DrillLink } from "../DrillLink";
import { DataStatus } from "../ErrorBoundary";
import { fmtInt } from "../../lib/format";
import type { UseData } from "../../lib/fetchData";
import type { DataIndex } from "../../lib/datafiles";
import "../../styles/history-page.css";

/** Per-year contest counts (byYear) are written by scripts/build-catalog.mjs; older index files lack them. */
type StatewideEntry = DataIndex["statewide"][string];

function statewideCount(index: DataIndex, year: number): { contests: number; states: number } | null {
  let contests = 0;
  let states = 0;
  let known = false;
  for (const e of Object.values(index.statewide ?? {}) as StatewideEntry[]) {
    if (!e.byYear) continue;
    known = true;
    const n = e.byYear[String(year)] ?? 0;
    contests += n;
    if (n > 0) states += 1;
  }
  return known ? { contests, states } : null;
}

function statesWithStatewide(index: DataIndex, year: number): number {
  return Object.values(index.statewide ?? {}).filter((e) => e.years && e.years[0] <= year && e.years[1] >= year && e.contests > 0).length;
}

export function DownballotCard({
  year,
  index,
  placement,
}: {
  year: number;
  index: UseData<DataIndex>;
  /** "side": in the column beside the map. "flow": a span-4 card in the main grid (the presidential view at mid widths, where the column is full). */
  placement: "side" | "flow";
}) {
  const to = { kind: "year", year } as const;
  const hid = `hp-down-h-${placement}`;
  return (
    <section className={`card hp-section hp-downballot hp-down--${placement}${placement === "flow" ? " span-4" : ""}`} aria-labelledby={hid}>
      <div className="card-head">
        <h2 id={hid}>Down-ballot {year}</h2>
        <p>Statewide offices, courts, ballot measures and local races</p>
      </div>
      <DataStatus state={index} what="the down-ballot counts" retry={index.retry} />
      {index.status === "ok"
        ? (() => {
            const sw = statewideCount(index.data, year);
            const local = index.data.local?.[String(year)];
            const localRaces = local ? Object.values(local).reduce((s, x) => s + (x.races ?? 0), 0) : null;
            const localStates = local ? Object.values(local).filter((x) => x.races > 0).length : 0;
            return (
              <dl className="hp-stats">
                <div>
                  <dt>Statewide contests</dt>
                  <dd>
                    {sw ? (
                      <>
                        <DrillLink to={to}>
                          <strong className="tabular">{fmtInt(sw.contests)}</strong>
                        </DrillLink>{" "}
                        <span className="muted">
                          in <DrillLink to={to}>{sw.states} states</DrillLink>
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="muted">Data for </span>
                        <DrillLink to={to}>{fmtInt(statesWithStatewide(index.data, year))} states</DrillLink>
                        <span className="muted"> covers {year}; open a state for its contests</span>
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Local races</dt>
                  <dd>
                    {localRaces != null ? (
                      <>
                        <DrillLink to={to}>
                          <strong className="tabular">{fmtInt(localRaces)}</strong>
                        </DrillLink>{" "}
                        <span className="muted">
                          in <DrillLink to={to}>{localStates} states</DrillLink>
                        </span>
                      </>
                    ) : (
                      <span className="muted">Not covered for {year} (November ballots of even years from 2016 only)</span>
                    )}
                  </dd>
                </div>
              </dl>
            )
          })()
        : null}
      <p className="hp-down-more">
        <DrillLink to={to}>Every election in {year}</DrillLink>
      </p>
      <p className="muted small hp-note">
        Sources: <DrillLink to={{ kind: "source", id: "medsl-statewide" }}>MEDSL statewide</DrillLink>,{" "}
        <DrillLink to={{ kind: "source", id: "wikipedia-statewide" }}>Wikipedia</DrillLink>, <DrillLink to={{ kind: "source", id: "kritzer" }}>Kritzer</DrillLink>,{" "}
        <DrillLink to={{ kind: "source", id: "ncsl" }}>NCSL</DrillLink>, <DrillLink to={{ kind: "source", id: "medsl-local" }}>MEDSL local</DrillLink>.
      </p>
    </section>
  );
}
