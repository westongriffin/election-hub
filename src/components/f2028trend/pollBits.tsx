// How one poll is written in tooltips, labels and tables.
import type { Matchup, Poll, PrimaryPoll } from "../../lib/forecast/types";
import { MONTH_UTC, fmtDate, fmtInt, fmtMargin, fmtPct } from "../../lib/format";
import { POPULATION_LABEL, shareIn, sidesOfMatchup } from "../../lib/f2028-trends/polls";

/** "Nov 20–23, 2026", "Oct 30 – Nov 2, 2026" or "Dec 3, 2026". */
export function rangeText(start: string, end: string): string {
  if (!start || start === end) return fmtDate(end);
  const a = new Date(`${start}T12:00:00Z`);
  const b = new Date(`${end}T12:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${start} – ${end}`;
  const mon = (d: Date) => MONTH_UTC.format(d);
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${fmtDate(start)} – ${fmtDate(end)}`;
  if (mon(a) === mon(b)) return `${mon(a)} ${a.getUTCDate()}–${b.getUTCDate()}, ${b.getUTCFullYear()}`;
  return `${mon(a)} ${a.getUTCDate()} – ${mon(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}`;
}

export function PollDates({ poll }: { poll: { start: string; end: string } }) {
  return <>{rangeText(poll.start, poll.end)}</>;
}

/** "1,000 likely voters", "registered voters (sample not reported)". */
export function sampleText(p: Poll | PrimaryPoll): string {
  if (p.sample == null) return p.population ? `${POPULATION_LABEL[p.population]}, sample not reported` : "sample not reported";
  return `${fmtInt(p.sample)} ${p.population ? POPULATION_LABEL[p.population] : "respondents"}`;
}

/** Digits for a column of shares: one decimal when any value has one, else none (one style per column). */
export function shareDigits(values: (number | null | undefined)[]): 0 | 1 {
  return values.some((v) => v != null && Math.abs(v - Math.round(v)) > 1e-9) ? 1 : 0;
}

/** "Emerson College, Aug 16–17, 2026, 1,000 likely voters: Vance 45%, Harris 49%." */
export function pollSentence(p: Poll, m: Matchup): string {
  const s = sidesOfMatchup(m);
  const shares = [s.R, s.D, ...(s.I ? [s.I] : [])]
    .map((c) => {
      const v = shareIn(p.results, c.name);
      return v != null ? `${c.short} ${fmtPct(v, shareDigits([v]))}` : null;
    })
    .filter(Boolean)
    .join(", ");
  return `${p.pollster}, ${rangeText(p.start, p.end)}, ${sampleText(p)}: ${shares}.`;
}

/** Tooltip body for a head-to-head poll dot. */
export function PollTip({ poll, matchup, margin, avgOnDay }: { poll: Poll; matchup: Matchup; margin: number; avgOnDay: number | null }) {
  const s = sidesOfMatchup(matchup);
  const names = { D: s.D.short, R: s.R.short };
  const cands = [s.R, s.D, ...(s.I ? [s.I] : [])];
  const digits = shareDigits(cands.map((c) => shareIn(poll.results, c.name)));
  return (
    <>
      <div className="t-head">{poll.pollster}</div>
      <div className="ch-tip-note">
        {rangeText(poll.start, poll.end)} · {sampleText(poll)}
      </div>
      {cands.map((c) => {
        const v = shareIn(poll.results, c.name);
        return (
          <div key={c.name} className="t-row">
            <span className="k">
              <span className="key" style={{ background: c.party === "D" ? "var(--D)" : c.party === "R" ? "var(--R)" : "var(--I)" }} />
              {c.short}
            </span>
            <strong>{v != null ? fmtPct(v, digits) : "—"}</strong>
          </div>
        );
      })}
      <div className="t-row is-focus">
        <span className="k">Two-party margin</span>
        <strong>{fmtMargin(margin, names)}</strong>
      </div>
      {avgOnDay != null ? (
        <div className="t-row">
          <span className="k">Average that day</span>
          <strong>{fmtMargin(avgOnDay, names)}</strong>
        </div>
      ) : null}
      {poll.via ? <div className="ch-tip-note">via {poll.via}</div> : null}
    </>
  );
}
