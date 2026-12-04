// The "snake": every 2028 unit in one winding line, ordered from the Democrat's strongest to the Republican's strongest,
// each segment as long as its electoral votes and filled with its rating. Each segment is a link to the unit's page
// (#/2028/state/<code>, scenario kept); one tab stop for the whole chart, arrow keys move between units.
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { hrefFor } from "../../lib/links";
import { navigate } from "../../lib/route";
import { useWidth } from "../../lib/useWidth";
import { fmtChance } from "../../lib/format";
import { TOTAL_EV } from "../../lib/forecast/units";
import type { SnakeRow } from "../../lib/f2028-odds/analysis";
import { ratingFill, ratingText, shownRating } from "../forecast/colors";
import { DrillLink } from "../DrillLink";
import { marginOf, unitRef, type Sides } from "./common";

type Props = {
  rows: SnakeRow[];
  sides: Sides;
  /** Scenario query the unit links carry. */
  q: string;
  /** The model's tipping point (outlined and flagged). */
  tipping: string | null;
  /** A unit to mark (the unit page). */
  highlight?: string | null;
  /** Accessible name of the chart. */
  label: string;
};

const BAR_H = 34;
const ROW_GAP = 22;
const TOP = 26;
const TURN = (BAR_H + ROW_GAP) / 2;
const PAD_X = TURN + 6;

/** Rows so one electoral vote is at least about 3.4 px wide. */
function rowCount(width: number): number {
  const inner = width - 2 * PAD_X;
  return Math.max(1, Math.min(8, Math.ceil((TOTAL_EV * 3.4) / Math.max(120, inner))));
}

type Piece = { x: number; w: number; y: number; row: number };

