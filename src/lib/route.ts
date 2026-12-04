// Hash routes for the whole site: a typed route table, parse/serialize (pure, tested by scripts/test-routes.mjs with
// Node type stripping), and a small browser store with push/replace navigation, scroll restoration and a React hook.
//
// Rules:
//   - Path segments name an entity (#/state/PA, #/race/2022-PA-house-07). A path change pushes a history entry.
//   - The query holds view settings (office, year, sort, filter, scenario). A query-only change replaces the entry.
//   - Unknown addresses parse to { page: "notFound" } (never a silent fall-back).
//   - Old links keep working: #/us?office=&year=, #/state/XX?office=&year=, #/2028?m=..., #2028.
//
// Only erasable TypeScript here (no enums, no parameter properties): Node imports this file directly.

import { useSyncExternalStore } from "react";

// ---------------------------------------------------------------------------
// States (static, so routing never needs the history dataset)
// ---------------------------------------------------------------------------

/** [code, name, 2-digit FIPS] for the 50 states and D.C. */
export const STATE_TABLE: readonly (readonly [string, string, string])[] = [
  ["AL", "Alabama", "01"], ["AK", "Alaska", "02"], ["AZ", "Arizona", "04"], ["AR", "Arkansas", "05"], ["CA", "California", "06"],
  ["CO", "Colorado", "08"], ["CT", "Connecticut", "09"], ["DE", "Delaware", "10"], ["DC", "District of Columbia", "11"],
  ["FL", "Florida", "12"], ["GA", "Georgia", "13"], ["HI", "Hawaii", "15"], ["ID", "Idaho", "16"], ["IL", "Illinois", "17"],
  ["IN", "Indiana", "18"], ["IA", "Iowa", "19"], ["KS", "Kansas", "20"], ["KY", "Kentucky", "21"], ["LA", "Louisiana", "22"],
  ["ME", "Maine", "23"], ["MD", "Maryland", "24"], ["MA", "Massachusetts", "25"], ["MI", "Michigan", "26"], ["MN", "Minnesota", "27"],
  ["MS", "Mississippi", "28"], ["MO", "Missouri", "29"], ["MT", "Montana", "30"], ["NE", "Nebraska", "31"], ["NV", "Nevada", "32"],
  ["NH", "New Hampshire", "33"], ["NJ", "New Jersey", "34"], ["NM", "New Mexico", "35"], ["NY", "New York", "36"],
  ["NC", "North Carolina", "37"], ["ND", "North Dakota", "38"], ["OH", "Ohio", "39"], ["OK", "Oklahoma", "40"], ["OR", "Oregon", "41"],
  ["PA", "Pennsylvania", "42"], ["RI", "Rhode Island", "44"], ["SC", "South Carolina", "45"], ["SD", "South Dakota", "46"],
  ["TN", "Tennessee", "47"], ["TX", "Texas", "48"], ["UT", "Utah", "49"], ["VT", "Vermont", "50"], ["VA", "Virginia", "51"],
  ["WA", "Washington", "53"], ["WV", "West Virginia", "54"], ["WI", "Wisconsin", "55"], ["WY", "Wyoming", "56"],
];
export const STATE_NAMES: Record<string, string> = Object.fromEntries(STATE_TABLE.map(([c, n]) => [c, n]));
export const STATE_BY_FIPS: Record<string, string> = Object.fromEntries(STATE_TABLE.map(([c, , f]) => [f, c]));
export const isStateCode = (s: string): boolean => Object.prototype.hasOwnProperty.call(STATE_NAMES, s);

// ---------------------------------------------------------------------------
// Route table
// ---------------------------------------------------------------------------

export type PartyCode = "D" | "R" | "G" | "L" | "I" | "O";
export const PARTY_CODES: readonly PartyCode[] = ["D", "R", "G", "L", "I", "O"];
export type Chamber = "senate" | "house" | "governor";
export const CHAMBERS: readonly Chamber[] = ["senate", "house", "governor"];
export type SeriesKind = "registration" | "turnout";

/** Other query parameters (sort, filter, toggles) kept verbatim so pages can add view settings without touching this file. */
export type Extra = Record<string, string>;

