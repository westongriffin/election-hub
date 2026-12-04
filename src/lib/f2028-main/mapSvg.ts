// A self-contained SVG of the 2028 scenario map (explicit colors and fonts, no CSS variables), used for the PNG and SVG
// downloads and for the embed. framed: adds the title, matchup, EV totals and bar, legend, date and attribution.
import type { Rating, UnitProjection } from "../forecast/types";
import { PICK_RATING } from "../forecast/model";
import { RAMP_HEX, THEME_HEX, textOn, type RampKey } from "../../components/forecast/colors";
import { BOX_H, BOX_W, BOX_X, CALLOUTS, DISTRICTS, DIST_Y0, STATES, labelFor, tileY, type LabelSize } from "./geometry";
import { evSegments } from "./evSegments";

export type Theme = "light" | "dark";

export type MapFrame = {
  title: string;
  subtitle: string;
  dName: string;
  rName: string;
  ev: { D: number; R: number; T: number };
  /** "Model win chance: Newsom 37% · Vance 62% · Popular vote Vance +1.5" */
  summary: string;
  /** First footer line: "Model projection as of Dec 4, 2026 · election.wes-griffin.com/#/2028" */
  footLeft: string;
  /** Second footer line: attribution. */
  footRight: string;
};

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const RATINGS: Rating[] = ["Safe D", "Likely D", "Lean D", "Tossup", "Lean R", "Likely R", "Safe R"];

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function keyOf(r: Rating): RampKey {
  if (r === "Tossup") return "mid";
  const side = r.endsWith("D") ? "D" : "R";
  const step = r.startsWith("Safe") ? 4 : r.startsWith("Likely") ? 3 : 2;
  return `${side}-${step}` as RampKey;
}
const shown = (u: UnitProjection): Rating => (u.override ? PICK_RATING[u.override] : u.rating);

/** The map itself in its 960 x 600 coordinates (no outer <svg>). */
function mapBody(units: Record<string, UnitProjection>, theme: Theme, labels: LabelSize | "none", hatchId: string): string {
  const ramp = RAMP_HEX[theme];
  const t = THEME_HEX[theme];
  const fill = (u: UnitProjection) => ramp[keyOf(shown(u))];
  const out: string[] = [];
  out.push(
    `<defs><pattern id="${hatchId}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.6" height="7" fill="${theme === "light" ? "rgba(255,255,255,0.6)" : "rgba(11,11,11,0.55)"}"/></pattern></defs>`,
  );
  out.push(`<g stroke="${t.stroke}" stroke-width="1" stroke-linejoin="round">`);
  for (const s of STATES) {
    const u = units[s.abbr];
    if (!u) continue;
    out.push(`<path d="${s.d}" fill="${fill(u)}"><title>${esc(u.name)}</title></path>`);
    if (u.override) out.push(`<path d="${s.d}" fill="url(#${hatchId})" stroke="none"/>`);
  }
  out.push(`</g>`);
  if (labels !== "none") {
    out.push(`<g font-family="${FONT}" font-weight="600" text-anchor="middle">`);
    for (const s of STATES) {
      const u = units[s.abbr];
      const l = labelFor(s.abbr, labels);
      if (!u || !l) continue;
      const color = textOn(fill(u));
      if (l.showEv) {
        out.push(`<text x="${s.x}" y="${s.y - 1}" font-size="${l.fontSize}" fill="${color}">${s.abbr}<tspan x="${s.x}" dy="12" font-size="9.5" font-weight="500">${u.ev}</tspan></text>`);
      } else {
        out.push(`<text x="${s.x}" y="${s.y + l.fontSize * 0.35}" font-size="${l.fontSize}" fill="${color}">${s.abbr}</text>`);
      }
    }
    out.push(`</g>`);
  }
  // Callout and district tiles at the right edge.
  out.push(`<g font-family="${FONT}" font-weight="600" font-size="11" text-anchor="middle">`);
  out.push(`<text x="${BOX_X + BOX_W / 2}" y="${DIST_Y0 - 8}" fill="${t.muted}" font-weight="500">Districts</text>`);
  for (const code of [...CALLOUTS, ...DISTRICTS]) {
    const u = units[code];
    const y = tileY(code);
    if (!u || y == null) continue;
    const f = fill(u);
    out.push(`<rect x="${BOX_X}" y="${y}" width="${BOX_W}" height="${BOX_H}" rx="4" fill="${f}"/>`);
    if (u.override) out.push(`<rect x="${BOX_X}" y="${y}" width="${BOX_W}" height="${BOX_H}" rx="4" fill="url(#${hatchId})"/>`);
    out.push(`<text x="${BOX_X + BOX_W / 2}" y="${y + 14}" fill="${textOn(f)}">${esc(CALLOUTS.includes(code) ? `${code} ${u.ev}` : code)}</text>`);
  }
  out.push(`</g>`);
  return out.join("");
}

/** The map alone, viewBox 0 0 960 600 (the embed draws its own header and footer in HTML). */
export function mapOnlySvg(units: Record<string, UnitProjection>, theme: Theme, labels: LabelSize | "none", title: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600" role="img" aria-label="${esc(title)}" width="100%" style="display:block;height:auto">${mapBody(units, theme, labels, "fcm-h-embed")}</svg>`;
}

