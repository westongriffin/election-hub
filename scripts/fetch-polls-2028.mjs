// Fetch 2028 presidential polling from Wikipedia and write public/data/polls-2028.json (PollsFile in
// src/lib/forecast/types.ts), plus the Maine/Nebraska congressional-district results the forecast uses as
// baselines (src/data/district-results.json).
//
//   node scripts/fetch-polls-2028.mjs            fetch from Wikipedia (one batch request)
//   node scripts/fetch-polls-2028.mjs --load DIR read cached wikitext from DIR/<Title_with_underscores>.txt
//   node scripts/fetch-polls-2028.mjs --save DIR also write the fetched wikitext to DIR
//   node scripts/fetch-polls-2028.mjs --force    write the parsed polls even when the partial-failure guard trips
//
// Keeps the last good data: when the fetch fails or yields no matchups, the polls file is left unchanged and
// the script exits 0 with a warning. Against partial failure, each part of the file (general election, D
// primaries, R primaries) keeps the previous file's data when its poll count (national general-election polls, or
// that party's primary polls) drops by more than 30%, or when one of its tables logged "table layout not
// recognised"; --force overrides this. District results are written only when they pass validation; when the
// state pages are present but the tables do not validate, the script exits 1 with the reason.
//
// District results are raw vote counts from the "By congressional district" tables. If a table ever gives only
// percentages, D and R are stored as percentages with total 100 (two-party margins come out the same).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wikitextMany, STATE_NAMES } from "./wiki.mjs";
import { parseTables, grid, headings, headingChain, plainText, expandNamedNotes } from "./wikitable.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POLLS_OUT = path.join(ROOT, "public/data/polls-2028.json");
const DISTRICTS_OUT = path.join(ROOT, "src/data/district-results.json");

const MAIN = "2028 United States presidential election";
const PRIMARY = {
  D: "Nationwide opinion polling for the 2028 Democratic Party presidential primaries",
  R: "Nationwide opinion polling for the 2028 Republican Party presidential primaries",
};
const STATE_PAGES = {
  "2020": { ME: "2020 United States presidential election in Maine", NE: "2020 United States presidential election in Nebraska" },
  "2024": { ME: "2024 United States presidential election in Maine", NE: "2024 United States presidential election in Nebraska" },
};
const NOMINEES = { "2020": { D: "Biden", R: "Trump" }, "2024": { D: "Harris", R: "Trump" } };
const PRIMARY_KEEP_DAYS = 730;
const PRIMARY_CAP = 400;
const MAX_DROP = 0.3; // keep the previous part when its poll count falls by more than this fraction

const wikiUrl = (title) => "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/");
const DAY = 86_400_000;
const todayIso = new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Field parsers
// ---------------------------------------------------------------------------

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const monthNum = (s) => MONTHS[s.toLowerCase().replace(/\.$/, "").slice(0, s.toLowerCase().startsWith("sept") ? 4 : 3)] ?? null;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** "August 16–17, 2026", "August 29 – September 2, 2025", "December 23, 2024", "Dec 17–20, 2024",
 *  "December 28, 2025 – January 3, 2026" -> { start, end } (ISO), or null. */
