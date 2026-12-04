// Normalisers for the statewide pipeline: MEDSL aggregates (from scripts/statewide-medsl.mjs) and the NCSL/IPPSR
// ballot-measure facts. Each returns proto races (Race without id; internal fields start with "_").
import fs from "node:fs";
import path from "node:path";
import {
  NOT_STATEWIDE, YES_WORDS, NO_WORDS, classifyOffice, partyBucket, partyLabelCase, titleCase, seatFrom, measureKey, slugify, finishCands, r2, electionDay, letters,
} from "./statewide-lib.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const MEDSL_DIR = path.join(ROOT, "data", "raw", "statewide", "medsl");

// Lines that count ballots rather than votes for a candidate: over/under votes, blanks, registration and turnout rows,
// and New York's canvass tallies ("PUBLIC COUNTER", "ABSENTEE / MILITARY", "AFFIDAVIT", "BLANK/VOID", "SPECIAL
// VOTES", "FEDERAL BALLOTS", "MANUALLY COUNTED EMERGENCY"), which MEDSL keeps as candidate rows in some counties.
const PSEUDO = /^(OVER ?VOTES?|UNDER ?VOTES?|(UNDER|OVER) ?\/ ?(UNDER|OVER) ?(VOTES?)?|BLANK( VOTES| BALLOTS)?|BLANKS|BLANK ?\/ ?VOIDS?|VOIDS?( VOTES| BALLOTS)?|REGISTERED VOTERS|BALLOTS CAST|TIMES (CAST|COUNTED|BLANK VOTED|OVER VOTED)|SPOILED|INVALID( VOTES| BALLOTS)?|REJECTED BALLOTS|NOT ASSIGNED|NO CANDIDATE|NOT QUALIFIED|OVERVOTE|UNDERVOTE|EXHAUSTED.*|CAST VOTES|VOTES CAST|UNRESOLVED WRITE-?INS?|(PUBLIC|PROTECTIVE|PROTECTED) COUNTER|ABSENTEES?( ?\/ ?MILITARY)?( BALLOTS| VOTES)?|MILITARY( BALLOTS| VOTES)?|AFFIDAVITS?( BALLOTS| VOTES)?|SPECIAL( VOTES| BALLOTS)|FEDERAL( BALLOTS| VOTES)?|(MANUALLY COUNTED )?EMERGENCY( BALLOTS| VOTES)?)$|^TOTAL\b/;
// Titles MEDSL sometimes keeps in a candidate name ("JOHN THURSTON COMMISSIONER OF STATE LANDS", "STATE SUPREME COURT JUSTICE COURTNEY GOODSON").
function stripTitles(name) {
  let n = name.replace(/^(STATE )?(SUPREME COURT |COURT OF APPEALS )?(ASSOCIATE )?(JUSTICE|JUDGE)\s+/i, "");
  if (n.split(/\s+/).length > 2) n = n.replace(/^(LT\.? GOVERNOR|LIEUTENANT GOVERNOR|ATTORNEY GENERAL|SECRETARY OF STATE|STATE TREASURER|TREASURER OF STATE|AUDITOR OF STATE|STATE AUDITOR|COMMISSIONER OF STATE LANDS|LAND COMMISSIONER|COMMISSIONER)\s+/i, "");
  // Michigan 2016 writes "VIVIANO, DAVID" and "MORGAN, KERRY L." (surname, comma, given names).
  const sf = n.trim().match(/^([^,]+),\s*([^,]+)$/);
  if (sf && !/^(JR|SR|II|III|IV)\.?$/i.test(sf[2].trim())) n = `${sf[2].trim()} ${sf[1].trim()}`;
  // Delaware 2016 writes "NAVARRO T" (surname, then first initial).
  const si = n.trim().match(/^([A-Z][A-Z'\-]+) ([A-Z])\.?$/i);
  if (si) n = `${si[2]} ${si[1]}`;
  if (n.split(/\s+/).length > 3) n = n.replace(/\s+(COMMISSIONER|SECRETARY|ATTORNEY GENERAL|TREASURER|AUDITOR|STATE|JUSTICE|JUDGE|INCUMBENT)\b.*$/i, "");
  return n.trim() || name;
}
const WRITEIN = /WRITE[- ]?INS?|^\[WRITE-IN\]$|^WRITEIN$|^SCATTER(ING|ED)?( VOTES)?$|^OTHER WRITE/;

// States where a general election for these offices needs a majority (else a runoff); Louisiana's November ballot is
// its open ("jungle") primary.
const MAJORITY_STATES = new Set(["GA", "LA"]);

/** Passing rule for a measure from yes/no counts: true/false, or null when a rule outside yes>no may apply. */
export function measurePassed(state, year, label, yes, no) {
  if (yes == null || no == null || yes + no === 0) return null;
  const p = (yes / (yes + no)) * 100;
  const u = String(label).toUpperCase();
  // Florida's 60% rule was itself adopted in November 2006 (Amendment 3, by a simple majority); it applies from 2008.
  if (state === "FL" && year >= 2008) return p >= 60;
  if (state === "CO" && year >= 2017 && /AMENDMENT/.test(u) && !/PROPOSITION/.test(u)) return p >= 55;
  if (state === "NH" && /QUESTION|AMENDMENT|CONSTITUTION/.test(u)) return p >= 66.67;
  if (state === "IL") return p >= 60 ? true : p <= 50 ? false : null; // 60% of those voting on it, or a majority of all ballots
  // Constitutional amendments that need a majority of all ballots cast in the election, not just of those voting on them.
  if (["MN", "WY", "TN", "HI"].includes(state) && /AMENDMENT|CONSTITUTION/.test(u)) return p <= 50 ? false : null;
  return yes > no;
}

/** Judge's name from a retention contest's office text. */
function retentionName(office) {
  const u = office.toUpperCase();
  let m = u.match(/SHALL\s+(?:CHIEF\s+)?(?:JUSTICE|JUDGE)?\s*([A-Z][A-Z .'\-]+?)\s+(?:OF THE .*?)?BE RETAINED/);
  if (m) return titleCase(m[1].trim());
  m = u.match(/(?:JUSTICE|JUDGE)\s+([A-Z][A-Z .'\-]+?)\s+(?:BE RETAINED|REPRESENTING|OF THE|, )/);
  if (m) return titleCase(m[1].trim());
  m = u.match(/RETAIN(?:ED)?\s+(?:JUSTICE|JUDGE)?\s*([A-Z][A-Z .'\-]+?)(?:\s+AS|\s+ON|\?|$)/);
  if (m) return titleCase(m[1].trim());
  const parts = u.split(/\s+-\s+|:|,/).map((s) => s.trim()).filter((s) => s && !/COURT|RETENTION|RETAIN|JUSTICE|JUDGE|TERM|DISTRICT|POSITION|SEAT|YEAR/.test(s) && s.split(" ").length >= 2);
  return parts.length ? titleCase(parts[parts.length - 1]) : null;
}

/** Office label for display: measure numbers before a colon, otherwise the office text in title case. */
function cleanLabel(office, cls) {
  let s = office.replace(/^(STATE OF WASHINGTON|WASHINGTON STATE)\s*-?\s*/i, "").replace(/\s+TERM COMMENCING.*$/i, "").trim();
  if (cls.slug === "ballot_measure") s = s.split(/:\s/)[0].slice(0, 90);
  return titleCase(s).replace(/\s+/g, " ").trim();
}

/**
 * Turn county x mode votes into county votes. Where a county reports a TOTAL row and its parts (election day, early,
 * absentee ...) that add up to it, only the TOTAL is counted; otherwise every row is added. Rows without a county
 * code ("_") count toward the statewide total only.
 */
function resolveModes(c) {
  if (c._resolved) return;
  c._resolved = true;
  const fipsList = new Set(c.cands.flatMap((k) => Object.keys(k.county)));
  const useTotal = {};
  for (const f of fipsList) {
    let T = 0;
    let O = 0;
    for (const k of c.cands) {
      const m = k.county[f];
      if (!m || typeof m !== "object") continue;
      for (const [mode, v] of Object.entries(m)) {
        if (/^TOTAL( VOTES)?$/.test(mode)) T += v;
        else O += v;
      }
    }
    useTotal[f] = T > 0 && O > 0 && Math.abs(T - O) <= Math.max(2, 0.02 * T);
  }
  for (const k of c.cands) {
    const out = {};
    let votes = 0;
    for (const [f, m] of Object.entries(k.county)) {
      const v = typeof m === "number" ? m : Object.entries(m).reduce((a, [mode, x]) => a + (useTotal[f] ? (/^TOTAL( VOTES)?$/.test(mode) ? x : 0) : x), 0);
      votes += v;
      if (f !== "_") out[f] = v;
    }
    k.county = out;
    k.votes = votes;
  }
}

// Counties (county-equivalents with a FIPS code) per state, the yardstick for "does this contest cover the state".
const COUNTIES = { AL: 67, AZ: 15, AR: 75, CA: 58, CO: 64, DE: 3, FL: 67, GA: 159, ID: 44, IL: 102, IN: 92, IA: 99, KS: 105, KY: 120, LA: 64, ME: 16, MD: 24, MA: 14, MI: 83, MN: 87, MS: 82, MO: 115, MT: 56, NE: 93, NV: 17, NH: 10, NJ: 21, NM: 33, NY: 62, NC: 100, ND: 53, OH: 88, OK: 77, OR: 36, PA: 67, RI: 5, SC: 46, SD: 66, TN: 95, TX: 254, UT: 29, VT: 14, VA: 133, WA: 39, WV: 55, WI: 72, WY: 23 };
let yardstick = null;
function countyYardstick() {
  if (yardstick) return yardstick;
  yardstick = {};
  for (const f of fs.existsSync(MEDSL_DIR) ? fs.readdirSync(MEDSL_DIR) : []) {
    if (!/^agg-\d{4}\.json$/.test(f)) continue;
    const d = JSON.parse(fs.readFileSync(path.join(MEDSL_DIR, f), "utf8"));
    for (const c of d.contests) {
      if (c.district !== "" && c.district !== "STATEWIDE") continue;
      resolveModes(c);
      const n = new Set(c.cands.flatMap((k) => Object.keys(k.county))).size;
      yardstick[c.st] = Math.max(yardstick[c.st] ?? 0, n);
    }
  }
  // Where the file codes counties the usual way, the known count is the yardstick (MEDSL can miss counties in every
  // contest of a state-year); AK, CT, HI and DC keep what the files show.
  for (const [st, n] of Object.entries(COUNTIES)) if ((yardstick[st] ?? 0) <= n + 2) yardstick[st] = n;
  return yardstick;
}

export function loadMedsl(year) {
  const file = path.join(MEDSL_DIR, `agg-${year}.json`);
  if (!fs.existsSync(file)) return { races: [], file: null, note: `no MEDSL aggregate for ${year}` };
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const url = d.source.url;
  for (const c of d.contests) resolveModes(c);
  // Retention rows that carry the judge in the choice: "JUDGE NAME|YES" (Iowa 2016) or "JUDGE NAME - YES" (Kansas,
  // Oklahoma, Colorado 2018-2020). Split them into one retention contest per judge; under/over-vote lines are dropped.
  const JUDGE_CHOICE = /^(.*?)\s*(?:\||\s-\s)\s*(YES|NO|UNDERVOTES?|OVERVOTES?)$/i;
  for (const c of [...d.contests]) {
    // Only when one name carries both a YES and a NO line ("FOR THE PROPOSAL - YES" / "AGAINST THE PROPOSAL - NO" on
    // an Oklahoma state question is not a judge).
    const sides = new Map();
    for (const k of c.cands) {
      const m = k.name.trim().match(JUDGE_CHOICE);
      if (m && /^(YES|NO)$/i.test(m[2])) (sides.get(m[1].trim().toUpperCase()) ?? sides.set(m[1].trim().toUpperCase(), new Set()).get(m[1].trim().toUpperCase())).add(m[2].toUpperCase());
    }
    if (![...sides].some(([j, set]) => set.size === 2 && !YES_WORDS.test(j) && !NO_WORDS.test(j))) continue;
    const byJudge = new Map();
    for (const k of c.cands) {
      const m = k.name.trim().match(JUDGE_CHOICE);
      if (!m || !/^(YES|NO)$/i.test(m[2])) continue;
      const j = m[1].trim();
      if (!byJudge.has(j)) byJudge.set(j, []);
      byJudge.get(j).push({ ...k, name: m[2].toUpperCase() });
    }
    d.contests.splice(d.contests.indexOf(c), 1);
    for (const [j, cands] of byJudge) d.contests.push({ ...c, office: `${c.office} RETENTION - ${j.toUpperCase()}`, cands });
  }

  // Counties per state: the most counties any statewide-district contest reaches in any MEDSL year (the file for one
  // year can miss whole counties, so one year alone is not a safe yardstick).
  const maxCounties = countyYardstick();
  const yearMax = {};
  for (const c of d.contests) {
    if (c.district !== "" && c.district !== "STATEWIDE") continue;
    const n = new Set(c.cands.flatMap((k) => Object.keys(k.county))).size;
    yearMax[c.st] = Math.max(yearMax[c.st] ?? 0, n);
  }

  // 1. Classify every raw contest and group raw contests that are one contest under different office spellings.
  const groups = new Map();
  for (const c of d.contests) {
    if (!c.st || c.st.length !== 2) continue;
    const real = c.cands.filter((k) => k.name.trim() && !PSEUDO.test(k.name.toUpperCase().trim()));
    if (!real.length) continue;
    const named = real.filter((k) => !(k.wi || WRITEIN.test(k.name.toUpperCase())));
    const yesNo = named.length > 0 && named.every((k) => YES_WORDS.test(k.name.toUpperCase()) || NO_WORDS.test(k.name.toUpperCase()));
    const office = c.office.trim();
    const officeU = office.toUpperCase();
    if (!yesNo && NOT_STATEWIDE.test(officeU) && !/SUPREME|APPEALS|COMMONWEALTH COURT|SUPERIOR COURT/.test(officeU)) continue;
    const cls = classifyOffice(office, { yesNo });
    if (!cls) continue;
    if (cls.slug === "governor" && year % 2 === 0) continue; // even-year governors live in races/XX.json
    const dist = c.district;
    const seatDist = /^(SEAT|PLACE|POSITION|POS|GROUP|DEPARTMENT|DEPT|OFFICE|NO)\b/.test(dist) || /^[A-Z]$|^\d+$/.test(dist);
    const statewideDist = dist === "" || dist === "STATEWIDE" || (seatDist && (cls.kind === "judicial" || cls.kind === "retention" || /COMMISSION|BOARD/.test(officeU))) || (c.st === "GA" && cls.slug === "public_service_commission");
    if (!statewideDist) continue;
    let seat = null;
    let label = cleanLabel(office, cls);
    let judge = null;
    let mkey = null;
    if (cls.slug === "ballot_measure") {
      mkey = measureKey(office);
      seat = mkey ? `${mkey.type}-${mkey.num}` : slugify(office.split(/:\s/)[0], 40);
    } else if (cls.slug === "retention") {
      judge = retentionName(office);
      if (!judge) continue;
      seat = slugify(judge);
      const court = classifyOffice(office.replace(/RETENTION|RETAIN(ED)?/gi, ""));
      label = `${court && court.kind === "judicial" ? court.label : "Judicial"} retention`;
    } else {
      seat = seatFrom(`${office} ${dist !== "STATEWIDE" ? dist : ""}`) ?? (/^[A-Z]$/.test(dist) ? `seat-${dist.toLowerCase()}` : /^\d+$/.test(dist) ? `seat-${Number(dist)}` : null);
      if (cls.slug === "supreme_court" && /CHIEF JUSTICE/i.test(office)) seat = "chief-justice";
      const term = office.match(/TERM (?:COMMENCING|BEGINNING) (\d\d)\/(\d\d)\/(\d{4})/i);
      if (term && !seat) seat = `term-${term[3]}-${term[1]}-${term[2]}`;
    }
    const keySeat = cls.slug === "retention" ? `ret-${(judge.split(" ").pop() || "").toLowerCase()}` : cls.slug === "ballot_measure" && !mkey ? "unnumbered" : seat ?? "";
    const key = [c.st, cls.slug, keySeat, c.stage, c.special, c.date && cls.slug === "ballot_measure" ? c.date : ""].join("|");
    const counties = new Set(c.cands.flatMap((k) => Object.keys(k.county)));
    // Raw contests with the same key are one contest under several office spellings when their counties do not
    // overlap; overlapping ones are distinct contests (two seats with no seat number, two unnumbered measures).
    let g = null;
    for (let n = 1; ; n++) {
      const k = n === 1 ? key : `${key}#${n}`;
      const cand = groups.get(k);
      if (!cand) {
        g = { key: k, st: c.st, cls, seat, label, judge, mkey, stage: c.stage, special: c.special, date: c.date, magnitude: c.magnitude, parts: [], counties: new Set(), offices: [] };
        groups.set(k, g);
        break;
      }
      const overlap = [...counties].filter((f) => cand.counties.has(f)).length;
      if (overlap <= 0.2 * Math.min(counties.size, cand.counties.size || 1) && (counties.size || cand.counties.size)) {
        g = cand;
        break;
      }
    }
    g.parts.push({ c, real, yesNo });
    for (const f of counties) g.counties.add(f);
    g.offices.push(office);
    if (office.length > (g.longOffice ?? "").length) g.longOffice = office;
  }

  // 2. Build one race per group.
  const races = [];
  const dropped = [];
  for (const g of groups.values()) {
    const max = maxCounties[g.st] ?? 0;
    if (max >= 3 && g.counties.size < 0.8 * max) {
      dropped.push(`${g.st} ${g.offices[0]} (${g.counties.size}/${max} counties)`);
      continue;
    }
    const partial = max >= 3 && g.counties.size < max - 1 ? `The MEDSL file has returns from ${g.counties.size} of ${max} counties for this contest.` : null;
    const yesNo = g.parts.every((p) => p.yesNo);
    const lines = new Map();
    for (const { real } of g.parts) {
      for (const k of real) {
        const u = k.name.toUpperCase().trim();
        const wi = k.wi || WRITEIN.test(u);
        const name = yesNo ? (YES_WORDS.test(u) ? "Yes" : NO_WORDS.test(u) ? "No" : titleCase(k.name)) : wi && WRITEIN.test(u) ? "Write-ins" : titleCase(stripTitles(k.name.replace(/\s+/g, " ")));
        const lk = yesNo ? name : wi && name === "Write-ins" ? "~writein" : letters(name);
        let l = lines.get(lk);
        if (!l) {
          l = { name, wi, votes: 0, wiVotes: 0, byParty: {}, county: {} };
          lines.set(lk, l);
        }
        l.votes += k.votes;
        if (wi) l.wiVotes += k.votes;
        // A named line is a write-in only when most of its votes are flagged so (MEDSL flags some counties' rows of a
        // printed candidate as write-ins: Vermont 2022 attorney general).
        if (!(wi && name === "Write-ins")) l.wi = l.wiVotes > 0.5 * l.votes;
        const pl = k.pd || k.ps || "";
        l.byParty[pl] = (l.byParty[pl] ?? 0) + k.votes;
        if (k.ps === "DEMOCRAT") l.d = true;
        if (k.ps === "REPUBLICAN") l.r = true;
        for (const [f, v] of Object.entries(k.county)) l.county[f] = (l.county[f] ?? 0) + v;
      }
    }
    // One candidate under several spellings across counties ("CURTIS HILL", "CURTIS T. HILL, JR.", "DOUGALL"): fold
    // lines with the same surname and a compatible first initial into the largest one.
    if (!yesNo) {
      const arr = [...lines.entries()].sort((a, b) => b[1].votes - a[1].votes);
      for (let i = 0; i < arr.length; i++) {
        const [ki, li] = arr[i];
        if (!lines.has(ki) || li.wi) continue;
        const wi = letters(li.name).split(" ");
        for (let j = i + 1; j < arr.length; j++) {
          const [kj, lj] = arr[j];
          if (!lines.has(kj) || lj.wi) continue;
          const wj = letters(lj.name).split(" ");
          if (wi[wi.length - 1] !== wj[wj.length - 1] || !wi[wi.length - 1]) continue;
          const sameFirst = wi.length === 1 || wj.length === 1 || wi[0][0] === wj[0][0];
          const partyOk = (li.d && lj.d) || (li.r && lj.r) || (!li.d && !li.r && !lj.d && !lj.r) || (!lj.d && !lj.r);
          if (!sameFirst || !partyOk) continue;
          li.votes += lj.votes;
          for (const [p, v] of Object.entries(lj.byParty)) li.byParty[p] = (li.byParty[p] ?? 0) + v;
          for (const [f, v] of Object.entries(lj.county)) li.county[f] = (li.county[f] ?? 0) + v;
          li.d ||= lj.d;
          li.r ||= lj.r;
          if (wj.length > wi.length && wi.length === 1) li.name = lj.name;
          lines.delete(kj);
        }
      }
    }
    let cands = [...lines.values()].map((l) => {
      const top = Object.entries(l.byParty).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      const label = l.d ? "Democratic" : l.r ? "Republican" : partyLabelCase(top);
      let party = yesNo ? "O" : l.d ? "D" : l.r ? "R" : partyBucket(label ?? "");
      if (!yesNo && !label) party = g.cls.kind === "judicial" ? "I" : "O";
      return { name: l.name, party, partyLabel: yesNo ? undefined : label ?? (g.cls.kind === "judicial" ? "Nonpartisan" : undefined), votes: l.votes, pct: null, writein: l.wi || undefined, _county: l.county };
    });
    // Tiny named write-ins are folded into one line.
    const sum0 = cands.reduce((a, c) => a + c.votes, 0) || 1;
    const minorWi = cands.filter((c) => c.writein && c.name !== "Write-ins" && c.votes / sum0 < 0.05);
    if (minorWi.length) {
      let w = cands.find((c) => c.name === "Write-ins");
      if (!w) {
        w = { name: "Write-ins", party: "O", votes: 0, pct: null, writein: true, _county: {} };
        cands.push(w);
      }
      for (const c of minorWi) {
        w.votes += c.votes;
        for (const [f, v] of Object.entries(c._county)) w._county[f] = (w._county[f] ?? 0) + v;
      }
      cands = cands.filter((c) => !minorWi.includes(c));
    }
    cands = cands.filter((c) => !(c.name === "Write-ins" && c.votes === 0));
    // A few negative adjustment rows in the source: no candidate or county figure goes below zero.
    for (const c of cands) {
      if (c.votes < 0) c.votes = 0;
      for (const f of Object.keys(c._county ?? {})) if (c._county[f] < 0) c._county[f] = 0;
    }
    if (!cands.length || cands.every((c) => c.writein)) continue;
    // A group with no named candidate ("Other" alone: Delaware 2016 lieutenant governor rows without a district).
    if (!yesNo && cands.every((c) => c.writein || /^(other|others|scatter(ing)?|none of these candidates|blank)$/i.test(c.name))) continue;
    const total = finishCands(cands, null);
    if (!total) continue;
    const stage = /RUNOFF/.test(g.stage) ? "runoff" : /PRI/.test(g.stage) ? "primary" : "general";
    const special = /TRUE/i.test(String(g.special)) || undefined;
    const date = g.date && g.date !== electionDay(year) && /^\d{4}-\d\d-\d\d$/.test(g.date) ? g.date : undefined;
    const race = {
      year,
      date,
      state: g.st,
      office: g.cls.slug,
      officeLabel: g.label,
      seat: g.seat ?? undefined,
      stage,
      special,
      cands,
      total,
      src: "medsl-state",
      url,
      _mkey: g.mkey,
      _dateKnown: true,
      _judge: g.judge,
      _countyCount: g.counties.size,
    };
    if (yesNo) {
      const yes = cands.find((c) => c.name === "Yes")?.votes ?? null;
      const no = cands.find((c) => c.name === "No")?.votes ?? null;
      const passed = g.cls.slug === "retention" ? (yes != null && no != null ? (g.st === "IL" ? yes / (yes + no) >= 0.6 : g.st === "NM" ? yes / (yes + no) >= 0.57 : yes > no) : null) : measurePassed(g.st, year, g.longOffice, yes, no);
      race.measure = { title: g.cls.slug === "retention" ? `Retain ${g.judge}?` : titleCase(g.longOffice).slice(0, 220), yes, no, passed };
      for (const c of cands) if ((c.name === "Yes" && passed === true) || (c.name === "No" && passed === false)) c.winner = true;
      race.note =
        passed === null && g.st === "IL"
          ? "Illinois amendments need 60% of those voting on them or a majority of all ballots cast; the outcome is not computed here."
          : passed === null && ["MN", "WY", "TN", "HI"].includes(g.st)
            ? "Constitutional amendments here need a majority of all ballots cast in the election; the outcome is not computed from these counts."
            : undefined;
    } else {
      const seats = g.magnitude && g.magnitude > 1 ? g.magnitude : 1;
      if (seats > 1) race.seats = seats;
      const top = cands[0];
      if (stage === "general" && seats === 1 && MAJORITY_STATES.has(g.st) && top.pct != null && top.pct <= 50) {
        race.note = g.st === "LA" ? "Louisiana's November ballot is an open primary; no candidate won a majority, so the top two went to a December runoff." : "No candidate won a majority; the top two went to a runoff.";
      } else for (const c of cands.filter((c) => c.name !== "Write-ins").slice(0, seats)) c.winner = true;
      if (g.st === "LA" && stage === "general" && !race.note) race.note = "Louisiana's November ballot is an open primary; a majority there wins the office outright.";
    }
    if (partial) {
      race.note = [race.note, partial].filter(Boolean).join(" ");
      race._partial = true;
    }
    if (g.offices.length > 1) race.note = [race.note, `MEDSL lists this contest under ${g.offices.length} office spellings; their county totals were added together.`].filter(Boolean).join(" ");
    races.push(race);
  }
  return { races, file, dropped, notes: d.notes ?? [] };
}

// ---------------------------------------------------------------------------
// NCSL ballot measures via MSU IPPSR (facts only: name, year, pass/fail, percent yes)
// ---------------------------------------------------------------------------
const NCSL_FILE = path.join(ROOT, "data", "raw", "statewide", "ncsl", "ncslballotmeasures.csv");
export const NCSL_URL = "https://ippsr.msu.edu/sites/default/files/ncsl/ncslballotmeasures.csv";

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

export async function loadNcsl({ before = 2012, fromYear = 1976 } = {}) {
  if (!fs.existsSync(NCSL_FILE)) {
    try {
      const res = await fetch(NCSL_URL, { headers: { "User-Agent": "ElectionHub/2.0 (+https://election.wes-griffin.com)" } });
      if (!res.ok) throw new Error(String(res.status));
      fs.mkdirSync(path.dirname(NCSL_FILE), { recursive: true });
      fs.writeFileSync(NCSL_FILE, Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      console.warn(`ncsl: could not download ${NCSL_URL} (${e.message}; the server's certificate chain is incomplete). Save it by hand as ${path.relative(ROOT, NCSL_FILE)}.`);
      return [];
    }
  }
  const rows = parseCsv(fs.readFileSync(NCSL_FILE, "latin1"));
  const h = rows[0].map((s) => s.trim());
  const ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const clean = (s) => String(s ?? "").replace(/ /g, " ").trim();
  const out = [];
  for (const r of rows.slice(1)) {
    const year = Number(clean(r[ix.year]));
    if (!(year >= fromYear && year < before)) continue;
    const st = clean(r[ix.st]);
    if (st.length !== 2) continue;
    const name = clean(r[ix.ballotname]);
    const pass = clean(r[ix.passed]);
    const pctRaw = clean(r[ix.pctyesvotes]);
    const pct = pctRaw !== "" && Number.isFinite(Number(pctRaw)) ? r2(Number(pctRaw)) : null;
    const passed = pass === "1" ? true : pass === "0" ? false : null;
    const etype = clean(r[ix.electiontype]);
    const type = clean(r[ix.type]);
    const mk = measureKey(name);
    out.push({
      year,
      state: st,
      office: "ballot_measure",
      officeLabel: name || "Ballot measure",
      // Ohio lists an "Initiated Issue 1" and a "Legislative Issue 1" on one ballot: the prefix is part of the number.
      seat: mk ? `${(name.match(/^(initiated|legislative|referred|citizen)\b/i)?.[1].toLowerCase() ?? "") && name.match(/^(initiated|legislative|referred|citizen)\b/i)[1].toLowerCase() + "-"}${mk.type}-${mk.num}` : slugify(name, 40) || `measure-${slugify(clean(r[ix.ballotid]))}`,
      stage: /primary/i.test(etype) ? "primary" : "general",
      special: /special/i.test(etype) || undefined,
      cands: [
        { name: "Yes", party: "O", votes: null, pct, winner: passed === true || undefined },
        { name: "No", party: "O", votes: null, pct: pct != null ? r2(100 - pct) : null, winner: passed === false || undefined },
      ],
      total: null,
      measure: { title: name, yes: null, no: null, passed },
      src: "ncsl",
      url: "https://ippsr.msu.edu/public-policy/michigan-politics-and-policy/ncsl-ballot-measures",
      note: [`${type || "Measure"} on the ${etype ? etype.toLowerCase() : "general"} election ballot. NCSL records only pass/fail and the share voting yes (rounded), not vote counts.`].join(" "),
      _mkey: mk,
      _ncslId: clean(r[ix.ballotid]),
    });
  }
  return out;
}
