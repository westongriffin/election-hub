import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SearchIndex } from "../lib/datafiles";
import { loadPolls2028, loadSearch, loadSearchMore } from "../lib/fetchData";
import { F2028_LABELS, OFFICE_LABELS, PARTY_LABELS, districtLabel, districtShort } from "../lib/links";
import { CHAMBERS, F2028_PLAIN, PARTY_CODES, STATE_BY_FIPS, STATE_TABLE, navigate, normDistrictCode, toHash } from "../lib/route";
import { SOURCES } from "../lib/sources";

type FileKind = SearchIndex["rows"][number][2];
/** The kinds in data/search.json plus the ones only this file builds (sources, 2028 pollsters). */
type Kind = FileKind | "source" | "pollster";
export type SearchRow = [label: string, href: string, kind: Kind, extra: string];

// ---------------------------------------------------------------------------
// Rows that exist without data/search.json: states and the route table.
// ---------------------------------------------------------------------------

const MAIN_OFFICES = ["president", "senate", "house", "governor", "legislature"];

let fallback: SearchRow[] | null = null;
/** States, offices, parties, years, balance pages, 2028 pages and sources. Always searched, with or without search.json. */
export function fallbackRows(): SearchRow[] {
  if (fallback) return fallback;
  const rows: SearchRow[] = [
    ["Past elections (United States)", "#/us", "page", "Results 1976–2026"],
    ["2028 presidential forecast", "#/2028", "page", "Polls, electoral map, scenarios"],
    ["Registered voters, United States", "#/us/registration", "page", "Official counts and survey rates"],
    ["Turnout, United States", "#/us/turnout", "page", "Voters and the eligible population"],
    ["Data sources", "#/source", "page", "Every dataset, license and coverage note"],
  ];
  for (const [code, name] of STATE_TABLE) rows.push([name, `#/state/${code}`, "state", code]);
  for (const o of MAIN_OFFICES) rows.push([OFFICE_LABELS[o], toHash({ page: "office", office: o, state: null, year: null }), "office", "Every state, every year"]);
  for (const p of PARTY_CODES) rows.push([`${PARTY_LABELS[p]} Party`, `#/party/${p}`, "page", "Votes, share and seats over time"]);
  for (let y = 2026; y >= 1976; y -= 2) rows.push([`${y} elections`, `#/year/${y}`, "page", "Every race on the ballot"]);
  for (const ch of CHAMBERS) rows.push([`${ch === "governor" ? "Governors" : ch === "senate" ? "U.S. Senate" : "U.S. House"} balance of power, 2026`, `#/balance/2026/${ch}`, "page", "Seat by seat"]);
  for (const sub of F2028_PLAIN) if (sub !== "main" && sub !== "embed") rows.push([`${F2028_LABELS[sub]} (2028)`, `#/2028/${sub}`, "page", "2028 forecast"]);
  for (const ch of CHAMBERS) rows.push([F2028_LABELS[ch], `#/2028/${ch}`, "page", "Seats up in 2028"]);
  for (const s of SOURCES) rows.push([sourceLabel(s.name, s.publisher), `#/source/${s.id}`, "source", "Data source"]);
  fallback = rows;
  return rows;
}

/** "Polymarket (international) prediction markets" stays as it is; "Votes (MEDSL)" gets its publisher only when the name lacks it. */
function sourceLabel(name: string, publisher: string | null | undefined): string {
  if (!publisher) return name;
  return norm(name).includes(norm(publisher)) ? name : `${name} (${publisher})`;
}

// ---------------------------------------------------------------------------
// 2028 candidates and pollsters (from data/polls-2028.json, loaded with the search index)
// ---------------------------------------------------------------------------

/** Most a 2028 candidate page gains over other matches of the same strength (the most-polled candidates get it all). */
const F2028_CANDIDATE_BONUS = 150;
let f2028Rows: SearchRow[] = [];
let f2028Load: Promise<SearchRow[]> | null = null;
/** How much each 2028 candidate is polled (head-to-heads count most), by candidate-page href: a tie-breaker. */
let f2028Weight = new Map<string, number>();

