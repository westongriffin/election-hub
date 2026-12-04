// Local contests on the November ballot that cover this county (data/local/<year>/<ST>.json, Race.counties).

import { useEffect, useMemo, useState } from "react";
import type { Race } from "../../lib/datafiles";
import { loadLocal, useData } from "../../lib/fetchData";
import { stateLabel, type DatumRef } from "../../lib/links";
import { fmtInt, fmtPct, partyVar } from "../../lib/format";
import { DataStatus } from "../ErrorBoundary";
import { DrillLink } from "../DrillLink";
import type { CreditItem } from "./SourceCredit";
import { CmScroll } from "./CmScroll";

export function LocalTab({
  fips,
  state,
  countyName,
  years,
  year,
  onYear,
  onSources,
}: {
  fips: string;
  state: string;
  countyName: string;
  /** Years with local contests for the state (from data/index.json). */
  years: number[];
  year: number | null;
  onYear: (y: number) => void;
  onSources: (items: CreditItem[]) => void;
}) {
  const pick = year != null && years.includes(year) ? year : (years[years.length - 1] ?? null);
  const file = useData(() => loadLocal(pick!, state), pick != null ? `data/local/${pick}/${state}.json` : null);
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    if (file.status !== "ok") return [] as Race[];
    return file.data.races
      .filter((r) => r.counties?.includes(fips) || (r.byCounty && fips in r.byCounty))
      .sort((a, b) => a.officeLabel.localeCompare(b.officeLabel));
  }, [file, fips]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? list.filter((r) => `${r.officeLabel} ${r.place ?? ""} ${r.cands.map((c) => c.name).join(" ")}`.toLowerCase().includes(t)) : list;
  }, [list, q]);

  useEffect(
    () =>
      onSources(
        list.length
          ? [
              {
                id: "medsl-local",
                url: list[0].url ?? null,
                role: "Local contests",
              },
            ]
          : [],
      ),
    [list, onSources],
  );

  if (!years.length)
    return (
      <p className="cp-note">
        No local contests for {stateLabel(state)} are in the data. Local results come from MEDSL&apos;s precinct returns for even-year November
        ballots (2016–2026); odd-year, spring and runoff elections are not covered.
      </p>
    );

  return (
    <div>
      <div className="cp-years" role="group" aria-label="Election year">
        {years.map((y) => (
          <button key={y} type="button" aria-pressed={y === pick} onClick={() => onYear(y)}>
            {y}
          </button>
        ))}
      </div>
      <DataStatus state={file} what={`${stateLabel(state)}'s ${pick} local contests`} retry={file.retry} />
      {file.status === "ok" ? (
        <p className="cp-note">
          {list.length
            ? `${fmtInt(list.length)} local contests in ${pick} cover ${countyName}.`
            : `No local contest in the ${pick} file covers ${countyName}.`}{" "}
          <DrillLink to={{ kind: "local", state, year: pick! }}>
            All {stateLabel(state)} local contests, {pick}
          </DrillLink>
          {file.data.coverage ? <span className="sub">{file.data.coverage}</span> : null}
        </p>
      ) : null}
      {list.length > 20 ? (
        <label className="cp-filter">
          <span>Filter</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Office, place or candidate" />
          <span className="cm-muted" aria-live="polite">
            {shown.length === list.length ? "" : `${fmtInt(shown.length)} shown`}
          </span>
        </label>
      ) : null}
      {shown.length ? (
        <CmScroll label={`Local contests in ${countyName}, ${pick}`} tall>
          <table className="cp-table">
            <thead>
              <tr>
                <th scope="col" className="l">
                  Contest
                </th>
                <th scope="col" className="l">
                  Winner
                </th>
                <th scope="col">Votes</th>
                <th scope="col">Share</th>
                <th scope="col">Total</th>
                <th scope="col">Here</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const to: DatumRef = { kind: "race", id: r.id };
                const winners = r.cands.filter((c) => c.winner);
                const lead = winners.length ? winners : r.cands.slice(0, 1);
                const here = r.byCounty?.[fips];
                const hereTotal = here ? here.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
                return (
                  <tr key={r.id}>
                    <th scope="row" className="l wrap">
                      <DrillLink to={to}>{r.officeLabel}</DrillLink>
                      {r.place ? <span className="sub">{r.place}</span> : null}
                      {r.seats && r.seats > 1 ? <span className="sub">{r.seats} seats</span> : null}
                    </th>
                    <td className="l wrap">
                      {r.measure ? (
                        <DrillLink to={to}>{r.measure.passed == null ? "Result not stated" : r.measure.passed ? "Passed" : "Failed"}</DrillLink>
                      ) : (
                        lead.map((c, i) => (
                          <span key={`${c.name}${i}`} className="sub-name">
                            {i ? ", " : ""}
                            <span className="cm-chip" style={{ background: partyVar(c.party) }} aria-hidden="true" />
                            {c.pid ? <DrillLink to={{ kind: "candidate", slug: c.pid }}>{c.name}</DrillLink> : c.name}
                            {!winners.length ? <span className="cm-muted"> (most votes; no winner marked)</span> : null}
                          </span>
                        ))
                      )}
                    </td>
                    <td>
                      <DrillLink to={to}>{r.measure ? `${fmtInt(r.measure.yes)} yes` : fmtInt(lead[0]?.votes)}</DrillLink>
                    </td>
                    <td>
                      <DrillLink to={to}>
                        {r.measure ? fmtPct(r.measure.yes != null && r.total ? (r.measure.yes / r.total) * 100 : null) : fmtPct(lead[0]?.pct)}
                      </DrillLink>
                    </td>
                    <td>
                      <DrillLink to={to}>{fmtInt(r.total)}</DrillLink>
                    </td>
                    <td>
                      {hereTotal != null ? (
                        <DrillLink to={to}>{fmtInt(hereTotal)}</DrillLink>
                      ) : (r.counties?.length ?? 0) > 1 ? (
                        <span className="cm-muted">{r.counties!.length} counties</span>
                      ) : (
                        <span className="cm-muted">This county only</span>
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
