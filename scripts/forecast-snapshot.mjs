// Daily snapshot of the 2028 forecast, appended to public/data/forecast-history.json (ForecastHistory in
// src/lib/datafiles.ts). Runs the same model the page uses (src/lib/forecast/model.ts, imported with Node's type
// stripping, as scripts/test-forecast.mjs does) on public/data/polls-2028.json.
//
//   node scripts/forecast-snapshot.mjs              today's snapshot (Central date) + back-fill of any missing days
//   node scripts/forecast-snapshot.mjs --no-backfill   today's snapshot only
//   node scripts/forecast-snapshot.mjs --rebuild    recompute every reconstructed snapshot (live ones are kept)
//   node scripts/forecast-snapshot.mjs --date=2026-12-01   snapshot "as of" another day (testing)
//
// Baselines: public/data/baselines-2028.json when present, otherwise built the way scripts/test-forecast.mjs does
// (src/data/elections.json plus src/data/district-results.json).
//
// Idempotent: a snapshot for the same date replaces the old one, and runs use the model's own default seed and
// simulation count (the ones src/pages/Forecast2028.tsx uses), so running twice gives the same file (apart from
// generatedAt) and today's snapshot shows the numbers the live page shows. A snapshot made on its own day is "live"; back-filled days carry
// reconstructed: true (re-run with only the polls whose end date is on or before that day; Wikipedia edits since then
// mean they are not exactly what the site showed). Back-fill is daily for the last 90 days and weekly before that.
// Live snapshots are never thinned or replaced by reconstructed ones.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as M from "../src/lib/forecast/model.ts";
import { UNITS, TOTAL_EV } from "../src/lib/forecast/units.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public/data/forecast-history.json");
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split("=")[1] ?? null;
// No seed and no simulation count are passed to M.forecast: it then uses its DEFAULT_SEED and DEFAULT_SIMS (2028 and
// 10,000), exactly as the forecast pages do, so a snapshot made today matches #/2028, #/2028/odds and #/2028/ev.
const SIMS_LIVE = undefined;
const SIMS_BACKFILL = undefined;
const WINDOW_DAYS = 365;
const DAILY_DAYS = 90;

const readJson = (rel) => {
  const p = join(ROOT, rel);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};
const centralDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d);
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
/**
 * Win/lose/tie probabilities rounded to 3 decimals so they still add to exactly 1 (largest-remainder rounding on
 * thousandths); rounding each one on its own could give 1.001 or 0.999.
 */
