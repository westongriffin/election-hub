// Candidate name display: casing, source typo fixes and the "LAST, FIRST" reordering.
// Shared by scripts/build-data.mjs (src/data/elections.json) and scripts/build-races.mjs (public/data/races/).
//
// Sources for the corrections below:
// - Surname casing (DeLauro, LaHood, MacArthur, ...): the official names in the congress-legislators project
//   (https://github.com/unitedstates/congress-legislators, legislators-current/historical, CC0), plus surnames
//   as spelled in the Wikipedia results tables already used by the build (CC BY-SA). Only surnames whose casing
//   is the same for every member who carries them are listed, so the table never picks one spelling over another.
// - Typos: every MEDSL / candidates-dataset winner was matched to the Bioguide member who took the seat
//   (same state, district and Congress); names that missed by one or two letters are listed in NAME_FIXES
//   with the member's Bioguide ID.

/** Source errors keyed by the upper-cased raw name (whitespace collapsed), value is the corrected raw name. */
export const NAME_FIXES = new Map([
  // OCR errors ("H." read as "II") in the MEDSL House file.
  ["CHARLES II WILSON", "CHARLES H. WILSON"],
  ["MILLICENT II FENWICK", "MILLICENT H. FENWICK"],
  // Misspelled surnames, checked against Bioguide (ID of the member in brackets).
  ["SPENCER T BAUCHUS III", "SPENCER T BACHUS III"], // B000013
  ["JOHN PAUL HAMMERSCHIMDT", "JOHN PAUL HAMMERSCHMIDT"], // H000124
  ["JEFF DENHEM", "JEFF DENHAM"], // D000612
  ["LUCILLE ROYABL-ALLARD", "LUCILLE ROYBAL-ALLARD"], // R000486
  ["DANA ROHRACHER", "DANA ROHRABACHER"], // R000409
  ["SCOTT R TIPTIN", "SCOTT R TIPTON"], // T000470
  ["SAM GJDENSON", "SAM GEJDENSON"], // G000120
  ["JOE CORTNEY", "JOE COURTNEY"], // C001069
  ["ELIZABETH H ETSY", "ELIZABETH H ESTY"], // E000293
  ["HARRIS W FAREWELL", "HARRIS W FAWELL"], // F000049
  ["LANE EVAMS", "LANE EVANS"], // E000250
  ["WILLIAM O LIPINKSI", "WILLIAM O LIPINSKI"], // L000342
  ["JANICE D SCAKOWSKY", "JANICE D SCHAKOWSKY"], // S001145
  ["LARRY D BUCHSON", "LARRY D BUCSHON"], // B001275
  ["LYNN JENKINKS", "LYNN JENKINS"], // J000290
  ["THOMAS P O'NEIL JR", "THOMAS P O'NEILL JR"], // O000098
  ["ALBERT H QUIC", "ALBERT H QUIE"], // Q000010
  ["RICHARD A GEPHARD", "RICHARD A GEPHARDT"], // G000132
  ["HAROLD L WOLKMER", "HAROLD L VOLKMER"], // V000112
  ["ALAN NUNELEE", "ALAN NUNNELEE"], // N000186
  ['G V "SONNY" MONTGOMER', 'G V "SONNY" MONTGOMERY'], // M000865
  ["JON C HENSON", "JON C HINSON"], // H000641
  ["RON MARLENCE", "RON MARLENEE"], // M000139
  ["RON MARIENEE", "RON MARLENEE"], // M000139
  ["CHARLES WHITELY", "CHARLES WHITLEY"], // W000419
  ["BILL BASCRELL JR", "BILL PASCRELL JR"], // P000096
  ["JOHN E SWEENY", "JOHN E SWEENEY"], // S001149
  ["BRIAN HIGGINGS", "BRIAN HIGGINS"], // H001038
  ["HENRY J NOVAK", "HENRY J NOWAK"], // N000163
  ["LESTER L WOLF", "LESTER L WOLFF"], // W000680
  ["MARY ROSE OAKER", "MARY ROSE OAKAR"], // O000001
  ["PAUL E GILMOR", "PAUL E GILLMOR"], // G000210
  ["BOB MCEWAN", "BOB MCEWEN"], // M000432
  ["FRANK A CREMANS", "FRANK A CREMEANS"], // C000903
  ["JAMES E CLYBRUN", "JAMES E CLYBURN"], // C000537
  ["HENRY B GONZALES", "HENRY B GONZALEZ"], // G000272
  ["ALBERT G BUSTAMENTE", "ALBERT G BUSTAMANTE"], // B001172
  ["LLOYD DOGETT", "LLOYD DOGGETT"], // D000399
  ["JOE BARON", "JOE BARTON"], // B000213
  ["BILL ARHER", "BILL ARCHER"], // A000215
  ["KAREN SHEPGERD", "KAREN SHEPHERD"], // S000332
  ["D FRENCH SLAUGHER JR", "D FRENCH SLAUGHTER JR"], // S000479
  ["HARLEY O STAGGER JR", "HARLEY O STAGGERS JR"], // S000779
  ["CHARLES H. PEREY", "CHARLES H. PERCY"], // P000222
  ["HASSEN, MARGARET WOOD (MAGGIE)", "HASSAN, MARGARET WOOD (MAGGIE)"], // H001076
  ["JOHN H. CHAFFEE", "JOHN H. CHAFEE"], // C000269
  ["ENID G WALDHOTZ", "ENID G WALDHOLTZ"], // G000408 (Enid Greene Waldholtz)
  ["NAN HAYMORTH", "NAN HAYWORTH"], // H001054
  ["RODD RUSSELL PLATTS", "TODD RUSSELL PLATTS"], // P000585
  ["DOUG LA MALFA", "DOUG LAMALFA"], // L000578
  ["SCOTT DES JARLAIS", "SCOTT DESJARLAIS"], // D000616
  ["JOSEPH A LE FANTE", "JOSEPH A LEFANTE"], // L000561
  // Name in "LAST FIRST" order without a comma (Oregon 2022 Senate).
  ["WYDEN RON", "RON WYDEN"], // W000779
  // Party abbreviation run into the name (Kansas 2022 Senate, Libertarian David C. Graham).
  ["LIB DAVID C. GRAHAM", "DAVID C. GRAHAM"],
]);

