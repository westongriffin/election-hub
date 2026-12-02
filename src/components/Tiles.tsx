import { compact, n } from "../lib/data";

export type Tile = {
  label: string;
  value: number | null | undefined;
  sub?: string;
  prev?: number | null;
  prevLabel?: string;
  format?: "number" | "percent";
};

function fmtValue(t: Tile) {
  if (t.value == null) return "—";
  if (t.format === "percent") return `${t.value.toFixed(1)}%`;
  return compact(t.value);
}

export function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="tiles">
      {tiles.map((t) => {
        const delta = t.value != null && t.prev != null && t.prev !== 0 ? (t.value - t.prev) / t.prev : null;
        return (
          <div className="tile" key={t.label}>
            <div className="label">{t.label}</div>
            <div className="value" title={t.value != null && t.format !== "percent" ? n(t.value) : undefined}>
              {fmtValue(t)}
            </div>
            {delta != null && t.format !== "percent" ? (
              <div className={`delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>
                {delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} {Math.abs(delta * 100).toFixed(1)}% vs {t.prevLabel}
              </div>
            ) : t.format === "percent" && t.value != null && t.prev != null ? (
              <div className={`delta ${t.value > t.prev ? "up" : t.value < t.prev ? "down" : ""}`}>
                {t.value > t.prev ? "▲" : t.value < t.prev ? "▼" : "•"} {Math.abs(t.value - t.prev).toFixed(1)} pts vs {t.prevLabel}
              </div>
            ) : null}
            {t.sub ? <div className="sub">{t.sub}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
