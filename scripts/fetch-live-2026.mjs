import fs from "node:fs";
import path from "node:path";
import {
  GOVERNOR_2026,
  HOUSE_SEATS,
  SENATE_2026,
  bucketWikiParty,
  carryWinners,
  isSenateRace2026,
  preferNames,
  matchCandidate,
  normName,
  normalizeOpenAmerica,
} from "../src/lib/live.ts";
import { STATE_NAMES, cleanName, getJson, hasMarkup, parseBoxes, stripRefs, templateEnd, wikitextMany } from "./wiki.mjs";
import { checkCounts } from "./names.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const OUT = path.join(ROOT, "public", "live", "2026.json");

// ---------------------------------------------------------------------------
// Open America
// ---------------------------------------------------------------------------
async function fetchOpenAmerica() {
  const [senate, house, governor] = await Promise.all([
    getJson("https://openamerica.io/elections/results.json?year=2026&office=Senate").catch((e) => (console.warn("openamerica senate:", e.message), null)),
    getJson("https://openamerica.io/elections/results.json?year=2026&office=House").catch((e) => (console.warn("openamerica house:", e.message), null)),
    getJson("https://openamerica.io/elections/results.json?year=2026&office=Governor").catch((e) => (console.warn("openamerica governor:", e.message), null)),
  ]);
  // Optional: keep the raw payloads (for checking the browser-side merge against this file).
  if (process.env.LIVE_DUMP_OA) {
    fs.mkdirSync(process.env.LIVE_DUMP_OA, { recursive: true });
    fs.writeFileSync(path.join(process.env.LIVE_DUMP_OA, "openamerica.json"), JSON.stringify({ senate, house, governor }));
  }
  const meta = senate || house ? {
    asOf: [senate?.as_of, house?.as_of].filter(Boolean).sort().pop() ?? null,
    live: Boolean(senate?.live || house?.live),
    stale: Boolean(senate?.stale || house?.stale),
    final: Boolean((senate ? senate.final : true) && (house ? house.final : true)),
  } : null;
  return { states: normalizeOpenAmerica(senate, house, governor), meta };
}

// ---------------------------------------------------------------------------
// Wikipedia election boxes (counts only: projected winners come from the summary pages below)
// ---------------------------------------------------------------------------
/** Box candidates without "winning candidate" marks: for 2026, calls come only from the summary-page {{aye}} marks. */
function unmarked(box, now) {
  return {
    source: "wikipedia",
    asOf: now,
    pctIn: null,
    total: box.total,
    parties: box.parties,
    cands: box.cands.map((c) => {
      const { winner, ...rest } = c;
      void winner;
      return rest;
    }),
  };
}

async function fetchWikipedia() {
  const states = {};
  const now = new Date().toISOString();
  const wanted = []; // { title, kind, abbr, special }
  for (const { abbr, special } of SENATE_2026) {
    const title = special ? `2026 United States Senate special election in ${STATE_NAMES[abbr]}` : `2026 United States Senate election in ${STATE_NAMES[abbr]}`;
    wanted.push({ title, kind: "senate", abbr, special });
  }
  for (const abbr of GOVERNOR_2026) wanted.push({ title: `2026 ${STATE_NAMES[abbr]} gubernatorial election`, kind: "governor", abbr });
  for (const abbr of Object.keys(HOUSE_SEATS)) {
    wanted.push({ title: `2026 United States House of Representatives elections in ${STATE_NAMES[abbr]}`, kind: "house", abbr });
    wanted.push({ title: `2026 United States House of Representatives election in ${STATE_NAMES[abbr]}`, kind: "house", abbr, alt: true });
  }
  const texts = await wikitextMany(wanted.map((w) => w.title));
  let pages = 0;
  for (const w of wanted) {
    const text = texts.get(w.title);
    if (!text) continue;
    if (w.kind === "house" && w.alt && states[w.abbr]?.house) continue;
    pages += 1;
    if (w.kind === "senate") {
      const box = parseBoxes(text).filter((b) => !b.district)[0];
      if (box) ((states[w.abbr] ||= {}).senate ||= []).push({ ...unmarked(box, now), special: w.special });
    } else if (w.kind === "governor") {
      const box = parseBoxes(text).filter((b) => !b.district)[0];
      if (box) (states[w.abbr] ||= {}).governor = unmarked(box, now);
    } else {
      const boxes = parseBoxes(text).filter((b) => b.district);
      if (!boxes.length) continue;
      const house = { source: "wikipedia", asOf: now, districts: {}, seatsTotal: HOUSE_SEATS[w.abbr] };
      for (const b of boxes) if (!house.districts[b.district]) house.districts[b.district] = unmarked(b, now);
      (states[w.abbr] ||= {}).house = house;
    }
  }
  return { states, meta: { fetchedAt: now, pages } };
}

