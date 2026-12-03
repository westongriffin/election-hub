// MediaWiki table parser for wikitext ({| ... |}), used by the 2028 polls fetcher.
//
// parseTables(wikitext) -> [{ attrs, start, end, rows }]
//   rows:  [{ attrs, cells: [{ text, raw, header, rowspan, colspan, attrs, refs }] }]
//   text:  plain text (links, templates, markup and refs removed; <br> becomes a space)
//   raw:   the cell's wikitext after its attributes, with refs and {{efn}} notes removed
//   src:   the same wikitext with the {{efn}}-style notes kept (refs still removed), for checks on note text
//   refs:  the bodies of <ref>...</ref> tags that sat in the cell (for citation URLs)
// expandNamedNotes(wikitext) -> wikitext with reused named notes ({{efn|name=x}}) given the text of their definition.
// grid(rows) -> 2-D array with rowspan/colspan applied: grid[r][c] is the cell object covering that slot.
// headings(wikitext) -> [{ level, title, start, end }] (end = start of the next heading of the same or higher level).
//
// Handles: rows split on "|-"; cells on line-leading "|" / "!" and inline "||" / "!!"; attributes before a single
// top-level "|" ({{Party shading/Democratic}} | '''49%''', style="..." | x); "|" and newlines inside templates and
// [[links]] are protected; refs, comments and {{efn}}-style notes are stripped (notes are kept in `src`); nested
// tables are skipped over.

const MASK_PIPE = "\u0001";
const MASK_NL = "\u0002";
const MASK_BANG = "\u0003";
const REF_OPEN = "\u0004";
const REF_CLOSE = "\u0005";

const NOTE_TEMPLATES = /^(efn|efn-ua|efn-lr|efn-lg|refn|notetag|ref label|r|rp|sfn|sfnp|harvnb|citation needed|cn|fact|update needed|when|clarify|better source needed|failed verification|by whom|who|dubious)$/i;

/** Index just past the "}}" closing the template that opens at `start` (nested-safe), or -1. */
function templateEnd(s, start) {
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

/** Remove footnote-style templates ({{efn|...}}, {{refn|...}}, {{sfn|...}} ...), nested-safe. */
function stripNoteTemplates(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const j = s.indexOf("{{", i);
    if (j < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, j);
    const end = templateEnd(s, j);
    if (end < 0) {
      out += s.slice(j);
      break;
    }
    const name = s.slice(j + 2, end - 2).split(/[|}]/)[0].trim().replace(/_/g, " ");
    if (!NOTE_TEMPLATES.test(name)) {
      // Keep the template, but still strip notes nested inside it.
      out += "{{" + stripNoteTemplates(s.slice(j + 2, end - 2)) + "}}";
    }
    i = end;
  }
  return out;
}

const NAMED_NOTE = /^(efn|efn-ua|efn-lr|efn-lg|refn|notetag)$/i;

/** Split a template's inner text ("efn|name=x|body") on its top-level pipes. */
function templateParams(inner) {
  const out = [];
  let depth = 0;
  let link = 0;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const two = inner.slice(i, i + 2);
    if (two === "{{" || two === "}}" || two === "[[" || two === "]]") {
      if (two === "{{") depth += 1;
      else if (two === "}}") depth -= 1;
      else if (two === "[[") link += 1;
      else link -= 1;
      cur += two;
      i += 1;
    } else if (inner[i] === "|" && depth === 0 && link === 0) {
      out.push(cur);
      cur = "";
    } else cur += inner[i];
  }
  out.push(cur);
  return out;
}

/** Give reused named notes ({{efn|name=caps}}) the body of their definition ({{efn|name=caps|text}}) found on the
 *  page, so checks on note text see it wherever the note is cited. */
