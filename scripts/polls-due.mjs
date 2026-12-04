// Decide whether the 2028 poll refresh should run in this workflow run. The polls are refreshed once a day, on
// the first run at or after 7 a.m. Central time (America/Chicago, so daylight saving is handled). The hourly
// runs that refresh the 2026 results act as catch-ups when GitHub delays or drops the 7 a.m. run.
//
//   node scripts/polls-due.mjs [file]     prints "due=true" or "due=false" (and appends it to $GITHUB_OUTPUT)
//
// Manual runs (workflow_dispatch) always refresh; pushes never do (they deploy the polls already published).
// A scheduled run refreshes when it is past 7 a.m. Central and the file's checkedAt is from before today's 7 a.m.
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
  if (event === "workflow_dispatch") return { due: true, why: "manual run" };
  if (event !== "schedule") return { due: false, why: `${event || "local"} run: the published polls are kept` };
  let checkedAt = null;
  try {
    const f = JSON.parse(fs.readFileSync(file, "utf8"));
    checkedAt = f.checkedAt ?? f.generatedAt ?? null;
  } catch {}
  const now = new Date();
  const due = isDue(now, checkedAt);
  const n = central(now);
  return { due, why: `now ${n.date} ${String(n.hour).padStart(2, "0")}h Central, last checked ${checkedAt ?? "never"}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { due, why } = decide(process.env.GITHUB_EVENT_NAME, process.argv[2] ?? "public/data/polls-2028.json");
  console.log(`due=${due} (${why})`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `due=${due}\n`);
}
