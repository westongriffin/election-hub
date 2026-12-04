// Tests for the route table and link layer (src/lib/route.ts, src/lib/links.ts, src/lib/sources.ts).
// Run: node scripts/test-routes.mjs   (Node >= 22.6 strips the TypeScript types itself)
import assert from "node:assert/strict";
import * as R from "../src/lib/route.ts";
import * as L from "../src/lib/links.ts";
import { SOURCES, getSource } from "../src/lib/sources.ts";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CANONICAL } from "./canonical-routes.mjs";
import { personShard } from "../src/lib/datafiles.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public", "data");

let passed = 0, failed = 0;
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

// ---------------------------------------------------------------------------
// One canonical address per entity kind (and per 2028 sub-page): scripts/canonical-routes.mjs
// ---------------------------------------------------------------------------
test("canonical addresses round-trip: toHash(parseHash(h)) === h", () => {
  for (const h of CANONICAL) {
    const r = R.parseHash(h);
    assert.notEqual(r.page, "notFound", `${h} parsed as notFound`);
    assert.equal(R.toHash(r), h, `round trip of ${h}`);
  }
});

test("routes round-trip: parseHash(toHash(r)) deep-equals r", () => {
  for (const h of CANONICAL) {
    const r = R.parseHash(h);
    assert.deepEqual(R.parseHash(R.toHash(r)), r, h);
  }
});

test("every page kind and 2028 sub-page is covered", () => {
  const pages = new Set(CANONICAL.map((h) => R.parseHash(h).page));
  for (const p of ["us", "state", "office", "series", "race", "district", "candidate", "party", "year", "balance", "source", "county", "local", "search", "f2028"])
    assert.ok(pages.has(p), `no test address for ${p}`);
  const subs = new Set(CANONICAL.map((h) => R.parseHash(h)).filter((r) => r.page === "f2028").map((r) => r.sub));
  for (const s of [...R.F2028_PLAIN, ...R.CHAMBERS, "state", "candidate", "poll", "pollster"]) assert.ok(subs.has(s), `no test address for 2028 ${s}`);
});

test("legacy links keep working", () => {
  assert.deepEqual(R.parseHash("#/us?office=senate&year=2022"), { page: "us", office: "senate", year: 2022 });
  assert.deepEqual(R.parseHash("#/state/PA?office=senate&year=2022"), { page: "state", state: "PA", office: "senate", year: 2022 });
  assert.deepEqual(R.parseHash("#/state/pa"), { page: "state", state: "PA", office: null, year: null });
  assert.equal(R.toHash(R.parseHash("#/state/pa?office=house")), "#/state/PA?office=house");
  for (const h of ["", "#", "#/", "#/us"]) assert.deepEqual(R.parseHash(h), { page: "us", office: null, year: null }, `"${h}"`);
  const q = "m=Vance%7CNewsom&s=2&o=PA:R,ME-2:T&rN=1&b=2020";
  assert.deepEqual(R.parseHash(`#/2028?${q}`), { page: "f2028", sub: "main", q });
  assert.equal(R.toHash(R.parseHash(`#/2028?${q}`)), `#/2028?${q}`, "scenario query is kept byte for byte");
  assert.deepEqual(R.parseHash("#2028"), { page: "f2028", sub: "main", q: "" });
  assert.deepEqual(R.parseHash("#2028?m=x"), { page: "f2028", sub: "main", q: "m=x" });
  assert.equal(R.isForecastHash("#/2028/state/PA"), true);
  assert.equal(R.forecastQuery("#/2028?m=a"), "m=a");
  assert.equal(R.forecastQuery("#/us?office=senate"), "");
  // An invalid office or year is kept raw / dropped here; the history page corrects it with a replace.
  assert.deepEqual(R.parseHash("#/us?office=dogcatcher&year=1999"), { page: "us", office: "dogcatcher", year: 1999 });
  assert.deepEqual(R.parseHash("#/us?year=abc"), { page: "us", office: null, year: null });
});

test("race paths normalise to the canonical id", () => {
  const id = (h) => {
    const r = R.parseHash(h);
    assert.equal(r.page, "race", h);
    return r.id;
  };
  assert.equal(id("#/race/PA/house/2022/7"), "2022-PA-house-07");
  assert.equal(id("#/race/pa/house/2022/07"), "2022-PA-house-07");
  assert.equal(id("#/race/PA/senate/2022"), "2022-PA-senate");
  assert.equal(id("#/race/GA/senate/2020/special/runoff"), "2020-GA-senate-special-runoff");
  assert.equal(id("#/race/GA/senate/2020/runoff"), "2020-GA-senate-runoff");
  assert.equal(id("#/race/US/president/2024"), "2024-US-president");
  assert.equal(id("#/race/PA/state_house/2022"), "2022-PA-state_house");
  assert.equal(id("#/race/PA/house/2022/7/general"), "2022-PA-house-07");
  assert.equal(id("#/race/2022-pa-house-07"), "2022-PA-house-07");
  // Any id can be spelled as a path: the parts after the year are joined with "-".
  assert.equal(id("#/race/AL/auditor/2002/runoff/d"), "2002-AL-auditor-runoff-d");
  assert.equal(id("#/race/AL/auditor/2002/chapman/runoff/r"), "2002-AL-auditor-chapman-runoff-r");
  assert.equal(id("#/race/TX/house/2024/18/primary/r"), "2024-TX-house-18-primary-r");
  assert.equal(id("#/race/GA/public_service_commission/2025/district-2/special"), "2025-GA-public_service_commission-district-2-special");
  assert.equal(id("#/race/KY/court_of_appeals/2019/division-1/special"), "2019-KY-court_of_appeals-division-1-special");
  // At-large House seats are "00" in ids, however the address spells them.
  assert.equal(id("#/race/AK/house/2022/al"), "2022-AK-house-00");
  assert.equal(id("#/race/AK/house/2022/AL"), "2022-AK-house-00");
  assert.equal(id("#/race/AK/house/2022/at-large"), "2022-AK-house-00");
  assert.equal(id("#/race/AK/house/2022/00"), "2022-AK-house-00");
  assert.equal(id("#/race/2022-AK-house-al"), "2022-AK-house-00");
  assert.equal(id("#/race/2022-AK-house-at-large-special"), "2022-AK-house-00-special");
  assert.equal(id("#/race/2022-PA-house-7"), "2022-PA-house-07");
  // Single digits stay as written outside the House (ballot measures, local races).
  assert.equal(id("#/race/AK/ballot_measure/1976/measure-1"), "1976-AK-ballot_measure-measure-1");
  assert.equal(id("#/race/2016-AR-local-1-5-sales-and-use-tax"), "2016-AR-local-1-5-sales-and-use-tax");
  assert.equal(R.raceId({ year: 2020, state: "ga", office: "senate", seat: "special", stage: "runoff" }), "2020-GA-senate-special-runoff");
  assert.equal(R.raceId({ year: 2002, state: "AL", office: "auditor", stage: "runoff", party: "D" }), "2002-AL-auditor-runoff-d");
  assert.equal(R.raceId({ year: 2002, state: "AL", office: "auditor", party: "D" }), "2002-AL-auditor", "a party only applies to a primary or runoff");
  assert.equal(R.raceId({ year: 2022, state: "AK", office: "house", seat: "AL" }), "2022-AK-house-00");
  assert.equal(R.raceId({ year: 2022, state: "PA", office: "house", seat: "7" }), "2022-PA-house-07");
  assert.deepEqual(R.raceIdParts("2022-NC-local-alamance-county-sheriff"), { year: 2022, state: "NC", rest: "local-alamance-county-sheriff" });
});

