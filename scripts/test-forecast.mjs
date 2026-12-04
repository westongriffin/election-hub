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
        const extra = f.nationalBlend?.extraSd ?? 0;
        const sd = Math.sqrt(unc.national ** 2 + extra ** 2 + unc.region ** 2 + unc.state ** 2 + (UNIT_BY_CODE[u.code].district ? unc.district ** 2 : 0));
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
// Picks: any rating colour per unit
// ---------------------------------------------------------------------------
const PICKS = ["D", "LikelyD", "LeanD", "T", "LeanR", "LikelyR", "R"];
const PICK_RATING = { D: "Safe D", LikelyD: "Likely D", LeanD: "Lean D", T: "Tossup", LeanR: "Lean R", LikelyR: "Likely R", R: "Safe R" };
const PICK_P = { D: 1, LikelyD: 0.85, LeanD: 0.68, T: 0.5, LeanR: 0.32, LikelyR: 0.15, R: 0 };
const PICK_SIDE = { D: "D", LikelyD: "D", LeanD: "D", T: "T", LeanR: "R", LikelyR: "R", R: "R" };

test("PICK_CHANCE, PICK_RATING and OVERRIDES exports", () => {
  assert.deepEqual(M.OVERRIDES, PICKS);
  assert.deepEqual(M.PICK_CHANCE, PICK_P);
  assert.deepEqual(M.PICK_RATING, PICK_RATING);
  for (const p of PICKS) assert.ok(M.isOverride(p), p);
  for (const x of ["d", "Safe D", "", null, undefined, "constructor", 1]) assert.equal(M.isOverride(x), false, String(x));
  assert.equal(M.ESTIMATE_SD, 1.5);
});

test("normalInv: known quantiles and inverse of the CDF", () => {
  near(M.normalInv(0.5), 0, 1e-12);
  near(M.normalInv(0.975), 1.959963984540054, 1e-8);
  near(M.normalInv(0.85), 1.0364333894937898, 1e-8);
  near(M.normalInv(0.68), 0.4676987991145082, 1e-8);
  near(M.normalInv(0.01), -2.3263478740408408, 1e-8);
  near(M.normalInv(0.32), -M.normalInv(0.68), 1e-9);
  assert.equal(M.normalInv(0), -Infinity);
  assert.equal(M.normalInv(1), Infinity);
});

if (baselines) {
  test("each of the 7 picks: pD, rating, pickMargin, margin kept, EV tally and evByRating", () => {
    const base = run(EMPTY, scen({ base: "2024" }));
    for (const code of ["PA", "CA", "NE-2"]) {
      const b = base.units.find((u) => u.code === code);
      const baseSide = b.margin > 0 ? "D" : "R";
      for (const pick of PICKS) {
        const f = run(EMPTY, scen({ base: "2024", overrides: { [code]: pick } }));
        const u = f.units.find((x) => x.code === code);
        assert.equal(u.override, pick, `${code} ${pick}`);
        assert.equal(u.pD, PICK_P[pick], `${code} ${pick} pD`);
        assert.equal(u.rating, PICK_RATING[pick], `${code} ${pick} rating`);
        assert.equal(u.margin, b.margin, `${code} ${pick}: margin stays the model's`);
        assert.equal(u.sd, b.sd);
        if (pick === "D" || pick === "R") assert.equal(u.pickMargin, undefined, `${code} ${pick}: Safe picks have no pickMargin`);
        else if (pick === "T") assert.equal(u.pickMargin, 0);
        else near(u.pickMargin, u.sd * M.normalInv(PICK_P[pick]), 1e-12, `${code} ${pick} pickMargin`);
        if (u.pickMargin !== undefined && pick !== "T") assert.equal(Math.sign(u.pickMargin), PICK_SIDE[pick] === "D" ? 1 : -1);
        // EV tally: the unit's votes move from its base side to the pick's side.
        const want = { ...base.ev };
        want[baseSide] -= u.ev;
        want[PICK_SIDE[pick]] += u.ev;
        assert.deepEqual(f.ev, want, `${code} ${pick} ev`);
        // evByRating: the unit's votes move to the picked rating.
        const wantR = { ...base.evByRating };
        wantR[b.rating] -= u.ev;
        wantR[PICK_RATING[pick]] += u.ev;
        assert.deepEqual(f.evByRating, wantR, `${code} ${pick} evByRating`);
        assert.equal(Object.values(f.evByRating).reduce((x, y) => x + y, 0), 538);
        // Other units untouched.
        for (const x of f.units) if (x.code !== code) assert.deepEqual(x, base.units.find((y) => y.code === x.code));
      }
    }
  });

  test("a pick's simulated chance matches PICK_CHANCE (10k sims, everything else Safe R)", () => {
    const n = 10_000;
    for (const [code, pick] of [["PA", "LeanD"], ["PA", "T"], ["PA", "LikelyR"], ["TX", "LikelyD"], ["NE-2", "LeanR"], ["CA", "LeanR"]]) {
      const ov = Object.fromEntries(UNITS.map((u) => [u.code, "R"]));
      ov[code] = pick;
      for (const base of ["polls", "2024"]) {
        const f = M.forecast(pollsFile ?? EMPTY, baselines, scen({ base, overrides: ov, matchupKey: M.defaultScenario(pollsFile ?? EMPTY, ASOF).matchupKey }), ASOF, { sims: n, seed: 99 });
        const ev = UNIT_BY_CODE[code].ev;
        const p = f.sims.histogram[ev];
        near(f.sims.histogram[0] + p, 1, 1e-12, "only 0 or the unit's votes");
        const se = Math.sqrt((PICK_P[pick] * (1 - PICK_P[pick])) / n);
        near(p, PICK_P[pick], 4 * se, `${code} ${pick} (${base}) simulated chance`);
      }
    }
  });

  test("picks keep national errors correlated: two LeanD picks win together more often than independently", () => {
    const ov = Object.fromEntries(UNITS.map((u) => [u.code, "R"]));
    ov.PA = "LeanD";
    ov.MI = "LeanD";
    const f = run(EMPTY, scen({ base: "2024", overrides: ov }), { sims: 10_000 });
    const both = f.sims.histogram[19 + 15];
    assert.ok(both > 0.68 * 0.68 + 0.05, `P(both) ${both}`);
  });

  test("Safe picks stay fixed in the simulation; picks keep determinism with the seed", () => {
    const ov = { ...Object.fromEntries(UNITS.map((u) => [u.code, "D"])), PA: "LeanR" };
    const f = run(EMPTY, scen({ overrides: ov }));
    assert.equal(f.sims.histogram[538] + f.sims.histogram[538 - 19], 1);
    const s = scen({ overrides: { PA: "LeanD", GA: "LikelyR", AZ: "T", MI: "D" } });
    assert.deepEqual(run(pollsFile ?? EMPTY, s).sims, run(pollsFile ?? EMPTY, s).sims);
  });

  test("tipping point orders picks by strength: Safe, then Likely/Lean at their pickMargin, Tossup at 0", () => {
    const byEv = [...UNITS].sort((a, b) => b.ev - a.ev);
    const cross = {};
    let d = 0;
    for (const u of byEv) {
      if (u.code === "NM") continue;
      if (d + u.ev <= 265) { cross[u.code] = "D"; d += u.ev; } else cross[u.code] = "R";
    }
    // NM (5) decides: a Lean or Likely pick crosses 270 for its side and is the tipping point.
    for (const [pick, ev, side] of [["LeanD", { D: 270, R: 268, T: 0 }, "D"], ["LikelyD", { D: 270, R: 268, T: 0 }, "D"], ["LeanR", { D: 265, R: 273, T: 0 }, "R"], ["LikelyR", { D: 265, R: 273, T: 0 }, "R"]]) {
      const f = run(EMPTY, scen({ overrides: { ...cross, NM: pick } }));
      assert.deepEqual(f.ev, ev, pick);
      assert.equal(f.tippingPoint, "NM", `${pick} (${side})`);
    }
    assert.equal(run(EMPTY, scen({ overrides: { ...cross, NM: "T" } })).tippingPoint, null, "a Tossup pick crossing 270");
    // Order among non-Safe picks: with D at 250 Safe, a LikelyD unit ranks before a LeanD unit.
    const safe = {};
    let s = 0;
    const rest = [];
    for (const u of byEv) {
      if (u.code === "OH" || u.code === "GA") continue; // 17 and 16
      if (s + u.ev <= 250) { safe[u.code] = "D"; s += u.ev; } else { safe[u.code] = "R"; rest.push(u.code); }
    }
    const need = 270 - s; // OH LikelyD (17) then GA LeanD (16)
    assert.ok(need > 0 && need <= 17 + 16, `need ${need}`);
    const g = run(EMPTY, scen({ overrides: { ...safe, OH: "LikelyD", GA: "LeanD" } }));
    assert.equal(g.ev.D, s + 33);
    assert.equal(g.tippingPoint, need <= 17 ? "OH" : "GA");
    const h = run(EMPTY, scen({ overrides: { ...safe, OH: "LeanD", GA: "LikelyD" } }));
    assert.equal(h.tippingPoint, need <= 16 ? "GA" : "OH");
  });

  test("tipping point checker with mixed picks on real scenarios", () => {
    for (const s of [scen({ base: "2024", overrides: { PA: "LeanD", MI: "LikelyD", WI: "T", GA: "LeanR", AZ: "LikelyR" } }), scen({ overrides: { NC: "LeanD", PA: "LikelyD", TX: "LeanR" } })]) {
      const f = run(pollsFile ?? EMPTY, s);
      if (f.ev.D === f.ev.R || Math.max(f.ev.D, f.ev.R) < 270) { assert.equal(f.tippingPoint, null); continue; }
      const sign = f.ev.D > f.ev.R ? 1 : -1;
      const key = (u) => (u.override === "D" ? sign * Infinity : u.override === "R" ? -sign * Infinity : sign * (u.pickMargin ?? u.margin));
      const order = f.units.map((u, i) => ({ u, i, k: key(u) })).sort((a, b) => b.k - a.k || a.i - b.i).map((x) => x.u);
      let cum = 0, want = null;
      for (const u of order) { cum += u.ev; if (cum >= 270) { want = u.override === "T" ? null : u.code; break; } }
      assert.equal(f.tippingPoint, want);
    }
  });
}

