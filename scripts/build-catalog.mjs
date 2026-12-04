#!/usr/bin/env node
// Builds the catalog files from what is on disk under public/data/ (re-runnable; missing directories are skipped):
//   public/data/people.json   PeopleFile: one row per person in races/*.json and statewide/*.json (not local candidates);
//                             kept for the scripts (stable ids, validation) and as a download; the site loads the shards:
//   public/data/people/XX.json      PeopleShard: the people whose id starts with XX (personShard in src/lib/datafiles.ts)
//   public/data/people/index.json   PeopleIndex: shard list, redirects and Bioguide id -> person id
//   public/data/years/YYYY.json     StateRaces (kind "year"): one election year's federal and statewide contests in every
//                             state, plus the earlier contests (8 years) the year page needs for party flips
//   public/data/offices.json  OfficeDef[]: every office slug found (federal, statewide, local)
//   public/data/search.json   SearchIndex: people, states, offices, districts, races of note, local places, pages
//   public/data/index.json    DataIndex: what exists, with counts and sizes
// and writes each person's id back into races/*.json and statewide/*.json as RaceCand.pid, with the person's display
// name as RaceCand.name (the source's spelling, when it differs, stays in RaceCand.ballot and is what people are matched on).
//
//   node scripts/build-catalog.mjs
//
// Person ids follow research-drill-inventory.md section 2.3: names are normalised (accents, "LAST, FIRST", nicknames in
// quotes or brackets, suffixes), keyed by state + surname + canonical first name (nickname table), linked to members of
// Congress through congress-legislators (Bioguide, FEC, Wikidata, Ballotpedia, Wikipedia; CC0), presidential candidates
// get one national key, and data/people-overrides.json holds the hand-made merges, splits, names and fixed slugs.
// congress-legislators is downloaded into data/raw/congress-legislators/ when missing; data/congress-legislators.json is a
// committed copy cut down to the fields used here, refreshed by every run that has the full files, and used when the
// download fails (a CI run with no data/raw), so the people and their ids come out the same either way.
// Ids stay stable across rebuilds: a person inherits the id of the person in the previous people.json with whom they share
// the most race ids; ids that disappear are kept as redirects.
import fs from "node:fs";
import path from "node:path";
import { STATES } from "./lib.mjs";
import { OFFICES as STATEWIDE_OFFICES } from "./statewide-lib.mjs";
import { personShard } from "../src/lib/datafiles.ts";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const DATA = path.join(ROOT, "public", "data");
const CL_DIR = path.join(ROOT, "data", "raw", "congress-legislators");
const OVERRIDES = path.join(ROOT, "data", "people-overrides.json");
const CL_SNAPSHOT = path.join(ROOT, "data", "congress-legislators.json");
const GENERATED = new Date().toISOString();
const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";
const STATE_NAME = Object.fromEntries(STATES.map(([a, n]) => [a, n]));
const warnings = [];
const warn = (m) => warnings.push(m);
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const listJson = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^[A-Z]{2}\.json$/.test(f)).sort() : []);

// ---------------------------------------------------------------------------
// congress-legislators (downloaded on first run)
// ---------------------------------------------------------------------------
const CL_FILES = ["legislators-current.json", "legislators-historical.json", "executive.json"];
const servedSince1975 = (p) => p.terms.some((t) => +t.end.slice(0, 4) >= 1975);
// only the fields this script reads (ids copied into people.json, names, and terms for the seat and incumbency checks)
const pick = (o, ks) => Object.fromEntries(ks.filter((k) => o?.[k] != null).map((k) => [k, o[k]]));
const trimMember = (p) => ({
  id: pick(p.id, ["bioguide", "fec", "wikidata", "ballotpedia", "wikipedia"]),
  name: pick(p.name, ["first", "middle", "last", "nickname", "suffix", "official_full"]),
  terms: p.terms.map((t) => pick(t, ["type", "state", "district", "start", "end"])),
});
async function ensureLegislators() {
  fs.mkdirSync(CL_DIR, { recursive: true });
  const failed = [];
  for (const f of CL_FILES) {
    const file = path.join(CL_DIR, f);
    if (fs.existsSync(file)) continue;
    const url = `https://unitedstates.github.io/congress-legislators/${f}`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        JSON.parse(buf.toString("utf8")); // a truncated or HTML error body is not saved
        fs.writeFileSync(file, buf);
        console.log(`downloaded ${url}`);
        break;
      } catch (e) {
        if (attempt === 3) failed.push(`${url}: ${e.message}`);
        else await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }
  const prevSnap = fs.existsSync(CL_SNAPSHOT) ? readJson(CL_SNAPSHOT) : null;
  if (failed.length) {
    // all three files or none: a mix of downloaded and missing files would link only some members
    if (prevSnap?.members?.length) {
      warn(`could not download ${failed.join("; ")}; using the committed copy in data/congress-legislators.json (${prevSnap.source ?? "date unknown"})`);
      return { members: prevSnap.members, executive: prevSnap.executive ?? [] };
    }
    warn(`could not download ${failed.join("; ")} and data/congress-legislators.json is missing; person links to Congress will rely on the previous people.json`);
    return { members: [], executive: [] };
  }
  const load = (f) => readJson(path.join(CL_DIR, f));
  const members = [...load("legislators-current.json"), ...load("legislators-historical.json")].filter(servedSince1975).map(trimMember);
  const executive = load("executive.json").filter(servedSince1975).map(trimMember);
  // keep the committed copy in step with the full files (written only when the content changes)
  if (!prevSnap || JSON.stringify(prevSnap.members) !== JSON.stringify(members) || JSON.stringify(prevSnap.executive) !== JSON.stringify(executive)) {
    const source = `congress-legislators (CC0), files of ${new Date(fs.statSync(path.join(CL_DIR, "legislators-current.json")).mtimeMs).toISOString().slice(0, 10)}`;
    fs.writeFileSync(CL_SNAPSHOT, JSON.stringify({ about: "Members of Congress and the executive branch serving since 1975, cut down to the fields scripts/build-catalog.mjs reads. Written by that script; used when the download fails.", source, members, executive }) + "\n");
    console.log(`data/congress-legislators.json: ${members.length} members, ${executive.length} executive (updated)`);
  }
  return { members, executive };
}

// ---------------------------------------------------------------------------
// Name normalisation
// ---------------------------------------------------------------------------
const NICK = {
  BERNIE: "BERNARD", JIM: "JAMES", JIMMY: "JAMES", JAMIE: "JAMES", JOSH: "JOSHUA", BOB: "ROBERT", BOBBY: "ROBERT", ROB: "ROBERT", ROBBIE: "ROBERT", BERT: "ROBERT",
  BILL: "WILLIAM", BILLY: "WILLIAM", WILL: "WILLIAM", WILLIE: "WILLIAM", WM: "WILLIAM", LIAM: "WILLIAM", MIKE: "MICHAEL", MICKEY: "MICHAEL", TOM: "THOMAS", TOMMY: "THOMAS",
  JOE: "JOSEPH", JOEY: "JOSEPH", DAN: "DANIEL", DANNY: "DANIEL", DAVE: "DAVID", DAVY: "DAVID", DICK: "RICHARD", RICK: "RICHARD", RICKY: "RICHARD", RICH: "RICHARD", RICHIE: "RICHARD",
  CHUCK: "CHARLES", CHARLIE: "CHARLES", CHAS: "CHARLES", TED: "EDWARD", ED: "EDWARD", EDDIE: "EDWARD", NED: "EDWARD", JON: "JONATHAN", TONY: "ANTHONY", STEVE: "STEVEN", STEPHEN: "STEVEN",
  KATE: "KATHERINE", KATIE: "KATHERINE", KATHY: "KATHLEEN", CATHY: "CATHERINE", PAT: "PATRICK", PATTY: "PATRICIA", PATSY: "PATRICIA", TRISH: "PATRICIA", SAM: "SAMUEL", SAMMY: "SAMUEL",
  LIZ: "ELIZABETH", BETH: "ELIZABETH", BETSY: "ELIZABETH", BETTY: "ELIZABETH", LIZZIE: "ELIZABETH", ELIZA: "ELIZABETH", CHRIS: "CHRISTOPHER", KIT: "CHRISTOPHER", MATT: "MATTHEW",
  ANDY: "ANDREW", DREW: "ANDREW", DON: "DONALD", DONNIE: "DONALD", RON: "RONALD", RONNIE: "RONALD", GREG: "GREGORY", JERRY: "GERALD", GERRY: "GERALD", LARRY: "LAWRENCE", LAURENCE: "LAWRENCE",
  HANK: "HENRY", HARRY: "HENRY", JACK: "JOHN", JOHNNY: "JOHN", TIM: "TIMOTHY", TIMMY: "TIMOTHY", KEN: "KENNETH", KENNY: "KENNETH", DOUG: "DOUGLAS", FRED: "FREDERICK", FREDDIE: "FREDERICK",
  NICK: "NICHOLAS", NICKY: "NICHOLAS", PETE: "PETER", SUE: "SUSAN", SUSIE: "SUSAN", SUZY: "SUSAN", BECCA: "REBECCA", BECKY: "REBECCA", CHRISSY: "CHRISTINA", CHRISTY: "CHRISTINE",
  ABE: "ABRAHAM", AL: "ALBERT", ALEX: "ALEXANDER", SANDY: "ALEXANDER", BEN: "BENJAMIN", BENNY: "BENJAMIN", BRAD: "BRADLEY", CAL: "CALVIN", CLIFF: "CLIFFORD", CURT: "CURTIS",
  DEB: "DEBORAH", DEBBIE: "DEBORAH", DEBRA: "DEBORAH", DOT: "DOROTHY", DOTTIE: "DOROTHY", ERNIE: "ERNEST", FRANK: "FRANCIS", FRANKIE: "FRANCIS", GENE: "EUGENE", GABE: "GABRIEL",
  HAL: "HAROLD", HOWIE: "HOWARD", JAKE: "JACOB", JEFF: "JEFFREY", GEOFF: "JEFFREY", GEOFFREY: "JEFFREY", JENNY: "JENNIFER", JEN: "JENNIFER", JUDY: "JUDITH", LEN: "LEONARD", LENNY: "LEONARD",
  LOU: "LOUIS", LEW: "LEWIS", MAGGIE: "MARGARET", PEGGY: "MARGARET", MEG: "MARGARET", MARGE: "MARGARET", MANNY: "MANUEL", MARTY: "MARTIN", MEL: "MELVIN", MITCH: "MITCHELL",
  NATE: "NATHAN", NATHANIEL: "NATHAN", PHIL: "PHILIP", PHILLIP: "PHILIP", RAY: "RAYMOND", RANDY: "RANDALL", REG: "REGINALD", ROGER: "ROGER", ROD: "RODNEY", RUSS: "RUSSELL",
  STAN: "STANLEY", TERRY: "TERENCE", TERRENCE: "TERENCE", VAL: "VALERIE", VINCE: "VINCENT", VINNY: "VINCENT", WALT: "WALTER", WALLY: "WALTER", ZACH: "ZACHARY", ZACK: "ZACHARY",
  MITT: "WILLARD", BETO: "ROBERT", NANCE: "NANCY", JOANIE: "JOAN", BARB: "BARBARA", BARBIE: "BARBARA", CINDY: "CYNTHIA", SANDI: "SANDRA", SANDRA: "SANDRA", TERRI: "TERESA", TERESA: "TERESA",
  TERESE: "TERESA", THERESA: "TERESA", HERB: "HERBERT", HERBIE: "HERBERT", OLLIE: "OLIVER", MANDY: "AMANDA", ANDIE: "ANDREA", JOSIE: "JOSEPHINE", BOBBIE: "ROBERTA", KIRSTEN: "KIRSTEN",
};
const SUFFIXES = new Set(["JR", "SR", "II", "III", "IV", "V"]);
const deaccent = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "");