/** Rows for every 2028 candidate (#/2028/candidate/<slug>) and pollster (#/2028/pollster/<slug>). Loads once per session. */
export function load2028Rows(): Promise<SearchRow[]> {
  if (f2028Load) return f2028Load;
  f2028Load = Promise.all([loadPolls2028(), import("../lib/f2028-trends/polls")]).then(([r, mod]) => {
    if (r.status !== "ok") {
      f2028Load = null; // try again next time the index is wanted
      return f2028Rows;
    }
    const ix = mod.pollIndex(r.data);
    const rows: SearchRow[] = [];
    const cands = [...ix.candidates.values()].map((c) => ({ c, weight: c.matchups.length * 3 + c.primary.D.length + c.primary.R.length + (c.listing ? 2 : 0) }));
    cands.sort((a, b) => b.weight - a.weight);
    for (const { c } of cands) {
      const party = c.listing?.party ?? c.parties[0];
      const partyName = party ? PARTY_LABELS[party as keyof typeof PARTY_LABELS] : "";
      rows.push([c.name, toHash({ page: "f2028", sub: "candidate", slug: c.slug, q: "" }), "person", `2028 candidate${partyName ? ` · ${partyName}` : ""}`]);
    }
    for (const e of ix.pollsters.values()) {
      rows.push([e.name, toHash({ page: "f2028", sub: "pollster", slug: e.slug, q: "" }), "pollster", `2028 polls · ${e.releases.length} release${e.releases.length === 1 ? "" : "s"}`]);
    }
    f2028Rows = rows;
    f2028Weight = new Map(cands.map(({ c, weight }) => [toHash({ page: "f2028", sub: "candidate", slug: c.slug, q: "" }), weight]));
    return rows;
  }, () => {
    f2028Load = null;
    return f2028Rows;
  });
  return f2028Load;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

type Prepared = { row: SearchRow; label: string; words: string[]; extra: string[] };
const prepCache = new WeakMap<SearchRow[], Prepared[]>();
function prepare(rows: SearchRow[]): Prepared[] {
  const hit = prepCache.get(rows);
  if (hit) return hit;
  const out = rows.map((row) => {
    const label = norm(row[0]);
    return { row, label, words: label.split(" "), extra: norm(row[3] ?? "").split(" ") };
  });
  prepCache.set(rows, out);
  return out;
}

const KIND_BONUS: Record<Kind, number> = { state: 60, page: 40, office: 35, person: 25, source: 20, pollster: 20, district: 15, race: 5, county: 5 };

const OFFICE_WEIGHT: [RegExp, number][] = [
  [/\bpresident\b/i, 30],
  [/\b(senate|governor)\b/i, 15],
  [/\bhouse\b/i, 5],
];
/**
 * A person's prominence from their index row ("VT · Senate 1976–2024"): the office they ran for and how many years
 * they were on the ballot. Breaks ties between people with the same name match (Bernie Sanders before Alex Sanders).
 */
function prominence(row: SearchRow): number {
  if (row[2] !== "person") return 0;
  const f = f2028Weight.get(row[1]);
  // Scaled by how much the candidate is polled: JD Vance's 2028 page leads "vance", while Bernie Sanders (one primary
  // poll) keeps his own career page first.
  if (f != null) return Math.min(f, F2028_CANDIDATE_BONUS);
  const extra = row[3] ?? "";
  let w = 0;
  for (const [re, v] of OFFICE_WEIGHT) if (re.test(extra)) w = Math.max(w, v);
  const years = [...extra.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0]));
  if (years.length > 1) w += Math.min((Math.max(...years) - Math.min(...years)) / 2, 20);
  return w;
}

/** Name suffixes skipped when finding a person's surname ("Robert G. Flanders Jr." -> "flanders"). */
const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
function surname(words: string[]): string {
  for (let i = words.length - 1; i >= 0; i--) if (!SUFFIX.has(words[i])) return words[i];
  return words[words.length - 1] ?? "";
}

/** Rows built from the query itself: "PA-7" -> district, "2022" -> year, "42101" -> county, "pa" -> Pennsylvania. */
function smartRows(q: string): SearchRow[] {
  const s = q.trim();
  const out: SearchRow[] = [];
  const d = /^([A-Za-z]{2})[\s-]?(\d{1,2}|al|at[\s-]?large)$/i.exec(s);
  if (d) {
    const code = normDistrictCode(`${d[1]}-${d[2].replace(/\s+/g, "-")}`);
    if (code) out.push([`District ${districtShort(code)}`, `#/district/${code}`, "district", districtLabel(code)]);
  }
  if (/^\d{4}$/.test(s)) {
    const y = Number(s);
    if (y === 2028) out.push(["2028 presidential forecast", "#/2028", "page", "Polls, electoral map, scenarios"]);
    else if (y >= 1976 && y <= 2026 && y % 2 === 0) out.push([`${y} elections`, `#/year/${y}`, "page", "Every race on the ballot"]);
  }
  if (/^\d{5}$/.test(s) && STATE_BY_FIPS[s.slice(0, 2)]) out.push([`County ${s}`, `#/county/${s}`, "county", `FIPS ${s}`]);
  return out;
}

