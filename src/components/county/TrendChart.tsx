import { hrefFor, type DatumRef } from "../../lib/links";
import { fmtMargin } from "../../lib/format";
import { navigate } from "../../lib/route";
import { useWidth } from "../../lib/useWidth";

export type TrendPoint = {
  year: number;
  county: number | null;
  state: number | null;
  to: DatumRef;
  label: string;
};

/**
 * County margin against the statewide margin over time (D above the line, R below). Each point links to its contest.
 * The table under it carries the same numbers and links, so the chart's points are not separate tab stops.
 */
export function TrendChart({ points, countyName, stateName }: { points: TrendPoint[]; countyName: string; stateName: string }) {
  const [ref, width] = useWidth<HTMLElement>(640);
  const pts = points.filter((p) => p.county != null || p.state != null).sort((a, b) => a.year - b.year);
  if (pts.length < 2) return <figure ref={ref} className="cp-chart" hidden />;
  const W = width,
    H = width < 500 ? 200 : 240,
    L = 46,
    R = 20,
    T = 12,
    B = 24;
  const y0 = pts[0].year,
    y1 = pts[pts.length - 1].year;
  const maxAbs = Math.max(10, ...pts.flatMap((p) => [Math.abs(p.county ?? 0), Math.abs(p.state ?? 0)]));
  const lim = Math.min(100, Math.ceil(maxAbs / 10) * 10);
  const x = (yr: number) => L + ((yr - y0) / Math.max(1, y1 - y0)) * (W - L - R);
  const y = (m: number) => T + ((lim - m) / (2 * lim)) * (H - T - B);
  const line = (k: "county" | "state") =>
    pts
      .filter((p) => p[k] != null)
      .map((p, i) => `${i ? "L" : "M"}${x(p.year).toFixed(1)},${y(p[k]!).toFixed(1)}`)
      .join("");
  const ticks = [-lim, -lim / 2, 0, lim / 2, lim];
  const yearTicks: number[] = [];
  const uniq = [...new Set(pts.map((p) => p.year))];
  for (const yr of uniq) {
    const last = yearTicks[yearTicks.length - 1];
    if (last == null || x(yr) - x(last) >= 52) yearTicks.push(yr);
  }
  const lastYear = uniq[uniq.length - 1];
  if (yearTicks[yearTicks.length - 1] !== lastYear) {
    if (yearTicks.length > 1 && x(lastYear) - x(yearTicks[yearTicks.length - 1]) < 52) yearTicks.pop();
    yearTicks.push(lastYear);
  }
  return (
    <figure className="cp-chart" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" focusable="false">
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "zero" : "ax"} x1={L} x2={W - R} y1={y(t)} y2={y(t)} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end">
              {t === 0 ? "Even" : `${t > 0 ? "D" : "R"} +${Math.abs(t)}`}
            </text>
          </g>
        ))}
        {yearTicks.map((yr) => (
          <text key={yr} x={x(yr)} y={H - 6} textAnchor="middle">
            {yr}
          </text>
        ))}
        <path className="state" d={line("state")} />
        <path className="county" d={line("county")} />
        {pts.map((p) =>
          p.county != null ? (
            <a
              key={`${p.year}-${p.label}`}
              href={hrefFor(p.to)}
              tabIndex={-1}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                navigate(hrefFor(p.to));
              }}
            >
              <circle
                cx={x(p.year)}
                cy={y(p.county)}
                r={5}
                fill={p.county > 0 ? "var(--D)" : p.county < 0 ? "var(--R)" : "var(--O)"}
                stroke="var(--surface)"
                strokeWidth={1.5}
              >
                <title>{`${p.label}: ${countyName} ${fmtMargin(p.county)}${p.state != null ? `, ${stateName} ${fmtMargin(p.state)}` : ""}`}</title>
              </circle>
            </a>
          ) : null,
        )}
      </svg>
      <figcaption className="cp-chart-key">
        <span>
          <i aria-hidden="true" /> {countyName}
        </span>
        <span>
          <i className="st" aria-hidden="true" /> {stateName} statewide
        </span>
        <span className="cm-muted">Margin, D minus R, in points. The table below has every number.</span>
      </figcaption>
    </figure>
  );
}