test("unknown and malformed addresses are notFound (no silent fall-back)", () => {
  for (const h of [
    "#/nope",
    "#/state/ZZ",
    "#/state/ZZ?office=governor&year=1999",
    "#/state/PA/nope",
    "#/race/garbage",
    "#/race/PA/house",
    "#/race/ZZ/house/2022/07",
    "#/race/PA/house/2022/07/a/b/c/d",
    "#/race/PA/house/2022/general/07",
    "#/race/PA/house/2022/Bad Part",
    "#/race/1700-PA-house-07",
    "#/candidate",
    "#/candidate/Bad Slug!",
    "#/district/XX-01",
    "#/district/PA-123",
    "#/party/Q",
    "#/year/abc",
    "#/year/20222",
    "#/balance/2026/mayor",
    "#/county/99999",
    "#/county/4210",
    "#/local/PA",
    "#/2028/foo",
    "#/2028/state/ZZ",
    "#/2028/state/PA/extra",
    "#/us/foo",
    "#/%E0%A4%A",
  ]) {
    const r = R.parseHash(h);
    assert.equal(r.page, "notFound", `${h} -> ${JSON.stringify(r)}`);
    assert.equal(R.toHash(r), h.startsWith("#") ? h : `#${h}`, `notFound keeps the address ${h}`);
  }
});

test("extra query parameters are kept for view settings", () => {
  const r = R.parseHash("#/state/PA?office=senate&sort=margin&year=2022&filter=close");
  assert.deepEqual(r, { page: "state", state: "PA", office: "senate", year: 2022, extra: { sort: "margin", filter: "close" } });
  assert.equal(R.toHash(r), "#/state/PA?office=senate&year=2022&sort=margin&filter=close");
});

test("pathKey ignores the query (view tweaks replace, path changes push)", () => {
  const k = (h) => R.pathKey(R.parseHash(h));
  assert.equal(k("#/state/PA?office=senate&year=2022"), k("#/state/PA?office=house"));
  assert.equal(k("#/2028?m=a"), k("#/2028?m=b"));
  assert.notEqual(k("#/state/PA"), k("#/state/OH"));
  assert.notEqual(k("#/us"), k("#/state/PA"));
  assert.notEqual(k("#/2028"), k("#/2028/national"));
});

test("district and unit codes", () => {
  assert.equal(R.normDistrictCode("ny-14"), "NY-14");
  assert.equal(R.normDistrictCode("PA-7"), "PA-07");
  // One canonical at-large code, the seat used in race ids: "00" (shown as "at-large").
  assert.equal(R.AT_LARGE, "00");
  assert.equal(R.normDistrictCode("ak-al"), "AK-00");
  assert.equal(R.normDistrictCode("AK-00"), "AK-00");
  assert.equal(R.normDistrictCode("AK-0"), "AK-00");
  assert.equal(R.normDistrictCode("ak-at-large"), "AK-00");
  assert.deepEqual(R.parseHash("#/district/AK-AL?era=2022"), { page: "district", code: "AK-00", era: 2022 });
  assert.equal(R.toHash(R.parseHash("#/district/ak-al")), "#/district/AK-00");
  assert.equal(L.districtCode("AK", "AL"), "AK-00");
  assert.equal(L.districtCode("AK", 0), "AK-00");
  assert.equal(L.hrefFor({ kind: "district", code: "AK-AL" }), "#/district/AK-00");
  assert.equal(L.hrefFor({ kind: "district", state: "wy", district: "00" }), "#/district/WY-00");
  // a race link can point at one candidate's row
  assert.equal(L.hrefFor({ kind: "race", id: "2018-NC-local-wake-county-sheriff", cand: L.candAnchor({ name: "Gerald M. Baker" }) }), "#/race/2018-NC-local-wake-county-sheriff?cand=gerald-m-baker");
  assert.equal(L.hrefFor({ kind: "race", id: "2022-PA-senate", cand: L.candAnchor({ pid: "john-fetterman", name: "John Fetterman" }) }), "#/race/2022-PA-senate?cand=john-fetterman");
  assert.deepEqual(R.parseHash("#/race/2022-PA-senate?cand=john-fetterman"), { page: "race", id: "2022-PA-senate", extra: { cand: "john-fetterman" } });
  assert.equal(L.hrefFor({ kind: "race", id: "2022-PA-senate", cand: null }), "#/race/2022-PA-senate");
  assert.equal(L.districtLabel("AK-00"), "Alaska at-large");
  assert.equal(L.districtShort("AK-00"), "AK at-large");
  assert.equal(L.districtShort("PA-07"), "PA-07");
  assert.deepEqual(L.crumbsFor(R.parseHash("#/district/AK-00?era=2022")).map((x) => x.label), ["United States", "Alaska", "AK at-large (2022 map)"]);
  assert.equal(L.titleFor(R.parseHash("#/district/AK-00")), "AK at-large · Alaska at-large");
  assert.equal(R.normDistrictCode("XX-01"), null);
  assert.equal(R.normUnitCode("me-2"), "ME-2");
  assert.equal(R.normUnitCode("dc"), "DC");
  assert.equal(L.districtCode("pa", 7), "PA-07");
  assert.equal(L.districtLabel("NY-14"), "New York's 14th District");
  assert.equal(L.unitLabel("ME-2"), "Maine's 2nd District");
  assert.equal(L.unitLabel("NE-1"), "Nebraska's 1st District");
});