test("URL: all 7 picks round-trip in unit order; old links and any case still decode", () => {
  const ov = { PA: "LeanD", GA: "R", "ME-2": "T", "NE-2": "LikelyR", AZ: "LikelyD", MI: "D", WI: "LeanR" };
  const s = scen({ overrides: ov });
  const q = M.encodeScenario(s, EMPTY, ASOF);
  assert.equal(q, "o=AZ:LikelyD,GA:R,MI:D,PA:LeanD,WI:LeanR,ME-2:T,NE-2:LikelyR");
  assert.deepEqual(M.decodeScenario(q, EMPTY, ASOF), s);
  // Old links (D/R/T, any case) still work.
  assert.deepEqual(M.decodeScenario("o=PA:D,ga:t", EMPTY, ASOF).overrides, { PA: "D", GA: "T" });
  assert.deepEqual(M.decodeScenario("o=pa:r,GA:T,me-2:d", EMPTY, ASOF).overrides, { PA: "R", GA: "T", "ME-2": "D" });
  // New values in any case; unknown values and units are ignored.
  assert.deepEqual(M.decodeScenario("o=pa:leand,GA:LIKELYR,mi:LikelyD,wi:Leanr,AZ:Tossup,NV:constructor,XX:LeanD,TX:", EMPTY, ASOF).overrides, { PA: "LeanD", GA: "LikelyR", MI: "LikelyD", WI: "LeanR" });
  assert.equal(M.encodeScenario(scen({ overrides: { PA: "Bogus", GA: "LeanR" } }), EMPTY, ASOF), "o=GA:LeanR");
  // Round trip through decode of a mixed-case link gives the canonical strings.
  assert.equal(M.encodeScenario(M.decodeScenario("o=pa:LEAND,ga:likelyr", EMPTY, ASOF), EMPTY, ASOF), "o=GA:LikelyR,PA:LeanD");
});

