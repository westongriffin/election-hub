// A small date-axis chart: lines (optionally dashed per stretch), shaded bands, reference lines and dots. Every dot is a
// link (or a focusable item) reached with the shared chart keyboard layer: Tab to the chart, Left/Right between dates,
// Up/Down between dots on the same date, Enter to open. Hovering the plot shows the line values for that day.
import { useId, useMemo, useState, type ReactNode } from "react";
import type { DatumRef } from "../../lib/links";
import { useWidth } from "../../lib/useWidth";
import { ChartMark, useChartNav, type MarkCell } from "../chart/nav";
import { opensText } from "../chart/refs";
import { DAY_MS } from "../../lib/f2028-trends/trend";
import "../../styles/charts.css";
import "../../styles/f2028-trends.css";

export type TimePoint = { day: number; v: number | null; /** Draw the stretch ending at this point dashed. */ alt?: boolean };
export type TimeSeries = { key: string; label: string; color: string; points: TimePoint[]; width?: number };
export type TimeBand = { key: string; color: string; points: { day: number; lo: number; hi: number }[] };
export type TimeDot = {
  key: string;
  day: number;
  v: number;
  color: string;
  hollow?: boolean;
  /** Smaller and fainter (e.g. polls no longer counted). */
  faint?: boolean;
  /** Drawn only while hovered or focused (dense series: the line carries the shape; the mark stays a link). */
  quiet?: boolean;
  to?: DatumRef | null;
  /** What following the link opens, for the tooltip ("Opens this poll release."). */
  dest?: string;
  /** Accessible name: every fact the tooltip shows, in a sentence. */
  label: string;
  tip: ReactNode;
};
export type RefLine = { v: number; label?: string; strong?: boolean };
export type YAxis = { min: number; max: number; ticks: number[]; format: (v: number) => string };

type Props = {
  /** Accessible name of the chart. */
  title: string;
  series: TimeSeries[];
  bands?: TimeBand[];
  dots?: TimeDot[];
  y: YAxis;
  refLines?: RefLine[];
  /** Vertical markers (e.g. a change of method). */
  markers?: { day: number; label: string }[];
  /** Shade above / below a value (margin charts: D side above 0, R side below). */
  sides?: { at: number; above: string; below: string };
  height?: number;
  /** What the hover line shows for a day (aria-hidden; the data table has the same numbers). */
  readout?: (day: number) => ReactNode;
  /** Keyboard help, read with the chart. */
  help?: string;
  /** Override the x range (day numbers). */
  xDomain?: [number, number];
};

const PAD = { l: 52, r: 14, t: 14, b: 28 };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Month ticks for a day range: every 1, 2, 3, 6 or 12 months so labels keep about 64px apart. */
function monthTicks(d0: number, d1: number, plotW: number): { day: number; label: string }[] {
  const a = new Date(d0 * DAY_MS);
  const b = new Date(d1 * DAY_MS);
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
  const fit = Math.max(1, Math.floor(plotW / 64));
  const step = [1, 2, 3, 6, 12].find((s) => months / s <= fit) ?? 12;
  const out: { day: number; label: string }[] = [];
  let y = a.getUTCFullYear();
  let m = a.getUTCMonth() + 1; // first whole month after the start
  for (;;) {
    if (m > 11) {
      y += Math.floor(m / 12);
      m %= 12;
    }
    const day = Date.UTC(y, m, 1) / DAY_MS;
    if (day > d1) break;
    if (m % step === 0) out.push({ day, label: m === 0 ? String(y) : MONTHS[m] });
    m += 1;
  }
  // Name the year at least once.
  if (out.length && !out.some((t) => /^\d{4}$/.test(t.label))) {
    const t = out[0];
    const dt = new Date(t.day * DAY_MS);
    t.label = `${t.label} ${dt.getUTCFullYear()}`;
  }
  return out;
}

