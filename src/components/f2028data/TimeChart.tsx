// A small time-series line chart (days on x) for the 2028 data pages: lines, optional poll dots, a reference line,
// and a cursor that follows the pointer or the arrow keys. The values under the cursor are written out above the plot
// (not in a floating tooltip), so they never cover the lines and screen readers get them as text.
import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useWidth } from "../../lib/useWidth";
import { DAY_MS, monthLabel } from "../../lib/f2028data/days";
import { fmtDate } from "../../lib/format";
import type { DatumRef } from "../../lib/links";
import { DrillLink } from "../DrillLink";

export type TPoint = { t: number; v: number | null };
export type TSeries = { key: string; label: string; color: string; points: TPoint[]; dashed?: boolean; width?: number; /** Hide from the readout. */ quiet?: boolean; /** Where the name links (a 2028 candidate page, a party page). */ to?: DatumRef };
export type TDot = { t: number; v: number; color?: string };

type Props = {
  series: TSeries[];
  dots?: TDot[];
  height?: number;
  /** Axis tick text. */
  yFmt: (v: number) => string;
  /** Readout text for a value (defaults to yFmt). */
  vFmt?: (v: number) => string;
  yDomain?: [number, number];
  /** Horizontal reference line (e.g. 0 for net approval, 0.5 for a chance). */
  refLine?: { v: number; label?: string } | null;
  xDomain?: [number, number];
  /** Accessible name of the chart. */
  label: string;
  /** Plain-language summary read before the keyboard help. */
  summary?: string;
  /** Largest gap (days) between a series' points that still reads as "the value on this day". */
  holdDays?: number;
  /** Extra content for the readout at a cursor day (e.g. polls that ended that day). */
  extra?: (t: number) => ReactNode;
};

const M = { l: 44, r: 14, t: 10, b: 26 };

function niceStep(span: number, n: number): number {
  const rough = span / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(rough || 1));
  const norm = rough / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
}