// ---------------------------------------------------------------------------
// Opponents: candidates per party, pairing keys, estimated matchups
// ---------------------------------------------------------------------------
// Synthetic file: R1..R3 and D1..D3 polled in a 6-cycle, R4 vs D4 polled alone (a separate component),
// a three-way R1|D1|I1 and a three-way-only Democrat D5.
const C = (short, party) => ({ name: `Cand ${short}`, short, party });
const hpoll = (r, d, margin, o = {}) => {
  const end = daysAgo(o.age ?? 0);
  return {
    id: `h${++seq}`, pollster: o.pollster ?? `HP ${seq}`, url: null, start: end, end, sample: o.sample ?? 1000, population: "LV",
    results: [{ name: r.name, party: "R", pct: 50 - margin / 2 }, { name: d.name, party: "D", pct: 50 + margin / 2 }, ...(o.i ? [{ name: o.i.name, party: "I", pct: 5 }] : [])],
    undecided: null,
  };
};
const hm = (r, d, margins, o = {}) => ({
  key: o.i ? `${r.short}|${d.short}|${o.i.short}` : `${r.short}|${d.short}`,
  label: `${r.name} vs. ${d.name}`,
  candidates: [r, d, ...(o.i ? [o.i] : [])],
  national: margins.map((m, k) => hpoll(r, d, m, { ...o, pollster: o.pollster ? `${o.pollster} ${k}` : undefined })),
  states: {},
});
const TRUTH = { mu: 1, a: { D1: 3, D2: -2, D3: 0.5, D4: 1 }, b: { R1: 1, R2: -1.5, R3: 2, R4: 0 } };
const CYCLE = [["R1", "D1"], ["R1", "D2"], ["R2", "D2"], ["R2", "D3"], ["R3", "D3"], ["R3", "D1"]];
const truthMargin = (r, d) => TRUTH.mu + TRUTH.a[d] - TRUTH.b[r];
const synth = (pollsPer = 3, sample = 1000) => {
  const R = Object.fromEntries(["R1", "R2", "R3", "R4"].map((s) => [s, C(s, "R")]));
  const D = Object.fromEntries(["D1", "D2", "D3", "D4", "D5"].map((s) => [s, C(s, "D")]));
  const I1 = C("I1", "I");
  const matchups = [
    ...CYCLE.map(([r, d], k) => hm(R[r], D[d], Array.from({ length: pollsPer + (k % 2) }, () => truthMargin(r, d)), { sample })),
    hm(R.R4, D.D4, [truthMargin("R4", "D4")]),
    hm(R.R1, D.D1, [4], { i: I1 }),
    hm(R.R2, D.D5, [2], { i: I1 }),
  ];
  return { ...EMPTY, matchups };
};

/** Independent ridge solver (coordinate descent to convergence) for the estimate fit. */
function ridgeByIteration(file, lambda = 0.5) {
  const rows = [];
  for (const m of file.matchups) {
    if (m.candidates.length !== 2) continue;
    const avg = M.average(m.national, m, ASOF);
    if (avg.margin == null || !(avg.weightSum > 0)) continue;
    rows.push({ r: m.candidates.find((c) => c.party === "R").short, d: m.candidates.find((c) => c.party === "D").short, y: avg.margin, w: avg.weightSum });
  }
  let mu = 0;
  const a = {}, b = {};
  for (const x of rows) { a[x.d] = 0; b[x.r] = 0; }
  for (let it = 0; it < 200_000; it++) {
    let delta = 0;
    const set = (obj, k, v) => { delta = Math.max(delta, Math.abs(obj[k] - v)); obj[k] = v; };
    let num = 0, den = 0;
    for (const x of rows) { num += x.w * (x.y - a[x.d] + b[x.r]); den += x.w; }
    const muNew = num / den;
    delta = Math.max(delta, Math.abs(mu - muNew));
    mu = muNew;
    for (const d of Object.keys(a)) {
      let n2 = 0, d2 = lambda;
      for (const x of rows) if (x.d === d) { n2 += x.w * (x.y - mu + b[x.r]); d2 += x.w; }
      set(a, d, n2 / d2);
    }
    for (const r of Object.keys(b)) {
      let n2 = 0, d2 = lambda;
      for (const x of rows) if (x.r === r) { n2 += x.w * (mu + a[x.d] - x.y); d2 += x.w; }
      set(b, r, n2 / d2);
    }
    if (delta < 1e-14) break;
  }
  return { mu, a, b };
}

test("pairingKey: R, D, I short names joined by |", () => {
  assert.equal(M.pairingKey("Vance", "Newsom"), "Vance|Newsom");
  assert.equal(M.pairingKey("Vance", "Newsom", "Rodgers"), "Vance|Newsom|Rodgers");
  assert.equal(M.pairingKey("Trump Jr.", "Ocasio-Cortez", null), "Trump Jr.|Ocasio-Cortez");
  assert.equal(M.pairingKey("Vance", "Newsom", ""), "Vance|Newsom");
});

test("candidatesByParty: R/D from two- and three-way matchups, I only from three-way, ordered by national polls", () => {
  const file = synth(3);
  const c = M.candidatesByParty(file, ASOF);
  // Poll counts: cycle matchups have 3 or 4 polls (k odd gets 4).
  const count = (short) => file.matchups.filter((m) => m.candidates.some((x) => x.short === short)).reduce((s, m) => s + m.national.length, 0);
  for (const party of ["R", "D", "I"]) {
    for (const x of c[party]) assert.equal(x.polls, count(x.short), `${party} ${x.short}`);
    for (let k = 1; k < c[party].length; k++) assert.ok(c[party][k - 1].polls >= c[party][k].polls, `${party} order`);
  }
  assert.deepEqual(new Set(c.R.map((x) => x.short)), new Set(["R1", "R2", "R3", "R4"]));
  assert.deepEqual(new Set(c.D.map((x) => x.short)), new Set(["D1", "D2", "D3", "D4", "D5"]));
  assert.deepEqual(c.I.map((x) => x.short), ["I1"]);
  assert.equal(c.R[0].short, "R1"); // 3 + 4 + 1 polls
  assert.equal(c.R[c.R.length - 1].short, "R4");
  assert.deepEqual(Object.keys(c.R[0]).sort(), ["name", "party", "polls", "short"]);
  assert.equal(c.R[0].name, "Cand R1");
  // Ties by name; old polls (past 730 days) do not count toward the order.
  const tie = { ...EMPTY, matchups: [hm(C("Zed", "R"), C("Bo", "D"), [1, 1]), hm(C("Al", "R"), C("Bo", "D"), [1, 1])] };
  assert.deepEqual(M.candidatesByParty(tie, ASOF).R.map((x) => x.short), ["Al", "Zed"]);
  const old = { ...EMPTY, matchups: [hm(C("Old", "R"), C("Bo", "D"), [1, 1, 1], { age: 800 }), hm(C("New", "R"), C("Bo", "D"), [1])] };
  assert.deepEqual(M.candidatesByParty(old, ASOF).R.map((x) => [x.short, x.polls]), [["New", 1], ["Old", 0]]);
  assert.deepEqual(M.candidatesByParty(EMPTY, ASOF), { R: [], D: [], I: [] });
  if (pollsFile) {
    const real = M.candidatesByParty(pollsFile, ASOF);
    for (const party of ["R", "D", "I"]) for (let k = 1; k < real[party].length; k++) assert.ok(real[party][k - 1].polls >= real[party][k].polls);
    const shorts = new Set(pollsFile.matchups.flatMap((m) => m.candidates.map((x) => x.short)));
    for (const party of ["R", "D", "I"]) for (const x of real[party]) assert.ok(shorts.has(x.short), x.short);
    const threeWayI = new Set(pollsFile.matchups.filter((m) => m.candidates.length === 3).flatMap((m) => m.candidates.filter((x) => x.party === "I").map((x) => x.short)));
    assert.deepEqual(new Set(real.I.map((x) => x.short)), threeWayI);
    console.log(`      R: ${real.R.map((x) => `${x.short} ${x.polls}`).join(", ")}`);
    console.log(`      D: ${real.D.map((x) => `${x.short} ${x.polls}`).join(", ")}`);
    console.log(`      I: ${real.I.map((x) => `${x.short} ${x.polls}`).join(", ")}`);
  }
});

