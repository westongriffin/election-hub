import { useMemo } from "react";
import type { Average, Matchup, Poll } from "../../lib/forecast/types";
import { UNIT_BY_CODE } from "../../lib/forecast/units";
import { average, twoPartyMargin } from "../../lib/forecast/model";
import { fmtRange, marginText, pctFor, type Sides } from "./shared";

type Props = {
  matchup: Matchup;
  national: Average;
  sides: Sides;
  asOf: Date;
};

const POP: Record<string, string> = { LV: "likely voters", RV: "registered voters", A: "adults", V: "voters" };

function byNewest(a: Poll, b: Poll) {
  return b.end.localeCompare(a.end) || b.start.localeCompare(a.start) || a.pollster.localeCompare(b.pollster);
}

/** Two-party margin matching candidates by surname when the full names differ. */
function looseMargin(p: Poll, s: Sides): number | null {
  const d = pctFor(p.results, s.D);
  const r = pctFor(p.results, s.R);
  return d != null && r != null && d + r > 0 ? ((d - r) / (d + r)) * 100 : null;
}

export function PollList({ matchup, national, sides, asOf }: Props) {
  const order = [sides.D, sides.R, ...(sides.I ? [sides.I] : [])];
  const statePolls = useMemo(
    () =>
      Object.entries(matchup.states)
        .filter(([, polls]) => polls.length > 0)
        .map(([code, polls]) => ({ code, name: UNIT_BY_CODE[code]?.name ?? code, polls: [...polls].sort(byNewest), avg: average(polls, matchup, asOf) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [matchup, asOf],
  );

  const viaNames = useMemo(() => {
    const names = new Set<string>();
    for (const p of [...matchup.national, ...Object.values(matchup.states).flat()]) if (p.via) names.add(p.via);
    return [...names].sort();
  }, [matchup]);

  const table = (polls: Poll[], avg: Average) => {
    const total = Object.values(avg.weights).reduce((a, w) => a + w, 0);
    return (
      <div className="table-wrap">
        <table className="fc-table fc-polls">
          <thead>
            <tr>
              <th scope="col">Pollster</th>
              <th scope="col">Dates</th>
              <th scope="col">Sample</th>
              {order.map((c) => (
                <th scope="col" key={c.name}>
                  {c.short}
                </th>
              ))}
              <th scope="col">Undecided</th>
              <th scope="col">Two-party margin</th>
              <th scope="col">Weight</th>
            </tr>
          </thead>
          <tbody>
            {[...polls].sort(byNewest).map((p) => {
              const m = twoPartyMargin(p, sides.D.name, sides.R.name) ?? looseMargin(p, sides);
              const w = avg.weights[p.id] ?? 0;
              return (
                <tr key={p.id}>
                  <td>
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        {p.pollster}
                      </a>
                    ) : (
                      p.pollster
                    )}
                    {p.via ? (
                      <>
                        {" "}
                        <span className="fc-via">via {p.via}</span>
                      </>
                    ) : null}
                  </td>
                  <td>{fmtRange(p.start, p.end)}</td>
                  <td title={p.population ? POP[p.population] : undefined}>
                    {p.sample != null ? p.sample.toLocaleString("en-US") : "—"} {p.population ?? ""}
                  </td>
                  {order.map((c) => {
                    const v = pctFor(p.results, c);
                    return <td key={c.name}>{v != null ? `${v}%` : "—"}</td>;
                  })}
                  <td>{p.undecided != null ? `${p.undecided}%` : "—"}</td>
                  <td className={m != null && m > 0 ? "fc-d" : m != null && m < 0 ? "fc-r" : undefined}>{marginText(m, sides)}</td>
                  <td>{total > 0 ? `${((w / total) * 100).toFixed(w > 0 && w / total < 0.01 ? 1 : 0)}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="fc-polllist">
      <h3>
        National polls · {matchup.national.length}
        {national.margin != null ? <span className="muted"> · weighted average {marginText(national.margin, sides)}</span> : null}
      </h3>
      {matchup.national.length ? (
        table(matchup.national, national)
      ) : matchup.estimate ? (
        <p className="muted small">
          No polls of this pairing yet. Its national margin, {marginText(matchup.estimate.margin, sides)}, is estimated from {matchup.estimate.polls} national poll
          {matchup.estimate.polls === 1 ? "" : "s"} of {matchup.estimate.basis.map((k) => k.split("|").join(" vs. ")).join(", ")}.
        </p>
      ) : (
        <p className="muted small">No national polls for this matchup.</p>
      )}
      <h3 style={{ marginTop: 18 }}>State polls</h3>
      {statePolls.length ? (
        statePolls.map((s) => (
          <div key={s.code} className="fc-state-polls">
            <h4>
              {s.name} · {s.polls.length} poll{s.polls.length === 1 ? "" : "s"}
              {s.avg.margin != null ? <span className="muted"> · average {marginText(s.avg.margin, sides)}</span> : null}
            </h4>
            {table(s.polls, s.avg)}
          </div>
        ))
      ) : (
        <p className="muted small">No state polls for this matchup yet. States follow the national swing from 2024.</p>
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        Margin is each poll's {sides.D.short}–{sides.R.short} two-party margin: (D − R) / (D + R). Weight is the poll's share of the average.
        {viaNames.length ? ` Polls marked “via ${viaNames.join("” or “via ")}” come from ${viaNames.join(" and ")} and are not in Wikipedia's tables yet.` : ""}
      </p>
    </div>
  );
}