// ---------------------------------------------------------------------------
// Link layer
// ---------------------------------------------------------------------------
test("hrefFor covers every ref kind", () => {
  const cases = [
    [{ kind: "us" }, "#/us"],
    [{ kind: "us", office: "senate", year: 2022 }, "#/us?office=senate&year=2022"],
    [{ kind: "state", state: "pa", office: "senate", year: 2022 }, "#/state/PA?office=senate&year=2022"],
    [{ kind: "office", office: "attorney_general", state: "PA" }, "#/state/PA/office/attorney_general"],
    [{ kind: "office", office: "governor", year: 2022 }, "#/office/governor?year=2022"],
    [{ kind: "series", state: "PA", series: "registration" }, "#/state/PA/registration"],
    [{ kind: "series", state: "US", series: "turnout" }, "#/us/turnout"],
    [{ kind: "series", state: "PA", series: "turnout", year: 2020, section: "vep" }, "#/state/PA/turnout?year=2020&section=vep"],
    [{ kind: "race", id: "2022-PA-house-07" }, "#/race/2022-PA-house-07"],
    [{ kind: "race", year: 2022, state: "PA", office: "house", seat: "07" }, "#/race/2022-PA-house-07"],
    [{ kind: "race", year: 2020, state: "GA", office: "senate", seat: "special", stage: "runoff" }, "#/race/2020-GA-senate-special-runoff"],
    [{ kind: "race", id: "2002-AL-auditor-runoff-d" }, "#/race/2002-AL-auditor-runoff-d"],
    [{ kind: "race", year: 2002, state: "AL", office: "auditor", stage: "runoff", party: "D" }, "#/race/2002-AL-auditor-runoff-d"],
    [{ kind: "race", id: "2025-GA-public_service_commission-district-2-special" }, "#/race/2025-GA-public_service_commission-district-2-special"],
    [{ kind: "district", code: "ny-14", era: 2012 }, "#/district/NY-14?era=2012"],
    [{ kind: "district", state: "PA", district: 7 }, "#/district/PA-07"],
    [{ kind: "candidate", slug: "bernie-sanders-vt" }, "#/candidate/bernie-sanders-vt"],
    [{ kind: "candidate", bioguide: "s000033" }, "#/candidate/bioguide/S000033"],
    [{ kind: "party", party: "G", office: "senate" }, "#/party/G?office=senate"],
    [{ kind: "year", year: 2022 }, "#/year/2022"],
    [{ kind: "balance", year: 2026, chamber: "senate", status: "leading" }, "#/balance/2026/senate?status=leading"],
    [{ kind: "source", id: "medsl-house" }, "#/source/medsl-house"],
    [{ kind: "source" }, "#/source"],
    [{ kind: "county", fips: "42101", year: 2024 }, "#/county/42101?year=2024"],
    [{ kind: "local", state: "nc", year: 2022 }, "#/local/NC/2022"],
    [{ kind: "local", state: "NC", year: 2022, type: "sheriff", q: "wake" }, "#/local/NC/2022?type=sheriff&q=wake"],
    [{ kind: "search", q: "bernie sanders" }, "#/search?q=bernie+sanders"],
    [{ kind: "f2028" }, "#/2028"],
    [{ kind: "f2028", sub: "ev", q: "m=a" }, "#/2028/ev?m=a"],
    [{ kind: "f2028", sub: "senate" }, "#/2028/senate"],
    [{ kind: "unit", code: "me-2", q: "m=Vance%7CNewsom" }, "#/2028/state/ME-2?m=Vance%7CNewsom"],
    [{ kind: "poll", id: "emerson-2026-11-20-1000" }, "#/2028/poll/emerson-2026-11-20-1000"],
    [{ kind: "pollster", slug: "emerson-college" }, "#/2028/pollster/emerson-college"],
    [{ kind: "f2028candidate", slug: "jd-vance" }, "#/2028/candidate/jd-vance"],
    [{ kind: "external", url: "https://doi.org/10.7910/DVN/IG0UN2" }, "https://doi.org/10.7910/DVN/IG0UN2"],
  ];
  for (const [ref, want] of cases) {
    const got = L.hrefFor(ref);
    assert.equal(got, want, JSON.stringify(ref));
    if (ref.kind !== "external") assert.notEqual(R.parseHash(got).page, "notFound", `hrefFor(${JSON.stringify(ref)}) parses`);
  }
  assert.equal(L.is2028Ref({ kind: "unit", code: "PA" }), true);
  assert.equal(L.is2028Ref({ kind: "state", state: "PA" }), false);
});

