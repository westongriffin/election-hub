#!/usr/bin/env node
// Seats by party for every state legislative chamber from Wikipedia's yearly summary pages
// ("2024 United States state legislative elections"), for the years the Klarner returns do not cover.
// Writes data/raw/wikipedia/legislature-seats.json.
//
// Every parsed chamber is checked against the chamber's known size (CHAMBER_SIZE): seats after the election plus
// vacancies must add up to it, or the chamber is dropped with a log line instead of storing wrong numbers. Tables
// that use rowspans to show coalitions (Alaska) or that cover only special elections fail this check by design.
// Seats before the election are kept only when they add up too.
import fs from "node:fs";
import path from "node:path";
import { STATE_NAMES, maskNested, stripRefs, wikitextMany } from "./wiki.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const OUT = path.join(ROOT, "data", "raw", "wikipedia", "legislature-seats.json");
const YEARS = process.argv.slice(2).map(Number).filter(Boolean);
const years = YEARS.length ? YEARS : [2023, 2024, 2025];
const ABBR_BY_NAME = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n, a]));

// Seats in each of the 99 chambers (2023 onward): [senate, house]. Nebraska's unicameral Legislature is stored as
// "house". The lower house is the Assembly in CA, NV, NY, WI, the General Assembly in NJ, and the House of Delegates
// in MD, VA, WV.
const CHAMBER_SIZE = {
  AL: [35, 105], AK: [20, 40], AZ: [30, 60], AR: [35, 100], CA: [40, 80], CO: [35, 65], CT: [36, 151], DE: [21, 41],
  FL: [40, 120], GA: [56, 180], HI: [25, 51], ID: [35, 70], IL: [59, 118], IN: [50, 100], IA: [50, 100], KS: [40, 125],
  KY: [38, 100], LA: [39, 105], ME: [35, 151], MD: [47, 141], MA: [40, 160], MI: [38, 110], MN: [67, 134], MS: [52, 122],
  MO: [34, 163], MT: [50, 100], NE: [null, 49], NV: [21, 42], NH: [24, 400], NJ: [40, 80], NM: [42, 70], NY: [63, 150],
  NC: [50, 120], ND: [47, 94], OH: [33, 99], OK: [48, 101], OR: [30, 60], PA: [50, 203], RI: [38, 75], SC: [46, 124],
  SD: [35, 70], TN: [33, 99], TX: [31, 150], UT: [29, 75], VT: [30, 150], VA: [40, 100], WA: [49, 98], WV: [34, 100],
  WI: [33, 99], WY: [31, 62],
};
{
  const n = Object.values(CHAMBER_SIZE).flat().filter(Boolean).length;
  if (n !== 99 || Object.keys(CHAMBER_SIZE).length !== 50) throw new Error(`CHAMBER_SIZE lists ${n} chambers in ${Object.keys(CHAMBER_SIZE).length} states; expected 99 in 50`);
}
const chamberSize = (abbr, chamber) => CHAMBER_SIZE[abbr]?.[chamber === "senate" ? 0 : 1] ?? null;

function partyBucket(label) {
  const p = label.toLowerCase();
  if (/democrat/.test(p)) return "D";
  if (/republican/.test(p)) return "R";
  return "O";
}