export function Snake({ rows, sides, q, tipping, highlight, label }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(320);
  const nRows = rowCount(width);
  const per = TOTAL_EV / nRows;
  const inner = width - 2 * PAD_X;
  const height = TOP + nRows * BAR_H + (nRows - 1) * ROW_GAP + 30;
  const [active, setActive] = useState<string | null>(highlight ?? tipping ?? rows[0]?.unit.code ?? null);
  const [focused, setFocused] = useState<string | null>(null);
  const links = useRef(new Map<string, { focus: () => void }>());

  const xAt = (ev: number, row: number) => {
    const t = (ev - row * per) / per;
    return row % 2 === 0 ? PAD_X + t * inner : PAD_X + (1 - t) * inner;
  };
  const yAt = (row: number) => TOP + row * (BAR_H + ROW_GAP);

  const pieces = useMemo(() => {
    const out = new Map<string, Piece[]>();
    for (const r of rows) {
      const list: Piece[] = [];
      for (let row = 0; row < nRows; row++) {
        const lo = Math.max(r.startEv, row * per);
        const hi = Math.min(r.cumD, (row + 1) * per);
        if (hi - lo <= 1e-9) continue;
        const x1 = xAt(lo, row);
        const x2 = xAt(hi, row);
        list.push({ x: Math.min(x1, x2), w: Math.abs(x2 - x1), y: yAt(row), row });
      }
      out.set(r.unit.code, list);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, nRows, per, inner]);

  const byCode = useMemo(() => new Map(rows.map((r, i) => [r.unit.code, { r, i }])), [rows]);
  const cur = active && byCode.has(active) ? active : (rows[0]?.unit.code ?? null);
  const curRow = cur ? byCode.get(cur)!.r : null;

  const focusAt = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    setActive(r.unit.code);
    links.current.get(r.unit.code)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!cur) return;
    const i = byCode.get(cur)!.i;
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
    if (e.key in step) {
      e.preventDefault();
      focusAt(i + step[e.key]);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusAt(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusAt(rows.length - 1);
    }
  };

  const hrefOf = (code: string) => hrefFor(unitRef(code, q));
  const onClick = (e: MouseEvent, code: string) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(hrefOf(code));
  };

  // The middle of the line: the 269th/270th vote from either end.
  const midRow = Math.min(nRows - 1, Math.floor((269 - 1e-6) / per));
  const midX = xAt(269, midRow);
  const turns: string[] = [];
  for (let row = 0; row < nRows - 1; row++) {
    const right = row % 2 === 0;
    const x = right ? PAD_X + inner : PAD_X;
    const y1 = yAt(row) + BAR_H / 2;
    const y2 = yAt(row + 1) + BAR_H / 2;
    turns.push(`M ${x} ${y1} A ${TURN} ${TURN} 0 0 ${right ? 1 : 0} ${x} ${y2}`);
  }

  const describe = (r: SnakeRow) => {
    const u = r.unit;
    const rating = shownRating(u);
    const bits = [
      `${u.name}, ${u.ev} electoral vote${u.ev === 1 ? "" : "s"}`,
      `${rating}${u.override ? " (your pick)" : ""}`,
      `margin ${marginOf(u.margin, sides)}`,
      `${sides.D.short} ${fmtChance(u.pD)}`,
      `number ${r.rank} of ${rows.length} from ${sides.D.short}'s end: ${r.cumD} electoral votes from ${sides.D.short}'s end, ${r.cumR} from ${sides.R.short}'s`,
    ];
    if (u.code === tipping) bits.push("tipping point");
    return bits.join("; ");
  };

  return (
    <div className="f2o-snake" ref={ref}>
      <p className="sr-only">
        {label}. One tab stop: use the arrow keys to move between states and districts, Enter to open one.
      </p>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="f2o-snake-svg" onKeyDown={onKey}>
        <defs>
          <pattern id="f2o-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2.5" height="6" fill="var(--fc-hatch)" />
          </pattern>
        </defs>
        <g aria-hidden="true">
          {turns.map((d, i) => (
            <path key={i} d={d} className="f2o-snake-turn" />
          ))}
          <text x={PAD_X} y={14} className="f2o-snake-end">
            ← {sides.D.short}'s strongest
          </text>
          <text x={nRows % 2 === 1 ? PAD_X + inner : PAD_X} y={yAt(nRows - 1) + BAR_H + 20} textAnchor={nRows % 2 === 1 ? "end" : "start"} className="f2o-snake-end">
            {nRows % 2 === 1 ? `${sides.R.short}'s strongest →` : `← ${sides.R.short}'s strongest`}
          </text>
        </g>
        {rows.map((r) => {
          const u = r.unit;
          const rating = shownRating(u);
          const list = pieces.get(u.code) ?? [];
          const isTip = u.code === tipping;
          const isHi = u.code === highlight;
          return (
            <a
              key={u.code}
              href={hrefOf(u.code)}
              ref={(el) => {
                if (el) links.current.set(u.code, el);
                else links.current.delete(u.code);
              }}
              tabIndex={u.code === cur ? 0 : -1}
              aria-label={describe(r)}
              className={`f2o-seg-link${isHi ? " is-hi" : ""}${isTip ? " is-tip" : ""}`}
              onClick={(e) => onClick(e, u.code)}
              onFocus={() => {
                setActive(u.code);
                setFocused(u.code);
              }}
              onBlur={() => setFocused((f) => (f === u.code ? null : f))}
              onMouseEnter={() => setActive(u.code)}
            >
              {list.map((p, k) => {
                const fits = p.w >= u.code.length * 7.6 + 6;
                return (
                  <g key={k}>
                    <rect x={p.x} y={p.y} width={Math.max(0.8, p.w)} height={BAR_H} fill={ratingFill(rating)} className="f2o-seg" />
                    {u.override ? <rect x={p.x} y={p.y} width={Math.max(0.8, p.w)} height={BAR_H} className="f2o-seg-hatch" /> : null}
                    {fits ? (
                      <text x={p.x + p.w / 2} y={p.y + BAR_H / 2 + 4} textAnchor="middle" className="f2o-seg-label" fill={ratingText(rating)}>
                        {u.code}
                      </text>
                    ) : null}
                    <rect x={p.x} y={p.y - 6} width={Math.max(8, p.w)} height={BAR_H + 12} className="f2o-seg-hit" />
                  </g>
                );
              })}
            </a>
          );
        })}
        <g aria-hidden="true" className="f2o-snake-marks">
          <line x1={midX} x2={midX} y1={yAt(midRow) - 8} y2={yAt(midRow) + BAR_H + 8} className="f2o-snake-mid" />
          <text x={midX} y={yAt(midRow) - 11} textAnchor="middle" className="f2o-snake-mid-label">
            269
          </text>
          {[tipping, highlight].filter((c, i, a): c is string => !!c && a.indexOf(c) === i).map((code) =>
            (pieces.get(code) ?? []).map((p, k) => (
              <rect key={`${code}-${k}`} x={p.x - 1.5} y={p.y - 1.5} width={p.w + 3} height={BAR_H + 3} className={code === highlight ? "f2o-seg-ring-hi" : "f2o-seg-ring-tip"} />
            )),
          )}
          {focused
            ? (pieces.get(focused) ?? []).map((p, k) => (
                <rect key={`f-${k}`} x={p.x - 3} y={p.y - 3} width={p.w + 6} height={BAR_H + 6} className="f2o-seg-ring-focus" />
              ))
            : null}
        </g>
      </svg>
      {curRow ? (
        <div className="f2o-readout">
          <DrillLink to={unitRef(curRow.unit.code)} className="f2o-readout-name">
            {curRow.unit.name}
          </DrillLink>{" "}
          <DrillLink to={unitRef(curRow.unit.code)} className="f2o-readout-facts">
            {curRow.unit.ev} EV · {shownRating(curRow.unit)}
            {curRow.unit.override ? " (your pick)" : ""} · {marginOf(curRow.unit.margin, sides)} · {sides.D.short} {fmtChance(curRow.unit.pD)} · No. {curRow.rank} from{" "}
            {sides.D.short}'s end · {curRow.cumD} EV counting from {sides.D.short}'s end, {curRow.cumR} from {sides.R.short}'s
            {curRow.unit.code === tipping ? " · Tipping point" : ""}
          </DrillLink>
        </div>
      ) : null}
    </div>
  );
}
