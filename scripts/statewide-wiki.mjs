// Parse the cached Wikipedia pages (scripts/statewide-wiki-fetch.mjs) into proto races for the statewide files:
//   - {{Election box}} results on office, judicial, odd-year governor, recall and "{Y} {State} elections" pages,
//     general elections, primaries and runoffs (stage from the box title and the section headings around it);
//   - the {{Infobox election}} nominees of an office page that has no general-election box;
//   - {{Infobox referendum}} yes/no votes on per-measure articles;
//   - the yearly "{Y} United States ballot measures" tables (2012-2026) and "{Y} {State} ballot measures" tables.
// Wikipedia text is CC BY-SA 4.0; every race keeps the page URL.
import { parseBoxes, cleanName, splitFields, stripRefs, templateEnd } from "./wiki.mjs";
import { parseTables, grid, headings, headingChain, plainText } from "./wikitable.mjs";
import { STATE_NAMES, NAME_TO_ABBR, classifyOffice, partyBucket, seatFrom, measureKey, slugify, surname, finishCands, r2, MONTHS, electionDay, OFFICE_BY_SLUG } from "./statewide-lib.mjs";
import { measurePassed } from "./statewide-sources.mjs";
import { classifyTitle } from "./statewide-wiki-fetch.mjs";

export const wikiUrl = (t) => `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, "_")).replace(/%2C/g, ",").replace(/%3A/g, ":")}`;

const FED_LEG_LOCAL = /senat|house of|\bhouse\b|congress|president|assembly|delegate|legislat|mayor|county|city|council|school board|sheriff|municipal|parish|ward\b|alderm|district attorney|state's attorney|clerk|coroner|township/i;
const PSEUDO = /^(blank|void|spoiled|invalid|rejected|over ?votes?|under ?votes?|overvotes|undervotes|none of the above ballots)\b|^(total|totals|turnout|majority|plurality|registered voters|public counter|absentee ?\/ ?military|affidavits?( ballots)?|special (votes|ballots)|federal( ballots)?|manually counted emergency)$/i;
const RUNOFF_STATES = new Set(["AL", "AR", "GA", "MS", "NC", "OK", "SC", "TX", "LA", "SD"]);

function cleanTitle(t) {
  return stripRefs(t)
    .replace(/<ref[\s\S]*$/i, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]?/g, "$2")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/'''?/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function unboldFields(text) {
  return text.replace(/(\|\s*(?:votes|percentage|party|popular_vote\d*|percentage\d*)\s*=\s*)'''?\s*([^'|}\n]*?)\s*'''?(?=\s*[|}\n])/gi, "$1$2");
}

function stageOf(text) {
  const t = text.toLowerCase();
  if (/convention|caucus|straw poll|endorsement|polling|opinion poll/.test(t)) return null;
  if (/run-?off|second round/.test(t)) return "runoff";
  if (/primary|primaries|preferential|nominating/.test(t)) return "primary";
  return "general";
}
function partyOf(text) {
  if (/democratic|democrat\b|dfl/i.test(text)) return "D";
  if (/republican|\bgop\b/i.test(text)) return "R";
  if (/libertarian/i.test(text)) return "L";
  if (/\bgreen\b/i.test(text)) return "G";
  // Named minor-party primaries (Vermont Progressive, Liberty Union, Constitution, Working Families ...).
  if (/\b(progressive|liberty union|constitution|working families|conservative|reform|independence|american independent|peace and freedom|mountain|alaskan independence|natural law|united utah|legal marijuana|grassroots|unity)\b[^.|]*\b(primary|primaries|runoff|nomination|party)\b/i.test(text)) return "O";
  return undefined;
}

// Offices where one contest can fill several seats ("vote for 2"): several marked winners are seats, not an error.
export const MULTI_SEAT_OFFICES = new Set(["corporation_commission", "board_of_education", "university_regents", "hawaiian_affairs_trustee", "council_at_large", "public_service_commission", "court_of_appeals", "superior_court", "commonwealth_court", "supreme_court", "court_of_civil_appeals", "court_of_criminal_appeals"]);
// A contest for one numbered seat or district fills one seat.
export const DISTRICT_SEAT = /^(seat|place|position|group|department|office|division|district|post)-|^chief-justice$|^presiding-judge$/;
function headSeatOf(chain) {
  for (const h of chain) {
    const s = seatFrom(h);
    if (s || classifyOffice(h)) return s;
  }
  return null;
}
// Top-two / open primaries: a primary without a party is the normal case there.
export function openPrimary(state, year) {
  return state === "LA" || (state === "CA" && year >= 2012) || (state === "WA" && year >= 2008) || (state === "AK" && year >= 2022);
}

