// A self-contained SVG of a 2028 down-ballot scenario map (Senate, governor or House), with explicit colors and fonts
// (no CSS variables), for the PNG/SVG downloads and the embed (#/2028/embed?chamber=...). The Senate and governor maps
// use the same state outlines as the presidential map (src/lib/f2028-main/geometry.ts); the House map is a grid of
// district tiles grouped by state, as on #/2028/house.
import type { Rating } from "../forecast/types";
import { RAMP_HEX, THEME_HEX, ratingKey, textOn } from "../../components/forecast/colors";
import { STATES, labelFor } from "../f2028-main/geometry";
import { LABEL_AT, mapLabel } from "../../components/forecast/mapLabels";
import { esc, type Theme } from "../f2028-main/mapSvg";
import { stateLabel } from "../links";
import { RATINGS, type DbChamber, type SeatProjection } from "./model";

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const NONE_LINE = { light: "#b5b3a8", dark: "#5a5954" } as const;
const HATCH = { light: "rgba(255,255,255,0.6)", dark: "rgba(11,11,11,0.55)" } as const;

export type SeatFrame = {
  title: string;
  subtitle: string;
  /** Expected seats in the whole chamber (holdovers included), rounded. */
  dSeats: number;
  rSeats: number;
  /** "Majority 51" */
  middle: string;
  /** "Chance of control: Democrats 34% · Republicans 66% · ..." */
  summary: string;
  footLeft: string;
  footRight: string;
};

const fillOf = (theme: Theme, r: Rating) => RAMP_HEX[theme][ratingKey(r)];

/** The seat shown for a state: the regular seat (a special election, when it is the only one). */
function byState(seats: SeatProjection[]): Map<string, { p: SeatProjection; n: number }> {
  const m = new Map<string, { p: SeatProjection; n: number }>();
  for (const p of seats) {
    const cur = m.get(p.seat.state);
    if (!cur) m.set(p.seat.state, { p, n: 1 });
    else m.set(p.seat.state, { p: cur.p.seat.special && !p.seat.special ? p : cur.p, n: cur.n + 1 });
  }
  return m;
}

/** States with their seat's rating, in the presidential map's 960 x 600 coordinates (no outer <svg>). */
export function stateMapBody(seats: SeatProjection[], theme: Theme, hatchId: string, renderScale?: number): string {
  const t = THEME_HEX[theme];
  const m = byState(seats);
  const out: string[] = [];
  out.push(`<defs><pattern id="${hatchId}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.6" height="7" fill="${HATCH[theme]}"/></pattern></defs>`);
  out.push(`<g stroke="${t.stroke}" stroke-width="1" stroke-linejoin="round">`);
  for (const s of STATES) {
    const e = m.get(s.abbr);
    // No race: the page color with an outline, so it never reads as the gray of a tossup.
    const fill = e ? fillOf(theme, e.p.shown) : t.page;
    const what = e ? `${s.name}: ${e.p.shown}${e.n > 1 ? ` (and ${e.n - 1} more seat${e.n > 2 ? "s" : ""})` : ""}${e.p.pick ? " (your pick)" : ""}` : `${s.name}: no race in 2028`;
    out.push(`<path d="${s.d}" fill="${fill}"${e ? "" : ` stroke="${NONE_LINE[theme]}"`}><title>${esc(what)}</title></path>`);
    if (e?.p.pick) out.push(`<path d="${s.d}" fill="url(#${hatchId})" stroke="none"/>`);
  }
  out.push(`</g>`);
  out.push(`<g font-family="${FONT}" font-weight="600" text-anchor="middle">`);
  for (const s of STATES) {
    // On screen (the embed) labels follow the rendered scale so they never draw under 10.5 px; in the image, the
    // presidential map's label sizes.
    const l = renderScale != null ? mapLabel(s.abbr, renderScale) : labelFor(s.abbr, "normal");
    if (!l) continue;
    const at = renderScale != null ? (LABEL_AT[s.abbr] ?? s) : s;
    const e = m.get(s.abbr);
    const color = e ? textOn(fillOf(theme, e.p.shown)) : t.muted;
    out.push(`<text x="${at.x}" y="${at.y + l.fontSize * 0.35}" font-size="${l.fontSize}" fill="${color}">${s.abbr}${e && e.n > 1 ? "²" : ""}</text>`);
  }
  out.push(`</g>`);
  return out.join("");
}

