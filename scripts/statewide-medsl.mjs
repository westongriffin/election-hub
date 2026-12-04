#!/usr/bin/env node
// MEDSL State Precinct-Level Returns (CC0 1.0) aggregated to statewide totals per contest and candidate, with county
// subtotals. One-off and slow (each yearly file is 0.9-1.9 GB and is streamed, never stored); the daily workflow does
// not need it. Output: data/raw/statewide/medsl/agg-YYYY.json (state-dataverse rows only, legislative contests dropped).
//
//   node scripts/statewide-medsl.mjs                 every year not yet aggregated (2016 2018 2020 2022 2024 2026)
//   node scripts/statewide-medsl.mjs 2022 2024       just these years
//   node scripts/statewide-medsl.mjs --force 2026    re-aggregate even if the output exists
//
// Sources (MIT Election Data and Science Lab, Harvard Dataverse, all CC0 1.0):
//   2016 doi:10.7910/DVN/GSZG1O  2016-precinct-state.tab (datafile 3345337)
//   2018 doi:10.7910/DVN/ZFXEJU  is behind a guestbook; the open GitHub mirror MEDSL/2018-elections-official is used
//   2020 doi:10.7910/DVN/OKL2K1  is behind a guestbook; the open GitHub mirror MEDSL/2020-elections-official (Mar 2022)
//   2022 doi:10.7910/DVN/OAARCY  STATE_precinct_general.csv (14249788)
//   2024 doi:10.7910/DVN/DODOBJ  STATE_precinct_general.csv (13730906)
//   2026 doi:10.7910/DVN/MZDYO0  per-state parquet files (in progress; read with hyparquet)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const OUT = path.join(ROOT, "data", "raw", "statewide", "medsl");
const UA = "ElectionHub/2.0 (+https://election.wes-griffin.com)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DV = (id, q = "") => `https://dataverse.harvard.edu/api/access/datafile/${id}${q}`;
export const MEDSL_SOURCES = {
  2016: { kind: "dataverse", id: 3345337, delim: "\t", doi: "10.7910/DVN/GSZG1O", url: "https://doi.org/10.7910/DVN/GSZG1O" },
  2018: {
    kind: "zip",
    file: "2018-STATE_precinct_general.zip",
    href: "https://raw.githubusercontent.com/MEDSL/2018-elections-official/master/STATE/STATE_precinct_general.zip",
    doi: "10.7910/DVN/ZFXEJU",
    url: "https://doi.org/10.7910/DVN/ZFXEJU",
  },
  2020: {
    kind: "zip",
    file: "2020-STATE_precinct_general.zip",
    href: "https://raw.githubusercontent.com/MEDSL/2020-elections-official/ad22f37e3f1e3355f078ba5a1efce6c221333ef1/STATE/STATE_precinct_general.zip",
    doi: "10.7910/DVN/OKL2K1",
    url: "https://doi.org/10.7910/DVN/OKL2K1",
  },
  2022: { kind: "dataverse", id: 14249788, delim: ",", doi: "10.7910/DVN/OAARCY", url: "https://doi.org/10.7910/DVN/OAARCY" },
  2024: { kind: "dataverse", id: 13730906, delim: ",", doi: "10.7910/DVN/DODOBJ", url: "https://doi.org/10.7910/DVN/DODOBJ" },
  2026: {
    kind: "parquet",
    files: { DE: 14482567, ID: 14505446, LA: 14507841, OK: 14501507, SC: 14507515, VT: 14503111, WY: 14503124 },
    doi: "10.7910/DVN/MZDYO0",
    url: "https://doi.org/10.7910/DVN/MZDYO0",
  },
};

// Legislative and federal contests are not statewide offices for this file.
const LEGIS = /STATE (HOUSE|SENATE)|STATE REPRESENTATIVE|STATE SENATOR|STATE ASSEMBLY|^ASSEMBLY|GENERAL ASSEMBLY|HOUSE OF DELEGATES|HOUSE OF REPRESENTATIVES|LEGISLATURE|LEGISLATOR|^US |^U\.S\.|PRESIDENT|CONGRESS|UNITED STATES/;