/** 2028 sub-pages without an argument. "main" is #/2028 itself. */
export type F2028Plain = "main" | "national" | "ev" | "odds" | "primaries" | "approval" | "markets" | "history" | "embed";
export const F2028_PLAIN: readonly F2028Plain[] = ["main", "national", "ev", "odds", "primaries", "approval", "markets", "history", "embed"];

/** Every 2028 route carries the raw scenario query `q` (m, b, s, rN.., o, plus view settings), without "?". */
export type F2028Route =
  | { [S in F2028Plain]: { page: "f2028"; sub: S; q: string } }[F2028Plain]
  | { [S in Chamber]: { page: "f2028"; sub: S; q: string } }[Chamber]
  | { page: "f2028"; sub: "state"; code: string; q: string }
  | { page: "f2028"; sub: "candidate"; slug: string; q: string }
  | { page: "f2028"; sub: "poll"; id: string; q: string }
  | { page: "f2028"; sub: "pollster"; slug: string; q: string };

export type Route =
  /** #/us?office=&year=  National history view. office/year are raw (the history page validates them). */
  | { page: "us"; office: string | null; year: number | null; extra?: Extra }
  /** #/state/XX?office=&year= */
  | { page: "state"; state: string; office: string | null; year: number | null; extra?: Extra }
  /** #/office/<o>?year=  or, with a state, #/state/XX/office/<o>?year= (every year of one office in one state). */
  | { page: "office"; office: string; state: string | null; year: number | null; extra?: Extra }
  /** #/state/XX/registration, #/state/XX/turnout, #/us/registration, #/us/turnout (state "US"). */
  | { page: "series"; state: string; series: SeriesKind; extra?: Extra }
  /** #/race/<canonical id> (any id in the data, e.g. 2002-AL-auditor-runoff-d). The path form
   *  #/race/<juris>/<office>/<year>[/<part>...] is also accepted: the parts are joined with "-" ("special/runoff" ->
   *  "-special-runoff"), so it can spell any id too; hrefFor always emits the id form. */
  | { page: "race"; id: string; extra?: Extra }
  /** #/district/XX-NN[?era=YYYY]  (NN is two digits, as the seat in race ids: at-large seats are "00", shown as "at-large";
   *  "AL", "at-large" and "0" are accepted and rewritten to "00"). */
  | { page: "district"; code: string; era: number | null; extra?: Extra }
  /** #/candidate/<slug>  or  #/candidate/bioguide/<id> (resolved by the candidate page). */
  | { page: "candidate"; slug: string; bioguide: string | null; extra?: Extra }
  /** #/party/<P>?office=&year=&state= */
  | { page: "party"; party: PartyCode; office: string | null; year: number | null; state: string | null; extra?: Extra }
  /** #/year/<YYYY> */
  | { page: "year"; year: number; extra?: Extra }
  /** #/balance/<year>/<chamber>?party=&status= */
  | { page: "balance"; year: number; chamber: Chamber; party: string | null; status: string | null; extra?: Extra }
  /** #/source/<id>; #/source alone lists every source. */
  | { page: "source"; id: string | null; extra?: Extra }
  /** #/county/<5-digit FIPS>?office=&year= */
  | { page: "county"; fips: string; office: string | null; year: number | null; extra?: Extra }
  /** #/local/XX/<year> */
  | { page: "local"; state: string; year: number; extra?: Extra }
  /** #/search?q= */
  | { page: "search"; q: string; extra?: Extra }
  | F2028Route
  /** Anything else. `hash` is the address as given. */
  | { page: "notFound"; hash: string; reason?: string };

export type PageName = Route["page"];
/** The route type of one page, for page props: `{ route: RouteOf<"race"> }`. */
export type RouteOf<P extends PageName> = Extract<Route, { page: P }>;
export type F2028Of<S extends F2028Route["sub"]> = Extract<F2028Route, { sub: S }>;

export const HOME: Route = { page: "us", office: null, year: null };

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

const YEAR_RE = /^\d{4}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_.-]*$/;
const OFFICE_RE = /^[a-z0-9][a-z0-9_-]*$/;

function year(s: string | null | undefined): number | null {
  if (s == null || !YEAR_RE.test(s)) return null;
  const y = Number(s);
  return y >= 1788 && y <= 2100 ? y : null;
}