const colsFor = (n: number) => Math.max(1, Math.min(8, Math.ceil(Math.sqrt(n * 1.3))));

/** House districts as tiles grouped by state, laid out in rows `width` wide. Returns the markup and its height. */
export function houseGridBody(seats: SeatProjection[], theme: Theme, width: number, hatchId: string, tile = 17): { svg: string; height: number } {
  const TILE = tile;
  const GAP = tile >= 12 ? 2 : 1;
  const t = THEME_HEX[theme];
  const groups = new Map<string, SeatProjection[]>();
  for (const p of seats) {
    const l = groups.get(p.seat.state);
    if (l) l.push(p);
    else groups.set(p.seat.state, [p]);
  }
  const states = [...groups.keys()].sort((a, b) => stateLabel(a).localeCompare(stateLabel(b)));
  const out: string[] = [];
  out.push(`<defs><pattern id="${hatchId}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.2" height="6" fill="${HATCH[theme]}"/></pattern></defs>`);
  let x = 0;
  let y = 0;
  let rowH = 0;
  // Small tiles (a narrow embed) get tighter labels and gaps; the label stays at least 10.5 px.
  const small = tile < 12;
  const LABEL_H = small ? 14 : 18;
  const LABEL_PX = small ? 10.5 : 12.5;
  const PAD_X = small ? 8 : 14;
  const PAD_Y = small ? 5 : 12;
  const RX = Math.min(3, tile / 5);
  for (const st of states) {
    const list = groups.get(st)!.slice().sort((a, b) => a.code.localeCompare(b.code));
    const cols = colsFor(list.length);
    const rows = Math.ceil(list.length / cols);
    const w = Math.max(cols * (TILE + GAP) - GAP, small ? 18 : 26);
    const h = LABEL_H + rows * (TILE + GAP) - GAP;
    if (x > 0 && x + w > width) {
      x = 0;
      y += rowH + PAD_Y;
      rowH = 0;
    }
    out.push(`<text x="${x}" y="${y + LABEL_H - 4}" font-family="${FONT}" font-size="${LABEL_PX}" font-weight="650" fill="${t.ink2}">${st}</text>`);
    list.forEach((p, i) => {
      const tx = x + (i % cols) * (TILE + GAP);
      const ty = y + LABEL_H + Math.floor(i / cols) * (TILE + GAP);
      out.push(`<rect x="${tx}" y="${ty}" width="${TILE}" height="${TILE}" rx="${RX}" fill="${fillOf(theme, p.shown)}"><title>${esc(`${p.code}: ${p.shown}${p.pick ? " (your pick)" : ""}`)}</title></rect>`);
      if (p.pick) out.push(`<rect x="${tx}" y="${ty}" width="${TILE}" height="${TILE}" rx="${RX}" fill="url(#${hatchId})"/>`);
    });
    x += w + PAD_X;
    rowH = Math.max(rowH, h);
  }
  return { svg: out.join(""), height: y + rowH };
}

/** Seats up by shown rating, in RATINGS order. */
function counts(seats: SeatProjection[]): Record<Rating, number> {
  const c = Object.fromEntries(RATINGS.map((r) => [r, 0])) as Record<Rating, number>;
  for (const p of seats) c[p.shown] += 1;
  return c;
}

export const SEAT_IMAGE_W = 1200;

