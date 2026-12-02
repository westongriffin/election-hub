// Wikipedia helpers shared by the live and history fetchers: wikitext retrieval and election-box parsing.
import { bucketWikiParty, tallyLines } from "../src/lib/live.ts";

// Wikimedia and Open America both ask for a descriptive User-Agent with a way to reach the operator.
export const UA = "ElectionHub/2.0 (https://election.wes-griffin.com; https://github.com/westongriffin/election-hub)";

export const STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri",
  MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Milliseconds to wait from a Retry-After header (seconds or an HTTP date), capped at 5 minutes. */
function retryAfterMs(h) {
  if (!h) return 0;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 300_000) : 0;
}

/**
 * GET JSON with retries and backoff (Wikipedia answers 429 when asked too quickly). Each attempt times out
 * after 30 s so a stalled connection is retried; the Retry-After header of a 429/5xx is honoured.
 */
export async function getJson(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`${res.status} ${url}`), { wait: retryAfterMs(res.headers.get("retry-after")) });
      if (!res.ok) throw Object.assign(new Error(`${res.status} ${url}`), { fatal: true });
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      if (i < attempts - 1) await sleep(Math.max(e.wait ?? 0, 1500 * 2 ** i));
    }
  }
  throw lastErr;
}

let lastRequest = 0;
async function pace(ms) {
  const gap = ms - (Date.now() - lastRequest);
  if (gap > 0) await sleep(gap);
  lastRequest = Date.now();
}

/**
 * Wikitext for many titles in one request (up to 50 per call, the API limit), following redirects.
 * Returns a Map title -> wikitext, or null for a missing page. Titles that fail transiently are absent.
 */
export async function wikitextMany(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    await pace(1200);
    const url =
      "https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvslots=main&rvprop=content&format=json&formatversion=2&redirects=1&titles=" +
      encodeURIComponent(batch.join("|"));
    let j;
    try {
      j = await getJson(url);
    } catch (e) {
      console.warn("wiki batch failed:", e.message);
      continue;
    }
    // Map requested titles through normalization and redirects back to what was asked for.
    const normalized = new Map((j.query?.normalized ?? []).map((n) => [n.to, n.from]));
    const redirected = new Map((j.query?.redirects ?? []).map((r) => [r.to, r.from]));
    for (const page of j.query?.pages ?? []) {
      let title = page.title;
      const chain = [title];
      while (redirected.has(title) && !batch.includes(title)) {
        title = redirected.get(title);
        chain.push(title);
      }
      if (normalized.has(title)) title = normalized.get(title);
      const asked = batch.find((t) => t === title || chain.includes(t)) ?? title;
      out.set(asked, page.missing ? null : (page.revisions?.[0]?.slots?.main?.content ?? null));
    }
  }
  return out;
}

/** Returns one page's wikitext, or null when the title does not exist. */
export async function wikitext(title) {
  const m = await wikitextMany([title]);
  if (!m.has(title)) throw new Error(`fetch failed: ${title}`);
  return m.get(title);
}

export function stripRefs(s) {
  return String(s ?? "").replace(/<ref[^>]*\/>/g, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "");
}

// ---------------------------------------------------------------------------
// Template-aware wikitext scanning
// ---------------------------------------------------------------------------

