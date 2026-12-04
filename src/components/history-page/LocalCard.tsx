// "Local elections" on a state's history page: how many local contests the state had on that year's November ballot
// (data/index.json), broken down by kind of office once data/local/<year>/XX.json has loaded (deferred until the card
// is near the screen: some files are 2 MB), with a link to #/local/XX/<year>. Says plainly when there is no coverage.
import { useMemo, useRef } from "react";
import { DrillLink } from "../DrillLink";
import { DataStatus } from "../ErrorBoundary";
import { fmtInt } from "../../lib/format";
import { stateLabel } from "../../lib/links";
import { loadLocal, type UseData, useData } from "../../lib/fetchData";
import type { DataIndex, StateRaces } from "../../lib/datafiles";
import { LOCAL_TYPES, LOCAL_TYPE_LABEL, localType, type LocalType } from "../../lib/history-page/refs";
import { useInView } from "./useInView";
import "../../styles/history-page.css";

export function LocalCard({ state, year, index }: { state: string; year: number; index: UseData<DataIndex> }) {
  const ref = useRef<HTMLElement>(null);
  const near = useInView(ref);
  const years = index.status === "ok" ? Object.keys(index.data.local ?? {}).map(Number).sort((a, b) => a - b) : [];
  const entry = index.status === "ok" ? index.data.local?.[String(year)]?.[state] : undefined;
  const covered = entry != null;
  // Load the state file when the card is near the screen: it holds the contests (and the coverage note when there are none).
  const key = covered && near ? `data/local/${year}/${state}.json` : null;
  const file = useData<StateRaces>(() => loadLocal(year, state), key);
  const counts = useMemo(() => {
    if (file.status !== "ok") return null;
    const c = Object.fromEntries(LOCAL_TYPES.map((t) => [t, 0])) as Record<LocalType, number>;
    for (const r of file.data.races ?? []) c[localType(r)] += 1;
    return c;
  }, [file]);
  const name = stateLabel(state);
  const to = { kind: "local", state, year } as const;

  return (
    <section ref={ref} className="card span-12 hp-section hp-local" aria-labelledby="hp-local-h">
      <div className="card-head">
        <h2 id="hp-local-h">Local elections {year}</h2>
        <p>County, city, school board, judicial, special-district and local measures on the November ballot</p>
      </div>
      <DataStatus state={index} what="the list of local results" retry={index.retry} />
      {index.status === "ok" ? (
        !covered ? (
          <p className="hp-empty-line">
            {years.length
              ? year % 2
                ? `Local results are covered only for even-year November ballots (${years[0]}–${years[years.length - 1]}); odd-year and spring local elections are not in any open national source.`
                : `Local results are covered for the November ballots of ${years[0]}–${years[years.length - 1]} only, so there is nothing for ${year}.`
              : "No local results have been published to the site yet."}
          </p>
        ) : entry.races > 0 ? (
          <>
            <p className="hp-local-total">
              <DrillLink to={to}>
                <strong className="tabular">{fmtInt(entry.races)}</strong> local contest{entry.races === 1 ? "" : "s"}
              </DrillLink>{" "}
              in {name} on the November {year} ballot. <DrillLink to={to}>See every local race</DrillLink>
            </p>
            <DataStatus state={file.status === "idle" ? { status: "loading" } : file} what="the breakdown by office" retry={file.retry} />
            {counts ? (
              <ul className="hp-local-types">
                {LOCAL_TYPES.filter((t) => counts[t] > 0).map((t) => (
                  <li key={t}>
                    <span>{LOCAL_TYPE_LABEL[t]}</span>
                    <DrillLink to={to} className="tabular">
                      {fmtInt(counts[t])}
                    </DrillLink>
                  </li>
                ))}
              </ul>
            ) : null}
            {file.status === "ok" && file.data.coverage ? <p className="muted small hp-note">{file.data.coverage}</p> : null}
            {counts ? <p className="muted small hp-note">Kinds are sorted by office name, so a few contests may be in the wrong group.</p> : null}
          </>
        ) : (
          <>
            <p className="hp-empty-line">
              No local contests for {name} in {year}.{" "}
              {file.status === "ok" && file.data.coverage ? file.data.coverage : file.status === "loading" || file.status === "idle" ? "" : "The source has no local rows for this state and year."}
            </p>
            {file.status === "error" ? <DataStatus state={file} what="the coverage note" retry={file.retry} /> : null}
          </>
        )
      ) : null}
      <p className="muted small hp-note">
        Source: <DrillLink to={{ kind: "source", id: "medsl-local" }}>MIT Election Data and Science Lab, official precinct returns</DrillLink>.
      </p>
    </section>
  );
}