/** Split one delimited line (quotes allowed, "" as an escaped quote). Returns null when a quote is left open. */
function splitLine(line, delim) {
  const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (q) return null;
  out.push(cur);
  return out;
}

async function fetchStream(url) {
  for (let a = 0; a < 5; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
      if (res.ok) return Readable.fromWeb(res.body);
      if (res.status < 500 && res.status !== 429) throw Object.assign(new Error(`${res.status} ${url}`), { fatal: true });
      console.warn(`  ${res.status}, retrying`);
    } catch (e) {
      if (e.fatal) throw e;
      console.warn(`  ${e.message}, retrying`);
    }
    await sleep(5000 * 2 ** a);
  }
  throw new Error(`gave up on ${url}`);
}

async function download(url, file) {
  const s = await fetchStream(url);
  await new Promise((ok, bad) => s.pipe(fs.createWriteStream(file)).on("finish", ok).on("error", bad));
}

class Agg {
  constructor() {
    this.contests = new Map();
    this.rows = 0;
    this.kept = 0;
    this.starVotes = 0;
    this.strayQuotes = 0;
  }
  add(r) {
    this.rows++;
    const office = (r.office ?? "").trim().toUpperCase();
    if (!office || LEGIS.test(office)) return;
    this.kept++;
    const st = (r.state_po || r.state_postal || "").trim().toUpperCase();
    const district = (r.district ?? "").trim().toUpperCase();
    const stage = (r.stage ?? "").trim().toUpperCase();
    const special = /^(TRUE|T|1)$/i.test((r.special ?? "").trim());
    const date = (r.date ?? "").trim();
    const ck = `${st}\u0001${office}\u0001${district}\u0001${stage}\u0001${special}\u0001${date}`;
    let c = this.contests.get(ck);
    if (!c) {
      c = { st, office, district, stage, special, date, magnitude: null, cands: new Map() };
      this.contests.set(ck, c);
    }
    const mag = Number(r.magnitude);
    if (Number.isFinite(mag) && mag > 0) c.magnitude = Math.max(c.magnitude ?? 0, mag);
    const name = (r.candidate ?? "").trim();
    const pd = (r.party_detailed ?? r.party ?? "").trim().toUpperCase();
    const ps = (r.party_simplified ?? "").trim().toUpperCase();
    const wi = /^(TRUE|T|1)$/i.test((r.writein ?? "").trim());
    const kk = `${name.toUpperCase()}\u0001${pd}\u0001${wi}`;
    let k = c.cands.get(kk);
    if (!k) {
      k = { name, pd, ps, wi, votes: 0, county: {} };
      c.cands.set(kk, k);
    }
    const raw = String(r.votes ?? "").trim();
    let v = Number(raw);
    if (!Number.isFinite(v)) {
      this.starVotes++;
      v = 0;
    }
    v = Math.round(v);
    k.votes += v;
    let fips = String(r.county_fips ?? "").trim().replace(/\.0$/, "");
    if (/^\d{4,5}$/.test(fips)) fips = fips.padStart(5, "0");
    else fips = "";
    // Votes are kept per county and per vote mode: some states list a TOTAL row next to its election-day, early and
    // absentee parts, which must not be added together (resolved later by the normaliser, county by county).
    const mode = String(r.mode ?? "").trim().toUpperCase() || "TOTAL";
    const cm = (k.county[fips || "_"] ??= {});
    cm[mode] = (cm[mode] ?? 0) + v;
  }
  toJSON() {
    return [...this.contests.values()].map((c) => ({ ...c, cands: [...c.cands.values()] }));
  }
}

