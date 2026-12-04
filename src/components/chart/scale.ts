// Small pure helpers shared by the SVG charts (PartyChart, LineChart, RegistrationChart).

/** Cycles whose numbers are an unofficial, still-changing count. The charts mark them (hatch, lighter fill, "partial"). */
export const PARTIAL_YEARS_DEFAULT: readonly number[] = [2026];

/** Round axis ticks from 0 to at least `max` (about `count` steps of 1, 2, 2.5 or 5 x 10^n). */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** Share ticks (0-1) for share mode. */
export const SHARE_TICKS = [0, 0.25, 0.5, 0.75, 1];

/**
 * Which x-axis year labels to draw and how: every `every`th label (always the selected and the last one), written
 * "2024" when there is room and "’24" when there is not. `slot` is the pixel width per year.
 */
export function yearLabelPlan(count: number, slot: number): { every: number; short: boolean } {
  const full = 38; // px a "2024" label needs, with a gap
  const short = 26; // px a "’24" label needs
  if (slot >= full) return { every: 1, short: false };
  if (slot >= short) return { every: 1, short: true };
  const everyFull = Math.ceil(full / Math.max(1, slot));
  const everyShort = Math.ceil(short / Math.max(1, slot));
  // Prefer full years when that keeps at least every 3rd label.
  return everyFull <= 3 || count <= 6 ? { every: everyFull, short: false } : { every: everyShort, short: true };
}

export const yearText = (y: number, short: boolean) => (short ? `’${String(y).slice(2)}` : String(y));

/**
 * Which year labels to draw: every `every`th from the latest cycle back, plus the selected one; labels that would
 * collide with the selected label are dropped so it stays readable.
 */
export function yearLabels(n: number, slot: number, hiIdx: number): { short: boolean; show: (i: number) => boolean } {
  const plan = yearLabelPlan(n, slot);
  const need = plan.short ? 26 : 38;
  return {
    short: plan.short,
    show: (i) => {
      if (i === hiIdx) return true;
      if (hiIdx >= 0 && Math.abs(i - hiIdx) * slot < need) return false;
      return plan.every <= 1 || (n - 1 - i) % plan.every === 0;
    },
  };
}

/** SVG path of a bar with rounded top corners (radius r) from y0 (baseline, larger) up to y1. */
export function barPath(x: number, w: number, yTop: number, yBase: number, r: number): string {
  const h = Math.max(0, yBase - yTop);
  const rr = Math.max(0, Math.min(r, w / 2, h));
  if (rr === 0) return `M${x},${yBase}V${yTop}H${x + w}V${yBase}Z`;
  return `M${x},${yBase}V${yTop + rr}q0,-${rr} ${rr},-${rr}H${x + w - rr}q${rr},0 ${rr},${rr}V${yBase}Z`;
}
