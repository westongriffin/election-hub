import { useEffect, useId, useRef, useState } from "react";
import type { Race, RaceCand } from "../../lib/datafiles";
import { fmtInt, fmtPct, partyVar, TERMS } from "../../lib/format";
import { PARTY_LABELS, candAnchor } from "../../lib/links";
import type { PartyCode } from "../../lib/route";
import { isNonPerson, isUnofficial, shareOf, sortCands } from "../../lib/race-district/race";
import { DrillLink } from "../DrillLink";
import { nameRef, officeRef, partyRef, sourceRef, votesRef } from "./refs";
import { TableScroll } from "./TableScroll";

/** Candidate name: a link to the person (local candidates: their local contests that year); plain text for "Other",
 *  "Scattering" and names with no page. */
export function CandName({ c, race }: { c: RaceCand; race?: Race | null }) {
  const ref = nameRef(c, race);
  return ref ? <DrillLink to={ref}>{c.name}</DrillLink> : <span>{c.name}</span>;
}

/** Visible text markers: winner (or called), advanced, incumbent, write-in. */
export function Markers({ c, race }: { c: RaceCand; race: Race }) {
  const unofficial = isUnofficial(race);
  return (
    <>
      {c.winner && !race.measure ? (
        <span className="rc-mark rc-mark-win">
          <span aria-hidden="true">✓ </span>
          {unofficial ? TERMS.called : race.seats && race.seats > 1 ? "Elected" : "Winner"}
        </span>
      ) : null}
      {c.advanced ? (
        <span className="rc-mark rc-mark-adv">
          <span aria-hidden="true">→ </span>Advanced to runoff
        </span>
      ) : null}
      {c.inc ? <span className="rc-mark">Incumbent</span> : null}
      {c.writein && !/write/i.test(c.name) ? <span className="rc-mark">Write-in</span> : null}
    </>
  );
}

function partyText(c: RaceCand): string {
  const base = PARTY_LABELS[c.party as PartyCode] ?? c.party;
  if (!c.partyLabel) return base;
  // "Democrat", "Democratic Party" and "Democratic Party (United States)" all say the same as the code.
  const plain = c.partyLabel
    .replace(/\s*\(United States\)\s*$/, "")
    .replace(/\s+Party$/, "")
    .trim();
  if (/^(democrat|democratic|republican|libertarian|green|independent)$/i.test(plain)) return base;
  return plain;
}