function nf(hash: string, reason?: string): Route {
  return reason ? { page: "notFound", hash, reason } : { page: "notFound", hash };
}

/** Pull known keys out of the query; everything else goes to `extra` (absent when empty). */
function takeQuery(params: URLSearchParams, known: string[]): { get: (k: string) => string | null; extra?: Extra } {
  const got: Record<string, string> = {};
  const extra: Extra = {};
  let any = false;
  params.forEach((v, k) => {
    if (known.includes(k)) {
      if (!(k in got)) got[k] = v;
    } else if (!(k in extra)) {
      extra[k] = v;
      any = true;
    }
  });
  return { get: (k) => (k in got && got[k] !== "" ? got[k] : null), ...(any ? { extra } : {}) };
}

/** The at-large House seat, as in race ids ("2022-AK-house-00") and district codes ("AK-00"). Display it as "at-large". */
export const AT_LARGE = "00";

/** "07" / "7" / "al" / "at-large" / "0" -> "07" / "07" / "00" / "00" / "00" (null when not a district). */
export function normDistrict(d: string): string | null {
  const s = d.trim().toUpperCase();
  if (s === "AL" || s === "AT-LARGE" || s === "ATLARGE" || s === "00" || s === "0") return AT_LARGE;
  if (!/^\d{1,2}$/.test(s)) return null;
  return s.padStart(2, "0");
}

/** "ny-14" -> "NY-14"; "ak-al" -> "AK-00"; null when invalid. */
export function normDistrictCode(code: string): string | null {
  const m = /^([A-Za-z]{2})-([A-Za-z0-9-]+)$/.exec(code);
  if (!m) return null;
  const st = m[1].toUpperCase();
  const d = normDistrict(m[2]);
  return isStateCode(st) && d ? `${st}-${d}` : null;
}

/** "me-2" / "PA" -> "ME-2" / "PA" for 2028 units (states, D.C., Maine and Nebraska districts). */
export function normUnitCode(code: string): string | null {
  const m = /^([A-Za-z]{2})(?:-(\d))?$/.exec(code);
  if (!m) return null;
  const st = m[1].toUpperCase();
  if (!isStateCode(st)) return null;
  return m[2] ? `${st}-${m[2]}` : st;
}

/**
 * Canonical race id from parts: "<year>-<STATE>-<office>[-<seat>][-<stage>][-<party>]" (stage omitted for general
 * elections; party only for a party's primary or runoff, lower case). House seats are two digits, at-large "00".
 * e.g. raceId({year: 2020, state: "GA", office: "senate", seat: "special", stage: "runoff"}) === "2020-GA-senate-special-runoff",
 * raceId({year: 2002, state: "AL", office: "auditor", stage: "runoff", party: "D"}) === "2002-AL-auditor-runoff-d".
 */
export function raceId(p: {
  year: number;
  state: string;
  office: string;
  seat?: string | null;
  stage?: "general" | "primary" | "runoff" | null;
  party?: string | null;
}): string {
  const seat = p.seat && p.office === "house" ? (normDistrict(p.seat) ?? p.seat) : p.seat;
  const stage = p.stage && p.stage !== "general" ? `-${p.stage}` : "";
  const party = stage && p.party ? `-${p.party.toLowerCase()}` : "";
  return `${p.year}-${p.state.toUpperCase()}-${p.office}${seat ? `-${seat}` : ""}${stage}${party}`;
}

/** Year and state of a race id (the rest is office, seat and stage, which only the data can split reliably). */
export function raceIdParts(id: string): { year: number; state: string; rest: string } | null {
  const m = /^(\d{4})-([A-Z]{2})-(.+)$/.exec(id);
  return m ? { year: Number(m[1]), state: m[2], rest: m[3] } : null;
}

const RACE_ID_RE = /^(\d{4})-([A-Za-z]{2})-([A-Za-z0-9][A-Za-z0-9_.-]*)$/;
const PART_RE = /^[a-z0-9][a-z0-9_.]*(?:-[a-z0-9_.]+)*$/;
/** Most parts after juris/office/year in the path form (seat, "special", stage, party: 2002/al/auditor/chapman/runoff/r). */
const MAX_RACE_PARTS = 4;

