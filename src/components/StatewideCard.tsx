// Statewide contests other than President, U.S. Senate and governor for one state-year (data/statewide/XX.json):
// executive offices and boards, courts, judicial retention, and statewide ballot measures. Each row links to its race.
import { DrillLink } from "./DrillLink";
import { DataStatus } from "./ErrorBoundary";
import { partyColor } from "./PartyChart";
import { PARTY_META } from "../lib/data";
import { fmtDate, fmtInt } from "../lib/format";
import { stateLabel, type DatumRef } from "../lib/links";
import type { Race, StateRaces } from "../lib/datafiles";
import { shareOf } from "../lib/race-district/race";
import type { UseData } from "../lib/fetchData";
import { STATEWIDE_GROUP_LABEL, leadLabel, personRef, shareText, statewideGroup, type StatewideGroup } from "../lib/history-page/refs";
import "../styles/history-page.css";

const STAGE_LABEL = (r: Race) =>
  r.stage === "primary" ? `${r.primaryParty ? `${PARTY_META[r.primaryParty]?.label ?? r.primaryParty} ` : ""}primary` : r.stage === "runoff" ? `${r.primaryParty ? `${PARTY_META[r.primaryParty]?.label ?? r.primaryParty} ` : ""}runoff` : r.special ? "special" : "";

function seatText(r: Race): string {
  if (!r.seat || r.office === "ballot_measure" || r.office === "retention") return "";
  return r.seat.replace(/-/g, " ");
}

function winnerOf(r: Race) {
  return r.cands.find((c) => c.winner) ?? null;
}

function runnerUpOf(r: Race, w: Race["cands"][number] | null) {
  const sh = (c: Race["cands"][number]) => shareOf(c, r.total ?? null) ?? -1;
  return r.cands.filter((c) => c !== w).sort((a, b) => sh(b) - sh(a))[0] ?? null;
}

/** One candidate contest: office (race), winner (person) and party, lead (race), total votes (race). */
function CandidateRow({ r }: { r: Race }) {
  const ref: DatumRef = { kind: "race", id: r.id };
  const w = winnerOf(r);
  const ru = runnerUpOf(r, w);
  const ws = w ? shareOf(w, r.total ?? null) : null;
  const lead = ws != null ? ws - ((ru ? shareOf(ru, r.total ?? null) : null) ?? 0) : null;
  const stage = STAGE_LABEL(r);
  const seat = seatText(r);
  return (
    <tr>
      <th scope="row">
        <DrillLink to={ref}>
          {r.officeLabel}
          {seat ? ` (${seat})` : ""}
        </DrillLink>
        {stage ? <span className="muted"> · {stage}</span> : null}
        {r.date ? <span className="muted"> · {fmtDate(r.date)}</span> : null}
      </th>
      <td>
        {w ? (
          <>
            <span className="swatch" aria-hidden="true" style={{ background: partyColor(w.party) }} /> <DrillLink to={personRef(w.pid, ref)}>{w.name}</DrillLink>{" "}
            <DrillLink className="pparty" to={{ kind: "party", party: w.party, office: r.office, year: r.year, state: r.state }}>
              {PARTY_META[w.party].short}
            </DrillLink>
            {w.inc ? <span className="muted"> · inc.</span> : null}
          </>
        ) : r.cands.some((c) => c.advanced) ? (
          <span className="muted">
            To a runoff:{" "}
            {r.cands
              .filter((c) => c.advanced)
              .map((c, i) => (
                <span key={c.name}>
                  {i ? ", " : ""}
                  <DrillLink to={personRef(c.pid, ref)}>{c.name}</DrillLink>
                </span>
              ))}
          </span>
        ) : (
          <span className="muted">No winner recorded</span>
        )}
      </td>
      <td className="num" data-label="Lead">
        <DrillLink to={ref}>{r.cands.length === 1 ? "Unopposed" : lead != null ? leadLabel(w?.party, lead) : "—"}</DrillLink>
      </td>
      <td className="num" data-label="Votes">
        <DrillLink to={ref}>{fmtInt(r.total)}</DrillLink>
      </td>
    </tr>
  );
}

