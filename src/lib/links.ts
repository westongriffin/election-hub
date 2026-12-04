// The link layer: every piece of data on the site turns into an address through hrefFor(ref).
// Components never build "#/..." strings by hand; they render <DrillLink to={ref}> (src/components/DrillLink.tsx).
// Also: display labels for states, offices and parties, breadcrumbs and page titles derived from a route.
// Pure (no DOM, no React): scripts/test-routes.mjs imports it with Node type stripping.

import {
  AT_LARGE,
  STATE_BY_FIPS,
  STATE_NAMES,
  normDistrict,
  normDistrictCode,
  raceId,
  raceIdParts,
  toHash,
  type Chamber,
  type F2028Plain,
  type PartyCode,
  type Route,
  type SeriesKind,
} from "./route.ts";

// ---------------------------------------------------------------------------
// References to data
// ---------------------------------------------------------------------------

type Q = { /** 2028 scenario query to carry over (without "?"). Omitted: DrillLink adds the current one at click time. */ q?: string };

/** Anything on the site that can be drilled into. */
export type DatumRef =
  | { kind: "us"; office?: string | null; year?: number | null }
  | { kind: "state"; state: string; office?: string | null; year?: number | null }
  /** Office overview, national (no state) or one state's history of that office. */
  | { kind: "office"; office: string; state?: string | null; year?: number | null }
  /** A registration or turnout series; year/section open that year's row and working on the series page
   *  (sections: eavs | party | cps | vep | vap | states | source). */
  | { kind: "series"; state: string; series: SeriesKind; year?: number | null; section?: string | null }
  /** A contest by canonical id ("2022-PA-house-07", "2002-AL-auditor-runoff-d"): prefer this, straight from Race.id.
   *  By parts, the id is built with raceId (party: the primary's or runoff's party, for ids ending "-runoff-d").
   *  `cand` points at one candidate's row (candAnchor: the person id, else the name's slug): the race page scrolls to
   *  and marks it ("#/race/2022-NC-local-wake-county-sheriff?cand=gerald-m-baker"). */
  | { kind: "race"; id: string; cand?: string | null }
  | { kind: "race"; year: number; state: string; office: string; seat?: string | null; stage?: "general" | "primary" | "runoff" | null; party?: string | null; cand?: string | null }
  /** A House district: code "NY-14" / "AK-00", or state + district number ("AK", "00" / "AL" / 0 for at-large). */
  | { kind: "district"; code: string; era?: number | null }
  | { kind: "district"; state: string; district: string | number; era?: number | null }
  | { kind: "candidate"; slug: string }
  | { kind: "candidate"; bioguide: string }
  | { kind: "party"; party: PartyCode; office?: string | null; year?: number | null; state?: string | null }
  | { kind: "year"; year: number }
  | { kind: "balance"; year: number; chamber: Chamber; party?: string | null; status?: string | null }
  | { kind: "source"; id?: string | null }
  | { kind: "county"; fips: string; office?: string | null; year?: number | null }
  /** Local races in a state and year; type / county / q are the page's filters (office type, county FIPS, search). */
  | { kind: "local"; state: string; year: number; type?: string | null; county?: string | null; q?: string | null }
  | { kind: "search"; q?: string }
  /** 2028 pages. */
  | ({ kind: "f2028"; sub?: F2028Plain | Chamber } & Q)
  /** A 2028 state or district unit ("PA", "ME-2"). */
  | ({ kind: "unit"; code: string } & Q)
  | ({ kind: "poll"; id: string } & Q)
  | ({ kind: "pollster"; slug: string } & Q)
  | ({ kind: "f2028candidate"; slug: string } & Q)
  /** Off-site page (rendered with ↗, new tab). */
  | { kind: "external"; url: string };

const KINDS_2028 = new Set(["f2028", "unit", "poll", "pollster", "f2028candidate"]);
/** True for refs that point into the 2028 section (their scenario query carries over). */
export const is2028Ref = (ref: DatumRef): boolean => KINDS_2028.has(ref.kind);

