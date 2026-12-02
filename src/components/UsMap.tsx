import shapes from "../data/state-paths.json";
import { TipRow, Tooltip, useTooltip } from "./Tooltip";
import { PARTY_META, marginLabel, n, stateName } from "../lib/data";
import type { Party } from "../lib/types";

type Shape = { abbr: string; name: string; d: string; x: number; y: number };
const states = shapes as Shape[];

export type MapStatus = "called" | "leading" | "runoff";
export type MapValue = {
  margin: number | null;
  total: number | null;
  sub?: string;
  /** Race status for the projection paint: called (projected or certified), leading (no call), runoff. */
  status?: MapStatus | null;
  /** Leader or winner name. */
  leader?: string;
  /** Leader's party; non-D/R leaders get the independent / other shades. */
  party?: Party | null;
  /** Paint by the winner's party instead of the vote margin (races decided in a runoff). */
  byWinner?: boolean;
  /** Tooltip label for `leader` (default: Winner / Projected / Leading by status). */
  leaderLabel?: string;
};

type Props = {
  value: (abbr: string) => MapValue;
  selected: string | null;
  onSelect: (abbr: string) => void;
  caption: string;
  /** "margin": diverging by vote share. "projection": solid when called, light when only leading. */
  paint?: "margin" | "projection";
};

function projectionFill(v: MapValue): { fill: string; opacity?: number } {
  if (!v.status) return { fill: "var(--map-none)" };
  if (v.status === "runoff") return { fill: "var(--mid)" };
  const p = v.party ?? (v.margin == null ? null : v.margin < 0 ? "D" : "R");
  if (!p) return { fill: "var(--map-none)" };
  if (p === "D" || p === "R") return { fill: v.status === "called" ? `var(--${p}-3)` : `var(--${p}-1)` };
  // Independents and other parties: their own color, lighter while only leading.
  return { fill: p === "I" ? "var(--I)" : "var(--O)", opacity: v.status === "called" ? 1 : 0.45 };
}

const STATUS_TEXT: Record<MapStatus, string> = { called: "projected winner", leading: "leading, not called", runoff: "headed to a runoff" };

function describe(name: string, v: MapValue, paint: "margin" | "projection"): string {
  const bits: string[] = [];
  if (v.status === "runoff") bits.push(STATUS_TEXT.runoff);
  else if (v.leader) bits.push(`${v.leader}${v.party ? ` (${PARTY_META[v.party].short})` : ""}${v.status ? `, ${v.status === "called" && paint === "margin" ? "winner" : STATUS_TEXT[v.status]}` : ""}`);
  if (v.margin != null || !v.leader) bits.push(`${paint === "projection" ? "lead" : "margin"} ${marginLabel(v.margin)}`);
  if (v.sub) bits.push(v.sub);
  return `${name}: ${bits.join("; ")}`;
}

/** Diverging fill: Democratic blue to Republican red through a neutral gray midpoint. */
export function marginFill(m: number | null): string {
  if (m == null) return "var(--map-none)";
  const a = Math.abs(m);
  const step = a < 0.02 ? 0 : a < 0.08 ? 1 : a < 0.16 ? 2 : a < 0.28 ? 3 : 4;
  if (step === 0) return "var(--mid)";
  const side = m < 0 ? "D" : "R";
  return `var(--${side}-${step})`;
}

const RAMP = {
  light: {
    "--D-4": "#184f95", "--D-3": "#2a78d6", "--D-2": "#6da7ec", "--D-1": "#b7d3f6",
    "--mid": "#dcdbd3",
    "--R-1": "#f6c3c2", "--R-2": "#ef8a89", "--R-3": "#e34948", "--R-4": "#a52a29",
  },
  dark: {
    "--D-4": "#9ec5f4", "--D-3": "#5598e7", "--D-2": "#256abf", "--D-1": "#1c4a80",
    "--mid": "#4a4a46",
    "--R-1": "#6e2a2a", "--R-2": "#b03a3a", "--R-3": "#e66767", "--R-4": "#f3a9a8",
  },
};