/** A yes/no contest (ballot measure or retention): title (race), result, yes share, votes. */
function MeasureRow({ r }: { r: Race }) {
  const ref: DatumRef = { kind: "race", id: r.id };
  const m = r.measure;
  const yes = m?.yes ?? r.cands.find((c) => /^yes$/i.test(c.name))?.votes ?? null;
  const no = m?.no ?? r.cands.find((c) => /^no$/i.test(c.name))?.votes ?? null;
  const yesPct = yes != null && no != null && yes + no > 0 ? shareText(yes, yes + no) : (() => {
    const p = r.cands.find((c) => /^yes$/i.test(c.name))?.pct;
    return p != null ? `${p.toFixed(1)}%` : "—";
  })();
  const retention = statewideGroup(r) === "retention";
  const passed = m?.passed;
  const result = passed == null ? "Result not recorded" : retention ? (passed ? "Retained" : "Not retained") : passed ? "Passed" : "Failed";
  const title = m?.title && m.title !== r.officeLabel ? m.title : null;
  const seat = r.seat && r.office !== "ballot_measure" ? r.seat.replace(/-/g, " ") : "";
  return (
    <tr>
      <th scope="row">
        <DrillLink to={ref}>{retention && seat ? `${r.officeLabel}: ${seat.replace(/\b\w/g, (c) => c.toUpperCase())}` : r.officeLabel}</DrillLink>
        {title ? <span className="hp-measure-title">{title}</span> : null}
        {r.stage !== "general" || r.special ? <span className="muted"> · {STAGE_LABEL(r)}</span> : null}
        {r.date ? <span className="muted"> · {fmtDate(r.date)}</span> : null}
      </th>
      <td>
        <DrillLink to={ref} className={passed == null ? "muted" : passed ? "hp-yes" : "hp-no"}>
          {result}
        </DrillLink>
      </td>
      <td className="num">
        <DrillLink to={ref}>{yesPct} yes</DrillLink>
      </td>
      <td className="num" data-label="Votes">
        <DrillLink to={ref}>{yes != null || no != null ? fmtInt((yes ?? 0) + (no ?? 0)) : fmtInt(r.total)}</DrillLink>
      </td>
    </tr>
  );
}

function GroupTable({ group, races, caption }: { group: StatewideGroup; races: Race[]; caption: string }) {
  const yesNo = group === "retention" || group === "measure";
  return (
    <div className="hp-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="hp-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{group === "measure" ? "Measure" : "Office"}</th>
            <th scope="col">{yesNo ? "Result" : "Winner"}</th>
            <th scope="col" className="num">
              {yesNo ? "Yes" : "Lead"}
            </th>
            <th scope="col" className="num">
              Votes
            </th>
          </tr>
        </thead>
        <tbody>{races.map((r) => (yesNo ? <MeasureRow key={r.id} r={r} /> : <CandidateRow key={r.id} r={r} />))}</tbody>
      </table>
    </div>
  );
}

const ORDER: StatewideGroup[] = ["executive", "judicial", "retention"];

function byStage(a: Race, b: Race) {
  const rank = (r: Race) => (r.stage === "general" ? 0 : r.stage === "runoff" ? 1 : 2);
  return rank(a) - rank(b) || a.officeLabel.localeCompare(b.officeLabel) || a.id.localeCompare(b.id);
}

function Coverage({ file, state }: { file: StateRaces; state: string }) {
  return file.coverage ? (
    <details className="hp-coverage">
      <summary>What the {stateLabel(state)} statewide file covers</summary>
      <p>{file.coverage}</p>
    </details>
  ) : null;
}

/**
 * "Statewide offices": every statewide contest that year other than President, U.S. Senate and governor general
 * elections, grouped executive / courts / retention. Ballot measures are in BallotMeasuresCard.
 */
