import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { navigate } from "../../lib/route";
import { useWidth } from "../../lib/useWidth";
import "../../styles/series-local.css";

export type ChartLine = {
  id: string;
  label: string;
  /** CSS colour (a variable). */
  color: string;
  dashed?: boolean;
  /** Aligned to `years`; null leaves a gap. */
  values: (number | null)[];
};

type Props = {
  /** Accessible name of the chart ("Pennsylvania VEP turnout, 1980–2024"). */
  title: string;
  years: number[];
  lines: ChartLine[];
  format: (v: number) => string;
  /** Short axis format (defaults to format). */
  axisFormat?: (v: number) => string;
  /** Address of each year's point (its row on the page). */
  hrefFor: (year: number) => string;
  selectedYear?: number | null;
  /** Years drawn as unofficial (hollow points). */
  pendingYears?: number[];
  height?: number;
  /** Fixed top of the y axis (e.g. 100 for percentages); otherwise a round number above the data. */
  yMax?: number;
};

const PAD = { l: 50, r: 14, t: 12, b: 28 };

function niceMax(max: number): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] };
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const n = rough / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { top: ticks[ticks.length - 1], ticks };
}

/**
 * A small line chart whose points are links. Keyboard: one tab stop; arrow keys move between years, Home and End
 * jump, Enter opens the year. The values show in a tooltip on hover and on focus, and each point's link names them.
 * The same numbers are in the table below every chart.
 */
