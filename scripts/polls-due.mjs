// Decide whether a daily data refresh should run in this workflow run: the 2028 polls and, until the count is
// final, the 2026 results. Each refreshes once a day, on the first run at or after 7 a.m. Central time
// (America/Chicago, so daylight saving is handled). The later daily crons catch up when GitHub delays or drops
// the 7 a.m. run.
//
//   node scripts/polls-due.mjs [file] [name]   prints "<name>=true|false" (default name "due") and appends it to
//                                              $GITHUB_OUTPUT
//
// Manual runs (workflow_dispatch) always refresh; pushes never do (they deploy the data already published).
// A scheduled run refreshes when it is past 7 a.m. Central and the file's checkedAt (or generatedAt) is from
// before today's 7 a.m. A 2026 results file whose Open America count is final is never due again.
import fs from "node:fs";

export const ZONE = "America/Chicago";
export const HOUR = 7;

/** { date: "YYYY-MM-DD", hour } of an instant in Central time. */
export function central(when) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(when)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** True when `now` is at or after today's 7 a.m. Central and `checkedAt` (ISO or null) is before it. */
export function isDue(now, checkedAt) {
  const n = central(now);
  if (n.hour < HOUR) return false;
  if (!checkedAt) return true;
  const t = new Date(checkedAt);
  if (Number.isNaN(t.getTime())) return true;
  const c = central(t);
  return c.date < n.date || (c.date === n.date && c.hour < HOUR);
}

function decide(event, file) {
  let f = null;
  try {
    f = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  if (f?.openamerica?.final === true) return { due: false, why: "the count is final" };
  if (event === "workflow_dispatch") return { due: true, why: "manual run" };
  if (event !== "schedule") return { due: false, why: `${event || "local"} run: the published data is kept` };
  const checkedAt = f?.checkedAt ?? f?.generatedAt ?? null;
  const now = new Date();
  const due = isDue(now, checkedAt);
  const n = central(now);
  return { due, why: `now ${n.date} ${String(n.hour).padStart(2, "0")}h Central, last checked ${checkedAt ?? "never"}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const name = process.argv[3] ?? "due";
  const { due, why } = decide(process.env.GITHUB_EVENT_NAME, process.argv[2] ?? "public/data/polls-2028.json");
  console.log(`${name}=${due} (${why})`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${due}\n`);
}