// ---------------------------------------------------------------------------
// Race calls: the Wikipedia summary pages mark projected winners with {{aye}} in each race's candidate list.
// Editors record calls by the AP and other outlets, so a mark means "called by the media", not certified.
// Louisiana-style top-two races mark the two runoff qualifiers ({{mby}}, or two {{aye}}): those advance.
// ---------------------------------------------------------------------------
const ABBR_BY_NAME = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n, a]));
const AYE = /\{\{\s*aye\s*\}\}|[✓✔]/i;
const MBY = /\{\{\s*mby\s*\}\}/i;

function candidatesFromList(cell) {
  const byName = new Map();
  const text = stripRefs(cell).replace(/<!--[\s\S]*?-->/g, "");
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    // "* {{Party stripe|..}}{{aye}} '''[[Name]]''' (Party) 51.2%", or "|{{Party stripe|..}}..." inside a {{collapsible list}}.
    if (!(line.startsWith("*") || (line.startsWith("|") && /\{\{\s*Party stripe/i.test(line)))) continue;
    const stripe = (line.match(/\{\{\s*Party stripe\s*\|([^|}]*)/i) || [])[1] ?? "";
    let rest = line.replace(/^[*|]\s*/, "").replace(/\{\{\s*Party stripe[^}]*\}\}/gi, "");
    const aye = AYE.test(rest);
    const mby = MBY.test(rest);
    rest = rest.replace(/\{\{\s*(aye|mby)\s*\}\}/gi, "").replace(/[✓✔]/g, "");
    rest = rest.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2"); // links first, so "(Louisiana politician)" in a target is gone
    // The last item of a {{collapsible list}} carries the list's closing braces.
    while (/\}\}\s*$/.test(rest) && (rest.match(/\}\}/g) ?? []).length > (rest.match(/\{\{/g) ?? []).length) rest = rest.replace(/\}\}\s*$/, "");
    const uncontested = /\b(uncontested|unopposed)\b/i.test(rest);
    const pctM = rest.match(/(\d+(?:\.\d+)?)\s*%/);
    const parens = [...rest.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim()).filter((p) => !/^(incumbent|write-in|withdrawn)$/i.test(p));
    const nameRaw = rest.replace(/\((?!incumbent\))[^)]*\)/gi, "").replace(/\d+(?:\.\d+)?\s*%/g, "");
    const { name } = cleanName(nameRaw);
    if (!name || /:$/.test(name) || /^(runoff|others)$/i.test(name)) continue; // section labels ("Runoff:", "Instant runoff:")
    if (hasMarkup(name)) {
      console.warn("wiki: skipped a called-race candidate with markup:", name.slice(0, 80));
      continue;
    }
    const label = (parens[parens.length - 1] ?? stripe).trim();
    const key = normName(name);
    const prev = byName.get(key);
    if (prev) {
      // The runoff section repeats the qualifiers: merge the marks.
      prev.aye ||= aye;
      prev.mby ||= mby;
      prev.pct ??= pctM ? Number(pctM[1]) : null;
      continue;
    }
    // The stripe names the full party ("Minnesota Democratic–Farmer–Labor Party") where the label may be "DFL".
    const stripeParty = bucketWikiParty(stripe);
    const party = stripeParty && stripeParty !== "O" ? stripeParty : (bucketWikiParty(label) ?? stripeParty ?? "O");
    byName.set(key, { name, label, party, aye, mby, uncontested, pct: pctM ? Number(pctM[1]) : null });
  }
  return [...byName.values()];
}