export function SeriesChart({ title, years, lines, format, axisFormat, hrefFor, selectedYear, pendingYears = [], height = 220, yMax }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>(640);
  const [active, setActive] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const pointRefs = useRef<(HTMLAnchorElement | null)[]>([]);

  const max = useMemo(() => {
    let m = 0;
    for (const l of lines) for (const v of l.values) if (v != null && v > m) m = v;
    return m;
  }, [lines]);
  const { top, ticks } = yMax != null ? { top: yMax, ticks: [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax] } : niceMax(max);
  const H = height;
  const innerW = Math.max(40, W - PAD.l - PAD.r);
  const slot = years.length > 1 ? innerW / (years.length - 1) : innerW;
  const x = (i: number) => PAD.l + (years.length > 1 ? i * slot : innerW / 2);
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  const every = slot >= 40 ? 1 : Math.ceil(40 / Math.max(1, slot));
  const shortYears = slot < 40 && every <= 2;
  const yearText = (yr: number) => (shortYears ? `’${String(yr).slice(2)}` : String(yr));
  const fmtAxis = axisFormat ?? format;
  const selIdx = selectedYear != null ? years.indexOf(selectedYear) : -1;
  const lastWithData = (() => {
    for (let i = years.length - 1; i >= 0; i--) if (lines.some((l) => l.values[i] != null)) return i;
    return years.length - 1;
  })();
  const tabIdx = focusIdx ?? (selIdx >= 0 ? selIdx : lastWithData);

  const paths = lines.map((l) => {
    let d = "";
    let pen = false;
    l.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return { l, d };
  });

  const label = (i: number) => {
    const parts = lines.filter((l) => l.values[i] != null).map((l) => `${l.label} ${format(l.values[i]!)}`);
    return `${years[i]}${pendingYears.includes(years[i]) ? " (unofficial)" : ""}: ${parts.length ? parts.join(", ") : "no data"}`;
  };

  const move = (to: number) => {
    const n = Math.max(0, Math.min(years.length - 1, to));
    setFocusIdx(n);
    setActive(n);
    pointRefs.current[n]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLAnchorElement>, i: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") move(i + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") move(i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(years.length - 1);
    else if (e.key === "Enter") {
      e.preventDefault();
      navigate(hrefFor(years[i]));
      return;
    } else return;
    e.preventDefault();
  };

  const tip = active != null ? active : null;
  const tipLeft = tip != null ? Math.min(Math.max(x(tip), 80), W - 80) : 0;

  return (
    <figure className="sl-chart" ref={wrapRef}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-label={`${title}. Use the arrow keys to move between years.`} role="group">
        {ticks.map((t) => (
          <g key={t} aria-hidden="true">
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="sl-chart-grid" />
            <text x={PAD.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="sl-chart-tick">
              {fmtAxis(t)}
            </text>
          </g>
        ))}
        {selIdx >= 0 ? <line aria-hidden="true" x1={x(selIdx)} x2={x(selIdx)} y1={PAD.t} y2={H - PAD.b} className="sl-chart-sel" /> : null}
        {years.map((yr, i) => {
          // Every `every`th year, plus the selected one; a regular label too close to the selected one is dropped.
          const show = i === selIdx || (i % every === 0 && (selIdx < 0 || Math.abs(i - selIdx) >= every));
          return show ? (
            <text key={yr} aria-hidden="true" x={x(i)} y={H - 8} textAnchor="middle" className={`sl-chart-tick${i === selIdx ? " sl-chart-tick-sel" : ""}`}>
              {yearText(yr)}
            </text>
          ) : null;
        })}
        {paths.map(({ l, d }) => (
          <path key={l.id} d={d} fill="none" stroke={l.color} strokeWidth={2.25} strokeDasharray={l.dashed ? "5 4" : undefined} aria-hidden="true" />
        ))}
        {years.map((yr, i) => {
          const pending = pendingYears.includes(yr);
          const x0 = i === 0 ? PAD.l - slot / 2 : x(i) - slot / 2;
          return (
            <a
              key={yr}
              href={hrefFor(yr)}
              ref={(el) => {
                pointRefs.current[i] = el;
              }}
              tabIndex={i === tabIdx ? 0 : -1}
              aria-label={label(i)}
              className="sl-chart-pt"
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                navigate(hrefFor(yr));
              }}
              onKeyDown={(e) => onKey(e, i)}
              onFocus={() => {
                setFocusIdx(i);
                setActive(i);
              }}
              onBlur={() => setActive((a) => (a === i ? null : a))}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive((a) => (a === i ? null : a))}
            >
              <rect x={Math.max(PAD.l - slot / 2, x0)} y={PAD.t} width={Math.max(8, slot)} height={H - PAD.t - PAD.b} className="sl-chart-hit" />
              {active === i ? <line x1={x(i)} x2={x(i)} y1={PAD.t} y2={H - PAD.b} className="sl-chart-hover" /> : null}
              {lines.map((l) =>
                l.values[i] != null ? (
                  <circle
                    key={l.id}
                    cx={x(i)}
                    cy={y(l.values[i]!)}
                    r={active === i || i === selIdx ? 5 : 3.2}
                    fill={pending ? "var(--surface)" : l.color}
                    stroke={l.color}
                    strokeWidth={pending ? 2 : 1}
                  />
                ) : null,
              )}
              <rect x={x(i) - 9} y={PAD.t} width={18} height={H - PAD.t - PAD.b} className="sl-chart-focus" rx={4} />
            </a>
          );
        })}
      </svg>
      {tip != null ? (
        <div className="sl-chart-tip" style={{ left: tipLeft }} aria-hidden="true">
          <strong>
            {years[tip]}
            {pendingYears.includes(years[tip]) ? " (unofficial)" : ""}
          </strong>
          {lines.map((l) => (
            <span key={l.id}>
              <i style={{ background: l.color }} /> {l.label}: {l.values[tip] != null ? format(l.values[tip]!) : "—"}
            </span>
          ))}
        </div>
      ) : null}
      <figcaption className="sl-chart-legend">
        {lines.map((l) => (
          <span key={l.id}>
            <i className={l.dashed ? "sl-dash" : undefined} style={{ background: l.dashed ? undefined : l.color, borderColor: l.color }} aria-hidden="true" />
            {l.label}
          </span>
        ))}
        <span className="sl-muted">Select a point to open that year below.</span>
      </figcaption>
    </figure>
  );
}