/** Rows from the on-demand files (local offices) rank below main-index rows that match as well. */
const LOCAL_PENALTY = 40;

/** Ranked matches for a query over the given rows (plus states and the route table), then the local rows if given. */
export function searchRows(query: string, rows: SearchRow[], limit = 8, local: SearchRow[] | SearchRow[][] = []): SearchRow[] {
  const q = norm(query);
  if (!q) return [];
  const tokens = q.split(" ");
  const scored: { row: SearchRow; score: number }[] = [];
  const seen = new Set<string>();
  for (const r0 of smartRows(query)) {
    // A FIPS code: use the county's name from the index ("Philadelphia County, PA") when it has one.
    const named = r0[2] === "county" ? rows.find((x) => x[1] === r0[1]) : undefined;
    const r: SearchRow = named ? [named[0], r0[1], "county", r0[3]] : r0;
    seen.add(r[1]);
    scored.push({ row: r, score: 2000 });
  }
  const consider = (list: Prepared[], penalty = 0) => {
    for (const p of list) {
      let s = 0;
      if (p.label === q) s = 1000;
      // A two-letter state code ("pa") finds the state.
      else if (p.row[2] === "state" && p.extra[0] === q) s = 900;
      else if (p.label.startsWith(q)) s = 800;
      // A person's surname ("sanders", "bernie sanders", "vance") counts like a prefix match: people are found by surname.
      else if (p.row[2] === "person" && tokens.every((t) => p.words.some((w) => w.startsWith(t))) && surname(p.words) === tokens[tokens.length - 1]) s = 800;
      else if (tokens.every((t) => p.words.some((w) => w.startsWith(t)))) s = 600;
      else if (tokens.every((t) => p.words.some((w) => w.startsWith(t)) || p.extra.some((w) => w === t || (t.length > 2 && w.startsWith(t))))) s = 450;
      else if (q.length > 2 && p.label.includes(q)) s = 300;
      if (!s) continue;
      const key = p.row[1];
      if (seen.has(key)) continue;
      seen.add(key);
      scored.push({ row: p.row, score: s + (KIND_BONUS[p.row[2]] ?? 0) + prominence(p.row) - Math.min(p.words.length, 20) - penalty });
    }
  };
  consider(prepare(fallbackRows()));
  if (f2028Rows.length) consider(prepare(f2028Rows));
  consider(prepare(rows));
  // One list (older callers) or one list per on-demand file, each prepared once.
  const lists: SearchRow[][] = local.length && Array.isArray(local[0]) && (local[0].length === 0 || Array.isArray(local[0][0])) ? (local as SearchRow[][]) : [local as SearchRow[]];
  for (const list of lists) if (list.length) consider(prepare(list), LOCAL_PENALTY);
  scored.sort((a, b) => b.score - a.score || a.row[0].localeCompare(b.row[0]));
  return scored.slice(0, limit).map((x) => x.row);
}

const KIND_LABEL: Record<Kind, string> = { person: "Person", state: "State", race: "Race", office: "Office", district: "District", county: "County", page: "Page", source: "Source", pollster: "Pollster" };
export const kindLabel = (k: Kind) => KIND_LABEL[k] ?? k;

type IndexStatus = "idle" | "loading" | "ok" | "missing" | "error";

/** Words that mark a query as about a local office or place, so the local index is worth loading at once. */
const LOCAL_WORDS = [
  "county", "city", "town", "township", "village", "borough", "parish", "municipal", "local", "council", "councilmember",
  "alderman", "aldermen", "selectman", "selectmen", "mayor", "sheriff", "coroner", "clerk", "assessor", "recorder", "register",
  "constable", "magistrate", "justice", "probate", "prosecuting", "prosecutor", "district attorney", "school", "schools", "board",
  "trustee", "trustees", "commissioner", "commissioners", "commission", "supervisor", "supervisors", "freeholder", "ward",
  "precinct", "utility", "pud", "water", "fire", "park", "parks", "library", "hospital", "levy", "bond", "tax", "sales",
];
const LOCAL_RE = new RegExp(`\\b(?:${LOCAL_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})\\b`, "i");
/** True when the query names a local office or place ("Wake County sheriff", "city council"). */
export const looksLocal = (q: string): boolean => LOCAL_RE.test(norm(q));

