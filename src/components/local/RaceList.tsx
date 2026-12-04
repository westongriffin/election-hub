import { useRef, useState } from "react";
import type { Race, RaceCand } from "../../lib/datafiles";
import { fmtInt, fmtPct, partyVar } from "../../lib/format";
import { PARTY_LABELS, candAnchor } from "../../lib/links";
import type { PartyCode } from "../../lib/route";
import { shareOf } from "../../lib/race-district/race";
import { OFFICE_TYPE_LABEL, fold, type OfficeType } from "../../lib/series-local/local";
import { DrillLink } from "../DrillLink";
import "../../styles/series-local.css";

/** "001" -> "District 1"; "AT LARGE" -> "At large"; "3RD MAGISTERIAL DISTRICT" -> "3rd Magisterial District"; "B" -> "Seat B". */
export function seatText(seat: string | undefined): string | null {
  if (!seat) return null;
  const s = seat.trim();
  if (/^\d+$/.test(s)) return `District ${Number(s)}`;
  if (/^[A-Z]$/i.test(s)) return `Seat ${s.toUpperCase()}`;
  if (/^at[- ]?large$/i.test(s)) return "At large";
  if (s === s.toUpperCase() && /[A-Z]{2}/.test(s)) return s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase()).replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_m, n: string, o: string) => n + o.toLowerCase());
  return s;
}

const PARTISAN = new Set(["D", "R", "G", "L", "I"]);

/** A candidate's party, when it means something: the label the source gives, linked to the party page for D/R/G/L/I. */
function PartyTag({ c, state, year }: { c: RaceCand; state: string; year: number }) {
  const label = c.partyLabel ?? (PARTISAN.has(c.party) ? PARTY_LABELS[c.party as PartyCode] : null);
  if (!label) return null;
  if (!PARTISAN.has(c.party) || /nonpartisan/i.test(label)) return <span className="lr-party">{label}</span>;
  return (
    <DrillLink to={{ kind: "party", party: c.party as PartyCode, state, year }} className="lr-party" style={{ ["--pc" as string]: partyVar(c.party) }}>
      <i className="lr-dot" aria-hidden="true" />
      {c.party}
    </DrillLink>
  );
}

/** True when every search word is in the candidate's name (the list was filtered to a name). */
const nameMatches = (c: RaceCand, words: string[]) => words.length > 0 && words.every((w) => fold(c.name).includes(w));

function Result({ r, words }: { r: Race; words: string[] }) {
  const to = { kind: "race" as const, id: r.id };
  if (r.measure) {
    const total = (r.measure.yes ?? 0) + (r.measure.no ?? 0);
    const yesPct = total ? ((r.measure.yes ?? 0) / total) * 100 : null;
    return (
      <p className="lr-result">
        <DrillLink to={to} className={`lr-verdict${r.measure.passed ? " lr-pass" : r.measure.passed === false ? " lr-fail" : ""}`}>
          {r.measure.passed ? "Passed" : r.measure.passed === false ? "Failed" : "Result unknown"}
        </DrillLink>
        {yesPct != null ? (
          <>
            {" · "}
            <DrillLink to={to}>
              Yes {fmtPct(yesPct)} ({fmtInt(r.measure.yes)})
            </DrillLink>
            {" · "}
            <DrillLink to={to}>
              No {fmtPct(100 - yesPct)} ({fmtInt(r.measure.no)})
            </DrillLink>
          </>
        ) : null}
      </p>
    );
  }
  const real = r.cands.filter((c) => !c.writein);
  const winners = r.cands.filter((c) => c.winner);
  const adv = r.cands.filter((c) => c.advanced);
  const lead = winners.length ? winners : adv.length ? adv : r.cands.slice(0, 1);
  // A list filtered to a name also shows that candidate when they did not win, so their votes are on the page.
  const matched = r.cands.filter((c) => !lead.includes(c) && nameMatches(c, words));
  const shown = [...lead, ...matched];
  const what = winners.length ? (winners.length > 1 ? `Winners (${winners.length} seats)` : "Winner") : adv.length ? "Advanced" : "Leader";
  const unopposed = real.length === 1 && winners.length === 1;
  const others = r.cands.length - shown.length;
  return (
    <div className="lr-result">
      <span className="lr-what">{what}</span>
      <ul className="lr-cands">
        {shown.map((c, i) => (
          <li key={`${c.name}-${i}`} className={lead.includes(c) ? undefined : "lr-matched"}>
            {lead.includes(c) ? null : <span className="lr-what">Also ran</span>}
            {c.pid ? <DrillLink to={{ kind: "candidate", slug: c.pid }}>{c.name}</DrillLink> : <DrillLink to={{ ...to, cand: candAnchor(c) }}>{c.name}</DrillLink>} <PartyTag c={c} state={r.state} year={r.year} />{" "}
            {unopposed ? (
              <DrillLink to={{ ...to, cand: candAnchor(c) }} className="lr-num">
                unopposed{c.votes != null ? `, ${fmtInt(c.votes)} votes` : ""}
              </DrillLink>
            ) : (
              <DrillLink to={{ ...to, cand: candAnchor(c) }} className="lr-num">
                {fmtPct(shareOf(c, r.total ?? null))}
                {c.votes != null ? ` · ${fmtInt(c.votes)}` : ""}
              </DrillLink>
            )}
          </li>
        ))}
      </ul>
      {others > 0 ? (
        <DrillLink to={to} className="lr-more">
          {others} other {others === 1 ? "candidate" : "candidates"}
        </DrillLink>
      ) : null}
    </div>
  );
}

