// One canonical address per entity kind (and per 2028 sub-page), shared by scripts/test-routes.mjs (route round trips
// and data checks) and scripts/smoke-routes.mjs (every address opened in headless Chrome).
// Entity ids are real ones from public/data/, so a smoke run opens real pages: the poll release is read from the
// current polls-2028.json (poll ids change as polls are added), with a fixed fallback when the file is not built.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nameSlug } from "../src/lib/links.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public", "data");

/** A national release id from polls-2028.json ("<pollster slug>-<end date>", src/lib/f2028-trends/polls.ts releaseIdOf). */
function canonicalPoll() {
  try {
    const f = JSON.parse(fs.readFileSync(path.join(DATA, "polls-2028.json"), "utf8"));
    const polls = (f.matchups ?? []).flatMap((m) => m.national ?? []).filter((p) => p?.pollster && /^\d{4}-\d{2}-\d{2}$/.test(p.end ?? ""));
    // Emerson's newest national poll when there is one (the pollster page below), else the newest poll
    const pick = (list) => list.sort((a, b) => b.end.localeCompare(a.end))[0];
    const p = pick(polls.filter((x) => nameSlug(x.pollster) === "emerson-college")) ?? pick(polls);
    if (p) return { poll: `${nameSlug(p.pollster) || "pollster"}-${p.end}`, pollster: nameSlug(p.pollster) || "pollster" };
  } catch {
    /* not built: fixed ids below */
  }
  return { poll: "emerson-college-2026-08-17", pollster: "emerson-college" };
}
const POLL = canonicalPoll();

export const CANONICAL = [
  "#/us",
  "#/us?office=senate&year=2022",
  "#/state/PA",
  "#/state/PA?office=senate&year=2022",
  "#/state/PA?office=house&year=2024&sort=margin&dir=desc",
  "#/state/PA/office/attorney_general",
  "#/state/PA/office/attorney_general?year=2020",
  "#/office/governor",
  "#/office/governor?year=2022",
  "#/state/PA/registration",
  "#/state/PA/turnout",
  "#/us/registration",
  "#/us/turnout",
  "#/race/2022-PA-house-07",
  "#/race/2020-GA-senate-special-runoff",
  "#/race/2024-US-president",
  "#/race/2024-CA-ballot_measure-prop-1",
  "#/race/2022-NC-local-alamance-county-sheriff",
  "#/race/2002-AL-treasurer-runoff-d",
  "#/race/2010-AL-attorney_general-primary-r",
  "#/race/2025-GA-public_service_commission-district-2-special",
  "#/race/2022-AK-house-00",
  "#/district/NY-14",
  "#/district/NY-14?era=2012",
  "#/district/AK-00",
  "#/district/AK-00?era=2022",
  "#/candidate/bernie-sanders",
  "#/candidate/bioguide/S000033",
  "#/party/G",
  "#/party/D?office=senate&year=2022&state=PA",
  "#/year/2022",
  "#/balance/2026/senate",
  "#/balance/2026/house?party=D&status=leading",
  "#/balance/2022/governor",
  "#/source",
  "#/source/medsl-house",
  "#/county/42101",
  "#/county/42101?office=president&year=2024",
  "#/local/NC/2022",
  "#/search",
  "#/search?q=sanders",
  "#/2028",
  "#/2028?m=Vance%7CNewsom&s=2&o=PA:R,ME-2:T",
  "#/2028/national",
  "#/2028/national?m=Vance%7CNewsom",
  "#/2028/state/PA",
  "#/2028/state/ME-2?m=Vance%7CNewsom&s=2",
  "#/2028/ev",
  "#/2028/ev?side=D",
  "#/2028/odds",
  "#/2028/candidate/jd-vance",
  `#/2028/poll/${POLL.poll}`,
  `#/2028/pollster/${POLL.pollster}`,
  "#/2028/primaries",
  "#/2028/approval",
  "#/2028/markets",
  "#/2028/history",
  "#/2028/senate",
  "#/2028/house",
  "#/2028/governor",
  "#/2028/embed?m=Vance%7CNewsom",
];