export function expandNamedNotes(text) {
  const bodies = new Map();
  const notes = []; // { start, end, name, body, tpl }
  for (let i = text.indexOf("{{"); i >= 0; i = text.indexOf("{{", i + 2)) {
    const end = templateEnd(text, i);
    if (end < 0) break;
    const params = templateParams(text.slice(i + 2, end - 2));
    const tpl = params[0].trim();
    if (!NAMED_NOTE.test(tpl.replace(/_/g, " "))) continue;
    let name = null;
    const rest = [];
    for (const p of params.slice(1)) {
      const m = p.match(/^\s*name\s*=\s*["']?([^"']*?)["']?\s*$/i);
      if (m && name == null) name = m[1].trim();
      else rest.push(p);
    }
    const body = rest.map((p) => p.replace(/^\s*\d+\s*=/, "")).join("|").trim();
    if (name) {
      notes.push({ start: i, end, name, body, tpl });
      if (body && !bodies.has(name)) bodies.set(name, body);
    }
    i = end - 2; // notes inside a note are not cited again
  }
  let out = "";
  let at = 0;
  for (const n of notes) {
    if (n.body || !bodies.has(n.name)) continue;
    out += text.slice(at, n.start) + `{{${n.tpl}|name=${n.name}|${bodies.get(n.name)}}}`;
    at = n.end;
  }
  return out + text.slice(at);
}

/** Replace <ref>…</ref> with markers and collect the bodies; drop self-closing refs and comments. */
function extractRefs(s, refs) {
  return s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref\b[^>]*\/>/gi, "")
    .replace(/<ref\b[^>]*>([\s\S]*?)<\/ref\s*>/gi, (_, body) => {
      refs.push(body);
      return `${REF_OPEN}${refs.length - 1}${REF_CLOSE}`;
    });
}

/** Protect "|", "!" and newlines inside {{templates}} and [[links]] so they do not split rows or cells. */
function mask(s) {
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
    } else if (tpl > 0 || link > 0) {
      const ch = s[i];
      out += ch === "|" ? MASK_PIPE : ch === "\n" ? MASK_NL : ch === "!" ? MASK_BANG : ch;
    } else out += s[i];
  }
  return out;
}

function unmask(s) {
  return s.replaceAll(MASK_PIPE, "|").replaceAll(MASK_NL, "\n").replaceAll(MASK_BANG, "!");
}

/** Read rowspan/colspan from an attribute string. */
function spans(attrs) {
  const num = (name) => {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']?\\s*(\\d+)`, "i"));
    return m ? Math.max(1, Number(m[1])) : 1;
  };
  return { rowspan: num("rowspan"), colspan: num("colspan") };
}

// ---------------------------------------------------------------------------
// Plain text of a cell
// ---------------------------------------------------------------------------

const DASH_TEMPLATES = { ndash: "–", mdash: "—", "spaced ndash": " – ", snd: " – ", "spaced mdash": " — ", spnd: " – ", sdash: "–", dash: "–", "n/a": "–", na: "–", "no result": "–", "-": "–" };
const FIRST_ARG = new Set(["nowrap", "nobr", "small", "smaller", "big", "large", "nobold", "bold", "noitalic", "center", "right", "left", "abbr", "tooltip", "tooltip 2", "hover title", "lang", "nowrap begin", "sup", "sub", "strong", "em", "plainlist", "nobreak", "font", "color", "colored text"]);

/** Expand one innermost template (no braces inside) into plain text. */
function expandTemplate(inner) {
  const parts = inner.split("|").map((p) => p.trim());
  const name = parts[0].toLowerCase().replace(/_/g, " ").trim();
  const positional = parts.slice(1).filter((p) => !/^[a-z0-9_ -]+\s*=/i.test(p));
  if (name in DASH_TEMPLATES) return DASH_TEMPLATES[name];
  if (FIRST_ARG.has(name)) {
    if (name === "lang") return positional[1] ?? "";
    if (name === "color" || name === "colored text" || name === "font") return positional[positional.length - 1] ?? "";
    return positional[0] ?? "";
  }
  if (name === "sort" || name === "sortname" || name === "dts") {
    if (name === "sortname") return `${positional[0] ?? ""} ${positional[1] ?? ""}`;
    if (name === "sort") return positional[1] ?? positional[0] ?? "";
    return positional.join(" ");
  }
  if (name === "ushr") {
    // {{ushr|Maine|1|1st}} -> "Maine's 1st congressional district"
    const [state, num, label] = positional;
    return `${state ?? ""}'s ${label || (num ? ordinal(num) : "")} congressional district`.trim();
  }
  if (name === "!") return "|";
  if (name === "!!") return "||";
  if (name === "=") return "=";
  return ""; // party shading, flagicon, dead link, hs, anchor, ...: no visible text
}

