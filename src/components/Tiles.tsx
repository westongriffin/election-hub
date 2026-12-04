import type { ReactNode } from "react";
import { DrillLink } from "./DrillLink";
import { fmtCompact, fmtInt, fmtPct } from "../lib/format";
import type { DatumRef } from "../lib/links";
import "../styles/history-page.css";

export type Tile = {
  label: string;
  value: number | null | undefined;
  /** Note under the value; may contain links. */
  sub?: ReactNode;
  prev?: number | null;
  prevLabel?: string;
  format?: "number" | "percent";
  /** Where the value (and its change) drills: the series, race or office page behind the number. */
  to?: DatumRef;
  /** Where the comparison year drills (default: `to`). */
  prevTo?: DatumRef;
  /** Words read after the exact number ("registered voters"). */
  unit?: string;
};

function Change({ t }: { t: Tile }) {
  if (t.value == null || t.prev == null) return null;
  let dir: "up" | "down" | "" = "";
  let text: string;
  if (t.format === "percent") {
    const d = t.value - t.prev;
    dir = d > 0 ? "up" : d < 0 ? "down" : "";
    text = `${Math.abs(d).toFixed(1)} pts`;
  } else {
    if (t.prev === 0) return null;
    const d = (t.value - t.prev) / t.prev;
    dir = d > 0 ? "up" : d < 0 ? "down" : "";
    text = `${Math.abs(d * 100).toFixed(1)}%`;
  }
  const glyph = dir === "up" ? "▲" : dir === "down" ? "▼" : "•";
  const word = dir === "up" ? "up" : dir === "down" ? "down" : "no change,";
  const year = t.prevTo ?? t.to;
  return (
    <div className={`delta ${dir}`}>
      <span aria-hidden="true">{glyph}</span>
      {year ? (
        <DrillLink to={year}>
          <span className="sr-only">{word}</span> {text} vs {t.prevLabel}
        </DrillLink>
      ) : (
        <>
          <span className="sr-only">{word}</span> {text} vs {t.prevLabel}
        </>
      )}
    </div>
  );
}

/** Summary tiles. Every value is a link to the page behind it; the exact count is read out (and shown on hover). */
export function Tiles({ tiles, compact = false, className }: { tiles: Tile[]; compact?: boolean; className?: string }) {
  return (
    <div className={`tiles hp-tiles${compact ? " hp-tiles--compact" : ""}${className ? ` ${className}` : ""}`}>
      {tiles.map((t) => {
        const shown = t.value == null ? "—" : t.format === "percent" ? fmtPct(t.value) : fmtCompact(t.value);
        const exact = t.value == null ? "no figure" : t.format === "percent" ? fmtPct(t.value, 2) : fmtInt(t.value);
        const body = (
          <>
            {shown}
            <span className="sr-only">
              {" "}
              ({exact}
              {t.unit ? ` ${t.unit}` : ""})
            </span>
          </>
        );
        return (
          <div className="tile" key={t.label}>
            <div className="label">{t.label}</div>
            <div className="value" title={t.value != null ? exact : undefined}>
              {t.to && t.value != null ? (
                <DrillLink to={t.to} className="hp-tile-link">
                  {body}
                </DrillLink>
              ) : (
                body
              )}
            </div>
            <Change t={t} />
            {t.sub ? <div className="sub">{t.sub}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