async function aggregateLines(stream, delim, agg) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let header = null;
  let carry = null;
  let carried = 0;
  for await (let line of rl) {
    if (carry != null) {
      line = carry + "\n" + line;
      carry = null;
    }
    let f = splitLine(line, delim);
    if (!f && carried < 3) {
      // A quoted field may hold a newline: join with the next line (at most three times).
      carry = line;
      carried++;
      continue;
    }
    if (!f) {
      // A stray quote, not a multi-line field: split each joined line on its own, ignoring quotes.
      agg.strayQuotes++;
      for (const part of line.split("\n")) handle(part.split(delim).map((x) => x.replace(/^"|"$/g, "")));
      carried = 0;
      continue;
    }
    carried = 0;
    handle(f);
  }
  function handle(f) {
    if (!header) {
      header = f.map((h) => h.trim());
      return;
    }
    const r = {};
    for (let i = 0; i < header.length; i++) r[header[i]] = f[i];
    if (r.dataverse && r.dataverse !== "STATE") {
      agg.rows++;
      return;
    }
    agg.add(r);
    if (agg.rows % 1_000_000 === 0) process.stdout.write(`  ${agg.rows / 1e6}M rows, ${agg.contests.size} contests\r`);
  }
}

async function runYear(year, force) {
  const src = MEDSL_SOURCES[year];
  const out = path.join(OUT, `agg-${year}.json`);
  if (!force && fs.existsSync(out)) {
    console.log(`${year}: ${path.relative(ROOT, out)} exists (use --force)`);
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  const agg = new Agg();
  const t0 = Date.now();
  let gaps = [];
  if (src.kind === "dataverse") {
    console.log(`${year}: streaming Dataverse file ${src.id}`);
    await aggregateLines(await fetchStream(DV(src.id)), src.delim, agg);
  } else if (src.kind === "zip") {
    const zip = path.join(OUT, src.file);
    if (!fs.existsSync(zip)) {
      console.log(`${year}: downloading ${src.href}`);
      await download(src.href, zip + ".part");
      fs.renameSync(zip + ".part", zip);
    }
    console.log(`${year}: reading ${path.relative(ROOT, zip)}`);
    const child = spawn("unzip", ["-p", zip], { stdio: ["ignore", "pipe", "inherit"] });
    await aggregateLines(child.stdout, ",", agg);
  } else if (src.kind === "parquet") {
    const { parquetReadObjects } = await import("hyparquet");
    for (const [st, id] of Object.entries(src.files)) {
      const file = path.join(OUT, `2026-${st.toLowerCase()}.parquet`);
      if (!fs.existsSync(file) || force) {
        console.log(`${year}: downloading ${st} parquet ${id}`);
        await download(DV(id), file);
        await sleep(1000);
      }
      const buf = fs.readFileSync(file);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const rows = await parquetReadObjects({ file: ab });
      for (const r of rows) {
        if (r.dataverse && r.dataverse !== "STATE") {
          agg.rows++;
          continue;
        }
        agg.add({ ...r, state_po: r.state_po ?? st });
      }
    }
    gaps = ["Only DE, ID, LA, OK, SC, VT and WY had 2026 files when this ran."];
  }
  const contests = agg.toJSON();
  fs.writeFileSync(
    out,
    JSON.stringify({ year, source: { doi: src.doi, url: src.url, href: src.href ?? null }, generatedAt: new Date().toISOString(), rows: agg.rows, kept: agg.kept, starVotes: agg.starVotes, strayQuotes: agg.strayQuotes, notes: gaps, contests }),
  );
  console.log(`\n${year}: ${agg.rows} rows, ${agg.kept} kept, ${contests.length} contests in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${path.relative(ROOT, out)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const force = process.argv.includes("--force");
  const years = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
  for (const y of years.length ? years : Object.keys(MEDSL_SOURCES).map(Number)) {
    try {
      await runYear(y, force);
    } catch (e) {
      console.error(`${y}: failed: ${e.message}`);
      process.exitCode = 1;
    }
  }
}