/** Remove templates, innermost first, so nested ones ({{efn|...[[x|y]]...}}) go entirely. */
function dropTemplates(s) {
  for (let guard = 0; guard < 20; guard++) {
    const next = s.replace(/\{\{[^{}]*\}\}/g, "");
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Text of a table cell: the part after its attribute separator ("style=... | 36"), with links unwrapped and templates removed. */
function cellText(raw) {
  const masked = maskNested(raw);
  const bar = masked.lastIndexOf("|");
  const content = (bar >= 0 ? masked.slice(bar + 1) : masked).replace(/\u0001/g, "|");
  return dropTemplates(stripRefs(content))
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/'''?/g, "")
    .trim();
}

function parsePage(text, year) {
  const out = {}; // abbr -> { house?: {...}, senate?: {...} }
  const clean = stripRefs(text);
  const sections = clean.split(/^===\s*([^=]+?)\s*===$/m); // [pre, name, body, name, body...]
  for (let i = 1; i < sections.length; i += 2) {
    const abbr = ABBR_BY_NAME[sections[i].trim()];
    if (!abbr) continue;
    const body = sections[i + 1];
    const tables = body.match(/\{\|[\s\S]*?\n\|\}/g) ?? [];
    for (const table of tables) {
      const cap = (table.match(/\|\+[^\n]*\|\s*([^\n]+)/) || table.match(/\|\+\s*([^\n]+)/) || [])[1] ?? "";
      const chamber = /senate/i.test(cap) ? "senate" : /house|assembly|legislature|delegates/i.test(cap) ? "house" : null;
      if (!chamber) continue;
      if (!/Before/i.test(table) || !/After/i.test(table)) continue;
      const header = (table.match(/^!.*$/gm) ?? []).map((h) => h.replace(/^!\s*/, "").replace(/.*\|\s*/, "").trim().toLowerCase());
      const iBefore = header.findIndex((h) => h.startsWith("before"));
      const iAfter = header.findIndex((h) => h.startsWith("after"));
      const seatsBefore = { D: 0, R: 0, O: 0 };
      const seats = { D: 0, R: 0, O: 0 };
      const vacant = { before: 0, after: 0 };
      let any = false;
      for (const row of table.split(/\n\|-/).slice(1)) {
        const cells = row.split(/\n[|!]/).slice(1).map(cellText);
        const partyCell = cells.find((c) => /^(Democratic|Republican|Independent|Progressive|Libertarian|Green|Forward|Vacan|Total)/i.test(c) || /(Democrat|Republican|Independent|Progressive|Libertarian|Green|Forward)/i.test(c));
        if (!partyCell) continue;
        const label = partyCell;
        if (/^total/i.test(label)) continue;
        const nums = cells.map((c) => (/^\d+$/.test(c) ? Number(c) : null));
        // Before/After are the first two numeric cells after the leader column when headers are unreliable.
        const numeric = nums.filter((n) => n != null);
        const before = iBefore >= 0 && nums[iBefore - 1] != null ? nums[iBefore - 1] : numeric[0];
        const after = iAfter >= 0 && nums[iAfter - 1] != null ? nums[iAfter - 1] : numeric[1];
        if (before == null && after == null) continue;
        if (/vacan/i.test(label)) {
          vacant.before += before ?? 0;
          vacant.after += after ?? 0;
          continue;
        }
        const b = partyBucket(label);
        seatsBefore[b] += before ?? 0;
        seats[b] += after ?? 0;
        any = true;
      }
      if (!any) continue;
      const size = chamberSize(abbr, chamber);
      const total = seats.D + seats.R + seats.O;
      if (size == null || total + vacant.after !== size) {
        console.warn(`  ${year} ${abbr} ${chamber}: dropped, seats ${JSON.stringify(seats)} (+${vacant.after} vacant) total ${total + vacant.after}, expected ${size}`);
        continue;
      }
      const totalBefore = seatsBefore.D + seatsBefore.R + seatsBefore.O + vacant.before;
      const rec = { seats, totalSeats: total, year };
      if (totalBefore === size) rec.seatsBefore = seatsBefore;
      else console.warn(`  ${year} ${abbr} ${chamber}: seats before dropped, total ${totalBefore}, expected ${size}`);
      (out[abbr] ||= {})[chamber] = rec;
    }
  }
  return out;
}

const result = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {};
const texts = await wikitextMany(years.map((y) => `${y} United States state legislative elections`));
for (const y of years) {
  const text = texts.get(`${y} United States state legislative elections`);
  if (!text) {
    console.warn("wiki: unavailable:", y);
    continue;
  }
  const parsed = parsePage(text, y);
  result[y] = parsed;
  console.log(`${y}: ${Object.keys(parsed).length} states, ${Object.values(parsed).reduce((a, s) => a + Object.keys(s).length, 0)} chambers`);
  for (const abbr of ["TX", "AZ", "NH", "VA", "NJ", "MA"]) if (parsed[abbr]) console.log("  ", abbr, JSON.stringify(parsed[abbr]));
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result));
console.log("wrote", path.relative(ROOT, OUT));
