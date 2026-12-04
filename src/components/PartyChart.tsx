import { useId, useMemo, useState } from "react";
import type { Party, PartyVotes } from "../lib/types";
import type { DatumRef } from "../lib/links";
import { OFFICE_LABELS, PARTY_LABELS, officeLabel } from "../lib/links";
import { fmtCompact, fmtInt, fmtPct } from "../lib/format";
import { useWidth } from "../lib/useWidth";
import { DrillLink } from "./DrillLink";
import { ChartHelp, ChartMark, useChartNav, type MarkCell } from "./chart/nav";
import { ChartDataTable, ChartSources } from "./chart/ChartFrame";
import { cycleRef, opensText, partyRef as defaultPartyRef } from "./chart/refs";
import { PARTIAL_YEARS_DEFAULT, SHARE_TICKS, barPath, niceTicks, yearLabels, yearText } from "./chart/scale";
import "../styles/charts.css";

type Cell =
  | { year: number; parties: PartyVotes; total: number; partial?: boolean }
  | { year: number; parties: null; total: null; partial?: boolean };

type Props = {
  cells: Cell[];
  mode: "votes" | "share";
  /** The selected cycle (outlined, and where keyboard focus starts). */
  highlightYear?: number;
  /** Used only when there is no page to link a cycle to (no `office` and no `yearRef`): the cycle becomes a button. */
  onPickYear?: (year: number) => void;
  height?: number;
  /** Office slug behind the numbers ("house", "president" ...). Turns each cycle into a link to its race/office page. */
  office?: string | null;
  /** State code, or null / "US" for the national view. */
  state?: string | null;
  /** Override the page behind a whole cycle's bar. */
  yearRef?: (year: number) => DatumRef | null;
  /** Override the page behind one party's segment (default #/party/<P>?office=&year=&state=). */
  partyRef?: (party: Party, year: number) => DatumRef | null;
  /** Cycles with an unofficial, partial count (default: 2026). Cells may also say `partial: true`. */
  partialYears?: readonly number[];
  /** Source ids (src/lib/sources.ts) for the source line under the chart. */
  sources?: string[];
};

const PAD = { l: 50, r: 12, t: 12, b: 30 };
const BAR_MAX = 28;
/** Stack order, bottom to top (fixed, so a party keeps its place and colour when others are hidden). */
const ORDER: Party[] = ["D", "R", "G", "L", "I", "O"];

export function partyColor(p: Party) {
  return `var(--${p})`;
}

/**
 * Stacked bars: one bar per cycle, segments by party (bottom to top D, R, G, L, I, O). Each bar links to the cycle's
 * race or office page, each segment to that party's page; both are reachable with the keyboard (arrow keys) and have
 * a tooltip on hover and focus. A data table version sits under the chart.
 */
