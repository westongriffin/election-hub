import { useMemo, useState } from "react";
import { TipRow, Tooltip, useTooltip } from "./Tooltip";
import { compact, n } from "../lib/data";
import { useWidth } from "../lib/useWidth";

export type Series = {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  values: (number | null)[]; // aligned to `years`
  format?: (v: number) => string;
};

type Props = {
  years: number[];
  series: Series[];
  highlightYear?: number;
  onPickYear?: (year: number) => void;
  height?: number;
  yFormat?: (v: number) => string;
  unit?: string;
};

const PAD = { l: 52, r: 16, t: 14, b: 28 };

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

export function LineChart({ years, series, highlightYear, onPickYear, height = 260, yFormat = compact, unit }: Props) {
  const { tip, show, hide } = useTooltip();
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const visible = series.filter((s) => !hidden.has(s.id));

  const max = useMemo(() => {
    let m = 0;
    for (const s of visible) for (const v of s.values) if (v != null && v > m) m = v;
    return m;
  }, [visible]);
  const ticks = niceTicks(max);
  const yMax = ticks[ticks.length - 1] || 1;
  const H = height;
  const x = (i: number) => PAD.l + (years.length > 1 ? (i / (years.length - 1)) * (W - PAD.l - PAD.r) : 0);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);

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

  const hitW = years.length > 1 ? (W - PAD.l - PAD.r) / (years.length - 1) : W;
  const hi = hoverIdx ?? (highlightYear != null ? years.indexOf(highlightYear) : -1);

  if (!series.length) return <p className="empty">No data.</p>;
  const labelEvery = Math.max(1, Math.ceil((years.length * 44) / (W - PAD.l - PAD.r)));
  return (
    <div ref={wrapRef}>
      <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Line chart">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end">
              {yFormat(t)}
            </text>
          </g>
        ))}
        <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} />
        {years.map((yr, i) =>
          i % labelEvery === 0 ? (
            <text key={yr} x={x(i)} y={H - 8} textAnchor="middle">
              {yr}
            </text>
          ) : null,
        )}
        {hi >= 0 ? <line className="crosshair" x1={x(hi)} x2={x(hi)} y1={PAD.t} y2={H - PAD.b} /> : null}
        {paths.map(({ s, d }) => (
          <path key={s.id} className={`series${s.dashed ? " dashed" : ""}`} d={d} stroke={s.color} />
        ))}
        {visible.map((s) => {
          const last = s.values.map((v, i) => [v, i] as const).filter(([v]) => v != null).pop();
          if (!last) return null;
          const [v, i] = last;
          return (
            <g key={s.id}>
              <circle className="dot" cx={x(i)} cy={y(v!)} r={4} fill={s.color} />
            </g>
          );
        })}
        {hi >= 0
          ? visible.map((s) => {
              const v = s.values[hi];
              if (v == null) return null;
              return <circle key={s.id} className="dot" cx={x(hi)} cy={y(v)} r={5} fill={s.color} />;
            })
          : null}
        {years.map((yr, i) => (
          <rect
            key={yr}
            className="hit"
            x={x(i) - hitW / 2}
            y={PAD.t}
            width={hitW}
            height={H - PAD.t - PAD.b}
            style={{ cursor: onPickYear ? "pointer" : "default" }}
            onPointerMove={(e) => {
              setHoverIdx(i);
              show(
                e,
                <>
                  <div className="t-head">{yr}</div>
                  {visible.map((s) => (
                    <TipRow
                      key={s.id}
                      color={s.color}
                      label={s.label}
                      value={s.values[i] == null ? "—" : (s.format ?? n)(s.values[i]!)}
                    />
                  ))}
                  {unit ? <div className="muted small">{unit}</div> : null}
                </>,
              );
            }}
            onPointerLeave={() => {
              setHoverIdx(null);
              hide();
            }}
            onClick={() => onPickYear?.(yr)}
          />
        ))}
      </svg>
      {series.length > 1 ? (
        <div className="legend" role="group" aria-label="Series">
          {series.map((s) => (
            <button
              key={s.id}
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
              <span className="key" style={{ background: s.color, ...(s.dashed ? { backgroundImage: "repeating-linear-gradient(90deg, transparent 0 3px, var(--surface) 3px 5px)" } : {}) }} />
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
      <Tooltip tip={tip} />
    </div>
  );
}