test("crumbs and titles exist for every route; the last crumb is the current page", () => {
  for (const h of [...CANONICAL, "#/nope"]) {
    const r = R.parseHash(h);
    const c = L.crumbsFor(r);
    assert.ok(c.length >= 1, h);
    assert.equal(c[c.length - 1].href, undefined, `${h}: last crumb has no link`);
    for (const x of c.slice(0, -1)) {
      assert.ok(x.href, `${h}: "${x.label}" should link`);
      assert.notEqual(R.parseHash(x.href).page, "notFound", `${h}: crumb ${x.href} resolves`);
    }
    const t = L.titleFor(r);
    assert.ok(typeof t === "string" && t.length > 0 && !t.includes("undefined") && !t.includes("null"), `${h}: title "${t}"`);
  }
  assert.deepEqual(
    L.crumbsFor(R.parseHash("#/state/PA?office=senate")).map((x) => x.label),
    ["United States", "Pennsylvania"],
  );
  assert.deepEqual(
    L.crumbsFor(R.parseHash("#/2028/state/ME-2")).map((x) => x.label),
    ["2028 forecast", "Maine's 2nd District"],
  );
  assert.equal(L.crumbsFor(R.parseHash("#/2028/state/PA?m=x"))[0].href, "#/2028?m=x", "2028 crumbs carry the scenario");
  assert.equal(L.crumbsFor(R.parseHash("#/2028/ev?side=D"))[0].href, "#/2028", "a sub-page's own view settings stay off the parent link");
  assert.equal(L.crumbsFor(R.parseHash("#/2028/ev?side=D&m=Vance%7CHarris&s=1.5"))[0].href, "#/2028?m=Vance%7CHarris&s=1.5", "only the scenario is shared");
  for (const h of ["#/source", "#/source/medsl-house", "#/search?q=x", "#/nope/xyz"]) {
    assert.deepEqual(L.crumbsFor(R.parseHash(h))[0], { label: "United States", href: "#/us" }, `${h}: trail starts at the site root`);
  }
  assert.deepEqual(
    L.crumbsFor(R.parseHash("#/race/2022-PA-house-07")).map((x) => x.label),
    ["United States", "Pennsylvania", "U.S. House", "PA-07", "2022"],
  );
  assert.deepEqual(
    L.crumbsFor(R.parseHash("#/race/2002-AL-auditor-runoff-d")).map((x) => x.label),
    ["United States", "Alabama", "Auditor", "2002 Democratic runoff"],
  );
  assert.equal(L.raceLabel("2022-PA-house-07"), "2022 U.S. House, PA-07");
  assert.equal(L.raceLabel("2020-GA-senate-special-runoff"), "2020 U.S. Senate (special) runoff, Georgia");
  assert.equal(L.raceLabel("2024-US-president"), "2024 President");
  assert.equal(L.raceLabel("2022-NC-local-alamance-county-sheriff"), "2022 Alamance County Sheriff, North Carolina");
  assert.equal(L.slugLabel("bernie-sanders-vt"), "Bernie Sanders (VT)");
  assert.equal(L.raceLabel("2002-AL-auditor-runoff-d"), "2002 Auditor Democratic runoff, Alabama");
  assert.equal(L.raceLabel("2024-TX-house-18-primary-r"), "2024 U.S. House Republican primary, TX-18");
  assert.equal(L.raceLabel("2022-AK-house-00"), "2022 U.S. House, AK at-large");
  assert.equal(L.officeLabel("attorney_general"), "Attorney General");
  assert.equal(L.officeLabel("local-board-of-education"), "Board of Education");
});

test("2028 and other addresses have one canonical spelling (canonicalHash)", () => {
  const cases = [
    ["#/2028/state/me-2", "#/2028/state/ME-2"],
    ["#/2028/state/me-2?m=Vance%7CNewsom", "#/2028/state/ME-2?m=Vance%7CNewsom"],
    ["#/poll/abc", "#/2028/poll/abc"],
    ["#/pollster/Emerson-College", "#/2028/pollster/emerson-college"],
    ["#2028", "#/2028"],
    ["#2028?m=x&o=PA:R", "#/2028?m=x&o=PA:R"],
    ["#/2028/candidate/JD-Vance", "#/2028/candidate/jd-vance"],
    ["#/2028/National", "#/2028/national"],
    ["#/state/pa", "#/state/PA"],
    ["#/", "#/us"],
    ["#/district/AK-AL", "#/district/AK-00"],
    ["#/district/pa-7", "#/district/PA-07"],
    ["#/race/PA/house/2022/7", "#/race/2022-PA-house-07"],
    ["#/race/AK/house/2022/al", "#/race/2022-AK-house-00"],
  ];
  for (const [given, want] of cases) assert.equal(R.canonicalHash(given), want, given);
  for (const h of ["#/2028", "#/2028?m=Vance%7CNewsom&s=2&o=PA:R,ME-2:T", "#/2028/state/ME-2", "#/us", "#/nope", "#/race/2002-AL-auditor-runoff-d"])
    assert.equal(R.canonicalHash(h), null, `${h} is already canonical (or not a page)`);
  for (const h of CANONICAL) assert.equal(R.canonicalHash(h), null, `${h} is canonical`);
});

test("slug labels use the data's spelling when known, and a careful guess otherwise", () => {
  assert.equal(L.slugLabel("jd-vance"), "JD Vance");
  assert.equal(L.titleFor(R.parseHash("#/2028/candidate/jd-vance")), "JD Vance · 2028");
  assert.equal(L.slugLabel("ron-desantis-fl"), "Ron DeSantis (FL)");
  assert.equal(L.slugLabel("mitch-mcconnell-ky"), "Mitch McConnell (KY)");
  assert.equal(L.slugLabel("a-a-rayner-il"), "A. A. Rayner (IL)");
  assert.equal(L.slugLabel("john-f-kennedy"), "John F. Kennedy");
  assert.equal(L.slugLabel("x"), "X");
  assert.equal(L.slugLabel("robert-f-kennedy-jr"), "Robert F. Kennedy Jr.");
  assert.equal(L.slugLabel("cnn-ssrs"), "CNN SSRS");
  assert.equal(L.slugLabel("emerson-college"), "Emerson College");
  assert.equal(L.nameSlug("JD Vance"), "jd-vance");
  assert.equal(L.nameSlug("Alexandria Ocasio-Cortez"), "alexandria-ocasio-cortez");
  assert.equal(L.nameSlug("Beto O'Rourke"), "beto-orourke");
  assert.equal(L.nameSlug("José Andrés"), "jose-andres");
  L.rememberNames([["beto-orourke", "Beto O'Rourke"], ["dk-test-tx", "D.K. Test (TX)"]]);
  assert.equal(L.slugLabel("beto-orourke"), "Beto O'Rourke");
  assert.equal(L.titleFor(R.parseHash("#/candidate/dk-test-tx")), "D.K. Test (TX)");
  assert.equal(L.personLabel("jd-vance-oh", "JD Vance"), "JD Vance (OH)");
  assert.equal(L.personLabel("donald-trump", "Donald Trump"), "Donald Trump");
});