/** House seats: "7" -> "07", "al" / "at-large" / "0" -> "00". Other offices keep their seat as written. */
function raceRest(office: string, parts: string[]): string[] {
  const out = parts.map((s) => s.toLowerCase());
  if (office === "house" && out.length) {
    // "at-large" is one path part but two id words; normalise it before joining.
    const d = normDistrict(out[0]);
    if (d) out[0] = d;
  }
  return out;
}

function parseRace(segs: string[]): string | null {
  if (segs.length === 1) {
    // The canonical form: the id itself. Every id in the data files matches this (tested in scripts/test-routes.mjs).
    const m = RACE_ID_RE.exec(segs[0]);
    if (!m || year(m[1]) == null) return null;
    const st = m[2].toUpperCase();
    if (st !== "US" && !isStateCode(st)) return null;
    let rest = m[3].toLowerCase();
    // "2022-AK-house-al" / "-at-large" -> "2022-AK-house-00".
    rest = rest.replace(/^house-(?:al|at-large|0)(?=-|$)/, `house-${AT_LARGE}`).replace(/^house-(\d)(?=-|$)/, "house-0$1");
    return `${m[1]}-${st}-${rest}`;
  }
  // Path form: juris/office/year[/part...]. The parts are joined with "-", so any id can be spelled as a path:
  // #/race/GA/public_service_commission/2025/district-2/special -> 2025-GA-public_service_commission-district-2-special.
  if (segs.length < 3 || segs.length > 3 + MAX_RACE_PARTS) return null;
  const st = segs[0].toUpperCase();
  if (st !== "US" && !isStateCode(st)) return null;
  const office = segs[1].toLowerCase();
  const y = year(segs[2]);
  if (!OFFICE_RE.test(office) || y == null) return null;
  let rest = raceRest(office, segs.slice(3));
  if (rest.some((s) => !PART_RE.test(s))) return null;
  // A trailing "general" is the default stage (omitted from ids).
  if (rest.length && rest[rest.length - 1] === "general") rest = rest.slice(0, -1);
  if (rest.some((s) => s === "general")) return null;
  return `${y}-${st}-${office}${rest.length ? `-${rest.join("-")}` : ""}`;
}

function parseF2028(segs: string[], q: string, hash: string): Route {
  if (segs.length === 0) return { page: "f2028", sub: "main", q };
  const [a, b, ...more] = segs;
  if (more.length) return nf(hash);
  if (b == null) {
    if ((F2028_PLAIN as readonly string[]).includes(a) && a !== "main") return { page: "f2028", sub: a as F2028Plain, q } as F2028Route;
    if ((CHAMBERS as readonly string[]).includes(a)) return { page: "f2028", sub: a as Chamber, q } as F2028Route;
    return nf(hash);
  }
  if (a === "state") {
    const code = normUnitCode(b);
    return code ? { page: "f2028", sub: "state", code, q } : nf(hash, "Not a 2028 state or district code.");
  }
  if (a === "candidate" && SLUG_RE.test(b.toLowerCase())) return { page: "f2028", sub: "candidate", slug: b.toLowerCase(), q };
  if (a === "pollster" && SLUG_RE.test(b.toLowerCase())) return { page: "f2028", sub: "pollster", slug: b.toLowerCase(), q };
  if (a === "poll" && b.length > 0 && b.length <= 200) return { page: "f2028", sub: "poll", id: b, q };
  return nf(hash);
}