export type SearchIndexState = {
  /** Rows of data/search.json (empty until loaded, or when the file is missing). */
  rows: SearchRow[];
  status: IndexStatus;
  /** On-demand rows, one list per file: the files listed in search.json "more" (data/search-local.json, local
   *  offices) and the local-candidate file for the query's longest word (data/search-local-names/<k>.json). */
  local: SearchRow[][];
  localStatus: IndexStatus;
};

/** File key of the local-candidate names a query needs: the first two letters of its longest word ("baker" -> "ba"),
 *  as scripts/build-catalog.mjs splits them; null for queries with no word of two or more characters. */
export function nameShardKey(query: string): string | null {
  const w = norm(query)
    .split(" ")
    .filter((x) => x.length > 1)
    .sort((a, b) => b.length - a.length)[0];
  if (!w) return null;
  return /^[a-z]{2}/.test(w) ? w.slice(0, 2) : "0";
}
type LocalNames = { path: string; keys: string[] };
const NO_ROWS: SearchRow[] = [];

/**
 * Rows from data/search.json once loaded (empty when the file is missing; the fallback rows still work), plus the
 * on-demand files it lists in "more" (local offices) and "localNames" (local candidates, one small file per first two
 * letters of a name word). Those load when the query looks local (looksLocal) or when the main index finds fewer than
 * `few` matches for it, and stay loaded for the session.
 */
export function useSearchIndex(load: boolean, query = "", few = 3): SearchIndexState {
  const [main, setMain] = useState<{ rows: SearchRow[]; more: string[]; names: LocalNames | null; status: IndexStatus }>({ rows: [], more: [], names: null, status: "idle" });
  const [names, setNames] = useState<Record<string, { rows: SearchRow[]; status: IndexStatus }>>({});
  const [extra, setExtra] = useState<{ rows: SearchRow[]; status: IndexStatus }>({ rows: [], status: "idle" });
  const [, setF2028Count] = useState(f2028Rows.length);
  useEffect(() => {
    if (!load) return;
    let alive = true;
    void load2028Rows().then((rows) => alive && setF2028Count(rows.length));
    return () => {
      alive = false;
    };
  }, [load]);
  useEffect(() => {
    if (!load || main.status !== "idle") return;
    setMain({ rows: [], more: [], names: null, status: "loading" });
    void loadSearch().then((r) => {
      if (r.status !== "ok" || !Array.isArray(r.data.rows)) {
        setMain({ rows: [], more: [], names: null, status: r.status === "ok" ? "error" : r.status });
        return;
      }
      const ln = r.data.localNames;
      const namesOk = ln && typeof ln.path === "string" && ln.path.includes("{k}") && Array.isArray(ln.keys) ? { path: ln.path, keys: ln.keys.filter((k): k is string => typeof k === "string") } : null;
      setMain({ rows: r.data.rows, more: Array.isArray(r.data.more) ? r.data.more.filter((x): x is string => typeof x === "string") : [], names: namesOk, status: "ok" });
    });
  }, [load, main.status]);

  // Decide whether the local files are needed: only while they are not loaded yet, so typing stays cheap afterwards.
  const wantLocal = useMemo(() => {
    if (main.status !== "ok" || !main.more.length || extra.status !== "idle") return false;
    const q = norm(query);
    if (q.length < 3) return false;
    return looksLocal(q) || searchRows(query, main.rows, few).length < few;
  }, [main, extra.status, query, few]);

  useEffect(() => {
    if (!wantLocal) return;
    setExtra({ rows: [], status: "loading" });
    void Promise.all(main.more.map((path) => loadSearchMore(path))).then((all) => {
      const ok = all.filter((r) => r.status === "ok" && Array.isArray(r.data.rows));
      const rows = ok.flatMap((r) => (r.status === "ok" ? r.data.rows : []));
      // Errors are not cached by the loader: the next search box or search page tries again.
      const failed = all.find((r) => r.status === "error");
      setExtra({ rows, status: ok.length ? "ok" : failed ? "error" : "missing" });
    });
  }, [wantLocal, main.more]);

  // The local-candidate file for this query: needed on the same terms as the local offices, once per file.
  const nameKey = main.names ? nameShardKey(query) : null;
  const nameFile = nameKey && main.names?.keys.includes(nameKey) ? nameKey : null;
  const wantNames = useMemo(() => {
    if (!nameFile || names[nameFile] || main.status !== "ok") return false;
    const q = norm(query);
    if (q.length < 3) return false;
    return looksLocal(q) || searchRows(query, main.rows, few).length < few;
  }, [nameFile, names, main, query, few]);
  useEffect(() => {
    if (!wantNames || !nameFile || !main.names) return;
    const key = nameFile;
    setNames((m) => ({ ...m, [key]: { rows: [], status: "loading" } }));
    void loadSearchMore(main.names.path.replace("{k}", key)).then((r) =>
      setNames((m) => ({
        ...m,
        [key]: r.status === "ok" && Array.isArray(r.data.rows) ? { rows: r.data.rows, status: "ok" } : { rows: [], status: r.status === "ok" ? "error" : r.status },
      })),
    );
  }, [wantNames, nameFile, main.names]);
  const nameRows = nameFile ? (names[nameFile]?.rows ?? NO_ROWS) : NO_ROWS;
  const nameStatus = nameFile ? (names[nameFile]?.status ?? "idle") : "idle";
  const local = useMemo(() => [extra.rows, nameRows], [extra.rows, nameRows]);
  const localStatus: IndexStatus = extra.status === "loading" || nameStatus === "loading" ? "loading" : extra.status === "idle" ? nameStatus : extra.status;

  return { rows: main.rows, status: main.status, local, localStatus };
}