export function parseDates(text) {
  let t = text.replace(/[-—−‐-―]|&ndash;|&mdash;/g, "–").replace(/\s+/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").trim();
  // "September 3, 8–10, 2026" (non-contiguous field days): start at the first day.
  t = t.replace(/^([A-Za-z]+\.?\s+\d{1,2})(?:,\s*\d{1,2})+(?=\s*–)/, "$1");
  const [leftRaw, rightRaw] = t.split(/\s*–\s*/, 2).map((x) => x?.trim());
  const one = (s) => {
    // [Month] [D][, YYYY]
    const m = s.match(/^(?:([A-Za-z]{3,9})\.?\s+)?(\d{1,2})(?:,?\s+(\d{4}))?$/);
    if (!m) return null;
    return { month: m[1] ? monthNum(m[1]) : null, day: Number(m[2]), year: m[3] ? Number(m[3]) : null };
  };
  const monthYear = (s) => {
    const m = s.match(/^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
    return m ? { month: monthNum(m[1]), year: Number(m[2]) } : null;
  };
  if (!rightRaw) {
    const a = one(leftRaw);
    if (a?.month && a.year) return { start: iso(a.year, a.month, a.day), end: iso(a.year, a.month, a.day) };
    const my = monthYear(leftRaw);
    if (my?.month) {
      const last = new Date(Date.UTC(my.year, my.month, 0)).getUTCDate();
      return { start: iso(my.year, my.month, 1), end: iso(my.year, my.month, last) };
    }
    return null;
  }
  const b = one(rightRaw);
  const a = one(leftRaw);
  if (!a || !b || !b.year) return null;
  const endMonth = b.month ?? a.month;
  if (!endMonth || !a.month && !b.month) return null;
  const startMonth = a.month ?? endMonth;
  let startYear = a.year ?? b.year;
  if (!a.year && (startMonth > endMonth || (startMonth === endMonth && a.day > b.day))) startYear -= 1;
  const start = iso(startYear, startMonth, a.day);
  const end = iso(b.year, endMonth, b.day);
  if (!validIso(start) || !validIso(end) || start > end) return null;
  return { start, end };
}

function validIso(s) {
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** "1,000 (LV)" -> { sample: 1000, population: "LV" }. */
export function parseSample(text) {
  const n = text.match(/(\d[\d,]*)/);
  const p = text.match(/\(\s*(LV|RV|A|V)\b/i);
  const sample = n ? Number(n[1].replace(/,/g, "")) : null;
  return { sample: sample && sample > 0 ? sample : null, population: p ? p[1].toUpperCase() : null };
}

/** "45%", "42.1%", "<1%" -> number; "–", "", "*" -> null. */
export function parsePct(text) {
  const t = text.replace(/\s+/g, "").replace(/%/g, "");
  if (!t || /^[–—\-−]+$/.test(t)) return null;
  if (/^<1(\.0)?$/.test(t) || /^<0\.5$/.test(t)) return 0.5;
  const m = t.match(/^(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1]) : null;
}

/** Pollster name and URL from a cell: [url Text] -> Text, url; [[A|B]] -> B; refs give a fallback URL. */
function pollsterOf(cell) {
  const ext = cell.raw.match(/\[(https?:\/\/[^\s\]]+)\s+[^\]]*\]/);
  let url = ext ? ext[1] : null;
  if (!url) {
    for (const ref of cell.refs) {
      const u = ref.match(/\burl\s*=\s*(https?:\/\/[^\s|}]+)/i) ?? ref.match(/\[(https?:\/\/[^\s\]]+)/);
      if (u) {
        url = u[1].trim();
        break;
      }
    }
  }
  return { pollster: normalisePollster(cell.text.replace(/\s*\((?:archived|dead link)[^)]*\)\s*/gi, "")), url };
}

// Pollster names as Wikipedia editors spell them -> the firm's common display form. Whole names first, then
// single-firm aliases inside a "Firm/Partner" name. Partner suffixes ("/Financial Times", "/The Center Square")
// stay: they are distinct sponsored polls.
const POLLSTER_ALIASES = {
  "UMass/YouGov": "UMass Lowell/YouGov",
  "Economist/YouGov": "The Economist/YouGov",
  "YouGov/Economist": "The Economist/YouGov",
  "YouGov/Yahoo": "Yahoo/YouGov",
  "YouGov/BGSU": "BGSU/YouGov",
  "Bowling Green State University/YouGov": "BGSU/YouGov",
  "JL Partners/Daily Mail": "Daily Mail/J.L. Partners",
  "Noble Predictive Insights/The Center Square": "The Center Square/Noble Predictive Insights",
  "Harvard Harris": "Harvard CAPS/Harris",
};
const FIRM_ALIASES = {
  "Focal Data": "Focaldata",
  "Noble Predictive Insight": "Noble Predictive Insights",
  "Rainey Center": "The Rainey Center",
  Zogby: "Zogby Analytics",
  "Atlas Intel": "AtlasIntel",
  "McLauglin & Associates": "McLaughlin & Associates",
  "JL Partners": "J.L. Partners",
  Leger360: "Leger",
};

export function normalisePollster(name) {
  const t = name.replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").trim();
  if (POLLSTER_ALIASES[t]) return POLLSTER_ALIASES[t];
  return t
    .split("/")
    .map((part) => FIRM_ALIASES[part] ?? part)
    .join("/");
}

const NON_CANDIDATE = /^(undecided|other|others|someone else|none|no one|wouldn'?t vote|would not vote|not sure|don'?t know|lead|margin|refused|no opinion|neither)/i;

// ---------------------------------------------------------------------------
// General election
// ---------------------------------------------------------------------------

const unparsed = [];

