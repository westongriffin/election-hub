import { useMemo } from "react";
import type { Average, Matchup, Poll } from "../../lib/forecast/types";
import { UNIT_BY_CODE } from "../../lib/forecast/units";
import { average, twoPartyMargin } from "../../lib/forecast/model";
import { getSource } from "../../lib/sources";
import { nameSlug, type DatumRef } from "../../lib/links";
import { DrillLink } from "../DrillLink";
import { ScrollTable } from "../maps-tables/ScrollTable";
import { fmtRange, isGeneric, marginText, pctFor, type Sides } from "./shared";

type Props = {
  matchup: Matchup;
  national: Average;
  sides: Sides;
  asOf: Date;
  /** The scenario query the drill links carry (without "?"). */
  q: string;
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

/** Decimals a column needs so every row shows the same precision (0 or 1). */
const decimals = (vals: (number | null)[]) => (vals.some((v) => v != null && Math.round(v) !== v) ? 1 : 0);

/** The site's page for a "via" source name ("PollCheck" -> #/source/pollcheck), or null. */
function viaRef(via: string): DatumRef | null {
  const s = getSource(via.toLowerCase()) ?? getSource(via);
  return s ? { kind: "source", id: s.id } : null;
}

export function PollList({ matchup, national, sides, asOf, q }: Props) {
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

  const pollRef = (p: Poll): DatumRef => ({ kind: "poll", id: p.id, q });
  const candRef = (name: string): DatumRef => ({ kind: "f2028candidate", slug: nameSlug(name), q });

  const table = (polls: Poll[], avg: Average, label: string) => {
    const total = Object.values(avg.weights).reduce((a, w) => a + w, 0);
    const sorted = [...polls].sort(byNewest);
    const dec = order.map((c) => decimals(sorted.map((p) => pctFor(p.results, c))));
    const undDec = decimals(sorted.map((p) => p.undecided));
    return (
      <ScrollTable label={label}>
        <table className="fc-table fc-polls">
          <thead>
            <tr>
              <th scope="col">Pollster</th>
              <th scope="col">Dates</th>
              <th scope="col">Sample</th>
              {order.map((c) => (
                <th scope="col" key={c.name}>
                  {isGeneric(c) ? c.short : <DrillLink to={candRef(c.name)}>{c.short}</DrillLink>}
                </th>
              ))}
              <th scope="col">Undecided</th>
              <th scope="col">Two-party margin</th>
              <th scope="col">Weight</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => {
              const m = twoPartyMargin(p, sides.D.name, sides.R.name) ?? looseMargin(p, sides);
              const w = avg.weights[p.id] ?? 0;
              const via = p.via ? viaRef(p.via) : null;
              const ref = pollRef(p);
              return (
                <tr key={p.id}>
                  <th scope="row">
                    <DrillLink to={{ kind: "pollster", slug: nameSlug(p.pollster), q }}>{p.pollster}</DrillLink>
                    {p.url ? (
                      <>
                        {" "}
                        <DrillLink to={{ kind: "external", url: p.url }} className="fcm-src" aria-label={`${p.pollster} poll release`}>
                          <span aria-hidden="true">source</span>
                        </DrillLink>
                      </>
                    ) : null}
                    {p.via ? (
                      <>
                        {" "}
                        <span className="fc-via">via {via ? <DrillLink to={via}>{p.via}</DrillLink> : p.via}</span>
                      </>
                    ) : null}
                  </th>
                  <td>
                    <DrillLink to={ref}>{fmtRange(p.start, p.end)}</DrillLink>
                  </td>
                  <td title={p.population ? POP[p.population] : undefined}>
                    <DrillLink to={ref}>
                      {p.sample != null ? p.sample.toLocaleString("en-US") : "—"} {p.population ?? ""}
                    </DrillLink>
                  </td>
                  {order.map((c, i) => {
                    const v = pctFor(p.results, c);
                    return <td key={c.name}>{v != null ? <DrillLink to={ref}>{`${v.toFixed(dec[i])}%`}</DrillLink> : "—"}</td>;
                  })}
                  <td>{p.undecided != null ? <DrillLink to={ref}>{`${p.undecided.toFixed(undDec)}%`}</DrillLink> : "—"}</td>
                  <td className={m != null && m > 0 ? "fc-d" : m != null && m < 0 ? "fc-r" : undefined}>
                    {m != null ? <DrillLink to={ref}>{marginText(m, sides)}</DrillLink> : "—"}
                  </td>
                  <td>{total > 0 ? <DrillLink to={ref}>{`${((w / total) * 100).toFixed(1)}%`}</DrillLink> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
    );
  };

  const nationalRef: DatumRef = { kind: "f2028", sub: "national", q };

  return (
    <div className="fc-polllist">
      <h3>
        <DrillLink to={nationalRef}>National polls · {matchup.national.length}</DrillLink>
        {national.margin != null ? (
          <span className="muted">
            {" "}
            · weighted average <DrillLink to={nationalRef}>{marginText(national.margin, sides)}</DrillLink>
          </span>
        ) : null}
      </h3>
      {matchup.national.length ? (
        table(matchup.national, national, `National polls of ${matchup.label}`)
      ) : matchup.estimate ? (
        <p className="muted small">
          No polls of this pairing yet. Its national margin, <DrillLink to={nationalRef}>{marginText(matchup.estimate.margin, sides)}</DrillLink>, is estimated
          from <DrillLink to={nationalRef}>{matchup.estimate.polls} national poll{matchup.estimate.polls === 1 ? "" : "s"}</DrillLink> of{" "}
          {matchup.estimate.basis.map((k, i) => (
            <span key={k}>
              {i > 0 ? ", " : ""}
              <DrillLink to={{ kind: "f2028", q: `m=${encodeURIComponent(k)}` }}>{k.split("|").join(" vs. ")}</DrillLink>
            </span>
          ))}
          .
        </p>
      ) : (
        <p className="muted small">No national polls for this matchup.</p>
      )}
      <h3 style={{ marginTop: 18 }}>State polls</h3>
      {statePolls.length ? (
        statePolls.map((s) => (
          <details key={s.code} className="fc-state-polls fcm-state-polls">
            <summary>
              <span>
                <strong>{s.name}</strong> · {s.polls.length} poll{s.polls.length === 1 ? "" : "s"}
                {s.avg.margin != null ? <span className="muted"> · average {marginText(s.avg.margin, sides)}</span> : null}
              </span>
            </summary>
            <p className="small fcm-state-polls-link">
              <DrillLink to={{ kind: "unit", code: s.code, q }}>{s.name} 2028 page</DrillLink>: how these polls move the state's model projection.
            </p>
            {table(s.polls, s.avg, `${s.name} polls of ${matchup.label}`)}
          </details>
        ))
      ) : (
        <p className="muted small">No state polls for this matchup yet. States follow the national swing from 2024.</p>
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        Margin is each poll's {sides.D.short}–{sides.R.short} two-party margin: (D − R) / (D + R). Weight is the poll's share of the average. Each number opens
        the poll's page; "source" opens the pollster's release.
        {viaNames.length ? ` Polls marked “via ${viaNames.join("” or “via ")}” come from ${viaNames.join(" and ")} and are not in Wikipedia's tables yet.` : ""}
      </p>
    </div>
  );
}