// ---------------------------------------------------------------------------
// Header search box: an ARIA 1.2 combobox with a listbox popup.
// ---------------------------------------------------------------------------

export function Search({ className }: { className?: string }) {
  const id = useId();
  const listId = `${id}-list`;
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [wanted, setWanted] = useState(false);
  const index = useSearchIndex(wanted, q);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchRows(q, index.rows, 8, index.local), [q, index.rows, index.local]);
  const showList = open && q.trim().length > 0;

  const go = (hash: string) => {
    setOpen(false);
    setActive(-1);
    setQ("");
    navigate(hash);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (results.length ? (a + 1) % results.length : -1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (results.length ? (a <= 0 ? results.length - 1 : a - 1) : -1));
    } else if (e.key === "Escape") {
      if (showList) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (q) {
        e.preventDefault();
        setQ("");
      }
    } else if (e.key === "Home" && showList && active >= 0) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && showList && active >= 0) {
      e.preventDefault();
      setActive(results.length - 1);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    if (showList && active >= 0 && results[active]) go(results[active][1]);
    else go(toHash({ page: "search", q: term }));
  };

  const optId = (i: number) => `${id}-opt-${i}`;
  const status = !showList ? "" : results.length ? `${results.length} suggestion${results.length === 1 ? "" : "s"}. Use the arrow keys to choose, Enter to open.` : "No suggestions. Press Enter to search.";

  return (
    <form className={`eh-search${className ? ` ${className}` : ""}`} role="search" aria-label="Site search" onSubmit={onSubmit}>
      <label htmlFor={`${id}-input`} className="sr-only">
        Search people, states, districts and races
      </label>
      <input
        ref={inputRef}
        id={`${id}-input`}
        className="eh-search-input"
        type="text"
        inputMode="search"
        enterKeyHint="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? optId(active) : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search people, states, races"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          setWanted(true);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} role="listbox" aria-label="Search suggestions" className="eh-search-list" hidden={!showList}>
        {showList
          ? results.map((r, i) => (
              <li
                key={r[1]}
                id={optId(i)}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => go(r[1])}
              >
                <span className="eh-search-label">{r[0]}</span>
                <span className="eh-search-extra">
                  {kindLabel(r[2])}
                  {r[3] ? ` · ${r[3]}` : ""}
                </span>
              </li>
            ))
          : null}
        {showList ? (
          <li
            id={optId(results.length)}
            role="option"
            aria-selected={false}
            className="eh-search-all"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => go(toHash({ page: "search", q: q.trim() }))}
          >
            {index.status === "loading" ? "Loading the full index… " : index.localStatus === "loading" ? "Loading local offices… " : ""}All results for “{q.trim()}”
          </li>
        ) : null}
      </ul>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </form>
  );
}