/** Fixes that apply only in one contest because the misspelling is someone else's real name. Key: "year|state|raw". */
export const CONTEST_NAME_FIXES = new Map([
  ["1998|KS|JIM RYAN", "JIM RYUN"], // KS-2 1998, Bioguide R000566
  ["2004|KS|TODD KINARD", "TODD TIAHRT"], // KS-4 2004: the Republican winner is Todd Tiahrt (T000260); Michael Kinard was the Democrat
  ["1988|ND|BYRON L DORGANSTEVE SYDNESS", "BYRON L DORGAN"], // ND-AL 1988: two names run together; the Democratic winner is Byron Dorgan (D000432)
  ["2008|TX|JOHN ABNEY", "JOHN ABNEY CULBERSON"], // TX-7 2008: surname dropped in the MEDSL file; John Culberson (C001048)
]);

/**
 * Surnames whose capitalisation simple title-casing gets wrong. From congress-legislators (members serving
 * since 1975) and the Wikipedia results tables used by the build. Keyed by the upper-cased surname.
 */
const SURNAMES = [
  "AuCoin", "Chavez-DeRemer", "DeConcini", "DeFazio", "DeGette", "DeLauro", "DeLay", "DeMint", "DeNardis",
  "DeSantis", "DeSaulnier", "DeWine", "DelBene", "DesJarlais", "DioGuardi", "LaFalce", "LaHood", "LaLota",
  "LaMalfa", "LaRocco", "LaTourette", "LaTurner", "LeBoutillier", "LeFante", "LeMieux", "LoBiondo", "MacArthur",
  "MacKay", "DeRemer",
  // Wikipedia results tables (statewide and 2026 live pages)
  "LaChine", "VinZant", "DuVal", "DeVore", "DeJear", "LaMarche", "MacVaugh", "DeNucci", "DiZoglio", "DePerno",
  "DiNapoli", "DuPaul", "LaRose", "DiPrete", "LePage", "LaForest", "LeBrun", "MacAllister", "DeBoer", "DeVelle",
  "LaPlante", "DiLorenzo", "LaMonica", "DeCillis", "LiPetri", "DeSpain", "DeSouza",
  // Well-known statewide and federal candidates outside both lists
  "DeVos", "DeLeo", "DiMasi", "DelGaudio", "LaRouche", "MacDonald-Kennedy",
];
export const SURNAME_CASE = new Map(SURNAMES.map((s) => [s.toUpperCase(), s]));

/** Two-letter initials written without periods ("JD Vance", "GT Thompson"); never a name on their own. */
const INITIALS = new Set(["JD", "JB", "GT", "MJ", "JJ", "GV", "TJ", "WG", "WC", "TQ", "CL", "RC", "CJ", "DB", "WB", "BJ", "LH", "FH", "JT", "GH", "CC", "JC", "RS", "DD", "DK", "JK", "PK", "AJ", "PJ", "JP", "KC", "JW", "JL"]);

const SUFFIX = "JR\\.?|SR\\.?|II|III|IV";