function roundProbs(pD, pR, pT) {
  const raw = [pD, pR, pT].map((x) => Math.max(0, x || 0) * 1000);
  const sum = raw.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1000) > 1e-6) return { pDwin: r3(pD), pRwin: r3(pR), pTie: r3(pT || 0) }; // not a partition: plain rounding
  const fl = raw.map(Math.floor);
  let left = 1000 - fl.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - fl[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) if (left-- > 0) fl[i]++;
  return { pDwin: fl[0] / 1000, pRwin: fl[1] / 1000, pTie: fl[2] / 1000 };
}
/** Applies roundProbs to a stored row (rows written before it existed; a pure re-rounding, the row is not recomputed). */
function fixRowRounding(row) {
  const sum = row.pDwin + row.pRwin + (row.pTie ?? 0);
  if (Math.abs(sum - 1) < 1e-9 || Math.abs(sum - 1) > 0.0025) return false;
  // Take the excess from (or give the shortfall to) the largest of the three, where 0.001 matters least.
  const keys = ["pDwin", "pRwin", ...(row.pTie != null ? ["pTie"] : [])];
  const k = keys.reduce((a, b) => (row[b] > row[a] ? b : a));
  row[k] = Math.round((row[k] - (sum - 1)) * 1000) / 1000;
  if (row.pTie === 0) delete row.pTie;
  return true;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
const polls = readJson("public/data/polls-2028.json");
if (!polls?.matchups?.length) {
  console.error("public/data/polls-2028.json missing or empty; nothing to snapshot");
  process.exit(1);
}

function loadBaselines() {
  const b = readJson("public/data/baselines-2028.json");
  const districtsFile = readJson("src/data/district-results.json");
  if (b?.president?.["2024"]?.states && b?.president?.["2020"]?.states) {
    // Exactly as the pages build it (baselinesFrom in src/lib/f2028-main/forecastData.ts): two-party D and R by state
    // and nationally from the baselines file, Maine and Nebraska districts from src/data/district-results.json.
    const dr = (v) => (v ? { D: v.D, R: v.R } : null);
    const pres = (abbr, year) => dr(b.president[String(year)]?.states?.[abbr]);
    const national = { 2020: dr(b.president["2020"].national) ?? { D: 0, R: 0 }, 2024: dr(b.president["2024"].national) ?? { D: 0, R: 0 } };
    if (districtsFile) return { baselines: M.buildBaselines(pres, national, districtsFile), from: "public/data/baselines-2028.json + src/data/district-results.json" };
    // Without district-results.json: districts from the baselines file when it carries them ("ME-2"), else the state.
    const districts = Object.fromEntries(
      ["2020", "2024"].map((y) => [
        y,
        Object.fromEntries(UNITS.filter((u) => u.district).map((u) => [u.code, b.president[y].states[u.code] ?? districtsFile?.[y]?.[u.code] ?? { ...pres(u.state, +y), total: 0 }])),
      ]),
    );
    return { baselines: M.buildBaselines(pres, national, districts), from: "public/data/baselines-2028.json" };
  }
  const elections = readJson("src/data/elections.json");
  if (!elections) throw new Error("neither public/data/baselines-2028.json nor src/data/elections.json is available");
  const pres = (abbr, year) => elections.states_data?.[abbr]?.[year]?.president?.parties ?? null;
  const national = { 2020: elections.us["2020"].president.parties, 2024: elections.us["2024"].president.parties };
  const districts =
    districtsFile ??
    Object.fromEntries(["2020", "2024"].map((y) => [y, Object.fromEntries(UNITS.filter((u) => u.district).map((u) => [u.code, { ...pres(u.state, +y), total: 0 }]))]));
  return { baselines: M.buildBaselines(pres, national, districts), from: "src/data/elections.json" + (districtsFile ? " + src/data/district-results.json" : "") };
}
const { baselines, from } = loadBaselines();
const modelHash = createHash("sha1").update(readFileSync(join(ROOT, "src/lib/forecast/model.ts"))).update(readFileSync(join(ROOT, "src/lib/forecast/units.ts"))).digest("hex").slice(0, 8);

// ---------------------------------------------------------------------------
// One snapshot
// ---------------------------------------------------------------------------
/** The polls file as it stood on `day`: only polls whose field period had ended by then. */
function asOfFile(day) {
  const keep = (list) => (list ?? []).filter((p) => p.end && p.end <= day);
  const matchups = polls.matchups
    .map((m) => ({ ...m, national: keep(m.national), states: Object.fromEntries(Object.entries(m.states ?? {}).map(([k, v]) => [k, keep(v)]).filter(([, v]) => v.length)) }))
    .filter((m) => m.national.length || Object.keys(m.states).length);
  return { ...polls, matchups, primaries: { D: keep(polls.primaries?.D), R: keep(polls.primaries?.R) } };
}

/**
 * One snapshot. `live` = made on its own day: then the model sees what the page sees right now (the whole poll file,
 * asOf = the current time; the model works on asOf's UTC calendar day, as the page does with new Date()). Back-filled
 * days use the polls that had ended by that day and noon UTC of it.
 */
export function snapshot(day, sims, live = false) {
  const asOf = live ? new Date() : new Date(day + "T12:00:00Z");
  const file = live ? polls : asOfFile(day);
  const def = M.defaultMatchup(file, asOf);
  if (!def) return null;
  const cutoff = addDays(day, -WINDOW_DAYS);
  const keys = file.matchups.filter((m) => m.national.some((p) => p.end >= cutoff)).map((m) => m.key);
  if (!keys.includes(def.key)) keys.unshift(def.key);
  const base = M.defaultScenario(file, asOf);
  const matchups = [];
  for (const key of keys) {
    const f = M.forecast(file, baselines, { ...base, matchupKey: key, base: "polls" }, asOf, sims ? { sims } : undefined);
    if (f.matchup.key !== key) continue; // the model fell back to another matchup: nothing to record for this key
    const probs = roundProbs(f.sims.pDwin, f.sims.pRwin, f.sims.pTie);
    const row = {
      key,
      label: f.matchup.label,
      national: r1(f.nationalMargin),
      evD: r1(f.sims.meanD),
      evR: r1(TOTAL_EV - f.sims.meanD),
      ...(({ pDwin, pRwin }) => ({ pDwin, pRwin }))(probs),
      polls: f.national.polls,
      ev80: [f.sims.p10D, f.sims.p90D],
    };
    if (probs.pTie > 0) row.pTie = probs.pTie;
    if (f.tippingPoint) row.tip = f.tippingPoint;
    matchups.push(row);
  }
  // Most-polled first, the default matchup at the top.
  matchups.sort((a, b) => (b.key === def.key) - (a.key === def.key) || b.polls - a.polls || a.key.localeCompare(b.key));
  return { date: day, matchups, defaultKey: def.key, model: modelHash };
}

// ---------------------------------------------------------------------------
// History file
// ---------------------------------------------------------------------------
let history = { generatedAt: null, snapshots: [] };
if (existsSync(OUT)) {
  try {
    history = JSON.parse(readFileSync(OUT, "utf8"));
    if (!Array.isArray(history.snapshots)) throw new Error("no snapshots array");
  } catch (e) {
    // Never overwrite a history we cannot read: it may be the only copy.
    console.error(`cannot read ${OUT} (${e.message}); leaving it alone`);
    process.exit(1);
  }
}
const before = history.snapshots.length;
// Older rows rounded each probability on its own; re-round them so pDwin + pRwin + pTie is exactly 1.
let reRounded = 0;
for (const s of history.snapshots) for (const m of s.matchups ?? []) if (fixRowRounding(m)) reRounded++;
if (reRounded) console.log(`re-rounded ${reRounded} stored matchup rows so pDwin + pRwin + pTie = 1`);
const byDate = new Map(history.snapshots.map((s) => [s.date, s]));
const today = opt("date") ?? centralDate(new Date());
const t0 = performance.now();

// Today (live, replaces any snapshot for the same date).
const live = snapshot(today, SIMS_LIVE, !opt("date"));
if (live) byDate.set(today, live);
else console.warn(`no matchup with polls as of ${today}`);

// Back-fill.
let filled = 0;
if (!flag("no-backfill")) {
  const first = polls.matchups.flatMap((m) => m.national.map((p) => p.end)).filter(Boolean).sort()[0];
  const dailyFrom = addDays(today, -DAILY_DAYS);
  for (let d = first; d < today; d = addDays(d, 1)) {
    const weekly = d < dailyFrom;
    if (weekly && daysBetween(d, dailyFrom) % 7 !== 0) continue;
    const have = byDate.get(d);
    if (have && (!have.reconstructed || !flag("rebuild"))) continue;
    const s = snapshot(d, SIMS_BACKFILL);
    if (!s) continue;
    s.reconstructed = true;
    byDate.set(d, s);
    filled++;
  }
  // Keep reconstructed snapshots older than the daily window to one a week (on the same weekly grid).
  for (const [d, s] of byDate) {
    if (s.reconstructed && d < dailyFrom && daysBetween(d, dailyFrom) % 7 !== 0) byDate.delete(d);
  }
}

const snapshots = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
if (snapshots.filter((s) => !s.reconstructed).length < history.snapshots.filter((s) => !s.reconstructed).length) {
  console.error("refusing to write: the new history has fewer live snapshots than the old one");
  process.exit(1);
}
const out = { generatedAt: new Date().toISOString(), snapshots };
const text = JSON.stringify(out);
writeFileSync(OUT + ".tmp", text + "\n");
renameSync(OUT + ".tmp", OUT);
const top = live?.matchups?.[0];
console.log(
  `forecast-history: ${snapshots.length} snapshots (${snapshots.filter((s) => s.reconstructed).length} reconstructed; was ${before}), ${filled} back-filled, ` +
    `${(text.length / 1024).toFixed(1)} KB, ${Math.round(performance.now() - t0)} ms; baselines from ${from}; model ${modelHash}`,
);
if (top) console.log(`today ${today}: ${top.label} D ${(top.pDwin * 100).toFixed(1)}%, EV ${top.evD}–${top.evR}, national ${top.national > 0 ? "D+" : "R+"}${Math.abs(top.national)} (${live.matchups.length} matchups)`);