export function TimeChart({ title, series, bands = [], dots = [], y, refLines = [], markers = [], sides, height = 280, readout, help, xDomain }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>(640);
  const helpId = useId();
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  const [d0, d1] = useMemo<[number, number]>(() => {
    if (xDomain) return xDomain;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) for (const p of s.points) if (p.v != null) (lo = Math.min(lo, p.day)), (hi = Math.max(hi, p.day));
    for (const d of dots) (lo = Math.min(lo, d.day)), (hi = Math.max(hi, d.day));
    for (const b of bands) for (const p of b.points) (lo = Math.min(lo, p.day)), (hi = Math.max(hi, p.day));
    if (!Number.isFinite(lo)) return [0, 1];
    return lo === hi ? [lo - 7, hi + 7] : [lo, hi];
  }, [series, dots, bands, xDomain]);

  const H = height;
  const plotW = Math.max(60, W - PAD.l - PAD.r);
  const x = (d: number) => PAD.l + ((d - d0) / Math.max(1, d1 - d0)) * plotW;
  const yy = (v: number) => PAD.t + (1 - (v - y.min) / Math.max(1e-9, y.max - y.min)) * (H - PAD.t - PAD.b);
  const clampY = (v: number) => yy(Math.min(y.max, Math.max(y.min, v)));
  const base = H - PAD.b;

  // Marks: column = a date that has dots, row = the dot's index there (ascending value, so ArrowUp goes higher).
  const cols = useMemo(() => {
    const byDay = new Map<number, number[]>();
    dots.forEach((d, i) => byDay.set(d.day, [...(byDay.get(d.day) ?? []), i]));
    return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, idx]) => ({ day, idx: idx.sort((a, b) => dots[a].v - dots[b].v) }));
  }, [dots]);
  const rowsAt = (c: number) => (cols[c] ? cols[c].idx.map((_, r) => r) : []);
  const dotAt = (cell: MarkCell) => {
    const col = cols[cell.c];
    return col && col.idx[cell.r] != null ? dots[col.idx[cell.r]] : null;
  };
  const nav = useChartNav({
    cols: cols.length,
    rowsAt,
    tip: (cell) => {
      const d = dotAt(cell);
      if (!d) return null;
      return (
        <>
          {d.tip}
          {d.to ? <div className="ch-tip-dest">{d.dest ?? opensText(d.to)}</div> : null}
        </>
      );
    },
  });

  const hotDot = nav.hot ? dotAt(nav.hot) : null;
  const crossDay = hotDot ? hotDot.day : hoverDay;

  const paths = series.map((s) => {
    const segs: { d: string; alt: boolean }[] = [];
    let prev: TimePoint | null = null;
    for (const p of s.points) {
      if (p.v == null) {
        prev = null;
        continue;
      }
      const alt = !!p.alt;
      const pt = `${x(p.day).toFixed(1)},${clampY(p.v).toFixed(1)}`;
      const last = segs[segs.length - 1];
      if (prev && last && last.alt === alt) last.d += `L${pt}`;
      else if (prev && prev.v != null) segs.push({ d: `M${x(prev.day).toFixed(1)},${clampY(prev.v).toFixed(1)}L${pt}`, alt });
      else segs.push({ d: `M${pt}`, alt });
      prev = p;
    }
    return { s, segs };
  });

  const bandPaths = bands.map((b) => {
    const pts = b.points.filter((p) => Number.isFinite(p.lo) && Number.isFinite(p.hi));
    if (!pts.length) return { b, d: "" };
    const top = pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${clampY(p.hi).toFixed(1)}`).join("");
    const bottom = [...pts].reverse().map((p) => `L${x(p.day).toFixed(1)},${clampY(p.lo).toFixed(1)}`).join("");
    return { b, d: `${top}${bottom}Z` };
  });

  const ticks = monthTicks(d0, d1, plotW);
  const dayFromX = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    const d = Math.round(d0 + ((px - PAD.l) / plotW) * (d1 - d0));
    return Math.min(d1, Math.max(d0, d));
  };
  const r = W < 480 ? 3.5 : 4.5;

  return (
    <div ref={wrapRef} className="ch ft-chart">
      <div ref={nav.rootRef} className="ch-plot">
        <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title} aria-describedby={helpId}>
          {sides ? (
            <g aria-hidden="true">
              <rect x={PAD.l} y={PAD.t} width={plotW} height={Math.max(0, clampY(sides.at) - PAD.t)} className="ft-side" style={{ fill: sides.above }} />
              <rect x={PAD.l} y={clampY(sides.at)} width={plotW} height={Math.max(0, base - clampY(sides.at))} className="ft-side" style={{ fill: sides.below }} />
            </g>
          ) : null}
          {y.ticks.map((t) => (
            <g key={t} aria-hidden="true">
              <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={yy(t)} y2={yy(t)} />
              <text x={PAD.l - 6} y={yy(t) + 4} textAnchor="end">
                {y.format(t)}
              </text>
            </g>
          ))}
          {refLines.map((l) => (
            <g key={`r${l.v}`} aria-hidden="true">
              <line className={`ft-ref${l.strong ? " is-strong" : ""}`} x1={PAD.l} x2={W - PAD.r} y1={yy(l.v)} y2={yy(l.v)} />
              {l.label ? (
                <text className="ft-ref-label" x={PAD.l + 6} y={yy(l.v) - 5}>
                  {l.label}
                </text>
              ) : null}
            </g>
          ))}
          <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} aria-hidden="true" />
          {ticks.map((t) => (
            <g key={t.day} aria-hidden="true">
              <line className="axis" x1={x(t.day)} x2={x(t.day)} y1={base} y2={base + 4} />
              <text x={x(t.day)} y={H - 9} textAnchor="middle" className={/^\d{4}$|\d{4}$/.test(t.label) ? "ft-year" : undefined}>
                {t.label}
              </text>
            </g>
          ))}
          {markers.map((m) => (
            <g key={`m${m.day}`} aria-hidden="true">
              <line className="ft-marker" x1={x(m.day)} x2={x(m.day)} y1={PAD.t} y2={base} />
              {/* Past the plot's middle the label goes to the left of the line, so it never runs off a narrow chart. */}
              <text className="ft-ref-label" x={x(m.day) > PAD.l + plotW / 2 ? x(m.day) - 4 : x(m.day) + 4} y={PAD.t + 10} textAnchor={x(m.day) > PAD.l + plotW / 2 ? "end" : "start"}>
                {m.label}
              </text>
            </g>
          ))}
          {bandPaths.map(({ b, d }) => (d ? <path key={b.key} d={d} className="ft-band" style={{ fill: b.color }} aria-hidden="true" /> : null))}

          {/* Hover layer under the dots: the line values for the day under the pointer. */}
          <rect
            className="hit"
            x={PAD.l}
            y={PAD.t}
            width={plotW}
            height={Math.max(0, base - PAD.t)}
            aria-hidden="true"
            onPointerMove={(e) => {
              if (e.pointerType === "touch" && e.buttons === 0) return;
              const svg = e.currentTarget.ownerSVGElement;
              if (svg) setHoverDay(dayFromX(e.clientX, svg.getBoundingClientRect()));
            }}
            onPointerDown={(e) => {
              const svg = e.currentTarget.ownerSVGElement;
              if (svg) setHoverDay(dayFromX(e.clientX, svg.getBoundingClientRect()));
            }}
            onPointerLeave={() => setHoverDay(null)}
          />

          {paths.map(({ s, segs }) =>
            segs.map((g, i) => (
              <path key={`${s.key}-${i}`} className={`series${g.alt ? " dashed" : ""}`} d={g.d} style={{ stroke: s.color, strokeWidth: s.width ?? 2.25 }} aria-hidden="true" pointerEvents="none" />
            )),
          )}

          {crossDay != null && crossDay >= d0 && crossDay <= d1 ? (
            <g aria-hidden="true" pointerEvents="none">
              <line className="crosshair" x1={x(crossDay)} x2={x(crossDay)} y1={PAD.t} y2={base} />
              {series.map((s) => {
                const p = s.points.find((q) => q.day === crossDay);
                return p && p.v != null ? <circle key={s.key} cx={x(crossDay)} cy={clampY(p.v)} r={3.5} className="ft-cross-dot" style={{ fill: s.color }} /> : null;
              })}
            </g>
          ) : null}

          {cols.map((col, c) =>
            col.idx.map((di, rr) => {
              const d = dots[di];
              const cx = x(d.day);
              const cy = clampY(d.v);
              const shown = !d.quiet || nav.isOn({ c, r: rr });
              return (
                <ChartMark key={d.key} nav={nav} cell={{ c, r: rr }} to={d.to ?? null} label={d.label}>
                  <circle className="hit" cx={cx} cy={cy} r={W < 480 ? 9 : 8} />
                  <circle
                    className={`ft-dot${d.hollow ? " is-hollow" : ""}${d.faint ? " is-faint" : ""}`}
                    cx={cx}
                    cy={cy}
                    r={shown ? (d.faint ? r - 1 : r) : 0}
                    style={d.hollow ? { stroke: d.color } : { fill: d.color }}
                  />
                  <circle className="ch-ring-o" cx={cx} cy={cy} r={8} />
                  <circle className="ch-ring" cx={cx} cy={cy} r={8} />
                </ChartMark>
              );
            }),
          )}
        </svg>
        {readout && crossDay != null ? (
          <div className="ft-readout" aria-hidden="true">
            {readout(crossDay)}
          </div>
        ) : null}
        <p id={helpId} className="sr-only">
          {help ??
            "Chart with links. Press Tab to reach it, then Left and Right arrows move between dates, Up and Down between marks on the same date, Home and End jump to the first and last, and Enter opens the page behind a mark. The data table below has every number."}
        </p>
        {nav.layer}
      </div>
    </div>
  );
}

/** Symmetric margin axis ("D +10", "Even", "R +10") wide enough for every value, in steps of 5 or 10 points. */
export function marginAxis(values: number[], minHalf = 5): YAxis {
  const m = Math.max(minHalf, ...values.filter(Number.isFinite).map((v) => Math.abs(v)));
  const step = m > 24 ? 10 : 5;
  const half = Math.ceil((m + 0.5) / step) * step;
  const ticks: number[] = [];
  for (let t = -half; t <= half; t += step) ticks.push(t);
  return { min: -half, max: half, ticks, format: (t) => (t === 0 ? "Even" : `${t > 0 ? "D" : "R"} +${Math.abs(t)}`) };
}

/** Axis from 0 (or lo) to a round top for shares and percentages. */
export function shareAxis(values: number[], unit = "%", lo = 0): YAxis {
  const m = Math.max(10, ...values.filter(Number.isFinite));
  const step = m > 60 ? 20 : m > 30 ? 10 : 5;
  const top = Math.ceil((m + 1) / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= top; t += step) ticks.push(t);
  return { min: lo, max: top, ticks, format: (t) => `${t}${unit}` };
}
