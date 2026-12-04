// Electoral-vote histogram of the simulations: how often the Democrat ends on each total, colored by who wins,
// with the 80% range shaded and 270 marked. Keyboard: the chart is one slider (arrow keys, Page Up/Down, Home/End)
// whose value text reads the share at each total; the pointer moves the same cursor.
import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useWidth } from "../../lib/useWidth";
import { fmtPct } from "../../lib/format";
import { EV_TO_WIN, TOTAL_EV } from "../../lib/forecast/units";
import type { Sides } from "./common";

type Props = { histogram: number[]; p10: number; p90: number; mean: number; sides: Sides; label: string };

const H = 220;
const PAD = { l: 44, r: 12, t: 18, b: 40 };

export function Histogram({ histogram, p10, p90, mean, sides, label }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(320);
  const inner = width - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  // Bins of b electoral votes so bars stay at least ~1.6 px wide; 269 is always its own bin, bins grow outward from it.
  const b = Math.max(1, Math.ceil(((TOTAL_EV + 1) * 1.6) / Math.max(120, inner)));
  const bins = useMemo(() => {
    const out: { lo: number; hi: number; avg: number; sum: number }[] = [];
    const add = (lo: number, hi: number) => {
      let sum = 0;
      for (let k = lo; k <= hi; k++) sum += histogram[k] ?? 0;
      out.push({ lo, hi, sum, avg: sum / (hi - lo + 1) });
    };
    for (let hi = 268; hi >= 0; hi -= b) add(Math.max(0, hi - b + 1), hi);
    add(269, 269);
    for (let lo = 270; lo <= TOTAL_EV; lo += b) add(lo, Math.min(TOTAL_EV, lo + b - 1));
    return out.sort((x, y) => x.lo - y.lo);
  }, [histogram, b]);
  const yMax = Math.max(1e-6, ...bins.map((x) => x.avg)) * 1.1;
  const x = (ev: number) => PAD.l + (ev / (TOTAL_EV + 1)) * inner;
  const y = (share: number) => PAD.t + plotH - (share / yMax) * plotH;

  const [cursor, setCursor] = useState(() => Math.round(mean));
  const share = histogram[cursor] ?? 0;
  let atLeast = 0;
  for (let k = cursor; k <= TOTAL_EV; k++) atLeast += histogram[k] ?? 0;
  const rEv = TOTAL_EV - cursor;
  const valueText = `${cursor} electoral votes for ${sides.D.short} (${rEv} for ${sides.R.short}): ${fmtPct(share * 100, 2)} of simulations; ${sides.D.short} gets ${cursor} or more in ${fmtPct(atLeast * 100)}`;

  const onKey = (e: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
    let next = cursor;
    if (e.key in step) next = cursor + step[e.key];
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TOTAL_EV;
    else return;
    e.preventDefault();
    setCursor(Math.max(0, Math.min(TOTAL_EV, next)));
  };
  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const ev = Math.round(((e.clientX - box.left - PAD.l) / inner) * (TOTAL_EV + 1) - 0.5);
    setCursor(Math.max(0, Math.min(TOTAL_EV, ev)));
  };

  // Gridlines at round shares.
  const top = yMax * 100;
  const stepPct = top > 4 ? 1 : top > 2 ? 0.5 : top > 1 ? 0.25 : 0.1;
  const grid: number[] = [];
  for (let v = stepPct; v < top; v += stepPct) grid.push(v);
  const ticks = width < 520 ? [0, 100, 200, 270, 400, 538] : [0, 50, 100, 150, 200, 250, 270, 300, 350, 400, 450, 500, 538];

  return (
    <div className="f2o-hist" ref={ref}>
      <div
        className="f2o-hist-focus"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={TOTAL_EV}
        aria-valuenow={cursor}
        aria-valuetext={valueText}
        onKeyDown={onKey}
      >
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} onPointerMove={onPointer} onPointerDown={onPointer} aria-hidden="true">
          {grid.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={PAD.l + inner} y1={y(v / 100)} y2={y(v / 100)} className="f2o-grid" />
              <text x={PAD.l - 6} y={y(v / 100) + 4} textAnchor="end" className="f2o-axis-text">
                {v.toFixed(v < 1 ? 2 : 1).replace(/\.?0+$/, "")}%
              </text>
            </g>
          ))}
          <rect x={x(p10)} y={PAD.t} width={Math.max(1, x(p90 + 1) - x(p10))} height={plotH} className="f2o-hist-band" />
          {width >= 520 ? (
            <text x={x(p10) + 4} y={PAD.t + 12} className="f2o-axis-text">
              80% of simulations
            </text>
          ) : null}
          {bins.map((bin) => {
            const cls = bin.lo >= EV_TO_WIN ? "is-d" : bin.hi <= TOTAL_EV - EV_TO_WIN ? "is-r" : "is-tie";
            const bx = x(bin.lo);
            const bw = Math.max(0.6, x(bin.hi + 1) - bx - (b > 1 || inner / 539 > 2 ? 0.4 : 0));
            return bin.sum > 0 ? <rect key={bin.lo} x={bx} y={y(bin.avg)} width={bw} height={PAD.t + plotH - y(bin.avg)} className={`f2o-hist-bar ${cls}`} /> : null;
          })}
          <line x1={PAD.l} x2={PAD.l + inner} y1={PAD.t + plotH} y2={PAD.t + plotH} className="f2o-axis" />
          <line x1={x(269.5)} x2={x(269.5)} y1={PAD.t - 6} y2={PAD.t + plotH} className="f2o-hist-270" />
          {ticks.map((t) => (
            <text key={t} x={x(t + 0.5)} y={PAD.t + plotH + 16} textAnchor="middle" className={`f2o-axis-text${t === 270 ? " is-strong" : ""}`}>
              {t}
            </text>
          ))}
          <text x={PAD.l + inner / 2} y={H - 4} textAnchor="middle" className="f2o-axis-text">
            {width < 520 ? `Electoral votes for ${sides.D.short}` : `Electoral votes for ${sides.D.short} (${sides.R.short} gets 538 minus this)`}
          </text>
          <line x1={x(cursor + 0.5)} x2={x(cursor + 0.5)} y1={PAD.t} y2={PAD.t + plotH} className="f2o-hist-cursor" />
        </svg>
      </div>
      <p className="f2o-readout tabular">{valueText}.</p>
      <ul className="f2o-legend" aria-label="Legend">
        <li>
          <span className="f2o-swatch is-d" aria-hidden="true" /> {sides.D.short} wins (270 or more)
        </li>
        <li>
          <span className="f2o-swatch is-r" aria-hidden="true" /> {sides.R.short} wins
        </li>
        <li>
          <span className="f2o-swatch is-tie" aria-hidden="true" /> 269–269 tie
        </li>
        <li>
          <span className="f2o-swatch is-band" aria-hidden="true" /> Middle 80% ({p10}–{p90})
        </li>
      </ul>
    </div>
  );
}