export const IMAGE_W = 1200;
export const IMAGE_H = 1040;

/** The full image: header, EV bar, map, legend and footer, 1200 x 1040. */
export function framedMapSvg(unitsList: UnitProjection[], theme: Theme, f: MapFrame): string {
  const units = Object.fromEntries(unitsList.map((u) => [u.code, u]));
  const t = THEME_HEX[theme];
  const ramp = RAMP_HEX[theme];
  const W = IMAGE_W;
  const H = IMAGE_H;
  const X0 = 60;
  const X1 = W - 60;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`);
  out.push(`<rect width="${W}" height="${H}" fill="${t.page}"/>`);
  out.push(`<pattern id="fcm-h-bar" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.6" height="7" fill="${theme === "light" ? "rgba(255,255,255,0.6)" : "rgba(11,11,11,0.55)"}"/></pattern>`);
  // Title and matchup.
  out.push(`<text x="${X0}" y="58" font-size="32" font-weight="700" fill="${t.ink}">${esc(f.title)}</text>`);
  out.push(`<text x="${X0}" y="92" font-size="19" fill="${t.ink2}">${esc(f.subtitle)}</text>`);
  // EV totals.
  out.push(`<text x="${X0}" y="150" font-size="46" font-weight="750" fill="${t.D}">${f.ev.D}</text>`);
  out.push(`<text x="${X0 + 22 + String(f.ev.D).length * 27}" y="148" font-size="20" font-weight="600" fill="${t.ink}">${esc(f.dName)}</text>`);
  out.push(`<text x="${X1}" y="150" font-size="46" font-weight="750" fill="${t.R}" text-anchor="end">${f.ev.R}</text>`);
  out.push(`<text x="${X1 - 22 - String(f.ev.R).length * 27}" y="148" font-size="20" font-weight="600" fill="${t.ink}" text-anchor="end">${esc(f.rName)}</text>`);
  const mid = f.ev.D >= 270 ? `${f.dName} reaches 270` : f.ev.R >= 270 ? `${f.rName} reaches 270` : f.ev.D === 269 && f.ev.R === 269 ? "Tied at 269" : "270 to win";
  out.push(`<text x="${W / 2}" y="146" font-size="17" fill="${t.ink2}" text-anchor="middle">${esc(f.ev.T ? `Tossup ${f.ev.T} · ${mid}` : mid)}</text>`);
  // EV bar.
  const barY = 166;
  const barH = 28;
  let x = X0;
  const span = X1 - X0;
  out.push(`<rect x="${X0}" y="${barY}" width="${span}" height="${barH}" rx="6" fill="${ramp.mid}"/>`);
  for (const s of evSegments(unitsList)) {
    const w = (s.ev / 538) * span;
    const fill = s.rating ? ramp[keyOf(s.rating)] : ramp.mid;
    out.push(`<rect x="${x.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="${fill}"/>`);
    if (s.hatch) out.push(`<rect x="${x.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="url(#fcm-h-bar)"/>`);
    x += w;
  }
  out.push(`<line x1="${W / 2}" x2="${W / 2}" y1="${barY - 6}" y2="${barY + barH + 6}" stroke="${t.ink}" stroke-width="2"/>`);
  out.push(`<text x="${X0}" y="${barY + barH + 26}" font-size="17" fill="${t.ink2}">${esc(f.summary)}</text>`);
  // Map: 960 x 600 scaled to 1080 x 675.
  const mapY = 240;
  out.push(`<svg x="${X0}" y="${mapY}" width="${span}" height="${(span * 600) / 960}" viewBox="0 0 960 600">${mapBody(units, theme, "normal", "fcm-h-map")}</svg>`);
  // Legend.
  const legY = mapY + (span * 600) / 960 + 34;
  let lx = X0;
  out.push(`<g font-size="15" fill="${t.ink2}">`);
  for (const r of RATINGS) {
    out.push(`<rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="${ramp[keyOf(r)]}"/>`);
    out.push(`<text x="${lx + 22}" y="${legY}">${r}</text>`);
    lx += 22 + r.length * 8.2 + 22;
  }
  out.push(`<rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="${ramp["D-3"]}"/><rect x="${lx}" y="${legY - 13}" width="16" height="16" rx="3" fill="url(#fcm-h-bar)"/>`);
  out.push(`<text x="${lx + 22}" y="${legY}">Your picks (hatched)</text>`);
  out.push(`</g>`);
  // Footer.
  const footY = H - 46;
  out.push(`<line x1="${X0}" x2="${X1}" y1="${footY - 26}" y2="${footY - 26}" stroke="${t.border}" stroke-width="1"/>`);
  out.push(`<text x="${X0}" y="${footY}" font-size="14.5" fill="${t.ink2}">${esc(f.footLeft)}</text>`);
  out.push(`<text x="${X0}" y="${footY + 24}" font-size="14.5" fill="${t.muted}">${esc(f.footRight)}</text>`);
  out.push(`</svg>`);
  return out.join("");
}

/** Draw an SVG string onto a canvas at `scale` and return a PNG blob. */
export function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("This browser cannot draw the image.");
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The image could not be created."))), "image/png");
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    img.onerror = () => reject(new Error("The map could not be drawn as an image."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Save a blob as a file (a user-initiated download from a button click). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