test("estimateMargin: exact ridge solution of y ~ mu + a_D - b_R, weighted by weightSum", () => {
  const file = synth(3);
  const ref = ridgeByIteration(file);
  for (const r of ["R1", "R2", "R3"]) {
    for (const d of ["D1", "D2", "D3"]) {
      const e = M.estimateMargin(file, r, d, ASOF);
      assert.ok(e, `${r}|${d}`);
      near(e.margin, ref.mu + ref.a[d] - ref.b[r], 1e-9, `${r}|${d}`);
    }
  }
  // basis: polled two-way keys that include either candidate; polls: their national polls.
  const e = M.estimateMargin(file, "R1", "D3", ASOF);
  assert.deepEqual(e.basis, ["R1|D1", "R1|D2", "R2|D3", "R3|D3"]);
  assert.equal(e.polls, file.matchups.filter((m) => e.basis.includes(m.key)).reduce((s, m) => s + m.national.length, 0));
});

test("estimateMargin recovers mu + a_D - b_R on additive data", () => {
  // Constant margins: a = b = 0 is the exact ridge solution, so every pairing gets that margin exactly.
  const flat = { ...EMPTY, matchups: CYCLE.map(([r, d]) => hm(C(r, "R"), C(d, "D"), [2.5, 2.5])) };
  for (const [r, d] of [["R1", "D3"], ["R2", "D1"], ["R3", "D2"], ["R1", "D1"]]) near(M.estimateMargin(flat, r, d, ASOF).margin, 2.5, 1e-9, `${r}|${d}`);
  // Additive margins with heavy weights: the ridge shrinkage vanishes and unpolled pairings get mu + a - b.
  const heavy = synth(80, 3000);
  for (const [r, d] of [["R1", "D3"], ["R2", "D1"], ["R3", "D2"], ["R1", "D1"], ["R2", "D2"]]) {
    near(M.estimateMargin(heavy, r, d, ASOF).margin, truthMargin(r, d), 0.02, `${r}|${d}`);
  }
  // With light weights the ridge shrinks the candidate effects toward 0, but the order is kept.
  const light = synth(1, 100);
  const m = (r, d) => M.estimateMargin(light, r, d, ASOF).margin;
  assert.ok(m("R2", "D1") > m("R1", "D3") && m("R1", "D3") > m("R3", "D2"));
});

test("estimateMargin is null across disconnected components and for unknown or three-way-only candidates", () => {
  const file = synth(3);
  assert.ok(M.estimateMargin(file, "R4", "D4", ASOF), "R4 vs D4 is polled: its own component");
  for (const [r, d] of [["R4", "D1"], ["R1", "D4"], ["R2", "D5"], ["Nobody", "D1"], ["R1", "Nobody"], ["D1", "R1"]]) {
    assert.equal(M.estimateMargin(file, r, d, ASOF), null, `${r}|${d}`);
  }
  assert.equal(M.estimateMargin(EMPTY, "R1", "D1", ASOF), null);
  // Polls past the cutoff do not link candidates.
  const stale = { ...EMPTY, matchups: [hm(C("A", "R"), C("X", "D"), [1]), hm(C("B", "R"), C("X", "D"), [1], { age: 800 }), hm(C("B", "R"), C("Y", "D"), [1])] };
  assert.equal(M.estimateMargin(stale, "A", "Y", ASOF), null);
  assert.ok(M.estimateMargin({ ...stale, matchups: stale.matchups.map((m, k) => (k === 1 ? hm(C("B", "R"), C("X", "D"), [1]) : m)) }, "A", "Y", ASOF));
});

test("resolveMatchup: polled, estimated, three-way and bogus keys", () => {
  const file = synth(3);
  // Polled keys return the file's own matchup (two-way and three-way).
  for (const key of ["R1|D1", "R3|D3", "R1|D1|I1", "R4|D4"]) assert.equal(M.resolveMatchup(file, key, ASOF), file.matchups.find((m) => m.key === key));
  // An unpolled two-way pairing in one component: a synthetic matchup with an estimate.
  const est = M.resolveMatchup(file, "R2|D1", ASOF);
  assert.deepEqual(est, {
    key: "R2|D1",
    label: "Cand R2 vs. Cand D1",
    candidates: [{ name: "Cand R2", short: "R2", party: "R" }, { name: "Cand D1", short: "D1", party: "D" }],
    national: [],
    states: {},
    estimate: M.estimateMargin(file, "R2", "D1", ASOF),
  });
  assert.equal(est.key, M.pairingKey("R2", "D1"));
  // Not resolvable.
  for (const key of ["", "R4|D1", "R2|D5", "R1|D2|I1", "R2|D1|I1", "Nobody|Else", "D1|R2", "R1", "R1|D1|I1|X"]) {
    assert.equal(M.resolveMatchup(file, key, ASOF), null, key);
  }
  assert.equal(M.resolveMatchup(EMPTY, "R1|D1", ASOF), null);
});

