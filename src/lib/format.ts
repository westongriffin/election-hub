// One place for how numbers, shares, margins, dates and terms are written across the site (UI audit: the same
// quantity was written five ways). Every page should use these instead of formatting by hand.
import type { Party } from "./types";

const NF = new Intl.NumberFormat("en-US");

/** 1,234,567 ("—" for null/undefined/NaN). */
export function fmtInt(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? "—" : NF.format(Math.round(n));
}

/** 1.2M, 340K, 950 — for tight spaces only; the full value goes in a title/aria-label. */
export function fmtCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${Math.round(n / 1e3)}K`;
  return NF.format(Math.round(n));
}

/** Share 0–100 -> "48.3%" (one decimal; "<0.1%" for tiny non-zero values). */
export function fmtPct(p: number | null | undefined, digits = 1): string {
  if (p == null || !Number.isFinite(p)) return "—";
  if (p > 0 && p < 0.05) return "<0.1%";
  return `${p.toFixed(digits)}%`;
}

/** Probability 0–1 -> "68%", "<1%", ">99%". */
export function fmtChance(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return "—";
  if (p > 0 && p < 0.005) return "<1%";
  if (p < 1 && p > 0.995) return ">99%";
  return `${Math.round(p * 100)}%`;
}

export const PARTY_SHORT: Record<string, string> = { D: "Dem", R: "Rep", G: "Green", L: "Lib", I: "Ind", O: "Other" };
export const PARTY_NAME: Record<string, string> = { D: "Democratic", R: "Republican", G: "Green", L: "Libertarian", I: "Independent", O: "Other" };
export const PARTY_LETTER: Record<string, string> = { D: "D", R: "R", G: "G", L: "L", I: "I", O: "O" };

/**
 * The site's one way to write a margin: "D +4.2" / "R +0.3" / "Even" (points of the vote, one decimal).
 * margin is D minus R in points. Pass a name instead of the party letter where the page is about named
 * candidates: fmtMargin(3.1, { D: "Harris", R: "Trump" }) -> "Harris +3.1".
 */
export function fmtMargin(margin: number | null | undefined, names?: { D: string; R: string }): string {
  if (margin == null || !Number.isFinite(margin)) return "—";
  const r = Math.round(Math.abs(margin) * 10) / 10;
  if (r === 0) return "Even";
  const side = margin > 0 ? "D" : "R";
  return `${names ? names[side] : side} +${r.toFixed(1)}`;
}

/** Margin between a winner and runner-up of any parties: "+4.2 pts". */
export function fmtLead(points: number | null | undefined): string {
  return points == null || !Number.isFinite(points) ? "—" : `+${(Math.round(points * 10) / 10).toFixed(1)} pts`;
}

// Date formatters are built once: toLocaleDateString(…, options) builds a new Intl.DateTimeFormat on every call, which
// was the top CPU cost on the 2028 poll pages (thousands of rows).
/** "Nov 5, 2024" in UTC (for calendar dates). */
export const DATE_UTC = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "Nov 5, 2024" in Central time (for timestamps). */
export const DATE_CENTRAL = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
/** "Nov" in UTC, for compact date ranges ("Nov 3–5"). */
export const MONTH_UTC = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const STAMP_CENTRAL = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** The same dates repeat across table rows: remember each string's result (bounded, so a long session cannot grow it without limit). */
function memo(fn: (iso: string) => string, max = 5000): (iso: string) => string {
  const cache = new Map<string, string>();
  return (iso) => {
    let v = cache.get(iso);
    if (v === undefined) {
      if (cache.size >= max) cache.clear();
      v = fn(iso);
      cache.set(iso, v);
    }
    return v;
  };
}

const fmtDateMemo = memo((iso) => {
  const day = iso.length === 10;
  const d = day ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (day ? DATE_UTC : DATE_CENTRAL).format(d);
});

/** "Nov 5, 2024" for an ISO date (date-only strings are treated as calendar dates, not shifted by time zone). */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return fmtDateMemo(iso);
}

const fmtStampMemo = memo((iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return STAMP_CENTRAL.format(d).replace(" AM", " a.m.").replace(" PM", " p.m.");
});

/** "Dec 4, 7:05 a.m. CST": every timestamp on the site is shown in Central time, where the refreshes are scheduled. */
export function fmtStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return fmtStampMemo(iso);
}

/** "D", "R" ... to a CSS color variable, for FILLS (bars, swatches, map shapes). For text use partyTextVar. */
export function partyVar(p: Party | string | null | undefined): string {
  switch (p) {
    case "D":
      return "var(--D)";
    case "R":
      return "var(--R)";
    case "G":
      return "var(--G)";
    case "L":
      return "var(--L)";
    case "I":
      return "var(--I)";
    default:
      return "var(--O)";
  }
}

/** Party color for TEXT (passes 4.5:1 on --page, --surface and --surface-2 in both themes); use partyVar only for fills. */
export function partyTextVar(p: Party | string | null | undefined): string {
  const k = p === "D" || p === "R" || p === "G" || p === "L" || p === "I" ? p : "O";
  return `var(--${k}-text)`;
}

/**
 * Terms, used the same way everywhere:
 *   "Called"    a media race call on an unofficial count (history pages, 2026).
 *   "Projected" never used for race calls; reserved for the 2028 model ("Model projection").
 *   "Unofficial" counts not yet certified.
 *   "Tossup"    capital T, one word.
 */
export const TERMS = { called: "Called", unofficial: "Unofficial", tossup: "Tossup", projection: "Model projection" } as const;
