// Kritzer, State Supreme Court Election Data (Herbert M. Kritzer), Harvard Dataverse doi:10.7910/DVN/1P1JFG, CC0 1.0.
// Supreme court (and Texas/Oklahoma criminal appeals court) contests 1946-2023 and retention votes 1936-2022.
// Downloads ElectionDataset.7z and RetentionDataset.7z into data/raw/statewide/kritzer/, extracts them with bsdtar,
// reads the xlsx with SheetJS and returns proto races (Race without id) for 1976 on.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { UA, sleep, titleCase, slugify, surname, finishCands, electionDay } from "./statewide-lib.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const DIR = path.join(ROOT, "data", "raw", "statewide", "kritzer");
const DOI_URL = "https://doi.org/10.7910/DVN/1P1JFG";
const FILES = { election: 8953609, retention: 7080533 };

async function ensure(name, id) {
  const sevenZ = path.join(DIR, `${name}.7z`);
  const outDir = path.join(DIR, name);
  if (!fs.existsSync(sevenZ)) {
    fs.mkdirSync(DIR, { recursive: true });
    for (let a = 0; a < 4; a++) {
      const res = await fetch(`https://dataverse.harvard.edu/api/access/datafile/${id}`, { headers: { "User-Agent": UA } }).catch((e) => ({ ok: false, status: e.message }));
      if (res.ok) {
        fs.writeFileSync(sevenZ, Buffer.from(await res.arrayBuffer()));
        break;
      }
      console.warn(`kritzer ${name}: ${res.status}, retrying`);
      await sleep(4000 * 2 ** a);
    }
    if (!fs.existsSync(sevenZ)) throw new Error(`kritzer: could not download ${name}`);
  }
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
    execFileSync("bsdtar", ["-xf", sevenZ, "-C", outDir]);
  }
  const xlsx = fs.readdirSync(outDir, { recursive: true }).find((f) => /\.xlsx$/i.test(f));
  if (!xlsx) throw new Error(`kritzer: no xlsx in ${outDir}`);
  return path.join(outDir, xlsx);
}

const PARTY = { 1: ["D", "Democratic"], 2: ["R", "Republican"], 3: ["L", "Libertarian"], 4: ["O", "American Independent"], 5: ["O", "Constitution"], 6: ["O", "Conservative"], 7: ["O", "Consumer"], 8: ["O", "Free Liberal"], 9: ["G", "Green"], 10: ["O", "Human Rights"], 11: ["O", "Labor"], 12: ["O", "Liberal"], 13: ["O", "Natural Law"], 14: ["O", "Patriot"], 15: ["O", "Progressive"], 16: ["O", "Prohibition"], 17: ["O", "Socialist"], 18: ["O", "U.S. Taxpayers"], 20: ["I", "Independent"], 21: ["O", "Other"], 22: ["O", "Write-in"], 23: ["O", "None of the above"] };

/** electtype -> stage, primary party, ballot style */
const ETYPE = {
  1: { stage: "general", style: "nonpartisan" },
  2: { stage: "general", style: "partisan" },
  3: { stage: "general", style: "hybrid" },
  4: { stage: "runoff", style: "partisan" },
  5: { stage: "primary", style: "nonpartisan" },
  6: { stage: "primary", style: "blanket" },
  7: { stage: "primary", party: "D", style: "partisan" },
  8: { stage: "runoff", party: "D", style: "partisan" },
  9: { stage: "primary", party: "R", style: "partisan" },
  10: { stage: "runoff", party: "R", style: "partisan" },
};

// Retention votes needing more than a simple majority.
const RETENTION_THRESHOLD = { IL: 60, NM: 57 };

