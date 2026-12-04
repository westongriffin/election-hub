import { useId, useMemo, useState } from "react";
import type { DatumRef } from "../lib/links";
import { fmtCompact, fmtInt } from "../lib/format";
import { useWidth } from "../lib/useWidth";
import { DrillLink } from "./DrillLink";
import { ChartHelp, ChartMark, useChartNav, type MarkCell } from "./chart/nav";
import { ChartDataTable, ChartSources } from "./chart/ChartFrame";
import { opensText, seriesRef, seriesSection } from "./chart/refs";
import { PARTIAL_YEARS_DEFAULT, niceTicks, yearLabels, yearText } from "./chart/scale";
import "../styles/charts.css";

export type Series = {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  values: (number | null)[]; // aligned to `years`
  format?: (v: number) => string;
  /** The page behind this series (its points and legend entry link there). */
  ref?: DatumRef | null;
};

type Props = {
  years: number[];
  series: Series[];
  /** The selected cycle (crosshair, and where keyboard focus starts). */
  highlightYear?: number;
  /** Mouse convenience: clicking a year column (not a point) picks that cycle. Points are links. */
  onPickYear?: (year: number) => void;
  height?: number;
  yFormat?: (v: number) => string;
  /** What the numbers count, shown above the chart and in the tooltip (e.g. "People"). */
  unit?: string;
  /** The page behind one point (default: the series' `ref`, else the state's registration/turnout page, see `state`). */
  pointRef?: (s: Series, year: number) => DatumRef | null;
  /**
   * State code (or null / "US" for the nation). When set, series without a `ref` link to the series pages: ids starting
   * "reg" to #/state/XX/registration, the rest (voters, VEP, VAP) to #/state/XX/turnout.
   */
  state?: string | null;
  /** Accessible name of the chart. */
  title?: string;
  /** Cycles with an unofficial, partial count (default: 2026). */
  partialYears?: readonly number[];
  /** Source ids for the source line under the chart. */
  sources?: string[];
};

const PAD = { l: 50, r: 14, t: 12, b: 30 };