// ---------------------------------------------------------------------------
// Against the data files on disk (skipped when public/data has not been built)
// ---------------------------------------------------------------------------
function raceIdsOnDisk() {
  const ids = [];
  const read = (f) => {
    for (const r of JSON.parse(fs.readFileSync(f, "utf8")).races ?? []) ids.push(r.id);
  };
  for (const dir of ["races", "statewide"]) {
    const d = path.join(DATA, dir);
    if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (f.endsWith(".json")) read(path.join(d, f));
  }
  const loc = path.join(DATA, "local");
  if (fs.existsSync(loc))
    for (const y of fs.readdirSync(loc)) if (/^\d{4}$/.test(y)) for (const f of fs.readdirSync(path.join(loc, y))) if (f.endsWith(".json")) read(path.join(loc, y, f));
  return ids;
}
const DISK_IDS = fs.existsSync(path.join(DATA, "races")) ? raceIdsOnDisk() : [];

test(`every race id in the data files round-trips through hrefFor and parseHash (${DISK_IDS.length} ids)`, () => {
  if (!DISK_IDS.length) return console.log("      (skipped: public/data/races not built)");
  const bad = [];
  for (const id of DISK_IDS) {
    const href = L.hrefFor({ kind: "race", id });
    const r = R.parseHash(href);
    if (href !== `#/race/${id}` || r.page !== "race" || r.id !== id || R.canonicalHash(href) !== null) bad.push(`${id} -> ${href} -> ${JSON.stringify(r)}`);
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} ids do not round-trip`);
});

test("at-large House seats in the data are \"00\", the district code the router uses", () => {
  if (!DISK_IDS.length) return console.log("      (skipped: public/data/races not built)");
  const house = DISK_IDS.filter((id) => /^\d{4}-[A-Z]{2}-house-/.test(id));
  const seats = new Set(house.map((id) => id.split("-")[3]));
  assert.ok(seats.has(R.AT_LARGE), "at-large seat present");
  for (const s of seats) assert.match(s, /^\d{2}$/, `House seat "${s}" is two digits`);
  assert.equal(R.normDistrictCode("AK-AL"), `AK-${R.AT_LARGE}`);
});

{
  const searchFile = path.join(DATA, "search.json");
  const idSet = new Set(DISK_IDS);
  const doc = fs.existsSync(searchFile) ? JSON.parse(fs.readFileSync(searchFile, "utf8")) : null;
  // the main file, its "more" files and every local-candidate name file ("localNames")
  const nameFiles = doc?.localNames ? doc.localNames.keys.map((k) => path.join(ROOT, "public", doc.localNames.path.replace("{k}", k))) : [];
  const files = doc ? [searchFile, ...(doc.more ?? []).map((m) => path.join(ROOT, "public", m)), ...nameFiles] : [];
  const rows = files.filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")).rows ?? []);
  test(`search index links all open a page (${rows.length} rows in ${files.length} files)`, () => {
    if (!rows.length) return console.log("      (skipped: data/search.json not built)");
    const nf = rows.filter((r) => R.parseHash(r[1]).page === "notFound").map((r) => r[1]);
    assert.deepEqual(nf.slice(0, 10), [], `${nf.length} search links are not found`);
  });
  test("local candidates are in the name file of each word of their name", () => {
    if (!nameFiles.length) return console.log("      (skipped: no local-candidate name files)");
    for (const f of nameFiles) assert.ok(fs.existsSync(f), `${f} is listed in search.json and exists`);
    const rowsOf = (k) => JSON.parse(fs.readFileSync(path.join(ROOT, "public", doc.localNames.path.replace("{k}", k)), "utf8")).rows;
    // Gerald M Baker, Wake County sheriff (MEDSL local 2018)
    for (const k of ["ge", "ba"]) {
      const hit = rowsOf(k).find((r) => r[0] === "Gerald M Baker" && r[1].startsWith("#/local/NC/"));
      assert.ok(hit, `"Gerald M Baker" is in ${k}.json`);
      const p = R.parseHash(hit[1]);
      assert.equal(p.page, "local");
      assert.equal(p.extra?.q, "Gerald M Baker");
    }
  });
  // The search files are written by scripts/build-catalog.mjs (data side). Dead race links and non-canonical spellings
  // are reported here, not failed, so a router change is never blocked on a data rebuild.
  if (rows.length && idSet.size) {
    const dead = rows.filter((r) => r[2] === "race").map((r) => [r[1], R.parseHash(r[1])]).filter(([, p]) => p.page === "race" && !idSet.has(p.id));
    const nonCanon = rows.filter((r) => R.canonicalHash(r[1]) !== null);
    if (dead.length) console.log(`WARN  search index: ${dead.length} race links name no race in the data, e.g. ${dead.slice(0, 3).map(([h, p]) => `${h} (${p.id})`).join(", ")}`);
    else console.log("ok    search index race links all name a race in the data");
    if (nonCanon.length) console.log(`WARN  search index: ${nonCanon.length} links are not in canonical form, e.g. ${nonCanon.slice(0, 3).map((r) => `${r[1]} -> ${R.canonicalHash(r[1])}`).join(", ")}`);
    else console.log("ok    search index links are all canonical");
  }
}

test("stateOf picks the state a route is about", () => {
  assert.equal(L.stateOf(R.parseHash("#/race/2022-PA-house-07")), "PA");
  assert.equal(L.stateOf(R.parseHash("#/district/NY-14")), "NY");
  assert.equal(L.stateOf(R.parseHash("#/county/42101")), "PA");
  assert.equal(L.stateOf(R.parseHash("#/2028/state/ME-2")), "ME");
  assert.equal(L.stateOf(R.parseHash("#/us")), null);
});

test("states table: 50 states and D.C., unique codes and FIPS", () => {
  assert.equal(R.STATE_TABLE.length, 51);
  assert.equal(new Set(R.STATE_TABLE.map((s) => s[0])).size, 51);
  assert.equal(new Set(R.STATE_TABLE.map((s) => s[2])).size, 51);
  assert.equal(R.STATE_BY_FIPS["42"], "PA");
});

test("sources registry: unique ids, every field filled, aliases resolve", () => {
  const ids = SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate source id");
  for (const s of SOURCES) {
    for (const k of ["id", "name", "url", "licence", "coverage"]) assert.ok(s[k], `${s.id}.${k}`);
    assert.match(s.id, /^[a-z0-9][a-z0-9-]*$/, `${s.id} is a route-safe slug`);
    assert.match(s.url, /^https:\/\//, `${s.id}.url`);
    assert.notEqual(R.parseHash(L.hrefFor({ kind: "source", id: s.id })).page, "notFound");
  }
  for (const id of ["medsl-president", "medsl-senate", "medsl-house", "candidates", "wikipedia-statewide", "slers", "ballotpedia-reg", "uf-turnout", "eavs", "cps"])
    assert.ok(getSource(id), `existing meta.sources id ${id}`);
  assert.equal(getSource("klarner")?.id, "slers");
  assert.equal(getSource("nope"), null);
});

// ---------------------------------------------------------------------------
// The canonical addresses open real things, and the split data files agree with the files they come from
// ---------------------------------------------------------------------------
const readData = (rel) => {
  const f = path.join(DATA, rel);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
};
{
  const people = readData("people.json");
  const polls = readData("polls-2028.json");
  test("canonical addresses name people, races, polls and counties that exist (a smoke run never opens a not-found page)", () => {
    if (!people || !DISK_IDS.length) return console.log("      (skipped: public/data not built)");
    const ids = new Set(DISK_IDS);
    const pids = new Set(people.people.map((p) => p.id));
    const bios = new Set(people.people.map((p) => p.ids?.bioguide).filter(Boolean));
    const fips = new Set((readData("geo/counties-us.json")?.counties ?? []).map((c) => c.fips));
    const releases = new Set();
    const pollsters = new Set();
    const cands = new Set();
    for (const m of polls?.matchups ?? []) {
      for (const c of m.candidates ?? []) cands.add(L.nameSlug(c.name));
      for (const [geo, list] of [["US", m.national ?? []], ...Object.entries(m.states ?? {})])
        for (const p of list) {
          releases.add(`${L.nameSlug(p.pollster) || "pollster"}-${p.end}${geo !== "US" ? `-${geo.toLowerCase()}` : ""}`);
          pollsters.add(L.nameSlug(p.pollster) || "pollster");
        }
    }
    for (const party of ["D", "R"]) for (const p of polls?.primaries?.[party] ?? []) releases.add(`${L.nameSlug(p.pollster) || "pollster"}-${p.end}`);
    const bad = [];
    for (const h of CANONICAL) {
      const r = R.parseHash(h);
      if (r.page === "race" && !ids.has(r.id)) bad.push(`${h}: no race ${r.id}`);
      if (r.page === "candidate" && (r.bioguide ? !bios.has(r.bioguide) : !pids.has(r.slug) && !people.redirects?.[r.slug])) bad.push(`${h}: no such person`);
      if (r.page === "county" && fips.size && !fips.has(r.fips)) bad.push(`${h}: no county ${r.fips}`);
      if (r.page === "f2028" && polls) {
        if (r.sub === "poll" && !releases.has(r.id)) bad.push(`${h}: no poll release ${r.id} in polls-2028.json`);
        if (r.sub === "pollster" && !pollsters.has(r.slug)) bad.push(`${h}: no pollster ${r.slug}`);
        if (r.sub === "candidate" && !cands.has(r.slug)) bad.push(`${h}: no 2028 candidate ${r.slug}`);
      }
    }
    assert.deepEqual(bad, []);
  });
  test("people shards hold exactly people.json, each person in the shard of its id; index and Bioguide map agree", () => {
    const idx = readData("people/index.json");
    if (!people || !idx) return console.log("      (skipped: people shards not built)");
    const seen = new Map();
    for (const k of idx.shards) {
      const sh = readData(`people/${k}.json`);
      assert.ok(sh, `shard ${k} listed and present`);
      for (const p of sh.people) {
        assert.equal(personShard(p.id), k, `${p.id} is in shard ${k}`);
        seen.set(p.id, p);
      }
    }
    assert.equal(seen.size, people.people.length);
    for (const p of people.people) assert.deepEqual(seen.get(p.id), p, p.id);
    assert.deepEqual(idx.redirects ?? {}, people.redirects ?? {});
    const bg = readData("people/bioguide.json")?.bioguide ?? {};
    for (const p of people.people) if (p.ids?.bioguide) assert.equal(bg[p.ids.bioguide.toUpperCase()], p.id);
    for (const f of fs.readdirSync(path.join(DATA, "people"))) if (/^[a-z0-9_]{2}\.json$/.test(f)) assert.ok(idx.shards.includes(f.slice(0, 2)), `stale shard ${f}`);
  });
  test("every renamed local race id points at a race that exists", () => {
    const loc = path.join(DATA, "local");
    if (!fs.existsSync(loc)) return console.log("      (skipped: local not built)");
    const ids = new Set(DISK_IDS);
    const bad = [];
    for (const y of fs.readdirSync(loc).filter((x) => /^\d{4}$/.test(x)))
      for (const f of fs.readdirSync(path.join(loc, y)).filter((x) => /-renamed\.json$/.test(x)))
        for (const [from, to] of Object.entries(readData(`local/${y}/${f}`).renamed)) {
          if (!ids.has(to)) bad.push(`${y}/${f}: ${from} -> ${to} (missing)`);
          if (ids.has(from)) bad.push(`${y}/${f}: ${from} still exists`);
        }
    assert.deepEqual(bad.slice(0, 10), [], `${bad.length} bad renames`);
  });
  test("years/YYYY.json holds every federal and statewide contest of its year", () => {
    const yd = path.join(DATA, "years");
    if (!fs.existsSync(yd)) return console.log("      (skipped: years not built)");
    const byYear = new Map();
    for (const dir of ["races", "statewide"])
      for (const f of fs.readdirSync(path.join(DATA, dir)).filter((x) => /^[A-Z]{2}\.json$/.test(x)))
        for (const r of readData(`${dir}/${f}`).races) (byYear.get(r.year) || byYear.set(r.year, []).get(r.year)).push(r.id);
    for (const [y, list] of byYear) {
      const doc = readData(`years/${y}.json`);
      assert.ok(doc, `years/${y}.json`);
      const mine = doc.races.filter((r) => r.year === y).map((r) => r.id).sort();
      assert.deepEqual(mine, [...list].sort(), `contests of ${y}`);
      assert.ok(doc.races.every((r) => r.year <= y && r.year >= y - 8), `${y}: history window`);
    }
  });
  test("county by-state files hold the same rows as the national files", () => {
    const cd = path.join(DATA, "county");
    if (!fs.existsSync(path.join(cd, "by-state"))) return console.log("      (skipped: county by-state not built)");
    const FIPS_ST = Object.fromEntries(R.STATE_TABLE.map(([c, , f]) => [f, c]));
    const cache = new Map();
    const stateFile = (office, st) => {
      const k = `${office}/${st}`;
      if (!cache.has(k)) cache.set(k, readData(`county/by-state/${k}.json`));
      return cache.get(k);
    };
    let n = 0;
    for (const f of fs.readdirSync(cd).filter((x) => /^[a-z]+-\d{4}\.json$/.test(x))) {
      const doc = readData(`county/${f}`);
      for (const field of ["rows", "specialRows"])
        for (const [fips, row] of Object.entries(doc[field] ?? {})) {
          const st = FIPS_ST[fips.slice(0, 2)];
          if (!st) continue;
          const y = stateFile(doc.office, st)?.years?.[doc.year];
          assert.deepEqual(y?.[field]?.[fips], row, `${f} ${field} ${fips}`);
          n++;
        }
    }
    assert.ok(n > 10000, `${n} rows compared`);
  });
}

// ---------------------------------------------------------------------------
// Data loaders (src/lib/fetchData.ts) against a fake fetch
// ---------------------------------------------------------------------------
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(e?.stack ?? e).split("\n").slice(0, 6).join("\n      ")}`);
  }
}
{
  const calls = [];
  const replies = {
    "data/index.json": [() => new Response(JSON.stringify({ generatedAt: "x", races: {} }), { headers: { "content-type": "application/json" } })],
    "data/people.json": [() => new Response("nope", { status: 404 })],
    "data/search.json": [() => new Response("<!doctype html><html></html>", { headers: { "content-type": "text/html" } })],
    "data/markets.json": [() => new Response("oops", { status: 503 }), () => new Response(JSON.stringify({ generatedAt: "x", attribution: "", markets: [] }))],
    "data/approval.json": [() => new Response("oops", { status: 500 }), () => new Response("oops", { status: 500 })],
    "data/offices.json": [() => new Response("{not json")],
    "data/races/PA.json": [() => new Response(JSON.stringify({ wrong: true }))],
    "data/baselines-2028.json": [
      () => new Response("oops", { status: 503 }),
      () => new Response("oops", { status: 503 }),
      () => new Response(JSON.stringify({ president: { 2020: {}, 2024: {} } })),
    ],
    "data/search-local.json": [() => new Response(JSON.stringify({ generatedAt: "x", rows: [["Wake County Sheriff, NC", "#/state/NC/office/local-wake-county-sheriff", "office", "local"]] }))],
  };
  globalThis.fetch = async (url, init) => {
    calls.push(url);
    assert.ok(init?.signal, "every request has a timeout signal");
    const q = replies[url];
    return q.length > 1 ? q.shift()() : q[0]();
  };
  const F = await import("../src/lib/fetchData.ts");
  await testAsync("fetchData: ok, missing (404 and HTML fallback), retry once, errors", async () => {
    const idx = await F.loadIndex();
    assert.equal(idx.status, "ok");
    assert.equal((await F.loadPeople()).status, "missing");
    assert.equal((await F.loadSearch()).status, "missing", "an HTML page in place of JSON means the file is not built");
    const m = await F.loadMarkets();
    assert.equal(m.status, "ok", "a 503 is retried once");
    const a = await F.loadApproval();
    assert.equal(a.status, "error");
    assert.match(a.message, /500/);
    assert.equal((await F.loadOffices()).status, "error", "invalid JSON");
    const pa = await F.loadRaces("pa");
    assert.equal(pa.status, "error", "shape check");
    assert.match(pa.message, /expected format/);
    // Cached: ok and missing are not fetched again; errors are.
    const before = calls.length;
    await F.loadIndex();
    await F.loadPeople();
    assert.equal(calls.length, before, "ok and missing results are cached");
    await F.loadApproval();
    assert.equal(calls.length, before + 2, "errors are not cached: the next call fetches again (a 500 is tried twice)");
    F.forgetData("data/index");
    await F.loadIndex();
    assert.equal(calls.length, before + 3, "forgetData clears the cache");
  });
  await testAsync("fetchData: a failed baselines load is retryable (the 2028 page's Try again works)", async () => {
    const first = await F.loadBaselines2028();
    assert.equal(first.status, "error", "two 503s");
    const second = await F.loadBaselines2028();
    assert.equal(second.status, "ok", "the next call fetches again and succeeds");
  });
  await testAsync("fetchData: search 'more' files load on demand, only from data/*.json", async () => {
    const r = await F.loadSearchMore("data/search-local.json");
    assert.equal(r.status, "ok");
    assert.equal(r.data.rows.length, 1);
    const n = calls.length;
    for (const bad of ["https://example.com/x.json", "../secret.json", "data/../x.json", "/data/x.json", "data/x.js"]) assert.equal((await F.loadSearchMore(bad)).status, "error", bad);
    assert.equal(calls.length, n, "rejected paths are never fetched");
  });
  await testAsync("fetchData: loaded people and 2028 candidates give slugLabel their real names", async () => {
    replies["data/people.json"] = [() => new Response(JSON.stringify({ generatedAt: "x", people: [{ id: "jd-vance-oh", name: "JD Vance" }, { id: "kamala-harris", name: "Kamala Harris" }] }))];
    replies["data/polls-2028.json"] = [
      () => new Response(JSON.stringify({ matchups: [{ key: "a", candidates: [{ name: "Gretchen Whitmer" }] }], candidates: { D: [{ name: "Beto O'Rourke" }], R: [] } })),
    ];
    F.forgetData("data/people");
    assert.equal((await F.loadPeople()).status, "ok");
    assert.equal(L.slugLabel("jd-vance-oh"), "JD Vance (OH)");
    assert.equal(L.titleFor(R.parseHash("#/candidate/kamala-harris")), "Kamala Harris");
    assert.equal((await F.loadPolls2028()).status, "ok");
    assert.equal(L.titleFor(R.parseHash("#/2028/candidate/gretchen-whitmer")), "Gretchen Whitmer · 2028");
  });
  await testAsync("fetchData: a body that arrives in many small chunks is read whole", async () => {
    const text = JSON.stringify({ generatedAt: "x", D: { contests: [] }, R: { contests: [] }, pad: "é".repeat(5000) });
    const bytes = new TextEncoder().encode(text);
    replies["data/primaries-2028.json"] = [
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); // splits multi-byte characters too
              c.close();
            },
          }),
        ),
    ];
    const r = await F.loadPrimaries2028();
    assert.equal(r.status, "ok");
    assert.equal(r.data.pad.length, 5000);
  });
  await testAsync("fetchData: a candidate page loads one people shard, follows redirects and Bioguide ids", async () => {
    const shard = (k, people) => [() => new Response(JSON.stringify({ generatedAt: "x", shard: k, people }))];
    replies["data/people/index.json"] = [() => new Response(JSON.stringify({ generatedAt: "x", count: 3, shards: ["be", "jo"], redirects: { "bernie-sanders-vt": "bernie-sanders" } }))];
    replies["data/people/be.json"] = shard("be", [{ id: "bernie-sanders", name: "Bernie Sanders", states: ["VT"], span: [1988, 2024], offices: ["senate"], party: "I", races: [], ids: { bioguide: "S000033" } }]);
    replies["data/people/jo.json"] = shard("jo", [{ id: "john-smith-tx", name: "John Smith", states: ["TX"], span: [2000, 2000], offices: ["house"], party: "R", races: [] }]);
    replies["data/people/zz.json"] = [() => new Response("no", { status: 404 })];
    replies["data/people/bioguide.json"] = [() => new Response(JSON.stringify({ generatedAt: "x", bioguide: { S000033: "bernie-sanders" } }))];
    const n0 = calls.length;
    const a = await F.loadPersonFile("bernie-sanders-vt");
    assert.equal(a.status, "ok");
    assert.deepEqual(a.data.people.map((p) => p.id), ["bernie-sanders"], "the redirect target's shard is loaded");
    assert.equal(a.data.redirects["bernie-sanders-vt"], "bernie-sanders");
    assert.ok(!calls.slice(n0).includes("data/people.json"), "people.json is not loaded");
    const b = await F.loadPersonFile("", "s000033");
    assert.equal(b.status, "ok");
    assert.equal(b.data.people[0].id, "bernie-sanders");
    const c = await F.loadPersonFile("zz-top");
    assert.equal(c.status, "ok", "a shard that does not exist means nobody, not an error");
    assert.equal(c.data.people.length, 0);
    const d = await F.loadPeopleNamed(["John (Jack) Smith"]);
    assert.ok(d.status === "ok" && d.data.people.some((p) => p.id === "john-smith-tx"));
    assert.equal(L.slugLabel("john-smith-tx"), "John Smith (TX)", "names from a loaded shard are remembered");
  });
  await testAsync("fetchData: one state's county results come from the per-state file, shaped like the national file", async () => {
    replies["data/county/by-state/senate/PA.json"] = [
      () =>
        new Response(
          JSON.stringify({
            office: "senate",
            state: "PA",
            generatedAt: "x",
            years: { 2022: { src: "medsl-2022", url: "u", note: "n", rows: { 42101: { D: 2, R: 1, total: 3 } }, meta: { note: "m" }, unassigned: { D: 1, R: 0, total: 1 } } },
          }),
        ),
    ];
    replies["data/county/senate-2020.json"] = [() => new Response(JSON.stringify({ office: "senate", year: 2020, src: "aa", rows: {} }))];
    const r = await F.loadCountyInState("senate", 2022, "pa");
    assert.equal(r.status, "ok");
    assert.deepEqual(r.data.rows, { 42101: { D: 2, R: 1, total: 3 } });
    assert.equal(r.data.year, 2022);
    assert.equal(r.data.states.PA.note, "m");
    assert.equal(r.data.unassigned.PA.total, 1);
    const n0 = calls.length;
    const r2 = await F.loadCountyInState("senate", 2020, "PA");
    assert.equal(r2.status, "ok", "a year the state file does not have comes from the national file");
    assert.deepEqual(calls.slice(n0), ["data/county/senate-2020.json"]);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