/** The route a ref points at (null for external links). */
export function routeFor(ref: DatumRef): Route | null {
  switch (ref.kind) {
    case "us":
      return { page: "us", office: ref.office ?? null, year: ref.year ?? null };
    case "state":
      return { page: "state", state: ref.state.toUpperCase(), office: ref.office ?? null, year: ref.year ?? null };
    case "office":
      return { page: "office", office: ref.office, state: ref.state ? ref.state.toUpperCase() : null, year: ref.year ?? null };
    case "series": {
      const extra = withExtra({ year: ref.year != null ? String(ref.year) : null, section: ref.section });
      return { page: "series", state: ref.state.toUpperCase(), series: ref.series, ...extra };
    }
    case "race":
      return { page: "race", id: "id" in ref ? ref.id : raceId(ref), ...withExtra({ cand: ref.cand }) };
    case "district": {
      const code = "code" in ref ? (normDistrictCode(ref.code) ?? ref.code.toUpperCase()) : districtCode(ref.state, ref.district);
      return { page: "district", code, era: ref.era ?? null };
    }
    case "candidate":
      return "bioguide" in ref ? { page: "candidate", slug: "", bioguide: ref.bioguide.toUpperCase() } : { page: "candidate", slug: ref.slug, bioguide: null };
    case "party":
      return { page: "party", party: ref.party, office: ref.office ?? null, year: ref.year ?? null, state: ref.state ?? null };
    case "year":
      return { page: "year", year: ref.year };
    case "balance":
      return { page: "balance", year: ref.year, chamber: ref.chamber, party: ref.party ?? null, status: ref.status ?? null };
    case "source":
      return { page: "source", id: ref.id ?? null };
    case "county":
      return { page: "county", fips: ref.fips, office: ref.office ?? null, year: ref.year ?? null };
    case "local": {
      const extra = withExtra({ type: ref.type, county: ref.county, q: ref.q });
      return { page: "local", state: ref.state.toUpperCase(), year: ref.year, ...extra };
    }
    case "search":
      return { page: "search", q: ref.q ?? "" };
    case "f2028":
      return { page: "f2028", sub: ref.sub ?? "main", q: ref.q ?? "" } as Route;
    case "unit":
      return { page: "f2028", sub: "state", code: ref.code.toUpperCase(), q: ref.q ?? "" };
    case "poll":
      return { page: "f2028", sub: "poll", id: ref.id, q: ref.q ?? "" };
    case "pollster":
      return { page: "f2028", sub: "pollster", slug: ref.slug, q: ref.q ?? "" };
    case "f2028candidate":
      return { page: "f2028", sub: "candidate", slug: ref.slug, q: ref.q ?? "" };
    case "external":
      return null;
  }
}

/** `{ extra }` holding the non-empty values, or nothing (so routes without settings keep no `extra` key). */
function withExtra(vals: Record<string, string | null | undefined>): { extra?: Record<string, string> } {
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(vals)) if (v != null && v !== "") extra[k] = v;
  return Object.keys(extra).length ? { extra } : {};
}

/** The address of any datum: "#/race/2022-PA-house-07", or the URL itself for external refs. */
export function hrefFor(ref: DatumRef): string {
  if (ref.kind === "external") return ref.url;
  return toHash(routeFor(ref)!);
}