function ordinal(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  const s = v % 100 >= 11 && v % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[v % 10] ?? "th");
  return `${v}${s}`;
}

/** Plain text from a cell's wikitext. */
export function plainText(raw) {
  let t = String(raw ?? "");
  t = t.replace(new RegExp(`${REF_OPEN}\\d+${REF_CLOSE}`, "g"), "");
  t = t.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref\b[^>]*\/>/gi, "").replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>/gi, "");
  // Links first, so a link inside a template argument ({{nobold|[[Party|(R)]]}}) does not split the template.
  const links = (x) =>
    x
      .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")
      .replace(/\[\[([^\]|{}]*)\|([^\]]*)\]\]/g, "$2")
      .replace(/\[\[([^\]|{}]*)\]\]/g, "$1");
  t = links(t);
  for (let guard = 0; guard < 30; guard++) {
    const next = t.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => expandTemplate(inner));
    if (next === t) break;
    t = next;
  }
  t = links(t);
  t = t.replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]*)\]/g, "$1").replace(/\[(?:https?:)?\/\/[^\s\]]+\]/g, "");
  t = t.replace(/<br\s*\/?\s*>/gi, " ").replace(/<\/?[a-z][^>]*>/gi, "");
  t = t.replace(/'{2,}/g, "");
  t = t
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&ndash;/g, "–")
    .replace(/&mdash;/g, "—")
    .replace(/&minus;/g, "−")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return t.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** Start/end offsets of every top-level table ({| ... |}) in the text; nested tables stay inside their parent. */
function tableSpans(text) {
  const out = [];
  const re = /^[ \t]*(\{\||\|\})/gm;
  let depth = 0;
  let start = -1;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] === "{|") {
      if (depth === 0) start = m.index;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) {
        const lineEnd = text.indexOf("\n", m.index);
        out.push({ start, end: lineEnd < 0 ? text.length : lineEnd });
      }
    }
  }
  return out;
}

/** Split a cell line's content into cells on the given separator ("||" or "!!"), at the top level only. */
function splitInline(content, sep) {
  return content.split(sep);
}