/** Every candidate in the contest: name, party, votes, share with a bar, markers, fusion lines; total in the footer. */
export function CandidateTable({ race, headingId, target = null }: { race: Race; headingId: string; /** candAnchor of the row a link pointed at (?cand=) */ target?: string | null }) {
  const capId = useId();
  const people = sortCands(race.cands.filter((c) => !isNonPerson(c) || race.measure));
  const labels = sortCands(race.cands.filter((c) => isNonPerson(c) && !race.measure));
  const all = [...people, ...labels];
  // Long ballots (national presidential races list 100 names): show the main candidates, the rest on request.
  const keep = (c: RaceCand, i: number) => i < 8 || c.winner || c.advanced || c.inc || (shareOf(c, race.total) ?? 0) >= 0.5;
  const targetIdx = target ? all.findIndex((c) => candAnchor(c) === target) : -1;
  // A link that points at a row the short list would hide opens the full list.
  const [open, setOpen] = useState(() => targetIdx >= 0 && !keep(all[targetIdx], targetIdx));
  const targetRow = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    // Once, when the row a link pointed at is on the page: bring it into view (focus stays on the page heading).
    if (targetIdx < 0) return;
    const id = requestAnimationFrame(() => targetRow.current?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(id);
  }, [targetIdx, race.id]);
  const collapsible = all.length > 14 && all.filter((c, i) => !keep(c, i)).length >= 4;
  const rows = collapsible && !open ? all.filter(keep) : all;
  const hidden = all.length - rows.length;
  const hiddenVotes = all.filter((c, i) => !keep(c, i)).reduce((sum, c) => sum + (c.votes ?? 0), 0);
  const showEv = rows.some((c) => c.ev != null);
  const anyVotes = rows.some((c) => c.votes != null);
  const isMeasure = !!race.measure;
  const showParty = !isMeasure && rows.some((c) => c.party !== "O" || c.partyLabel);
  return (
    <>
    <TableScroll labelledBy={headingId}>
      <table className="rc-table rc-cands">
        <caption className="sr-only" id={capId}>
          {isMeasure ? "Votes for and against" : "Every candidate"}, sorted by votes
        </caption>
        <thead>
          <tr>
            <th scope="col">{isMeasure ? "Choice" : "Candidate"}</th>
            <th scope="col">Votes</th>
            <th scope="col" className="rc-col-share">
              Share
            </th>
            {showEv ? <th scope="col">Electoral votes</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => {
            const share = shareOf(c, race.total);
            return (
              <tr
                key={`${c.name}-${i}`}
                id={`cand-${candAnchor(c)}`}
                ref={all[targetIdx] === c ? targetRow : undefined}
                className={[c.winner ? "rc-row-win" : c.advanced ? "rc-row-adv" : "", all[targetIdx] === c ? "rc-row-target" : ""].filter(Boolean).join(" ") || undefined}
              >
                <th scope="row" className="rc-cand-cell">
                  {all[targetIdx] === c ? <span className="sr-only">(the candidate the link pointed to) </span> : null}
                  <span className="rc-cand-line">
                    <span className="rc-cand-name">
                      {!isMeasure ? <span className="rc-chip" style={{ background: partyVar(c.party) }} aria-hidden="true" /> : null}
                      <CandName c={c} race={race} />
                    </span>
                    <Markers c={c} race={race} />
                  </span>
                  {showParty && !isNonPerson(c) ? (
                    <span className="rc-cand-party">
                      <DrillLink to={partyRef(race, c.party)}>{partyText(c)}</DrillLink>
                    </span>
                  ) : null}
                  {c.lines && c.lines.length > 1 ? (
                    <span className="rc-cand-lines">
                      {c.lines.map((l, j) => (
                        <span key={j}>
                          {l.label ?? "Line"}:{" "}
                          <DrillLink to={sourceRef(race)} aria-label={`${c.name}, ${l.label ?? "line"}: ${fmtInt(l.votes)} votes (source)`}>
                            {fmtInt(l.votes)}
                          </DrillLink>
                        </span>
                      ))}
                    </span>
                  ) : null}
                </th>
                <td className="rc-num">
                  {c.votes != null ? (
                    <DrillLink to={votesRef(race, c)}>{fmtInt(c.votes)}</DrillLink>
                  ) : (
                    <span className="rc-dim">{anyVotes ? "—" : "Not counted"}</span>
                  )}
                </td>
                <td className="rc-col-share">
                  <span className="rc-share">
                    <span className="rc-num">{share != null ? <DrillLink to={officeRef(race)}>{fmtPct(share)}</DrillLink> : "—"}</span>
                    <span className="rc-bar" aria-hidden="true">
                      <span
                        className={`rc-bar-fill${isMeasure ? (/^(yes|for)$/i.test(c.name) ? " rc-yes" : " rc-no") : ""}`}
                        style={{ width: `${Math.max(0, Math.min(100, share ?? 0))}%`, background: isMeasure ? undefined : partyVar(c.party) }}
                      />
                    </span>
                  </span>
                </td>
                {showEv ? (
                  <td className="rc-num">
                    {c.ev != null ? (
                      <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{fmtInt(c.ev)}</DrillLink>
                    ) : (
                      <span className="rc-dim">—</span>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td className="rc-num">
              {race.total != null ? <DrillLink to={officeRef(race)}>{fmtInt(race.total)}</DrillLink> : <span className="rc-dim">Not recorded</span>}
            </td>
            <td className="rc-col-share">
              <span className="rc-dim">{race.total != null ? "100%" : ""}</span>
            </td>
            {showEv ? (
              <td className="rc-num">
                <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{fmtInt(all.reduce((s, c) => s + (c.ev ?? 0), 0))}</DrillLink>
              </td>
            ) : null}
          </tr>
        </tfoot>
      </table>
    </TableScroll>
    {collapsible ? (
      <p className="rc-more-below">
        <button type="button" className="rc-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Show the main candidates only" : `Show all ${all.length} lines on the ballot (${hidden} more, ${fmtInt(hiddenVotes)} votes together)`}
        </button>
      </p>
    ) : null}
    </>
  );
}
