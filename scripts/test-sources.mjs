// Tests for the outside poll and candidate sources (scripts/poll-sources.mjs), including what the refresh writes
// when a source fails (applyOutsideSources). No network: fixtures only.
// Run: node scripts/test-sources.mjs   (or npm run test:sources)
import assert from "node:assert/strict";
import * as S from "./poll-sources.mjs";

let passed = 0;
let failed = 0;
const tests = [];
/** Register a test (sync or async); they run in order at the end of the file. */
function test(name, fn) {
  tests.push([name, fn]);
}
async function runTests() {
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
      console.log(`ok    ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name}\n      ${String(e?.stack ?? e).split("\n").slice(0, 6).join("\n      ")}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WP_D = ["Andy Beshear", "Cory Booker", "Pete Buttigieg", "Kamala Harris", "Mark Kelly", "Gavin Newsom", "Alexandria Ocasio-Cortez", "Jon Ossoff", "JB Pritzker", "Josh Shapiro", "Tim Walz", "Gretchen Whitmer"];
const WP_R = ["Ted Cruz", "Ron DeSantis", "Nikki Haley", "Robert F. Kennedy Jr.", "Marco Rubio", "Donald Trump Jr.", "JD Vance", "Vivek Ramaswamy", "Donald Trump"];
const KNOWN = new Set(["Harvard CAPS/Harris", "Emerson College", "The Economist/YouGov", "Yahoo/YouGov", "Focaldata/Financial Times", "Focaldata", "Big Data Poll", "Daily Mail/J.L. Partners", "New York Times/Siena College", "I&I/TIPP", "Overton Insights", "Strength in Numbers/Verasight", "YouGov/The Times"]);

const pp = (pollster, end, results, extra = {}) => ({ pollster, url: null, start: end, end, sample: 1000, population: "LV", results: Object.entries(results).map(([name, pct]) => ({ name, pct })), ...extra });
const gp = (pollster, end, r, d, extra = {}) => ({
  id: `${pollster}|${end}|${extra.key ?? "Vance|Newsom"}|US`,
  pollster,
  url: "https://example.org/poll",
  start: end,
  end,
  sample: 1000,
  population: "LV",
  results: [
    { name: extra.rName ?? "JD Vance", party: "R", pct: r },
    { name: extra.dName ?? "Gavin Newsom", party: "D", pct: d },
  ],
  undecided: null,
  ...(extra.via ? { via: extra.via } : {}),
});
const VN = (national, extra = {}) => ({
  key: "Vance|Newsom",
  label: "JD Vance vs. Gavin Newsom",
  candidates: [
    { name: "JD Vance", short: "Vance", party: "R" },
    { name: "Gavin Newsom", short: "Newsom", party: "D" },
  ],
  national,
  states: {},
  ...extra,
});

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

test("names: VoteHub spellings map onto Wikipedia's names", () => {
  const D = S.nameBook(WP_D);
  const R = S.nameBook(WP_R);
  assert.equal(R.resolve("J.D. Vance"), "JD Vance");
  assert.equal(R.resolve("JD Vance"), "JD Vance");
  assert.equal(R.resolve("Vivek Ramswamy"), "Vivek Ramaswamy");
  assert.equal(R.resolve("Donald Trump, Jr."), "Donald Trump Jr.");
  assert.equal(R.resolve("Donald Trump Jr"), "Donald Trump Jr.");
  assert.equal(R.resolve("Donald Trump"), "Donald Trump", "Jr. is a different person");
  assert.equal(R.resolve("Robert Kennedy Jr."), "Robert F. Kennedy Jr.");
  assert.equal(R.resolve("Ron Desantis"), "Ron DeSantis");
  assert.equal(D.resolve("Alexandria Ocasio Cortez"), "Alexandria Ocasio-Cortez");
  assert.equal(D.resolve("J.B. Pritzker"), "JB Pritzker");
  assert.equal(D.resolve("  Kamala   Harris "), "Kamala Harris");
});

test("names: new names are tidied and later variants merge; different people stay apart", () => {
  const D = S.nameBook(WP_D);
  assert.equal(D.resolve("Stephen A Smith"), "Stephen A. Smith");
  assert.equal(D.resolve("Stephen A. Smith"), "Stephen A. Smith");
  assert.equal(D.resolve("Philip Murphy"), "Philip Murphy");
  assert.equal(D.resolve("Phil Murphy"), "Philip Murphy");
  assert.equal(D.resolve("Chris Murphy"), "Chris Murphy");
  const R = S.nameBook(WP_R);
  assert.equal(R.resolve("Tim Scott"), "Tim Scott");
  assert.equal(R.resolve("Rick Scott"), "Rick Scott");
  assert.equal(R.resolve("Eric Trump"), "Eric Trump");
  assert.equal(R.resolve("Sarah Huckabee Sanders"), "Sarah Huckabee Sanders");
  assert.equal(R.resolve("Sarah Sanders"), "Sarah Huckabee Sanders");
});

test("names: short names and matchup keys are built like Wikipedia's", () => {
  assert.equal(S.shortName("Donald Trump Jr."), "Trump Jr.");
  assert.equal(S.shortName("Alexandria Ocasio-Cortez"), "Ocasio-Cortez");
  assert.equal(S.shortName("Ron DeSantis"), "DeSantis");
  assert.equal(S.matchupKey([{ short: "Newsom", party: "D" }, { short: "DeSantis", party: "R" }]), "DeSantis|Newsom");
  assert.equal(S.matchupKey([{ short: "Rubio", party: "R" }, { short: "Buttigieg", party: "D" }]), "Rubio|Buttigieg");
  assert.equal(S.matchupKey([{ short: "Rodgers", party: "I" }, { short: "Newsom", party: "D" }, { short: "Vance", party: "R" }]), "Vance|Newsom|Rodgers");
});

// ---------------------------------------------------------------------------
// Pollsters
// ---------------------------------------------------------------------------

test("pollsters: aliases and VoteHub firm/sponsor fields give Wikipedia's labels", () => {
  assert.equal(S.normalisePollster("Zogby"), "Zogby Analytics");
  assert.equal(S.normalisePollster("Leger360"), "Leger");
  assert.equal(S.normalisePollster("UMass/YouGov"), "UMass Lowell/YouGov");
  assert.equal(S.normalisePollster("Siena-NYT"), "New York Times/Siena College");
  assert.equal(S.pollsterLabel("HarrisX/Harris", ["Harvard CAPS"], KNOWN), "Harvard CAPS/Harris");
  assert.equal(S.pollsterLabel("HarrisX/Harris Poll", ["Harvard CAPS"], KNOWN), "Harvard CAPS/Harris");
  assert.equal(S.pollsterLabel("Siena-NYT", [], KNOWN), "New York Times/Siena College");
  assert.equal(S.pollsterLabel("Leger ", [], KNOWN), "Leger");
  assert.equal(S.pollsterLabel("YouGov", ["The Economist"], KNOWN), "The Economist/YouGov");
  assert.equal(S.pollsterLabel("YouGov", ["Yahoo News"], KNOWN), "Yahoo/YouGov");
  assert.equal(S.pollsterLabel("YouGov", ["The Times of London"], KNOWN), "YouGov/The Times");
  assert.equal(S.pollsterLabel("J.L. Partners", ["DailyMail.com"], KNOWN), "Daily Mail/J.L. Partners");
  assert.equal(S.pollsterLabel("Focaldata", ["Financial Times"], KNOWN), "Focaldata/Financial Times");
  assert.equal(S.pollsterLabel("TIPP Insights", ["Issues & Insights"], KNOWN), "I&I/TIPP");
  assert.equal(S.pollsterLabel("Targoz Market Research", ["Overton Insights"], KNOWN), "Overton Insights");
  assert.equal(S.pollsterLabel("Verasight ", ["Strength In Numbers"], KNOWN), "Strength in Numbers/Verasight");
  // Wikipedia lists the firm without this sponsor: keep its bare name.
  assert.equal(S.pollsterLabel("Big Data Poll", ["Public Polling Project"], KNOWN), "Big Data Poll");
  // Unknown pairing: Sponsor/Firm, the form most Wikipedia rows use.
  assert.equal(S.pollsterLabel("Acme Research", ["Some Paper"], KNOWN), "Some Paper/Acme Research");
});

test("pollsters: same pollster when one label's firms are all in the other", () => {
  assert.ok(S.samePollster("Emerson College", "Emerson College"));
  assert.ok(S.samePollster("Focaldata", "Focaldata/Financial Times"));
  assert.ok(S.samePollster("Noble Predictive Insights", "The Center Square/Noble Predictive Insights"));
  assert.ok(S.samePollster("Zogby", "Zogby Analytics"));
  assert.ok(!S.samePollster("The Economist/YouGov", "Yahoo/YouGov"));
  assert.ok(!S.samePollster("Emerson College", "Echelon Insights"));
});

// ---------------------------------------------------------------------------
// Duplicates and variants
// ---------------------------------------------------------------------------

test("duplicates: Emerson 2026-11-14..16 D primary is a duplicate though VoteHub's shares differ", () => {
  const wp = [{ ...pp("Emerson College", "2026-11-16", { "Kamala Harris": 15.5, "Jon Ossoff": 17, "Alexandria Ocasio-Cortez": 15 }), start: "2026-11-14", population: "RV" }];
  const vh = { ...pp("Emerson College", "2026-11-16", { "Kamala Harris": 6, "Jon Ossoff": 17, "Alexandria Ocasio-Cortez": 12 }), start: "2026-11-14", population: "RV", via: "VoteHub" };
  assert.equal(S.findDuplicate(vh, wp, "primary"), wp[0]);
  const merged = S.mergePrimaries(wp, [vh]);
  assert.equal(merged.polls.length, 1);
  assert.equal(merged.polls[0].via, undefined, "Wikipedia wins");
  assert.equal(merged.dupes.length, 1);
});

test("duplicates: matching shares under another pollster name, dates within 3 days", () => {
  const wp = [pp("Yale Youth Poll", "2025-04-03", { "Kamala Harris": 27.5, "Alexandria Ocasio-Cortez": 21.3, "Pete Buttigieg": 14, "Gavin Newsom": 6.4, "Cory Booker": 3 })];
  const vh = pp("Yale University Institution for Social and Policy Studies", "2025-04-05", { "Kamala Harris": 27.5, "Alexandria Ocasio-Cortez": 21.3, "Pete Buttigieg": 14, "Gavin Newsom": 6.4, "Cory Booker": 1 });
  assert.ok(S.findDuplicate(vh, wp, "primary"));
});

test("duplicates: not a duplicate when dates are more than 3 days apart, or only small or some shares agree", () => {
  const wp = [pp("Daily Mail/J.L. Partners", "2026-02-27", { "Kamala Harris": 23, "Gavin Newsom": 19, "Pete Buttigieg": 10, "Alexandria Ocasio-Cortez": 7, "Cory Booker": 5, "Josh Shapiro": 5 })];
  // Two leaders agree but the field does not (Rasmussen, same week).
  assert.equal(S.findDuplicate(pp("Rasmussen Reports", "2026-02-27", { "Kamala Harris": 34, "Gavin Newsom": 20, "Pete Buttigieg": 10, "Alexandria Ocasio-Cortez": 7, "Cory Booker": 6, "Josh Shapiro": 10 }), wp), null);
  // Only candidates under 5% agree.
  assert.equal(S.findDuplicate(pp("Other", "2026-02-26", { "Kamala Harris": 40, "Gavin Newsom": 8, "Cory Booker": 2, "Mark Kelly": 3 }), [pp("X", "2026-02-27", { "Kamala Harris": 25, "Gavin Newsom": 15, "Cory Booker": 2, "Mark Kelly": 3 })]), null);
  // Same pollster, 4 days apart.
  assert.equal(S.findDuplicate(pp("Daily Mail/J.L. Partners", "2026-03-03", { "Kamala Harris": 23 }), wp), null);
});

test("duplicates: head-to-heads need both shares within a point, or the same pollster", () => {
  const wp = [gp("UMass Lowell/YouGov", "2026-10-04", 42, 46)];
  assert.ok(S.findDuplicate(gp("YouGov", "2026-10-04", 42, 46), wp, "general"));
  assert.ok(S.findDuplicate(gp("Somebody", "2026-10-02", 42.5, 45.2), wp, "general"));
  assert.equal(S.findDuplicate(gp("Somebody", "2026-10-02", 42, 48), wp, "general"), null);
  assert.ok(S.findDuplicate(gp("UMass Lowell/YouGov", "2026-10-06", 30, 60), wp, "general"));
  assert.equal(S.findDuplicate(gp("On Point Polling", "2026-11-16", 38, 51), wp, "general"), null);
});

test("variants: one poll per pollster and end date, LV > RV > V > A, then without Donald Trump", () => {
  const polls = [
    pp("Big Data Poll", "2026-05-27", { "Kamala Harris": 28 }, { population: "RV" }),
    pp("Big Data Poll", "2026-05-27", { "Kamala Harris": 29 }, { population: "LV" }),
    pp("Focaldata", "2026-05-05", { "JD Vance": 40 }, { population: "A" }),
    pp("Focaldata", "2026-05-05", { "JD Vance": 41 }, { population: "V" }),
    pp("Focaldata", "2026-05-05", { "JD Vance": 42 }, { population: null }),
    pp("McLaughlin & Associates", "2026-03-09", { "JD Vance": 30, "Donald Trump": 40 }),
    pp("McLaughlin & Associates", "2026-03-09", { "JD Vance": 36 }),
  ];
  const kept = S.pickVariants(polls);
  assert.equal(kept.length, 3);
  assert.equal(kept.find((p) => p.pollster === "Big Data Poll").population, "LV");
  assert.equal(kept.find((p) => p.pollster === "Focaldata").population, "V");
  assert.deepEqual(kept.find((p) => p.pollster.startsWith("McL")).results.map((r) => r.name), ["JD Vance"]);
});

// ---------------------------------------------------------------------------
// VoteHub and PollCheck transforms
// ---------------------------------------------------------------------------

const VOTEHUB = [
  {
    subject: "2028 Republican", pollster: "Focaldata", sponsors: [], start_date: "2026-05-01", end_date: "2026-05-05", sample_size: 1291, population: "rv",
    url: "https://www.focaldata.com/x", internal: false, partisan: null,
    answers: [{ choice: "J.D. Vance", pct: 40.0304 }, { choice: "Donald Trump, Jr.", pct: 15.2 }, { choice: "Vivek Ramswamy", pct: 2.4 }, { choice: "Undecided", pct: 20 }],
  },
  {
    subject: "2028 Republican", pollster: "Focaldata", sponsors: [], start_date: "2026-05-01", end_date: "2026-05-05", sample_size: 1352, population: "a",
    url: "https://www.focaldata.com/x", answers: [{ choice: "JD Vance", pct: 39 }],
  },
  {
    subject: "2028 Democratic", pollster: "HarrisX/Harris", sponsors: ["Harvard CAPS"], start_date: "2026-04-23", end_date: "2026-04-26", sample_size: null, population: "lv",
    url: null, answers: [{ choice: "Kamala Harris", pct: 30 }, { choice: "Alexandria Ocasio Cortez", pct: 10 }, { choice: "Stephen A Smith", pct: 2 }],
  },
  { subject: "2026 Senate", pollster: "X", end_date: "2026-05-01", answers: [{ choice: "A", pct: 50 }] },
  { subject: "2028 Democratic", pollster: "Old", end_date: "2020-01-01", start_date: "2020-01-01", answers: [{ choice: "Kamala Harris", pct: 50 }] },
];

test("VoteHub: polls are normalised, variants collapsed, old polls and other races dropped", () => {
  assert.ok(S.votehubPlausible(VOTEHUB));
  assert.ok(!S.votehubPlausible({ message: "Internal server error" }));
  assert.ok(!S.votehubPlausible([]));
  const books = { D: S.nameBook(WP_D), R: S.nameBook(WP_R) };
  const out = S.votehubPrimaries(VOTEHUB, { books, known: KNOWN, cutoff: "2024-12-03" });
  assert.equal(out.R.length, 1);
  const r = out.R[0];
  assert.equal(r.pollster, "Focaldata");
  assert.equal(r.population, "RV");
  assert.equal(r.sample, 1291);
  assert.equal(r.via, "VoteHub");
  assert.deepEqual(r.results, [{ name: "JD Vance", pct: 40 }, { name: "Donald Trump Jr.", pct: 15.2 }, { name: "Vivek Ramaswamy", pct: 2.4 }]);
  assert.equal(out.D.length, 1);
  assert.equal(out.D[0].pollster, "Harvard CAPS/Harris");
  assert.equal(out.D[0].population, "LV");
  assert.equal(out.D[0].sample, null);
  assert.deepEqual(out.D[0].results.map((x) => x.name), ["Kamala Harris", "Alexandria Ocasio-Cortez", "Stephen A. Smith"]);
});

const PC_INDEX = {
  pairings: [
    { slug: "desantis-newsom", rep: { name: "Ron DeSantis", short: "DeSantis" }, dem: { name: "Gavin Newsom", short: "Newsom" } },
    { slug: "rubio-buttigieg", rep: { name: "Marco Rubio", short: "Rubio" }, dem: { name: "Pete Buttigieg", short: "Buttigieg" } },
    { slug: "vance-newsom", rep: { name: "JD Vance", short: "Vance" }, dem: { name: "Gavin Newsom", short: "Newsom" } },
  ],
};
const onPoint = (rep, dem) => ({ pollster: "On Point Polling", partisan: null, sponsor: null, start: "2026-11-16", end: "2026-11-16", sample: null, population: null, rep, dem, undecided: null, source: "https://x.com/PollTracker2024/status/1", wikipedia: null, manual: true });
const PC_PAIRS = new Map([
  ["desantis-newsom", { polls: [onPoint(41, 48)] }],
  ["rubio-buttigieg", { polls: [onPoint(40, 49), { ...onPoint(1, 2), source: null }] }],
  ["vance-newsom", { polls: [onPoint(38, 51), { ...onPoint(42, 46), pollster: "UMass Lowell/YouGov", start: "2026-10-02", end: "2026-10-04", sample: 1000, population: "LV", source: "https://www.uml.edu/x" }] }],
]);

test("PollCheck: head-to-heads get Wikipedia's keys, names and labels; rows without a source are skipped", () => {
  assert.ok(S.pollcheckPlausible(PC_INDEX));
  assert.ok(!S.pollcheckPlausible({ pairings: [] }));
  const book = S.nameBook(["JD Vance", "Gavin Newsom", "Pete Buttigieg", "Marco Rubio", "Ron DeSantis"]);
  const shorts = new Map([["JD Vance", "Vance"], ["Gavin Newsom", "Newsom"]]);
  const ms = S.pollcheckMatchups(PC_INDEX, PC_PAIRS, { book, shorts, known: KNOWN });
  assert.deepEqual(ms.map((m) => m.key), ["DeSantis|Newsom", "Rubio|Buttigieg", "Vance|Newsom"]);
  const dn = ms[0];
  assert.equal(dn.label, "Ron DeSantis vs. Gavin Newsom");
  assert.deepEqual(dn.candidates, [{ name: "Ron DeSantis", short: "DeSantis", party: "R" }, { name: "Gavin Newsom", short: "Newsom", party: "D" }]);
  assert.equal(dn.polls[0].id, "On Point Polling|2026-11-16|DeSantis|Newsom|US");
  assert.equal(dn.polls[0].via, "PollCheck");
  assert.equal(dn.polls[0].population, null);
  assert.equal(ms[1].polls.length, 1, "row without a source URL skipped");
});

test("merge (general): duplicates of Wikipedia dropped, new matchups appended, ids unique", () => {
  const wp = [VN([gp("UMass Lowell/YouGov", "2026-10-04", 42, 46), gp("Emerson College", "2026-08-17", 44, 49)])];
  const book = S.nameBook(["JD Vance", "Gavin Newsom", "Pete Buttigieg", "Marco Rubio", "Ron DeSantis"]);
  const ext = S.pollcheckMatchups(PC_INDEX, PC_PAIRS, { book, shorts: new Map(), known: KNOWN });
  // A second outside poll that would get an id already in the file.
  ext[2].polls.push({ ...ext[2].polls[0], results: ext[2].polls[0].results.map((r) => ({ ...r, pct: r.pct + 3 })) });
  const g = S.mergeGeneral(wp, ext);
  const vn = g.matchups.find((m) => m.key === "Vance|Newsom");
  assert.equal(vn.national.length, 4, "2 Wikipedia + 2 On Point rows; the UMass copy is dropped");
  assert.equal(g.dupes.length, 1);
  assert.deepEqual(g.newMatchups.map((m) => m.key), ["DeSantis|Newsom", "Rubio|Buttigieg"]);
  const ids = g.matchups.flatMap((m) => m.national.map((p) => p.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("On Point Polling|2026-11-16|Vance|Newsom|US#2"));
  assert.equal(vn.national[0].end, "2026-11-16", "sorted newest first");
  assert.equal(wp[0].national.length, 2, "input not mutated");
});

test("merge (primaries): cutoff and cap apply to the merged list", () => {
  const wp = [pp("A", "2026-11-01", { "Kamala Harris": 20 }), pp("B", "2024-01-01", { "Kamala Harris": 20 })];
  const ext = [pp("C", "2026-11-20", { "Kamala Harris": 30 }, { via: "VoteHub" }), pp("D", "2026-10-01", { "Kamala Harris": 40 }, { via: "VoteHub" })];
  const r = S.mergePrimaries(wp, ext, { cutoff: "2024-12-03", cap: 2 });
  assert.deepEqual(r.polls.map((p) => p.pollster), ["C", "A"]);
  assert.deepEqual(r.added.map((p) => p.pollster), ["C"]);
});

// ---------------------------------------------------------------------------
// Fail-soft carry-over
// ---------------------------------------------------------------------------

test("fail-soft: a failed source's polls are carried over from the previous file and merged again", () => {
  const previous = {
    matchups: [
      VN([gp("Emerson College", "2026-08-17", 44, 49), gp("On Point Polling", "2026-11-16", 38, 51, { via: "PollCheck" })]),
      { key: "DeSantis|Newsom", label: "Ron DeSantis vs. Gavin Newsom", candidates: [{ name: "Ron DeSantis", short: "DeSantis", party: "R" }, { name: "Gavin Newsom", short: "Newsom", party: "D" }], national: [gp("On Point Polling", "2026-11-16", 41, 48, { key: "DeSantis|Newsom", rName: "Ron DeSantis", via: "PollCheck" })], states: {} },
    ],
    primaries: { D: [pp("Emerson College", "2026-11-16", { "Kamala Harris": 15 }), pp("Big Data Poll", "2026-05-27", { "Kamala Harris": 28 }, { via: "VoteHub" })], R: [] },
  };
  // Wikipedia-only view for the partial-failure guard.
  const wpOnly = S.wikipediaOnly(previous.matchups);
  assert.deepEqual(wpOnly.map((m) => m.key), ["Vance|Newsom"]);
  assert.equal(wpOnly[0].national.length, 1);
  // VoteHub down: keep its polls.
  const vh = S.carriedPrimaries(previous, "VoteHub");
  assert.equal(vh.D.length, 1);
  assert.equal(vh.R.length, 0);
  const merged = S.mergePrimaries(previous.primaries.D.filter((p) => !p.via), vh.D);
  assert.equal(merged.polls.length, 2);
  // PollCheck down: keep its polls (all, or only for given matchup keys).
  const pc = S.carriedGeneral(previous, "PollCheck");
  assert.deepEqual(pc.map((m) => [m.key, m.polls.length]), [["Vance|Newsom", 1], ["DeSantis|Newsom", 1]]);
  assert.deepEqual(S.carriedGeneral(previous, "PollCheck", ["DeSantis|Newsom"]).map((m) => m.key), ["DeSantis|Newsom"]);
  const g = S.mergeGeneral(wpOnly, pc);
  assert.deepEqual(g.matchups.map((m) => [m.key, m.national.length]), [["Vance|Newsom", 2], ["DeSantis|Newsom", 1]]);
  assert.equal(g.matchups[0].national.find((p) => p.via).id, "On Point Polling|2026-11-16|Vance|Newsom|US");
  // No previous file: nothing to carry.
  assert.deepEqual(S.carriedPrimaries(null, "VoteHub"), { D: [], R: [] });
  assert.deepEqual(S.carriedGeneral(null, "PollCheck"), []);
});

// ---------------------------------------------------------------------------
// Wikipedia candidate sections
// ---------------------------------------------------------------------------

const CANDIDATES_WIKITEXT = `
Lead text.
== Candidates ==
=== Declared ===
{| class="wikitable"
!Candidate
!Born
!Most recent position
!Home state
!Campaign<br/>announced
!Campaign
|-
|[[File:Dan Greaney.jpg|frameless|147x147px]]<br/>'''[[Dan Greaney]]'''
|{{birth date|1964|9|28}}<br />[[Duxbury, Massachusetts]]
|Television writer
|{{flag|California}}
|May 26, 2026
|FEC filing<ref>{{cite web |url=https://docquery.fec.gov/cgi-bin/forms/P80009384/1969018/}}</ref>
|-
|'''[[Royce White]]'''
|{{birth date|1991|4|10}}
|Republican nominee for U.S. Senate from [[Minnesota]] in [[2024 United States Senate election in Minnesota|2024]]
|{{flag|Minnesota}}
|August 12, 2026
|FEC filing
|}
==== Dan Greaney ====
Text.
==== Royce White ====
Text.
=== Formed exploratory committee ===
{| class="wikitable"
!Candidate
!Born
!Experience
!State
!Exploratory committee<br />announced
|-
| data-sort-value="Bovino, Gregory" |[[File:Greg_Bovino_2026.jpg|135x135px]]<br/>'''[[Gregory Bovino]]'''
|{{dts|1970|3|27}}
|Commander-at-large of [[U.S. Border Patrol]]<br />(2025–2026)
|{{flag|California}}
|{{Hs|2026-06-8}}June 8, 2026
|}
==== Gregory Bovino ====
=== Status unclear ===
==== James Fishback ====
Text.
=== Expressed interest ===
{{Gallery
|title=Individuals who have expressed an interest
|File:Bacon.jpg|{{center|[[United States House of Representatives|Representative]]<br/> '''[[Don Bacon]]'''<br/> from [[Nebraska]]<br/>(2017–present)}}
|File:Kennedy.jpg|{{center|[[United States Senate|Senator]]<br/> '''[[John Kennedy (Louisiana politician)|John Kennedy]]'''<br/> from [[Louisiana]]<br/>(2017–present)}}
<!--|File:Pompeo.jpg|{{center|Former Secretary of State<br/> '''[[Mike Pompeo]]'''<br/>from [[Kansas]]}}-->
}}
==== Don Bacon ====
==== John Kennedy ====
<!--
==== Mike Pompeo ====
Text.
-->
==== JD Vance ====
=== Speculated by the media ===
==== Tom Cotton ====
=== Declined to run ===
* [[Marco Rubio]], secretary of state
== Primaries and caucus calendar ==
==== Not a candidate ====
`;

test("candidates: status sections, tables, gallery captions and subheadings; speculated/declined/commented skipped", () => {
  const list = S.parseCandidateSections(CANDIDATES_WIKITEXT);
  assert.deepEqual(
    list.map((c) => [c.name, c.status]),
    [
      ["Dan Greaney", "declared"],
      ["Royce White", "declared"],
      ["Gregory Bovino", "exploratory"],
      ["James Fishback", "unclear"],
      ["Don Bacon", "interest"],
      ["John Kennedy", "interest"],
      ["JD Vance", "interest"],
    ],
  );
  const by = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.equal(by["Dan Greaney"].announced, "2026-05-26");
  assert.equal(by["Dan Greaney"].role, "Television writer");
  assert.equal(by["Royce White"].announced, "2026-08-12");
  assert.match(by["Royce White"].role, /^Republican nominee for U\.S\. Senate from Minnesota in 2024$/);
  assert.equal(by["Gregory Bovino"].announced, "2026-06-08");
  assert.equal(by["James Fishback"].announced, null);
  assert.equal(by["Don Bacon"].role, "Representative from Nebraska");
  assert.equal(by["JD Vance"].role, null);
  assert.deepEqual(S.parseCandidateSections("== Something else ==\ntext"), []);
});

test("candidates: status headings are read loosely", () => {
  assert.equal(S.candidateStatus("Declared"), "declared");
  assert.equal(S.candidateStatus("Declared major candidates"), "declared");
  assert.equal(S.candidateStatus("Formed exploratory committee"), "exploratory");
  assert.equal(S.candidateStatus("Status unclear"), "unclear");
  assert.equal(S.candidateStatus("Expressed interest"), "interest");
  assert.equal(S.candidateStatus("Publicly expressed interest"), "interest");
  assert.equal(S.candidateStatus("Speculated by the media"), null);
  assert.equal(S.candidateStatus("Declined to run"), null);
  assert.equal(S.candidateStatus("Withdrew during the primaries"), null);
});

// ---------------------------------------------------------------------------
// FEC
// ---------------------------------------------------------------------------

test("FEC: LAST, FIRST MIDDLE names are matched by surname, first name and party", () => {
  assert.deepEqual(S.parseFecName("GREANEY, DANIEL JOHN"), { first: "daniel", last: "greaney", suffix: "" });
  assert.deepEqual(S.parseFecName("POPE SR, WAYNE ANTHONY"), { first: "wayne", last: "pope", suffix: "sr" });
  assert.deepEqual(S.parseFecName("CORDOVA, VINCENT DEAN MR. JR"), { first: "vincent", last: "cordova", suffix: "jr" });
  assert.deepEqual(S.parseFecName("AYYADURAI, SHIVA DR."), { first: "shiva", last: "ayyadurai", suffix: "" });
  const rows = [
    { candidate_id: "P80009384", name: "GREANEY, DANIEL JOHN", party: "REP", receipts: 78022.97 },
    { candidate_id: "P80007685", name: "WHITE, EMMETT LEE MR", party: "DEM", receipts: 25 },
    { candidate_id: "P80010549", name: "WHITE, ROYCE", party: "REP" },
    { candidate_id: "P1", name: "WHITE, ROYCE", party: "DEM", receipts: 99999 },
    { candidate_id: "P2", name: "BOVINO, MARIA", party: "REP", receipts: 5 },
  ];
  const m = S.matchFec(
    [
      { name: "Dan Greaney", party: "R" },
      { name: "Royce White", party: "R" },
      { name: "Gregory Bovino", party: "R" },
    ],
    rows,
  );
  assert.deepEqual(m.get("Dan Greaney"), { fecId: "P80009384", receipts: 78022.97 });
  assert.deepEqual(m.get("Royce White"), { fecId: "P80010549", receipts: null });
  assert.equal(m.has("Gregory Bovino"), false);
});

// ---------------------------------------------------------------------------
// Duplicates with disagreeing field dates; VoteHub date sanity and malformed records
// ---------------------------------------------------------------------------

test("duplicates: same pollster with overlapping field periods, however far apart the end dates", () => {
  // VoteHub gave McLaughlin's January poll an end date a month late; Yale's dates differ by two weeks.
  const wpR = [pp("McLaughlin & Associates", "2026-01-27", { "JD Vance": 42, "Donald Trump Jr.": 16 }, { start: "2026-01-21" })];
  const vhR = pp("McLaughlin & Associates", "2026-02-27", { "JD Vance": 42, "Donald Trump Jr.": 16 }, { start: "2026-01-21", via: "VoteHub" });
  assert.equal(S.findDuplicate(vhR, wpR), wpR[0]);
  const wpD = [pp("Yale Youth Poll", "2026-03-09", { "Kamala Harris": 19.7, "Gavin Newsom": 19.1 }, { start: "2026-03-03" })];
  const vhD = pp("Yale Youth Poll", "2026-03-23", { "Kamala Harris": 20, "Gavin Newsom": 19 }, { start: "2026-03-09", via: "VoteHub" });
  assert.equal(S.findDuplicate(vhD, wpD), wpD[0]);
  // Same pollster and the same URL but separate field periods: two polls, not one.
  const url = "https://www.focaldata.com/blog/x";
  const wpF = [pp("Focaldata", "2026-02-10", { "JD Vance": 40 }, { start: "2026-02-06", url })];
  const vhF = pp("Focaldata", "2026-01-26", { "JD Vance": 38 }, { start: "2026-01-22", url, via: "VoteHub" });
  assert.equal(S.findDuplicate(vhF, wpF), null);
  // A different pollster in an overlapping period is not a duplicate on that ground.
  assert.equal(S.findDuplicate({ ...vhR, pollster: "Echelon Insights", results: [{ name: "JD Vance", pct: 50 }] }, wpR), null);
});

const vhRec = (subject, pollster, start, end, answers, extra = {}) => ({
  subject,
  pollster: pollster + " ",
  sponsors: [],
  start_date: start,
  end_date: end,
  created_at: `${end}T15:00:00.000Z`,
  sample_size: 1000,
  population: "lv",
  url: "https://example.org/vh",
  answers: Object.entries(answers).map(([choice, pct]) => ({ choice, pct })),
  internal: false,
  partisan: null,
  ...extra,
});

test("VoteHub: an end date after created_at is moved back; over-long field periods and malformed records skipped", () => {
  const books = { D: S.nameBook(WP_D), R: S.nameBook(WP_R) };
  const skipped = [];
  const raw = [
    vhRec("2028 Republican", "McLaughlin & Associates", "2026-01-21", "2026-02-27", { "JD Vance": 42 }, { created_at: "2026-02-04T10:00:00Z" }),
    vhRec("2028 Republican", "Lord Ashcroft Polls", "2026-03-01", "2026-04-15", { "JD Vance": 30 }),
    { subject: "2028 Republican", answers: { choice: "x" } },
    vhRec("2028 Democratic", "Big Data Poll", "2026-05-25", "2026-05-27", { "Kamala Harris": 28 }, { sponsors: "not a list" }),
    null,
  ];
  const out = S.votehubPrimaries(raw, { books, known: KNOWN, skipped });
  assert.deepEqual(out.R.map((p) => [p.pollster, p.start, p.end]), [["McLaughlin & Associates", "2026-01-21", "2026-02-04"]]);
  assert.deepEqual(out.D.map((p) => p.pollster), ["Big Data Poll"]);
  assert.equal(skipped.length, 2);
  assert.match(skipped.join("\n"), /Lord Ashcroft Polls.*over 21 days/);
  // PollCheck: a pairing without both names is skipped, not a crash.
  const index = { pairings: [...PC_INDEX.pairings, { slug: "foo-bar", rep: null, dem: { name: "X" } }, null] };
  const pairs = new Map([...PC_PAIRS, ["foo-bar", { polls: [onPoint(40, 40)] }]]);
  const ms = S.pollcheckMatchups(index, pairs, { book: S.nameBook([]), known: KNOWN });
  assert.equal(ms.length, 3);
});

// ---------------------------------------------------------------------------
// applyOutsideSources: what the refresh writes when sources succeed, fail or drift
// ---------------------------------------------------------------------------

const ok = (value) => ({ status: "fulfilled", value });
const no = (msg) => ({ status: "rejected", reason: new Error(msg) });
const DN = (national) => ({ key: "DeSantis|Newsom", label: "Ron DeSantis vs. Gavin Newsom", candidates: [{ name: "Ron DeSantis", short: "DeSantis", party: "R" }, { name: "Gavin Newsom", short: "Newsom", party: "D" }], national, states: {} });
const WP_MATCHUPS = () => [VN([gp("UMass Lowell/YouGov", "2026-10-04", 42, 46), gp("Emerson College", "2026-08-17", 44, 49)])];
const WP_PRIMARIES = () => ({
  D: [pp("Emerson College", "2026-11-16", { "Kamala Harris": 20, "Gavin Newsom": 15 })],
  R: [pp("Emerson College", "2026-11-16", { "JD Vance": 40, "Marco Rubio": 20 })],
});
const VH_RAW = [
  vhRec("2028 Democratic", "Big Data Poll", "2026-10-01", "2026-10-03", { "Kamala Harris": 28, "Gavin Newsom": 20 }),
  vhRec("2028 Republican", "Overton Insights", "2026-10-05", "2026-10-07", { "JD Vance": 45, "Marco Rubio": 18 }),
];
const FEC_TOTALS = [{ candidate_id: "P80009384", name: "GREANEY, DANIEL JOHN", party: "REP", receipts: 78022.97 }];
const FEC_SEARCH = [{ candidate_id: "P80010549", name: "WHITE, ROYCE", party: "REP" }];
const PREVIOUS = () => ({
  matchups: [VN([gp("Emerson College", "2026-08-17", 44, 49), gp("On Point Polling", "2026-11-16", 38, 51, { via: "PollCheck" })]), DN([gp("On Point Polling", "2026-11-16", 41, 48, { key: "DeSantis|Newsom", rName: "Ron DeSantis", via: "PollCheck" })])],
  primaries: {
    D: [...WP_PRIMARIES().D, pp("Big Data Poll", "2026-05-27", { "Kamala Harris": 28 }, { via: "VoteHub" })],
    R: [...WP_PRIMARIES().R, pp("Echelon Insights", "2026-06-01", { "JD Vance": 50 }, { via: "VoteHub" })],
  },
  candidates: {
    D: [],
    R: [
      { name: "Dan Greaney", status: "declared", announced: "2026-05-26", role: null, fecId: "P80009384", receipts: 70000 },
      { name: "Royce White", status: "declared", announced: "2026-08-12", role: null, fecId: "P80010549", receipts: null },
    ],
  },
});

/** Run applyOutsideSources with every source answering normally unless overridden. */
async function run({ votehub = ok(VH_RAW), pollcheck = ok({ index: PC_INDEX, pairs: PC_PAIRS, failed: [] }), fecTotals = ok(FEC_TOTALS), search = async () => FEC_SEARCH, previous = PREVIOUS(), force = false } = {}) {
  const warnings = [];
  const searches = [];
  const r = await S.applyOutsideSources({
    matchups: WP_MATCHUPS(),
    primaries: WP_PRIMARIES(),
    previous,
    ext: { votehub, pollcheck, fecTotals },
    candidatePages: { R: CANDIDATES_WIKITEXT },
    loadFecSearch: async (names) => {
      searches.push(names);
      return search(names);
    },
    force,
    warn: (w) => warnings.push(w),
  });
  const st = Object.fromEntries(r.status.map((s) => [s.name, s]));
  const fec = Object.fromEntries(r.candidates.R.map((c) => [c.name, [c.fecId, c.receipts]]));
  const via = (name) => [...r.primaries.D, ...r.primaries.R, ...r.matchups.flatMap((m) => m.national)].filter((p) => p.via === name).map((p) => `${p.pollster}|${p.end}`);
  return { r, st, fec, via, warnings, searches };
}

test("outside sources: every source answers", async () => {
  const { r, st, fec, via, searches } = await run();
  assert.deepEqual(st.VoteHub, { name: "VoteHub", ok: true, polls: 2, kept: false });
  assert.deepEqual(via("VoteHub").sort(), ["Big Data Poll|2026-10-03", "Overton Insights|2026-10-07"], "the previous VoteHub polls are replaced");
  assert.equal(st.PollCheck.ok, true);
  assert.equal(st.PollCheck.kept, false);
  assert.equal(st.PollCheck.polls, 3, "On Point x3; the UMass copy is a duplicate");
  assert.deepEqual(r.matchups.map((m) => m.key), ["Vance|Newsom", "DeSantis|Newsom", "Rubio|Buttigieg"]);
  assert.deepEqual(fec["Dan Greaney"], ["P80009384", 78022.97]);
  assert.deepEqual(fec["Royce White"], ["P80010549", null]);
  assert.deepEqual(fec["Gregory Bovino"], [null, null]);
  assert.deepEqual(searches, [["Royce White", "Gregory Bovino", "James Fishback"]]);
  assert.deepEqual(st.FEC, { name: "FEC", ok: true, polls: 0, kept: false, note: "matched 2 of 4 declared, exploratory or status-unclear candidates" });
  assert.deepEqual(r.candKept, ["D"], "no D article given: the previous (empty) D list is kept");
});

test("outside sources: VoteHub rejected -> its previous polls carried over, ok false, kept true", async () => {
  const { st, via } = await run({ votehub: no("HTTP 429 (https://api.votehub.com/polls)") });
  assert.deepEqual(st.VoteHub, { name: "VoteHub", ok: false, polls: 2, kept: true, note: "HTTP 429 (https://api.votehub.com/polls)" });
  assert.deepEqual(via("VoteHub").sort(), ["Big Data Poll|2026-05-27", "Echelon Insights|2026-06-01"]);
  // Nothing to carry: kept is false.
  const none = await run({ votehub: no("timed out"), previous: null });
  assert.deepEqual(none.st.VoteHub, { name: "VoteHub", ok: false, polls: 0, kept: false, note: "timed out" });
  // An implausible response counts as a failure too.
  assert.equal((await run({ votehub: ok({ error: "x" }) })).st.VoteHub.note, "nothing plausible returned");
});

test("outside sources: PollCheck rejected -> its previous polls carried over", async () => {
  const { st, via, r } = await run({ pollcheck: no("HTTP 503") });
  assert.deepEqual(st.PollCheck, { name: "PollCheck", ok: false, polls: 2, kept: true, note: "HTTP 503" });
  assert.deepEqual(via("PollCheck"), ["On Point Polling|2026-11-16", "On Point Polling|2026-11-16"]);
  assert.deepEqual(r.matchups.map((m) => m.key), ["Vance|Newsom", "DeSantis|Newsom"]);
  const none = await run({ pollcheck: no("HTTP 503"), previous: null });
  assert.equal(none.st.PollCheck.kept, false);
  assert.equal(none.st.PollCheck.polls, 0);
});

test("outside sources: one PollCheck matchup file failed -> only that matchup's polls carried over", async () => {
  const pairs = new Map([...PC_PAIRS].filter(([slug]) => slug !== "desantis-newsom"));
  const { st, r } = await run({ pollcheck: ok({ index: PC_INDEX, pairs, failed: ["desantis-newsom"] }) });
  assert.equal(st.PollCheck.ok, true);
  assert.equal(st.PollCheck.kept, true);
  assert.match(st.PollCheck.note, /^1 of 3 matchup files failed; their polls were kept/);
  const dn = r.matchups.find((m) => m.key === "DeSantis|Newsom");
  assert.deepEqual(dn.national.map((p) => [p.pollster, p.results[0].pct]), [["On Point Polling", 41]]);
  assert.equal(r.matchups.find((m) => m.key === "Rubio|Buttigieg").national.length, 1, "fetched matchups come from the fresh files");
});

test("outside sources: FEC totals 429 -> previous ids and receipts carried over", async () => {
  const { st, fec, searches } = await run({ fecTotals: no("HTTP 429 (https://api.open.fec.gov/v1/candidates/totals/?api_key=…)") });
  assert.equal(st.FEC.ok, false);
  assert.equal(st.FEC.kept, true);
  assert.deepEqual(fec["Dan Greaney"], ["P80009384", 70000]);
  assert.deepEqual(fec["Royce White"], ["P80010549", null]);
  assert.deepEqual(fec["Gregory Bovino"], [null, null]);
  assert.equal(searches.length, 0, "no search after the totals failed");
  // No previous candidates: nothing carried, so kept is false (the page must not say the figures are old).
  const none = await run({ fecTotals: no("HTTP 429"), previous: { ...PREVIOUS(), candidates: undefined } });
  assert.deepEqual(none.st.FEC, { name: "FEC", ok: false, polls: 0, kept: false, note: "HTTP 429" });
  assert.deepEqual(none.fec["Dan Greaney"], [null, null]);
});

test("outside sources: FEC search 429 -> ids found only by the search are carried over, status not ok", async () => {
  const { st, fec } = await run({
    search: async () => {
      throw new Error("HTTP 429 (https://api.open.fec.gov/v1/candidates/?api_key=…)");
    },
  });
  assert.deepEqual(fec["Dan Greaney"], ["P80009384", 78022.97], "the totals still give fresh receipts");
  assert.deepEqual(fec["Royce White"], ["P80010549", null], "kept from the previous file");
  assert.equal(st.FEC.ok, false);
  assert.equal(st.FEC.kept, true);
  assert.match(st.FEC.note, /matched 2 of 4 .*name search failed \(HTTP 429.*1 kept from the previous file/);
});

test("outside sources: a malformed record or an exception while reading never stops the run", async () => {
  // Plausible responses with one bad record each: the bad record is skipped, the rest is used.
  const vh = [...VH_RAW, { subject: "2028 Republican", answers: { choice: "x" } }];
  const index = { pairings: [...PC_INDEX.pairings, { slug: "foo-bar", rep: null, dem: { name: "X" } }] };
  const a = await run({ votehub: ok(vh), pollcheck: ok({ index, pairs: PC_PAIRS, failed: ["foo-bar"] }) });
  assert.equal(a.st.VoteHub.ok, true);
  assert.equal(a.st.VoteHub.polls, 2);
  assert.equal(a.st.PollCheck.ok, true);
  assert.equal(a.st.PollCheck.polls, 3);
  // A record that throws while being read: VoteHub fails soft with its previous polls.
  const evil = { subject: "2028 Republican", answers: [{ get choice() { throw new Error("boom"); } }] };
  const b = await run({ votehub: ok([...VH_RAW, evil]), fecTotals: ok([null, { candidate_id: 5 }]) });
  assert.deepEqual(b.st.VoteHub, { name: "VoteHub", ok: false, polls: 2, kept: true, note: "could not read the response (boom)" });
  assert.deepEqual(b.via("VoteHub").sort(), ["Big Data Poll|2026-05-27", "Echelon Insights|2026-06-01"]);
  assert.equal(b.st.FEC.ok, true, "junk FEC rows are ignored");
});

test("outside sources: a plausible response with no usable polls is a failure (schema drift)", async () => {
  const renamed = VH_RAW.map(({ end_date, ...p }) => ({ ...p, endDate: end_date }));
  const a = await run({ votehub: ok(renamed) });
  assert.deepEqual(a.st.VoteHub, { name: "VoteHub", ok: false, polls: 2, kept: true, note: "no usable polls parsed" });
  const pairs = new Map([...PC_PAIRS].map(([slug, d]) => [slug, { polls: d.polls.map(({ source, ...row }) => ({ ...row, src: source })) }]));
  const b = await run({ pollcheck: ok({ index: PC_INDEX, pairs, failed: [] }) });
  assert.deepEqual(b.st.PollCheck, { name: "PollCheck", ok: false, polls: 2, kept: true, note: "no usable polls parsed" });
  assert.deepEqual(b.r.matchups.map((m) => m.key), ["Vance|Newsom", "DeSantis|Newsom"], "the matchup only PollCheck supplied stays");
});

test("outside sources: a source whose polls fall by more than half keeps its previous polls (unless --force)", async () => {
  const previous = PREVIOUS();
  previous.primaries.D.push(...[1, 2, 3, 4, 5, 6, 7].map((d) => pp(`Pollster ${d}`, `2026-07-0${d}`, { "Kamala Harris": 20 + d }, { via: "VoteHub" })));
  const a = await run({ previous });
  assert.equal(a.st.VoteHub.ok, false);
  assert.equal(a.st.VoteHub.polls, 9);
  assert.match(a.st.VoteHub.note, /polls fell from 9 to 2/);
  const b = await run({ previous, force: true });
  assert.equal(b.st.VoteHub.ok, true);
  assert.equal(b.st.VoteHub.polls, 2);
});

test("PollCheck fetch: an overall deadline and a cap on matchup files, the rest listed as failed", async () => {
  const realFetch = globalThis.fetch;
  const index = { pairings: Array.from({ length: 10 }, (_, i) => ({ slug: `vance-p${i}`, rep: { name: "JD Vance" }, dem: { name: `P ${i}` } })) };
  const hang = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  // AbortSignal.timeout's timer does not keep Node alive (a real socket would): hold the loop open meanwhile.
  const keepAlive = setInterval(() => {}, 50);
  try {
    // Every matchup file stalls: the fetch ends at the deadline, not after 10 file timeouts.
    globalThis.fetch = async (url, { signal }) => (String(url).endsWith("index.json") ? new Response(JSON.stringify(index)) : hang(signal));
    const t0 = Date.now();
    const r = await S.fetchPollCheck({ deadlineMs: 300, fileTimeoutMs: 10_000 });
    assert.ok(Date.now() - t0 < 2_000, `took ${Date.now() - t0} ms`);
    assert.equal(r.pairs.size, 0);
    assert.deepEqual([...r.failed].sort(), index.pairings.map((p) => p.slug).sort());
    // Files past the cap are not fetched and count as failed.
    globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith("index.json") ? index : { polls: [] }));
    const c = await S.fetchPollCheck({ maxPairings: 4 });
    assert.equal(c.pairs.size, 4);
    assert.deepEqual(c.failed, ["vance-p4", "vance-p5", "vance-p6", "vance-p7", "vance-p8", "vance-p9"]);
  } finally {
    clearInterval(keepAlive);
    globalThis.fetch = realFetch;
  }
});

test("outside sources: modification notices for the CC-licensed sources", () => {
  for (const name of ["VoteHub", "PollCheck"]) assert.match(S.EXTERNAL_SOURCES.find((s) => s.name === name).title, /changes made: /);
});

await runTests();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