export async function loadKritzer({ fromYear = 1976 } = {}) {
  const XLSX = require("xlsx");
  const out = [];
  const electFile = await ensure("ElectionDataset", FILES.election);
  const retFile = await ensure("RetentionDataset", FILES.retention);
  const read = (f) => {
    const wb = XLSX.readFile(f);
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null });
  };

  const electRows = read(electFile);
  // Kritzer codes Texas' Court of Criminal Appeals as CourtType 2 up to 2018 but as the supreme court (1) from 2020.
  // A contest is put back on the criminal court when one of its candidates ran for that court in a correctly coded
  // year (or in another contest already moved this way) and none of them ran for the supreme court in such a year.
  const candKey = (n) => {
    const w = String(n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/"[^"]*"|\([^)]*\)/g, " ").replace(/\b(JR|SR|II|III|IV)\b\.?/g, "").replace(/[^A-Z ]/g, " ").trim().split(/\s+/).filter(Boolean);
    return w.length ? `${w[0][0]} ${w[w.length - 1]}` : "";
  };
  const rowNames = (row) => [0, ...Array.from({ length: 24 }, (_, i) => i + 1)].map((k) => candKey(row[`CandName${k}`])).filter(Boolean);
  const crimCoded = new Set(electRows.filter((r) => r.CourtType === 2).map((r) => `${String(r.state).trim()}|${r.year}`));
  const crimNames = new Map();
  const scNames = new Map();
  for (const r of electRows) {
    const st = String(r.state).trim();
    if (!crimCoded.has(`${st}|${r.year}`)) continue;
    const m = r.CourtType === 2 ? crimNames : scNames;
    if (!m.has(st)) m.set(st, new Set());
    for (const n of rowNames(r)) m.get(st).add(n);
  }
  const crimRows = new Set();
  for (let pass = 0; pass < 4; pass++) {
    for (const r of electRows) {
      const st = String(r.state).trim();
      if (r.CourtType === 2 || crimRows.has(r) || !crimNames.has(st) || crimCoded.has(`${st}|${r.year}`)) continue;
      const names = rowNames(r);
      if (names.some((n) => crimNames.get(st).has(n)) && !names.some((n) => scNames.get(st)?.has(n))) {
        crimRows.add(r);
        for (const n of names) crimNames.get(st).add(n);
      }
    }
  }

  // Louisiana: the open (blanket) primary is stored as the general election and the later general as the runoff, as in
  // the federal race files and the Wikipedia pages.
  const laFirstRound = new Map();
  for (const r of electRows) if (String(r.state).trim() === "LA" && [5, 6].includes(r.electtype)) laFirstRound.set(`${r.year}|${String(r.district ?? "").trim()}|${r.CJ}`, new Set(rowNames(r)));
  // The general is the second round only when its candidates ran in that first round.
  const laSecond = (r) => {
    const first = laFirstRound.get(`${r.year}|${String(r.district ?? "").trim()}|${r.CJ}`);
    const names = rowNames(r);
    return !!first && names.length >= 2 && names.every((n) => first.has(n));
  };
  for (const row of electRows) {
    const year = Number(row.year);
    if (!(year >= fromYear)) continue;
    let et = ETYPE[row.electtype];
    if (et && String(row.state).trim() === "LA") {
      if ([5, 6].includes(row.electtype)) et = { stage: "general", style: "nonpartisan", laFirst: true };
      else if (row.electtype === 2 && laSecond(row)) et = { stage: "runoff", style: "partisan" };
    }
    if (!et) continue; // retention-type rows are read from the retention dataset
    const state = String(row.state).trim();
    const court = row.CourtType === 2 || crimRows.has(row) ? "court_of_criminal_appeals" : "supreme_court";
    const courtLabel = court === "supreme_court" ? "Supreme Court" : "Court of Criminal Appeals";
    const cj = row.CJ === 1;
    const district = String(row.district ?? "").trim();
    const numseats = Number(row.numseats) || 1;
    const cands = [];
    const n = Number(row.numcandidates) || 0;
    if (row.CandName0 && String(row.CandName0).trim()) {
      cands.push({ name: titleCase(String(row.CandName0).trim()), party: et.style === "partisan" ? "O" : "I", partyLabel: et.style === "partisan" ? undefined : "Nonpartisan", votes: null, pct: null, winner: true, inc: [2, 5].includes(row.CandType0) || undefined });
    }
    for (let k = 1; k <= 24; k++) {
      const name = String(row[`CandName${k}`] ?? "").trim();
      if (!name) continue;
      const pcode = row[`Party${k}`];
      const [party, partyLabel] = PARTY[pcode] ?? (et.style === "partisan" || et.style === "hybrid" ? ["O", undefined] : ["I", "Nonpartisan"]);
      const v = row[`votes${k}`];
      cands.push({ name: titleCase(name), party: et.party ?? party, partyLabel: et.party ? (et.party === "D" ? "Democratic" : "Republican") : partyLabel, votes: Number.isFinite(Number(v)) && v != null ? Number(v) : null, pct: null, inc: [2, 5].includes(row[`CandType${k}`]) || undefined, writein: pcode === 22 || undefined });
    }
    if (!cands.length) continue;
    for (const c of cands) c.name = c.name.replace(/\s*\[[^\]]*\]\s*/g, " ").replace(/[[\]{}|<>]/g, "").replace(/\s+/g, " ").trim();
    const listed = Number(row.TotalVoteCount);
    // The listed total can include votes for nobody named (Nevada's "None of these candidates", write-ins): show
    // them as one "Other votes" line so the lines add up to the total.
    const named = cands.reduce((a, c) => a + (c.votes ?? 0), 0);
    if (Number.isFinite(listed) && listed > named && cands.every((c) => c.votes != null) && named > 0) cands.push({ name: state === "NV" ? "None of these candidates / other" : "Other votes", party: "O", votes: listed - named, pct: null });
    const total = finishCands(cands, Number.isFinite(listed) && listed > 0 ? listed : null);
    // Winners: the top numseats vote-getters in a general (a primary or blanket primary may need a majority or a runoff).
    if (cands.some((c) => c.votes != null)) {
      const majority = (c) => (c.votes ?? 0) / (total || 1) > 0.5;
      const top = cands.slice(0, numseats);
      if (et.stage === "general" && state === "LA" && !majority(cands[0])) {
        if (cands.length >= 2) cands[0].advanced = cands[1].advanced = true;
      } else if (et.stage === "general") for (const c of top) c.winner = true;
      else if (et.stage === "runoff") cands[0].winner = true;
      else if (et.stage === "primary" && et.party && numseats === 1 && (majority(cands[0]) || !["AL", "AR", "GA", "MS", "NC", "OK", "SC", "TX", "LA"].includes(state))) cands[0].winner = true;
    } else if (cands.length === 1) cands[0].winner = true;
    const seat = cj ? "chief-justice" : district ? `district-${slugify(district)}` : null;
    out.push({
      year,
      state,
      office: court,
      officeLabel: cj ? `Chief Justice of the ${courtLabel}` : district ? `${courtLabel} (district ${district})` : courtLabel,
      seat,
      stage: et.stage,
      primaryParty: et.party,
      cands,
      total: cands.some((c) => c.votes != null) ? total : null,
      seats: numseats > 1 ? numseats : undefined,
      src: "kritzer",
      url: DOI_URL,
      note: [row.Notes ? String(row.Notes).trim() : null, row.MiscVotes ? `Other votes: ${String(row.MiscVotes).trim()}` : null, et.style === "hybrid" ? "Party-nominated candidates on a nonpartisan general ballot." : null].filter(Boolean).join(" ") || undefined,
      _seatHint: cands.map((c) => surname(c.name)).filter(Boolean),
    });
  }

  for (const row of read(retFile)) {
    const year = Number(row.year);
    if (!(year >= fromYear)) continue;
    const state = String(row.state2).trim();
    const yes = Number(row.yes);
    const no = Number(row.no);
    const name = titleCase(String(row.name ?? "").trim());
    if (!name) continue;
    const circuit = String(row.circuit ?? "").trim();
    const crim = state === "OK" && /^cr$/i.test(circuit);
    const courtLabel = crim ? "Court of Criminal Appeals" : "Supreme Court";
    const hasVotes = Number.isFinite(yes) && Number.isFinite(no) && yes + no > 0;
    const pctYes = hasVotes ? (yes / (yes + no)) * 100 : null;
    const thr = RETENTION_THRESHOLD[state] && (state !== "NM" || year >= 1988) ? RETENTION_THRESHOLD[state] : 50;
    const passed = pctYes == null ? null : pctYes > thr;
    const district = circuit && !/^(sc|cr|cj)$/i.test(circuit) ? circuit : null;
    out.push({
      year,
      state,
      office: "retention",
      officeLabel: `${courtLabel} retention${district ? ` (district ${district})` : ""}`,
      seat: slugify(`${crim ? "cca-" : ""}${name}`),
      stage: "general",
      cands: [
        { name: "Yes", party: "O", votes: hasVotes ? yes : null, pct: pctYes != null ? Math.round(pctYes * 100) / 100 : null, winner: passed === true || undefined },
        { name: "No", party: "O", votes: hasVotes ? no : null, pct: pctYes != null ? Math.round((100 - pctYes) * 100) / 100 : null, winner: passed === false || undefined },
      ],
      total: hasVotes ? yes + no : null,
      measure: { title: `Retain ${name} on the ${courtLabel}?`, yes: hasVotes ? yes : null, no: hasVotes ? no : null, passed },
      src: "kritzer",
      url: DOI_URL,
      note: [thr !== 50 ? `Retention needs ${thr}% yes in ${state}.` : null, row.ElectionCount ? `Election number ${row.ElectionCount} for this justice.` : null, row.PartyApptGov ? `Appointing governor's party: ${row.PartyApptGov}.` : null, row.notes ? String(row.notes).trim() : null].filter(Boolean).join(" ") || undefined,
      _judge: name,
    });
  }
  void electionDay;
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await loadKritzer();
  const by = {};
  for (const x of r) by[`${x.office}/${x.stage}`] = (by[`${x.office}/${x.stage}`] ?? 0) + 1;
  console.log(r.length, by);
}