/** Unit code for a statewide heading: "Nevada" -> NV, "Maine's 2nd congressional district" -> ME-2. */
function unitOfHeading(title) {
  const t = title.replace(/\s+/g, " ").trim();
  const byName = Object.entries(STATE_NAMES).find(([, n]) => n.toLowerCase() === t.toLowerCase());
  if (byName) return byName[0];
  if (/^(district of columbia|washington,? d\.?c\.?)$/i.test(t)) return "DC";
  const d = t.match(/^(Maine|Nebraska)(?:'s)?\s+(\d)(?:st|nd|rd|th)?\s+(?:congressional\s+)?district/i) ?? t.match(/^(Maine|Nebraska)\s+(?:CD|district)[\s-]*(\d)$/i);
  if (d) return `${d[1].toLowerCase() === "maine" ? "ME" : "NE"}-${d[2]}`;
  return null;
}

/** Candidates from a matchup title: "JD Vance vs. Gavin Newsom vs. Aaron Rodgers as an Independent". */
function titleParts(title) {
  return title.split(/\s+vs\.?\s+/i).map((p) => {
    const ind = /\bas an? independent\b/i.test(p);
    const lib = /\bas an? libertarian\b/i.test(p);
    const green = /\bas an? green\b/i.test(p);
    return { name: p.replace(/\s+as an?\s+[A-Za-z ]+$/i, "").trim(), party: ind || lib || green ? "I" : null };
  });
}

function stripDisambig(page) {
  return page.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

/** Column layout of a poll table: indexes of pollster/date/sample, candidates, undecided. */
function layout(g, nHeader, title) {
  const width = Math.max(...g.slice(0, nHeader).map((r) => r.length));
  const cols = { pollster: -1, date: -1, sample: -1, undecided: -1, candidates: [] };
  const parts = title ? titleParts(title) : [];
  for (let c = 0; c < width; c++) {
    // The top-most header cell with text names the column.
    const cell = g.slice(0, nHeader).map((r) => r[c]).find((x) => x && x.text);
    if (!cell) continue;
    if (cols.candidates.some((k) => k.cell === cell) || [cols.pollster, cols.date, cols.sample, cols.undecided].some((i) => i >= 0 && g[0][i] === cell)) continue;
    const text = cell.text;
    if (/poll source|pollster/i.test(text)) cols.pollster = c;
    else if (/date/i.test(text)) cols.date = c;
    else if (/sample/i.test(text)) cols.sample = c;
    else if (/margin of error/i.test(text)) continue;
    else if (/^undecided/i.test(text)) cols.undecided = c;
    else if (NON_CANDIDATE.test(text)) continue;
    else cols.candidates.push({ col: c, cell });
  }
  return { ...cols, parts };
}

function candidateOf(cell, parts, index, count) {
  const link = cell.raw.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
  const page = link ? stripDisambig(link[1].trim()) : null;
  const short = plainText(link ? (link[2] ?? link[1]) : cell.text.replace(/\s*\([RDIL]\)\s*$/, "")).trim();
  const partyTag = cell.text.match(/\((R|D|I|L|G)\)/);
  const fromTitle = parts.find((p) => p.name === page || p.name.endsWith(" " + short) || p.name === short);
  let party = partyTag ? ({ R: "R", D: "D", I: "I", L: "I", G: "I" })[partyTag[1]] : (fromTitle?.party ?? null);
  if (!party) party = count === 2 ? (index === 0 ? "R" : "D") : index === 0 ? "R" : index === 1 ? "D" : "I";
  const name = fromTitle?.name ?? page ?? short;
  return { name, short, party };
}

const PARTY_ORDER = { R: 0, D: 1, I: 2 };

/** Parse one general-election poll table. Returns { candidates, polls } or null. */
function parseGeneralTable(table, title, geo, context) {
  const g = grid(table.rows);
  let nHeader = 0;
  while (nHeader < g.length && g[nHeader].every((c) => c?.header)) nHeader += 1;
  if (!nHeader) return null;
  const L = layout(g, nHeader, title);
  if (L.pollster < 0 || L.date < 0 || L.candidates.length < 2) {
    unparsed.push({ part: "general", context, reason: "table layout not recognised", raw: g[0].map((c) => c?.text).join(" | ") });
    return null;
  }
  const candidates = L.candidates.map((k, i) => candidateOf(k.cell, L.parts, i, L.candidates.length));
  const key = [...candidates].sort((a, b) => PARTY_ORDER[a.party] - PARTY_ORDER[b.party]).map((c) => c.short).join("|");
  const polls = [];
  let dividers = 0;
  for (let r = nHeader; r < g.length; r++) {
    const row = g[r];
    if (!row || row.every((c) => c?.header)) continue;
    const rawRow = [...new Set(row)].map((c) => c?.raw ?? "").join(" || ");
    if (row.some((c) => c && c.colspan >= 3)) {
      dividers += 1;
      continue;
    }
    const pc = row[L.pollster];
    const { pollster, url } = pc ? pollsterOf(pc) : { pollster: "", url: null };
    const dates = row[L.date] ? parseDates(row[L.date].text) : null;
    if (!pollster || !dates) {
      unparsed.push({ context, reason: !pollster ? "no pollster" : "date", raw: rawRow });
      continue;
    }
    const { sample, population } = L.sample >= 0 && row[L.sample] ? parseSample(row[L.sample].text) : { sample: null, population: null };
    const results = [];
    let bad = false;
    L.candidates.forEach((k, i) => {
      const pct = row[k.col] ? parsePct(row[k.col].text) : null;
      if (pct == null) bad = true;
      else results.push({ name: candidates[i].name, party: candidates[i].party, pct });
    });
    if (bad) {
      unparsed.push({ context, reason: "candidate share", raw: rawRow });
      continue;
    }
    const undecided = L.undecided >= 0 && row[L.undecided] ? parsePct(row[L.undecided].text) : null;
    polls.push({ id: `${pollster}|${dates.end}|${key}|${geo}`, pollster, url, start: dates.start, end: dates.end, sample, population, results, undecided });
  }
  return { key, candidates, polls, dividers };
}

function sortPolls(polls) {
  return polls.sort((a, b) => (a.end === b.end ? (a.start === b.start ? 0 : a.start < b.start ? 1 : -1) : a.end < b.end ? 1 : -1));
}

/** Drop rows Wikipedia lists twice (same pollster, dates, sample, population and numbers). */
function dropExactDuplicates(polls) {
  const seen = new Set();
  return polls.filter((p) => {
    const k = JSON.stringify([p.pollster, p.start, p.end, p.sample, p.population, p.results, p.undecided ?? null]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function uniqueIds(polls) {
  const seen = new Map();
  for (const p of polls) {
    const n = (seen.get(p.id) ?? 0) + 1;
    seen.set(p.id, n);
    if (n > 1) p.id = `${p.id}#${n}`;
  }
}

function parseGeneral(text) {
  const hs = headings(text);
  const op = hs.find((h) => h.level === 2 && /^opinion polling$/i.test(h.title));
  if (!op) throw new Error("no '== Opinion polling ==' section");
  const ge = hs.find((h) => h.level === 3 && /^general election$/i.test(h.title) && h.start >= op.start && h.start < op.end);
  if (!ge) throw new Error("no '=== General election ===' section");
  const matchups = new Map();
  let dividers = 0;
  for (const table of parseTables(text.slice(ge.start, ge.end))) {
    const offset = ge.start + table.start;
    const chain = headingChain(hs, offset).filter((h) => h.level > ge.level);
    const scope = chain.find((h) => h.level === ge.level + 1);
    const matchHead = [...chain].reverse().find((h) => /\svs\.?\s/i.test(h.title));
    if (!scope || !matchHead) {
      unparsed.push({ context: chain.map((h) => h.title).join(" > ") || "(general election)", reason: "table outside a matchup heading", raw: "" });
      continue;
    }
    let geo = "US";
    if (/^state/i.test(scope.title)) {
      const stateHead = chain.filter((h) => h.level > scope.level && h.level < matchHead.level).map((h) => unitOfHeading(h.title)).find(Boolean);
      if (!stateHead) {
        unparsed.push({ context: chain.map((h) => h.title).join(" > "), reason: "unknown state heading", raw: "" });
        continue;
      }
      geo = stateHead;
    } else if (!/^nation/i.test(scope.title)) continue;
    const context = `${geo} ${matchHead.title}`;
    const parsed = parseGeneralTable(table, matchHead.title, geo, context);
    if (!parsed) continue;
    dividers += parsed.dividers;
    let m = matchups.get(parsed.key);
    if (!m) {
      m = { key: parsed.key, label: matchHead.title, candidates: parsed.candidates, national: [], states: {} };
      matchups.set(parsed.key, m);
    }
    if (geo === "US") {
      m.label = matchHead.title;
      m.national.push(...parsed.polls);
    } else (m.states[geo] ??= []).push(...parsed.polls);
  }
  for (const m of matchups.values()) {
    m.national = dropExactDuplicates(m.national);
    sortPolls(m.national);
    uniqueIds(m.national);
    for (const code of Object.keys(m.states)) {
      m.states[code] = dropExactDuplicates(m.states[code]);
      sortPolls(m.states[code]);
      uniqueIds(m.states[code]);
    }
  }
  return { matchups: [...matchups.values()], dividers };
}

// ---------------------------------------------------------------------------
// Primaries
// ---------------------------------------------------------------------------

/** Rows of one poll: consecutive rows sharing the pollster cell (rowspan) are variants of the same poll. Keep
 *  one: drop open-ended-question variants, then prefer a variant without a share for the ineligible Donald Trump,
 *  else the first. Returns the row indexes to keep and the number of variants dropped. */
function pickVariants(g, nHeader, L, names) {
  const trumpCols = L.candidates.filter((k, i) => /^donald trump$/i.test(names[i])).map((k) => k.col);
  const keep = [];
  let dropped = 0;
  for (let r = nHeader; r < g.length; ) {
    const pc = g[r]?.[L.pollster];
    let end = r + 1;
    while (pc && pc.rowspan > 1 && end < g.length && g[end]?.[L.pollster] === pc) end += 1;
    const variants = [];
    for (let v = r; v < end; v++) if (g[v] && !g[v].every((c) => c?.header)) variants.push(v);
    if (variants.length <= 1) keep.push(...variants);
    else {
      // The row's own cells (not the ones spanning the whole group) carry the variant's notes.
      const own = (v) => [...new Set(g[v])].filter((c) => c && c.rowspan === 1);
      const closed = variants.filter((v) => !own(v).some((c) => /open-ended/i.test(c.src ?? "")));
      const pool = closed.length ? closed : variants;
      const noTrump = pool.filter((v) => !trumpCols.some((c) => g[v][c] && parsePct(g[v][c].text) != null));
      keep.push(noTrump[0] ?? pool[0]);
      dropped += variants.length - 1;
    }
    r = end;
  }
  return { keep, dropped };
}

function parsePrimaries(rawText, party) {
  // Reused named notes ({{efn|name=caps}}) get their text, so the "Sample size of full poll" check sees them.
  const text = expandNamedNotes(rawText);
  const hs = headings(text);
  const out = [];
  let variantsDropped = 0;
  const cutoff = new Date(Date.parse(todayIso) - PRIMARY_KEEP_DAYS * DAY).toISOString().slice(0, 10);
  for (const table of parseTables(text)) {
    const chain = headingChain(hs, table.start);
    // Poll tables sit under year headings (== 2026 ==); skip aggregation and head-to-head tables.
    if (!chain.some((h) => /^\d{4}$/.test(h.title))) continue;
    const g = grid(table.rows);
    let nHeader = 0;
    while (nHeader < g.length && g[nHeader].every((c) => c?.header)) nHeader += 1;
    if (!nHeader) continue;
    const L = layout(g, nHeader, null);
    const context = `${party} primary ${chain.map((h) => h.title).join(" > ")}`;
    if (L.pollster < 0 || L.date < 0 || !L.candidates.length) {
      unparsed.push({ part: party, context, reason: "table layout not recognised", raw: g[0].map((c) => c?.text).join(" | ") });
      continue;
    }
    const names = L.candidates.map((k) => k.cell.text.replace(/\s+/g, " ").trim());
    const { keep, dropped } = pickVariants(g, nHeader, L, names);
    variantsDropped += dropped;
    for (const r of keep) {
      const row = g[r];
      if (!row || row.every((c) => c?.header)) continue;
      if (row.some((c) => c && c.colspan >= 3)) continue; // divider (e.g. an event row)
      const rawRow = [...new Set(row)].map((c) => c?.raw ?? "").join(" || ");
      const pc = row[L.pollster];
      const { pollster, url } = pc ? pollsterOf(pc) : { pollster: "", url: null };
      const dates = row[L.date] ? parseDates(row[L.date].text) : null;
      if (!pollster || !dates) {
        unparsed.push({ context, reason: !pollster ? "no pollster" : "date", raw: rawRow.slice(0, 300) });
        continue;
      }
      if (dates.end < cutoff) continue;
      const sc = L.sample >= 0 ? row[L.sample] : null;
      let { sample, population } = sc ? parseSample(sc.text) : { sample: null, population: null };
      // A full-poll sample size for a party subsample overstates the poll's weight: leave it unknown.
      if (sc && /sample size of full poll/i.test(sc.src ?? "")) sample = null;
      const results = [];
      L.candidates.forEach((k, i) => {
        const pct = row[k.col] ? parsePct(row[k.col].text) : null;
        if (pct != null) results.push({ name: names[i], pct });
      });
      if (!results.length) {
        unparsed.push({ context, reason: "no candidate shares", raw: rawRow.slice(0, 300) });
        continue;
      }
      out.push({ pollster, url, start: dates.start, end: dates.end, sample, population, results });
    }
  }
  sortPolls(out);
  return { polls: dropExactDuplicates(out).slice(0, PRIMARY_CAP), variantsDropped };
}

/** Simple recent average for the log: mean share over the newest 15 polls that list the candidate. */
function topCandidates(polls, n = 5) {
  const recent = polls.slice(0, 15);
  const acc = new Map();
  for (const p of recent) for (const r of p.results) acc.set(r.name, [...(acc.get(r.name) ?? []), r.pct]);
  return [...acc.entries()]
    .map(([name, v]) => ({ name, pct: v.reduce((s, x) => s + x, 0) / v.length, polls: v.length }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, n);
}

// ---------------------------------------------------------------------------
// Maine / Nebraska district results
// ---------------------------------------------------------------------------

function parseDistrictTable(text, year, st) {
  const hs = headings(text);
  const sec = hs.find((h) => /by congressional district/i.test(h.title));
  if (!sec) throw new Error(`${year} ${st}: no "By congressional district" section`);
  const table = parseTables(text.slice(sec.start, sec.end))[0];
  if (!table) throw new Error(`${year} ${st}: no table in "${sec.title}"`);
  const g = grid(table.rows);
  let nHeader = 0;
  while (nHeader < g.length && g[nHeader].every((c) => c?.header)) nHeader += 1;
  const width = Math.max(...g.map((r) => r.length));
  const top = (c) => g[0][c]?.text ?? "";
  const sub = (c) => (nHeader > 1 ? (g[nHeader - 1][c]?.text ?? "") : "");
  const nominee = NOMINEES[year];
  const col = (re, kind) => {
    for (let c = 0; c < width; c++) {
      if (!re.test(top(c))) continue;
      const s = sub(c);
      if (kind === "#" && (s === "#" || /votes/i.test(s) || (nHeader === 1 && !/%/.test(top(c))))) return c;
      if (kind === "%" && (s === "%" || /%/.test(top(c)))) return c;
    }
    return -1;
  };
  const dCount = col(new RegExp(nominee.D, "i"), "#");
  const rCount = col(new RegExp(nominee.R, "i"), "#");
  const dPct = col(new RegExp(nominee.D, "i"), "%");
  const rPct = col(new RegExp(nominee.R, "i"), "%");
  const totalCol = col(/^total/i, "#");
  const countCols = [];
  for (let c = 0; c < width; c++) if (sub(c) === "#" && !/margin|total|district|representative/i.test(top(c))) countCols.push(c);
  const usePct = dCount < 0 || rCount < 0;
  if (usePct && (dPct < 0 || rPct < 0)) throw new Error(`${year} ${st}: no ${nominee.D}/${nominee.R} columns in the district table`);
  const out = {};
  const num = (cell) => {
    if (!cell) return null;
    const v = cell.text.replace(/[,%\s]/g, "");
    return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
  };
  for (let r = nHeader; r < g.length; r++) {
    const row = g[r];
    const label = row[0]?.text ?? "";
    const m = label.match(/(\d+)(?:st|nd|rd|th)?\b/);
    if (!m || /at.large|total/i.test(label)) continue;
    const code = `${st}-${Number(m[1])}`;
    if (usePct) out[code] = { D: num(row[dPct]), R: num(row[rPct]), total: 100 };
    else {
      const D = num(row[dCount]);
      const R = num(row[rCount]);
      const total = totalCol >= 0 ? num(row[totalCol]) : countCols.reduce((s, c) => s + (num(row[c]) ?? 0), 0);
      out[code] = { D, R, total };
    }
  }
  return { results: out, percentages: usePct };
}

function buildDistricts(pages) {
  const out = { "2020": {}, "2024": {} };
  const notes = [];
  for (const year of ["2020", "2024"]) {
    for (const st of ["ME", "NE"]) {
      const text = pages.get(STATE_PAGES[year][st]);
      if (!text) throw Object.assign(new Error(`${STATE_PAGES[year][st]} was not fetched`), { missing: true });
      const { results, percentages } = parseDistrictTable(text, year, st);
      if (percentages) notes.push(`${year} ${st}: table has percentages only; stored D/R as percentages with total 100`);
      Object.assign(out[year], results);
    }
  }
  // Validate.
  const codes = ["ME-1", "ME-2", "NE-1", "NE-2", "NE-3"];
  for (const year of ["2020", "2024"]) {
    for (const code of codes) {
      const v = out[year][code];
      if (!v) throw new Error(`${year} ${code}: missing`);
      if (![v.D, v.R, v.total].every((x) => Number.isFinite(x) && x > 0)) throw new Error(`${year} ${code}: bad numbers ${JSON.stringify(v)}`);
      if (v.D + v.R > v.total + 1e-9) throw new Error(`${year} ${code}: D+R exceeds total ${JSON.stringify(v)}`);
    }
    const extra = Object.keys(out[year]).filter((c) => !codes.includes(c));
    if (extra.length) throw new Error(`${year}: unexpected districts ${extra.join(", ")}`);
    const won = (code, side) => (side === "D" ? out[year][code].D > out[year][code].R : out[year][code].R > out[year][code].D);
    const expect = { "ME-1": "D", "ME-2": "R", "NE-1": "R", "NE-2": "D", "NE-3": "R" };
    for (const [code, side] of Object.entries(expect)) if (!won(code, side)) throw new Error(`${year} ${code}: expected ${side} to have won, got ${JSON.stringify(out[year][code])}`);
  }
  const ordered = Object.fromEntries(["2020", "2024"].map((y) => [y, Object.fromEntries(codes.map((c) => [c, out[y][c]]))]));
  return { results: ordered, notes };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function loadPages(titles) {
  const loadDir = argValue("--load");
  if (loadDir) {
    const m = new Map();
    for (const t of titles) {
      const f = path.join(loadDir, t.replace(/ /g, "_") + ".txt");
      if (fs.existsSync(f)) m.set(t, fs.readFileSync(f, "utf8"));
    }
    return m;
  }
  const m = await wikitextMany(titles);
  const saveDir = argValue("--save");
  if (saveDir) {
    fs.mkdirSync(saveDir, { recursive: true });
    for (const [t, v] of m) if (v) fs.writeFileSync(path.join(saveDir, t.replace(/ /g, "_") + ".txt"), v);
  }
  return m;
}

function keepExisting(reason) {
  console.warn(`WARNING: ${reason}; keeping the existing ${path.relative(ROOT, POLLS_OUT)}${fs.existsSync(POLLS_OUT) ? "" : " (none exists yet)"}`);
}

const nationalCount = (matchups) => (matchups ?? []).reduce((s, m) => s + m.national.length, 0);

/** Reason to distrust a freshly parsed part against the previous file's count, or null. */
function partProblem(part, count, prevCount) {
  if (unparsed.some((u) => u.part === part && u.reason === "table layout not recognised")) return "a table layout was not recognised";
  if (prevCount > 0 && count < prevCount * (1 - MAX_DROP)) return `poll count fell from ${prevCount} to ${count} (more than ${MAX_DROP * 100}%)`;
  return null;
}

/** Pollster names with counts across the file, so new aliases are easy to spot. */
function logPollsters(file) {
  const counts = new Map();
  const add = (p) => counts.set(p.pollster, (counts.get(p.pollster) ?? 0) + 1);
  for (const m of file.matchups) {
    m.national.forEach(add);
    for (const list of Object.values(m.states)) list.forEach(add);
  }
  for (const party of ["D", "R"]) file.primaries[party].forEach(add);
  const names = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "en", { sensitivity: "base" }));
  console.log(`pollsters: ${names.length} distinct names`);
  for (const [name, n] of names) console.log(`  ${String(n).padStart(4)}  ${name}`);
}

function writePolls(pages) {
  const force = process.argv.includes("--force");
  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(POLLS_OUT, "utf8"));
  } catch {}
  const rel = path.relative(ROOT, POLLS_OUT);

  // General election.
  let matchups = null;
  let dividers = 0;
  const mainText = pages.get(MAIN);
  if (!mainText) console.warn(`WARNING: "${MAIN}" was not returned`);
  else {
    try {
      const general = parseGeneral(mainText);
      dividers = general.dividers;
      if (general.matchups.length) matchups = general.matchups;
      else console.warn("WARNING: no general-election matchups found");
    } catch (e) {
      console.warn(`WARNING: could not parse the general-election polls (${e.message})`);
    }
  }
  const kept = { general: false, D: false, R: false };
  const prevNational = nationalCount(previous?.matchups);
  if (matchups && previous?.matchups?.length) {
    let problem = partProblem("general", nationalCount(matchups), prevNational);
    if (!problem) {
      for (const pm of previous.matchups) {
        if (pm.national.length < 3) continue;
        const now = matchups.find((m) => m.key === pm.key)?.national.length ?? 0;
        if (now < pm.national.length * (1 - MAX_DROP)) {
          problem = `matchup ${pm.key} fell from ${pm.national.length} to ${now} national polls`;
          break;
        }
      }
    }
    if (problem && !force) {
      console.warn(`WARNING: general election: ${problem}; keeping the previous matchups (--force to override)`);
      matchups = null;
    } else if (problem) console.warn(`WARNING: general election: ${problem}; writing anyway (--force)`);
  }
  if (!matchups) {
    if (!previous?.matchups?.length) {
      keepExisting("no general-election matchups to write");
      return;
    }
    matchups = previous.matchups;
    kept.general = true;
  }

  // Primaries.
  const primaries = { D: [], R: [] };
  const prevPrimary = { D: previous?.primaries?.D?.length ?? 0, R: previous?.primaries?.R?.length ?? 0 };
  const dropped = { D: 0, R: 0 };
  for (const party of ["D", "R"]) {
    const t = pages.get(PRIMARY[party]);
    let polls = null;
    if (t) {
      const parsed = parsePrimaries(t, party);
      polls = parsed.polls;
      dropped[party] = parsed.variantsDropped;
      const problem = partProblem(party, polls.length, prevPrimary[party]);
      if (problem && prevPrimary[party] && !force) {
        console.warn(`WARNING: ${party} primaries: ${problem}; keeping the previous ${prevPrimary[party]} polls (--force to override)`);
        polls = null;
      } else if (problem) console.warn(`WARNING: ${party} primaries: ${problem}; writing anyway${force ? " (--force)" : ""}`);
    } else console.warn(`WARNING: "${PRIMARY[party]}" was not returned`);
    if (polls) primaries[party] = polls;
    else if (prevPrimary[party]) {
      primaries[party] = previous.primaries[party];
      kept[party] = true;
    }
  }

  if (kept.general && kept.D && kept.R) {
    keepExisting("every part fell back to the previous data");
    return;
  }
  const file = {
    // "Polls read" on the page refers to the general-election polls: keep the old time when those were kept.
    generatedAt: kept.general && previous?.generatedAt ? previous.generatedAt : new Date().toISOString(),
    sources: [MAIN, PRIMARY.D, PRIMARY.R].map((title) => ({ title, url: wikiUrl(title) })),
    matchups,
    primaries,
  };
  fs.mkdirSync(path.dirname(POLLS_OUT), { recursive: true });
  fs.writeFileSync(POLLS_OUT, JSON.stringify(file, null, 1) + "\n");

  const prevNote = (was, now) => (previous ? ` (previous ${was}${was === now ? "" : `, ${now - was >= 0 ? "+" : ""}${now - was}`})` : "");
  console.log(`wrote ${rel}: ${matchups.length} matchups${kept.general ? " (kept previous)" : ` (${dividers} divider rows skipped)`}`);
  console.log(`  national general-election polls: ${nationalCount(matchups)}${prevNote(prevNational, nationalCount(matchups))}`);
  for (const m of matchups) {
    const st = Object.entries(m.states).map(([c, p]) => `${c} ${p.length}`).join(", ");
    console.log(`  ${m.key.padEnd(28)} national ${String(m.national.length).padStart(3)}${st ? `  states: ${st}` : ""}`);
  }
  for (const party of ["D", "R"]) {
    const list = primaries[party];
    const top = topCandidates(list).map((c) => `${c.name} ${c.pct.toFixed(1)}`).join(", ");
    const how = kept[party] ? "kept previous" : `${dropped[party]} rowspan variant rows dropped`;
    console.log(`  ${party} primary polls: ${list.length}${prevNote(prevPrimary[party], list.length)}; ${how}${list[0] ? `; newest ${list[0].end}` : ""}; top: ${top}`);
  }
  logPollsters(file);
}

async function main() {
  const stateTitles = Object.values(STATE_PAGES).flatMap((x) => Object.values(x));
  const titles = [MAIN, PRIMARY.D, PRIMARY.R, ...stateTitles];
  let pages;
  try {
    pages = await loadPages(titles);
  } catch (e) {
    keepExisting(`fetch failed (${e.message})`);
    return 0;
  }

  let exitCode = 0;

  // General election + primaries -> polls file.
  writePolls(pages);

  // District results.
  try {
    const { results, notes } = buildDistricts(pages);
    for (const n of notes) console.warn("note:", n);
    fs.writeFileSync(DISTRICTS_OUT, JSON.stringify(results, null, 2) + "\n");
    const fmt = (v) => `D ${v.D} R ${v.R} tot ${v.total}`;
    console.log(`wrote ${path.relative(ROOT, DISTRICTS_OUT)}`);
    for (const y of ["2020", "2024"]) for (const [c, v] of Object.entries(results[y])) console.log(`  ${y} ${c.padEnd(5)} ${fmt(v)}`);
  } catch (e) {
    if (e.missing) console.warn(`WARNING: ${e.message}; keeping the existing ${path.relative(ROOT, DISTRICTS_OUT)}`);
    else {
      console.error(`ERROR: district results invalid, not written: ${e.message}`);
      exitCode = 1;
    }
  }

  if (unparsed.length) {
    console.log(`rows not parsed: ${unparsed.length}`);
    for (const u of unparsed) console.log(`  [${u.context}] ${u.reason}: ${u.raw}`);
  }
  return exitCode;
}

process.exitCode = await main();
