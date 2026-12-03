// Tests for the 2028 forecast model (src/lib/forecast/model.ts).
// Run: node scripts/test-forecast.mjs   (Node >= 22.6 strips the TypeScript types itself)
//
// Uses the real data when present: src/data/elections.json (statewide and national results),
// src/data/district-results.json (Maine/Nebraska districts) and public/data/polls-2028.json.
// Tests that need a missing file print a SKIP line instead of failing.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import * as M from "../src/lib/forecast/model.ts";
import { UNITS, UNIT_BY_CODE, TOTAL_EV, EV_TO_WIN, REGIONS } from "../src/lib/forecast/units.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => {
  const p = join(ROOT, rel);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

let passed = 0, failed = 0, skipped = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(e?.stack ?? e).split("\n").slice(0, 6).join("\n      ")}`);
  }
}
function skip(name, why) {
  skipped++;
  console.log(`SKIP  ${name} (${why})`);
}
const near = (a, b, eps = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
const elections = readJson("src/data/elections.json");
const realDistricts = readJson("src/data/district-results.json");
const pollsFile = readJson("public/data/polls-2028.json");
const ASOF = new Date("2026-12-03T12:00:00Z");
const EMPTY = { generatedAt: "2026-12-03T00:00:00Z", sources: [], matchups: [], primaries: { D: [], R: [] } };

const pres = (abbr, year) => elections?.states_data?.[abbr]?.[year]?.president?.parties ?? null;
const nationalVotes = elections && { 2020: elections.us["2020"].president.parties, 2024: elections.us["2024"].president.parties };
// Stand-in when district-results.json is missing: each district copies its state's totals.
const fallbackDistricts = Object.fromEntries(
  ["2020", "2024"].map((y) => [
    y,
    Object.fromEntries(UNITS.filter((u) => u.district).map((u) => [u.code, { ...pres(u.state, +y), total: 0 }])),
  ]),
);
const baselines = elections ? M.buildBaselines(pres, nationalVotes, realDistricts ?? fallbackDistricts) : null;
if (!elections) console.log("SKIP  all baseline tests (src/data/elections.json missing)");
if (!realDistricts) console.log("NOTE  src/data/district-results.json missing: districts copy their state's result where exact values are not tested");

const scen = (over = {}) => ({ ...M.defaultScenario(EMPTY, ASOF), ...over, regionShift: { Northeast: 0, Midwest: 0, South: 0, West: 0, ...(over.regionShift ?? {}) }, overrides: over.overrides ?? {} });
const run = (file, s, opts) => M.forecast(file, baselines, s, ASOF, { sims: 2000, seed: 7, ...opts });

// ---------------------------------------------------------------------------
// Units and baselines
// ---------------------------------------------------------------------------
test("UNITS: 56 units summing to 538", () => {
  assert.equal(UNITS.length, 56);
  assert.equal(UNITS.reduce((s, u) => s + u.ev, 0), TOTAL_EV);
  assert.equal(TOTAL_EV, 538);
  assert.equal(EV_TO_WIN, 270);
});

if (baselines) {
  test("buildBaselines covers all 56 units for 2020 and 2024", () => {
    for (const y of [2020, 2024]) {
      assert.equal(baselines[y].year, y);
      assert.equal(Object.keys(baselines[y].units).length, 56);
      for (const u of UNITS) assert.ok(Number.isFinite(baselines[y].units[u.code]), `${y} ${u.code}`);
    }
    // Statewide ME and NE come from the state totals.
    const me = pres("ME", 2024);
    near(baselines[2024].units.ME, ((me.D - me.R) / (me.D + me.R)) * 100, 1e-9, "ME 2024");
    const nat = nationalVotes[2024];
    near(baselines[2024].national, ((nat.D - nat.R) / (nat.D + nat.R)) * 100, 1e-9, "national 2024");
  });
  if (realDistricts) {
    test("buildBaselines: districts come from district-results.json", () => {
      for (const y of ["2020", "2024"]) {
        for (const code of ["ME-1", "ME-2", "NE-1", "NE-2", "NE-3"]) {
          const v = realDistricts[y][code];
          near(baselines[+y].units[code], ((v.D - v.R) / (v.D + v.R)) * 100, 1e-9, `${y} ${code}`);
        }
      }
      assert.ok(baselines[2024].units["ME-2"] < 0, "ME-2 voted R in 2024");
      assert.ok(baselines[2024].units["NE-2"] > 0, "NE-2 voted D in 2024");
    });

    test('base "2024", no shifts, no overrides: D 226, R 312', () => {
      const f = run(EMPTY, scen({ base: "2024" }));
      assert.deepEqual(f.ev, { D: 226, R: 312, T: 0 });
      assert.equal(f.units.find((u) => u.code === "ME-2").margin < 0, true);
      assert.equal(f.units.find((u) => u.code === "NE-2").margin > 0, true);
      assert.ok(f.units.every((u) => u.source === "2024 result"));
    });
    // Biden won 306 under the 2010-census apportionment; the same states and districts are worth
    // 303 under the 2020-census apportionment used for 2024 and 2028 (units.ts).
    test('base "2020": D 303, R 235 (Biden\'s 306 map on 2020-census electoral votes)', () => {
      const f = run(EMPTY, scen({ base: "2020" }));
      assert.deepEqual(f.ev, { D: 303, R: 235, T: 0 });
      assert.ok(f.units.every((u) => u.source === "2020 result"));
    });
  } else {
    skip("buildBaselines: districts come from district-results.json", "src/data/district-results.json missing");
    skip('base "2024" gives D 226, R 312', "src/data/district-results.json missing");
    skip('base "2020" gives D 303, R 235', "src/data/district-results.json missing");
  }

  // -------------------------------------------------------------------------
  // Overrides and scenario encoding
  // -------------------------------------------------------------------------
  test("an override moves exactly that unit's electoral votes", () => {
    const base = run(EMPTY, scen({ base: "2024" }));
    const pa = base.units.find((u) => u.code === "PA");
    const flip = pa.margin > 0 ? "R" : "D";
    const f = run(EMPTY, scen({ base: "2024", overrides: { PA: flip } }));
    const delta = flip === "D" ? 19 : -19;
    assert.equal(f.ev.D, base.ev.D + delta);
    assert.equal(f.ev.R, base.ev.R - delta);
    assert.equal(f.ev.T, 0);
    const u = f.units.find((x) => x.code === "PA");
    assert.equal(u.override, flip);
    assert.equal(u.pD, flip === "D" ? 1 : 0);
    assert.equal(u.rating, flip === "D" ? "Safe D" : "Safe R");
    for (const x of f.units) if (x.code !== "PA") assert.equal(x.margin, base.units.find((y) => y.code === x.code).margin);
    // District override: only one vote moves.
    const ne2 = base.units.find((u) => u.code === "NE-2").margin > 0 ? "R" : "D";
    const g = run(EMPTY, scen({ base: "2024", overrides: { "NE-2": ne2 } }));
    assert.equal(g.ev.D, base.ev.D + (ne2 === "D" ? 1 : -1));
  });

  test("a T override moves the unit's votes to ev.T", () => {
    const base = run(EMPTY, scen({ base: "2024" }));
    const f = run(EMPTY, scen({ base: "2024", overrides: { CA: "T", TX: "T" } }));
    assert.deepEqual(f.ev, { D: base.ev.D - 54, R: base.ev.R - 40, T: 94 });
    assert.equal(f.units.find((x) => x.code === "CA").rating, "Tossup");
    assert.equal(f.evByRating.Tossup >= 94, true);
    assert.equal(Object.values(f.evByRating).reduce((a, b) => a + b, 0), 538);
  });

  test("overrides fixed in simulations: all units forced D gives pDwin 1", () => {
    const all = Object.fromEntries(UNITS.map((u) => [u.code, "D"]));
    const f = run(EMPTY, scen({ overrides: all }));
    assert.equal(f.sims.pDwin, 1);
    assert.equal(f.sims.histogram[538], 1);
    assert.deepEqual(f.ev, { D: 538, R: 0, T: 0 });
  });
}

test("encodeScenario of the default scenario is empty", () => {
  assert.equal(M.encodeScenario(M.defaultScenario(EMPTY, ASOF), EMPTY, ASOF), "");
  if (pollsFile) assert.equal(M.encodeScenario(M.defaultScenario(pollsFile, ASOF), pollsFile, ASOF), "");
});

test("scenario encode/decode round trip keeps overrides and shifts", () => {
  const s = scen({ base: "2020", nationalShift: -2.5, regionShift: { Midwest: 3, West: -0.5 }, overrides: { PA: "D", GA: "R", "ME-2": "T", "NE-2": "D" } });
  const q = M.encodeScenario(s, EMPTY, ASOF);
  assert.equal(q, "b=2020&s=-2.5&rM=3&rW=-0.5&o=GA:R,PA:D,ME-2:T,NE-2:D");
  assert.deepEqual(M.decodeScenario(q, EMPTY, ASOF), s);
  assert.deepEqual(M.decodeScenario("?" + q, EMPTY, ASOF), s);
});

test("decodeScenario: invalid values fall back, shifts clamp and round to 0.5", () => {
  const def = M.defaultScenario(EMPTY, ASOF);
  assert.deepEqual(M.decodeScenario("m=Nobody|Else&b=1999&s=abc&rN=&o=XX:D,PA:Q,:R&zzz=1", EMPTY, ASOF), def);
  const d = M.decodeScenario("s=40&rS=-99&rN=1.3&rW=-0.2&o=pa:d", EMPTY, ASOF);
  assert.equal(d.nationalShift, 15);
  assert.equal(d.regionShift.South, -15);
  assert.equal(d.regionShift.Northeast, 1.5);
  assert.equal(d.regionShift.West, 0);
  assert.deepEqual(d.overrides, { PA: "D" });
  assert.equal(M.encodeScenario({ ...def, nationalShift: 99 }, EMPTY, ASOF), "s=15");
});

test("shift rounding is symmetric: halves round away from zero", () => {
  const cases = [["-1.25", -1.5], ["1.25", 1.5], ["-0.75", -1], ["0.75", 1], ["-0.25", -0.5], ["0.25", 0.5], ["-0.2", 0], ["-14.75", -15], ["-15.25", -15]];
  for (const [q, want] of cases) {
    const d = M.decodeScenario(`s=${q}&rN=${q}`, EMPTY, ASOF);
    assert.equal(d.nationalShift, want, `s=${q}`);
    assert.equal(d.regionShift.Northeast, want, `rN=${q}`);
  }
  assert.ok(Object.is(M.decodeScenario("s=-0.2", EMPTY, ASOF).nationalShift, 0), "no -0");
  const def = M.defaultScenario(EMPTY, ASOF);
  assert.equal(M.encodeScenario({ ...def, nationalShift: -1.25 }, EMPTY, ASOF), "s=-1.5");
  assert.equal(M.encodeScenario({ ...def, nationalShift: 1.25 }, EMPTY, ASOF), "s=1.5");
});

// ---------------------------------------------------------------------------
// Shifts, simulation, uncertainty, ratings, tipping point
// ---------------------------------------------------------------------------
if (baselines) {
  test("nationalShift is monotonic (ev.D, pDwin, meanD)", () => {
    let prev = null;
    for (let sh = -15; sh <= 15; sh += 1.5) {
      for (const base of ["polls", "2024", "2020"]) {
        const f = run(pollsFile ?? EMPTY, { ...scen({ base, nationalShift: sh }), matchupKey: M.defaultScenario(pollsFile ?? EMPTY, ASOF).matchupKey });
        if (prev && prev[base]) {
          const p = prev[base];
          assert.ok(f.ev.D >= p.ev.D, `ev.D at ${sh} (${base})`);
          assert.ok(f.sims.pDwin >= p.sims.pDwin, `pDwin at ${sh} (${base})`);
          assert.ok(f.sims.meanD >= p.sims.meanD, `meanD at ${sh} (${base})`);
          assert.ok(f.nationalMargin > p.nationalMargin, `nationalMargin at ${sh} (${base})`);
        }
        prev = { ...(prev ?? {}), [base]: f };
      }
    }
  });

  test("a region shift only moves units in that region", () => {
    for (const base of ["polls", "2024"]) {
      const a = run(EMPTY, scen({ base }));
      for (const r of REGIONS) {
        const b = run(EMPTY, scen({ base, regionShift: { [r]: 4 } }));
        for (const u of b.units) {
          const before = a.units.find((x) => x.code === u.code).margin;
          if (u.region === r) near(u.margin, before + 4, 1e-9, `${u.code}`);
          else assert.equal(u.margin, before, `${u.code} moved by a ${r} shift`);
        }
        assert.equal(b.nationalMargin, a.nationalMargin);
      }
    }
  });

  test("same seed gives identical sims; different seed differs", () => {
    const s = scen();
    const a = M.forecast(pollsFile ?? EMPTY, baselines, s, ASOF, { sims: 3000, seed: 11 });
    const b = M.forecast(pollsFile ?? EMPTY, baselines, s, ASOF, { sims: 3000, seed: 11 });
    const c = M.forecast(pollsFile ?? EMPTY, baselines, s, ASOF, { sims: 3000, seed: 12 });
    assert.deepEqual(a.sims, b.sims);
    assert.notDeepEqual(a.sims.histogram, c.sims.histogram);
  });

  test("simulation summary is consistent", () => {
    for (const s of [scen(), scen({ base: "2024" }), scen({ nationalShift: 3, overrides: { PA: "T", FL: "D" } })]) {
      const f = M.forecast(pollsFile ?? EMPTY, baselines, s, ASOF, { sims: 5000 });
      assert.equal(f.sims.n, 5000);
      assert.equal(f.sims.histogram.length, 539);
      near(f.sims.histogram.reduce((x, y) => x + y, 0), 1, 1e-9, "histogram sum");
      near(f.sims.pDwin + f.sims.pRwin + f.sims.pTie, 1, 1e-12, "win probabilities");
      near(f.sims.pTie, f.sims.histogram[269], 1e-12, "pTie");
      near(f.sims.pDwin, f.sims.histogram.slice(270).reduce((x, y) => x + y, 0), 1e-9, "pDwin");
      assert.ok(f.sims.p10D <= f.sims.meanD && f.sims.meanD <= f.sims.p90D, `p10 ${f.sims.p10D} mean ${f.sims.meanD} p90 ${f.sims.p90D}`);
      near(f.sims.meanD, f.sims.histogram.reduce((acc, p, k) => acc + p * k, 0), 1e-6, "meanD");
      assert.equal(f.units.length, 56);
      for (const u of f.units) {
        assert.ok(u.pD >= 0 && u.pD <= 1);
        if (!u.override) assert.equal(u.rating, M.ratingFor(u.pD));
        const unc = M.uncertainty(f.daysToElection);
        const sd = Math.sqrt(unc.national ** 2 + unc.region ** 2 + unc.state ** 2 + (UNIT_BY_CODE[u.code].district ? unc.district ** 2 : 0));
        near(u.sd, sd, 1e-12, `${u.code} sd`);
      }
      assert.equal(f.ev.D + f.ev.R + f.ev.T, 538);
    }
  });

  test("tipping point: the unit whose cumulative EV crosses 270 in margin order", () => {
    for (const s of [scen(), scen({ base: "2024" }), scen({ base: "2020" }), scen({ base: "2024", nationalShift: 2, overrides: { TX: "D" } })]) {
      const f = run(pollsFile ?? EMPTY, s);
      if (f.ev.D === f.ev.R || Math.max(f.ev.D, f.ev.R) < 270) {
        assert.equal(f.tippingPoint, null, "no tipping point on a tie or when nobody reaches 270");
        continue;
      }
      const side = f.ev.D > f.ev.R ? "D" : "R";
      const sign = side === "D" ? 1 : -1;
      const key = (u) => (u.override === "D" ? sign * Infinity : u.override === "R" ? -sign * Infinity : u.override === "T" ? 0 : sign * u.margin);
      const order = [...f.units].sort((a, b) => key(b) - key(a));
      const idx = order.findIndex((u) => u.code === f.tippingPoint);
      assert.ok(idx >= 0, "tipping point is a unit");
      const before = order.slice(0, idx).reduce((acc, u) => acc + u.ev, 0);
      assert.ok(before < 270 && before + order[idx].ev >= 270, `cumulative ${before} + ${order[idx].ev}`);
    }
    const f = run(EMPTY, scen({ base: "2024" }));
    if (realDistricts) assert.equal(f.tippingPoint, "PA", "2024 tipping point was Pennsylvania");
  });

  test("tipping point is null on a 269-269 tie, a blank map, and when a T override would cross 270", () => {
    // Overrides: D for a set of units worth exactly 269, R for the rest.
    const byEv = [...UNITS].sort((a, b) => b.ev - a.ev);
    const tie = {};
    let cum = 0;
    for (const u of byEv) {
      if (cum + u.ev <= 269) { tie[u.code] = "D"; cum += u.ev; } else tie[u.code] = "R";
    }
    assert.equal(cum, 269);
    const f = run(EMPTY, scen({ overrides: tie }));
    assert.deepEqual(f.ev, { D: 269, R: 269, T: 0 });
    assert.equal(f.tippingPoint, null, "tie");

    // Blank map: every unit a tossup.
    const blank = run(EMPTY, scen({ overrides: Object.fromEntries(UNITS.map((u) => [u.code, "T"])) }));
    assert.deepEqual(blank.ev, { D: 0, R: 0, T: 538 });
    assert.equal(blank.tippingPoint, null, "blank map");

    // Ahead but short of 270: one state forced D, the rest tossups.
    const short = run(EMPTY, scen({ overrides: { ...Object.fromEntries(UNITS.map((u) => [u.code, "T"])), CA: "D" } }));
    assert.deepEqual(short.ev, { D: 54, R: 0, T: 484 });
    assert.equal(short.tippingPoint, null, "nobody reaches 270");

    // R holds 268 by override, NM (5) is a T override, D holds 265: in R's margin order the 270th
    // vote is crossed by NM, a T override.
    const cross = {};
    let d = 0;
    for (const u of byEv) {
      if (u.code === "NM") { cross[u.code] = "T"; continue; }
      if (d + u.ev <= 265) { cross[u.code] = "D"; d += u.ev; } else cross[u.code] = "R";
    }
    assert.equal(d, 265);
    const g = run(EMPTY, scen({ overrides: cross }));
    assert.deepEqual(g.ev, { D: 265, R: 268, T: 5 });
    assert.equal(g.tippingPoint, null, "crossing unit is a T override");

    // Control: the same map with NM forced R puts R at 273, so there is a tipping point (an R override).
    const h = run(EMPTY, scen({ overrides: { ...cross, NM: "R" } }));
    assert.deepEqual(h.ev, { D: 265, R: 273, T: 0 });
    assert.ok(h.tippingPoint, "R reaches 270");
    assert.equal(h.units.find((u) => u.code === h.tippingPoint).override, "R");
  });

  test("timing: forecast with 10000 sims", () => {
    const file = pollsFile ?? EMPTY;
    const s = M.defaultScenario(file, ASOF);
    M.forecast(file, baselines, s, ASOF); // warm-up
    const t0 = performance.now();
    const f = M.forecast(file, baselines, s, ASOF);
    const ms = performance.now() - t0;
    console.log(`      forecast(10000 sims) took ${ms.toFixed(1)} ms`);
    assert.equal(f.sims.n, 10000);
    assert.ok(ms < 300, `${ms} ms`);
  });
}

test("uncertainty shrinks as days shrink", () => {
  let prev = M.uncertainty(0);
  assert.deepEqual(prev, { national: 2.5, region: 1.5, state: 2.5, district: 2.0 });
  for (let d = 10; d <= 800; d += 10) {
    const u = M.uncertainty(d);
    assert.ok(u.national > prev.national && u.region > prev.region && u.state > prev.state, `day ${d}`);
    assert.equal(u.district, 2.0);
    prev = u;
  }
  assert.deepEqual(M.uncertainty(900), M.uncertainty(800));
  const t = Math.sqrt(730 / 730);
  near(M.uncertainty(730).national, 2.5 + 4.5 * t);
});

test("daysUntil counts to 2028-11-07 and never goes negative", () => {
  assert.equal(M.daysUntil(new Date("2028-11-07T00:00:00Z")), 0);
  assert.equal(M.daysUntil(new Date("2028-11-06T23:00:00Z")), 1);
  assert.equal(M.daysUntil(new Date("2029-01-01T00:00:00Z")), 0);
  assert.equal(M.daysUntil(ASOF), 705);
});

test("ratingFor thresholds", () => {
  const cases = [
    [1, "Safe D"], [0.95, "Safe D"], [0.9499, "Likely D"], [0.8, "Likely D"], [0.7999, "Lean D"], [0.6, "Lean D"],
    [0.5999, "Tossup"], [0.5, "Tossup"], [0.4001, "Tossup"], [0.4, "Lean R"], [0.2001, "Lean R"], [0.2, "Likely R"],
    [0.0501, "Likely R"], [0.05, "Safe R"], [0, "Safe R"],
  ];
  for (const [p, r] of cases) assert.equal(M.ratingFor(p), r, `pD ${p}`);
});

// ---------------------------------------------------------------------------
// Poll weights and averages (synthetic polls)
// ---------------------------------------------------------------------------
const daysAgo = (n) => new Date(Date.UTC(2026, 11, 3) - n * 86400000).toISOString().slice(0, 10);
let seq = 0;
const poll = (o) => {
  const end = o.end ?? daysAgo(o.age ?? 0);
  return {
    id: `p${++seq}`,
    pollster: o.pollster ?? `Pollster ${seq}`,
    url: null,
    start: end,
    end,
    sample: o.sample === undefined ? 1000 : o.sample,
    population: o.population === undefined ? "LV" : o.population,
    results: [
      { name: "JD Vance", party: "R", pct: o.R ?? 45 },
      { name: "Gavin Newsom", party: "D", pct: o.D ?? 45 },
    ],
    undecided: null,
  };
};
const VN = (national, states = {}) => ({
  key: "Vance|Newsom",
  label: "JD Vance vs. Gavin Newsom",
  candidates: [
    { name: "JD Vance", short: "Vance", party: "R" },
    { name: "Gavin Newsom", short: "Newsom", party: "D" },
  ],
  national,
  states,
});

test("pollWeight: half-life, sample, population, pollster rank, cutoff", () => {
  near(M.pollWeight(poll({ age: 0 }), ASOF, 0), 1);
  near(M.pollWeight(poll({ age: 120 }), ASOF, 0), 0.5);
  near(M.pollWeight(poll({ age: 240 }), ASOF, 0), 0.25);
  near(M.pollWeight(poll({ age: 60 }), ASOF, 0), Math.SQRT1_2);
  near(M.pollWeight(poll({ end: "2027-01-15" }), ASOF, 0), 1, 1e-12, "future-dated");
  near(M.pollWeight(poll({ age: 730 }), ASOF, 0), Math.pow(0.5, 730 / 120));
  assert.equal(M.pollWeight(poll({ age: 731 }), ASOF, 0), 0);
  near(M.pollWeight(poll({ sample: 4000 }), ASOF, 0), Math.sqrt(3));
  near(M.pollWeight(poll({ sample: 250 }), ASOF, 0), 0.5);
  near(M.pollWeight(poll({ sample: null }), ASOF, 0), 0.6);
  near(M.pollWeight(poll({ population: "RV" }), ASOF, 0), 0.9);
  near(M.pollWeight(poll({ population: "V" }), ASOF, 0), 0.85);
  near(M.pollWeight(poll({ population: "A" }), ASOF, 0), 0.75);
  near(M.pollWeight(poll({ population: null }), ASOF, 0), 0.85);
  near(M.pollWeight(poll({}), ASOF, 2), 0.25);
  near(M.pollWeight(poll({ age: 120, sample: null, population: "RV" }), ASOF, 1), 0.5 * 0.6 * 0.9 * 0.5);
});

test("twoPartyMargin", () => {
  const p = poll({ D: 48, R: 42 });
  near(M.twoPartyMargin(p, "Gavin Newsom", "JD Vance"), (6 / 90) * 100);
  near(M.twoPartyMargin(p, "Newsom", "Vance"), (6 / 90) * 100, 1e-12, "surname match");
  assert.equal(M.twoPartyMargin(p, "Kamala Harris", "JD Vance"), null);
});

test("average: weighted margin, same-pollster decay, cutoff, shares", () => {
  const a = poll({ pollster: "Emerson", age: 0, D: 50, R: 40 }); // margin 11.11, w 1
  const b = poll({ pollster: "Emerson", age: 120, D: 40, R: 50 }); // margin -11.11, w 0.5 * 0.5 (rank 1)
  const c = poll({ pollster: "emerson ", age: 240, D: 45, R: 45 }); // same pollster (case/space), rank 2: 0.25 * 0.25
  const d = poll({ pollster: "YouGov", age: 10, population: "A", sample: 2000, D: 44, R: 46 });
  const e = poll({ pollster: "Old", age: 800, D: 60, R: 30 }); // past the cutoff
  const m = VN([a, b, c, d, e]);
  const avg = M.average(m.national, m, ASOF);
  const wd = Math.pow(0.5, 10 / 120) * Math.sqrt(2) * 0.75;
  const W = { [a.id]: 1, [b.id]: 0.25, [c.id]: 0.0625, [d.id]: wd, [e.id]: 0 };
  for (const [id, w] of Object.entries(W)) near(avg.weights[id], w, 1e-12, id);
  const margins = { [a.id]: (10 / 90) * 100, [b.id]: (-10 / 90) * 100, [c.id]: 0, [d.id]: (-2 / 90) * 100 };
  const sumW = 1 + 0.25 + 0.0625 + wd;
  const expected = Object.entries(margins).reduce((acc, [id, mg]) => acc + W[id] * mg, 0) / sumW;
  near(avg.margin, expected, 1e-9, "margin");
  near(avg.weightSum, sumW, 1e-12, "weightSum");
  assert.equal(avg.polls, 4);
  assert.equal(avg.lastPoll, daysAgo(0));
  near(avg.shares["Gavin Newsom"], (50 * 1 + 40 * 0.25 + 45 * 0.0625 + 44 * wd) / sumW, 1e-9, "D share");
  const none = M.average([], m, ASOF);
  assert.equal(none.margin, null);
  assert.equal(none.polls, 0);
});

test("defaultMatchup: most polls in the last 365 days, ties by newest poll", () => {
  const m1 = { ...VN([poll({ age: 10 }), poll({ age: 20 }), poll({ age: 400 }), poll({ age: 500 })]), key: "A|B" };
  const m2 = { ...VN([poll({ age: 5 }), poll({ age: 30 }), poll({ age: 300 })]), key: "C|D" };
  const m3 = { ...VN([poll({ age: 1 }), poll({ age: 200 }), poll({ age: 350 })]), key: "E|F" };
  const file = { ...EMPTY, matchups: [m1, m2, m3] };
  assert.equal(M.defaultMatchup(file, ASOF).key, "E|F");
  assert.equal(M.defaultMatchup(EMPTY, ASOF), null);
  assert.equal(M.defaultScenario(EMPTY, ASOF).matchupKey, "");
  assert.equal(M.encodeScenario({ ...M.defaultScenario(file, ASOF), matchupKey: "A|B" }, file, ASOF), "m=A%7CB");
  assert.equal(M.decodeScenario("m=A%7CB", file, ASOF).matchupKey, "A|B");
  assert.equal(M.decodeScenario("m=A|B", file, ASOF).matchupKey, "A|B");
});

test("encodeScenario writes m= for any non-default scenario, and it round-trips", () => {
  const vn = VN([poll({ age: 0 }), poll({ age: 5 })]);
  const other = { ...VN([poll({ age: 3 })]), key: "A|B" };
  const file = { ...EMPTY, matchups: [vn, other] };
  const def = M.defaultScenario(file, ASOF);
  assert.equal(def.matchupKey, "Vance|Newsom");
  assert.equal(M.encodeScenario(def, file, ASOF), "");
  const cases = [
    [{ base: "2024" }, "m=Vance%7CNewsom&b=2024"],
    [{ nationalShift: 2 }, "m=Vance%7CNewsom&s=2"],
    [{ regionShift: { ...def.regionShift, South: -1.5 } }, "m=Vance%7CNewsom&rS=-1.5"],
    [{ overrides: { PA: "T" } }, "m=Vance%7CNewsom&o=PA:T"],
    [{ matchupKey: "A|B" }, "m=A%7CB"],
    [{ matchupKey: "A|B", base: "2020", overrides: { GA: "D" } }, "m=A%7CB&b=2020&o=GA:D"],
  ];
  // A later polls file whose default matchup is A|B: links must keep their matchup.
  const later = { ...file, matchups: [vn, { ...other, national: [1, 2, 3, 4].map((i) => poll({ age: i })) }] };
  assert.equal(M.defaultMatchup(later, ASOF).key, "A|B");
  for (const [over, want] of cases) {
    const s = { ...def, ...over };
    const q = M.encodeScenario(s, file, ASOF);
    assert.equal(q, want);
    assert.deepEqual(M.decodeScenario(q, file, ASOF), s, `round trip ${q}`);
    assert.equal(M.decodeScenario(q, later, ASOF).matchupKey, s.matchupKey, `matchup kept after the default changes: ${q}`);
  }
  // No matchup key (empty file): nothing to write for m.
  assert.equal(M.encodeScenario({ ...M.defaultScenario(EMPTY, ASOF), base: "2024" }, EMPTY, ASOF), "b=2024");
});

if (baselines) {
  test("forecast: a Maine/Nebraska statewide poll adjustment carries to districts without their own polls", () => {
    const nat = [poll({ age: 0, D: 50, R: 48 })];
    const me = [poll({ age: 0, D: 56, R: 42 }), poll({ age: 20, D: 54, R: 43, pollster: "UNH" })];
    const ne = [poll({ age: 0, D: 38, R: 58 })];
    const ne2 = [poll({ age: 0, D: 55, R: 45, sample: 400 })];
    const file = { ...EMPTY, matchups: [VN(nat, { ME: me, NE: ne, "NE-2": ne2 })] };
    const s = { ...M.defaultScenario(file, ASOF), nationalShift: -1, regionShift: { Northeast: 2, Midwest: -1.5, South: 0, West: 0 } };
    const f = M.forecast(file, baselines, s, ASOF, { sims: 500 });
    const m = file.matchups[0];
    const swing = f.nationalMargin - baselines[2024].national;
    const unit = (code) => f.units.find((x) => x.code === code);
    const swingMean = (code) => baselines[2024].units[code] + swing + s.regionShift[UNIT_BY_CODE[code].region];
    const blend = (code, polls) => {
      const st = M.average(polls, m, ASOF);
      const w = st.weightSum / (st.weightSum + 1.5);
      return w * (st.margin + s.nationalShift + s.regionShift[UNIT_BY_CODE[code].region]) + (1 - w) * swingMean(code);
    };
    // Statewide units: their own blend.
    near(unit("ME").margin, blend("ME", me), 1e-9, "ME");
    near(unit("NE").margin, blend("NE", ne), 1e-9, "NE");
    const adjME = unit("ME").margin - swingMean("ME");
    const adjNE = unit("NE").margin - swingMean("NE");
    assert.ok(adjME > 0.5 && adjNE < -0.5, `adjustments ${adjME} ${adjNE}`);
    // Districts without polls move by the same adjustment as their statewide unit.
    for (const [code, adj] of [["ME-1", adjME], ["ME-2", adjME], ["NE-1", adjNE], ["NE-3", adjNE]]) {
      near(unit(code).margin, swingMean(code) + adj, 1e-9, code);
      near(unit(code).margin - swingMean(code), adj, 1e-9, `${code} adjustment`);
      assert.equal(unit(code).source, "state polls + national", code);
      assert.equal(unit(code).statePolls, 0, code);
    }
    // A district with its own polls keeps its own blend.
    near(unit("NE-2").margin, blend("NE-2", ne2), 1e-9, "NE-2");
    assert.equal(unit("NE-2").statePolls, 1);
    // Same file without the statewide polls: districts follow the national swing only.
    const bare = { ...EMPTY, matchups: [VN(nat, { "NE-2": ne2 })] };
    const g = M.forecast(bare, baselines, s, ASOF, { sims: 500 });
    for (const code of ["ME-1", "ME-2", "NE-1", "NE-3"]) {
      const u = g.units.find((x) => x.code === code);
      near(u.margin, swingMean(code), 1e-9, `${code} without statewide polls`);
      assert.equal(u.source, "national swing");
    }
    // Past-result bases ignore polls, so no adjustment either.
    const h = M.forecast(file, baselines, { ...s, base: "2024" }, ASOF, { sims: 500 });
    near(h.units.find((x) => x.code === "ME-2").margin, baselines[2024].units["ME-2"] - 1 + 2, 1e-9, "ME-2 base 2024");
  });

  test("forecast: national poll mean and state-poll blend use W / (W + 1.5)", () => {
    const nat = [poll({ age: 0, D: 51, R: 49 }), poll({ age: 30, D: 47, R: 49 })];
    const pa = [poll({ pollster: "Marist", age: 0, D: 46, R: 50 }), poll({ pollster: "Marist", age: 60, D: 50, R: 46, population: "RV" })];
    const ne2 = [poll({ age: 0, D: 55, R: 45, sample: 400 })];
    const file = { ...EMPTY, matchups: [VN(nat, { PA: pa, "NE-2": ne2 })] };
    const s = { ...M.defaultScenario(file, ASOF), nationalShift: 1.5, regionShift: { Northeast: -2, Midwest: 1, South: 0, West: 0 } };
    assert.equal(s.matchupKey, "Vance|Newsom");
    const f = M.forecast(file, baselines, s, ASOF, { sims: 1000 });
    const natAvg = M.average(nat, file.matchups[0], ASOF);
    near(f.nationalMargin, natAvg.margin + 1.5, 1e-9, "national mean");
    const swing = f.nationalMargin - baselines[2024].national;
    for (const [code, polls, reg] of [["PA", pa, -2], ["NE-2", ne2, 1]]) {
      const st = M.average(polls, file.matchups[0], ASOF);
      const W = st.weightSum;
      const w = W / (W + 1.5);
      const swingMean = baselines[2024].units[code] + swing + reg;
      const expected = w * (st.margin + 1.5 + reg) + (1 - w) * swingMean;
      const u = f.units.find((x) => x.code === code);
      near(u.margin, expected, 1e-9, code);
      assert.equal(u.source, "state polls + national");
      assert.equal(u.statePolls, polls.length);
    }
    // Marist's older PA poll is rank 1 for the same pollster.
    const st = M.average(pa, file.matchups[0], ASOF);
    near(st.weights[pa[1].id], Math.pow(0.5, 0.5) * 0.9 * 0.5, 1e-12, "PA rank-1 weight");
    // Units without state polls follow the national swing; NE statewide is not affected by NE-2 polls.
    for (const code of ["OH", "NE", "ME-2"]) {
      const u = f.units.find((x) => x.code === code);
      near(u.margin, baselines[2024].units[code] + swing + s.regionShift[UNIT_BY_CODE[code].region], 1e-9, code);
      assert.equal(u.source, "national swing");
    }
    // With base 2024 the polls are reported but not used for unit means.
    const g = M.forecast(file, baselines, { ...s, base: "2024" }, ASOF, { sims: 1000 });
    near(g.national.margin, natAvg.margin, 1e-12);
    near(g.units.find((x) => x.code === "PA").margin, baselines[2024].units.PA + 1.5 - 2, 1e-9, "PA base 2024");
  });

  test("forecast handles an empty PollsFile", () => {
    const f = M.forecast(EMPTY, baselines, M.defaultScenario(EMPTY, ASOF), ASOF, { sims: 1000 });
    assert.equal(f.units.length, 56);
    near(f.nationalMargin, baselines[2024].national, 1e-12, "falls back to the 2024 national margin");
    assert.equal(f.national.margin, null);
    assert.equal(f.asOf, "2026-12-03");
    assert.equal(f.daysToElection, 705);
    for (const u of f.units) near(u.margin, baselines[2024].units[u.code], 1e-9, u.code);
    if (realDistricts) assert.deepEqual(f.ev, { D: 226, R: 312, T: 0 });
  });
}

test("nominationAverage: weighted, sorted, skips non-candidates", () => {
  const pp = (o) => ({ pollster: o.pollster, url: null, start: daysAgo(o.age), end: daysAgo(o.age), sample: 1000, population: "LV", results: o.results });
  const polls = [
    pp({ pollster: "A", age: 0, results: [{ name: "Gavin Newsom", pct: 30 }, { name: "Kamala Harris", pct: 20 }, { name: "Undecided", pct: 40 }] }),
    pp({ pollster: "B", age: 120, results: [{ name: "Gavin Newsom", pct: 20 }, { name: "Kamala Harris", pct: 26 }, { name: "Pete Buttigieg", pct: 10 }, { name: "Other", pct: 5 }] }),
    pp({ pollster: "C", age: 1000, results: [{ name: "Hillary Clinton", pct: 90 }] }),
  ];
  const avg = M.nominationAverage(polls, ASOF);
  assert.deepEqual(avg.map((x) => x.name), ["Gavin Newsom", "Kamala Harris", "Pete Buttigieg"]);
  near(avg[0].pct, (30 + 0.5 * 20) / 1.5, 1e-9);
  assert.equal(avg[0].polls, 2);
  assert.equal(M.nominationAverage(polls, ASOF, 1).length, 1);
  // A candidate in polls carrying under a quarter of the weight ranks after the main field.
  const more = [...polls, ...[1, 2, 3, 4].map((i) => pp({ pollster: `P${i}`, age: 0, results: [{ name: "Gavin Newsom", pct: 25 }, { name: "Kamala Harris", pct: 22 }] }))];
  more.push(pp({ pollster: "Q", age: 0, results: [{ name: "Michelle Obama", pct: 40 }, { name: "Gavin Newsom", pct: 20 }] }));
  const ranked = M.nominationAverage(more, ASOF);
  assert.deepEqual(ranked.map((x) => x.name), ["Gavin Newsom", "Kamala Harris", "Michelle Obama", "Pete Buttigieg"]);
});

// ---------------------------------------------------------------------------
// Real polls file
// ---------------------------------------------------------------------------
if (pollsFile && baselines) {
  test("real polls-2028.json: default matchup and a forecast", () => {
    const m = M.defaultMatchup(pollsFile, ASOF);
    assert.ok(m, "a default matchup");
    const f = M.forecast(pollsFile, baselines, M.defaultScenario(pollsFile, ASOF), ASOF);
    assert.equal(f.units.length, 56);
    const used = f.units.filter((u) => u.statePolls > 0).map((u) => `${u.code}(${u.statePolls})`);
    console.log(`      ${pollsFile.matchups.length} matchups; default ${m.key} with ${m.national.length} national polls`);
    console.log(`      national ${f.national.margin?.toFixed(2)} (${f.national.polls} polls, last ${f.national.lastPoll}); EV D ${f.ev.D} R ${f.ev.R} T ${f.ev.T}`);
    console.log(`      pDwin ${f.sims.pDwin.toFixed(3)} pRwin ${f.sims.pRwin.toFixed(3)} pTie ${f.sims.pTie.toFixed(4)} meanD ${f.sims.meanD.toFixed(1)} [${f.sims.p10D}, ${f.sims.p90D}] tipping ${f.tippingPoint}`);
    console.log(`      units with state polls: ${used.join(", ") || "none"}`);
    for (const party of ["D", "R"]) {
      const n = M.nominationAverage(pollsFile.primaries?.[party] ?? [], ASOF, 5);
      console.log(`      ${party} primary (${pollsFile.primaries?.[party]?.length ?? 0} polls): ${n.map((x) => `${x.name} ${x.pct.toFixed(1)}`).join(", ")}`);
    }
  });
} else {
  skip("real polls-2028.json forecast", pollsFile ? "no baselines" : "public/data/polls-2028.json missing");
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed) process.exit(1);