export function PartyChart({ cells: allCells, mode, highlightYear, onPickYear, height = 260, office, state, yearRef, partyRef, partialYears = PARTIAL_YEARS_DEFAULT, sources }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<Party>>(new Set());
  const helpId = useId();
  const patId = useId().replace(/:/g, "");
  const shown = ORDER.filter((p) => !hidden.has(p));

  // Drop trailing cycles with nothing to draw (e.g. a cycle with no race yet), keep gaps in the middle.
  const cells = useMemo(() => {
    let end = allCells.length;
    while (end > 0 && !allCells[end - 1].parties) end--;
    return allCells.slice(0, end);
  }, [allCells]);

  const isPartial = (c: Cell) => c.partial === true || partialYears.includes(c.year);
  const officeName = office ? (OFFICE_LABELS[office] ?? officeLabel(office)) : "the office";
  const denomText = `all votes cast for ${officeName}`;
  const toYear = (y: number) => (yearRef ? yearRef(y) : cycleRef(office, state, y));
  const toParty = (p: Party, y: number) => (partyRef ? partyRef(p, y) : defaultPartyRef(p, office, state, y));

  const stacks = useMemo(
    () =>
      cells.map((c) => {
        if (!c.parties) return { year: c.year, segs: [] as { p: Party; v: number; y0: number; y1: number }[], sum: 0 };
        const denom = mode === "share" ? c.total || 1 : 1;
        let acc = 0;
        const segs = shown
          .map((p) => {
            const v = c.parties![p] / denom;
            const seg = { p, v, y0: acc, y1: acc + v };
            acc += v;
            return seg;
          })
          .filter((s) => s.v > 0);
        return { year: c.year, segs, sum: acc };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cells, hidden, mode],
  );

  const yMax = mode === "share" ? 1 : Math.max(1, ...stacks.map((s) => s.sum));
  const ticks = mode === "share" ? SHARE_TICKS : niceTicks(yMax);
  const top = ticks[ticks.length - 1] || 1;
  const H = height;
  const plotW = Math.max(40, W - PAD.l - PAD.r);
  const slot = plotW / Math.max(1, cells.length);
  const bw = Math.max(4, Math.min(BAR_MAX, slot * 0.68));
  const x = (i: number) => PAD.l + slot * i + slot / 2;
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  const base = y(0);
    const hiIdx = highlightYear != null ? cells.findIndex((c) => c.year === highlightYear) : -1;
  const labels = yearLabels(cells.length, slot, hiIdx);
  const anyPartial = cells.some((c) => c.parties && isPartial(c));

  // Row 0 is the whole bar (the cycle); rows 1..6 are the party segments, by stack order.
  const rowOf = (p: Party) => ORDER.indexOf(p) + 1;
  const nav = useChartNav({
    cols: cells.length,
    rowsAt: (c) => (stacks[c]?.segs.length ? [0, ...stacks[c].segs.map((s) => rowOf(s.p))] : []),
    startCol: hiIdx >= 0 ? hiIdx : null,
    tip: (cell) => tipBody(cell),
  });

  function tipBody({ c: i, r }: MarkCell) {
    const c = cells[i];
    if (!c) return null;
    const focusP = r > 0 ? ORDER[r - 1] : null;
    const dest = focusP ? toParty(focusP, c.year) : toYear(c.year);
    return (
      <>
        <div className="t-head">
          {c.year}
          {isPartial(c) ? <span className="ch-badge">partial, unofficial</span> : null}
        </div>
        {c.parties ? (
          <>
            {ORDER.filter((p) => c.parties![p] > 0).map((p) => (
              <div key={p} className={`t-row${focusP === p ? " is-focus" : ""}`}>
                <span className="k">
                  <span className="key rect" style={{ background: partyColor(p) }} />
                  {PARTY_LABELS[p]}
                </span>
                <strong>
                  {fmtInt(c.parties![p])} · {fmtPct((c.parties![p] / (c.total || 1)) * 100)}
                </strong>
              </div>
            ))}
            <div className={`t-row${focusP ? "" : " is-focus"}`}>
              <span className="k">Total</span>
              <strong>{fmtInt(c.total)}</strong>
            </div>
            <div className="ch-tip-note">Shares are of {denomText}.</div>
          </>
        ) : (
          <div className="ch-tip-note">No race for this office this cycle.</div>
        )}
        {dest ? <div className="ch-tip-dest">{opensText(dest)}</div> : null}
      </>
    );
  }

  if (!cells.length) return <p className="empty">No votes recorded for this office in these cycles.</p>;

  return (
    <div ref={wrapRef} className="ch">
      <p className="ch-axis-note">{mode === "share" ? `Share of ${denomText}` : `Votes for ${officeName}`}</p>
      <div ref={nav.rootRef} className="ch-plot">
        <svg
          className="chart"
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={`${office ? `${officeName} votes` : "Votes"} by party, ${cells[0].year} to ${cells[cells.length - 1].year}`}
          aria-describedby={helpId}
        >
          <defs>
            <pattern id={`${patId}-hatch`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <rect width="6" height="6" style={{ fill: "transparent" }} />
              <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: "var(--surface)", strokeWidth: 2.2 }} />
            </pattern>
          </defs>
          {ticks.map((t) => (
            <g key={t} aria-hidden="true">
              <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
              <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end">
                {mode === "share" ? `${Math.round(t * 100)}%` : fmtCompact(t)}
              </text>
            </g>
          ))}
          {hiIdx >= 0 && stacks[hiIdx]?.segs.length ? (
            <rect className="ch-selected" x={x(hiIdx) - Math.min(slot, bw + 10) / 2} y={PAD.t - 4} width={Math.min(slot, bw + 10)} height={base - PAD.t + 6} rx={5} aria-hidden="true" />
          ) : null}
          <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} aria-hidden="true" />
          {cells.map((c, i) =>
            labels.show(i) ? (
              <text key={c.year} x={x(i)} y={H - 12} textAnchor="middle" className={i === hiIdx ? "ch-year is-selected" : "ch-year"} aria-hidden="true">
                {yearText(c.year, labels.short)}
                {c.parties && isPartial(c) ? "*" : ""}
              </text>
            ) : null,
          )}
          {hiIdx >= 0 ? <line className="ch-year-mark" x1={x(hiIdx) - 12} x2={x(hiIdx) + 12} y1={H - 6} y2={H - 6} aria-hidden="true" /> : null}

          {stacks.map((s, i) => {
            const c = cells[i];
            const partial = isPartial(c);
            if (!s.segs.length) {
              return (
                <text key={s.year} x={x(i)} y={base - 6} textAnchor="middle" className="ch-none" aria-hidden="true">
                  –
                </text>
              );
            }
            const stackTop = y(s.sum);
            const yr = toYear(s.year);
            return (
              <g key={s.year} className={partial ? "ch-partial" : undefined}>
                <ChartMark
                  nav={nav}
                  cell={{ c: i, r: 0 }}
                  to={yr}
                  onActivate={!yr && onPickYear ? () => onPickYear(s.year) : undefined}
                  label={`${s.year}${partial ? ", partial unofficial count" : ""}: ${fmtInt(c.total)} votes for ${officeName}. ${yr ? opensText(yr) : onPickYear ? "Shows this cycle." : ""}`}
                >
                  <rect className="hit" x={x(i) - slot / 2} y={PAD.t} width={slot} height={base - PAD.t} />
                  <rect className="ch-ring-o" x={x(i) - bw / 2 - 4} y={stackTop - 4} width={bw + 8} height={base - stackTop + 6} rx={5} />
                  <rect className="ch-ring" x={x(i) - bw / 2 - 4} y={stackTop - 4} width={bw + 8} height={base - stackTop + 6} rx={5} />
                </ChartMark>
                {s.segs.map((seg, j) => {
                  const isTop = j === s.segs.length - 1;
                  const yTop = y(seg.y1);
                  const yBot = y(seg.y0);
                  const d = barPath(x(i) - bw / 2, bw, yTop, yBot, isTop ? 4 : 0);
                  const v = c.parties![seg.p];
                  return (
                    <ChartMark
                      key={seg.p}
                      nav={nav}
                      cell={{ c: i, r: rowOf(seg.p) }}
                      to={toParty(seg.p, s.year)}
                      label={`${PARTY_LABELS[seg.p]}, ${s.year}${partial ? " (partial count)" : ""}: ${fmtInt(v)} votes, ${fmtPct((v / (c.total || 1)) * 100)} of ${denomText}. ${opensText(toParty(seg.p, s.year))}`}
                    >
                      <path className="bar" d={d} style={{ fill: partyColor(seg.p) }} />
                      {partial ? <path d={d} style={{ fill: `url(#${patId}-hatch)` }} /> : null}
                      <rect className="ch-ring-o" x={x(i) - bw / 2 - 2} y={yTop - 2} width={bw + 4} height={Math.max(4, yBot - yTop + 4)} rx={3} />
                      <rect className="ch-ring" x={x(i) - bw / 2 - 2} y={yTop - 2} width={bw + 4} height={Math.max(4, yBot - yTop + 4)} rx={3} />
                    </ChartMark>
                  );
                })}
              </g>
            );
          })}
        </svg>
        <ChartHelp id={helpId} what="cycles (left and right) and parties (up and down)" />
        {nav.layer}
      </div>

      <div className="legend ch-legend" role="group" aria-label="Parties: show or hide">
        {ORDER.map((p) => (
          <span key={p} className="ch-legend-item">
            <button
              type="button"
              aria-pressed={!hidden.has(p)}
              onClick={() =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(p)) next.delete(p);
                  else next.add(p);
                  return next;
                })
              }
            >
              <span className="key rect" style={{ background: partyColor(p) }} />
              {PARTY_LABELS[p]}
            </button>
            <DrillLink to={defaultPartyRef(p, office, state, null)} className="ch-legend-go" aria-label={`${PARTY_LABELS[p]} Party page`}>
              <span aria-hidden="true">→</span>
            </DrillLink>
          </span>
        ))}
      </div>
      {anyPartial ? (
        <p className="ch-note">
          <span className="ch-swatch-partial" aria-hidden="true" /> * Hatched bars: a partial, unofficial count that is still changing.
        </p>
      ) : null}

      <ChartDataTable
        caption={`${office ? `${officeName} votes` : "Votes"} by party and cycle. Shares are of ${denomText}.`}
        rowHead="Cycle"
        cols={[...ORDER.filter((p) => cells.some((c) => c.parties && c.parties[p] > 0)).map((p) => ({ key: p, label: PARTY_LABELS[p], num: true })), { key: "total", label: "Total", num: true }]}
        rows={cells.map((c) => {
          const yr = toYear(c.year);
          const used = ORDER.filter((p) => cells.some((k) => k.parties && k.parties[p] > 0));
          return {
            key: String(c.year),
            partial: isPartial(c),
            selected: c.year === highlightYear,
            head: (
              <>
                {yr ? <DrillLink to={yr}>{c.year}</DrillLink> : c.year}
                {c.parties && isPartial(c) ? <span className="ch-badge">partial</span> : null}
              </>
            ),
            cells: c.parties
              ? [
                  ...used.map((p) => {
                    if (!(c.parties![p] > 0)) return "—";
                    const to = toParty(p, c.year);
                    const body = (
                      <>
                        {fmtInt(c.parties![p])} <span className="ch-sub">({fmtPct((c.parties![p] / (c.total || 1)) * 100)})</span>
                      </>
                    );
                    return to ? (
                      <DrillLink key={p} to={to}>
                        {body}
                      </DrillLink>
                    ) : (
                      body
                    );
                  }),
                  yr ? <DrillLink key="t" to={yr}>{fmtInt(c.total)}</DrillLink> : fmtInt(c.total),
                ]
              : [...used.map(() => "—"), "No race"],
          };
        })}
      />
      {sources?.length ? <ChartSources ids={sources} /> : null}
    </div>
  );
}