if (baselines) {
  test("forecast with an estimated matchup: estimate as the national mean, extra national sd, URL round trip", () => {
    const file = synth(3);
    const key = "R2|D1";
    const e = M.estimateMargin(file, key.split("|")[0], key.split("|")[1], ASOF);
    const s = { ...M.defaultScenario(file, ASOF), matchupKey: key, nationalShift: 1.5 };
    const f = M.forecast(file, baselines, s, ASOF, { sims: 2000 });
    assert.equal(f.matchup.key, key);
    assert.deepEqual(f.matchup.estimate, e);
    assert.equal(f.national.margin, null);
    assert.equal(f.national.polls, 0);
    near(f.nationalMargin, e.margin + 1.5, 1e-12, "national mean");
    const unc = M.uncertainty(f.daysToElection);
    const nat2 = unc.national ** 2 + 1.5 ** 2;
    for (const u of f.units) {
      near(u.sd, Math.sqrt(nat2 + unc.region ** 2 + unc.state ** 2 + (UNIT_BY_CODE[u.code].district ? unc.district ** 2 : 0)), 1e-12, `${u.code} sd`);
      near(u.margin, baselines[2024].units[u.code] + (f.nationalMargin - baselines[2024].national), 1e-9, `${u.code} margin`);
    }
    assert.equal(f.nationalBlend.fitShare, 1);
    assert.equal(f.nationalBlend.extraSd, 1.5);
    // A polled two-way matchup gets ESTIMATE_SD scaled by its fit share k / (W + k); a three-way matchup and a
    // past-result base (which does not use polls or the estimate) get none.
    const polled = M.forecast(file, baselines, { ...s, matchupKey: "R1|D1" }, ASOF, { sims: 500 });
    const W = M.average(file.matchups[0].national, file.matchups[0], ASOF).weightSum;
    near(polled.nationalBlend.fitShare, 0.5 / (W + 0.5), 1e-12, "polled fit share");
    near(polled.units.find((u) => u.code === "PA").sd, Math.sqrt(unc.national ** 2 + (1.5 * 0.5 / (W + 0.5)) ** 2 + unc.region ** 2 + unc.state ** 2), 1e-12, "polled sd");
    const three = M.forecast(file, baselines, { ...s, matchupKey: "R1|D1|I1" }, ASOF, { sims: 500 });
    const past = M.forecast(file, baselines, { ...s, base: "2024" }, ASOF, { sims: 500 });
    assert.equal(three.nationalBlend.fitMargin, null);
    assert.equal(past.nationalBlend, undefined);
    for (const g of [three, past]) {
      const pa = g.units.find((u) => u.code === "PA");
      near(pa.sd, Math.sqrt(unc.national ** 2 + unc.region ** 2 + unc.state ** 2), 1e-12, "no extra sd");
    }
    near(past.nationalMargin, baselines[2024].national + 1.5, 1e-12);
    // Wider national error spreads the EV distribution (same seed, same mean).
    const withPicks = { ...s, nationalShift: 0 };
    const wide = M.forecast(file, baselines, withPicks, ASOF, { sims: 5000, seed: 3 });
    assert.ok(wide.sims.p90D - wide.sims.p10D > 0);
    // Picks on an estimated matchup use the wider sd.
    const pk = M.forecast(file, baselines, { ...s, overrides: { PA: "LeanD" } }, ASOF, { sims: 500 });
    const pa = pk.units.find((u) => u.code === "PA");
    near(pa.pickMargin, pa.sd * M.normalInv(0.68), 1e-12);
    // URL: the estimated key round-trips; an unresolvable key falls back to the default.
    const q = M.encodeScenario(s, file, ASOF);
    assert.equal(q, "m=R2%7CD1&s=1.5");
    assert.deepEqual(M.decodeScenario(q, file, ASOF), s);
    assert.equal(M.decodeScenario("m=R4%7CD1", file, ASOF).matchupKey, M.defaultScenario(file, ASOF).matchupKey);
    assert.equal(M.decodeScenario("m=R1%7CD2%7CI1", file, ASOF).matchupKey, M.defaultScenario(file, ASOF).matchupKey);
    // forecast with an unresolvable key uses the default matchup.
    assert.equal(M.forecast(file, baselines, { ...s, matchupKey: "R4|D1" }, ASOF, { sims: 100 }).matchup.key, M.defaultMatchup(file, ASOF).key);
  });
}

test("estimateMargin reports each candidate's own polls and weight", () => {
  const file = synth(3);
  const e = M.estimateMargin(file, "R1", "D3", ASOF);
  const W = (key) => { const m = file.matchups.find((x) => x.key === key); return M.average(m.national, m, ASOF).weightSum; };
  const N = (key) => file.matchups.find((x) => x.key === key).national.length;
  assert.equal(e.rPolls, N("R1|D1") + N("R1|D2"));
  assert.equal(e.dPolls, N("R2|D3") + N("R3|D3"));
  near(e.rWeight, W("R1|D1") + W("R1|D2"), 1e-12);
  near(e.dWeight, W("R2|D3") + W("R3|D3"), 1e-12);
  assert.equal(e.stale, undefined);
});