/** "PA", 7 -> "PA-07"; "AK", "AL" / "00" / 0 -> "AK-00" (the seat as in race ids). */
export function districtCode(state: string, district: string | number): string {
  return `${state.toUpperCase()}-${normDistrict(String(district)) ?? String(district)}`;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const PARTY_LABELS: Record<PartyCode, string> = { D: "Democratic", R: "Republican", G: "Green", L: "Libertarian", I: "Independent", O: "Other" };

/** Display labels for office slugs (src/lib/datafiles.ts OfficeDef.slug). Unknown slugs fall back to officeLabel()'s prettifier. */
export const OFFICE_LABELS: Record<string, string> = {
  president: "President",
  senate: "U.S. Senate",
  house: "U.S. House",
  governor: "Governor",
  legislature: "State legislature",
  lieutenant_governor: "Lieutenant Governor",
  attorney_general: "Attorney General",
  secretary_of_state: "Secretary of State",
  treasurer: "Treasurer",
  auditor: "Auditor",
  comptroller: "Comptroller",
  controller: "Controller",
  superintendent: "Superintendent of Public Instruction",
  insurance_commissioner: "Insurance Commissioner",
  agriculture_commissioner: "Agriculture Commissioner",
  labor_commissioner: "Labor Commissioner",
  land_commissioner: "Land Commissioner",
  public_service_commission: "Public Service Commission",
  railroad_commission: "Railroad Commission",
  corporation_commission: "Corporation Commission",
  supreme_court: "Supreme Court",
  appeals_court: "Court of Appeals",
  ballot_measure: "Ballot measures",
  retention: "Judicial retention",
  state_house: "State House",
  state_senate: "State Senate",
  local: "Local offices",
};

const SMALL = new Set(["of", "and", "the", "for", "in", "on", "at", "to"]);
/** "attorney_general" -> "Attorney General"; "local-alamance-county-sheriff" -> "Alamance County Sheriff". */
export function officeLabel(slug: string): string {
  if (OFFICE_LABELS[slug]) return OFFICE_LABELS[slug];
  const s = slug.replace(/^local-/, "").replace(/[_-]+/g, " ").trim();
  return s
    .split(" ")
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export const stateLabel = (code: string): string => (code === "US" ? "United States" : (STATE_NAMES[code] ?? code));
export const fipsState = (fips: string): string | null => STATE_BY_FIPS[fips.slice(0, 2)] ?? null;

const ORD = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd", "th", "th", "th", "th", "th", "th"][n % 10]);
/** "ME-2" -> "Maine's 2nd District"; "PA" -> "Pennsylvania". */
export function unitLabel(code: string): string {
  const [st, d] = code.split("-");
  if (!d) return stateLabel(st);
  return `${stateLabel(st)}'s ${d}${ORD(Number(d))} District`;
}

const isAtLarge = (d: string | undefined) => d != null && normDistrict(d) === AT_LARGE;

/** "NY-14" -> "New York's 14th District"; "AK-00" -> "Alaska at-large". */
export function districtLabel(code: string): string {
  const [st, d] = code.split("-");
  if (isAtLarge(d)) return `${stateLabel(st)} at-large`;
  const n = Number(d);
  return `${stateLabel(st)}'s ${n}${ORD(n)} District`;
}

/** "NY-14" -> "NY-14"; "AK-00" -> "AK at-large" (short form for crumbs and lists). */
export function districtShort(code: string): string {
  const [st, d] = code.split("-");
  return isAtLarge(d) ? `${st} at-large` : code;
}

// Display names the data has already given us, by slug (person ids from people.json, 2028 candidate slugs from the
// poll file). The loaders in src/lib/fetchData.ts fill it; slugLabel uses it before guessing from the slug.
const KNOWN_NAMES = new Map<string, string>();

/** Remember display labels by slug ([slug, label] pairs). The first label for a slug wins. */
export function rememberNames(pairs: Iterable<readonly [string, string]>): void {
  for (const [slug, label] of pairs) if (slug && label && !KNOWN_NAMES.has(slug)) KNOWN_NAMES.set(slug, label);
}

/** The key of one candidate's row on a race page (`cand` in a race link): the person id, else the name's slug. */
export function candAnchor(c: { pid?: string | null; name: string }): string {
  return c.pid || nameSlug(c.name);
}

/** The slug of a name, as 2028 candidate addresses use it: "JD Vance" -> "jd-vance", "Alexandria Ocasio-Cortez" -> "alexandria-ocasio-cortez". */
export function nameSlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** State suffix of a person slug ("bernie-sanders-vt" -> "VT"), or "". */
function slugState(parts: string[]): string {
  const last = parts[parts.length - 1];
  return parts.length > 1 && /^[a-z]{2}$/.test(last) && STATE_NAMES[last.toUpperCase()] ? last.toUpperCase() : "";
}

/** Spellings a plain capitalisation gets wrong. */
const WORD_CASE: Record<string, string> = {
  jr: "Jr.", sr: "Sr.", ii: "II", iii: "III", iv: "IV", st: "St.", dr: "Dr.",
  desantis: "DeSantis", dewine: "DeWine", delauro: "DeLauro", degette: "DeGette", devos: "DeVos", desaulnier: "DeSaulnier",
  dejoria: "DeJoria", lahood: "LaHood", lamalfa: "LaMalfa", lapolice: "LaPolice", lacivita: "LaCivita", yougov: "YouGov",
  mcmullin: "McMullin",
};

function wordCase(w: string, _i: number, all: string[]): string {
  if (WORD_CASE[w]) return WORD_CASE[w];
  if (w.length === 1) return all.length > 1 ? `${w.toUpperCase()}.` : w.toUpperCase(); // an initial: "john-f-kennedy" -> "John F. Kennedy"
  if (!/[aeiouy]/.test(w) && w.length <= 4) return w.toUpperCase(); // "jd", "tj", "cnn", "ssrs"
  if (/^mc[a-z]{2,}/.test(w)) return `Mc${w.charAt(2).toUpperCase()}${w.slice(3)}`;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/**
 * A readable label for a person, candidate or pollster slug until the page has the record: the data's display name when
 * a loader has seen it ("jd-vance-oh" -> "JD Vance (OH)"), else a careful guess ("ron-desantis-fl" -> "Ron DeSantis (FL)",
 * "jd-vance" -> "JD Vance", "mitch-mcconnell-ky" -> "Mitch McConnell (KY)").
 */
export function slugLabel(slug: string): string {
  const parts = slug.split("-").filter(Boolean);
  const st = slugState(parts);
  const known = KNOWN_NAMES.get(slug);
  if (known) return known;
  if (st) parts.pop();
  if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
  const name = parts.map(wordCase).join(" ");
  return st ? `${name} (${st})` : name;
}

/** The label to remember for a person (Person.id, Person.name): "JD Vance (OH)" for "jd-vance-oh". */
export function personLabel(id: string, name: string): string {
  const st = slugState(id.split("-").filter(Boolean));
  return st ? `${name} (${st})` : name;
}

export const F2028_LABELS: Record<F2028Plain | Chamber, string> = {
  main: "2028 forecast",
  national: "National polling average",
  ev: "Electoral votes",
  odds: "Odds and scenarios",
  primaries: "Primaries and delegates",
  approval: "Approval and favorability",
  markets: "Prediction markets",
  history: "Forecast history",
  embed: "Embeddable map",
  senate: "2028 Senate",
  house: "2028 House",
  governor: "2028 governors",
};

const CHAMBER_LABELS: Record<Chamber, string> = { senate: "U.S. Senate", house: "U.S. House", governor: "Governors" };

/** A race id split into its parts as far as the id alone allows (office slugs are matched against OFFICE_LABELS). */
export function splitRaceId(id: string): { year: number; state: string; office: string; seat: string; stage: "primary" | "runoff" | null; party: string } | null {
  const p = raceIdParts(id);
  if (!p) return null;
  const known = Object.keys(OFFICE_LABELS).sort((a, b) => b.length - a.length);
  const office = p.rest.startsWith("local-")
    ? p.rest.replace(/-(runoff|primary)(-[a-z])?$/, "")
    : (known.find((o) => p.rest === o || p.rest.startsWith(`${o}-`)) ?? p.rest.split("-")[0]);
  const tail = p.rest.slice(office.length).replace(/^-/, "");
  const bits = tail ? tail.split("-") : [];
  let party = "";
  if (bits.length > 1 && /^[a-z]$/.test(bits[bits.length - 1]) && /^(runoff|primary)$/.test(bits[bits.length - 2])) {
    const code = bits.pop()!.toUpperCase();
    party = PARTY_LABELS[code as PartyCode] ?? code;
  }
  const stage = bits.length && (bits[bits.length - 1] === "runoff" || bits[bits.length - 1] === "primary") ? (bits.pop() as "runoff" | "primary") : null;
  return { year: p.year, state: p.state, office, seat: bits.join("-"), stage, party };
}

/** Best label for a race id without its data: "2022 U.S. House, PA-07", "2002 Auditor Democratic runoff, Alabama". */
export function raceLabel(id: string): string {
  const p = splitRaceId(id);
  if (!p) return id;
  const { office, seat, party, stage } = p;
  const district = office === "house" && /^\d{2}$/.test(seat);
  const where = p.state === "US" ? "" : district ? `, ${districtShort(`${p.state}-${seat}`)}` : `, ${stateLabel(p.state)}`;
  const seatText = district ? "" : seat ? ` (${seat.replace(/-/g, " ")})` : "";
  return `${p.year} ${officeLabel(office)}${seatText}${party ? ` ${party}` : ""}${stage ? ` ${stage}` : ""}${where}`;
}

// ---------------------------------------------------------------------------
// Breadcrumbs and titles
// ---------------------------------------------------------------------------

export type Crumb = { label: string; href?: string };

const US: Crumb = { label: "United States", href: "#/us" };
const st = (code: string): Crumb => ({ label: stateLabel(code), href: `#/state/${code}` });
/** The scenario parameters every 2028 page shares (matchup, base, shifts, state picks); a sub-page's own view settings
 *  (?side=, ?rating=, ?sort=…) stay on that page and are not copied into its parent links. */
const SCENARIO_KEYS = new Set(["m", "b", "s", "rN", "rM", "rS", "rW", "o"]);
export function scenarioOnly(q: string): string {
  return (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((p) => {
      if (!p) return false;
      try {
        return SCENARIO_KEYS.has(decodeURIComponent(p.split("=")[0]));
      } catch {
        return false;
      }
    })
    .join("&");
}
const FC = (q: string): Crumb => {
  const s = scenarioOnly(q);
  return { label: "2028 forecast", href: `#/2028${s ? `?${s}` : ""}` };
};

/** The breadcrumb trail of a route; the last item is the current page (no href). Pages may refine it with usePageMeta. */
export function crumbsFor(r: Route): Crumb[] {
  switch (r.page) {
    case "us":
      return [{ label: "United States" }];
    case "state":
      return [US, { label: stateLabel(r.state) }];
    case "office":
      return r.state ? [US, st(r.state), { label: officeLabel(r.office) }] : [US, { label: officeLabel(r.office) }];
    case "series": {
      const label = r.series === "registration" ? "Registered voters" : "Turnout";
      return r.state === "US" ? [US, { label }] : [US, st(r.state), { label }];
    }
    case "race": {
      // US › State (that year) › Office in the state (or the local list) › District (House) › "<year>[ stage]".
      // The race page refines the last crumb once its data loads.
      const p = splitRaceId(r.id);
      if (!p) return [US, { label: r.id }];
      const trail: Crumb[] = [US];
      const local = p.office.startsWith("local-");
      if (p.state !== "US") trail.push({ label: stateLabel(p.state), href: `#/state/${p.state}?year=${p.year}` });
      if (local) trail.push({ label: `Local races ${p.year}`, href: `#/local/${p.state}/${p.year}` });
      else if (p.state !== "US") trail.push({ label: officeLabel(p.office), href: `#/state/${p.state}/office/${encodeURIComponent(p.office)}` });
      else trail.push({ label: officeLabel(p.office), href: `#/office/${encodeURIComponent(p.office)}` });
      if (p.office === "house" && /^\d{2}$/.test(p.seat)) trail.push({ label: districtShort(`${p.state}-${p.seat}`), href: `#/district/${p.state}-${p.seat}` });
      const stage = [p.party, p.stage].filter(Boolean).join(" ");
      trail.push({ label: local ? `${officeLabel(p.office)}${stage ? ` ${stage}` : ""}` : `${p.year}${stage ? ` ${stage}` : ""}` });
      return trail;
    }
    case "district": {
      const s = r.code.split("-")[0];
      return [US, st(s), { label: `${districtShort(r.code)}${r.era ? ` (${r.era} map)` : ""}` }];
    }
    case "candidate":
      return [US, { label: r.bioguide ? `Member ${r.bioguide}` : slugLabel(r.slug) }];
    case "party":
      return [US, { label: `${PARTY_LABELS[r.party]} Party` }];
    case "year":
      return [US, { label: `${r.year} elections` }];
    case "balance":
      return [US, { label: String(r.year), href: `#/year/${r.year}` }, { label: `${CHAMBER_LABELS[r.chamber]} balance of power` }];
    case "source":
      return r.id ? [US, { label: "Sources", href: "#/source" }, { label: r.id }] : [US, { label: "Sources" }];
    case "county": {
      const s = fipsState(r.fips);
      return s ? [US, st(s), { label: `County ${r.fips}` }] : [US, { label: `County ${r.fips}` }];
    }
    case "local":
      return [US, st(r.state), { label: `Local races ${r.year}` }];
    case "search":
      return [US, { label: "Search" }];
    case "f2028":
      switch (r.sub) {
        case "main":
          return [{ label: "2028 forecast" }];
        case "state":
          return [FC(r.q), { label: unitLabel(r.code) }];
        case "candidate":
          return [FC(r.q), { label: slugLabel(r.slug) }];
        case "poll":
          return [FC(r.q), { label: "National polls", href: `#/2028/national${scenarioOnly(r.q) ? `?${scenarioOnly(r.q)}` : ""}` }, { label: "Poll" }];
        case "pollster":
          return [FC(r.q), { label: slugLabel(r.slug) }];
        default:
          return [FC(r.q), { label: F2028_LABELS[r.sub] }];
      }
    case "notFound":
      return [US, { label: "Not found" }];
  }
}

/** The page title for a route (document.title adds " · Election Hub"). */
export function titleFor(r: Route): string {
  switch (r.page) {
    case "us":
      return `United States${r.office ? ` · ${officeLabel(r.office)}` : ""}${r.year ? ` ${r.year}` : ""}`;
    case "state":
      return `${stateLabel(r.state)}${r.office ? ` · ${officeLabel(r.office)}` : ""}${r.year ? ` ${r.year}` : ""}`;
    case "office":
      return r.state ? `${officeLabel(r.office)} · ${stateLabel(r.state)}` : `${officeLabel(r.office)} · every state`;
    case "series":
      return `${r.series === "registration" ? "Registered voters" : "Turnout"} · ${stateLabel(r.state)}`;
    case "race":
      return raceLabel(r.id);
    case "district":
      return `${districtShort(r.code)}${r.era ? ` (${r.era} map)` : ""} · ${districtLabel(r.code)}`;
    case "candidate":
      return r.bioguide ? `Member of Congress ${r.bioguide}` : slugLabel(r.slug);
    case "party":
      return `${PARTY_LABELS[r.party]} Party${r.office ? ` · ${officeLabel(r.office)}` : ""}${r.state ? ` · ${stateLabel(r.state)}` : ""}`;
    case "year":
      return `${r.year} elections`;
    case "balance":
      return `${r.year} ${CHAMBER_LABELS[r.chamber]} balance of power`;
    case "source":
      return r.id ? `Source: ${r.id}` : "Data sources";
    case "county": {
      const s = fipsState(r.fips);
      return `County ${r.fips}${s ? ` · ${stateLabel(s)}` : ""}`;
    }
    case "local":
      return `Local races · ${stateLabel(r.state)} ${r.year}`;
    case "search":
      return r.q ? `Search: ${r.q}` : "Search";
    case "f2028":
      switch (r.sub) {
        case "main":
          return "2028 presidential forecast";
        case "state":
          return `${unitLabel(r.code)} · 2028 forecast`;
        case "candidate":
          return `${slugLabel(r.slug)} · 2028`;
        case "poll":
          return `Poll ${r.id} · 2028`;
        case "pollster":
          return `${slugLabel(r.slug)} · 2028 polls`;
        default:
          return `${F2028_LABELS[r.sub]}${r.sub === "senate" || r.sub === "house" || r.sub === "governor" ? "" : " · 2028"}`;
      }
    case "notFound":
      return "Page not found";
  }
}

/** The state a route is about, for the header's state picker (null when none). */
export function stateOf(r: Route): string | null {
  switch (r.page) {
    case "state":
    case "local":
      return r.state;
    case "office":
      return r.state;
    case "series":
      return r.state === "US" ? null : r.state;
    case "district":
      return r.code.split("-")[0];
    case "race": {
      const p = raceIdParts(r.id);
      return p && p.state !== "US" ? p.state : null;
    }
    case "county":
      return fipsState(r.fips);
    case "party":
      return r.state && r.state !== "US" ? r.state : null;
    case "f2028":
      return r.sub === "state" ? r.code.split("-")[0] : null;
    default:
      return null;
  }
}