export function LineChart({ years, series, highlightYear, onPickYear, height = 260, yFormat = fmtCompact, unit, pointRef, state, title, partialYears = PARTIAL_YEARS_DEFAULT, sources }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const helpId = useId();
  const patId = useId().replace(/:/g, "");
  const visible = series.filter((s) => !hidden.has(s.id));

  const kindOf = (s: Series) => (/^reg/i.test(s.id) ? "registration" : "turnout") as "registration" | "turnout";
  const refOf = (s: Series): DatumRef | null => s.ref ?? (state !== undefined ? seriesRef(state, kindOf(s)) : null);
  // A point opens its own year on the series page (a series' fixed ref gains the year when it is a series ref).
  const toPoint = (s: Series, y: number): DatumRef | null => {
    if (pointRef) return pointRef(s, y);
    if (s.ref) return s.ref.kind === "series" && s.ref.year == null ? { ...s.ref, year: y } : s.ref;
    return state !== undefined ? seriesRef(state, kindOf(s), y, seriesSection(s.id)) : null;
  };
  const fmt = (s: Series, v: number | null | undefined) => (v == null ? "—" : (s.format ?? fmtInt)(v));

  const max = useMemo(() => {
    let m = 0;
    for (const s of visible) for (const v of s.values) if (v != null && v > m) m = v;
    return m;
  }, [visible]);
  const ticks = niceTicks(max);
  const yMax = ticks[ticks.length - 1] || 1;
  const H = height;
  const plotW = Math.max(40, W - PAD.l - PAD.r);
  const step = years.length > 1 ? plotW / (years.length - 1) : plotW;
  const x = (i: number) => PAD.l + (years.length > 1 ? i * step : plotW / 2);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const base = y(0);
    const hiIdx = highlightYear != null ? years.indexOf(highlightYear) : -1;
  const labels = yearLabels(years.length, step, hiIdx);
  const partialIdx = years.map((yr, i) => (partialYears.includes(yr) && visible.some((s) => s.values[i] != null) ? i : -1)).filter((i) => i >= 0);

  // Marks: column = year, row = index in `series`; ArrowUp walks to the next higher value in the column.
  const rowsAt = (c: number) =>
    series
      .map((s, r) => ({ s, r, v: s.values[c] }))
      .filter((o) => !hidden.has(o.s.id) && o.v != null)
      .sort((a, b) => a.v! - b.v!)
      .map((o) => o.r);

  const nav = useChartNav({ cols: years.length, rowsAt, startCol: hiIdx >= 0 ? hiIdx : null, tip: (cell) => tipBody(cell) });

  function tipBody({ c, r }: MarkCell) {
    const yr = years[c];
    if (yr == null) return null;
    const focus = r >= 0 ? series[r] : null;
    const dest = focus ? toPoint(focus, yr) : null;
    return (
      <>
        <div className="t-head">
          {yr}
          {partialYears.includes(yr) ? <span className="ch-badge">partial, unofficial</span> : null}
        </div>
        {visible.map((s) => (
          <div key={s.id} className={`t-row${focus?.id === s.id ? " is-focus" : ""}`}>
            <span className="k">
              <span className={`key${s.dashed ? " dashed" : ""}`} style={{ background: s.color }} />
              {s.label}
            </span>
            <strong>{fmt(s, s.values[c])}</strong>
          </div>
        ))}
        {unit ? <div className="ch-tip-note">{unit}</div> : null}
        {dest ? <div className="ch-tip-dest">{opensText(dest)}</div> : null}
      </>
    );
  }

  const paths = visible.map((s) => {
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return { s, d };
  });

  if (!series.length || !years.length) return <p className="empty">No numbers to chart for these cycles.</p>;
  const hot = nav.hot;
  const crossIdx = hot ? hot.c : hiIdx;

  return (
    <div ref={wrapRef} className="ch">
      {unit ? <p className="ch-axis-note">{unit}</p> : null}
      <div ref={nav.rootRef} className="ch-plot">
        <svg
          className="chart"
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={title ?? `${series.map((s) => s.label).join(", ")}, ${years[0]} to ${years[years.length - 1]}`}
          aria-describedby={helpId}
        >
          <defs>
            <pattern id={`${patId}-hatch`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: "var(--grid)", strokeWidth: 2 }} />
            </pattern>
          </defs>
          {partialIdx.map((i) => (
            <g key={`p${i}`} aria-hidden="true">
              <rect x={x(i) - Math.min(step, 40) / 2} y={PAD.t} width={Math.min(step, 40)} height={base - PAD.t} style={{ fill: `url(#${patId}-hatch)` }} />
            </g>
          ))}
          {ticks.map((t) => (
            <g key={t} aria-hidden="true">
              <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
              <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end">
                {yFormat(t)}
              </text>
            </g>
          ))}
          <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} aria-hidden="true" />
          {years.map((yr, i) =>
            labels.show(i) ? (
              <text key={yr} x={x(i)} y={H - 12} textAnchor="middle" className={i === hiIdx ? "ch-year is-selected" : "ch-year"} aria-hidden="true">
                {yearText(yr, labels.short)}
                {partialIdx.includes(i) ? "*" : ""}
              </text>
            ) : null,
          )}
          {hiIdx >= 0 ? <line className="ch-year-mark" x1={x(hiIdx) - 12} x2={x(hiIdx) + 12} y1={H - 6} y2={H - 6} aria-hidden="true" /> : null}
          {crossIdx >= 0 ? <line className={`crosshair${hot ? "" : " ch-crosshair-selected"}`} x1={x(crossIdx)} x2={x(crossIdx)} y1={PAD.t} y2={base} aria-hidden="true" /> : null}

          {/* Year columns: hover shows the cycle; a click picks it (mouse convenience, the points are the links). */}
          {years.map((yr, i) => (
            <rect
              key={`h${yr}`}
              className="hit"
              x={x(i) - step / 2}
              y={PAD.t}
              width={step}
              height={base - PAD.t}
              style={{ cursor: onPickYear ? "pointer" : "default" }}
              aria-hidden="true"
              {...nav.pointerProps({ c: i, r: -1 }, onPickYear ? () => onPickYear(yr) : undefined)}
            />
          ))}

          {paths.map(({ s, d }) => (
            <path key={s.id} className={`series${s.dashed ? " dashed" : ""}`} d={d} style={{ stroke: s.color }} aria-hidden="true" />
          ))}

          {series.map((s, r) => {
            if (hidden.has(s.id)) return null;
            let lastI = -1;
            s.values.forEach((v, i) => {
              if (v != null) lastI = i;
            });
            return (
              <g key={s.id}>
                {s.values.map((v, i) => {
                  if (v == null) return null;
                  const to = toPoint(s, years[i]);
                  const on = (hot && hot.c === i) || (!hot && i === hiIdx) || i === lastI;
                  return (
                    <ChartMark
                      key={i}
                      nav={nav}
                      cell={{ c: i, r }}
                      to={to}
                      onActivate={!to && onPickYear ? () => onPickYear(years[i]) : undefined}
                      label={`${s.label}, ${years[i]}${partialYears.includes(years[i]) ? " (partial count)" : ""}: ${fmt(s, v)}. ${to ? opensText(to) : ""}`}
                    >
                      <circle className="hit" cx={x(i)} cy={y(v)} r={Math.max(8, Math.min(14, step / 2))} />
                      <circle className={`dot${s.dashed ? " ch-dot-hollow" : ""}`} cx={x(i)} cy={y(v)} r={on ? 4.5 : 0} style={{ fill: s.dashed ? "var(--surface)" : s.color, stroke: s.dashed ? s.color : undefined }} />
                      <circle className="ch-ring-o" cx={x(i)} cy={y(v)} r={8} />
                      <circle className="ch-ring" cx={x(i)} cy={y(v)} r={8} />
                    </ChartMark>
                  );
                })}
              </g>
            );
          })}
        </svg>
        <ChartHelp id={helpId} what="cycles (left and right) and lines (up and down)" />
        {nav.layer}
      </div>

      {series.length > 1 ? (
        <div className="legend ch-legend" role="group" aria-label="Lines: show or hide">
          {series.map((s) => {
            const to = refOf(s);
            return (
              <span key={s.id} className="ch-legend-item">
                <button
                  type="button"
                  aria-pressed={!hidden.has(s.id)}
                  onClick={() =>
                    setHidden((prev) => {
                      const next = new Set(prev);
                      if (next.has(s.id)) next.delete(s.id);
                      else next.add(s.id);
                      return next;
                    })
                  }
                >
                  <span className={`key${s.dashed ? " dashed" : ""}`} style={{ background: s.color }} />
                  {s.label}
                </button>
                {to ? (
                  <DrillLink to={to} className="ch-legend-go" aria-label={`${s.label}: ${opensText(to)}`}>
                    <span aria-hidden="true">→</span>
                  </DrillLink>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}
      {partialIdx.length ? <p className="ch-note">* Shaded column: a partial, unofficial count that is still changing.</p> : null}

      <ChartDataTable
        caption={title ?? series.map((s) => s.label).join(", ")}
        rowHead="Cycle"
        cols={series.map((s) => ({ key: s.id, label: s.label, num: true }))}
        rows={years
          .map((yr, i) => ({ yr, i }))
          .filter(({ i }) => series.some((s) => s.values[i] != null))
          .map(({ yr, i }) => ({
            key: String(yr),
            partial: partialYears.includes(yr),
            selected: yr === highlightYear,
            head: (
              <>
                {yr}
                {partialYears.includes(yr) ? <span className="ch-badge">partial</span> : null}
              </>
            ),
            cells: series.map((s) => {
              const v = s.values[i];
              if (v == null) return "—";
              const to = toPoint(s, yr);
              return to ? (
                <DrillLink key={s.id} to={to}>
                  {fmt(s, v)}
                </DrillLink>
              ) : (
                fmt(s, v)
              );
            }),
          }))}
        foot={unit ? <span>{unit}</span> : undefined}
      />
      {sources?.length ? <ChartSources ids={sources} /> : null}
    </div>
  );
}
