// Writes public/data/baselines-2028.json (Baselines2028 in src/lib/datafiles.ts): the 2020 and 2024 presidential
// Democratic and Republican votes by state and nationally, taken from src/data/elections.json (MEDSL president
// returns, built by scripts/build-data.mjs). The 2028 forecast page fetches this small file instead of bundling the
// whole history dataset. Maine and Nebraska district baselines stay in src/data/district-results.json.
//
// Run: node scripts/build-baselines-2028.mjs   (after npm run data:build)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const IN = join(ROOT, "src/data/elections.json");
const OUT = join(ROOT, "public/data/baselines-2028.json");
const YEARS = ["2020", "2024"];

if (!existsSync(IN)) {
  console.error(`missing ${IN}: run npm run data:build first`);
  process.exit(1);
}
const data = JSON.parse(readFileSync(IN, "utf8"));
const dr = (p) => (p && Number.isFinite(p.D) && Number.isFinite(p.R) ? { D: p.D, R: p.R } : null);

const president = {};
const problems = [];
for (const y of YEARS) {
  const national = dr(data.us?.[y]?.president?.parties);
  if (!national) problems.push(`${y}: no national presidential totals`);
  const states = {};
  for (const s of data.states ?? []) {
    const v = dr(data.states_data?.[s.abbr]?.[y]?.president?.parties);
    if (v) states[s.abbr] = v;
    else problems.push(`${y}: no presidential result for ${s.abbr}`);
  }
  president[y] = { national: national ?? { D: 0, R: 0 }, states };
}

if (problems.length) {
  console.error(`baselines-2028: ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
  // A national total of zero would silently become the model's baseline; refuse to write a broken file.
  if (problems.some((p) => p.includes("national"))) process.exit(1);
}

const out = {
  generatedAt: new Date().toISOString(),
  src: ["medsl-president"],
  president,
};
mkdirSync(dirname(OUT), { recursive: true });
const json = JSON.stringify(out);
writeFileSync(OUT, json + "\n");
for (const y of YEARS) {
  const n = president[y].national;
  console.log(`${y}: ${Object.keys(president[y].states).length} states, national D ${n.D.toLocaleString("en-US")} R ${n.R.toLocaleString("en-US")}`);
}
console.log(`wrote ${OUT} (${json.length.toLocaleString("en-US")} bytes)`);
