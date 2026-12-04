import type { ReactNode } from "react";
import type { DatumRef } from "../../lib/links";
import { stateLabel } from "../../lib/links";
import { EXTRA_NAMES, EXTRA_UNITS, TILES, TILE_COLS, TILE_ROWS } from "../../lib/f2028data/tiles";
import { DrillLink } from "../DrillLink";
import { ScrollBox } from "./ScrollBox";

export type TileDatum = {
  /** Shade step 0-4 of the page's sequential ramp, or null for "no data" (neutral). */
  step: number | null;
  /** Short value written on the tile ("Jan 22", "426"). */
  value?: string;
  /** Full description for the link name ("South Carolina: January 22, 55 pledged delegates"). */
  desc: string;
  /** Where the tile drills; null for units without a page (territories). */
  to: DatumRef | null;
};

/**
 * Square tile map of the states and D.C. (plus territories when given). Every tile with a page is a real link, so
 * the map works with a keyboard (Tab goes row by row, west to east) and in a screen reader.
 */
export function TileMap({ data, label, legend, extras = true }: { data: Record<string, TileDatum>; label: string; legend?: ReactNode; extras?: boolean }) {
  const cells = Object.entries(TILES).sort((a, b) => a[1][1] - b[1][1] || a[1][0] - b[1][0]);
  const extra = extras ? EXTRA_UNITS.filter((u) => data[u.code]) : [];
  const tile = (code: string, name: string) => {
    const d = data[code];
    const cls = `f2d-tile${d?.step == null ? " is-none" : ` s${d.step}`}`;
    const body = (
      <>
        <span className="f2d-tile-code">{code}</span>
        {d?.value ? <span className="f2d-tile-val">{d.value}</span> : null}
      </>
    );
    if (d?.to)
      return (
        <DrillLink to={d.to} className={cls} aria-label={d.desc} title={d.desc}>
          {body}
        </DrillLink>
      );
    return (
      <span className={cls} role="img" aria-label={d?.desc ?? `${name}: no data`} title={d?.desc ?? name}>
        {body}
      </span>
    );
  };
  return (
    <figure className="f2d-tilemap">
      <figcaption className="sr-only">{label}</figcaption>
      {/* On touch screens the tiles keep a 40px minimum (CSS), so on phones the map scrolls sideways in this box. */}
      <ScrollBox label="Tile map of the states" className="f2d-tilescroll" hint="Scroll sideways for the rest of the map →">
        <div className="f2d-tilegrid" style={{ gridTemplateColumns: `repeat(${TILE_COLS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${TILE_ROWS}, auto)` }}>
          {cells.map(([code, [c, r]]) => (
            <div key={code} className="f2d-tilecell" style={{ gridColumn: c + 1, gridRow: r + 1 }}>
              {tile(code, stateLabel(code))}
            </div>
          ))}
        </div>
      </ScrollBox>
      {extra.length ? (
        <div className="f2d-tile-extra">
          <span className="f2d-quiet">Territories and abroad:</span>
          <div className="f2d-tile-extra-row">
            {extra.map((u) => (
              <div key={u.code} className="f2d-tilecell">
                {tile(u.code, EXTRA_NAMES[u.code] ?? u.name)}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {legend ? <div className="f2d-tile-legend">{legend}</div> : null}
    </figure>
  );
}

/** Legend swatches for the ramp steps. */
export function RampLegend({ items }: { items: { step: number | null; label: string }[] }) {
  return (
    <ul className="f2d-ramp-legend">
      {items.map((it) => (
        <li key={it.label}>
          <i className={`f2d-ramp-sw${it.step == null ? " is-none" : ` s${it.step}`}`} aria-hidden="true" />
          {it.label}
        </li>
      ))}
    </ul>
  );
}
