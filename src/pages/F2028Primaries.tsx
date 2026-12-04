import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { F2028Of } from "../lib/route";
import { STATE_NAMES } from "../lib/route";
import type { PrimaryContest, Primaries2028 } from "../lib/datafiles";
import type { DatumRef } from "../lib/links";
import { nameSlug } from "../lib/links";
import { loadPolls2028, loadPrimaries2028, useData, type UseData } from "../lib/fetchData";
import type { PollsFile } from "../lib/forecast/types";
import { fmtDate, fmtInt, fmtPct, fmtStamp } from "../lib/format";

const WEEKDAY_DATE_UTC = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
import { NOMINATION_WINDOW_DAYS, nominationStandings } from "../lib/forecast/nomination";
import { dayOf, hoursSince } from "../lib/f2028data/days";
import { EXTRA_NAMES } from "../lib/f2028data/tiles";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { ScrollBox, SortTh, type SortDir } from "../components/f2028data/ScrollBox";
import { LinkSwitch, param, withParams } from "../components/f2028data/Switch";
import { Sources, SrcLink, type SrcItem } from "../components/f2028data/Sources";
import { RampLegend, TileMap, type TileDatum } from "../components/f2028data/TileMap";
import "../styles/f2028-data.css";

export type F2028PrimariesProps = { route: F2028Of<"primaries"> };

type P = "D" | "R";
const PARTY_NAME: Record<P, string> = { D: "Democratic", R: "Republican" };