function RaceItem({ r, countyName, words }: { r: Race; countyName: (fips: string) => string | null; words: string[] }) {
  const seat = seatText(r.seat);
  const one = r.counties && r.counties.length === 1 ? r.counties[0] : null;
  const place = r.place ?? (one ? countyName(one) : null);
  return (
    <li className="lr-race">
      <div className="lr-head">
        <DrillLink to={{ kind: "race", id: r.id }} className="lr-office">
          {r.officeLabel}
          {seat ? `, ${seat}` : ""}
        </DrillLink>
        {place ? (
          <span className="lr-place">
            {one ? (
              <DrillLink to={{ kind: "county", fips: one }}>{place}</DrillLink>
            ) : (
              <DrillLink to={{ kind: "race", id: r.id }} aria-label={`${place}: counties in this race`}>
                {place}
              </DrillLink>
            )}
          </span>
        ) : null}
        {r.special ? <span className="sl-tag">Special</span> : null}
        {r.stage !== "general" ? <span className="sl-tag">{r.stage === "runoff" ? "Runoff" : "Primary"}</span> : null}
      </div>
      <Result r={r} words={words} />
    </li>
  );
}

const PAGE = 40;

/** One office-type group: a heading with its count, the first races, and a button to show the rest. */
export function RaceGroup({
  type,
  races,
  countyName,
  expandAll,
  q = "",
}: {
  type: OfficeType;
  races: Race[];
  countyName: (fips: string) => string | null;
  expandAll: boolean;
  /** The list's search text: candidates whose name matches are shown even when they did not win. */
  q?: string;
}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const limit = all || expandAll ? races.length : PAGE;
  const id = `lg-${type}`;
  return (
    <section className="lr-group" aria-labelledby={id}>
      <h3 id={id} className="lr-group-h">
        {OFFICE_TYPE_LABEL[type]} <span className="sl-muted">({fmtInt(races.length)})</span>
      </h3>
      <ul className="lr-list" ref={listRef}>
        {races.slice(0, limit).map((r) => (
          <RaceItem key={r.id} r={r} countyName={countyName} words={words} />
        ))}
      </ul>
      {races.length > limit ? (
        <button type="button" className="eh-btn lr-showall" onClick={() => {
            const first = limit;
            setAll(true);
            // The button goes away: move focus to the first race it revealed.
            requestAnimationFrame(() => listRef.current?.children[first]?.querySelector<HTMLAnchorElement>("a")?.focus());
          }}>
          Show all {fmtInt(races.length)} {OFFICE_TYPE_LABEL[type].toLowerCase()}
        </button>
      ) : null}
    </section>
  );
}