export function StatewideCard({ state, year, file }: { state: string; year: number; file: UseData<StateRaces> }) {
  const races = file.status === "ok" ? (file.data.races ?? []).filter((r) => r.year === year) : [];
  const offices = races.filter((r) => statewideGroup(r) !== "measure");
  const general = offices.filter((r) => r.stage === "general");
  const earlier = offices.filter((r) => r.stage !== "general").sort(byStage);
  const groups = ORDER.map((g) => ({ g, list: general.filter((r) => statewideGroup(r) === g).sort(byStage) })).filter((x) => x.list.length);
  const generals = general.length;
  return (
    <section className="card span-12 hp-section" aria-labelledby="hp-statewide-h">
      <div className="card-head">
        <h2 id="hp-statewide-h">Statewide offices {year}</h2>
        <p>
          Executive offices, boards, courts and retention votes. Governor, President and U.S. Senate are in the cards above.{" "}
          <DrillLink to={{ kind: "year", year }}>Every state in {year}</DrillLink>
        </p>
      </div>
      <DataStatus state={file} what={`${stateLabel(state)}'s statewide contests`} retry={file.retry} />
      {file.status === "ok" ? (
        <>
          {groups.length || earlier.length ? (
            <>
              <p className="muted small hp-note">
                {generals} general-election contest{generals === 1 ? "" : "s"}
                {earlier.length ? `, ${earlier.length} primaries or runoffs` : ""}. Leads are the winner's share minus the runner-up's.
              </p>
              {groups.map(({ g, list }) => (
                <div key={g} className="hp-group">
                  <h3 className="hp-h3">{STATEWIDE_GROUP_LABEL[g]}</h3>
                  <GroupTable group={g} races={list} caption={`${STATEWIDE_GROUP_LABEL[g]}, ${stateLabel(state)} ${year}`} />
                </div>
              ))}
              {earlier.length ? (
                <details className="hp-group hp-earlier" open={!groups.length}>
                  <summary className="hp-h3">Primaries and runoffs ({earlier.length})</summary>
                  <GroupTable group="executive" races={earlier} caption={`Statewide primaries and runoffs, ${stateLabel(state)} ${year}`} />
                </details>
              ) : null}
            </>
          ) : (
            <p className="hp-empty-line">
              No statewide contests other than governor in the dataset for {stateLabel(state)} in {year}. That can mean no such election that year, or that no open
              source has the results yet (see the coverage note).
            </p>
          )}
          {!races.some((r) => statewideGroup(r) === "measure") ? (
            <p className="muted small hp-note">
              No statewide ballot measures in the dataset for {stateLabel(state)} in {year} (measures are covered from 1998: NCSL, pass or fail only until 2008; vote
              counts from 2016, MEDSL).
            </p>
          ) : null}
          <Coverage file={file.data} state={state} />
          <p className="muted small hp-note">
            Sources: <DrillLink to={{ kind: "source", id: "medsl-statewide" }}>MEDSL statewide returns</DrillLink>,{" "}
            <DrillLink to={{ kind: "source", id: "wikipedia-statewide" }}>Wikipedia results tables</DrillLink>,{" "}
            <DrillLink to={{ kind: "source", id: "kritzer" }}>Kritzer's state supreme court data</DrillLink> and <DrillLink to={{ kind: "source", id: "ncsl" }}>NCSL</DrillLink>; each
            race page names its own.
          </p>
        </>
      ) : null}
    </section>
  );
}

/** Statewide ballot measures that year (title, passed or failed, yes share, votes), each linked to its race page. */
export function BallotMeasuresCard({ state, year, file }: { state: string; year: number; file: UseData<StateRaces> }) {
  if (file.status !== "ok") return null;
  const list = (file.data.races ?? []).filter((r) => r.year === year && statewideGroup(r) === "measure").sort(byStage);
  // No measures: StatewideCard says so in one line instead of an empty card.
  if (!list.length) return null;
  const passed = list.filter((r) => r.measure?.passed === true).length;
  return (
    <section className="card span-12 hp-section" aria-labelledby="hp-measures-h">
      <div className="card-head">
        <h2 id="hp-measures-h">Ballot measures {year}</h2>
        <p>
          {list.length} statewide measure{list.length === 1 ? "" : "s"}, {passed} passed
        </p>
      </div>
      <GroupTable group="measure" races={list} caption={`Statewide ballot measures, ${stateLabel(state)} ${year}`} />
    </section>
  );
}