// Sources: the DNC report is in the registry; the RNC rules and Wikipedia calendar pages fall back to their own pages
// until the registry has entries for them.
const RNC: SrcItem = {
  id: "rnc-rules",
  fallback: { name: "Rules of the Republican Party, Rule No. 14", url: "https://prod-static.gop.com/media/Rules_Of_The_Republican_Party.pdf", publisher: "Republican National Committee", licence: "Published party rules (facts)" },
};
const WIKI: SrcItem = {
  id: "wikipedia-primaries-2028",
  fallback: {
    name: "Wikipedia: 2028 presidential primaries",
    url: "https://en.wikipedia.org/wiki/2028_Democratic_Party_presidential_primaries",
    publisher: "Wikipedia contributors",
    licence: "CC BY-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
};
const DNC: SrcItem = { id: "dnc-rbc" };

const isState = (code: string) => code in STATE_NAMES;
const unitName = (code: string) => STATE_NAMES[code] ?? EXTRA_NAMES[code] ?? code;
/** A contest's place: a link to the state's 2028 page, plain text for territories and Democrats Abroad (no page). */
function Place({ code, children }: { code: string; children?: ReactNode }) {
  const label = children ?? unitName(code);
  return isState(code) ? <DrillLink to={{ kind: "unit", code }}>{label}</DrillLink> : <>{label}</>;
}
const delegatesD = (c: PrimaryContest) => (c.pledged ?? 0) + (c.auto ?? 0);
const past2024 = (note: string | undefined) => /2024: (.+)$/.exec(note ?? "")?.[1]?.replace(/\.$/, "") ?? null;
const MONTH_STEP = (iso: string | null): number | null => {
  if (!iso) return null;
  const m = Number(iso.slice(5, 7));
  return m <= 1 ? 4 : m === 2 ? 3 : m === 3 ? 2 : m === 4 ? 1 : 0;
};

/** #/2028/primaries: primary calendar and delegate allocation for both parties. Data: public/data/primaries-2028.json. */
export default function F2028Primaries({ route }: F2028PrimariesProps) {
  const st = useData(loadPrimaries2028, "data/primaries-2028.json");
  const polls = useData(loadPolls2028, "data/polls-2028.json");
  const file = st.status === "ok" ? st.data : null;
  usePageMeta({ title: "Primaries and delegates · 2028" });
  return (
    <div className="app eh-page f2d">
      <SectionNav current={"primaries"} q={route.q} />
      <h1>2028 primaries and delegates</h1>
      <p className="eh-lede f2d-lede">
        When each state votes in the 2028 presidential nominating contests and how many delegates it sends. No contest has been held yet, so there are
        no delegates won to count: this page tracks the calendar and the delegate totals as the parties set them.
      </p>
      <DataStatus state={st} what="the 2028 primary calendar" retry={st.retry} />
      {file ? <Body file={file} q={route.q} pollsState={polls} /> : null}
    </div>
  );
}

function Body({ file, q, pollsState }: { file: Primaries2028; q: string; pollsState: UseData<PollsFile> }) {
  const party: P = param(q, "party") === "R" ? "R" : "D";
  const color = param(q, "color") === "delegates" ? "delegates" : "date";
  const D = file.D, R = file.R;
  const dSum = D.contests.reduce((a, c) => a + (c.pledged ?? 0), 0);
  const dAuto = D.contests.reduce((a, c) => a + (c.auto ?? 0), 0);
  const rSum = R.contests.reduce((a, c) => a + (c.pledged ?? 0), 0);
  const dTotal = (D.totalPledged ?? dSum) + (D.totalAuto ?? dAuto);
  const secondBallot = Math.floor(dTotal / 2) + 1;
  const stale = hoursSince(file.generatedAt) > 24 * 10;

  return (
    <>
      {stale ? (
        <div className="card f2d-warn" role="status">
          <strong>This file may be out of date.</strong> It was last rebuilt {fmtStamp(file.generatedAt)}.
        </div>
      ) : null}

      <div className="f2d-two">
        <section className="card f2d-party-card" aria-labelledby="f2d-dsum">
          <h2 id="f2d-dsum">
            <span className="f2d-pdot p-D" aria-hidden="true" /> Democrats
          </h2>
          <dl className="f2d-stats">
            <div>
              <dt>Pledged delegates</dt>
              <dd>
                <SrcLink {...DNC}>{fmtInt(D.totalPledged ?? dSum)}</SrcLink>
              </dd>
            </div>
            <div>
              <dt>Automatic delegate votes</dt>
              <dd>
                <SrcLink {...DNC}>{fmtInt(D.totalAuto ?? dAuto)}</SrcLink>
              </dd>
            </div>
            <div>
              <dt>Needed, first ballot</dt>
              <dd>
                <SrcLink {...DNC}>{fmtInt(D.toWin)}</SrcLink>
                <span className="f2d-stat-sub">majority of pledged</span>
              </dd>
            </div>
            <div>
              <dt>Needed, later ballots</dt>
              <dd>
                <SrcLink {...DNC}>{fmtInt(secondBallot)}</SrcLink>
                <span className="f2d-stat-sub">majority of all {fmtInt(dTotal)} votes</span>
              </dd>
            </div>
          </dl>
          {D.note ? <p className="f2d-small">{D.note}</p> : null}
          {D.totalPledged != null && dSum !== D.totalPledged ? (
            <p className="f2d-warn-inline">The state rows add up to {fmtInt(dSum)} pledged delegates, not the DNC's total of {fmtInt(D.totalPledged)}.</p>
          ) : null}
        </section>
        <section className="card f2d-party-card" aria-labelledby="f2d-rsum">
          <h2 id="f2d-rsum">
            <span className="f2d-pdot p-R" aria-hidden="true" /> Republicans <span className="f2d-est">Estimate</span>
          </h2>
          <dl className="f2d-stats">
            <div>
              <dt>Delegates (estimated)</dt>
              <dd>
                <SrcLink {...RNC}>{fmtInt(R.total ?? rSum)}</SrcLink>
              </dd>
            </div>
            <div>
              <dt>Needed to win (estimated)</dt>
              <dd>
                <SrcLink {...RNC}>{fmtInt(R.toWin)}</SrcLink>
                <span className="f2d-stat-sub">majority of all delegates</span>
              </dd>
            </div>
          </dl>
          <p className="f2d-small">
            <strong>These Republican numbers are this site's estimate, not the party's.</strong> {R.note}
          </p>
        </section>
      </div>

      <Nominations pollsState={pollsState} />

      <Calendar file={file} q={q} />

      <section className="card f2d-mapcard" aria-labelledby="f2d-map-h">
        <div className="f2d-head">
          <h2 id="f2d-map-h">Map: {color === "date" ? "when each state votes" : "delegates by state"}</h2>
        </div>
        <div className="f2d-controls">
          <LinkSwitch
            label="Party"
            options={(["D", "R"] as const).map((p) => ({ key: p, label: PARTY_NAME[p], current: party === p, to: { kind: "f2028", sub: "primaries", q: withParams(q, { party: p === "D" ? null : p }) } }))}
          />
          <LinkSwitch
            label="Color by"
            options={[
              { key: "date", label: "Date", current: color === "date", to: { kind: "f2028", sub: "primaries", q: withParams(q, { color: null }) } },
              { key: "delegates", label: "Delegates", current: color === "delegates", to: { kind: "f2028", sub: "primaries", q: withParams(q, { color: "delegates" }) } },
            ]}
          />
        </div>
        <PrimaryMap contests={party === "D" ? D.contests : R.contests} party={party} color={color} />
      </section>

      <DelegateTable file={file} q={q} />

      <Sources
        asOf={file.generatedAt}
        items={[
          { ...DNC, what: "Democratic delegates by state and the early-state dates" },
          { ...RNC, what: "the formula behind this site's Republican estimate" },
          { ...WIKI, what: "the calendar as dates are set, and the 2024 dates and delegates" },
          ...(file.sources ?? [])
            .filter((s) => !/demrulz|gop\.com|2028_Democratic_Party_presidential_primaries/.test(s.url))
            .map((s): SrcItem => ({ id: `ext:${s.url}`, fallback: { name: s.title, url: s.url } })),
          { id: "wikipedia-polls", what: "nomination polls" },
          { id: "votehub", what: "nomination polls" },
        ]}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Nomination polling averages
// ---------------------------------------------------------------------------

function Nominations({ pollsState }: { pollsState: UseData<PollsFile> }) {
  const file = pollsState.status === "ok" ? pollsState.data : null;
  const avgs = useMemo(() => {
    if (!file) return null;
    const asOf = new Date();
    // Same rule as the nomination cards on #/2028 and the candidate pages (lib/forecast/nomination.ts).
    return { D: nominationStandings(file.primaries?.D ?? [], asOf, 6), R: nominationStandings(file.primaries?.R ?? [], asOf, 6) };
  }, [file]);
  return (
    <section className="card f2d-noms" aria-labelledby="f2d-noms-h">
      <div className="f2d-head">
        <h2 id="f2d-noms-h">Nomination polling averages</h2>
        <p className="f2d-quiet">
          National primary polls that ended in the last {NOMINATION_WINDOW_DAYS} days (all polls if none did), weighted as in the{" "}
          <DrillLink to={{ kind: "f2028" }}>2028 forecast</DrillLink>; the same averages as the forecast page's nomination cards. Delegates are won state by
          state, so a national lead is only a rough guide.
        </p>
      </div>
      {pollsState.status !== "ok" ? <DataStatus state={pollsState} what="the nomination polls" retry={pollsState.retry} /> : null}
      {avgs ? (
        <div className="f2d-two f2d-two-tight">
          {(["D", "R"] as const).map((p) => (
            <div key={p}>
              <h3 className="f2d-h3">
                <span className={`f2d-pdot p-${p}`} aria-hidden="true" /> {PARTY_NAME[p]}
              </h3>
              {avgs[p].list.length ? (
                <ol className="f2d-nom-list">
                  {avgs[p].list.map((c) => {
                    const to: DatumRef = { kind: "f2028candidate", slug: nameSlug(c.name) };
                    const max = Math.max(...avgs[p].list.map((x) => x.pct), 1);
                    return (
                      <li key={c.name}>
                        <DrillLink to={to} className="f2d-nom-name">
                          {c.name}
                        </DrillLink>
                        <span className="f2d-bar" aria-hidden="true">
                          <i className={`f2d-bar-fill t-${p}`} style={{ width: `${(c.pct / Math.max(max, 40)) * 100}%` }} />
                        </span>
                        <DrillLink to={to} className="f2d-nom-pct">
                          {fmtPct(c.pct)}
                        </DrillLink>
                        <DrillLink to={to} className="f2d-quiet f2d-nom-n" aria-label={`${c.name}: ${fmtInt(c.polls)} polls in the average, listed on the candidate's page`}>
                          {fmtInt(c.polls)} polls
                        </DrillLink>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="f2d-quiet">No recent {PARTY_NAME[p]} primary polls.</p>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

type Entry = { party: P; c: PrimaryContest };

/** del= on this page: the delegate table limited to the contests held by a date ("2028-03-07", Democratic dates) or to
 *  one party's contests with no date yet ("tbd-D", "tbd-R"). The calendar's running totals link there. */
const DEL_PARAM = "del";
const delRef = (q: string, v: string | null): DatumRef => ({ kind: "f2028", sub: "primaries", q: withParams(q, { [DEL_PARAM]: v }) });

function Calendar({ file, q }: { file: Primaries2028; q: string }) {
  const entries: Entry[] = [...file.D.contests.map((c) => ({ party: "D" as const, c })), ...file.R.contests.map((c) => ({ party: "R" as const, c }))];
  const dated = entries.filter((e) => e.c.date).sort((a, b) => a.c.date!.localeCompare(b.c.date!) || a.party.localeCompare(b.party) || a.c.state.localeCompare(b.c.state));
  const byDate = new Map<string, Entry[]>();
  for (const e of dated) byDate.set(e.c.date!, [...(byDate.get(e.c.date!) ?? []), e]);
  const tbd = { D: entries.filter((e) => !e.c.date && e.party === "D"), R: entries.filter((e) => !e.c.date && e.party === "R") };
  const window = /window from (.+?) to before (.+?\d{4})/.exec(file.D.contests.find((c) => /window from/.test(c.note ?? ""))?.note ?? "");
  const dTotal = file.D.totalPledged ?? file.D.contests.reduce((a, c) => a + (c.pledged ?? 0), 0);
  let cum = 0;

  // Timeline: Jan 1 to Jun 30, 2028.
  const t0 = dayOf("2028-01-01"), t1 = dayOf("2028-06-30");
  const marks = [...byDate.entries()].map(([d, es], i) => ({ d, es, x: ((dayOf(d) - t0) / (t1 - t0)) * 100, alt: i % 2 === 1 }));
  const months = ["2028-01-01", "2028-02-01", "2028-03-01", "2028-04-01", "2028-05-01", "2028-06-01"].map((d) => ({ d, x: ((dayOf(d) - t0) / (t1 - t0)) * 100 }));

  return (
    <section className="card f2d-calendar" aria-labelledby="f2d-cal-h">
      <div className="f2d-head">
        <h2 id="f2d-cal-h">Calendar</h2>
        <p className="f2d-quiet">
          {dated.length} {dated.length === 1 ? "contest has" : "contests have"} a date so far
          {window ? `; every other Democratic contest must be held from ${window[1]} until before ${window[2]}` : ""}.
          Republican dates follow as states set them.
        </p>
      </div>
      {marks.length ? (
        <div className="f2d-timeline" aria-hidden="true">
          <div className="f2d-tl-track">
            {months.map((m) => (
              <span key={m.d} className="f2d-tl-month" style={{ left: `${m.x}%` }}>
                {fmtDate(m.d).split(" ")[0]}
              </span>
            ))}
            {marks.map((m) => (
              <span key={m.d} className={`f2d-tl-mark${m.alt ? " is-alt" : ""}`} style={{ left: `${m.x}%` }}>
                <i className={`f2d-tl-dot t-${m.es[0].party}`} />
                <b>{m.es.map((e) => e.c.state).join(" ")}</b>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <ol className="f2d-cal">
        {[...byDate.entries()].map(([d, es]) => {
          const dDel = es.filter((e) => e.party === "D").reduce((a, e) => a + (e.c.pledged ?? 0), 0);
          cum += dDel;
          return (
            <li key={d} className="f2d-cal-day">
              <h3 className="f2d-cal-date">
                <time dateTime={d}>{WEEKDAY_DATE_UTC.format(new Date(`${d}T12:00:00Z`))}</time>
              </h3>
              <ul>
                {es.map((e) => (
                  <li key={`${e.party}${e.c.state}`} className="f2d-cal-item">
                    <span className={`f2d-ptag p-${e.party}`}>{e.party === "D" ? "Dem" : "Rep"}</span>
                    <Place code={e.c.state} />
                    <span className="f2d-quiet">{e.c.type === "unknown" ? "contest" : e.c.type}</span>
                    <span>
                      <SrcLink {...(e.party === "D" ? DNC : RNC)}>{fmtInt(e.c.pledged)}</SrcLink> {e.party === "D" ? "pledged" : "delegates (est.)"}
                      {e.party === "D" && e.c.auto ? (
                        <>
                          {" "}
                          + <SrcLink {...DNC}>{fmtInt(e.c.auto)}</SrcLink> automatic
                        </>
                      ) : null}
                    </span>
                    {e.c.note ? <span className="f2d-cal-note">{e.c.note}</span> : null}
                  </li>
                ))}
              </ul>
              {dDel ? (
                <p className="f2d-cal-cum">
                  <span className="f2d-bar f2d-bar-wide" aria-hidden="true">
                    <i className="f2d-bar-fill t-D" style={{ width: `${(cum / dTotal) * 100}%` }} />
                  </span>
                  Democratic pledged delegates chosen by this date: <DrillLink to={delRef(q, d)}>{fmtInt(cum)}</DrillLink> (
                  <DrillLink to={delRef(q, d)}>{fmtPct((cum / dTotal) * 100)}</DrillLink> of <SrcLink {...DNC}>{fmtInt(dTotal)}</SrcLink>)
                </p>
              ) : null}
            </li>
          );
        })}
        <li className="f2d-cal-day f2d-cal-tbd">
          <h3 className="f2d-cal-date">Date not set yet</h3>
          {(["D", "R"] as const).map((p) =>
            tbd[p].length ? (
              <details key={p} className="f2d-tbd">
                <summary>
                  <span className={`f2d-ptag p-${p}`}>{p === "D" ? "Dem" : "Rep"}</span> {tbd[p].length} {PARTY_NAME[p]} contests,{" "}
                  {fmtInt(tbd[p].reduce((a, e) => a + (e.c.pledged ?? 0), 0))} {p === "D" ? "pledged delegates" : "delegates (est.)"}
                </summary>
                <p className="f2d-small">
                  <DrillLink to={delRef(q, `tbd-${p}`)}>
                    {tbd[p].length} contests, {fmtInt(tbd[p].reduce((a, e) => a + (e.c.pledged ?? 0), 0))} {p === "D" ? "pledged delegates" : "delegates (est.)"}
                  </DrillLink>{" "}
                  in the delegate table.
                </p>
                <ul className="f2d-tbd-list">
                  {[...tbd[p]]
                    .sort((a, b) => unitName(a.c.state).localeCompare(unitName(b.c.state)))
                    .map((e) => (
                      <li key={e.c.state}>
                        <Place code={e.c.state} /> <SrcLink {...(p === "D" ? DNC : RNC)}>{fmtInt(e.c.pledged)}</SrcLink>
                      </li>
                    ))}
                </ul>
              </details>
            ) : null,
          )}
        </li>
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

function PrimaryMap({ contests, party, color }: { contests: PrimaryContest[]; party: P; color: "date" | "delegates" }) {
  const total = (c: PrimaryContest) => (party === "D" ? delegatesD(c) : (c.pledged ?? 0));
  const vals = contests.map(total).sort((a, b) => a - b);
  const q = (f: number) => vals[Math.min(vals.length - 1, Math.floor(f * vals.length))] ?? 0;
  const cuts = [q(0.2), q(0.4), q(0.6), q(0.8)];
  const step = (v: number) => (v < cuts[0] ? 0 : v < cuts[1] ? 1 : v < cuts[2] ? 2 : v < cuts[3] ? 3 : 4);
  const data: Record<string, TileDatum> = {};
  for (const c of contests) {
    const n = total(c);
    const what = party === "D" ? `${fmtInt(c.pledged)} pledged and ${fmtInt(c.auto ?? 0)} automatic delegates` : `about ${fmtInt(c.pledged)} delegates (estimate)`;
    const when = c.date ? fmtDate(c.date) : "date not set";
    data[c.state] = {
      step: color === "date" ? MONTH_STEP(c.date) : step(n),
      value: color === "date" ? (c.date ? `${Number(c.date.slice(5, 7))}/${Number(c.date.slice(8, 10))}` : "") : fmtInt(n),
      desc: `${unitName(c.state)}, ${PARTY_NAME[party]} ${c.type === "unknown" ? "contest" : c.type}: ${when}; ${what}`,
      to: isState(c.state) ? { kind: "unit", code: c.state } : null,
    };
  }
  const legend =
    color === "date" ? (
      <RampLegend
        items={[
          { step: 4, label: "January" },
          { step: 3, label: "February" },
          { step: 2, label: "March" },
          { step: 1, label: "April" },
          { step: 0, label: "May–June" },
          { step: null, label: "Not set yet" },
        ]}
      />
    ) : (
      <RampLegend
        items={[
          { step: 0, label: `under ${cuts[0]}` },
          { step: 1, label: `${cuts[0]}–${cuts[1] - 1}` },
          { step: 2, label: `${cuts[1]}–${cuts[2] - 1}` },
          { step: 3, label: `${cuts[2]}–${cuts[3] - 1}` },
          { step: 4, label: `${cuts[3]} or more` },
        ]}
      />
    );
  return (
    <>
      <TileMap
        data={data}
        label={`${PARTY_NAME[party]} contests ${color === "date" ? "by date" : "by number of delegates"}; each state links to its 2028 page`}
        legend={legend}
      />
      <p className="f2d-quiet">
        {party === "D" ? "Democratic delegates include automatic delegates (superdelegates). " : "Republican numbers are this site's estimate. "}
        Each square is one state or D.C.; select it to open that state's 2028 forecast page. The table below has the same numbers.
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Delegates table
// ---------------------------------------------------------------------------

type Row = { code: string; name: string; d: PrimaryContest | null; r: PrimaryContest | null };

function DelegateTable({ file, q }: { file: Primaries2028; q: string }) {
  const del = param(q, DEL_PARAM);
  const byDate = del && /^\d{4}-\d{2}-\d{2}$/.test(del) ? del : null;
  const tbdParty = del === "tbd-D" ? "D" : del === "tbd-R" ? "R" : null;
  const keep = (r: Row) =>
    byDate ? !!r.d?.date && r.d.date <= byDate : tbdParty === "D" ? !!r.d && !r.d.date : tbdParty === "R" ? !!r.r && !r.r.date : true;
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!del) return;
    head.current?.scrollIntoView({ block: "start" });
    head.current?.focus({ preventScroll: true });
  }, [del]);
  const page2024 = (p: "Democratic" | "Republican") => file.sources?.find((s) => s.url.includes(`2024_${p}_Party_presidential_primaries`))?.url ?? null;
  const past = (note: string | undefined, p: "Democratic" | "Republican") => {
    const text = past2024(note);
    const url = page2024(p);
    if (!text) return <span className="f2d-quiet">—</span>;
    return url ? (
      <DrillLink to={{ kind: "external", url }} className="f2d-xq">
        {text}
      </DrillLink>
    ) : (
      <SrcLink {...WIKI}>{text}</SrcLink>
    );
  };
  const [sort, setSort] = useState<{ id: string; dir: SortDir }>({ id: "name", dir: "asc" });
  const rows = useMemo(() => {
    const m = new Map<string, Row>();
    for (const c of file.D.contests) m.set(c.state, { code: c.state, name: unitName(c.state), d: c, r: null });
    for (const c of file.R.contests) m.set(c.state, { ...(m.get(c.state) ?? { code: c.state, name: unitName(c.state), d: null, r: null }), r: c });
    return [...m.values()];
  }, [file]);
  const sorted = useMemo(() => {
    const k = sort.dir === "asc" ? 1 : -1;
    const v = (r: Row): number | string => {
      switch (sort.id) {
        case "dp":
          return r.d?.pledged ?? -1;
        case "da":
          return r.d?.auto ?? -1;
        case "dt":
          return r.d ? delegatesD(r.d) : -1;
        case "r":
          return r.r?.pledged ?? -1;
        case "date":
          return r.d?.date ?? r.r?.date ?? "9999";
        default:
          return r.name;
      }
    };
    return [...rows].filter(keep).sort((a, b) => {
      const x = v(a), y = v(b);
      return (typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number)) * k || a.name.localeCompare(b.name);
    });
  }, [rows, sort, del]);
  const onSort = (id: string, dir: SortDir) => setSort({ id, dir });
  const shownRows = rows.filter(keep);
  const sum = (f: (r: Row) => number) => shownRows.reduce((a, r) => a + f(r), 0);

  return (
    <section className="card f2d-deltable" aria-labelledby="f2d-del-h" ref={head} tabIndex={-1}>
      <div className="f2d-head">
        <h2 id="f2d-del-h">Delegates by state</h2>
        <p className="f2d-quiet">
          Democratic numbers are the DNC's allocation (timing bonuses not yet added). Republican numbers are this site's estimate from RNC Rule 14 and
          include each state's three national committee members.
        </p>
      </div>
      {del ? (
        <p className="f2d-filter" role="status">
          {byDate
            ? `Showing the ${shownRows.length} Democratic contests held by ${fmtDate(byDate)}: ${fmtInt(sum((r) => r.d?.pledged ?? 0))} pledged delegates.`
            : tbdParty
              ? `Showing the ${shownRows.length} ${PARTY_NAME[tbdParty]} contests with no date yet: ${fmtInt(sum((r) => (tbdParty === "D" ? (r.d?.pledged ?? 0) : (r.r?.pledged ?? 0))))} ${tbdParty === "D" ? "pledged delegates" : "delegates (est.)"}.`
              : "Unknown filter."}{" "}
          <DrillLink to={delRef(q, null)}>Show every state</DrillLink>
        </p>
      ) : null}
      <ScrollBox label="Delegates by state, both parties">
        <table className="f2d-table f2d-del">
          <caption className="sr-only">Delegates by state or territory: Democratic pledged and automatic, Republican estimate, and dates. Sortable by column.</caption>
          <thead>
            <tr>
              <SortTh id="name" sort={sort.id} dir={sort.dir} onSort={onSort} defaultDir="asc">
                State
              </SortTh>
              <SortTh id="dp" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Dem pledged
              </SortTh>
              <SortTh id="da" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Dem automatic
              </SortTh>
              <SortTh id="dt" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Dem total
              </SortTh>
              <SortTh id="r" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Rep (est.)
              </SortTh>
              <SortTh id="date" sort={sort.id} dir={sort.dir} onSort={onSort} defaultDir="asc">
                Date
              </SortTh>
              <th scope="col" className="left">
                2024 (Dem)
              </th>
              <th scope="col" className="left">
                2024 (Rep)
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.code}>
                <th scope="row" className="left">
                  <Place code={r.code} />
                </th>
                <td className="num">{r.d ? <SrcLink {...DNC}>{fmtInt(r.d.pledged)}</SrcLink> : <span className="f2d-quiet">—</span>}</td>
                <td className="num">{r.d ? <SrcLink {...DNC}>{fmtInt(r.d.auto ?? 0)}</SrcLink> : <span className="f2d-quiet">—</span>}</td>
                <td className="num">{r.d ? <SrcLink {...DNC}>{fmtInt(delegatesD(r.d))}</SrcLink> : <span className="f2d-quiet">—</span>}</td>
                <td className="num f2d-estcell">{r.r ? <SrcLink {...RNC}>{fmtInt(r.r.pledged)}</SrcLink> : <span className="f2d-quiet">no contest</span>}</td>
                <td className="left">
                  {r.d?.date || r.r?.date ? (
                    <SrcLink {...(r.d?.date ? DNC : WIKI)}>{fmtDate(r.d?.date ?? r.r?.date)}</SrcLink>
                  ) : (
                    <span className="f2d-quiet">not set</span>
                  )}
                </td>
                <td className="left f2d-wrapcell">{past(r.d?.note, "Democratic")}</td>
                <td className="left f2d-wrapcell">{past(r.r?.note, "Republican")}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="left">
                {del ? "Total shown" : "Total"}
              </th>
              <td className="num">
                <SrcLink {...DNC}>{fmtInt(sum((r) => r.d?.pledged ?? 0))}</SrcLink>
              </td>
              <td className="num">
                <SrcLink {...DNC}>{fmtInt(sum((r) => r.d?.auto ?? 0))}</SrcLink>
              </td>
              <td className="num">
                <SrcLink {...DNC}>{fmtInt(sum((r) => (r.d ? delegatesD(r.d) : 0)))}</SrcLink>
              </td>
              <td className="num">
                <SrcLink {...RNC}>{fmtInt(sum((r) => r.r?.pledged ?? 0))}</SrcLink>
              </td>
              <td />
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </ScrollBox>
      <details className="f2d-rnotes">
        <summary>How each Republican estimate is built</summary>
        <ul>
          {[...file.R.contests]
            .sort((a, b) => unitName(a.state).localeCompare(unitName(b.state)))
            .map((c) => (
              <li key={c.state}>
                <Place code={c.state} />: <SrcLink {...RNC}>{fmtInt(c.pledged)}</SrcLink> <span className="f2d-quiet">{c.note?.replace(/\. Date not set yet\..*$/, ".")}</span>
              </li>
            ))}
        </ul>
      </details>
    </section>
  );
}