if (baselines) {
  test("a polled two-way matchup's national mean is shrunk toward the fit: (W * avg + 0.5 * fit) / (W + 0.5)", () => {
    // R1 and D1 are well polled elsewhere; the R1|D1 pairing rests on one poll far from the fit, nearly stale.
    const file = synth(3);
    const R1 = C("R1", "R"), D9 = C("D9", "D");
    file.matchups.push(hm(R1, D9, [-12], { age: 700 })); // D9: one 700-day-old poll (weight ~0.017)
    const scen0 = M.defaultScenario(file, ASOF);
    const thin = M.forecast(file, baselines, { ...scen0, matchupKey: "R1|D9" }, ASOF, { sims: 500 });
    const avg = M.average(file.matchups.find((m) => m.key === "R1|D9").national, file.matchups.find((m) => m.key === "R1|D9"), ASOF);
    const fit = M.estimateMargin(file, "R1", "D9", ASOF).margin;
    assert.ok(avg.weightSum > 0 && avg.weightSum < 0.05, `W ${avg.weightSum}`);
    near(thin.nationalMargin, (avg.weightSum * avg.margin + 0.5 * fit) / (avg.weightSum + 0.5), 1e-9, "shrunk mean");
    near(thin.nationalBlend.pollMargin, avg.margin, 1e-12);
    near(thin.nationalBlend.fitMargin, fit, 1e-12);
    assert.ok(Math.abs(thin.nationalMargin - fit) < 0.5 && Math.abs(thin.nationalMargin - avg.margin) > 5, "thin polling follows the fit");
    // Swapping only the Republican moves the race by about the fit's R difference, not by the stale poll.
    const other = M.forecast(file, baselines, { ...scen0, matchupKey: "R2|D9" }, ASOF, { sims: 500 });
    assert.ok(other.matchup.estimate, "R2|D9 is estimated");
    const fitGap = M.estimateMargin(file, "R2", "D9", ASOF).margin - fit;
    assert.ok(Math.abs(other.nationalMargin - thin.nationalMargin - fitGap) < 0.5, `gap ${other.nationalMargin - thin.nationalMargin} vs fit ${fitGap}`);
    // A well-polled pairing barely moves.
    const heavy = synth(80, 3000);
    const hf = M.forecast(heavy, baselines, { ...scen0, matchupKey: "R1|D2" }, ASOF, { sims: 200 });
    const hm2 = heavy.matchups.find((m) => m.key === "R1|D2");
    const ha = M.average(hm2.national, hm2, ASOF);
    assert.ok(hf.nationalBlend.fitShare < 0.01, `fit share ${hf.nationalBlend.fitShare}`);
    near(hf.nationalMargin, ha.margin, 0.01, "well-polled mean stays at its average");
  });

  test("a polled pairing whose national polls are all past the cutoff is estimated (stale) or unavailable", () => {
    const A = C("A", "R"), B = C("B", "R"), X = C("X", "D"), Y = C("Y", "D"), Z = C("Z", "D"), I = C("I", "I");
    const file = { ...EMPTY, matchups: [
      hm(A, X, [2, 3]), hm(B, X, [1, 0]), hm(B, Y, [4]),
      hm(A, Y, [-9], { age: 800 }),          // stale, but A and Y are still linked through X and B
      hm(A, Z, [5], { age: 800 }),           // stale, and Z has no other polls
      hm(A, X, [1], { i: I, age: 800 }),     // stale three-way
    ] };
    const s = M.resolveMatchup(file, "A|Y", ASOF);
    const e = M.estimateMargin(file, "A", "Y", ASOF);
    assert.ok(s && s.estimate && s.estimate.stale === true, "A|Y estimated");
    assert.deepEqual(s.estimate, { ...e, stale: true });
    assert.equal(s.national, file.matchups[3].national, "old polls kept for display");
    assert.equal(M.resolveMatchup(file, "A|Z", ASOF), null, "A|Z unavailable");
    assert.equal(M.resolveMatchup(file, "A|X|I", ASOF), null, "stale three-way unavailable");
    assert.equal(M.decodeScenario("m=A%7CZ", file, ASOF).matchupKey, M.defaultScenario(file, ASOF).matchupKey);
    assert.equal(M.decodeScenario("m=A%7CY", file, ASOF).matchupKey, "A|Y");
    const f = M.forecast(file, baselines, { ...M.defaultScenario(file, ASOF), matchupKey: "A|Y" }, ASOF, { sims: 500 });
    near(f.nationalMargin, e.margin, 1e-12, "stale pairing uses the estimate, not the 2024 result");
    assert.equal(f.nationalBlend.fitShare, 1);
    assert.equal(f.nationalBlend.extraSd, 1.5);
    assert.equal(f.national.polls, 0);
    // An unavailable key falls back to the default matchup, never to the 2024 baseline for the stale pairing.
    const g = M.forecast(file, baselines, { ...M.defaultScenario(file, ASOF), matchupKey: "A|Z" }, ASOF, { sims: 100 });
    assert.equal(g.matchup.key, M.defaultMatchup(file, ASOF).key);
  });
}

if (pollsFile) {
  test("real polls-2028.json: estimated pairings resolve within a linked component, null across components", () => {
    const cands = M.candidatesByParty(pollsFile, ASOF);
    // Components of the polled two-way graph, built independently here.
    const usable = pollsFile.matchups.filter((m) => m.candidates.length === 2 && M.average(m.national, m, ASOF).margin != null);
    const adj = new Map();
    const link = (x, y) => { adj.set(x, [...(adj.get(x) ?? []), y]); adj.set(y, [...(adj.get(y) ?? []), x]); };
    for (const m of usable) link(`R:${m.candidates.find((c) => c.party === "R").short}`, `D:${m.candidates.find((c) => c.party === "D").short}`);
    const comp = new Map();
    for (const start of adj.keys()) {
      if (comp.has(start)) continue;
      const stack = [start];
      comp.set(start, start);
      while (stack.length) for (const y of adj.get(stack.pop())) if (!comp.has(y)) { comp.set(y, start); stack.push(y); }
    }
    let estimated = 0, unavailable = 0;
    for (const r of cands.R) {
      for (const d of cands.D) {
        const key = M.pairingKey(r.short, d.short);
        const m = M.resolveMatchup(pollsFile, key, ASOF);
        const polled = pollsFile.matchups.find((x) => x.key === key);
        const linked = comp.has(`R:${r.short}`) && comp.get(`R:${r.short}`) === comp.get(`D:${d.short}`);
        if (polled && M.average(polled.national, polled, ASOF).margin != null) assert.equal(m, polled, key);
        else if (polled) assert.ok(m === null || m.estimate?.stale, key);
        else if (linked) {
          assert.ok(m && m.estimate && Number.isFinite(m.estimate.margin), key);
          assert.ok(m.estimate.basis.length > 0 && m.estimate.polls > 0, key);
          estimated++;
        } else {
          assert.equal(m, null, key);
          unavailable++;
        }
      }
    }
    // Named examples. Rubio and Whitmer are linked (Rubio|Newsom, Vance|Newsom, Vance|Whitmer), as are DeSantis and
    // Shapiro (DeSantis|Newsom, Vance|Newsom, Vance|Shapiro). Trump Jr.'s only polled matchup is against Hunter Biden,
    // a component of its own, so Trump Jr. against anyone else (and Biden against anyone else) is unavailable.
    for (const key of ["Rubio|Whitmer", "DeSantis|Shapiro", "Trump Jr.|Newsom", "Vance|Biden"]) {
      const [r, d] = key.split("|");
      const linked = comp.has(`R:${r}`) && comp.get(`R:${r}`) === comp.get(`D:${d}`);
      const m = M.resolveMatchup(pollsFile, key, ASOF);
      assert.equal(!!m, linked, key);
      console.log(`      ${key}: ${m ? `estimated ${m.estimate.margin.toFixed(2)} from ${m.estimate.basis.length} matchups (${m.estimate.polls} polls)` : "unavailable (different component of the polled-pair graph)"}`);
    }
    console.log(`      ${estimated} estimated two-way pairings, ${unavailable} unavailable`);
    assert.ok(estimated > 0);
  });
}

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

// ---------------------------------------------------------------------------
// Detail output (forecast(..., { detail: true })) and the #/2028/ev, #/2028/odds helpers (src/lib/f2028-odds/analysis.ts)
// ---------------------------------------------------------------------------
const A = await import("../src/lib/f2028-odds/analysis.ts");