/** {{Infobox election}} nominees as a contest, or null. */
function parseInfobox(text) {
  const i = text.search(/\{\{\s*Infobox election/i);
  if (i < 0) return null;
  const end = templateEnd(text, i);
  if (end < 0) return null;
  const fields = {};
  for (const part of splitFields(text.slice(i + 2, end - 2)).slice(1)) {
    const eq = part.indexOf("=");
    if (eq > 0) fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
  }
  const num = (s) => {
    const v = stripRefs(s ?? "").replace(/'''?/g, "").replace(/[,\s%]/g, "");
    return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
  };
  const cands = [];
  for (let k = 1; k <= 8; k++) {
    if (!fields[`nominee${k}`] && !fields[`candidate${k}`]) continue;
    const { name, incumbent } = cleanName(fields[`nominee${k}`] ?? fields[`candidate${k}`]);
    if (!name || /[{}<>|[\]]/.test(name)) continue;
    const partyText = stripRefs(fields[`party${k}`] ?? "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").replace(/\{\{|\}\}/g, "").trim();
    cands.push({ name, party: partyBucket(partyText), partyLabel: partyText || undefined, votes: num(fields[`popular_vote${k}`]), pct: num(fields[`percentage${k}`]), inc: incumbent || undefined });
  }
  const name = cleanTitle(fields.election_name ?? fields.title ?? "");
  const dateYear = Number((String(fields.election_date ?? "").match(/\b(19|20)\d\d\b/) || [])[0]) || null;
  return { cands: !cands.length || cands.every((c) => c.votes == null) ? null : cands, name, dateYear };
}

/**
 * {{Election results}} table of a general election (2003-2019 Mississippi governor pages give the full certified results
 * this way, the infobox only the two nominees): candidates with their first-round votes, or null. Templates under a
 * primary, runoff or polling heading are not the general election.
 */
function parseElectionResults(text) {
  const hs = headings(text);
  const re = /\{\{\s*Election results\b/gi;
  let m;
  while ((m = re.exec(text))) {
    const end = templateEnd(text, m.index);
    if (end < 0) continue;
    const chain = headingChain(hs, m.index).map((h) => h.title);
    if (chain.some((h) => /primar|run-?off|second round|poll|caucus|convention/i.test(h))) continue;
    const fields = {};
    for (const part of splitFields(text.slice(m.index + 2, end - 2)).slice(1)) {
      const eq = part.indexOf("=");
      if (eq > 0) fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    if (/run-?off|second round/i.test(fields.firstround ?? "")) continue;
    const cands = [];
    for (let k = 1; k <= 30; k++) {
      if (!fields[`cand${k}`]) continue;
      const { name, incumbent } = cleanName(fields[`cand${k}`]);
      const v = stripRefs(fields[`votes${k}`] ?? "").replace(/'''?|[,\s]/g, "");
      if (!name || /[{}<>|[\]]/.test(name) || !/^\d+$/.test(v)) return null;
      const partyText = stripRefs(fields[`party${k}`] ?? "").replace(/'''?/g, "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").replace(/\{\{|\}\}/g, "").trim();
      cands.push({ name, party: partyBucket(partyText), partyLabel: partyText || undefined, votes: Number(v), pct: null, inc: incumbent || undefined });
    }
    if (cands.length >= 2) return cands;
  }
  return null;
}

function boxCands(box) {
  const out = [];
  for (const c of box.cands) {
    if (PSEUDO.test(c.name.trim())) continue;
    let name = c.name.replace(/\s*\((inc\.?|i|incumbents?)\)/gi, "").split(/\s*\/\s*/)[0].replace(/\s+/g, " ").trim();
    if (!name) continue;
    out.push({ name, party: c.party, partyLabel: c.label && c.label !== "Write-in" ? c.label.replace(/\{\{|\}\}/g, "").replace(/^party shading\//i, "").trim() : undefined, votes: c.votes, pct: c.pct, winner: c.winner || undefined, inc: c.incumbent || undefined, writein: c.label === "Write-in" || undefined });
  }
  return out;
}

const YESNO = (cands) => cands.length >= 2 && cands.every((c) => /^(yes|no|for|against|approve[ds]?|reject(ed)?)\b/i.test(c.name));

/**
 * One box that holds several rounds, each under a bold separator row ("| colspan=6 ... | '''Nonpartisan Primary,
 * February 19, 2013'''", Wisconsin Supreme Court pages): one block per round, with the separator text as its label.
 * Separators that name no round ("Initial Canvass Totals" / "Recount Totals") are two counts of one round: the last
 * is kept. A box without separators is returned as it is.
 */
function splitRounds(block) {
  const sepRe = /\n\|\s*colspan[^|\n]*\|\s*'''([^'\n]+)'''[^\n]*/gi;
  const seps = [...block.matchAll(sepRe)];
  if (!seps.length) return [{ block, label: null }];
  const beginEnd = templateEnd(block, 0);
  if (beginEnd < 0 || beginEnd > seps[0].index) return [{ block, label: null }];
  const begin = block.slice(0, beginEnd);
  const endTpl = block.match(/\{\{\s*Election box end\s*\}\}\s*$/i);
  const body = endTpl ? block.slice(0, endTpl.index) : block;
  const parts = seps.map((x, i) => ({ label: plainText(x[1]).replace(/\s+/g, " ").trim(), text: body.slice(x.index + x[0].length, seps[i + 1]?.index ?? body.length) }));
  const ROUND = /primary|general|special|run-?off|election|recall/i;
  const rounds = parts.filter((p) => ROUND.test(p.label));
  const keep = rounds.length ? rounds : [parts[parts.length - 1]];
  // The round label joins the box title, so the stage and "special" are read from it.
  const title = stripRefs((begin.match(/\|\s*title\s*=\s*([\s\S]*)\}\}\s*$/) || [])[1] ?? "")
    .replace(/<ref[\s\S]*?(<\/ref>|\/>)/gi, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .split(/\||\}\}/)[0]
    .trim();
  return keep.map((p) => ({ block: `{{Election box begin | title=${title}${rounds.length ? ` (${p.label})` : ""}}}${p.text}\n{{Election box end}}`, label: rounds.length ? p.label : null }));
}

/** Election-box races of one page. */
function pageBoxes(text, page) {
  const out = [];
  const t = unboldFields(text);
  const hs = headings(t);
  // One block per {{Election box begin}}. A box that lacks its {{Election box end}} (closed with {{End}}, or not at all:
  // 2021 Pennsylvania Supreme Court) ends at the next box, the next section heading or {{End}}, so it never runs on
  // into the next contest's box and takes its candidates.
  const starts = [...t.matchAll(/\{\{\s*Election box begin/gi)].map((x) => x.index);
  const blocks = starts.flatMap((start, i) => {
    const seg = t.slice(start, starts[i + 1] ?? t.length);
    const end = seg.match(/\{\{\s*Election box end\s*\}\}/i);
    let block;
    if (end) block = seg.slice(0, end.index + end[0].length);
    else {
      const cut = seg.search(/\{\{\s*end\s*\}\}|\n=+[^=\n]+=+[ \t]*(\n|$)/i);
      block = `${cut > 0 ? seg.slice(0, cut) : seg}\n{{Election box end}}`;
    }
    return splitRounds(block).map((b) => ({ index: start, 0: b.block, date: b.label ? parseDate(b.label, page.year) : null }));
  });
  let m;
  let bi = 0;
  // The office an untitled box belongs to, from the page title.
  let pageOffice = page.cat === "governor" ? OFFICE_BY_SLUG.governor : page.cat === "summary" ? null : classifyOffice(page.title.replace(/^\d{4} /, "").replace(STATE_NAMES[page.state] ?? "", ""));
  // A missing office page often redirects to another race's article ("2026 Ohio lieutenant gubernatorial election" ->
  // the governor's race): what the article itself is about (infobox name, else the first bold phrase) wins.
  if (pageOffice) {
    const ib0 = parseInfobox(t);
    const bold = (t.replace(/\{\{[\s\S]*?\}\}/g, "").match(/'''([^']{8,140})'''/) || [])[1] ?? "";
    for (const name of [ib0?.name, /election|referendum/i.test(bold) ? bold : null]) {
      if (!name) continue;
      const o = classifyOffice(cleanTitle(name));
      if (o && o.slug !== pageOffice.slug) pageOffice = o;
      if (o) break;
    }
  }
  while ((m = blocks[bi++])) {
    const block = m[0];
    // "Election box candidate no party" lines (nonpartisan contests: California's superintendent, judges) carry no
    // party field, and a line without a party is not read as a candidate: give them "Nonpartisan" (an explicit party
    // field later in the template still wins).
    const noParty = /\{\{\s*Election\s+box\s+(winning\s+)?candidate\s+no\s+party/i.test(block);
    const box = parseBoxes(noParty ? block.replace(/\{\{\s*Election\s+box\s+(winning\s+)?candidate\s+no\s+party[^|{}]*/gi, "$&|party=Nonpartisan") : block, { includeAll: true })[0];
    if (!box) continue;
    const title = cleanTitle(box.title);
    const chain = headingChain(hs, m.index).map((h) => h.title).reverse(); // innermost first
    // A box titled as results that sits under a "Polling" (or similar) sub-heading is still the results box.
    const ctxChain = /result/i.test(title) ? chain.filter((h) => !/^(polling|opinion poll(ing|s)?|polls|predictions|endorsements|fundraising|debates?|campaign)$/i.test(h.trim())) : chain;
    const ctx = [title, ...ctxChain.slice(0, 2)].join(" | ");
    if (FED_LEG_LOCAL.test(title) && !classifyOffice(title.replace(FED_LEG_LOCAL, ""))?.slug) continue;
    const years = [...title.matchAll(/\b(19|20)\d\d\b/g)].map((x) => Number(x[0]));
    if (years.length && !years.includes(page.year)) continue;
    let cands = boxCands(box);
    if (!cands.length) continue;
    const yesNo = YESNO(cands);
    // Yes/no lines in "no party" templates are measure boxes on summary pages, often local questions or unnumbered
    // copies of measures the measure tables and NCSL already give: they are left out.
    if (yesNo && noParty) continue;
    // Office of the box, strictly: what the box title names, what the nearest office heading above it names, and (on
    // a single-office page) the page's office. Any two of these that name different offices make the box ambiguous
    // and it is dropped: a "{Y} {State} elections" page or a redirected office title must never lend one office's
    // result box to another office (2016 Vermont, 2014 Massachusetts), and a box whose title names another office
    // than its page is an editing slip we cannot resolve (2018 Connecticut treasurer box titled Secretary of the State).
    const titleOffice = classifyOffice(title, { yesNo }) ?? null;
    let headingOffice = null;
    let fedHeading = false;
    for (const h of chain) {
      if (FED_LEG_LOCAL.test(h) && !classifyOffice(h.replace(FED_LEG_LOCAL, ""), { yesNo })) {
        fedHeading = true;
        break;
      }
      const o = classifyOffice(h, { yesNo });
      if (o) {
        headingOffice = o;
        break;
      }
    }
    if (fedHeading && !titleOffice) continue;
    const named = [titleOffice, headingOffice].filter(Boolean);
    if (!yesNo && named.length === 2 && named[0].slug !== named[1].slug) continue;
    let office = titleOffice ?? headingOffice ?? null;
    if (!yesNo && pageOffice && office && office.slug !== pageOffice.slug && !headingOffice) continue;
    if (!office && pageOffice) office = pageOffice;
    if (!office) continue;
    if (office.slug === "governor" && page.year % 2 === 0) continue;
    if (office.slug === "ballot_measure" && !yesNo) continue;
    const stage = stageOf(ctx);
    if (!stage) continue;
    // The box title and the section it sits in must not name different rounds ("Republican primary results" as the
    // title of the general-election box, 2022 Vermont attorney general).
    const explicitStage = (x) => (/run-?off|second round/i.test(x) ? "runoff" : /primar|preferential|nominating/i.test(x) ? "primary" : /general election|general results|^general$/i.test(x) ? "general" : null);
    const tStage = explicitStage(title);
    const hStage = ctxChain.slice(0, 2).map(explicitStage).find(Boolean) ?? null;
    if (!yesNo && tStage && hStage && tStage !== hStage && !(tStage === "runoff" && hStage === "primary")) continue;
    // Likewise the party: a box titled "Republican primary" in the "Independence primary" section is dropped.
    const tParty = partyOf(title);
    const hParty = chain.map(partyOf).find(Boolean);
    if (stage !== "general" && tParty && hParty && tParty !== hParty) continue;
    let primaryParty = stage !== "general" ? partyOf([title, chain[0] ?? ""].join(" ")) : undefined;
    let st2 = stage;
    // An untitled box whose candidates all share one major party is that party's primary (not in top-two states).
    const majors = new Set(cands.filter((c) => c.party === "D" || c.party === "R").map((c) => c.party));
    if (stage === "general" && !/general/i.test(ctx) && majors.size === 1 && cands.filter((c) => c.party === [...majors][0]).length >= 2 && !["CA", "WA", "LA", "AK"].includes(page.state)) {
      st2 = "primary";
      primaryParty = [...majors][0];
    }
    if (st2 !== "general" && primaryParty) for (const c of cands) if (c.party !== primaryParty && (c.party === "D" || c.party === "R")) primaryParty = undefined;
    // A primary box without a party in its title or heading: the party all its named candidates share.
    if (st2 !== "general" && !primaryParty && !openPrimary(page.state, page.year) && !yesNo) {
      const named = cands.filter((c) => !c.writein && !/^write-?ins?\b/i.test(c.name));
      const ps = new Set(named.map((c) => c.party));
      const labels = new Set(named.map((c) => c.partyLabel ?? ""));
      if (named.length && ps.size === 1 && (["D", "R", "L", "G"].includes([...ps][0]) || ([...ps][0] === "O" && labels.size === 1 && [...labels][0]))) primaryParty = [...ps][0];
    }
    // Louisiana: the open ("jungle") primary is stored as the general election and its second round as the runoff,
    // as in the federal race files; a party-less "primary" box is the first round.
    const laFirst = page.state === "LA" && st2 === "primary" && !primaryParty;
    if (laFirst) st2 = "general";
    // Several minor-party primaries in one box (California before 2012, "Others"): each line is its own contest.
    if (st2 !== "general" && !primaryParty && !openPrimary(page.state, page.year) && !yesNo && new Set(cands.filter((c) => c.winner).map((c) => c.party)).size > 1) continue;
    let total = finishCands(cands, null);
    if (total == null && cands.every((c) => c.pct == null)) continue;
    // A box that gives its winner no votes (2014 Iowa attorney general Republican primary: no name on the ballot, the
    // nominee chosen afterwards) or adds up to zero has no usable counts: they are unknown (null), not zero.
    let zeroNote;
    if (!yesNo && (total === 0 || cands.some((c) => c.winner && c.votes === 0))) {
      for (const c of cands) {
        c.votes = null;
        c.pct = null;
      }
      total = null;
      zeroNote = "Wikipedia's result box gives the nominee no votes, so the counts are left out.";
    }
    if (!cands.some((c) => c.winner) && total) {
      const top = cands[0];
      if (st2 === "general" && !(page.state === "LA" && (top.pct ?? 0) <= 50) && !(page.state === "GA" && (top.pct ?? 0) <= 50 && page.year >= 1990)) top.winner = true;
      else if (st2 === "runoff") top.winner = true;
      else if (st2 === "primary" && primaryParty && ((top.pct ?? 0) > 50 || !RUNOFF_STATES.has(page.state))) top.winner = true;
    }
    // Several "winning candidate" lines in a one-seat contest are the two who went on to a runoff (or, in a top-two
    // or nonpartisan primary, to the general election): they advanced, nobody won this round. In a board or court
    // contest that fills several seats they are the seats.
    const marked = cands.filter((c) => c.winner);
    let seats;
    if (marked.length > 1 && !yesNo) {
      const multi = MULTI_SEAT_OFFICES.has(office.slug) && !DISTRICT_SEAT.test(seatFrom(title) ?? headSeatOf(chain) ?? "") && (st2 === "general" || primaryParty) && !(st2 === "general" && (page.state === "LA" || page.state === "GA") && marked.every((c) => (c.pct ?? 0) <= 50));
      if (multi) seats = marked.length;
      else if (st2 === "runoff") continue; // two winners of a runoff: not a result we can read
      else if (st2 === "primary" || page.state === "LA" || page.state === "GA" || marked.every((c) => (c.pct ?? 100) <= 50)) {
        for (const c of marked) {
          delete c.winner;
          c.advanced = true;
        }
      } else continue; // two winners of a one-seat general election: ambiguous box
    }
    if (st2 === "general" && !yesNo && (page.state === "LA" || page.state === "GA") && !cands.some((c) => c.winner) && !cands.some((c) => c.advanced) && (cands[0]?.pct ?? 100) <= 50 && cands.length >= 2) {
      cands[0].advanced = true;
      cands[1].advanced = true;
    }
    // Recall ballots: the replacement-candidate question elects someone only if the recall itself passes, which a box
    // does not say; keep the votes, drop the winner marks.
    const recall = /recall/i.test(`${ctx} ${page.title}`) && !yesNo;
    if (recall) for (const c of cands) delete c.winner;
    // Seat: from the box title, else from the nearest heading that names one (a "District 4" section above the
    // "Republican primary" sub-section), not looking past the office's own heading.
    let headSeat = null;
    for (const h of chain) {
      headSeat = seatFrom(h);
      if (headSeat || classifyOffice(h)) break;
    }
    let seat = recall ? "recall-replacement" : seatFrom(title) ?? headSeat;
    // Minor-party primaries share the party bucket "O": the party's name keeps them apart in the id.
    if (st2 !== "general" && primaryParty === "O" && !seat) {
      const lbl = cands.find((c) => c.party === "O" && c.partyLabel && !/write/i.test(c.partyLabel))?.partyLabel ?? (`${title} ${chain[0] ?? ""}`.match(/\b(progressive|liberty union|constitution|working families|conservative|reform|independence|american independent|peace and freedom|mountain|alaskan independence|natural law|united utah|legal marijuana now|grassroots|unity)\b/i) || [])[1];
      const slug = slugify(String(lbl ?? "").replace(/\s*party\b.*$/i, "").replace(/\(.*\)/g, ""));
      if (slug) seat = slug;
    }
    const special = /special/i.test(ctx) || /special/i.test(page.title) || undefined;
    // A round's own date (from a multi-round box's separator row), when it is in the page's year.
    const roundDate = m.date && m.date.slice(0, 4) === String(page.year) && m.date !== electionDay(page.year) ? m.date : undefined;
    out.push({
      year: page.year,
      ...(roundDate ? { date: roundDate } : {}),
      state: page.state,
      office: office.slug,
      officeLabel: office.slug === "ballot_measure" ? title || "Ballot measure" : office.label,
      seat: seat ?? undefined,
      stage: st2,
      special,
      ...(seats ? { seats } : {}),
      ...(laFirst ? { _laFirst: true } : {}),
      primaryParty: st2 !== "general" ? primaryParty : undefined,
      cands: cands.map((c) => ({ ...c, pct: c.pct != null ? r2(c.pct) : null })),
      total,
      src: "wikipedia",
      url: wikiUrl(page.title),
      _page: page.cat,
      _boxTitle: title,
      ...(recall || zeroNote ? { note: [recall ? "Replacement candidates on a recall ballot; the leader takes office only if the recall question passes." : null, zeroNote].filter(Boolean).join(" ") } : {}),
      ...(yesNo ? { measure: { title: title || page.title, yes: cands.find((c) => /^(yes|for|approve)/i.test(c.name))?.votes ?? null, no: cands.find((c) => /^(no|against|reject)/i.test(c.name))?.votes ?? null, passed: null } } : {}),
    });
  }
  // Louisiana: where a page has the first round (a party-less "primary" box, now the general) for an office, its
  // "general election" box for that office is the second round.
  if (page.state === "LA") {
    for (const r of out) {
      if (r.stage !== "general" || r._laFirst || r.measure) continue;
      if (out.some((o) => o._laFirst && o.office === r.office && (o.seat ?? "") === (r.seat ?? ""))) r.stage = "runoff";
    }
  }
  // A party-less "runoff" box in a state without runoffs is the November general election of a nonpartisan office
  // (California's superintendent): the page has its general election, and its infobox (the primary's figures) is not.
  const novemberRunoff = (r) => r.stage === "runoff" && !r.primaryParty && !RUNOFF_STATES.has(page.state);
  // Fallbacks for an office page without a general-election box: its {{Election results}} table (every candidate),
  // else the infobox (nominees only).
  if ((page.cat === "office" || page.cat === "governor" || page.cat === "judicial") && pageOffice && !out.some((r) => r.office === pageOffice.slug && (r.stage === "general" || novemberRunoff(r))) && !(pageOffice.slug === "governor" && page.year % 2 === 0)) {
    const ib0 = parseInfobox(t);
    const ib0Office = ib0 && ib0.name ? classifyOffice(ib0.name) : null;
    const ib0Year = ib0 ? Number((ib0.name.match(/\b(19|20)\d\d\b/) || [])[0]) || ib0.dateYear : null;
    const er = (!ib0Office || ib0Office.slug === pageOffice.slug) && (!ib0Year || ib0Year === page.year) && !out.some((r) => r.office !== pageOffice.slug && r.stage === "general") ? parseElectionResults(t) : null;
    if (er) {
      const total = finishCands(er, null);
      er[0].winner = true;
      out.push({ year: page.year, state: page.state, office: pageOffice.slug, officeLabel: pageOffice.label, stage: "general", special: /special/i.test(page.title) || undefined, cands: er, total, src: "wikipedia", url: wikiUrl(page.title), _page: page.cat, _boxTitle: "election results" });
    }
  }
  if ((page.cat === "office" || page.cat === "governor" || page.cat === "judicial") && pageOffice && !out.some((r) => r.office === pageOffice.slug && (r.stage === "general" || novemberRunoff(r)))) {
    const ib = parseInfobox(t);
    // The infobox must be this office's and this year's (a missing office page often redirects to another race).
    const ibOffice = ib && ib.name ? classifyOffice(ib.name) : null;
    const ibYear = ib ? Number((ib.name.match(/\b(19|20)\d\d\b/) || [])[0]) || ib.dateYear : null;
    const cands = ib && ib.cands && (!ibOffice || ibOffice.slug === pageOffice.slug) && (!ibYear || ibYear === page.year) && !out.some((r) => r.office !== pageOffice.slug && r.stage === "general") ? ib.cands : null;
    if (cands && !(pageOffice.slug === "governor" && page.year % 2 === 0)) {
      const total = finishCands(cands, null);
      cands[0].winner = true;
      out.push({ year: page.year, state: page.state, office: pageOffice.slug, officeLabel: pageOffice.label, stage: "general", special: /special/i.test(page.title) || undefined, cands, total, src: "wikipedia", url: wikiUrl(page.title), note: "Main candidates only (from the article's infobox).", _page: page.cat, _boxTitle: "infobox" });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ballot measures
// ---------------------------------------------------------------------------

function parseDate(s, year) {
  const t = plainText(String(s ?? "").replace(/\{\{\s*nbsp\s*\}\}|&nbsp;/gi, " ")).replace(/\u00a0/g, " ");
  let m = t.match(/Start date\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i) || String(s ?? "").match(/Start date\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/i);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/([A-Za-z]{3,})\.?\s*(\d{1,2})\b(?:,?\s*(\d{4}))?/) || t.match(/(\d{1,2})\s+([A-Za-z]{3,})\s*(\d{4})?/);
  if (!m) return null;
  let mon, day, y;
  if (/^\d/.test(m[1])) [day, mon, y] = [m[1], m[2], m[3]];
  else [mon, day, y] = [m[1], m[2], m[3]];
  const mi = MONTHS.indexOf(mon.slice(0, 3).toLowerCase());
  if (mi < 0) return null;
  return `${y ?? year}-${String(mi + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function numPct(cellText) {
  const t = String(cellText ?? "").replace(/ /g, " ");
  const num = t.match(/(\d{1,3}(?:,\d{3})+|\d{4,})/);
  const pct = t.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  return { votes: num ? Number(num[1].replace(/,/g, "")) : null, pct: pct ? Number(pct[1]) : null };
}

function statusPassed(s) {
  const t = String(s ?? "").toLowerCase();
  if (/approved|passed|adopted|carried|ratified|enacted|yes\b/.test(t) && !/not (approved|passed)/.test(t)) return true;
  if (/failed|rejected|defeated|not (approved|passed)|repealed by voters|\bno\b/.test(t)) return false;
  return null;
}

function measureRace({ year, state, title, label, yes, no, yesPct, noPct, passed, date, url, page, note }) {
  const mk = measureKey(label || title);
  // A table row whose status contradicts its own counts under a simple-majority rule has its yes and no columns
  // swapped or misread (2012 Oregon Measure 80): the outcome is kept, the counts are not.
  if (passed != null && yes != null && no != null && yes !== no) {
    const rule = measurePassed(state, year, label || title, yes, no);
    if (rule != null && rule !== passed && (yes > no) !== passed && Math.abs(yes - no) > 0.02 * (yes + no) && measurePassed(state, year, label || title, 2, 1) === true) {
      note = [note, "The Wikipedia table's counts contradict its result and are left out."].filter(Boolean).join(" ");
      yes = null;
      no = null;
      yesPct = null;
      noPct = null;
    }
  }
  const tot = yes != null && no != null ? yes + no : null;
  if (passed == null && yes != null && no != null) passed = measurePassed(state, year, label || title, yes, no);
  const yp = tot ? r2((yes / tot) * 100) : yesPct ?? null;
  const np = tot ? r2((no / tot) * 100) : noPct ?? (yesPct != null ? r2(100 - yesPct) : null);
  if (date && date.slice(0, 4) !== String(year)) date = null;
  return {
    year,
    date: date && date !== electionDay(year) ? date : undefined,
    state,
    office: "ballot_measure",
    officeLabel: (label || title).slice(0, 90),
    seat: mk ? `${mk.type}-${mk.num}` : slugify(label || title, 40),
    stage: "general",
    cands: [
      { name: "Yes", party: "O", votes: yes ?? null, pct: yp, winner: passed === true || undefined },
      { name: "No", party: "O", votes: no ?? null, pct: np, winner: passed === false || undefined },
    ],
    total: tot,
    measure: { title: title.slice(0, 220), yes: yes ?? null, no: no ?? null, passed },
    src: "wikipedia",
    url,
    note,
    _mkey: mk,
    _page: page,
    _dateKnown: !!date,
  };
}

/** {{Infobox referendum}} on a per-measure article. */
function referendumInfobox(text, page) {
  const i = text.search(/\{\{\s*Infobox referendum/i);
  if (i < 0) return null;
  const end = templateEnd(text, i);
  if (end < 0) return null;
  const f = {};
  for (const part of splitFields(text.slice(i + 2, end - 2)).slice(1)) {
    const eq = part.indexOf("=");
    if (eq > 0) f[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
  }
  const n = (s) => {
    const v = stripRefs(s ?? "").replace(/'''?|<[^>]+>/g, "").replace(/[,\s]/g, "");
    return /^\d+$/.test(v) ? Number(v) : null;
  };
  const yes = n(f.yes);
  const no = n(f.no);
  if (yes == null || no == null) return null;
  const label = page.title.replace(/^\d{4} /, "").replace(new RegExp(`^${STATE_NAMES[page.state]} `), "");
  const title = plainText(f.title || f.name || page.title).replace(/\s+/g, " ").trim() || page.title;
  return measureRace({ year: page.year, state: page.state, title: title === page.title ? label : `${label}: ${title}`.slice(0, 220), label, yes, no, date: parseDate(f.date, page.year), url: wikiUrl(page.title), page: "measure" });
}

/** Ballot-measure tables on a yearly national page or a state page. */
function measureTables(text, page) {
  const out = [];
  const hs = headings(text);
  for (const tbl of parseTables(text)) {
    const g = grid(tbl.rows);
    if (!g.length) continue;
    const hi = g.findIndex((r) => r.every((c) => c?.header));
    if (hi < 0) continue;
    const head = g[hi].map((c) => c.text.toLowerCase());
    const col = (re) => head.findIndex((h) => re.test(h));
    const cMeasure = col(/^(measure|name|question|proposition|amendment|title|ballot measure|issue)/);
    const cStatus = col(/^(status|result|outcome)/);
    const cYes = col(/^yes/);
    const cNo = col(/^no\b/);
    const cDate = col(/^date/);
    const cState = col(/^state$/);
    const cYear = col(/^(year|election)$/);
    if (cMeasure < 0 || (cYes < 0 && cStatus < 0)) continue;
    const chain = headingChain(hs, tbl.start).map((h) => h.title).reverse();
    for (const row of g.slice(hi + 1)) {
      if (!row[cMeasure] || row.every((c) => c?.header)) continue;
      let state = page.state;
      if (state === "US") {
        const sname = cState >= 0 ? row[cState]?.text.trim() : chain.map((h) => h.replace(/\s*\(.*\)$/, "").trim()).find((h) => NAME_TO_ABBR[h]);
        state = NAME_TO_ABBR[sname] ?? null;
        if (!state && chain.length) {
          const cap = chain.find((h) => Object.values(STATE_NAMES).some((n) => h.startsWith(n)));
          if (cap) state = NAME_TO_ABBR[Object.values(STATE_NAMES).filter((n) => cap.startsWith(n)).sort((a, b) => b.length - a.length)[0]];
        }
        if (!state) {
          const cap2 = tbl.attrs && plainText(tbl.attrs);
          void cap2;
        }
      }
      if (!state) continue;
      const mcell = row[cMeasure];
      let title = mcell.text.replace(/\s+/g, " ").trim();
      if (!title || title.length < 3) continue;
      const link = (mcell.raw.match(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/) || [])[1];
      const sname = STATE_NAMES[state];
      let label = title.split(/,\s/)[0].replace(new RegExp(`^${sname}\\s+`), "").trim();
      if (!/\d|[A-Z]$/.test(label) && measureKey(title)) label = title.replace(new RegExp(`^${sname}\\s+`), "");
      const y = cYes >= 0 ? numPct(row[cYes]?.text) : { votes: null, pct: null };
      const n = cNo >= 0 ? numPct(row[cNo]?.text) : { votes: null, pct: null };
      const passed = cStatus >= 0 ? statusPassed(row[cStatus]?.text) : null;
      if (y.votes == null && n.votes == null && passed == null && y.pct == null) continue;
      // A state list page can be a redirect to an all-years list: take each row's year from a year column, the
      // section heading or the date, and keep 1976-2026 only.
      const yearIn = (t) => {
        const m = String(t ?? "").match(/\b(19\d\d|20[0-3]\d)\b/);
        return m ? Number(m[1]) : null;
      };
      const rowYear = (cYear >= 0 ? yearIn(row[cYear]?.text) : null) ?? chain.map(yearIn).find((y) => y) ?? (cDate >= 0 ? yearIn(row[cDate]?.text) : null) ?? page.year;
      if (rowYear < 1976 || rowYear > 2026) continue;
      if (page.state === "US" && rowYear !== page.year) continue;
      const date = cDate >= 0 ? parseDate(row[cDate]?.raw ?? row[cDate]?.text, rowYear) : null;
      out.push(
        measureRace({
          year: rowYear,
          state,
          title: title.replace(new RegExp(`^${sname}\\s+`), ""),
          label,
          yes: y.votes,
          no: n.votes,
          yesPct: y.pct,
          noPct: n.pct,
          passed,
          date,
          url: link && /\d{4}|Proposition|Amendment|Measure|Question|Initiative/i.test(link) ? wikiUrl(link.trim()) : wikiUrl(page.title),
          page: page.cat,
          note: y.votes == null && n.votes == null ? "Outcome only; the Wikipedia table gives no vote counts." : undefined,
        }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

const PAGE_RANK = { office: 4, governor: 4, judicial: 4, recall: 3, measure: 3, "measure-list": 2, "us-measure-list": 2, summary: 1 };

/** All Wikipedia proto races from the cache. Returns { races, pages }. */
export function parseWiki(cache, sel, redirects = {}) {
  const seen = new Map(); // page text -> best title, to skip redirect duplicates
  const entries = [...sel.entries()].filter(([t]) => typeof cache[t] === "string").sort((a, b) => (PAGE_RANK[b[1].cat] ?? 0) - (PAGE_RANK[a[1].cat] ?? 0));
  const races = [];
  let pages = 0;
  for (const [title, c] of entries) {
    const text = cache[title];
    const sig = `${text.length}:${text.slice(0, 200)}`;
    if (seen.has(sig)) continue;
    seen.set(sig, title);
    pages++;
    // The article the title resolves to: its own title is the link, and an office title that redirects to a page
    // for several offices ("2018 Texas elections") is read as that page.
    const real = redirects[title] ?? title;
    const realCls = real !== title ? classifyTitle(real) : null;
    // A title that redirects to another year's page ("1976 Illinois Secretary of State election" -> "1972 Illinois
    // elections") or to a page about the office across years ("State Auditor of Alabama") holds no result of this
    // contest: skip it. A redirect to the same year's state page or office page is read as that page.
    if (real !== title && c.cat !== "measure-list" && c.cat !== "us-measure-list" && !(realCls && realCls.year === c.year && realCls.state === c.state) && !(/elections$/.test(real) && real.startsWith(`${c.year} ${STATE_NAMES[c.state] ?? "?"}`))) continue;
    const page = { title: real, ...c, ...(real !== title && realCls && realCls.year === c.year ? { cat: realCls.cat } : real !== title && /elections$/.test(real) ? { cat: "summary" } : {}) };
    try {
      if (c.cat === "measure") {
        const r = referendumInfobox(text, page);
        if (r) races.push(r);
        else races.push(...pageBoxes(text, page).filter((x) => x.office === "ballot_measure"));
      } else if (c.cat === "us-measure-list" || c.cat === "measure-list") races.push(...measureTables(text, page));
      else races.push(...pageBoxes(text, page));
    } catch (e) {
      console.warn(`wiki: ${title}: ${e.message}`);
    }
  }
  // Within Wikipedia: the same contest on an office page and a summary page (or two redirect titles) is kept once.
  const keep = [];
  const byKey = new Map();
  for (const r of races) {
    const k = [r.state, r.year, r.office, r.stage, r.primaryParty ?? "", r.office === "ballot_measure" ? (r._mkey ? r._mkey.num : r.seat) : ""].join("|");
    const list = byKey.get(k) ?? [];
    const names = new Set(r.cands.slice(0, 3).map((c) => surname(c.name)));
    const dup = list.find((o) => {
      if (r.office === "ballot_measure") {
        if (o.date && r.date && o.date !== r.date) return false;
        if (o._dateKnown && r._dateKnown && (o.date ?? "") !== (r.date ?? "")) return false;
        // One number on two ballots the same year (Ohio's August and November 2023 Issue 1): the yes shares differ
        // widely. (Two pages read at different stages of a count differ a little and are the same measure.)
        const share = (x) => (x.measure?.yes != null && x.measure?.no != null && x.measure.yes + x.measure.no > 0 ? (100 * x.measure.yes) / (x.measure.yes + x.measure.no) : null);
        const so = share(o);
        const sr = share(r);
        if (so != null && sr != null && Math.abs(so - sr) > 8) return false;
        return true;
      }
      if ((o.seat ?? "") !== (r.seat ?? "") && o.seat && r.seat) return false;
      return o.cands.slice(0, 3).some((c) => names.has(surname(c.name)));
    });
    if (dup) {
      const better = (PAGE_RANK[r._page] ?? 0) > (PAGE_RANK[dup._page] ?? 0) || ((r.total ?? 0) > 0 && !dup.total) || (r.office === "ballot_measure" && r.total && !dup.total);
      if (better && !(dup.total && !r.total)) {
        keep[keep.indexOf(dup)] = r;
        list[list.indexOf(dup)] = r;
        if (r.office === "ballot_measure" && dup.measure?.passed != null && r.measure.passed == null) r.measure.passed = dup.measure.passed;
        if (r.office === "ballot_measure" && !r.date && dup.date) {
          r.date = dup.date;
          r._dateKnown = true;
        }
      } else if (r.office === "ballot_measure") {
        if (dup.measure && dup.measure.passed == null && r.measure?.passed != null) dup.measure.passed = r.measure.passed;
        if (!dup.date && r.date) {
          dup.date = r.date;
          dup._dateKnown = true;
        }
      }
      continue;
    }
    list.push(r);
    byKey.set(k, list);
    keep.push(r);
  }
  return { races: keep, pages, raw: races.length };
}
