// On-map state labels for the 2028 electoral map (the editable map and the embed), sized from the map's rendered width so
// no label renders under MIN_LABEL_PX, whatever the screen or iframe size.
import { BOX, CALLOUTS } from "../../lib/f2028-main/geometry";

/** Smallest rendered size (CSS px) for a state code and an EV number drawn on the map. */
export const MIN_LABEL_PX = 10.5;
/** Largest type (viewBox units) the 46 x 20 callout tiles hold ("MD 10"). */
const MAX_TILE_UNITS = 13;
/** The map is drawn this wide (CSS px) or wider before the callout tiles and EV numbers go on it (about 776 px): below,
 * tile type that renders at MIN_LABEL_PX would not fit the tiles, so the small states become chips or buttons under the
 * map and the state labels drop the EV. */
export const WIDE_MAP_PX = Math.ceil((MIN_LABEL_PX / MAX_TILE_UNITS) * 960);

/** Type size (viewBox units) for the callout tiles at the map's scale: never under MIN_LABEL_PX rendered. */
export const tileFont = (scale: number): number => Math.min(MAX_TILE_UNITS, Math.max(11, MIN_LABEL_PX / scale));

/** Hawaii's path center falls in the ocean between the islands, where the on-fill text color vanishes against the
 * card; its label goes on the Big Island instead (center and size of that island's outline). */
export const LABEL_AT: Record<string, { x: number; y: number; w: number; h: number }> = { HI: { x: 358, y: 548, w: 25, h: 28 } };

/**
 * On-map label for a state at the map's current scale (rendered px per viewBox unit): the code at MIN_LABEL_PX or
 * larger, only on states big enough to hold it, with the EV under it when the map is wide and the state tall enough.
 */
export function mapLabel(abbr: string, scale: number): { fontSize: number; evSize: number; showEv: boolean } | null {
  if (CALLOUTS.includes(abbr)) return null;
  const b = LABEL_AT[abbr] ?? BOX[abbr];
  if (!b) return null;
  const fontSize = Math.max(11, MIN_LABEL_PX / scale);
  if (b.w < fontSize * 1.75 || b.h < fontSize * 1.25) return null;
  const evSize = Math.max(10, MIN_LABEL_PX / scale);
  const showEv = scale * 960 >= WIDE_MAP_PX && b.w >= 40 && b.h >= fontSize + evSize * 1.6;
  return { fontSize, evSize, showEv };
}

