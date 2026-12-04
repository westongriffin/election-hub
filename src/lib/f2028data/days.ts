// Calendar-day helpers for the 2028 data pages (approval, markets, primaries). Dates are ISO "YYYY-MM-DD" handled as
// UTC calendar days, like src/lib/forecast/model.ts.

export const DAY_MS = 86_400_000;

/** Day number (days since 1970-01-01, UTC) of an ISO date or timestamp; NaN when unparseable. */
export function dayOf(iso: string | null | undefined): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS;
}

/** ISO date of a day number. */
export function isoOfDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Today's day number in Central time (the site's clock for refreshes). */
export function todayCentral(now: Date = new Date()): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return dayOf(`${p.year}-${p.month}-${p.day}`);
}

/** Hours since an ISO timestamp (Infinity when unparseable). */
export function hoursSince(iso: string | null | undefined, now: Date = new Date()): number {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? (now.getTime() - t) / 3_600_000 : Infinity;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mar 2025" for a day number. */
export function monthLabel(day: number, short = false): string {
  const d = new Date(day * DAY_MS);
  const y = d.getUTCFullYear();
  return short ? `${MONTHS[d.getUTCMonth()]} ’${String(y).slice(2)}` : `${MONTHS[d.getUTCMonth()]} ${y}`;
}

/** "Mar 4" (no year) for a day number. */
export function dayLabel(day: number): string {
  const d = new Date(day * DAY_MS);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "Jan 20–21, 2025", "Dec 30, 2024–Jan 2, 2025" or "Jan 20, 2025" for a poll's field dates. */
export function fieldDates(start: string, end: string): string {
  const s = dayOf(start), e = dayOf(end);
  if (!Number.isFinite(e)) return start || end || "—";
  const de = new Date(e * DAY_MS);
  const endText = `${MONTHS[de.getUTCMonth()]} ${de.getUTCDate()}, ${de.getUTCFullYear()}`;
  if (!Number.isFinite(s) || s >= e) return endText;
  const ds = new Date(s * DAY_MS);
  if (ds.getUTCFullYear() !== de.getUTCFullYear()) return `${MONTHS[ds.getUTCMonth()]} ${ds.getUTCDate()}, ${ds.getUTCFullYear()}–${endText}`;
  if (ds.getUTCMonth() !== de.getUTCMonth()) return `${MONTHS[ds.getUTCMonth()]} ${ds.getUTCDate()}–${endText}`;
  return `${MONTHS[de.getUTCMonth()]} ${ds.getUTCDate()}–${de.getUTCDate()}, ${de.getUTCFullYear()}`;
}

/** Signed number with a true minus sign: "+4.2", "−12.0", "0.0". */
export function fmtSigned(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const r = Math.round(Math.abs(n) * 10 ** digits) / 10 ** digits;
  if (r === 0) return (0).toFixed(digits);
  return `${n > 0 ? "+" : "−"}${r.toFixed(digits)}`;
}