function isDark() {
  const forced = document.documentElement.dataset.theme;
  if (forced) return forced === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function UsMap({ value, selected, onSelect, caption, paint = "margin" }: Props) {
  const { tip, show, hide } = useTooltip();
  const ramp = isDark() ? RAMP.dark : RAMP.light;
  const picked = states.find((s) => s.abbr === selected);
  return (
    <div className="map-wrap" style={ramp as React.CSSProperties}>
      <svg className="us-map" viewBox="0 0 960 600" role="group" aria-label="Map of the United States by state">
        {states.map((s) => {
          const v = value(s.abbr);
          // Margin paint: an independent or third-party winner gets its own color instead of a D-R shade.
          const nonMajor = (v.byWinner || (v.party != null && v.party !== "D" && v.party !== "R")) && v.status != null;
          const pf = paint === "projection" || nonMajor ? projectionFill(v) : { fill: marginFill(v.margin) };
          const label = describe(s.name, v, paint);
          return (
            <path
              key={s.abbr}
              d={s.d}
              fill={pf.fill}
              fillOpacity={pf.opacity}
              className={s.abbr === selected ? "picked" : undefined}
              tabIndex={0}
              role="button"
              aria-label={label}
              onClick={() => onSelect(s.abbr)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(s.abbr);
                }
              }}
              onPointerMove={(e) =>
                show(
                  e,
                  <>
                    <div className="t-head">{stateName[s.abbr]}</div>
                    {v.status === "runoff" ? <TipRow label="Status" value="Runoff" /> : null}
                    {v.leader && v.status !== "runoff" ? (
                      <TipRow label={v.leaderLabel ?? (v.status === "called" ? (paint === "projection" ? "Projected" : "Winner") : "Leading")} value={`${v.leader}${v.party ? ` (${PARTY_META[v.party].short})` : ""}`} />
                    ) : null}
                    {v.status === "leading" ? <div className="muted small">Not called</div> : null}
                    {v.margin != null || !v.leader ? <TipRow label={paint === "projection" ? "Lead" : "Margin"} value={marginLabel(v.margin)} /> : null}
                    {v.total != null ? <TipRow label="Votes" value={n(v.total)} /> : null}
                    {v.sub ? <div className="muted small">{v.sub}</div> : null}
                  </>,
                )
              }
              onPointerLeave={hide}
            >
              <title>{label}</title>
            </path>
          );
        })}
        {picked ? (
          <text x={picked.x} y={picked.y + 4}>
            {picked.abbr}
          </text>
        ) : null}
      </svg>
      {paint === "projection" ? (
        <div className="map-legend" aria-hidden="true">
          <span className="ramp"><span style={{ background: "var(--D-3)" }} /></span>
          <span>Dem projected</span>
          <span className="ramp"><span style={{ background: "var(--D-1)" }} /></span>
          <span>Dem leading</span>
          <span className="ramp"><span style={{ background: "var(--R-1)" }} /></span>
          <span>Rep leading</span>
          <span className="ramp"><span style={{ background: "var(--R-3)" }} /></span>
          <span>Rep projected</span>
          <span className="ramp"><span style={{ background: "var(--I)" }} /></span>
          <span>Independent</span>
          <span className="ramp"><span style={{ background: "var(--O)" }} /></span>
          <span>Other party</span>
          <span className="ramp"><span style={{ background: "var(--mid)" }} /></span>
          <span>runoff</span>
          <span className="nodata" />
          <span>no count / no race</span>
        </div>
      ) : (
      <div className="map-legend" aria-hidden="true">
        <span>Dem +28</span>
        <span className="ramp">
          {["--D-4", "--D-3", "--D-2", "--D-1", "--mid", "--R-1", "--R-2", "--R-3", "--R-4"].map((k) => (
            <span key={k} style={{ background: `var(${k})` }} />
          ))}
        </span>
        <span>Rep +28</span>
        <span className="ramp"><span style={{ background: "var(--I)" }} /></span>
        <span>Independent</span>
        <span className="ramp"><span style={{ background: "var(--O)" }} /></span>
        <span>Other party</span>
        <span className="nodata" />
        <span>no race</span>
      </div>
      )}
      <p className="muted small" style={{ textAlign: "center", marginTop: 4 }}>
        {caption}
      </p>
      <Tooltip tip={tip} />
    </div>
  );
}