function valueAt(s: TSeries, t: number, hold: number): number | null {
  let lo = 0, hi = s.points.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.points[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (ans < 0) return null;
  const p = s.points[ans];
  return t - p.t <= hold ? p.v : null;
}

export function TimeChart({ series, dots, height = 260, yFmt, vFmt, yDomain, refLine, xDomain, label, summary, holdDays = 0, extra }: Props) {
  const [wrapRef, width] = useWidth<HTMLDivElement>(640);
  const [cursor, setCursor] = useState<number | null>(null);
  const [kbd, setKbd] = useState(false);
  const helpId = useId();
  const fmtV = vFmt ?? yFmt;

  const geom = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of series)
      for (const p of s.points) {
        if (p.t < x0) x0 = p.t;
        if (p.t > x1) x1 = p.t;
      }
    for (const d of dots ?? []) {
      if (d.t < x0) x0 = d.t;
      if (d.t > x1) x1 = d.t;
    }
    if (xDomain) [x0, x1] = xDomain;
    if (!Number.isFinite(x0) || !Number.isFinite(x1)) return null;
    if (x1 <= x0) x1 = x0 + 1;
    const inX = (t: number) => t >= x0 && t <= x1;
    for (const s of series)
      for (const p of s.points)
        if (p.v != null && inX(p.t)) {
          if (p.v < y0) y0 = p.v;
          if (p.v > y1) y1 = p.v;
        }
    for (const d of dots ?? [])
      if (inX(d.t)) {
        if (d.v < y0) y0 = d.v;
        if (d.v > y1) y1 = d.v;
      }
    if (refLine) {
      y0 = Math.min(y0, refLine.v);
      y1 = Math.max(y1, refLine.v);
    }
    if (yDomain) [y0, y1] = yDomain;
    if (!Number.isFinite(y0) || !Number.isFinite(y1)) [y0, y1] = [0, 1];
    if (y1 - y0 < 1e-9) [y0, y1] = [y0 - 1, y1 + 1];
    const plotH = height - M.t - M.b;
    const step = niceStep(y1 - y0, plotH < 180 ? 3 : 5);
    if (!yDomain) {
      y0 = Math.floor(y0 / step) * step;
      y1 = Math.ceil(y1 / step) * step;
    }
    const yt: number[] = [];
    for (let v = Math.ceil(y0 / step - 1e-9) * step; v <= y1 + 1e-9; v += step) yt.push(Math.round(v * 1e6) / 1e6);
    const plotW = Math.max(60, width - M.l - M.r);
    const sx = (t: number) => M.l + ((t - x0) / (x1 - x0)) * plotW;
    const sy = (v: number) => M.t + (1 - (v - y0) / (y1 - y0)) * plotH;
    // Month ticks, every k months so labels keep about 64px apart.
    const startD = new Date(x0 * DAY_MS), endD = new Date(x1 * DAY_MS);
    const m0 = startD.getUTCFullYear() * 12 + startD.getUTCMonth() + 1;
    const m1 = endD.getUTCFullYear() * 12 + endD.getUTCMonth();
    const pxPerMonth = (plotW / Math.max(1, x1 - x0)) * 30.4;
    const k = [1, 2, 3, 4, 6, 12, 24, 48].find((s) => s * pxPerMonth >= 64) ?? 48;
    const xt: { t: number; text: string }[] = [];
    for (let m = m0; m <= m1; m++) {
      if (m % k !== 0) continue;
      const y = Math.floor(m / 12), mo = m % 12;
      const t = Date.UTC(y, mo, 1) / DAY_MS;
      xt.push({ t, text: k >= 12 || mo === 0 ? String(y) : monthLabel(t, true).split(" ")[0] });
    }
    // Cursor stops: every day any series has a point.
    const stops = [...new Set(series.flatMap((s) => s.points.filter((p) => inX(p.t)).map((p) => p.t)))].sort((a, b) => a - b);
    return { x0, x1, y0, y1, sx, sy, yt, xt, plotW, plotH, stops };
  }, [series, dots, xDomain, yDomain, refLine, height, width]);

  if (!geom) return <p className="f2d-quiet">No data to draw.</p>;
  const { sx, sy, yt, xt, stops, plotH } = geom;
  const cur = cursor != null && stops.length ? cursor : null;
  const shown = cur ?? (stops.length ? stops[stops.length - 1] : null);

  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    let prevT = -Infinity;
    for (const p of s.points) {
      if (p.t < geom.x0 || p.t > geom.x1) continue;
      if (p.v == null) {
        pen = false;
        continue;
      }
      if (pen && holdDays > 0 && p.t - prevT > holdDays) pen = false;
      d += `${pen ? "L" : "M"}${sx(p.t).toFixed(1)},${sy(p.v).toFixed(1)}`;
      pen = true;
      prevT = p.t;
    }
    return { s, d };
  });

  const nearest = (t: number) => {
    let lo = 0, hi = stops.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (stops[mid] <= t) lo = mid;
      else hi = mid;
    }
    return Math.abs(stops[lo] - t) <= Math.abs(stops[hi] - t) ? stops[lo] : stops[hi];
  };

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!stops.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * width;
    const t = geom.x0 + ((x - M.l) / geom.plotW) * (geom.x1 - geom.x0);
    setKbd(false);
    setCursor(nearest(t));
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!stops.length || e.altKey || e.ctrlKey || e.metaKey) return;
    const i = shown == null ? stops.length - 1 : Math.max(0, stops.indexOf(nearest(shown)));
    const big = Math.max(1, Math.round(stops.length / 12));
    let j: number | null = null;
    if (e.key === "ArrowLeft") j = i - (e.shiftKey ? big : 1);
    else if (e.key === "ArrowRight") j = i + (e.shiftKey ? big : 1);
    else if (e.key === "PageUp") j = i - big;
    else if (e.key === "PageDown") j = i + big;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = stops.length - 1;
    else if (e.key === "Escape") {
      setCursor(null);
      return;
    }
    if (j == null) return;
    e.preventDefault();
    setKbd(true);
    setCursor(stops[Math.max(0, Math.min(stops.length - 1, j))]);
  };

  const readRows = shown == null ? [] : series.filter((s) => !s.quiet).map((s) => ({ s, v: valueAt(s, shown, holdDays) }));

  return (
    <div className="f2d-chart">
      <div className="f2d-readout" aria-live={kbd ? "polite" : "off"} aria-atomic="true">
        {shown != null ? (
          <>
            <span className="f2d-readout-date">{cur == null ? `Latest, ${fmtDate(new Date(shown * DAY_MS).toISOString().slice(0, 10))}` : fmtDate(new Date(shown * DAY_MS).toISOString().slice(0, 10))}</span>
            {readRows.map(({ s, v }) => (
              <span key={s.key} className="f2d-readout-item">
                <i className={`f2d-swatch${s.dashed ? " is-dashed" : ""}`} style={{ color: s.color }} aria-hidden="true" />
                {s.to ? <DrillLink to={s.to}>{s.label}</DrillLink> : s.label}: <strong>{v == null ? "—" : fmtV(v)}</strong>
              </span>
            ))}
            {extra ? extra(shown) : null}
          </>
        ) : null}
      </div>
      <div
        ref={wrapRef}
        className="f2d-plot"
        role="group"
        aria-label={label}
        aria-describedby={helpId}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setKbd(false)}
      >
        <span id={helpId} className="sr-only">
          {summary ? `${summary} ` : ""}Use the left and right arrow keys to move through the dates; the values are read out above the chart. Shift with an arrow key, or Page Up and Page Down, moves further; Home and End go to the first and last date.
        </span>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" onPointerMove={onMove} onPointerLeave={() => setCursor(null)} className="f2d-svg">
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line x1={M.l} x2={width - M.r} y1={sy(v)} y2={sy(v)} className="f2d-gridline" />
              <text x={M.l - 6} y={sy(v)} dy="0.32em" textAnchor="end" className="f2d-axis-text">
                {yFmt(v)}
              </text>
            </g>
          ))}
          {xt.map((x) => (
            <g key={`x${x.t}`}>
              <line x1={sx(x.t)} x2={sx(x.t)} y1={M.t + plotH} y2={M.t + plotH + 4} className="f2d-axisline" />
              <text x={sx(x.t)} y={M.t + plotH + 17} textAnchor="middle" className="f2d-axis-text">
                {x.text}
              </text>
            </g>
          ))}
          <line x1={M.l} x2={width - M.r} y1={M.t + plotH} y2={M.t + plotH} className="f2d-axisline" />
          {refLine ? (
            <g>
              <line x1={M.l} x2={width - M.r} y1={sy(refLine.v)} y2={sy(refLine.v)} className="f2d-refline" />
              {refLine.label ? (
                <text x={width - M.r} y={sy(refLine.v) - 5} textAnchor="end" className="f2d-axis-text">
                  {refLine.label}
                </text>
              ) : null}
            </g>
          ) : null}
          {(dots ?? []).map((d, i) =>
            d.t >= geom.x0 && d.t <= geom.x1 ? <circle key={i} cx={sx(d.t)} cy={sy(d.v)} r={2.6} className="f2d-dot" style={{ fill: d.color ?? "var(--ink-2)" }} /> : null,
          )}
          {paths.map(({ s, d }) => (
            <path key={s.key} d={d} fill="none" stroke={s.color} strokeWidth={s.width ?? 2.25} strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {cur != null ? (
            <g>
              <line x1={sx(cur)} x2={sx(cur)} y1={M.t} y2={M.t + plotH} className="f2d-cursor" />
              {readRows.map(({ s, v }) => (v == null ? null : <circle key={s.key} cx={sx(cur)} cy={sy(v)} r={4} fill={s.color} className="f2d-cursor-dot" />))}
            </g>
          ) : null}
        </svg>
      </div>
    </div>
  );
}

/** A legend under a chart; items may hold links. */
export function Legend({ items }: { items: { key: string; color: string; label: ReactNode; dashed?: boolean; dot?: boolean }[] }) {
  return (
    <ul className="f2d-legend">
      {items.map((it) => (
        <li key={it.key}>
          <i className={`f2d-swatch${it.dashed ? " is-dashed" : ""}${it.dot ? " is-dot" : ""}`} style={{ color: it.color }} aria-hidden="true" />
          {it.label}
        </li>
      ))}
    </ul>
  );
}