/** Parse a location hash ("#/state/PA?office=senate&year=2022") into a Route. Never throws. */
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const qi = raw.indexOf("?");
  const pathPart = (qi >= 0 ? raw.slice(0, qi) : raw).replace(/^\/+/, "");
  const query = qi >= 0 ? raw.slice(qi + 1) : "";
  let segs: string[];
  try {
    segs = pathPart.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return nf(hash, "The address is not valid.");
  }
  const params = new URLSearchParams(query);
  const head = segs[0]?.toLowerCase();

  if (segs.length === 0) {
    // "#", "#/", "" and "#/?office=senate" are the national page.
    const p = takeQuery(params, ["office", "year"]);
    return { page: "us", office: p.get("office"), year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
  }

  switch (head) {
    case "us": {
      if (segs.length === 1) {
        const p = takeQuery(params, ["office", "year"]);
        return { page: "us", office: p.get("office"), year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
      }
      if (segs.length === 2 && (segs[1] === "registration" || segs[1] === "turnout")) {
        const p = takeQuery(params, []);
        return { page: "series", state: "US", series: segs[1], ...(p.extra ? { extra: p.extra } : {}) };
      }
      return nf(hash);
    }
    case "state": {
      const st = segs[1]?.toUpperCase();
      if (!st || !isStateCode(st)) return nf(hash, st ? `"${segs[1]}" is not a state code.` : undefined);
      if (segs.length === 2) {
        const p = takeQuery(params, ["office", "year"]);
        return { page: "state", state: st, office: p.get("office"), year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
      }
      if (segs.length === 3 && (segs[2] === "registration" || segs[2] === "turnout")) {
        const p = takeQuery(params, []);
        return { page: "series", state: st, series: segs[2], ...(p.extra ? { extra: p.extra } : {}) };
      }
      if (segs.length === 4 && segs[2] === "office" && OFFICE_RE.test(segs[3].toLowerCase())) {
        const p = takeQuery(params, ["year"]);
        return { page: "office", office: segs[3].toLowerCase(), state: st, year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
      }
      if (segs.length === 4 && segs[2] === "local" && year(segs[3]) != null) {
        // Alias of #/local/XX/YYYY.
        const p = takeQuery(params, []);
        return { page: "local", state: st, year: year(segs[3])!, ...(p.extra ? { extra: p.extra } : {}) };
      }
      return nf(hash);
    }
    case "office": {
      if (segs.length !== 2 || !OFFICE_RE.test(segs[1].toLowerCase())) return nf(hash);
      const p = takeQuery(params, ["year"]);
      return { page: "office", office: segs[1].toLowerCase(), state: null, year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "race": {
      const id = parseRace(segs.slice(1));
      if (!id) return nf(hash, "Not a race address. Races look like #/race/2022-PA-house-07 or #/race/PA/house/2022/07.");
      const p = takeQuery(params, []);
      return { page: "race", id, ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "district": {
      const code = segs.length === 2 ? normDistrictCode(segs[1]) : null;
      if (!code) return nf(hash, "Not a district code. Districts look like #/district/NY-14.");
      const p = takeQuery(params, ["era"]);
      return { page: "district", code, era: year(p.get("era")), ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "candidate": {
      const p = takeQuery(params, []);
      const ex = p.extra ? { extra: p.extra } : {};
      if (segs.length === 2 && SLUG_RE.test(segs[1].toLowerCase())) return { page: "candidate", slug: segs[1].toLowerCase(), bioguide: null, ...ex };
      if (segs.length === 3 && segs[1] === "bioguide" && /^[A-Za-z]\d{6}$/.test(segs[2]))
        return { page: "candidate", slug: "", bioguide: segs[2].toUpperCase(), ...ex };
      return nf(hash);
    }
    case "party": {
      const pc = segs[1]?.toUpperCase() as PartyCode | undefined;
      if (segs.length !== 2 || !pc || !PARTY_CODES.includes(pc)) return nf(hash, "Parties are D, R, G, L, I and O.");
      const p = takeQuery(params, ["office", "year", "state"]);
      const st = p.get("state")?.toUpperCase() ?? null;
      return {
        page: "party",
        party: pc,
        office: p.get("office"),
        year: year(p.get("year")),
        state: st && (isStateCode(st) || st === "US") ? st : null,
        ...(p.extra ? { extra: p.extra } : {}),
      };
    }
    case "year": {
      const y = segs.length === 2 ? year(segs[1]) : null;
      if (y == null) return nf(hash);
      const p = takeQuery(params, []);
      return { page: "year", year: y, ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "balance": {
      const y = year(segs[1]);
      const ch = segs[2]?.toLowerCase() as Chamber | undefined;
      if (segs.length !== 3 || y == null || !ch || !CHAMBERS.includes(ch)) return nf(hash);
      const p = takeQuery(params, ["party", "status"]);
      return { page: "balance", year: y, chamber: ch, party: p.get("party"), status: p.get("status"), ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "source":
    case "sources": {
      const p = takeQuery(params, []);
      const ex = p.extra ? { extra: p.extra } : {};
      if (segs.length === 1) return { page: "source", id: null, ...ex };
      if (segs.length === 2 && SLUG_RE.test(segs[1].toLowerCase())) return { page: "source", id: segs[1].toLowerCase(), ...ex };
      return nf(hash);
    }
    case "county":
    case "place": {
      if (segs.length !== 2 || !/^\d{5}$/.test(segs[1]) || !STATE_BY_FIPS[segs[1].slice(0, 2)]) return nf(hash, "Counties use a 5-digit FIPS code, e.g. #/county/42101.");
      const p = takeQuery(params, ["office", "year"]);
      return { page: "county", fips: segs[1], office: p.get("office"), year: year(p.get("year")), ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "local": {
      const st = segs[1]?.toUpperCase();
      const y = year(segs[2]);
      if (segs.length !== 3 || !st || !isStateCode(st) || y == null) return nf(hash);
      const p = takeQuery(params, []);
      return { page: "local", state: st, year: y, ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "search": {
      if (segs.length !== 1) return nf(hash);
      const p = takeQuery(params, ["q"]);
      return { page: "search", q: params.get("q") ?? "", ...(p.extra ? { extra: p.extra } : {}) };
    }
    case "2028":
      return parseF2028(segs.slice(1).map((s, i) => (i === 0 ? s.toLowerCase() : s)), query, hash);
    case "poll":
      // #/poll/<id> and #/pollster/<slug> from the inventory draft live under #/2028.
      return segs.length === 2 ? { page: "f2028", sub: "poll", id: segs[1], q: "" } : nf(hash);
    case "pollster":
      return segs.length === 2 && SLUG_RE.test(segs[1].toLowerCase()) ? { page: "f2028", sub: "pollster", slug: segs[1].toLowerCase(), q: "" } : nf(hash);
    default:
      return nf(hash);
  }
}

// ---------------------------------------------------------------------------
// Serialize
// ---------------------------------------------------------------------------

const enc = (s: string) => encodeURIComponent(s);

function qs(pairs: [string, string | number | null | undefined][], extra?: Extra): string {
  const p = new URLSearchParams();
  for (const [k, v] of pairs) if (v != null && v !== "") p.set(k, String(v));
  if (extra) for (const [k, v] of Object.entries(extra)) if (!p.has(k)) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** The address of a route ("#/state/PA?office=senate&year=2022"). parseHash(toHash(r)) deep-equals r for valid routes. */
export function toHash(r: Route): string {
  switch (r.page) {
    case "us":
      return `#/us${qs([["office", r.office], ["year", r.year]], r.extra)}`;
    case "state":
      return `#/state/${r.state}${qs([["office", r.office], ["year", r.year]], r.extra)}`;
    case "office":
      return `${r.state ? `#/state/${r.state}/office/` : "#/office/"}${enc(r.office)}${qs([["year", r.year]], r.extra)}`;
    case "series":
      return `${r.state === "US" ? "#/us" : `#/state/${r.state}`}/${r.series}${qs([], r.extra)}`;
    case "race":
      return `#/race/${enc(r.id)}${qs([], r.extra)}`;
    case "district":
      return `#/district/${r.code}${qs([["era", r.era]], r.extra)}`;
    case "candidate":
      return `${r.bioguide ? `#/candidate/bioguide/${r.bioguide}` : `#/candidate/${enc(r.slug)}`}${qs([], r.extra)}`;
    case "party":
      return `#/party/${r.party}${qs([["office", r.office], ["year", r.year], ["state", r.state]], r.extra)}`;
    case "year":
      return `#/year/${r.year}${qs([], r.extra)}`;
    case "balance":
      return `#/balance/${r.year}/${r.chamber}${qs([["party", r.party], ["status", r.status]], r.extra)}`;
    case "source":
      return `#/source${r.id ? `/${enc(r.id)}` : ""}${qs([], r.extra)}`;
    case "county":
      return `#/county/${r.fips}${qs([["office", r.office], ["year", r.year]], r.extra)}`;
    case "local":
      return `#/local/${r.state}/${r.year}${qs([], r.extra)}`;
    case "search":
      return `#/search${qs([["q", r.q]], r.extra)}`;
    case "f2028": {
      const q = r.q ? `?${r.q}` : "";
      switch (r.sub) {
        case "main":
          return `#/2028${q}`;
        case "state":
          return `#/2028/state/${r.code}${q}`;
        case "candidate":
          return `#/2028/candidate/${enc(r.slug)}${q}`;
        case "poll":
          return `#/2028/poll/${enc(r.id)}${q}`;
        case "pollster":
          return `#/2028/pollster/${enc(r.slug)}${q}`;
        default:
          return `#/2028/${r.sub}${q}`;
      }
    }
    case "notFound":
      return r.hash.startsWith("#") ? r.hash : `#${r.hash}`;
  }
}

/** The address without its query: two routes with the same pathKey are the same entity (a view tweak, not a new page). */
export function pathKey(r: Route): string {
  const h = toHash(r);
  const i = h.indexOf("?");
  return i >= 0 ? h.slice(0, i) : h;
}

// ---------------------------------------------------------------------------
// 2028 forecast helpers (kept for src/pages/Forecast2028.tsx)
// ---------------------------------------------------------------------------

export const FORECAST_HASH = "#/2028";

/** True for "#/2028", "#2028", "#/2028?…" and "#/2028/…". */
export function isForecastHash(hash: string): boolean {
  return /^#\/?2028(?:[/?]|$)/.test(hash);
}

/** The scenario query of a forecast hash, without "?" ("" when there is none). */
export function forecastQuery(hash: string): string {
  if (!isForecastHash(hash)) return "";
  const i = hash.indexOf("?");
  return i >= 0 ? hash.slice(i + 1) : "";
}

/** Rewrite the forecast scenario in the address without adding a history entry (no hashchange fires). */
export function replaceForecastQuery(query: string): void {
  const hash = query ? `${FORECAST_HASH}?${query}` : FORECAST_HASH;
  if (window.location.hash === hash) return;
  // Only the main forecast page rewrites its scenario; a sub-page keeps its own path.
  if (parseHash(window.location.hash).page === "f2028" && (parseHash(window.location.hash) as F2028Route).sub !== "main") return;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
}

// ---------------------------------------------------------------------------
// Browser store: navigation, scroll restoration, React hook
// ---------------------------------------------------------------------------

/** How the current route was reached. "pop" is Back/Forward; "push" a new entry (link or navigate); "replace" a view tweak. */
export type NavKind = "initial" | "push" | "replace" | "pop";
export type RouteSnapshot = {
  route: Route;
  hash: string;
  kind: NavKind;
  /** Increments on every change. */
  seq: number;
  /** For Back/Forward: the scroll position saved for the entry, read before the new page rendered. */
  restoreY: number | null;
};

const hasWindow = typeof window !== "undefined" && typeof window.addEventListener === "function";
const listeners = new Set<() => void>();
let snap: RouteSnapshot | null = null;
let seq = 0;
/** Scroll position per history entry key (history.state.k), kept in sessionStorage across reloads. */
const scrollByKey = new Map<string, number>();
let started = false;
const SERVER_SNAP: RouteSnapshot = { route: HOME, hash: "", kind: "initial", seq: 0, restoreY: null };

type HState = { k?: string } & Record<string, unknown>;
const newKey = () => Math.random().toString(36).slice(2, 10);
const entryKey = (): string | undefined => {
  const s = window.history.state as HState | null;
  return s && typeof s === "object" && typeof s.k === "string" ? s.k : undefined;
};
function ensureKey(): string {
  const k = entryKey();
  if (k) return k;
  const key = newKey();
  const s = (window.history.state as HState | null) ?? {};
  window.history.replaceState({ ...s, k: key }, "");
  scrollByKey.set(key, 0);
  return key;
}

function setSnap(kind: NavKind, restoreY: number | null = null) {
  const hash = window.location.hash;
  seq += 1;
  snap = { route: parseHash(hash), hash, kind, seq, restoreY };
  for (const l of listeners) l();
}

function start() {
  if (started || !hasWindow) return;
  started = true;
  try {
    window.history.scrollRestoration = "manual";
  } catch {
    /* old browsers */
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem("eh-scroll") ?? "{}") as Record<string, number>;
    for (const [k, v] of Object.entries(saved)) scrollByKey.set(k, v);
  } catch {
    /* private mode */
  }
  let currentKey = ensureKey();
  window.addEventListener(
    "scroll",
    () => {
      scrollByKey.set(currentKey, window.scrollY);
    },
    { passive: true },
  );
  window.addEventListener("pagehide", () => {
    try {
      const obj = Object.fromEntries([...scrollByKey].slice(-50));
      sessionStorage.setItem("eh-scroll", JSON.stringify(obj));
    } catch {
      /* ignore */
    }
  });
  // Links, typed addresses and Back/Forward all end here. A new entry has no key yet.
  const onChange = () => {
    if (snap && window.location.hash === snap.hash) return;
    const k = entryKey();
    const kind: NavKind = k && scrollByKey.has(k) ? "pop" : "push";
    const restoreY = kind === "pop" && k ? (scrollByKey.get(k) ?? 0) : null;
    currentKey = k ?? ensureKey();
    canonicalise();
    if (snap && window.location.hash === snap.hash) return;
    setSnap(kind, restoreY);
  };
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  canonicalise();
}

/** The canonical spelling of an address, or null when it is already canonical or not a known page. */
export function canonicalHash(hash: string): string | null {
  const r = parseHash(hash);
  if (r.page === "notFound") return null;
  const canon = toHash(r);
  return canon !== hash ? canon : null;
}

/**
 * Rewrite the address to its canonical spelling without a new entry: upper-case codes ("#/state/pa", "#/2028/state/me-2"),
 * "#/" -> "#/us", "#/district/AK-AL" -> "#/district/AK-00", "#/poll/x" -> "#/2028/poll/x", "#2028" -> "#/2028".
 * The 2028 scenario query is kept byte for byte.
 */
function canonicalise() {
  const canon = canonicalHash(window.location.hash);
  if (canon) window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${canon}`);
}

function subscribe(cb: () => void) {
  start();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The current route. Re-parses when the address changed behind the store's back (e.g. replaceForecastQuery). */
export function getRouteSnapshot(): RouteSnapshot {
  if (!hasWindow) return SERVER_SNAP;
  start();
  if (!snap) {
    snap = { route: parseHash(window.location.hash), hash: window.location.hash, kind: "initial", seq, restoreY: savedScroll() };
  } else if (snap.hash !== window.location.hash) {
    seq += 1;
    snap = { route: parseHash(window.location.hash), hash: window.location.hash, kind: "replace", seq, restoreY: null };
  }
  return snap;
}

/** Saved scroll position of the current history entry (for Back/Forward), or null. */
export function savedScroll(): number | null {
  if (!hasWindow) return null;
  const k = entryKey();
  return k != null && scrollByKey.has(k) ? scrollByKey.get(k)! : null;
}

/**
 * Go to a route or hash. By default a path change pushes a history entry and a query-only change (a view tweak)
 * replaces the current one; pass { replace: true } to force replacing (redirects, corrections).
 */
export function navigate(to: Route | string, opts: { replace?: boolean } = {}): void {
  if (!hasWindow) return;
  const given = typeof to === "string" ? (to.startsWith("#") ? to : `#${to}`) : toHash(to);
  const hash = canonicalHash(given) ?? given;
  if (hash === window.location.hash) return;
  const next = parseHash(hash);
  const cur = parseHash(window.location.hash);
  const replace = opts.replace ?? pathKey(next) === pathKey(cur);
  if (replace) {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
    setSnap("replace");
  } else {
    // Assigning location.hash adds an entry and fires hashchange, which the store turns into a "push".
    window.location.hash = hash;
  }
}

/** Patch the current route's view settings (replaces the entry). */
export function updateRoute(patch: (r: Route) => Route): void {
  navigate(patch(getRouteSnapshot().route), { replace: true });
}

/** The current route snapshot (route, hash, how it was reached). */
export function useRouteSnapshot(): RouteSnapshot {
  return useSyncExternalStore(subscribe, getRouteSnapshot, getRouteSnapshot);
}

/** The current route. */
export function useRoute(): Route {
  return useRouteSnapshot().route;
}