function makeCell(piece, header, refs) {
  // Attributes come before the first single "|" at the top level (templates and links are masked).
  let attrs = "";
  let body = piece;
  const bar = piece.indexOf("|");
  if (bar >= 0) {
    const before = piece.slice(0, bar);
    // "[url text|x]" style content is not an attribute list; real attribute strings have "=" or are templates.
    if (!/\[/.test(before) && (/=/.test(before) || /^\s*\{\{[\s\S]*\}\}\s*$/.test(before) || before.trim() === "")) {
      attrs = before;
      body = piece.slice(bar + 1);
    }
  }
  attrs = stripNoteTemplates(unmask(attrs));
  const src = unmask(body);
  body = stripNoteTemplates(src);
  const cellRefs = [];
  body = body.replace(new RegExp(`${REF_OPEN}(\\d+)${REF_CLOSE}`, "g"), (_, i) => {
    cellRefs.push(refs[Number(i)]);
    return "";
  });
  attrs = attrs.replace(new RegExp(`${REF_OPEN}\\d+${REF_CLOSE}`, "g"), "");
  const { rowspan, colspan } = spans(attrs);
  const srcText = src.replace(new RegExp(`${REF_OPEN}\\d+${REF_CLOSE}`, "g"), "").trim();
  return { text: plainText(body), raw: body.trim(), src: srcText, header, rowspan, colspan, attrs: attrs.trim(), refs: cellRefs };
}

/** Parse the body of one table (from "{|" to "|}"). */
export function parseTable(tableText) {
  const refs = [];
  // Notes ({{efn|...}}) are masked like any template and stripped per cell, so `src` can keep them.
  let t = extractRefs(tableText, refs);
  t = mask(t);
  // Nested tables: mask their lines so they stay inside the enclosing cell.
  const lines = t.split("\n");
  const rows = [];
  let row = null;
  let tableAttrs = "";
  let last = null; // last cell piece info, for continuation lines
  let nested = 0;
  const pending = []; // [{ piece, header }] of the current row before conversion

  const flushRow = () => {
    if (row) {
      row.cells = pending.map((p) => makeCell(p.piece, p.header, refs));
      if (row.cells.length) rows.push(row);
    }
    pending.length = 0;
    last = null;
  };

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const s = line.replace(/^[ \t]+/, "");
    if (li === 0) {
      tableAttrs = unmask(s.replace(/^\{\|/, "")).trim();
      continue;
    }
    if (nested > 0) {
      if (/^\{\|/.test(s)) nested += 1;
      if (/^\|\}/.test(s)) nested -= 1;
      if (last) last.piece += "\n" + line;
      continue;
    }
    if (/^\{\|/.test(s)) {
      nested = 1;
      if (last) last.piece += "\n" + line;
      continue;
    }
    if (/^\|\}/.test(s)) break;
    if (/^\|\+/.test(s)) continue; // caption
    if (/^\|-/.test(s)) {
      flushRow();
      row = { attrs: unmask(s.replace(/^\|-+/, "")).trim(), cells: [] };
      continue;
    }
    if (/^[|!]/.test(s)) {
      if (!row) row = { attrs: "", cells: [] }; // first row without a "|-"
      const header = s[0] === "!";
      const content = s.slice(1);
      const pieces = header ? content.split(/!!|\|\|/) : splitInline(content, "||");
      for (const piece of pieces) {
        last = { piece, header };
        pending.push(last);
      }
      continue;
    }
    // Continuation of the previous cell (multi-line content).
    if (last) last.piece += "\n" + line;
  }
  flushRow();
  return { attrs: tableAttrs, rows };
}

/** Every top-level table in a page, with its offsets in the original text. */
export function parseTables(text) {
  return tableSpans(text).map(({ start, end }) => ({ start, end, ...parseTable(text.slice(start, end)) }));
}

/** Apply rowspan/colspan: grid[r][c] is the cell object that covers row r, column c (spanned slots repeat it). */
export function grid(rows) {
  const out = [];
  for (let r = 0; r < rows.length; r++) {
    out[r] ??= [];
    let c = 0;
    for (const cell of rows[r].cells) {
      while (out[r][c]) c += 1;
      for (let dr = 0; dr < cell.rowspan && r + dr < rows.length; dr++) {
        out[r + dr] ??= [];
        for (let dc = 0; dc < cell.colspan; dc++) out[r + dr][c + dc] = cell;
      }
      c += cell.colspan;
    }
  }
  return out;
}

/** Section headings: [{ level, title, start, end }] where end is where the next heading of the same or higher level starts. */
export function headings(text) {
  const out = [];
  const re = /^(={2,6})\s*(.+?)\s*\1\s*$/gm;
  let m;
  while ((m = re.exec(text))) out.push({ level: m[1].length, title: plainText(m[2]), start: m.index, end: text.length });
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      if (out[j].level <= out[i].level) {
        out[i].end = out[j].start;
        break;
      }
    }
  }
  return out;
}

/** The chain of headings enclosing an offset, outermost first. */
export function headingChain(hs, offset) {
  return hs.filter((h) => h.start <= offset && offset < h.end).sort((a, b) => a.level - b.level);
}