/** The framed image: title, totals, a bar of the seats up by rating, the map, legend, date and sources. */
export function framedSeatSvg(chamber: DbChamber, seats: SeatProjection[], theme: Theme, f: SeatFrame): { svg: string; width: number; height: number } {
  const t = THEME_HEX[theme];
  const ramp = RAMP_HEX[theme];
  const W = SEAT_IMAGE_W;
  const X0 = 60;
  const X1 = W - 60;
  const span = X1 - X0;
  const body: string[] = [];
  // Title and subtitle.
  body.push(`<text x="${X0}" y="58" font-size="32" font-weight="700" fill="${t.ink}">${esc(f.title)}</text>`);
  body.push(`<text x="${X0}" y="92" font-size="19" fill="${t.ink2}">${esc(f.subtitle)}</text>`);
  // Expected seats.
  body.push(`<text x="${X0}" y="150" font-size="46" font-weight="750" fill="${t.D}">${f.dSeats}</text>`);
  body.push(`<text x="${X0 + 22 + String(f.dSeats).length * 27}" y="148" font-size="20" font-weight="600" fill="${t.ink}">Democrats</text>`);
  body.push(`<text x="${X1}" y="150" font-size="46" font-weight="750" fill="${t.R}" text-anchor="end">${f.rSeats}</text>`);
  body.push(`<text x="${X1 - 22 - String(f.rSeats).length * 27}" y="148" font-size="20" font-weight="600" fill="${t.ink}" text-anchor="end">Republicans</text>`);
  body.push(`<text x="${W / 2}" y="146" font-size="17" fill="${t.ink2}" text-anchor="middle">${esc(f.middle)}</text>`);
  // Bar of the seats up, by rating.
  const barY = 166;
  const barH = 28;
  const c = counts(seats);
  let x = X0;
  body.push(`<rect x="${X0}" y="${barY}" width="${span}" height="${barH}" rx="6" fill="${ramp.mid}"/>`);
  for (const r of RATINGS) {
    if (!c[r]) continue;
    const w = (c[r] / Math.max(1, seats.length)) * span;
    body.push(`<rect x="${x.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="${fillOf(theme, r)}"><title>${esc(`${r}: ${c[r]}`)}</title></rect>`);
    if (w > 26) body.push(`<text x="${(x + w / 2).toFixed(2)}" y="${barY + 19}" font-size="14" font-weight="650" text-anchor="middle" fill="${textOn(fillOf(theme, r))}">${c[r]}</text>`);
    x += w;
  }
  body.push(`<text x="${X0}" y="${barY + barH + 26}" font-size="17" fill="${t.ink2}">${esc(f.summary)}</text>`);
  // Map.
  const mapY = 240;
  let mapH: number;
  if (chamber === "house") {
    const g = houseGridBody(seats, theme, span, "dbs-h-map");
    mapH = g.height;
    body.push(`<g transform="translate(${X0} ${mapY})">${g.svg}</g>`);
  } else {
    mapH = (span * 600) / 960;
    body.push(`<svg x="${X0}" y="${mapY}" width="${span}" height="${mapH}" viewBox="0 0 960 600">${stateMapBody(seats, theme, "dbs-h-map")}</svg>`);
  }
  // Legend.
  const legY = mapY + mapH + 40;
  let lx = X0;
  body.push(`<g font-size="15" fill="${t.ink2}">`);
  for (const r of RATINGS) {
    body.push(`<rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="${fillOf(theme, r)}"/>`);
    body.push(`<text x="${lx + 22}" y="${legY}">${r}</text>`);
    lx += 22 + r.length * 8.2 + 20;
  }
  body.push(`<rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="${ramp["D-3"]}"/><rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="url(#dbs-h-leg)"/>`);
  body.push(`<text x="${lx + 22}" y="${legY}">Your picks (hatched)</text>`);
  lx += 22 + 19 * 8.2 + 20;
  if (chamber !== "house" && lx + 150 < X1) {
    body.push(`<rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="${t.page}" stroke="${NONE_LINE[theme]}"/>`);
    body.push(`<text x="${lx + 22}" y="${legY}">No race</text>`);
  }
  body.push(`</g>`);
  // Footer.
  const footY = legY + 70;
  const H = footY + 46;
  body.push(`<line x1="${X0}" x2="${X1}" y1="${footY - 26}" y2="${footY - 26}" stroke="${t.border}" stroke-width="1"/>`);
  body.push(`<text x="${X0}" y="${footY}" font-size="14.5" fill="${t.ink2}">${esc(f.footLeft)}</text>`);
  body.push(`<text x="${X0}" y="${footY + 24}" font-size="14.5" fill="${t.muted}">${esc(f.footRight)}</text>`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">` +
    `<defs><pattern id="dbs-h-leg" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.6" height="7" fill="${HATCH[theme]}"/></pattern></defs>` +
    `<rect width="${W}" height="${H}" fill="${t.page}"/>` +
    body.join("") +
    `</svg>`;
  return { svg, width: W, height: H };
}