if (baselines) {
  const DETAIL_SCENS = [
    ["default (2024 base)", scen({ base: "2024" })],
    ["shifted, 2020 base", scen({ base: "2020", nationalShift: -2.5, regionShift: { Midwest: 3 } })],
    ["picks of every kind", scen({ base: "2024", nationalShift: 1, overrides: { PA: "T", GA: "LeanR", MI: "LikelyD", CA: "R", TX: "D", "NE-2": "LeanD" } })],
    ["tie-heavy (Tossup picks)", scen({ base: "2024", overrides: { PA: "T", GA: "T", AZ: "T", WI: "T", MI: "T", NV: "T", NC: "T" } })],
  ];

  test("detail: the plain forecast is identical with and without detail (same seed)", () => {
    for (const [name, s] of DETAIL_SCENS) {
      const plain = run(EMPTY, s);
      const det = run(EMPTY, s, { detail: true });
      const { detail, ...rest } = det;
      assert.ok(detail, name);
      assert.deepEqual(rest, plain, name);
    }
  });

  test("detail: per-simulation tallies agree with the histogram, win shares and tie share", () => {
    for (const [name, s] of DETAIL_SCENS) {
      const f = run(EMPTY, s, { detail: true });
      const d = f.detail;
      assert.equal(d.n, f.sims.n);
      assert.deepEqual(d.units, f.units.map((u) => u.code));
      assert.equal(d.ev.length, d.n);
      assert.equal(d.carried.length, d.n * d.units.length);
      const hist = new Array(TOTAL_EV + 1).fill(0);
      let dWin = 0, ties = 0, noTip = 0;
      for (let i = 0; i < d.n; i++) {
        hist[d.ev[i]]++;
        if (d.ev[i] >= EV_TO_WIN) dWin++;
        if (d.ev[i] === 269) ties++;
        if (d.tipping[i] < 0) noTip++;
        // EV is the sum of the carried units.
        let ev = 0;
        for (let k = 0; k < d.units.length; k++) if (d.carried[i * d.units.length + k]) ev += f.units[k].ev;
        assert.equal(ev, d.ev[i], `${name} sim ${i}`);
      }
      hist.forEach((c, k) => near(c / d.n, f.sims.histogram[k], 1e-12, `${name} hist ${k}`));
      near(dWin / d.n, f.sims.pDwin, 1e-12, name);
      near(ties / d.n, f.sims.pTie, 1e-12, name);
      assert.equal(noTip, ties, `${name}: only ties lack a tipping point`);
      const tipSum = Object.values(d.summary.tipping).reduce((a, b) => a + b, 0);
      near(tipSum, 1 - f.sims.pTie, 1e-9, name);
      f.units.forEach((u, k) => {
        let c = 0;
        for (let i = 0; i < d.n; i++) c += d.carried[i * d.units.length + k];
        near(d.summary.simChance[u.code], c / d.n, 1e-12, `${name} ${u.code} simulated chance`);
        if (u.override === "D") assert.equal(c, d.n);
        if (u.override === "R") assert.equal(c, 0);
      });
    }
  });

  test("detail: the tipping point of each simulation is the winner's unit that crosses 270 by simulated order", () => {
    const [, s] = DETAIL_SCENS[2];
    const f = run(EMPTY, s, { sims: 300, detail: true });
    const d = f.detail;
    const n = d.units.length;
    for (let i = 0; i < d.n; i++) {
      const t = d.tipping[i];
      if (d.ev[i] === 269) continue;
      const dWon = d.ev[i] >= EV_TO_WIN;
      assert.ok(t >= 0);
      assert.equal(d.carried[i * n + t], dWon ? 1 : 0, "the winner carries its tipping point");
      // Units the winner carried, with the tipping point's margin as the cut: votes strictly stronger stay below 270, adding it reaches 270.
      const u = f.units[t];
      if (u.override === "D" || u.override === "R") assert.ok(Number.isNaN(d.tippingMargin[i]));
      else assert.ok(dWon ? d.tippingMargin[i] > 0 : d.tippingMargin[i] <= 0);
    }
    // Locked picks: Safe picks never have a margin as tipping point.
    const pDLocked = run(EMPTY, scen({ base: "2024", overrides: Object.fromEntries(UNITS.map((u) => [u.code, "D"])) }), { sims: 50, detail: true });
    assert.ok(Array.from(pDLocked.detail.tippingMargin).every((m) => Number.isNaN(m)));
    assert.equal(pDLocked.detail.summary.pRecount, 0);
  });

  test("detail: summary splits, landslides and popular vote", () => {
    for (const [name, s] of DETAIL_SCENS) {
      const f = run(EMPTY, s, { detail: true });
      const d = f.detail, sm = d.summary;
      let splitD = 0, splitR = 0, popD = 0, landD = 0, landR = 0;
      for (let i = 0; i < d.n; i++) {
        if (d.popular[i] > 0) popD++;
        if (d.ev[i] >= 270 && d.popular[i] < 0) splitD++;
        if (d.ev[i] <= 268 && d.popular[i] > 0) splitR++;
        if (d.ev[i] >= M.LANDSLIDE_EV) landD++;
        if (538 - d.ev[i] >= M.LANDSLIDE_EV) landR++;
      }
      near(sm.pSplitD, splitD / d.n, 1e-12, name);
      near(sm.pSplitR, splitR / d.n, 1e-12, name);
      near(sm.pPopularD, popD / d.n, 1e-12, name);
      near(sm.pLandslideD, landD / d.n, 1e-12, name);
      near(sm.pLandslideR, landR / d.n, 1e-12, name);
      assert.ok(sm.popularP10 <= sm.popularMean && sm.popularMean <= sm.popularP90, name);
      // Default weights: statewide units by EV, districts 0, summing to 1.
      near(Object.values(d.popularWeights).reduce((a, b) => a + b, 0), 1, 1e-9);
      assert.equal(d.popularWeights["ME-2"], 0);
    }
    // With no errors to speak of, the popular vote is the weighted mean of the unit means.
    const f = M.forecast(EMPTY, baselines, scen({ base: "2024" }), new Date("2028-11-07T12:00:00Z"), { sims: 200, seed: 3, detail: { voteWeights: { PA: 1, GA: 1 } } });
    near(f.detail.popularWeights.PA, 0.5, 1e-12);
    near(f.detail.popularWeights.CA, 0, 0);
    const expect = (f.units.find((u) => u.code === "PA").margin + f.units.find((u) => u.code === "GA").margin) / 2;
    near(f.detail.summary.popularMean, expect, 1.5, "popular mean near the weighted unit means");
  });

  test("detail: steps add up to each unit's mean, sd and chance", () => {
    for (const [name, s] of DETAIL_SCENS) {
      const f = run(EMPTY, s, { detail: true });
      for (const u of f.units) {
        const st = f.detail.steps[u.code];
        near(st.mean, u.margin, 1e-9, `${name} ${u.code} mean`);
        near(st.sd, u.sd, 1e-9, `${name} ${u.code} sd`);
        near(st.swingMean, st.baseline + st.nationalSwing + st.regionShift, 1e-9, `${name} ${u.code} swing`);
        const p = st.sdParts;
        near(Math.hypot(p.national, p.region, p.state, p.district), st.sd, 1e-9);
        if (!u.override) near(st.pModel, u.pD, 1e-12, `${name} ${u.code} chance`);
        if (s.base !== "polls") near(st.mean, st.swingMean, 1e-9);
      }
    }
  });

  if (pollsFile) {
    test("detail: steps with state polls (real polls file, Vance|Newsom has a Nevada poll)", () => {
      const s = { ...M.defaultScenario(pollsFile, ASOF), matchupKey: "Vance|Newsom" };
      const f = M.forecast(pollsFile, baselines, s, ASOF, { sims: 500, detail: true });
      const nv = f.detail.steps.NV;
      assert.ok(nv.statePolls, "NV has state polls");
      near(nv.statePolls.blend, nv.statePolls.weightSum / (nv.statePolls.weightSum + 1.5), 1e-12);
      near(nv.statePolls.blended, nv.statePolls.blend * nv.statePolls.shifted + (1 - nv.statePolls.blend) * nv.swingMean, 1e-9);
      near(nv.mean, nv.statePolls.blended, 1e-9);
      for (const u of f.units) near(f.detail.steps[u.code].mean, u.margin, 1e-9, u.code);
    });
  }

  test("analysis: snake order, running totals and tipping rows match the model's tipping point", () => {
    for (const [name, s] of DETAIL_SCENS) {
      const f = run(EMPTY, s);
      const rows = A.snakeOrder(f.units);
      assert.equal(rows.length, 56);
      assert.equal(rows[rows.length - 1].cumD, 538);
      rows.forEach((r, i) => {
        assert.equal(r.rank, i + 1);
        assert.equal(r.cumD + r.cumR - r.unit.ev, 538);
        if (i) assert.ok(A.snakeKey(rows[i - 1].unit) >= A.snakeKey(r.unit), name);
      });
      const t = A.tippingRows(rows);
      if (f.tippingPoint && f.ev.D > f.ev.R) assert.equal(t.D.unit.code, f.tippingPoint, name);
      if (f.tippingPoint && f.ev.R > f.ev.D) assert.equal(t.R.unit.code, f.tippingPoint, name);
    }
  });

  test("analysis: countPaths equals enumerating every combination", () => {
    const sets = [[], [3], [10, 15, 19, 16, 16, 11, 6], [1, 1, 2, 4, 6, 10, 13, 15, 16, 16, 19, 28, 30, 40]];
    for (const evs of sets) {
      for (const baseD of [0, 150, 226, 260, 269, 300]) {
        const c = A.countPaths(baseD, evs);
        let D = 0, R = 0, tie = 0;
        for (let mask = 0; mask < 1 << evs.length; mask++) {
          let d = baseD;
          for (let j = 0; j < evs.length; j++) if (mask & (1 << j)) d += evs[j];
          if (d >= 270) D++;
          else if (d === 269) tie++;
          else R++;
        }
        assert.deepEqual(c, { total: 2 ** evs.length, D, R, tie }, `${evs} base ${baseD}`);
      }
    }
  });

  test("analysis: path setup, likely paths and the path builder", () => {
    const f = run(EMPTY, DETAIL_SCENS[0][1], { detail: true });
    const setup = A.pathSetup(f.units);
    const comp = setup.competitive.reduce((a, u) => a + u.ev, 0);
    assert.equal(setup.safeD + setup.safeR + comp, 538);
    assert.ok(setup.competitive.every((u) => u.pD > 0.05 && u.pD < 0.95));
    const paths = A.likelyPaths(f.detail, setup, 5);
    assert.ok(paths.length > 0 && paths.length <= 5);
    for (let i = 1; i < paths.length; i++) assert.ok(paths[i - 1].share >= paths[i].share);
    // Nothing assigned: every simulation matches and the chance is the overall one.
    const none = A.buildPath(f.detail, setup, {});
    assert.equal(none.matching, f.detail.n);
    near(none.pD, f.sims.pDwin, 1e-12);
    assert.deepEqual(none.counts, A.countPaths(setup.safeD, setup.competitive.map((u) => u.ev)));
    // Everything to the Democrat: clinched when it adds to 270.
    const allD = Object.fromEntries(setup.competitive.map((u) => [u.code, "D"]));
    const r = A.buildPath(f.detail, setup, allD);
    assert.equal(r.evD, setup.safeD + comp);
    assert.equal(r.open, 0);
    assert.equal(r.clinched, r.evD >= 270 ? "D" : setup.safeR >= 270 ? "R" : null);
    // Picks round-trip through the query value.
    const order = setup.competitive.map((u) => u.code);
    const picks = Object.fromEntries(order.slice(0, 3).map((c, i) => [c, i % 2 ? "R" : "D"]));
    assert.deepEqual(A.parsePicks(A.encodePicks(picks, order), new Set(order)), picks);
    assert.deepEqual(A.parsePicks("ZZ:D,PA:x", new Set(order)), {});
  });

  test("analysis: voter power averages 1 over the national vote; recount odds; EV bands", () => {
    const f = run(EMPTY, DETAIL_SCENS[0][1], { detail: true });
    const votes = Object.fromEntries(UNITS.map((u) => [u.code, u.district ? 300000 : u.ev * 250000]));
    const statewide = (c) => !UNIT_BY_CODE[c].district;
    const vpi = A.voterPower(f.detail.summary.tipping, votes, statewide);
    const total = UNITS.filter((u) => !u.district).reduce((a, u) => a + votes[u.code], 0);
    const tipStatewide = UNITS.filter((u) => !u.district).reduce((a, u) => a + f.detail.summary.tipping[u.code], 0);
    const tipAll = Object.values(f.detail.summary.tipping).reduce((a, b) => a + b, 0);
    const avg = UNITS.filter((u) => !u.district).reduce((a, u) => a + (vpi[u.code] ?? 0) * (votes[u.code] / total), 0);
    near(avg, tipStatewide / tipAll, 1e-9, "vote-weighted voter power over the statewide units");
    near(A.recountOdds(f.detail, M.RECOUNT_MARGIN), f.detail.summary.pRecount, 1e-12);
    assert.ok(A.recountOdds(f.detail, 1) >= f.detail.summary.pRecount);
    const bands = A.evBands(f.sims.histogram, 20);
    near(bands.reduce((a, b) => a + b.share, 0), 1, 1e-9);
    assert.ok(bands.some((b) => b.lo === 269 && b.hi === 269));
  });
} else {
  skip("detail output tests", "no baselines");
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed) process.exit(1);