/** The candidate list of a summary-table row: {{plainlist}} ... {{endplainlist}} or {{Plainlist| ... }}. */
function rowList(row) {
  const open = row.match(/\{\{\s*plain\s*list\s*\}\}([\s\S]*?)\{\{\s*end\s*plain\s*list\s*\}\}/i);
  if (open) return open[1];
  const m = row.match(/\{\{\s*plain\s*list\s*\|/i);
  if (!m) return null;
  const end = templateEnd(row, m.index);
  return end > 0 ? row.slice(m.index + m[0].length, end - 2) : null;
}

/**
 * The call a candidate list records. Exactly one {{aye}} is a projected winner (Alaska's instant runoff also
 * marks the first-round qualifiers with {{mby}}). Otherwise more than one marked candidate ({{aye}} or
 * {{mby}}) means they advanced to a runoff. Anything else is no call.
 */
function callFromList(cands) {
  const ayes = cands.filter((c) => c.aye);
  if (ayes.length === 1) return { cands, marked: ayes, runoff: false };
  const marked = cands.filter((c) => c.aye || c.mby);
  if (marked.length > 1) return { cands, marked, runoff: true };
  return { cands, marked: [], runoff: false };
}

async function fetchCalls() {
  const calls = { senate: {}, governor: {}, house: {}, loaded: {} };
  const pages = [
    ["senate", "2026 United States Senate elections"],
    ["governor", "2026 United States gubernatorial elections"],
    ["house", "2026 United States House of Representatives elections"],
  ];
  const texts = await wikitextMany(pages.map((p) => p[1]));
  for (const [kind, title] of pages) {
    const text = texts.get(title);
    if (!text) {
      console.warn("wiki: summary page unavailable:", title);
      continue;
    }
    calls.loaded[kind] = true;
    for (const chunk of text.split(/\n\|-/)) {
      // A row ends at the end of its table, and its race is named only by its header cell ("! [[...|Texas]]");
      // links further down (another section's text) must not name it.
      const row = chunk.split(/\n\|\}/)[0];
      const header = (row.match(/^\s*!([^\n]*)/m) || [])[1] ?? "";
      let key = null;
      if (kind === "senate") {
        const m = header.match(/\[\[2026 United States Senate (special )?election in ([^\]|]+)\|/);
        const abbr = m ? ABBR_BY_NAME[m[2].trim()] : null;
        if (abbr && isSenateRace2026(abbr, Boolean(m[1]))) key = `${abbr}${m[1] ? "-special" : ""}`;
      } else if (kind === "governor") {
        const m = header.match(/\[\[2026 ([^\]|]+?) gubernatorial election\|/);
        if (m) key = ABBR_BY_NAME[m[1].trim()] ?? null;
      } else {
        const m = header.match(/\{\{ushr\|([A-Z]{2})\|(\d+|AL)\b/i);
        if (m && HOUSE_SEATS[m[1].toUpperCase()]) key = `${m[1].toUpperCase()}-${/^al$/i.test(m[2]) ? "00" : m[2].padStart(2, "0")}`;
      }
      if (!key) continue;
      const list = rowList(row);
      if (!list) continue;
      const cands = candidatesFromList(list);
      if (!cands.length) continue;
      calls[kind][key] = callFromList(cands);
    }
  }
  return calls;
}

/**
 * Put a summary-page call on a contest. Marks come only from the call: existing marks are cleared first.
 * Returns the problems found (a called name that is not in the contest).
 */
function applyCall(contest, call, problems) {
  for (const c of contest.cands) {
    delete c.winner;
    delete c.advanced;
  }
  delete contest.runoff;
  if (call.runoff) contest.runoff = true;
  for (const m of call.marked) {
    const i = matchCandidate(contest.cands, m.name);
    if (i < 0) {
      problems.push(`called name "${m.name}" not in contest (${contest.cands.map((c) => c.name).join(", ")})`);
      continue;
    }
    if (call.runoff) contest.cands[i].advanced = true;
    else contest.cands[i].winner = true;
  }
  if (contest.cands.length === 1 && call.cands.length === 1 && call.cands[0].uncontested) contest.uncontested = true;
  return contest;
}

/** A contest made from the call list alone (no count anywhere yet), so the race still shows. */
function contestFromCall(call) {
  const c = {
    source: "wikipedia",
    asOf: new Date().toISOString(),
    pctIn: null,
    total: null,
    parties: { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0 },
    cands: call.cands.map((c) => ({ name: c.name, party: c.party, label: c.label || c.party, votes: null, pct: c.pct })),
  };
  return applyCall(c, call, []);
}

const copy = (c) => (c ? { ...c, parties: { ...c.parties }, cands: c.cands.map((x) => ({ ...x })) } : c);

const oa = await fetchOpenAmerica();
const calls = await fetchCalls();
const wp = await fetchWikipedia();

// ---------------------------------------------------------------------------
// Build every contest: Open America wins for the counts, Wikipedia boxes fill the rest, the summary-page
// calls supply the projected-winner and runoff marks. Problems are collected per contest for validation.
// ---------------------------------------------------------------------------
const problemsByKey = new Map(); // contest key -> problems
const keyOf = { senate: (abbr, special) => `${abbr} Senate${special ? " (special)" : ""}`, governor: (abbr) => `${abbr} Governor`, house: (abbr, d) => `${abbr}-${d}` };

function withCall(key, contest, call) {
  if (!call) return contest;
  if (!contest) return contestFromCall(call);
  const problems = [];
  applyCall(contest, call, problems);
  if (problems.length) problemsByKey.set(key, problems);
  return contest;
}

const states = {};
for (const abbr of Object.keys(HOUSE_SEATS)) {
  const o = oa.states[abbr] ?? {};
  const w = wp.states[abbr] ?? {};
  const s = {};

  for (const special of [false, true]) {
    if (!isSenateRace2026(abbr, special)) continue;
    const wc = w.senate?.find((c) => Boolean(c.special) === special);
    const base = preferNames(copy(o.senate?.find((c) => Boolean(c.special) === special) ?? wc), wc);
    const c = withCall(keyOf.senate(abbr, special), base, calls.senate[special ? `${abbr}-special` : abbr]);
    if (c) (s.senate ||= []).push({ ...c, special });
  }

  const gov = withCall(keyOf.governor(abbr), preferNames(copy(o.governor ?? w.governor), w.governor), calls.governor[abbr]);
  if (gov) s.governor = gov;

  const districts = {};
  for (const d of new Set([...Object.keys(o.house?.districts ?? {}), ...Object.keys(w.house?.districts ?? {})])) {
    districts[d] = preferNames(copy(o.house?.districts[d] ?? w.house?.districts[d]), w.house?.districts[d]);
  }
  for (const k of Object.keys(calls.house).filter((k) => k.startsWith(`${abbr}-`))) {
    const d = k.slice(3);
    districts[d] = withCall(keyOf.house(abbr, d), districts[d], calls.house[k]);
  }
  if (Object.keys(districts).length) {
    s.house = { source: o.house ? "openamerica" : "wikipedia", asOf: o.house?.asOf ?? w.house?.asOf ?? new Date().toISOString(), districts, seatsTotal: HOUSE_SEATS[abbr] };
  }
  if (s.senate || s.house || s.governor) states[abbr] = s;
}

// ---------------------------------------------------------------------------
// Keep the last good data. This runs on a schedule in CI, where a throttled or failed request must not
// wipe out results that an earlier run collected: anything missing now but present before is carried
// over, and marks are carried over when a summary page could not be read.
// ---------------------------------------------------------------------------
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
let carried = 0;
if (prev) {
  for (const [abbr, p] of Object.entries(prev.states ?? {})) {
    const s = (states[abbr] ||= {});
    // Senate: one contest per (state, special); a regular race for FL/OH from an older run is dropped.
    for (const pc of p.senate ?? []) {
      const special = Boolean(pc.special);
      if (!isSenateRace2026(abbr, special)) continue;
      const cur = s.senate?.find((c) => Boolean(c.special) === special);
      if (!cur) {
        (s.senate ||= []).push(pc);
        carried += 1;
      } else if (!calls.loaded.senate) carryWinners(cur, pc);
    }
    if (p.governor) {
      if (!s.governor) {
        s.governor = p.governor;
        carried += 1;
      } else if (!calls.loaded.governor) carryWinners(s.governor, p.governor);
    }
    if (p.house) {
      if (!s.house) {
        s.house = p.house;
        carried += 1;
      } else {
        for (const [d, pd] of Object.entries(p.house.districts ?? {})) {
          const cd = s.house.districts[d];
          if (!cd) {
            s.house.districts[d] = pd;
            carried += 1;
          } else if (cd.total == null && pd.total != null) {
            // A district that had a count must not fall back to "no count" because one source failed.
            const kept = copy(pd);
            for (const c of kept.cands) {
              delete c.winner;
              delete c.advanced;
            }
            delete kept.runoff;
            s.house.districts[d] = carryWinners(kept, cd);
            carried += 1;
          } else if (!calls.loaded.house) carryWinners(cd, pd);
        }
      }
    }
    if (!s.senate && !s.house && !s.governor) delete states[abbr];
  }
}
if (carried) console.warn(`kept ${carried} contests or districts from the previous run because a source returned nothing for them`);

// ---------------------------------------------------------------------------
// Validate every contest before writing: at most one winner, no winner in a runoff, every called name found
// in the contest, no markup in names. A failing contest falls back to the previous run's contest when that
// one is valid; otherwise its bad candidates and marks are dropped.
// ---------------------------------------------------------------------------
function contestProblems(c) {
  const out = [];
  const winners = c.cands.filter((x) => x.winner).length;
  if (winners > 1) out.push(`${winners} winners`);
  if (c.runoff && winners) out.push("winner marked in a runoff");
  for (const x of c.cands) if (!x.name || hasMarkup(x.name)) out.push(`markup in name "${x.name}"`);
  return out;
}
function sanitize(c) {
  c.cands = c.cands.filter((x) => x.name && !hasMarkup(x.name));
  if (c.cands.filter((x) => x.winner).length > 1 || c.runoff) for (const x of c.cands) delete x.winner;
  return c;
}
let replaced = 0;
let rebuilt = 0;
let sanitized = 0;
/**
 * A failing contest falls back to the previous run's contest (with the current call applied, so stale marks
 * from older runs do not survive) when that passes; otherwise to the summary page's own candidate list for
 * the call; otherwise its bad candidates and marks are dropped.
 */
function check(key, cur, prevContest, call) {
  const problems = [...(problemsByKey.get(key) ?? []), ...contestProblems(cur)];
  if (!problems.length) return cur;
  if (prevContest) {
    const trial = copy(prevContest);
    const trialProblems = [];
    if (call) applyCall(trial, call, trialProblems);
    if (!trialProblems.length && !contestProblems(trial).length) {
      console.warn(`validation: ${key}: ${problems.join("; ")} -> kept the previous run's contest`);
      replaced += 1;
      return trial;
    }
  }
  if (call) {
    console.warn(`validation: ${key}: ${problems.join("; ")} -> used the summary page's candidate list (no count)`);
    rebuilt += 1;
    return contestFromCall(call);
  }
  console.warn(`validation: ${key}: ${problems.join("; ")} -> dropped the bad marks/candidates`);
  sanitized += 1;
  return sanitize(cur);
}
for (const [abbr, s] of Object.entries(states)) {
  const p = prev?.states?.[abbr] ?? {};
  if (s.senate) {
    s.senate = s.senate.map((c) => {
      const special = Boolean(c.special);
      const checked = check(keyOf.senate(abbr, special), c, p.senate?.find((x) => Boolean(x.special) === special), calls.senate[special ? `${abbr}-special` : abbr]);
      return { ...checked, special };
    });
    s.senate.sort((a, b) => Number(a.special) - Number(b.special));
  }
  if (s.governor) s.governor = check(keyOf.governor(abbr), s.governor, p.governor, calls.governor[abbr]);
  if (s.house) for (const [d, c] of Object.entries(s.house.districts)) s.house.districts[d] = check(keyOf.house(abbr, d), c, p.house?.districts?.[d], calls.house[`${abbr}-${d}`]);
}

// ---------------------------------------------------------------------------
// Counts against percentages: a results box can carry a count copied from another contest (2026 MO-03 and MO-05
// repeated MO-01's 32,308) or percentages from an earlier update. Stale percentages are recomputed from the counts;
// a count that contradicts its own percentage is dropped (count and contest total unknown, percentages kept).
// scripts/build-races.mjs runs the same check on this file.
// ---------------------------------------------------------------------------
let repct = 0;
let rejected = 0;
function fixCounts(key, c) {
  if (!c) return;
  const r = checkCounts(c);
  if (r.action === "ok") return;
  if (r.action === "repct") repct += 1;
  else {
    rejected += 1;
    const parties = { D: 0, R: 0, L: 0, G: 0, I: 0, O: 0 };
    for (const x of c.cands) if (x.votes != null) parties[x.party in parties ? x.party : "O"] += x.votes;
    c.parties = parties;
  }
  console.warn(`counts: ${key}: ${r.problems.join("; ")} -> ${r.action === "repct" ? "percentages recomputed from the counts" : "contradicted counts dropped"}`);
}
for (const [abbr, s] of Object.entries(states)) {
  for (const c of s.senate ?? []) fixCounts(keyOf.senate(abbr, c.special), c);
  fixCounts(keyOf.governor(abbr), s.governor);
  for (const [d, c] of Object.entries(s.house?.districts ?? {})) fixCounts(keyOf.house(abbr, d), c);
}

const file = {
  year: 2026,
  generatedAt: new Date().toISOString(),
  openamerica: oa.meta ?? prev?.openamerica ?? null,
  wikipedia: wp.meta.pages ? wp.meta : (prev?.wikipedia ?? wp.meta),
  states,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(file));

const all = Object.values(states).flatMap((s) => [...(s.senate ?? []), ...(s.governor ? [s.governor] : []), ...Object.values(s.house?.districts ?? {})]);
const senStates = Object.values(states).filter((s) => s.senate?.some((c) => c.total != null)).length;
const houseStates = Object.values(states).filter((s) => s.house && Object.values(s.house.districts).some((d) => d.total != null)).length;
const govStates = Object.values(states).filter((s) => s.governor?.total != null).length;
console.log(`wrote ${OUT}: Senate counts for ${senStates} states, House counts for ${houseStates} states, Governor counts for ${govStates} states ` +
  `(Open America: ${Object.keys(oa.states).length} states, Wikipedia: ${wp.meta.pages} pages); ` +
  `${all.filter((c) => c.cands.some((x) => x.winner)).length} called, ${all.filter((c) => c.runoff).length} runoff; ` +
  `validation: ${replaced} kept from the previous run, ${rebuilt} rebuilt from the summary page, ${sanitized} cleaned; ` +
  `counts: ${repct} with percentages recomputed, ${rejected} with a contradicted count dropped`);
