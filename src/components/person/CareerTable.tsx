import type { DatumRef } from "../../lib/links";
import { candAnchor, districtShort, officeLabel, raceLabel, stateLabel } from "../../lib/links";
import { PARTY_NAME, fmtDate, fmtInt, fmtLead, fmtPct, partyVar } from "../../lib/format";
import type { PartyCode } from "../../lib/route";
import { DrillLink } from "../DrillLink";
import { contestName, notACandidacy, RESULT_LABEL, type CareerRow } from "./personData";
import { ScrollTable } from "./ScrollTable";

/** Offices the party page and the history pages chart (others link without an office filter). */
export const CHARTED = new Set(["president", "senate", "house", "governor", "legislature"]);

const partyName = (p: string) => PARTY_NAME[p] ?? p;

/** "+4.2 pts" ahead, "−4.2 pts" behind. */
export function fmtGap(g: number | null): string {
  if (g == null || !Number.isFinite(g)) return "—";
  if (Math.round(Math.abs(g) * 10) === 0) return "Tied";
  return g > 0 ? fmtLead(g) : `−${(Math.round(Math.abs(g) * 10) / 10).toFixed(1)} pts`;
}

function gapWords(row: CareerRow): string {
  if (row.gap == null) return "";
  const pts = (Math.round(Math.abs(row.gap) * 10) / 10).toFixed(1);
  if (row.result === "won")
    return row.gap >= 0 ? `${pts} points ahead of the runner-up` : `${pts} points behind the runner-up in the popular vote (won the electoral vote)`;
  if (row.result === "lost" || row.result === "advanced")
    return row.gap <= 0 ? `${pts} points behind the winner` : `${pts} points ahead of the winner in the popular vote`;
  return row.gap >= 0 ? `${pts} points ahead of the next candidate` : `${pts} points behind the leader`;
}

/** Where the contest was: the district for House seats, else the state (or the whole country). */
export function placeRef(row: CareerRow): { to: DatumRef; label: string } {
  const r = row.race;
  const office = CHARTED.has(row.office) ? row.office : null;
  if (row.state === "US") return { to: { kind: "us", office, year: row.year }, label: "United States" };
  if (row.office === "house" && r?.seat && /^\d{2}$/.test(r.seat)) {
    const code = `${row.state}-${r.seat}`;
    return { to: { kind: "district", code, era: r.era ?? null }, label: districtShort(code) };
  }
  return { to: { kind: "state", state: row.state, office, year: row.year }, label: stateLabel(row.state) };
}

function ResultCell({ row }: { row: CareerRow }) {
  const to: DatumRef = { kind: "race", id: row.id };
  if (!row.race) return <span className="cp-quiet">Not in the data files</span>;
  const label = RESULT_LABEL[row.result];
  const ev = row.cand?.ev;
  return (
    <>
      <DrillLink to={to} className={`cp-result cp-result-${row.result}`}>
        {label}
        {ev != null ? ` · ${ev} electoral vote${ev === 1 ? "" : "s"}` : ""}
      </DrillLink>
      {row.unofficial ? <span className="cp-tag">Unofficial</span> : null}
      {notACandidacy(row) ? (
        <span className="cp-tag" title="Not counted in the won/lost record above">
          {row.cand?.writein ? "Write-in only" : "Elector's vote only"}
        </span>
      ) : null}
    </>
  );
}

/** Every race the person ran in, newest first: contest, place, party, result, votes, share, margin, all linked. */
export function CareerTable({ rows, name }: { rows: CareerRow[]; name: string }) {
  return (
    <ScrollTable label={`Every race ${name} ran in`}>
      <table className="cp-table cp-career cp-stack">
        <caption className="sr-only">Every race {name} ran in, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Contest</th>
            <th scope="col">Where</th>
            <th scope="col">Party</th>
            <th scope="col">Result</th>
            <th scope="col" className="cp-num">
              Votes
            </th>
            <th scope="col" className="cp-num">
              Share
            </th>
            <th scope="col" className="cp-num">
              <abbr title="Points ahead of the runner-up for a winner; points behind the winner otherwise">Margin</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const race: DatumRef = { kind: "race", id: row.id };
            const place = placeRef(row);
            const c = row.cand;
            // This person's own votes and share open the race page at their row.
            const atRow: DatumRef = c ? { kind: "race", id: row.id, cand: candAnchor(c) } : race;
            const contest = row.race ? contestName(row, partyName) : raceLabel(row.id);
            return (
              <tr key={row.id} className={row.result === "won" ? "cp-won" : undefined}>
                <th scope="row">
                  <DrillLink to={{ kind: "year", year: row.year }}>{row.year}</DrillLink>
                  {row.race?.date ? <span className="cp-sub">{fmtDate(row.race.date).replace(/,\s*\d{4}$/, "")}</span> : null}
                </th>
                <td className="cp-contest" data-label="Contest">
                  <DrillLink to={race}>{contest}</DrillLink>
                  {row.presStates.length ? (
                    <details className="cp-states">
                      <summary>
                        {row.presStates.length} state {row.presStates.length === 1 ? "contest" : "contests"}
                      </summary>
                      <ul>
                        {row.presStates
                          .map((id) => ({ id, st: id.slice(5, 7) }))
                          .sort((a, b) => stateLabel(a.st).localeCompare(stateLabel(b.st)))
                          .map(({ id, st }) => (
                            <li key={id}>
                              <DrillLink to={{ kind: "race", id }} aria-label={`${row.year} President, ${stateLabel(st)}`}>
                                {st}
                              </DrillLink>
                            </li>
                          ))}
                      </ul>
                    </details>
                  ) : null}
                </td>
                <td data-label="Where">
                  <DrillLink to={place.to}>{place.label}</DrillLink>
                </td>
                <td data-label="Party">
                  {c ? (
                    <DrillLink
                      to={{ kind: "party", party: (c.party in PARTY_NAME ? c.party : "O") as PartyCode, office: CHARTED.has(row.office) ? row.office : null, year: CHARTED.has(row.office) ? row.year : null, state: row.state === "US" ? null : row.state }}
                      title={c.partyLabel && c.partyLabel !== partyName(c.party) ? `${c.partyLabel} on the ballot` : undefined}
                    >
                      <span className="cp-swatch" style={{ background: partyVar(c.party) }} aria-hidden="true" />
                      {c.partyLabel && c.party === "O" ? c.partyLabel : partyName(c.party)}
                    </DrillLink>
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="Result">
                  <ResultCell row={row} />
                </td>
                <td className="cp-num" data-label="Votes">{c?.votes != null ? <DrillLink to={atRow}>{fmtInt(c.votes)}</DrillLink> : "—"}</td>
                <td className="cp-num" data-label="Share">{row.share != null ? <DrillLink to={atRow}>{fmtPct(row.share)}</DrillLink> : "—"}</td>
                <td className="cp-num" data-label="Margin">
                  {row.gap != null ? (
                    <DrillLink to={race} aria-label={`${fmtGap(row.gap)}: ${gapWords(row)}`}>
                      {fmtGap(row.gap)}
                    </DrillLink>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

/** "U.S. House, Attorney General" for a person's offices. */
export const officeList = (offices: string[]) => offices.map(officeLabel).join(", ");