/** Index just past the "}}" that closes the template opening at `start` (nested-safe), or -1. */
export function templateEnd(s, start) {
  let depth = 0;
  for (let i = start; i < s.length - 1; i++) {
    if (s[i] === "{" && s[i + 1] === "{") {
      depth += 1;
      i += 1;
    } else if (s[i] === "}" && s[i + 1] === "}") {
      depth -= 1;
      i += 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Replace "|" inside nested {{...}} templates and [[...]] links with \u0001, so a split on "|" sees only top-level separators. */
export function maskNested(s) {
  let out = "";
  let tpl = 0;
  let link = 0;
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === "{{") {
      tpl += 1;
      out += two;
      i += 1;
    } else if (two === "}}" && tpl > 0) {
      tpl -= 1;
      out += two;
      i += 1;
    } else if (two === "[[") {
      link += 1;
      out += two;
      i += 1;
    } else if (two === "]]" && link > 0) {
      link -= 1;
      out += two;
      i += 1;
    } else out += s[i] === "|" && (tpl > 0 || link > 0) ? "\u0001" : s[i];
  }
  return out;
}

/** Split a template body into its top-level fields ("|"-separated; nested templates and links stay intact). */
export function splitFields(body) {
  return maskNested(body).split("|").map((x) => x.replace(/\u0001/g, "|"));
}

const LIST_TEMPLATES = new Set(["ubl", "ubil", "unbulleted list", "unbulleted indent list", "bulleted list", "plainlist", "plain list", "flatlist", "flat list", "hlist", "collapsible list"]);
const WRAP_TEMPLATES = new Set(["nowrap", "nobr", "small", "smaller", "big", "nobold", "bold", "noitalic", "nowrap begin"]);

/** Expand one innermost template (no braces inside) into plain text for a candidate name. */
function expandTemplate(inner) {
  const parts = inner.split("|");
  const name = parts[0].trim().toLowerCase().replace(/_/g, " ");
  const args = parts.slice(1).filter((p) => !/^\s*[a-z_ ]+\s*=/i.test(p)).map((p) => p.trim());
  if (LIST_TEMPLATES.has(name)) {
    // One bulleted argument ({{plainlist|* A * B}}) or one argument per item ({{ubl|A|B}}); items are kept apart with <br>.
    const items = args.length === 1 && /^\*/.test(args[0]) ? args[0].split(/\s*\*\s*/).filter((x) => x.trim()) : args;
    return items.join("<br>");
  }
  if (WRAP_TEMPLATES.has(name)) return args[0] ?? "";
  if (name === "sortname") return `${args[0] ?? ""} ${args[1] ?? ""}`;
  return ""; // efn, refn, increase, decrease, party stripe, aye ...: not part of a name
}

/**
 * Plain candidate name from an election-box or summary-table cell. Running-mate tickets keep the top of the
 * ticket ({{ubl|A|B}}, {{plainlist|* A * B}}, A<br />B). Returns { name, incumbent }.
 */
export function cleanName(s) {
  let n = stripRefs(s).replace(/<!--[\s\S]*?-->/g, "");
  n = n.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2"); // [[Page|Label]] -> Label
  for (let guard = 0; guard < 20; guard++) {
    const next = n.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => expandTemplate(inner));
    if (next === n) break;
    n = next;
  }
  n = n.split(/<br\s*\/?\s*>/i)[0]; // top of the ticket
  n = n.replace(/'''?/g, "").replace(/&nbsp;/g, " ");
  const incumbent = /\(incumbent\)/i.test(n);
  n = n.replace(/\((incumbent|withdrawn|write-in)\)/gi, "").replace(/\s+/g, " ").trim();
  n = n.replace(/[\s,;-]*\b(uncontested|unopposed)\b\.?$/i, "").trim();
  return { name: n, incumbent };
}

/** True when a cleaned name still carries markup and must not be shown. */
export function hasMarkup(name) {
  return /\{\{|\}\}|<|>|\||\[\[|\]\]/.test(name);
}

/** A number field. With `integer`, dots used as thousands separators ("1.234.567") are read as an integer. */
function numField(s, integer = false) {
  let v = stripRefs(s).replace(/&nbsp;/g, "").replace(/[,\s%]/g, "").replace(/−/g, "-");
  if (integer && /^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  if (!v || !/^-?\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

const nameKey = (n) => n.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Every top-level {{Election box ...}} template in a block, in order: [{ kind, fields }]. */
function electionBoxTemplates(block) {
  const out = [];
  const start = /\{\{\s*Election box/gi;
  let hit;
  while ((hit = start.exec(block))) {
    const i = hit.index;
    const end = templateEnd(block, i);
    if (end < 0) break;
    const [head, ...rest] = splitFields(block.slice(i + 2, end - 2));
    const fields = {};
    for (const part of rest) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    out.push({ kind: head.trim().replace(/^Election box\s*/i, "").trim().toLowerCase(), fields });
    start.lastIndex = end;
  }
  return out;
}

/**
 * Parse every {{Election box ...}} block in a page. Returns general-election contests:
 * { title, district, cands, parties, total }. `district` is set for congressional district boxes.
 * Primaries, runoffs and conventions are skipped. Candidates from "winning candidate" templates carry
 * winner: true; callers decide whether to trust that.
 */
export function parseBoxes(text, { includeAll = false } = {}) {
  const out = [];
  // Template names are case-insensitive in their first letter and editors write both ("{{election box end}}").
  const re = /\{\{\s*Election box begin[\s\S]*?\{\{\s*Election box end\s*\}\}/gi;
  let m;
  while ((m = re.exec(text))) {
    const block = m[0];
    const title = stripRefs((block.match(/\|\s*title\s*=\s*([^\n|}]*)/) || [])[1] || "").trim();
    if (!includeAll) {
      if (!/election in |congressional district election|general election|gubernatorial election|attorney general|secretary of state|treasurer|auditor|comptroller|controller|lieutenant|superintendent|commissioner/i.test(title)) continue;
      if (/primary|runoff|caucus|convention|nomination/i.test(title)) continue;
    }
    const lines = [];
    const totals = []; // fusion "party = Total" rows (New York style): { key, votes, pct, incumbent, winner }
    for (const { kind, fields } of electionBoxTemplates(block)) {
      if (/^(begin|end|total|hold|gain|turnout|majority|registered|rejected|plurality|swing|blank|invalid)/.test(kind)) continue;
      const partyLabel = (fields.party ?? "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").trim();
      const writeIn = kind.startsWith("write-in");
      const { name, incumbent } = writeIn ? { name: "Write-in", incumbent: false } : cleanName(fields.candidate ?? "");
      if (!name) continue;
      if (hasMarkup(name)) {
        console.warn(`wiki: skipped a candidate with markup in "${title}": ${name.slice(0, 80)}`);
        continue;
      }
      const votes = numField(fields.votes, true);
      const pct = numField(fields.percentage);
      const winner = kind.startsWith("winning");
      if (/^total$/i.test(partyLabel)) {
        totals.push({ key: nameKey(name), votes, pct, incumbent, winner });
        continue;
      }
      const bucket = writeIn ? "O" : bucketWikiParty(partyLabel);
      if (!bucket) continue;
      lines.push({ name, party: bucket, label: partyLabel || "Write-in", votes, pct, incumbent, winner });
    }
    // Fusion tickets: when a candidate's per-party lines carry no votes, the "Total" row holds them.
    for (const t of totals) {
      const own = lines.filter((l) => nameKey(l.name) === t.key);
      if (!own.length) continue;
      if (own.every((l) => l.votes == null)) {
        own[0].votes = t.votes;
        if (own.every((l) => l.pct == null)) own[0].pct = t.pct;
      }
      if (t.incumbent) own[0].incumbent = true;
      if (t.winner) own[0].winner = true;
    }
    if (!lines.length) continue;
    const district = (() => {
      const d = title.match(/(\d+)(?:st|nd|rd|th)\s+congressional district/i);
      if (d) return d[1].padStart(2, "0");
      if (/at-large congressional district/i.test(title)) return "00";
      return null;
    })();
    out.push({ title, district, ...tallyLines(lines) });
  }
  return out;
}

/** Run async tasks with a small concurrency, politely. */
export async function runQueue(tasks, concurrency = 4) {
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (queue.length) await queue.shift()();
    }),
  );
}
