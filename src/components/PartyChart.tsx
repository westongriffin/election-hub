import { useMemo, useState } from "react";
import { TipRow, Tooltip, useTooltip } from "./Tooltip";
import { PARTIES, PARTY_META, compact, n, share } from "../lib/data";
import type { Party, PartyVotes } from "../lib/types";
import { useWidth } from "../lib/useWidth";

type Cell = { year: number; parties: PartyVotes; total: number } | { year: number; parties: null; total: null };

type Props = {
  cells: Cell[];
  mode: "votes" | "share";
  highlightYear?: number;
  onPickYear?: (year: number) => void;
  height?: number;
};

const PAD = { l: 52, r: 16, t: 14, b: 28 };
const BAR_MAX = 24;

export function partyColor(p: Party) {
  return `var(--${p})`;
}

/** Stacked bars: one bar per cycle, segments by party (fixed order D, R, G, L, I, O). */
export function PartyChart({ cells, mode, highlightYear, onPickYear, height = 260 }: Props) {
  const { tip, show, hide } = useTooltip();
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<Party>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const shown = PARTIES.filter((p) => !hidden.has(p));

  const stacks = useMemo(
    () =>
      cells.map((c) => {
        if (!c.parties) return { year: c.year, segs: [], sum: 0, total: 0 };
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
        return { year: c.year, segs, sum: acc, total: c.total };
      }),
    [cells, shown, mode],
  );

  const yMax = mode === "share" ? 1 : Math.max(1, ...stacks.map((s) => s.sum));
  const ticks = mode === "share" ? [0, 0.25, 0.5, 0.75, 1] : niceTicks(yMax);
  const top = mode === "share" ? 1 : ticks[ticks.length - 1];
  const H = height;
  const slot = (W - PAD.l - PAD.r) / Math.max(1, cells.length);
  const bw = Math.min(BAR_MAX, slot * 0.7);
  const x = (i: number) => PAD.l + slot * i + slot / 2;
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);

  if (!cells.length) return <p className="empty">No data.</p>;
  const labelEvery = Math.max(1, Math.ceil((cells.length * 44) / (W - PAD.l - PAD.r)));
  return (
    <div ref={wrapRef}>
      <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Votes by party and election cycle">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end">
              {mode === "share" ? `${Math.round(t * 100)}%` : compact(t)}
            </text>
          </g>
        ))}
        <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} />
        {cells.map((c, i) =>
          i % labelEvery === 0 ? (
            <text key={c.year} x={x(i)} y={H - 8} textAnchor="middle">
              {c.year}
            </text>
          ) : null,
        )}
        {stacks.map((s, i) => {
          const lift = hover === i || (hover == null && highlightYear === s.year);
          return (
            <g key={s.year}>
              {s.segs.map((seg, j) => {
                const isTop = j === s.segs.length - 1;
                const yTop = y(seg.y1);
                const h = Math.max(0, y(seg.y0) - yTop);
                const r = isTop ? 4 : 0;
                return (
                  <path
                    key={seg.p}
                    className={`bar${lift ? " lift" : ""}`}
                    fill={partyColor(seg.p)}
                    d={`M${x(i) - bw / 2},${yTop + h} V${yTop + r} q0,-${r} ${r},-${r} H${x(i) + bw / 2 - r} q${r},0 ${r},${r} V${yTop + h} Z`}
                  />
                );
              })}
              {!s.segs.length ? <text x={x(i)} y={y(0) - 6} textAnchor="middle" fontSize={10}>·</text> : null}
              <rect
                className="hit"
                x={x(i) - slot / 2}
                y={PAD.t}
                width={slot}
                height={H - PAD.t - PAD.b}
                style={{ cursor: onPickYear ? "pointer" : "default" }}
                onPointerMove={(e) => {
                  setHover(i);
                  const c = cells[i];
                  show(
                    e,
                    <>
                      <div className="t-head">{c.year}</div>
                      {c.parties ? (
                        <>
                          {PARTIES.filter((p) => c.parties![p] > 0).map((p) => (
                            <TipRow
                              key={p}
                              rect
                              color={partyColor(p)}
                              label={PARTY_META[p].label}
                              value={`${n(c.parties![p])} · ${share(c.parties![p], c.total!)}`}
                            />
                          ))}
                          <TipRow label="Total" value={n(c.total)} />
                        </>
                      ) : (
                        <div className="muted small">Not on the ballot</div>
                      )}
                    </>,
                  );
                }}
                onPointerLeave={() => {
                  setHover(null);
                  hide();
                }}
                onClick={() => onPickYear?.(s.year)}
              />
            </g>
          );
        })}
      </svg>
      <div className="legend" role="group" aria-label="Parties">
        {PARTIES.map((p) => (
          <button
            key={p}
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
            {PARTY_META[p].label}
          </button>
        ))}
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const rough = max / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v);
  return ticks;
}