/** "Joshua D. (Josh) Shapiro" -> { first: "JOSHUA", nick: "JOSH", last: "SHAPIRO", middle: "D", suffix: "" } */
function parseName(display) {
  let s = deaccent(display).toUpperCase().replace(/[“”]/g, '"').replace(/[’‘`]/g, "'");
  const nicks = [...s.matchAll(/\(([^)]*)\)|"([^"]*)"/g)].map((m) => (m[1] ?? m[2]).replace(/[^A-Z' -]/g, "").trim()).filter(Boolean);
  s = s.replace(/\([^)]*\)|"[^"]*"/g, " ");
  let last;
  let rest;
  if (s.includes(",")) {
    const [a, ...b] = s.split(",");
    const after = b.join(" ").trim();
    if (after && !SUFFIXES.has(after.replace(/[^A-Z]/g, ""))) { last = a; rest = after; }
  }
  const toks = (x) => x.replace(/\./g, ". ").replace(/[^A-Z'\- ]/g, " ").split(/\s+/).filter(Boolean);
  let t;
  let suffix = "";
  const strip = (arr) => arr.filter((x) => { const bare = x.replace(/[^A-Z]/g, ""); if (SUFFIXES.has(bare)) { suffix = bare; return false; } return true; });
  if (last != null) t = [...strip(toks(rest)), ...strip(toks(last))];
  else t = strip(toks(s));
  t = t.map((x) => x.replace(/^'+|'+$/g, "")).filter(Boolean);
  if (!t.length) return null;
  const lastTok = t[t.length - 1].replace(/[-']/g, "");
  const firstIdx = t.findIndex((x, i) => i < t.length - 1 && x.replace(/[^A-Z]/g, "").length > 1);
  const first = firstIdx >= 0 ? t[firstIdx].replace(/[^A-Z]/g, "") : nicks[0]?.replace(/[^A-Z]/g, "") || t[0].replace(/[^A-Z]/g, "");
  const middle = t.slice(firstIdx >= 0 ? firstIdx + 1 : 0, -1).map((x) => x.replace(/[^A-Z]/g, "")[0] ?? "").join("");
  return { first, nick: nicks[0] ? nicks[0].replace(/[^A-Z]/g, "") : "", last: lastTok, middle, suffix, tokens: t.map((x) => x.replace(/[^A-Z]/g, "")) };
}
const canon = (f) => NICK[f] || f;

const NON_PERSON = /^(working families|conservative|liberal|right to life|independence|independent|democrat|democratic|republican|libertarian|green|unaffiliated|nonpartisan|total|write-?ins?|scattering|scattered|other|others|all others|other \(not itemised\)|none of (these|the) candidates|blank|void|over ?votes?|under ?votes?|yes|no|for|against|approve|reject|uncommitted|no candidate|vacant|not assigned)$/i;
// ballot lines that are not people: tallies (blank, void, affidavit, federal and special ballots, under/over votes),
// "none of these candidates" (Nevada), lumped others, party lines standing in for a candidate, and retention choices
// written into the name ("Catherine M. Fox-No")
const NON_PERSON_2 = /^\[?(none of (these|the above)( candidates)?( \/ other)?|candidates,? none of these|other (candidates|votes|write-?ins?)|miscellaneous|affidavit( ballots)?|federal( ballots)?|special( votes| ballots)?|blank\s*\/\s*void|invalid( votes)?|under\s*\/\s*over( ?votes)?|no name|(independent|republican|democratic) party candidate,?|pro-life|prohibition|moderate)\]?$/i;
const isPerson = (c) => {
  const n = c.name?.trim();
  if (!n || NON_PERSON.test(n) || NON_PERSON_2.test(n) || /^(write-?in|scatter)/i.test(n)) return false;
  if (/\s*-\s*(yes|no)$/i.test(n)) return false;
  return /[a-z]/i.test(n);
};

/** A county's name as the county page shows it (countyLabel in src/lib/county/county.ts): "Philadelphia County",
 *  "Orleans Parish", "Baltimore city", Alaska boroughs and census areas as named. */
function countyLabel(name, state, fips) {
  if (/^02 ?9\d\d$/.test(fips) || /district/i.test(name)) return name;
  if (/\b(city|City|County|Parish|Borough|Municipality|Census Area|District of Columbia)$/.test(name)) return name;
  if (state === "LA") return `${name} Parish`;
  if (state === "AK") return name;
  return `${name} County`;
}

// ---------------------------------------------------------------------------
// Load races
// ---------------------------------------------------------------------------
const files = { races: listJson(path.join(DATA, "races")), statewide: listJson(path.join(DATA, "statewide")) };
const docs = []; // { kind, file, doc }
for (const kind of ["races", "statewide"]) for (const f of files[kind]) { const file = path.join(DATA, kind, f); docs.push({ kind, file, mtime: fs.statSync(file).mtimeMs, doc: readJson(file) }); }

/** Mentions: every person-like candidate line outside local files. */
const mentions = [];
// Names are matched on the source's spelling: an earlier run may have put the person's display name in `name` and the
// source spelling in `ballot`; undo that first so every run starts from the same input.
for (const d of docs) for (const r of d.doc.races) for (const c of r.cands) if (c.ballot) { c.name = c.ballot; delete c.ballot; }
for (const d of docs) {
  for (const r of d.doc.races) {
    if (r.measure || r.office === "retention" || r.office === "ballot_measure") continue;
    r.cands.forEach((c, i) => {
      const oldPid = c.pid;
      delete c.pid;
      if (!isPerson(c)) return;
      const p = parseName(c.name);
      if (!p) return;
      const national = r.office === "president";
      mentions.push({ oldPid, race: r, cand: c, idx: i, p, state: national ? "US" : r.state, raceState: r.state, year: r.year, office: r.office, seat: r.seat ?? "", national });
    });
  }
}
console.log(`catalog: ${docs.length} files, ${mentions.length} candidate mentions`);

// ---------------------------------------------------------------------------
// Union-find over keys
// ---------------------------------------------------------------------------
const parent = new Map();
const find = (k) => {
  if (!parent.has(k)) parent.set(k, k);
  let r = k;
  while (parent.get(r) !== r) r = parent.get(r);
  let x = k;
  while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; }
  return r;
};
const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
const keysOf = (state, p) => {
  const ks = [`${state}|${p.last}|${canon(p.first)}`];
  if (p.nick && canon(p.nick) !== canon(p.first) && p.nick.length > 1) ks.push(`${state}|${p.last}|${canon(p.nick)}`);
  return ks;
};
const OVERRIDES_EARLY = fs.existsSync(OVERRIDES) ? readJson(OVERRIDES) : {};
const SPLITS = (OVERRIDES_EARLY.split ?? []).map((x) => ({ ...x, re: new RegExp(x.match, "i") }));
for (const m of mentions) {
  m.keys = keysOf(m.state, m.p);
  // hand-made splits: mentions of a key whose name matches get their own key ("<key>#split")
  for (const sp of SPLITS) if (m.keys.includes(sp.key) && sp.re.test(m.cand.name)) m.keys = [`${sp.key}#split`];
  m.key = m.keys[0];
  for (const k of m.keys) find(k);
  for (const k of m.keys.slice(1)) union(m.keys[0], k);
}

// ---------------------------------------------------------------------------
// Bioguide links for House and Senate mentions (term in that state, seat and Congress), then for whole keys
// ---------------------------------------------------------------------------
async function main() {
  const { members, executive } = await ensureLegislators();
  const overrides = fs.existsSync(OVERRIDES) ? readJson(OVERRIDES) : { merge: [], split: [], names: {}, slugs: {}, ids: {} };
  const byBio = new Map(members.map((p) => [p.id.bioguide, p]));
  const memberTokens = (p) => new Set([p.name.last, p.name.first, p.name.nickname, p.name.official_full, p.name.middle].filter(Boolean).flatMap((x) => deaccent(x).toUpperCase().replace(/[.,’']/g, " ").split(/[\s-]+/)).map((x) => x.replace(/[^A-Z]/g, "")).filter((x) => x.length > 1));
  const memberLast = (p) => deaccent(p.name.last).toUpperCase().split(/\s+/).pop().replace(/[^A-Z]/g, "");
  const termIdx = new Map(); // H|ST|dist|year or S|ST|year -> [{p, t}]
  for (const p of members) for (const t of p.terms) {
    const y = +t.start.slice(0, 4);
    const ys = [y, y - 1]; // elected in November of the year before the January start, or in the same year (specials)
    for (const ey of ys) {
      const k = t.type === "rep" ? `H|${t.state}|${t.district <= 0 ? 0 : t.district}|${ey}` : `S|${t.state}|${ey}`;
      (termIdx.get(k) || termIdx.set(k, []).get(k)).push({ p, t });
    }
  }
  /** First names agree: a full given name (or nickname) in common, or the same first initial. */
  const firstOk = (m, p) => {
    const split = (x) => deaccent(x ?? "").toUpperCase().replace(/[.]/g, ". ").replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean);
    const bio = [...split(p.name.first), ...split(p.name.nickname), ...split(p.name.middle)];
    const mine = [...m.p.tokens.slice(0, -1), m.p.nick].filter(Boolean);
    if (bio.some((b) => b.length > 1 && mine.some((x) => x.length > 1 && canon(x) === canon(b)))) return true;
    // same first initial ("Vic" Fazio / Victor, "Newt" / Newton); different initials veto (Robert vs Doris Matsui)
    const b0 = [split(p.name.first)[0], split(p.name.nickname)[0]].filter(Boolean);
    const m0 = [mine[0], m.p.nick].filter(Boolean);
    return b0.some((b) => m0.some((x) => b[0] === x[0]));
  };
  const nameOk = (m, p) => {
    if (!firstOk(m, p)) return false;
    const toks = memberTokens(p);
    const ml = m.p.last;
    if (memberLast(p) === ml || toks.has(ml)) return true;
    return m.p.tokens.some((t) => t.length > 2 && t === memberLast(p));
  };
  let linked = 0;
  for (const m of mentions) {
    if (m.office !== "house" && m.office !== "senate") continue;
    if (!m.cand.winner) continue;
    const y = m.race.date ? +m.race.date.slice(0, 4) : m.year;
    const dist = m.seat === "00" || m.seat === "" ? 0 : Number(m.seat);
    const cands = m.office === "house" ? [...(termIdx.get(`H|${m.raceState}|${dist}|${y}`) ?? []), ...(dist === 0 ? termIdx.get(`H|${m.raceState}|1|${y}`) ?? [] : [])] : termIdx.get(`S|${m.raceState}|${y}`) ?? [];
    const ok = [...new Map(cands.filter(({ p }) => nameOk(m, p)).map(({ p }) => [p.id.bioguide, p])).values()];
    if (ok.length === 1) { m.bio = ok[0].id.bioguide; linked++; }
    else if (ok.length > 1) {
      const exact = ok.filter((p) => canon(deaccent(p.name.first).toUpperCase().replace(/[^A-Z]/g, "")) === canon(m.p.first) || canon(deaccent(p.name.nickname ?? "").toUpperCase().replace(/[^A-Z]/g, "")) === canon(m.p.first));
      if (exact.length === 1) { m.bio = exact[0].id.bioguide; linked++; }
    }
  }
  const winnersHS = mentions.filter((m) => (m.office === "house" || m.office === "senate") && m.cand.winner && m.year < 2026);
  console.log(`bioguide: ${winnersHS.filter((m) => m.bio).length} of ${winnersHS.length} House/Senate winners (1976-2024) linked`);

  // Name keys of each member, for linking the rest of a key's mentions.
  const memberKeys = (p) => {
    const states = [...new Set(p.terms.map((t) => t.state))];
    const f = deaccent(p.name.first).toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/)[0];
    const n = deaccent(p.name.nickname ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    const lasts = new Set([memberLast(p), deaccent(p.name.last).toUpperCase().replace(/[^A-Z]/g, "")]);
    const out = [];
    for (const st of states) for (const l of lasts) for (const x of [f, n].filter(Boolean)) out.push(`${st}|${l}|${canon(x)}`);
    return out;
  };
  // A key whose linked mentions point at one member: every mention of the key gets that member.
  const bioByRoot = new Map();
  for (const m of mentions) if (m.bio) {
    const r = find(m.key);
    (bioByRoot.get(r) || bioByRoot.set(r, new Set()).get(r)).add(m.bio);
  }
  // Keys with no linked winner: match the member's own name keys (losers who served at another time, governors who
  // served in Congress), only when exactly one member carries that key.
  const keyToMembers = new Map();
  for (const p of members) for (const k of memberKeys(p)) (keyToMembers.get(k) || keyToMembers.set(k, new Set()).get(k)).add(p.id.bioguide);
  for (const m of mentions) {
    if (m.national) continue;
    const r = find(m.key);
    if (bioByRoot.has(r)) continue;
    const set = keyToMembers.get(m.key);
    if (set && set.size === 1) {
      const bio = [...set][0];
      const p = byBio.get(bio);
      const yrs = p.terms.map((t) => +t.start.slice(0, 4));
      // within 20 years of the member's service, to avoid namesakes
      if (Math.min(...yrs) - 20 <= m.year && m.year <= Math.max(...yrs) + 20) bioByRoot.set(r, new Set([bio]));
    }
  }
  // Overrides: keys linked to a member by hand (members known by a middle name, a nickname not in the table, or a changed surname).
  for (const [k, bio] of Object.entries(overrides.bioguide ?? {})) {
    if (!parent.has(k)) { warn(`override bioguide: key ${k} not found`); continue; }
    if (!byBio.has(bio)) { warn(`override bioguide: ${bio} not in congress-legislators`); continue; }
    bioByRoot.set(find(k), new Set([bio]));
    for (const m of mentions) if (m.keys.includes(k) && m.cand.winner && (m.office === "house" || m.office === "senate")) m.bio = bio;
  }
  // National candidates: executive branch (presidents and vice presidents) by name and middle initials; members of
  // Congress only for candidates with a real share of the vote (0.3%+) or electoral votes, when the name is unique.
  const natLinks = new Map(); // root -> {bio?, exec?}
  const execPeople = executive.map((p) => ({ p, first: canon(deaccent(p.name.first).toUpperCase().split(/\s+/)[0].replace(/[^A-Z]/g, "")), nick: canon(deaccent(p.name.nickname ?? "").toUpperCase().replace(/[^A-Z]/g, "")), last: memberLast(p), mid: deaccent(p.name.middle ?? "").toUpperCase().split(/\s+/).map((x) => x[0] ?? "").join("") }));
  const natMentions = mentions.filter((m) => m.national && m.race.state === "US");
  for (const m of natMentions) {
    const r = find(m.key);
    if (natLinks.has(r) && natLinks.get(r).exec) continue;
    const hits = execPeople.filter((e) => e.last === m.p.last && (e.first === canon(m.p.first) || e.nick === canon(m.p.first) || (m.p.nick && e.nick === canon(m.p.nick))));
    let e = hits.length === 1 ? hits[0] : hits.find((x) => m.p.middle && x.mid && x.mid.startsWith(m.p.middle.replace(/[^A-Z]/g, "")));
    if (hits.length > 1 && !m.p.middle) e = null;
    if (e) { natLinks.set(r, { exec: e.p, bio: e.p.id.bioguide }); continue; }
    if ((m.cand.pct ?? 0) < 0.3 && !m.cand.ev) continue;
    const pool = members.filter((p) => memberLast(p) === m.p.last && memberKeys(p).some((k) => k.endsWith(`|${canon(m.p.first)}`)));
    if (pool.length === 1) natLinks.set(r, { bio: pool[0].id.bioguide });
  }
  for (const [r, l] of natLinks) if (l.bio) bioByRoot.set(r, new Set([...(bioByRoot.get(r) ?? []), l.bio]));

  // Merge keys that share one member (people who ran in several states, presidential candidates who served in Congress).
  const rootByBio = new Map();
  for (const [r, set] of bioByRoot) if (set.size === 1) {
    const bio = [...set][0];
    if (rootByBio.has(bio)) union(rootByBio.get(bio), r);
    else rootByBio.set(bio, r);
  }
  // Overrides: merges.
  const allKeys = new Set(mentions.flatMap((m) => m.keys));
  for (const g of overrides.merge ?? []) {
    const present = g.keys.filter((k) => allKeys.has(k));
    if (present.length < 2) { if (present.length === 1 && g.keys.length > 1) warn(`override merge: only ${present.join(",")} found of ${g.keys.join(", ")}`); continue; }
    for (const k of present.slice(1)) union(present[0], k);
  }

  // ---------------------------------------------------------------------------
  // Group mentions into people; split where the evidence says there are several
  // ---------------------------------------------------------------------------
  const groups = new Map();
  for (const m of mentions) {
    const r = find(m.key);
    (groups.get(r) || groups.set(r, []).get(r)).push(m);
  }
  const people = []; // { mentions, bio?, exec?, anchorKeys }
  let splitBio = 0, splitConflict = 0, splitGap = 0, splitOverride = 0, splitSameRace = 0;
  const review = []; // questionable splits for a person to check (merge them in data/people-overrides.json if they are one person)
  for (const [root, ms] of groups) {
    if (ms.some((m) => m.keys[0].endsWith("#split"))) splitOverride++;
    for (const part of [ms]) {
      // several members in one key: split by member; unlinked mentions go to the member with the same suffix, else the nearest in time
      const bios = [...new Set(part.map((m) => m.bio).filter(Boolean))];
      let subs;
      if (bios.length > 1) {
        splitBio++;
        const byB = new Map(bios.map((b) => [b, []]));
        for (const m of part) {
          if (m.bio) { byB.get(m.bio).push(m); continue; }
          const scored = bios.map((b) => {
            const p = byBio.get(b);
            const suf = (deaccent(p.name.suffix ?? "").toUpperCase().replace(/[^A-Z]/g, ""));
            const yrs = p.terms.map((t) => +t.start.slice(0, 4));
            const dist = Math.min(...yrs.map((y) => Math.abs(y - m.year)));
            return { b, score: (suf && suf === m.p.suffix ? -1000 : 0) + (m.p.suffix && suf !== m.p.suffix ? 500 : 0) + dist };
          }).sort((a, b) => a.score - b.score);
          byB.get(scored[0].b).push(m);
        }
        subs = [...byB.values()];
      } else subs = [part];
      for (const sub of subs) {
        let bio = [...new Set(sub.map((m) => m.bio).filter(Boolean))][0];
        if (!bio) {
          const set = bioByRoot.get(root);
          if (set && set.size === 1) bio = [...set][0];
        }
        // same year, same office, different districts: different people (no member link to tell them apart)
        let chunks = [sub];
        if (!bio) {
          // only numbered districts can clash (statewide seats and primaries carry free-text seat names)
          const districted = (m) => (m.office === "house" || m.office === "state_house" || m.office === "state_senate") && /^\d+$/.test(m.seat) && !m.race.special && m.race.stage === "general";
          const conflict = sub.some((a) => districted(a) && sub.some((b) => b !== a && districted(b) && a.year === b.year && a.office === b.office && a.raceState === b.raceState && a.seat !== b.seat));
          if (conflict) {
            splitConflict++;
            review.push(`same-year clash: ${sub[0].key}: ${sub.map((m) => `${m.race.id} ${m.cand.name}`).join("; ")}`);
            const bySeat = new Map();
            for (const m of sub) { const k = m.office === "house" || m.office.startsWith("state_") ? `${m.office}|${m.seat}` : "*"; (bySeat.get(k) || bySeat.set(k, []).get(k)).push(m); }
            const star = bySeat.get("*") ?? [];
            bySeat.delete("*");
            chunks = [...bySeat.values()];
            if (star.length) { if (chunks.length) chunks.sort((a, b) => b.length - a.length)[0].push(...star); else chunks = [star]; }
          }
          // 24+ year gap between appearances: probably a namesake (parent and child), unless merged by hand
          const merged = (overrides.merge ?? []).some((g) => g.keys.some((k) => sub.some((m) => m.keys.includes(k))));
          if (!merged) {
            const out = [];
            for (const ch of chunks) {
              const ys = [...new Set(ch.map((m) => m.year))].sort((a, b) => a - b);
              let cut = null;
              for (let i = 1; i < ys.length; i++) if (ys[i] - ys[i - 1] >= 24) cut = ys[i];
              if (cut != null) { splitGap++; review.push(`gap of 24+ years: ${ch[0].key}: ${ch.map((m) => `${m.race.id} ${m.cand.name}`).join("; ")}`); out.push(ch.filter((m) => m.year < cut), ch.filter((m) => m.year >= cut)); }
              else out.push(ch);
            }
            chunks = out;
          }
        }
        // one person runs at most once in a contest: a namesake in the same race ("John H. Lewis Sr." against John
        // Lewis, GA-5 1998) is split off, keeping the mention linked to the member (or the winner) with the key
        {
          const out = [];
          for (const ch of chunks) {
            const byRace = new Map();
            for (const m of ch) (byRace.get(m.race.id) || byRace.set(m.race.id, []).get(m.race.id)).push(m);
            const extra = [];
            for (const ms of byRace.values()) {
              if (ms.length < 2) continue;
              ms.sort((a, b) => Number(!!b.bio) - Number(!!a.bio) || Number(!!b.cand.winner) - Number(!!a.cand.winner) || (b.cand.votes ?? 0) - (a.cand.votes ?? 0));
              extra.push(...ms.slice(1));
            }
            if (!extra.length) { out.push(ch); continue; }
            splitSameRace++;
            review.push(`same-race namesakes: ${ch[0].key}: ${extra.map((m) => `${m.race.id} ${m.cand.name}`).join("; ")}`);
            const drop = new Set(extra);
            out.push(ch.filter((m) => !drop.has(m)));
            // the namesakes stay together only when no two of them share a race either
            const groupsX = [];
            for (const m of extra) {
              const g = groupsX.find((x) => !x.some((y) => y.race.id === m.race.id));
              if (g) g.push(m); else groupsX.push([m]);
            }
            for (const g of groupsX) { for (const m of g) m.noBio = true; out.push(g); }
          }
          chunks = out;
        }
        for (const ch of chunks) {
          const nat = natLinks.get(root);
          const exec = nat?.exec && (!bio || nat.bio === bio || !nat.bio) && ch.some((m) => m.national) ? nat.exec : null;
          const own = ch.every((m) => m.noBio) ? undefined : bio;
          people.push({ mentions: ch, bio: own, exec: own ? exec : null, keys: [...new Set(ch.flatMap((m) => m.keys))].map((k) => (ch.every((m) => m.noBio) ? `${k}#namesake` : k)) });
        }
      }
    }
  }
  // one record per member of Congress
  {
    const byB = new Map();
    for (const p of people) if (p.bio) { if (byB.has(p.bio)) { const q = byB.get(p.bio); q.mentions.push(...p.mentions); q.keys = [...new Set([...q.keys, ...p.keys])]; q.exec ||= p.exec; p.dead = true; } else byB.set(p.bio, p); }
    for (let i = people.length - 1; i >= 0; i--) if (people[i].dead) people.splice(i, 1);
  }
  fs.writeFileSync(path.join(ROOT, "data", "raw", "people-review.txt"), review.join("\n") + "\n");
  console.log(`people: ${people.length} (splits: ${splitBio} by Bioguide, ${splitConflict} same-year clashes, ${splitGap} gaps of 24+ years, ${splitSameRace} namesakes in one race, ${splitOverride} by override)`);

  // ---------------------------------------------------------------------------
  // Person records
  // ---------------------------------------------------------------------------
  const cleanName = (n) => {
    // "Joshua D. (Josh) Shapiro" -> "Josh Shapiro"; 'Edward "Ed" Clark' -> "Ed Clark"
    const m = n.match(/^(.*?)\s*[("“]([^)"”]+)[)"”]\s*(.*)$/);
    if (!m) return n.replace(/\s+/g, " ").trim();
    const after = m[3].trim();
    const nick = m[2].trim();
    if (!after) return m[1].trim();
    if (/\s/.test(nick) || nick.length < 2) return `${m[1]} ${after}`.replace(/\s+/g, " ").trim();
    return `${nick} ${after}`.replace(/\s+/g, " ").trim();
  };
  const slugify = (s) => deaccent(s).toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const ovr = (p, field) => { for (const k of [...p.keys].sort((a, b) => Number(b.endsWith("#split")) - Number(a.endsWith("#split")))) if (overrides[field]?.[k] != null) return overrides[field][k]; if (p.bio && overrides[field]?.[`bioguide:${p.bio}`] != null) return overrides[field][`bioguide:${p.bio}`]; return null; };
  const OFFICE_RANK = { president: 0, senate: 1, governor: 2, house: 3 };
  const records = [];
  for (const p of people) {
    const ms = p.mentions.sort((a, b) => a.year - b.year || (OFFICE_RANK[a.office] ?? 9) - (OFFICE_RANK[b.office] ?? 9));
    const member = p.bio ? byBio.get(p.bio) ?? executive.find((e) => e.id.bioguide === p.bio) : null;
    const src = member ?? p.exec;
    // most frequent spelling; Wikipedia and state-feed names (the common form, "Doug Mastriano") weigh more, then fewer words
    const names = new Map();
    for (const m of ms) {
      const c = cleanName(m.cand.name);
      const common = /^(wikipedia|openamerica)/.test(m.race.src) ? 0.5 : 0;
      names.set(c, (names.get(c) || 0) + 1 + common + m.year / 1e6);
    }
    for (const [n, v] of names) names.set(n, v - n.split(" ").length * 0.01);
    let name = ovr(p, "names");
    if (!name && src) {
      const w = src.id?.wikipedia;
      name = w ? w.replace(/\s*\([^)]*\)$/, "") : src.name.official_full ?? `${src.name.nickname ?? src.name.first} ${src.name.last}${src.name.suffix ? ` ${src.name.suffix}` : ""}`;
    }
    if (!name) name = [...names].sort((a, b) => b[1] - a[1])[0][0];
    const aliases = [...new Set(ms.map((m) => m.cand.name))].filter((n) => n !== name);
    const states = [...new Set(ms.filter((m) => !m.national).map((m) => m.raceState))];
    const stateCount = new Map();
    for (const m of ms) if (!m.national) stateCount.set(m.raceState, (stateCount.get(m.raceState) || 0) + 1);
    const national = ms.some((m) => m.national);
    const primary = [...stateCount].sort((a, b) => b[1] - a[1] || 0)[0]?.[0] ?? null;
    const partyCount = new Map();
    for (const m of ms) partyCount.set(m.cand.party, (partyCount.get(m.cand.party) || 0) + 1 + m.year / 1e5);
    const party = [...partyCount].sort((a, b) => b[1] - a[1])[0][0];
    const races = [...new Set(ms.map((m) => m.race.id))];
    const offices = [...new Set(ms.map((m) => m.office))];
    const ids = {};
    const srcIds = { ...(p.exec?.id ?? {}), ...(member?.id ?? {}) };
    if (srcIds.bioguide) ids.bioguide = srcIds.bioguide;
    if (srcIds.fec?.length) ids.fec = srcIds.fec;
    if (srcIds.wikidata) ids.wikidata = srcIds.wikidata;
    if (srcIds.ballotpedia) ids.ballotpedia = srcIds.ballotpedia;
    if (srcIds.wikipedia) ids.wikipedia = srcIds.wikipedia;
    Object.assign(ids, ovr(p, "ids") ?? {});
    const base = slugify(name) + (national ? "" : primary ? `-${primary.toLowerCase()}` : "");
    records.push({ p, name, aliases, states: national && !states.length ? ["US"] : states, span: [ms[0].year, ms[ms.length - 1].year], offices, party, races, ids, base, fixedSlug: ovr(p, "slugs"), national, primary, ms });
  }

  // ---------------------------------------------------------------------------
  // Stable ids: fixed slugs, then inherit from the previous people.json by shared races, then new slugs
  // ---------------------------------------------------------------------------
  const prevFile = path.join(DATA, "people.json");
  const prev = fs.existsSync(prevFile) ? readJson(prevFile) : { people: [], redirects: {} };
  // previous id of each mention: the pid already in the race file, else the previous person in that race with this name
  // (race ids change when a data builder renames contests: then the previous person is found by year, state and office,
  // and a respelt name ("Alen" -> "Allen Loughry") by surname when one previous person in that contest has it)
  const prevByRace = new Map();
  const prevByContest = new Map(); // year|state|office -> people
  const raceKeyOf = (id) => id.split("-").slice(0, 3).join("|");
  for (const q of prev.people) {
    const names = new Set([q.name, ...(q.aliases ?? [])]);
    const lasts = new Set([...names].map((n) => parseName(n)?.last).filter(Boolean));
    for (const r of q.races) {
      (prevByRace.get(r) || prevByRace.set(r, []).get(r)).push({ id: q.id, names, lasts });
      const k = raceKeyOf(r);
      const arr = prevByContest.get(k) || prevByContest.set(k, []).get(k);
      if (!arr.some((x) => x.id === q.id)) arr.push({ id: q.id, names, lasts });
    }
  }
  const prevIds = new Set(prev.people.map((q) => q.id));
  let inheritedByContest = 0;
  for (const m of mentions) {
    if (m.oldPid && !prevIds.has(m.oldPid) && prev.redirects?.[m.oldPid]) m.oldPid = prev.redirects[m.oldPid];
    if (m.oldPid && prevIds.has(m.oldPid)) continue;
    const inRace = prevByRace.get(m.race.id) ?? [];
    let opts = inRace.filter((q) => q.names.has(m.cand.name));
    if (!opts.length) opts = inRace.filter((q) => q.lasts.has(m.p.last));
    if (!opts.length && !inRace.length) {
      const inContest = prevByContest.get(raceKeyOf(m.race.id)) ?? [];
      opts = inContest.filter((q) => q.names.has(m.cand.name));
      if (opts.length === 1) inheritedByContest++;
    }
    m.oldPid = opts.length === 1 ? opts[0].id : undefined;
  }
  if (inheritedByContest) console.log(`ids: ${inheritedByContest} mentions in renamed contests matched to their previous person by year, state, office and name`);
  const used = new Set();
  for (const rec of records) if (rec.fixedSlug) { rec.id = rec.fixedSlug; used.add(rec.id); }
  // candidate inheritances, best overlap first
  const claims = [];
  for (const rec of records) {
    if (rec.id) continue;
    const counts = new Map();
    for (const m of rec.ms) if (m.oldPid) counts.set(m.oldPid, (counts.get(m.oldPid) || 0) + 1);
    for (const [q, n] of counts) claims.push({ rec, q, n });
  }
  claims.sort((a, b) => b.n - a.n);
  for (const c of claims) if (!c.rec.id && !used.has(c.q)) { c.rec.id = c.q; used.add(c.q); }
  // without congress-legislators on disk (e.g. a CI run where the download failed), keep the previous identifiers
  if (!members.length) {
    const prevById = new Map(prev.people.map((q) => [q.id, q]));
    for (const rec of records) if (rec.id && !Object.keys(rec.ids).length && prevById.get(rec.id)?.ids) rec.ids = prevById.get(rec.id).ids;
  }
  // new ids
  records.sort((a, b) => a.span[0] - b.span[0] || b.races.length - a.races.length || a.base.localeCompare(b.base));
  for (const rec of records) {
    if (rec.id) continue;
    let id = rec.base || "person";
    let i = 2;
    while (used.has(id)) id = `${rec.base}-${i++}`;
    rec.id = id;
    used.add(id);
  }
  // redirects: previous ids no longer used -> the person who took most of their races
  const redirects = { ...(prev.redirects ?? {}) };
  const takenBy = new Map(); // old id -> Map(new id -> mentions)
  const curByContest = new Map(); // year|state|office -> [{ rec, p }]
  for (const rec of records) for (const m of rec.ms) {
    if (m.oldPid) { const t = takenBy.get(m.oldPid) || takenBy.set(m.oldPid, new Map()).get(m.oldPid); t.set(rec.id, (t.get(rec.id) || 0) + 1); }
    const k = raceKeyOf(m.race.id);
    (curByContest.get(k) || curByContest.set(k, []).get(k)).push({ rec, p: m.p });
  }
  for (const q of prev.people) {
    if (used.has(q.id)) continue;
    const best = [...(takenBy.get(q.id) ?? [])].sort((a, b) => b[1] - a[1])[0];
    if (best) { redirects[q.id] = best[0]; continue; }
    // nobody inherited the id (a respelt name merged into the person already holding the right spelling, or a contest
    // renamed): send it to the one current person with the same surname in the same contests
    const lasts = new Set([q.name, ...(q.aliases ?? [])].map((n) => parseName(n)?.last).filter(Boolean));
    const votes = new Map();
    for (const r of q.races) for (const m of curByContest.get(raceKeyOf(r)) ?? []) if (lasts.has(m.p.last)) votes.set(m.rec.id, (votes.get(m.rec.id) || 0) + 1);
    if (votes.size === 1) redirects[q.id] = [...votes.keys()][0];
  }
  for (const [k, v] of Object.entries(redirects)) { if (used.has(k)) delete redirects[k]; else { let t = v, n = 0; while (redirects[t] && n++ < 10) t = redirects[t]; redirects[k] = t; } }
  // a redirect must land on a current person (an older redirect whose target was later dropped goes)
  for (const [k, v] of Object.entries(redirects)) if (!used.has(v)) delete redirects[k];
  const lostIds = prev.people.filter((q) => !used.has(q.id));
  if (lostIds.length) console.log(`ids: ${lostIds.length} previous person ids not used now, ${lostIds.filter((q) => redirects[q.id]).length} redirected (the rest were people only in contests that are no longer in the data)`);

  // ---------------------------------------------------------------------------
  // Write pid (and incumbency from Congress terms where the source has none) back into the race files
  // ---------------------------------------------------------------------------
  let incAdded = 0;
  let renamed = 0;
  for (const rec of records) for (const m of rec.ms) {
    m.cand.pid = rec.id;
    // one name per person across tables, seat histories and search ("Thomas Jonathan (Jon) Ossoff" -> "Jon Ossoff")
    if (rec.name && m.cand.name !== rec.name) { m.cand.ballot = m.cand.name; m.cand.name = rec.name; renamed++; }
    // incumbents before 2006 (the candidates dataset marks them from 2006): serving a term of this chamber in this state on election day
    if (!m.cand.inc && rec.p.bio && (m.office === "house" || m.office === "senate") && m.year < 2006) {
      const p = byBio.get(rec.p.bio);
      const day = `${m.year}-11-01`;
      if (p && p.terms.some((t) => t.type === (m.office === "house" ? "rep" : "sen") && t.state === m.raceState && t.start <= day && t.end >= day)) { m.cand.inc = true; m.race._incAdded = true; incAdded++; }
    }
  }
  console.log(`names: ${renamed} candidate lines show the person's name instead of the source spelling (kept as ballot)`);
  const candOrder = (c) => {
    const o = { name: c.name };
    if (c.pid) o.pid = c.pid;
    if (c.ballot) o.ballot = c.ballot;
    for (const [k, v] of Object.entries(c)) if (k !== "name" && k !== "pid" && k !== "ballot") o[k] = v;
    return o;
  };
  for (const d of docs) {
    for (const r of d.doc.races) {
      r.cands = r.cands.map(candOrder);
      delete r._incAdded; // the coverage note of each races file explains where incumbent marks come from
    }
    // another builder may have rewritten the file while this ran: leave it alone (re-run the catalog afterwards)
    if (fs.statSync(d.file).mtimeMs !== d.mtime) { warn(`${path.relative(ROOT, d.file)} changed during the run; pids not written there. Re-run build-catalog.`); continue; }
    fs.writeFileSync(d.file, JSON.stringify(d.doc));
  }

  // ---------------------------------------------------------------------------
  // people.json
  // ---------------------------------------------------------------------------
  records.sort((a, b) => a.id.localeCompare(b.id));
  const peopleOut = records.map((r) => {
    const o = { id: r.id, name: r.name };
    if (r.aliases.length) o.aliases = r.aliases;
    o.states = r.states;
    o.span = r.span;
    o.offices = r.offices;
    o.party = r.party;
    o.races = r.races;
    if (Object.keys(r.ids).length) o.ids = r.ids;
    return o;
  });
  const peopleDoc = { generatedAt: GENERATED, people: peopleOut };
  if (Object.keys(redirects).length) peopleDoc.redirects = redirects;
  fs.writeFileSync(prevFile, JSON.stringify(peopleDoc));
  // The site loads one shard per candidate page (people.json is several MB): data/people/<first two id characters>.json
  // and a small index with the redirects and Bioguide ids.
  {
    const dir = path.join(DATA, "people");
    fs.mkdirSync(dir, { recursive: true });
    const shards = new Map();
    for (const p of peopleOut) { const k = personShard(p.id); (shards.get(k) || shards.set(k, []).get(k)).push(p); }
    const keep = new Set(["index.json", "bioguide.json"]);
    let largest = 0;
    for (const [k, list] of shards) {
      const f = `${k}.json`;
      keep.add(f);
      const text = JSON.stringify({ generatedAt: GENERATED, shard: k, people: list });
      largest = Math.max(largest, text.length);
      fs.writeFileSync(path.join(dir, f), text);
    }
    for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.unlinkSync(path.join(dir, f));
    const bioguide = {};
    for (const p of peopleOut) if (p.ids?.bioguide) bioguide[p.ids.bioguide.toUpperCase()] = p.id;
    fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ generatedAt: GENERATED, count: peopleOut.length, shards: [...shards.keys()].sort(), redirects }));
    fs.writeFileSync(path.join(dir, "bioguide.json"), JSON.stringify({ generatedAt: GENERATED, bioguide }));
    console.log(`people/: ${shards.size} shards (largest ${(largest / 1024).toFixed(0)} KB), index ${(fs.statSync(path.join(dir, "index.json")).size / 1024).toFixed(1)} KB, ${Object.keys(bioguide).length} Bioguide ids`);
  }
  console.log(`people.json: ${peopleOut.length} people, ${peopleOut.filter((p) => p.ids?.bioguide).length} with a Bioguide id, ${Object.keys(redirects).length} redirects, ${(fs.statSync(prevFile).size / 1024).toFixed(0)} KB; ${incAdded} incumbent marks added before 2006`);

  // ---------------------------------------------------------------------------
  // offices.json
  // ---------------------------------------------------------------------------
  const KNOWN = {
    president: ["President", "federal", "executive", "national"],
    senate: ["U.S. Senate", "federal", "legislative", "class"],
    house: ["U.S. House", "federal", "legislative", "district"],
    governor: ["Governor", "state", "executive", "statewide"],
    lieutenant_governor: ["Lieutenant Governor", "state", "executive", "statewide"],
    attorney_general: ["Attorney General", "state", "executive", "statewide"],
    secretary_of_state: ["Secretary of State", "state", "executive", "statewide"],
    treasurer: ["Treasurer", "state", "executive", "statewide"],
    auditor: ["Auditor", "state", "executive", "statewide"],
    comptroller: ["Comptroller", "state", "executive", "statewide"],
    controller: ["Controller", "state", "executive", "statewide"],
    state_house: ["State House", "state", "legislative", "district"],
    state_senate: ["State Senate", "state", "legislative", "district"],
    supreme_court: ["Supreme Court", "state", "judicial", "statewide"],
    retention: ["Judicial retention", "state", "retention", "statewide"],
    ballot_measure: ["Ballot measure", "state", "measure", "statewide"],
  };
  // every statewide office slug of scripts/statewide-lib.mjs (chief_financial_officer, court_of_civil_appeals,
  // superior_court, commonwealth_court, mine_inspector, tax_commissioner, adjutant_general, hawaiian_affairs_trustee,
  // and DC's mayor, council_chair and council_at_large, ...), with its label and kind
  for (const o of STATEWIDE_OFFICES) if (!KNOWN[o.slug]) KNOWN[o.slug] = [o.label, "state", o.kind, o.slug === "council_at_large" ? "statewide" : o.kind === "legislative" && o.slug !== "council_chair" ? "district" : "statewide"];
  const officeLabels = new Map(); // slug -> Map(label -> count)
  const officeStates = new Map(); // slug -> Set(state)
  const addOffice = (slug, label, state) => {
    if (!slug) return;
    const m = officeLabels.get(slug) || officeLabels.set(slug, new Map()).get(slug);
    if (label) m.set(label, (m.get(label) || 0) + 1);
    if (state) (officeStates.get(slug) || officeStates.set(slug, new Set()).get(slug)).add(state);
  };
  for (const d of docs) for (const r of d.doc.races) addOffice(r.office, r.officeLabel, r.state);
  // local files (scanned for offices, places and the index; their candidates are not added to people.json)
  const localDir = path.join(DATA, "local");
  const localIndex = {};
  const localPlaces = new Map(); // fips -> { name, state, n }
  const localOfficeRows = new Map(); // state|slug -> { label, n, years:Set }
  // local candidates (not in people.json): state|name -> { name, state, n, years:Set, last: { year, label } }
  const localCands = new Map();
  const NOT_A_NAME = /^(write[- ]?ins?\b|yes$|no$|for$|against$|over ?votes?$|under ?votes?$|blank|scatter|none of|other\b|others\b|total\b)/i;
  if (fs.existsSync(localDir)) {
    for (const y of fs.readdirSync(localDir).filter((x) => /^\d{4}$/.test(x)).sort()) {
      for (const f of listJson(path.join(localDir, y))) {
        const file = path.join(localDir, y, f);
        const doc = readJson(file);
        const st = f.slice(0, 2);
        (localIndex[y] ||= {})[st] = { races: doc.races.length, bytes: fs.statSync(file).size };
        for (const r of doc.races) {
          addOffice(r.office, r.officeLabel, r.state);
          const k = `${r.state}|${r.office}`;
          const o = localOfficeRows.get(k) || localOfficeRows.set(k, { label: r.officeLabel, n: 0, years: new Set() }).get(k);
          o.n++; o.years.add(r.year);
          if (!r.measure)
            for (const c of r.cands ?? []) {
              const name = String(c.name ?? "").trim();
              if (name.length < 3 || NOT_A_NAME.test(name)) continue;
              const ck = `${r.state}|${name}`;
              const e = localCands.get(ck) || localCands.set(ck, { name, state: r.state, n: 0, years: new Set(), last: null }).get(ck);
              e.n++; e.years.add(r.year);
              if (!e.last || r.year > e.last.year || (r.year === e.last.year && c.winner)) e.last = { year: r.year, label: r.officeLabel };
            }
          if (r.counties?.length === 1) {
            const p = localPlaces.get(r.counties[0]) || localPlaces.set(r.counties[0], { state: r.state, n: 0 }).get(r.counties[0]);
            p.n++;
          }
        }
      }
    }
  }
  const guessLocal = (label) => {
    const l = label.toLowerCase();
    if (/retain|retention/.test(l)) return "retention";
    if (/measure|question|proposition|amendment|referendum|bond|levy|initiative|charter|tax\b/.test(l)) return "measure";
    if (/judge|justice|court|magistrate/.test(l)) return "judicial";
    if (/council|board|commission|alder|trustee|selectm|supervisor|assembly|legislat|committee|representative|delegate|senator/.test(l)) return "legislative";
    if (/mayor|sheriff|clerk|executive|treasurer|assessor|attorney|recorder|auditor|coroner|register|collector|surveyor|administrator|controller|comptroller|manager|constable|marshal|superintendent|director|officer|solicitor|prosecutor|engineer|commissioner of/.test(l)) return "executive";
    return "other";
  };
  const offices = [];
  for (const [slug, labels] of officeLabels) {
    const label = [...labels].sort((a, b) => b[1] - a[1])[0]?.[0] ?? slug;
    if (KNOWN[slug]) { const [l, level, kind, seat] = KNOWN[slug]; offices.push({ slug, label: l, level, kind, seat }); continue; }
    if (slug.startsWith("local-")) { offices.push({ slug, label, level: "local", kind: guessLocal(label), seat: "local" }); continue; }
    const l = label.toLowerCase();
    const kind = /retention|retain/.test(l) ? "retention" : /measure|amendment|proposition|question|referendum|initiative/.test(l) ? "measure" : /court|judge|justice/.test(l) ? "judicial" : /house|senate|assembly|legislat|delegate/.test(l) ? "legislative" : "executive";
    offices.push({ slug, label, level: "state", kind, seat: kind === "legislative" ? "district" : "statewide" });
  }
  const levelOrder = { federal: 0, state: 1, local: 2 };
  offices.sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || (a.level === "local" ? a.slug.localeCompare(b.slug) : (KNOWN[a.slug] ? Object.keys(KNOWN).indexOf(a.slug) : 99) - (KNOWN[b.slug] ? Object.keys(KNOWN).indexOf(b.slug) : 99) || a.slug.localeCompare(b.slug)));
  fs.writeFileSync(path.join(DATA, "offices.json"), JSON.stringify(offices));
  console.log(`offices.json: ${offices.length} offices (${offices.filter((o) => o.level === "local").length} local)`);

  // ---------------------------------------------------------------------------
  // search.json
  // ---------------------------------------------------------------------------
  const rows = [];
  const officeLabel = Object.fromEntries(offices.map((o) => [o.slug, o.label]));
  const shortOffice = { president: "President", senate: "Senate", house: "House", governor: "Governor" };
  // the canonical race address is the id itself (src/lib/route.ts parseRace): the path form cannot spell every id
  // ("-runoff-d", "-district-2-special")
  const raceRoute = (r) => `#/race/${r.id}`;
  // people: winners, anyone with 20%+ in a general election (in practice every major-party nominee), presidential
  // candidates with 1%+ in a state or with electoral votes. Everyone else is in people.json (the search box can fall back to it).
  for (const rec of records) {
    const best = Math.max(...rec.ms.filter((m) => m.race.stage !== "primary").map((m) => m.cand.pct ?? 0), 0);
    const won = rec.ms.some((m) => m.cand.winner && m.race.stage !== "primary");
    if (!(won || best >= 20 || (rec.national && (best >= 1 || rec.ms.some((m) => m.cand.ev))))) continue;
    // the office of the latest general-election race ("VT · Senate 1976–2024")
    const gen = rec.ms.filter((m) => m.race.stage !== "primary");
    const mainOff = (gen.length ? gen : rec.ms).reduce((a, m) => (m.year > a.year || (m.year === a.year && (OFFICE_RANK[m.office] ?? 9) < (OFFICE_RANK[a.office] ?? 9)) ? m : a)).office;
    const where = rec.national && !rec.states.filter((s) => s !== "US").length ? "US" : rec.states.slice(0, 3).join("/");
    rows.push([rec.name, `#/candidate/${rec.id}`, "person", `${where} · ${shortOffice[mainOff] ?? officeLabel[mainOff] ?? mainOff} ${rec.span[0] === rec.span[1] ? rec.span[0] : `${rec.span[0]}–${rec.span[1]}`}`]);
  }
  const nPeopleRows = rows.length;
  rows.push(["United States", "#/us", "state", "US"]);
  for (const [abbr, name] of STATES) rows.push([name, `#/state/${abbr}`, "state", abbr]);
  for (const o of offices.filter((o) => o.level !== "local")) rows.push([o.label, `#/office/${o.slug}`, "office", `${o.level} ${o.kind}`]);
  // state office histories for statewide offices (not federal, not local)
  for (const [slug, sts] of officeStates) {
    const o = offices.find((x) => x.slug === slug);
    if (!o || o.level !== "state" || o.kind === "measure" || o.kind === "retention") continue;
    for (const st of sts) if (STATE_NAME[st]) rows.push([`${STATE_NAME[st]} ${o.label}`, `#/state/${st}/office/${slug}`, "office", st]);
  }
  // districts by era, from the House races
  const districts = new Map();
  const raceDocs = docs.filter((d) => d.kind === "races");
  for (const d of raceDocs) for (const r of d.doc.races) {
    if (r.office !== "house" || !r.era || r.state === "DC") continue;
    const k = `${r.state}-${r.seat}|${r.era}`;
    const o = districts.get(k) || districts.set(k, { st: r.state, seat: r.seat, era: r.era, y0: r.year, y1: r.year, winner: null, wy: 0 }).get(k);
    o.y0 = Math.min(o.y0, r.year); o.y1 = Math.max(o.y1, r.year);
    const w = r.cands.find((c) => c.winner);
    if (w && r.year >= o.wy && !r.special) { o.winner = `${w.name} (${w.party})`; o.wy = r.year; }
  }
  for (const o of [...districts.values()].sort((a, b) => a.st.localeCompare(b.st) || a.seat.localeCompare(b.seat) || a.era - b.era)) {
    const label = `${o.st}-${o.seat === "00" ? "AL" : o.seat}`;
    rows.push([`${label} (${o.era} map)`, `#/district/${o.st}-${o.seat}?era=${o.era}`, "district", `${o.y0 === o.y1 ? o.y0 : `${o.y0}–${o.y1}`}${o.winner ? ` · ${o.winner}` : ""}`]);
  }
  // races of note: national presidential contests, every Senate and governor contest, statewide executive contests
  for (const d of docs) for (const r of d.doc.races) {
    if (r.office === "house" || r.office === "ballot_measure" || r.office === "retention" || r.measure || r.stage === "primary") continue;
    if (r.office === "president" && r.state !== "US") continue;
    const w = r.cands.find((c) => c.winner);
    const where = r.state === "US" ? "" : `${STATE_NAME[r.state] ?? r.state} `;
    const label = `${r.year} ${where}${r.office === "president" ? "presidential election" : r.officeLabel ?? officeLabel[r.office]}${r.special ? " (special)" : ""}${r.stage === "runoff" ? " runoff" : ""}`;
    const second = r.cands.filter((c) => c !== w)[0];
    const margin = w && second && w.pct != null && second.pct != null ? ` +${(w.pct - second.pct).toFixed(1)}` : "";
    const extra = w ? `${w.name} (${w.party})${r.office === "president" && w.ev != null ? ` ${w.ev} EV` : margin}` : r.year === 2026 ? "unofficial" : "";
    rows.push([label, raceRoute(r), "race", extra]);
  }
  // local: county places in search.json, every local office in search-local.json (loaded on demand)
  const localRows = [];
  if (localOfficeRows.size) {
    for (const [k, o] of localOfficeRows) {
      const [st, slug] = k.split("|");
      const ys = [...o.years].sort();
      localRows.push([`${o.label}, ${st}`, `#/state/${st}/office/${slug}`, "office", `local · ${ys.length > 1 ? `${ys[0]}–${ys[ys.length - 1]}` : ys[0]}`]);
    }
  }
  // counties: every county with county-level results or local contests, named as on the county page ("Philadelphia
  // County, PA", "Orleans Parish, LA", "Baltimore city, MD"), so "Cook County" and "Philadelphia" find #/county/<fips>
  {
    const geoFile = path.join(DATA, "geo", "counties-us.json");
    const geo = fs.existsSync(geoFile) ? readJson(geoFile).counties : [];
    if (!geo.length) warn("public/data/geo/counties-us.json not found; no county rows in search.json");
    const withResults = new Map(); // fips -> Set(office)
    const cdir = path.join(DATA, "county");
    if (fs.existsSync(cdir)) for (const f of fs.readdirSync(cdir)) {
      const m = f.match(/^([a-z_]+)-(\d{4})\.json$/);
      if (!m) continue;
      const doc = readJson(path.join(cdir, f));
      for (const k of [...Object.keys(doc.rows ?? {}), ...Object.keys(doc.specialRows ?? {})]) (withResults.get(k) || withResults.set(k, new Set()).get(k)).add(m[1]);
    }
    let nCounty = 0;
    for (const c of geo) {
      const local = localPlaces.get(c.fips);
      const offs = withResults.get(c.fips);
      if (!local && !offs) continue;
      const label = countyLabel(c.name, c.state, c.fips);
      const what = [offs ? "county results" : "", local ? `${local.n.toLocaleString("en-US")} local contests` : ""].filter(Boolean).join(" · ");
      // the FIPS code stays searchable in the extra column ("42101")
      rows.push([c.state === "DC" ? label : `${label}, ${c.state}`, `#/county/${c.fips}`, "county", `${what} · FIPS ${c.fips}`]);
      nCounty++;
    }
    console.log(`search.json: ${nCounty} county rows`);
  }
  rows.push(["2028 presidential forecast", "#/2028", "page", "polls and projection"]);
  const searchDoc = { generatedAt: GENERATED, rows };
  // Local candidates: about 110,000 names, too many for one file (about 1.3 MB gzipped). They are split into one file
  // per first two letters of each name word (a row is in the file of every word it has), and the search box loads only
  // the file for the query's longest word (nameShardKey here and in src/components/Search.tsx must agree). Each row
  // opens the state's local list for the candidate's latest year, filtered to the name.
  {
    const dir = path.join(DATA, "search-local-names");
    const shards = new Map();
    // "ba" for "baker"; words starting with a digit share "0"
    const nameShardKey = (w) => (/^[a-z]{2}/.test(w) ? w.slice(0, 2) : "0");
    const normWords = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
    for (const e of [...localCands.values()].sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name))) {
      const ys = [...e.years].sort();
      const span = ys.length > 1 ? `${ys[0]}–${ys[ys.length - 1]}` : `${ys[0]}`;
      const row = [e.name, `#/local/${e.state}/${e.last.year}?${new URLSearchParams({ q: e.name })}`, "person", `local candidate · ${e.state} · ${e.last.label}${e.n > 1 ? ` · ${e.n} contests` : ""} · ${span}`];
      const keys = new Set(normWords(e.name).filter((w) => w.length > 1).map(nameShardKey));
      for (const k of keys) (shards.get(k) || shards.set(k, []).get(k)).push(row);
    }
    if (!shards.size) fs.rmSync(dir, { recursive: true, force: true });
    else {
      fs.mkdirSync(dir, { recursive: true });
      let bytes = 0;
      for (const [k, list] of shards) {
        const f = path.join(dir, `${k}.json`);
        fs.writeFileSync(f, JSON.stringify({ generatedAt: GENERATED, rows: list }));
        bytes += fs.statSync(f).size;
      }
      // Files are overwritten in place and only stale keys removed (deleting and recreating the whole folder makes
      // folder-sync tools leave "xx 2.json" conflict copies behind).
      for (const f of fs.readdirSync(dir)) if (/^[a-z0-9]{1,2}\.json$/.test(f) && !shards.has(f.slice(0, -5))) fs.unlinkSync(path.join(dir, f));
      searchDoc.localNames = { path: "data/search-local-names/{k}.json", keys: [...shards.keys()].sort() };
      console.log(`search-local-names: ${localCands.size} local candidates in ${shards.size} files, ${(bytes / 1024).toFixed(0)} KB in all`);
    }
  }
  const localSearch = path.join(DATA, "search-local.json");
  if (localRows.length) {
    fs.writeFileSync(localSearch, JSON.stringify({ generatedAt: GENERATED, rows: localRows }));
    searchDoc.more = ["data/search-local.json"];
    console.log(`search-local.json: ${localRows.length} local office rows, ${(fs.statSync(localSearch).size / 1024).toFixed(0)} KB`);
  } else if (fs.existsSync(localSearch)) fs.unlinkSync(localSearch);
  fs.writeFileSync(path.join(DATA, "search.json"), JSON.stringify(searchDoc));
  console.log(`search.json: ${rows.length} rows (${nPeopleRows} people), ${(fs.statSync(path.join(DATA, "search.json")).size / 1024).toFixed(0)} KB`);

  // ---------------------------------------------------------------------------
  // index.json
  // ---------------------------------------------------------------------------
  const index = { generatedAt: GENERATED, races: {}, statewide: {}, local: localIndex, county: {}, people: { count: peopleOut.length, bytes: fs.statSync(prevFile).size } };
  for (const d of docs) {
    const st = d.doc.state;
    const bytes = fs.statSync(d.file).size;
    if (d.kind === "races") index.races[st] = { contests: d.doc.races.length, bytes };
    else {
      const ys = d.doc.races.map((r) => r.year);
      const byYear = {};
      for (const y of ys) byYear[y] = (byYear[y] || 0) + 1;
      index.statewide[st] = { contests: d.doc.races.length, bytes, years: ys.length ? [Math.min(...ys), Math.max(...ys)] : null, byYear };
    }
  }
  const countyDir = path.join(DATA, "county");
  if (fs.existsSync(countyDir)) for (const f of fs.readdirSync(countyDir)) {
    const m = f.match(/^([a-z_]+)-(\d{4})\.json$/);
    if (m) (index.county[m[1]] ||= []).push(Number(m[2]));
  }
  for (const k of Object.keys(index.county)) index.county[k].sort((a, b) => a - b);

  // ---------------------------------------------------------------------------
  // years/YYYY.json: the year page in one file instead of all 103 race and statewide files (about 19 MB). Every
  // contest of the year (without the per-county votes the page does not use), plus the earlier general elections and
  // runoffs (back 8 years) of the offices on that year's ballot, slimmed to what the party-flip check reads.
  // ---------------------------------------------------------------------------
  {
    const dir = path.join(DATA, "years");
    fs.mkdirSync(dir, { recursive: true });
    const all = docs.flatMap((d) => d.doc.races.map((r) => ({ r, gen: d.doc.generatedAt })));
    const years = [...new Set(all.map((x) => x.r.year))].sort((a, b) => a - b);
    // the year page reads neither the per-county votes nor notes, links or the per-state electoral-vote map
    const full = (r) => { const o = { ...r }; for (const k of ["byCounty", "counties", "note", "url", "ev", "evUrl"]) delete o[k]; return o; };
    const HIST_KEYS = ["id", "year", "date", "state", "office", "officeLabel", "seat", "stage", "special", "primaryParty", "era", "measure", "src", "total"];
    const CAND_KEYS = ["name", "pid", "party", "partyLabel", "votes", "pct", "winner", "advanced", "inc"];
    const pick = (x, keys) => { const o = {}; for (const k of keys) if (x[k] !== undefined) o[k] = x[k]; return o; };
    const slim = (r) => ({ ...pick(r, HIST_KEYS), cands: r.cands.filter((c) => c.winner).map((c) => pick(c, CAND_KEYS)) });
    const keep = new Set();
    index.years = {};
    for (const y of years) {
      const now = all.filter((x) => x.r.year === y);
      const offices = new Set(now.map((x) => x.r.office));
      // only what findFlips (src/lib/office-year-balance/races.ts) reads: final (non-primary), non-measure, non-Senate
      // (the page matches Senate seats by class), non-local contests, and of their candidates only the winners
      const before = all.filter((x) => x.r.year < y && x.r.year >= y - 8 && offices.has(x.r.office) && x.r.stage !== "primary" && !x.r.measure && x.r.office !== "senate" && !x.r.office.startsWith("local-"));
      const gen = [...now, ...before].map((x) => x.gen).filter(Boolean).sort().pop() ?? GENERATED;
      const doc = {
        state: "US", generatedAt: gen, kind: "year", year: y,
        races: [...now.map((x) => full(x.r)), ...before.map((x) => slim(x.r))],
        coverage: `Every federal, governor and statewide contest of ${y} in the data (data/races/, including the national presidential contest in races/US.json, and data/statewide/), without per-county votes, notes and links; plus the earlier general elections and runoffs of the same offices from ${y - 8} to ${y - 1} (winners only, no Senate or ballot measures) for party flips.`,
      };
      const f = `${y}.json`;
      keep.add(f);
      const text = JSON.stringify(doc);
      fs.writeFileSync(path.join(dir, f), text);
      index.years[y] = { contests: now.length, bytes: text.length };
    }
    for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.unlinkSync(path.join(dir, f));
    const big = Object.entries(index.years).sort((a, b) => b[1].bytes - a[1].bytes)[0];
    console.log(`years/: ${years.length} files (${years[0]}–${years[years.length - 1]}), largest ${big[0]} ${(big[1].bytes / 1024).toFixed(0)} KB`);
  }
  // ---------------------------------------------------------------------------
  // office/<slug>.json: the national office page (#/office/<slug>) in one file instead of every state's race and/or
  // statewide file (up to 103 files). Every contest of that office in every state and year (plus the national
  // presidential contest), without per-county votes. The House is split by year (office/house-YYYY.json, with the
  // earlier contests back 8 years slimmed to winners for the party-flip check), because all its years are ~4 MB.
  // ---------------------------------------------------------------------------
  {
    const dir = path.join(DATA, "office");
    fs.mkdirSync(dir, { recursive: true });
    const all = docs.flatMap((d) => d.doc.races.map((r) => ({ r, gen: d.doc.generatedAt })));
    const strip = (r) => { const o = { ...r }; for (const k of ["byCounty", "counties", "evUrl"]) delete o[k]; if (r.state !== "US") delete o.ev; return o; };
    const HIST_KEYS = ["id", "year", "date", "state", "office", "officeLabel", "seat", "stage", "special", "primaryParty", "era", "measure", "src", "total"];
    const CAND_KEYS = ["name", "pid", "party", "partyLabel", "votes", "pct", "winner", "advanced", "inc"];
    const pick = (x, keys) => { const o = {}; for (const k of keys) if (x[k] !== undefined) o[k] = x[k]; return o; };
    const slim = (r) => ({ ...pick(r, HIST_KEYS), cands: r.cands.filter((c) => c.winner).map((c) => pick(c, CAND_KEYS)) });
    const byOffice = new Map();
    for (const x of all) { if (x.r.office.startsWith("local-")) continue; const l = byOffice.get(x.r.office); if (l) l.push(x); else byOffice.set(x.r.office, [x]); }
    const keep = new Set();
    index.offices = {};
    const write = (f, doc) => { const text = JSON.stringify(doc); fs.writeFileSync(path.join(dir, f), text); keep.add(f); return text.length; };
    const newest = (xs) => xs.map((x) => x.gen).filter(Boolean).sort().pop() ?? GENERATED;
    for (const [office, xs] of byOffice) {
      if (office === "house") {
        const years = [...new Set(xs.map((x) => x.r.year))].sort((a, b) => a - b);
        index.offices.house = { years: {} };
        for (const y of years) {
          const now = xs.filter((x) => x.r.year === y);
          const before = xs.filter((x) => x.r.year < y && x.r.year >= y - 8 && x.r.stage !== "primary");
          const bytes = write(`house-${y}.json`, {
            state: "US", generatedAt: newest(now), kind: "office", office, year: y,
            races: [...now.map((x) => strip(x.r)), ...before.map((x) => slim(x.r))],
            coverage: `Every U.S. House contest of ${y} in every state (data/races/), without per-county votes; plus the earlier general elections and runoffs from ${y - 8} to ${y - 1} (winners only) for party flips.`,
          });
          index.offices.house.years[y] = { contests: now.length, bytes };
        }
        continue;
      }
      const bytes = write(`${office}.json`, {
        state: "US", generatedAt: newest(xs), kind: "office", office,
        races: xs.map((x) => strip(x.r)),
        coverage: `Every ${office.replace(/_/g, " ")} contest in every state and year in the data (data/races/ and data/statewide/${office === "president" ? ", and the national contest in races/US.json" : ""}), without per-county votes.`,
      });
      index.offices[office] = { contests: xs.length, bytes };
    }
    for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.unlinkSync(path.join(dir, f));
    console.log(`office/: ${keep.size} files`);
  }
  fs.writeFileSync(path.join(DATA, "index.json"), JSON.stringify(index));
  console.log(`index.json: ${Object.keys(index.races).length} race files, ${Object.keys(index.statewide).length} statewide files, ${Object.keys(localIndex).length} local years, county offices ${Object.keys(index.county).join(", ") || "none"}`);

  // ---------------------------------------------------------------------------
  // Checks
  // ---------------------------------------------------------------------------
  const ids = new Set(peopleOut.map((p) => p.id));
  if (ids.size !== peopleOut.length) throw new Error("duplicate person ids");
  const raceIds = new Map();
  let dupRaces = 0;
  for (const d of docs) for (const r of d.doc.races) { if (raceIds.has(r.id)) { dupRaces++; if (dupRaces < 5) warn(`duplicate race id ${r.id} in ${path.basename(d.file)} and ${raceIds.get(r.id)}`); } else raceIds.set(r.id, `${d.kind}/${path.basename(d.file)}`); }
  let badPid = 0;
  for (const d of docs) for (const r of d.doc.races) for (const c of r.cands) if (c.pid && !ids.has(c.pid)) badPid++;
  let badRace = 0;
  for (const p of peopleOut) for (const r of p.races) if (!raceIds.has(r)) badRace++;
  // local race ids too: ids are unique across races/, statewide/ and local/
  if (fs.existsSync(localDir)) for (const y of fs.readdirSync(localDir).filter((x) => /^\d{4}$/.test(x))) for (const f of listJson(path.join(localDir, y))) {
    for (const r of readJson(path.join(localDir, y, f)).races) { if (raceIds.has(r.id)) { dupRaces++; if (dupRaces < 20) warn(`duplicate race id ${r.id} in local/${y}/${f} and ${raceIds.get(r.id)}`); } else raceIds.set(r.id, `local/${y}/${f}`); }
  }
  // every search link resolves: race ids exist, office slugs exist, districts and places parse (src/lib/route.ts)
  let parseHash = null;
  try { ({ parseHash } = await import("../src/lib/route.ts")); } catch (e) { warn(`route.ts not loadable (${e.message}); search links checked by pattern only`); }
  const officeSet = new Set(offices.map((o) => o.slug));
  let badLinks = 0;
  const badLink = (row, why) => { badLinks++; if (badLinks <= 10) warn(`search link ${row[1]} (${row[0]}): ${why}`); };
  for (const row of [...rows, ...localRows]) {
    const h = row[1];
    let m;
    if ((m = h.match(/^#\/race\/(.+)$/))) {
      const id = parseHash ? parseHash(h).id : m[1];
      if (!raceIds.has(id)) badLink(row, `race ${id} not found`);
    } else if ((m = h.match(/^#\/(?:state\/[A-Z]{2}\/)?office\/(.+)$/))) {
      if (!officeSet.has(m[1])) badLink(row, "unknown office");
    }
    if (parseHash) { const r = parseHash(h); if (r.page === "notFound") badLink(row, "the router does not accept it"); }
  }
  console.log(`checks: ${raceIds.size} unique race ids across races/, statewide/ and local/ (${dupRaces} duplicates), ${badPid} unresolved pids, ${badRace} person race ids not found, ${badLinks} search links that do not resolve (of ${rows.length + localRows.length})`);
  for (const w of warnings) console.log("warning:", w);
}

main().catch((e) => { console.error(e); process.exit(1); });