/** Apply NAME_FIXES (and the contest-specific fixes when year and state are given) to a raw source name. */
export function fixRawName(name, year, state) {
  const raw0 = String(name || "").trim().replace(/""/g, '"').replace(/\s+/g, " ");
  const up = raw0.toUpperCase();
  if (year != null && state) {
    const c = CONTEST_NAME_FIXES.get(`${year}|${state}|${up}`);
    if (c) return c;
  }
  return NAME_FIXES.get(up) ?? raw0;
}

/** Fix casing word by word: known surnames, two-letter initials, periods after single-letter initials. */
export function fixCasing(display) {
  const words = String(display).split(" ");
  return words
    .map((w, i) => {
      // Look inside quotes and brackets: '"Cj"' -> '"CJ"', "(Jd)" -> "(JD)".
      const m = w.match(/^([("“']*)(.*?)([)"”',]*)$/);
      if (m && (m[1] || m[3]) && m[2]) {
        const inner = fixCasing(m[2]);
        const innerUp = m[2].toUpperCase();
        if (INITIALS.has(innerUp)) return m[1] + innerUp + m[3];
        return m[1] + inner + m[3];
      }
      const bare = w;
      const tail = "";
      const up = bare.toUpperCase();
      if (SURNAME_CASE.has(up)) return SURNAME_CASE.get(up) + tail;
      if (up.includes("-")) {
        const parts = bare.split("-").map((p) => SURNAME_CASE.get(p.toUpperCase()) ?? p);
        return parts.join("-") + tail;
      }
      if (INITIALS.has(up) && i < words.length - 1) return up + tail;
      // "Rosa L DeLauro" -> "Rosa L. DeLauro"; not the last word ("Malcolm X").
      if (/^[A-Z]$/.test(bare) && i < words.length - 1) return `${bare}.${tail}`;
      return w;
    })
    .join(" ");
}

/**
 * Source name -> display name: "LAST, FIRST M. JR" -> "First M. Last Jr."; "FIRST LAST, JR." -> "First Last Jr.";
 * "LAST, JR., FIRST" -> "First Last Jr."; then fixCasing. Pass year and state for contest-specific typo fixes.
 */
export function titleCase(name, year, state) {
  const s = fixRawName(name, year, state);
  let n = s;
  const m = s.match(/^([^,]+),\s*(.+)$/);
  if (m && !/\//.test(s)) {
    let first = m[2].trim();
    let suffix = "";
    const only = first.match(new RegExp(`^(${SUFFIX})$`, "i"));
    const lead = first.match(new RegExp(`^(${SUFFIX})[\\s,]+(.+)$`, "i"));
    const trail = first.match(new RegExp(`^(.*?)[\\s,]+(${SUFFIX})$`, "i"));
    if (only) n = `${m[1]} ${only[1]}`;
    else {
      if (lead) [, suffix, first] = lead;
      else if (trail) [, first, suffix] = trail;
      n = `${first} ${m[1]}${suffix ? ` ${suffix}` : ""}`;
    }
  }
  const cased = n
    .toLowerCase()
    // Upper-case the first letter of each word; Unicode-aware so "RAÚL" -> "Raúl", not "RaúL".
    .replace(/(^|[^\p{L}\p{M}])(\p{Ll})/gu, (_, before, ch) => before + ch.toUpperCase())
    .replace(/\bMc([a-z])/g, (_, ch) => `Mc${ch.toUpperCase()}`)
    .replace(/\b(Ii|Iii|Iv)$/, (w) => w.toUpperCase()) // generational suffix only as the last word
    .replace(/\b(Jr|Sr)\b\.?/g, (_, w) => `${w}.`);
  return fixCasing(cased);
}

// ---------------------------------------------------------------------------
// Person identity within one contest (incumbent marks, runoff qualifiers, count corrections).
// ---------------------------------------------------------------------------
const ID_SUFFIX = /^(JR|SR|II|III|IV|V)$/;
/**
 * "HATCH, ORRIN G." / "Orrin G. Hatch" / 'Charles W. "Chip" Pickering' -> { last: "HATCH", given: ["ORRIN", "G"] }.
 * Nicknames in quotes or brackets count as given names. Hyphens and apostrophes are dropped from the surname.
 */
export function personKey(name) {
  let s = String(name || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[“”]/g, '"').replace(/[’‘`]/g, "'");
  const nick = [...s.matchAll(/\(([^)]*)\)|"([^"]*)"/g)].flatMap((m) => (m[1] ?? m[2]).split(/[\s.]+/));
  s = s.replace(/\([^)]*\)|"[^"]*"/g, " ");
  let last;
  let given;
  const comma = s.match(/^([^,]+),(.+)$/);
  const toks = (x) => x.replace(/[^A-Z'\- .]/g, " ").split(/[\s.]+/).map((t) => t.replace(/^[-']+|[-']+$/g, "")).filter((t) => t && !ID_SUFFIX.test(t));
  if (comma && toks(comma[2]).length) {
    last = toks(comma[1]).pop();
    given = toks(comma[2]);
  } else {
    const t = toks(s);
    last = t.pop();
    given = t;
  }
  return { last: String(last ?? "").replace(/[-']/g, ""), given: [...given, ...nick.map((x) => x.replace(/[^A-Z]/g, ""))].filter(Boolean) };
}
/**
 * Same person: same surname, and the given names agree (one name's first given name, or its nickname, shares its
 * initial with a given name of the other). A surname alone never matches ("Julian Hatch" is not "Orrin G. Hatch").
 */
export function samePerson(a, b) {
  const x = typeof a === "string" ? personKey(a) : a;
  const y = typeof b === "string" ? personKey(b) : b;
  if (!x.last || !y.last || !x.given.length || !y.given.length) return false;
  const ini = (g) => new Set(g.map((t) => t[0]));
  if (x.last !== y.last) {
    // a maiden name kept as a middle name: "Karen Carter" and "Karen Carter Peterson"
    return x.given[0] === y.given[0] && x.given[0].length > 1 && (y.given.includes(x.last) || x.given.includes(y.last));
  }
  const yi = ini(y.given);
  const xi = ini(x.given);
  return yi.has(x.given[0][0]) || xi.has(y.given[0][0]);
}

// ---------------------------------------------------------------------------
// Vote counts against percentages (2026 live results). Wikipedia results boxes are typed by hand: a box can repeat
// another contest's count (2026 MO-03 and MO-05 carried MO-01's 32,308) or keep percentages from an earlier update.
// ---------------------------------------------------------------------------
/**
 * Checks a contest's counts against its own percentages and returns { action, problems }:
 *  - "ok": counts and percentages agree (within 0.5 points);
 *  - "repct": the counts are consistent among themselves and every percentage is within 3 points of its count's share
 *    (stale or mistyped percentages): percentages are recomputed from the counts;
 *  - "reject": a count contradicts its percentage by more than 3 points of the total the other percentages imply (a
 *    count copied from elsewhere): that candidate's count and the contest total become unknown (null); the published
 *    percentages are kept.
 * The contest ({ total, cands: [{ votes, pct }] }) is changed in place unless dryRun.
 */
export function checkCounts(contest, { dryRun = false } = {}) {
  const cs = contest.cands ?? [];
  const withVotes = cs.filter((c) => c.votes != null);
  const sum = withVotes.reduce((s, c) => s + c.votes, 0);
  // without a published total, the sum stands in for it only when every candidate has a count (a contest whose
  // contradicted count was already dropped has neither, and is left as it is)
  const total = contest.total ?? (withVotes.length && withVotes.length === cs.length ? sum : null);
  if (!total) return { action: "ok", problems: [] };
  const problems = [];
  const share = (c) => (c.votes / total) * 100;
  const off = cs.filter((c) => c.votes != null && c.pct != null && Math.abs(share(c) - c.pct) > 0.5);
  const pctSum = cs.reduce((s, c) => s + (c.pct ?? 0), 0);
  if (!off.length && (cs.every((c) => c.pct == null) || Math.abs(pctSum - 100) <= 1 || pctSum < 100)) return { action: "ok", problems };
  for (const c of off) problems.push(`${c.name}: ${c.votes} votes is ${share(c).toFixed(2)}% of ${total}, listed as ${c.pct}%`);
  if (!off.length) problems.push(`percentages sum to ${pctSum.toFixed(2)}`);
  let bad = [];
  if (off.some((c) => Math.abs(share(c) - c.pct) > 3)) {
    // The total the percentages imply (median over candidates with 1%+), so one copied count does not condemn the rest.
    const implied = cs.filter((c) => c.votes != null && c.pct != null && c.pct >= 1).map((c) => c.votes / (c.pct / 100)).sort((a, b) => a - b);
    const mid = implied.length ? (implied.length % 2 ? implied[(implied.length - 1) / 2] : (implied[implied.length / 2 - 1] + implied[implied.length / 2]) / 2) : total;
    bad = cs.filter((c) => c.votes != null && c.pct != null && Math.abs((c.votes / mid) * 100 - c.pct) > 3);
    if (!bad.length) bad = off.filter((c) => Math.abs(share(c) - c.pct) > 3);
  }
  if (bad.length) {
    for (const c of bad) problems.push(`rejected the count of ${c.name}`);
    if (!dryRun) {
      for (const c of bad) c.votes = null;
      contest.total = null;
    }
    return { action: "reject", problems };
  }
  if (!dryRun) for (const c of cs) if (c.votes != null) c.pct = Math.round(share(c) * 100) / 100;
  return { action: "repct", problems };
}
