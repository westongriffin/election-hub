// Other statewide contests (attorney general, courts, ballot measures...) as this county voted, from the byCounty
// figures in data/statewide/<ST>.json.

import { useEffect, useMemo } from "react";
import type { Race } from "../../lib/datafiles";
import { loadStatewide, useData } from "../../lib/fetchData";
import { officeLabel, stateLabel, type DatumRef } from "../../lib/links";
import { fmtInt, fmtLead, fmtPct, partyVar } from "../../lib/format";
import { DataStatus } from "../ErrorBoundary";
import { DrillLink } from "../DrillLink";
import type { CreditItem } from "./SourceCredit";
import { CmScroll } from "./CmScroll";

type Row = { race: Race; votes: (number | null)[]; total: number };

function CandName({ race, i }: { race: Race; i: number }) {
  const c = race.cands[i];
  if (!c) return null;
  return (
    <>
      <span className="cm-chip" style={{ background: partyVar(c.party) }} aria-hidden="true" />
      {c.pid ? <DrillLink to={{ kind: "candidate", slug: c.pid }}>{c.name}</DrillLink> : <span>{c.name}</span>}
      {race.measure ? null : <span className="cm-muted"> ({c.party})</span>}
    </>
  );
}

export function StatewideTab({
  fips,
  state,
  countyName,
  onSources,
}: {
  fips: string;
  state: string;
  countyName: string;
  onSources: (items: CreditItem[]) => void;
}) {
  const sw = useData(() => loadStatewide(state), `data/statewide/${state}.json`);
  const { rows, without } = useMemo(() => {
    if (sw.status !== "ok") return { rows: [] as Row[], without: 0 };
    const out: Row[] = [];
    let without = 0;
    for (const r of sw.data.races) {
      const v = r.byCounty?.[fips];
      if (!v) {
        if (r.stage === "general") without++;
        continue;
      }
      out.push({
        race: r,
        votes: v,
        total: v.reduce<number>((s, x) => s + (x ?? 0), 0),
      });
    }
    out.sort((a, b) => b.race.year - a.race.year || a.race.officeLabel.localeCompare(b.race.officeLabel));
    return { rows: out, without };
  }, [sw, fips]);

  const srcKey = JSON.stringify([
    ...new Map(
      rows.map((r) => [
        r.race.src,
        {
          id: r.race.src,
          url: null,
          role: "Statewide contests by county",
        } as CreditItem,
      ]),
    ).values(),
  ]);
  useEffect(() => onSources(JSON.parse(srcKey) as CreditItem[]), [srcKey, onSources]);

  return (
    <div>
      <DataStatus state={sw} what={`${stateLabel(state)}'s statewide contests`} retry={sw.retry} />
      {sw.status === "ok" ? (
        <p className="cp-note">
          {rows.length
            ? `${fmtInt(rows.length)} statewide contests with figures for ${countyName}.`
            : `No statewide contest in the data has figures for ${countyName}.`}{" "}
          {without
            ? `${fmtInt(without)} other statewide contests in ${stateLabel(state)} have only statewide totals (county figures exist mainly for 2016–2024, from MEDSL precinct returns). `
            : ""}
          <DrillLink to={{ kind: "state", state }}>All {stateLabel(state)} contests</DrillLink>
          {sw.data.coverage ? <span className="sub">{sw.data.coverage}</span> : null}
        </p>
      ) : null}
      {rows.length ? (
        <CmScroll label={`Statewide contests in ${countyName}`} tall>
          <table className="cp-table">
            <thead>
              <tr>
                <th scope="col">Year</th>
                <th scope="col" className="l">
                  Contest
                </th>
                <th scope="col" className="l">
                  First here
                </th>
                <th scope="col">Share</th>
                <th scope="col" className="l">
                  Second here
                </th>
                <th scope="col">Share</th>
                <th scope="col">Lead</th>
                <th scope="col">Votes here</th>
                <th scope="col" className="l">
                  Statewide winner
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ race, votes, total }) => {
                const to: DatumRef = { kind: "race", id: race.id };
                const order = votes.map((v, i) => [v ?? 0, i] as const).sort((a, b) => b[0] - a[0]);
                const [a, b] = order;
                const win = race.cands.findIndex((c) => c.winner);
                return (
                  <tr key={race.id}>
                    <th scope="row">
                      <DrillLink to={to}>{race.year}</DrillLink>
                    </th>
                    <td className="l wrap">
                      <DrillLink to={to}>{race.officeLabel}</DrillLink>
                      {race.seat && !race.measure ? <span className="sub">{race.seat.replace(/-/g, " ")}</span> : null}
                      {race.measure && race.measure.title !== race.officeLabel ? <span className="sub">{race.measure.title}</span> : null}
                      <span className="sub">
                        <DrillLink to={{ kind: "office", office: race.office, state }}>{officeLabel(race.office)} history</DrillLink>
                      </span>
                    </td>
                    <td className="l">{a ? <CandName race={race} i={a[1]} /> : "—"}</td>
                    <td>{a ? <DrillLink to={to}>{fmtPct(total ? (a[0] / total) * 100 : null)}</DrillLink> : "—"}</td>
                    <td className="l">{b ? <CandName race={race} i={b[1]} /> : <span className="cm-muted">Unopposed</span>}</td>
                    <td>{b ? <DrillLink to={to}>{fmtPct(total ? (b[0] / total) * 100 : null)}</DrillLink> : "—"}</td>
                    <td>{a && b && total ? <DrillLink to={to}>{fmtLead(((a[0] - b[0]) / total) * 100)}</DrillLink> : "—"}</td>
                    <td>
                      <DrillLink to={to}>{fmtInt(total)}</DrillLink>
                    </td>
                    <td className="l">
                      {win >= 0 ? (
                        <CandName race={race} i={win} />
                      ) : race.measure ? (
                        race.measure.passed == null ? (
                          "—"
                        ) : race.measure.passed ? (
                          "Passed"
                        ) : (
                          "Failed"
                        )
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CmScroll>
      ) : null}
    </div>
  );
}
