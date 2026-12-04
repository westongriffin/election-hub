import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { DatumRef } from "../../lib/links";
import { useWidth } from "../../lib/useWidth";
import { DrillLink } from "../DrillLink";
import "../../styles/candidate-party.css";

export type TrendPoint = {
  year: number;
  value: number | null;
  /** Value as text ("48.3%", "70,788,092"). */
  text: string;
  /** Full sentence for screen readers and the tooltip ("2024: 48.3% of the House vote, 70,788,092 votes"). */
  label: string;
  to: DatumRef;
};

type Props = {
  points: TrendPoint[];
  /** CSS colour of the series (the party). */
  color: string;
  /** Accessible name of the chart. */
  title: string;
  /** Axis value formatter ("40%", "70M"). */
  /** Axis value formatter; gets the axis top so it can pick decimals. */
  tick: (v: number, top: number) => string;
  /** Highlighted year (the selected one). */
  selected?: number | null;
  /** Compact version for small multiples. */
  small?: boolean;
  /** Force the y axis to start at 0 and reach at least this value. */
  minTop?: number;
};


function niceTop(max: number): number {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

/**
 * One series over election years: a 2px line with 8px markers, each marker a real link (keyboard: Tab into the chart,
 * arrow keys move between years, Home/End jump, Enter opens). A tooltip shows on hover and on focus. The page's table
 * carries the same numbers as text.
 */
export function TrendChart({ points, color, title, tick, selected, small, minTop }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>(small ? 300 : 640);
  const H = small ? 140 : 260;
  const pad = small ? { l: 40, r: 10, t: 10, b: 22 } : { l: 48, r: 14, t: 14, b: 26 };
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState(() => Math.max(0, points.findIndex((p) => p.year === selected)));
  const svgRef = useRef<SVGSVGElement>(null);
  const vals = points.map((p) => p.value).filter((v): v is number => v != null);
  if (points.length === 0 || vals.length === 0) return <p className="cp-quiet">No numbers to chart.</p>;
  const top = niceTop(Math.max(minTop ?? 0, ...vals));
  const y0 = points[0].year;
  const y1 = points[points.length - 1].year;
  const x = (y: number) => (y1 === y0 ? (pad.l + W - pad.r) / 2 : pad.l + ((y - y0) / (y1 - y0)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const ticks = small ? [0, top] : [0, top / 4, top / 2, (3 * top) / 4, top];
  // Line segments break at missing values.
  const segs: string[] = [];
  let cur = "";
  for (const p of points) {
    if (p.value == null) {
      if (cur) segs.push(cur);
      cur = "";
      continue;
    }
    cur += `${cur ? "L" : "M"}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`;
  }
  if (cur) segs.push(cur);
  const xLabels = (() => {
    const n = points.length;
    // Labels at least 44px apart.
    const gap = n > 1 ? (W - pad.l - pad.r) / (n - 1) : W;
    const step = Math.max(1, Math.ceil(44 / gap));
    const out = new Set<number>();
    for (let i = 0; i < n; i += step) out.add(i);
    out.add(n - 1);
    // Drop the label just before the last one if they would touch.
    const arr = [...out].sort((a, b) => a - b);
    if (arr.length > 2 && arr[arr.length - 1] - arr[arr.length - 2] < step) arr.splice(arr.length - 2, 1);
    return arr;
  })();

  const linkIdx = points.map((p, i) => (p.value != null ? i : -1)).filter((i) => i >= 0);
  const tabIdx = linkIdx.includes(focusIdx) ? focusIdx : linkIdx[linkIdx.length - 1];
  const move = (e: KeyboardEvent, i: number) => {
    const pos = linkIdx.indexOf(i);
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = linkIdx[Math.min(linkIdx.length - 1, pos + 1)];
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = linkIdx[Math.max(0, pos - 1)];
    else if (e.key === "Home") next = linkIdx[0];
    else if (e.key === "End") next = linkIdx[linkIdx.length - 1];
    if (next < 0) return;
    e.preventDefault();
    setFocusIdx(next);
    setActive(next);
    svgRef.current?.querySelector<SVGAElement>(`[data-i="${next}"]`)?.focus();
  };
  const tip = active != null ? points[active] : null;

  return (
    <div ref={wrapRef} className={`cp-chart${small ? " cp-chart-small" : ""}`}>
      <svg ref={svgRef} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${title}. Use the arrow keys to move between years.`} onMouseLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <g key={t} aria-hidden="true">
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "cp-axis" : "cp-grid"} />
            <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="cp-tick">
              {tick(t, top)}
            </text>
          </g>
        ))}
        {xLabels.map((i) => (
          <text key={i} x={x(points[i].year)} y={H - 6} textAnchor="middle" className="cp-tick" aria-hidden="true">
            {points[i].year}
          </text>
        ))}
        {selected != null && points.some((p) => p.year === selected) ? (
          <line x1={x(selected)} x2={x(selected)} y1={pad.t} y2={H - pad.b} className="cp-sel-line" aria-hidden="true" />
        ) : null}
        {segs.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" />
        ))}
        {points.map((p, i) =>
          p.value == null ? null : (
            <DrillLink
              key={p.year}
              to={p.to}
              data-i={i}
              className="cp-pt"
              aria-label={p.label}
              tabIndex={i === tabIdx ? 0 : -1}
              onKeyDown={(e) => move(e, i)}
              onFocus={() => {
                setFocusIdx(i);
                setActive(i);
              }}
              onBlur={() => setActive((a) => (a === i ? null : a))}
              onMouseEnter={() => setActive(i)}
            >
              <circle cx={x(p.year)} cy={y(p.value)} r={small ? 12 : 16} className="cp-pt-hit" />
              <circle cx={x(p.year)} cy={y(p.value)} r={p.year === selected ? 6 : small ? 3 : 4} fill={color} className={`cp-pt-dot${p.year === selected ? " is-sel" : ""}`} />
            </DrillLink>
          ),
        )}
      </svg>
      {tip && tip.value != null ? (
        <div
          id={`${id}-tip`}
          className="cp-tip"
          aria-hidden="true"
          style={{ left: `${(x(tip.year) / W) * 100}%`, top: `${(y(tip.value) / H) * 100}%` }}
        >
          <strong>{tip.year}</strong> {tip.text}
        </div>
      ) : null}
    </div>
  );
}
