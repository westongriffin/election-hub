import { useMemo, useState } from "react";
import type { F2028Of } from "../lib/route";
import type { ApprovalFile } from "../lib/datafiles";
import type { DatumRef } from "../lib/links";
import { loadApproval, useData } from "../lib/fetchData";
import { fmtDate, fmtInt, fmtPct, fmtStamp } from "../lib/format";
import { averageOn, dailySeries, HALF_LIFE_DAYS, kindWords, MAX_AGE_DAYS, MIN_POLLS, subjectsOf, type APoll, type Subject } from "../lib/f2028data/approval";
import { dayOf, fieldDates, fmtSigned, hoursSince, isoOfDay } from "../lib/f2028data/days";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink, ExtLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { Legend, TimeChart, type TDot, type TSeries } from "../components/f2028data/TimeChart";
import { ScrollBox } from "../components/f2028data/ScrollBox";
import { LinkSwitch, param, withParams } from "../components/f2028data/Switch";
import { Sources, SrcLink, type SrcItem } from "../components/f2028data/Sources";
import "../styles/f2028-data.css";

export type F2028ApprovalProps = { route: F2028Of<"approval"> };

const WIKI_URL = "https://en.wikipedia.org/wiki/Opinion_polling_on_the_second_Trump_presidency";
/** Where each subject's own page is on this site (history candidate pages, the 2028 candidate page). */
const PROFILE: Record<string, { to: DatumRef; label: string }[]> = {
  "donald-trump": [{ to: { kind: "candidate", slug: "donald-trump" }, label: "Donald Trump's election history" }],
  "jd-vance": [
    { to: { kind: "f2028candidate", slug: "jd-vance" }, label: "JD Vance in the 2028 forecast" },
    { to: { kind: "candidate", slug: "jd-vance-oh" }, label: "his election history" },
  ],
  "marco-rubio": [{ to: { kind: "candidate", slug: "marco-rubio-fl" }, label: "Marco Rubio's election history" }],
  "kristi-noem": [{ to: { kind: "candidate", slug: "kristi-noem-sd" }, label: "Kristi Noem's election history" }],
  "lee-zeldin": [{ to: { kind: "candidate", slug: "lee-zeldin-ny" }, label: "Lee Zeldin's election history" }],
  "linda-mcmahon": [{ to: { kind: "candidate", slug: "linda-e-mcmahon-ct" }, label: "Linda McMahon's election history" }],
  "matt-gaetz": [{ to: { kind: "candidate", slug: "matt-gaetz-fl" }, label: "Matt Gaetz's election history" }],
  "mehmet-oz": [{ to: { kind: "candidate", slug: "mehmet-c-oz-pa" }, label: "Mehmet Oz's election history" }],
  "mike-huckabee": [{ to: { kind: "candidate", slug: "mike-huckabee-ar" }, label: "Mike Huckabee's election history" }],
  "pam-bondi": [{ to: { kind: "candidate", slug: "pam-bondi-fl" }, label: "Pam Bondi's election history" }],
  "robert-f-kennedy-jr": [{ to: { kind: "candidate", slug: "robert-f-kennedy-jr" }, label: "Robert F. Kennedy Jr.'s election history" }],
  "tulsi-gabbard": [{ to: { kind: "candidate", slug: "tulsi-gabbard-hi" }, label: "Tulsi Gabbard's election history" }],
  "vivek-ramaswamy": [{ to: { kind: "candidate", slug: "vivek-ramaswamy-oh" }, label: "Vivek Ramaswamy's election history" }],
  congress: [
    { to: { kind: "balance", year: 2026, chamber: "house" }, label: "House balance of power" },
    { to: { kind: "balance", year: 2026, chamber: "senate" }, label: "Senate balance of power" },
  ],
};

const RANGES: { key: string; label: string; days: number | null }[] = [
  { key: "90d", label: "90 days", days: 90 },
  { key: "6m", label: "6 months", days: 183 },
  { key: "1y", label: "1 year", days: 365 },
  { key: "2y", label: "2 years", days: 730 },
  { key: "all", label: "All", days: null },
];

const COLOR = { net: "var(--ink)", yes: "var(--f2d-yes)", no: "var(--f2d-no)" };
const PAGE = 30;

/** Source registry id for a poll's "via". */
const viaId = (via: string | undefined) => (via === "Wikipedia" ? "wikipedia" : "votehub");
const WIKI_FALLBACK = { name: "Wikipedia: Opinion polling on the second Trump presidency", url: WIKI_URL, publisher: "Wikipedia contributors", licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };

/** #/2028/approval: approval and favorability trackers with every poll behind them. Data: public/data/approval.json. */
export default function F2028Approval({ route }: F2028ApprovalProps) {
  const st = useData(loadApproval, "data/approval.json");
  const file = st.status === "ok" ? st.data : null;
  const subjects = useMemo(() => (file ? subjectsOf(file) : []), [file]);
  usePageMeta({ title: "Approval and favorability · 2028" });

  return (
    <div className="app eh-page f2d">
      <SectionNav current={"approval"} q={route.q} />
      <h1>Approval and favorability</h1>
      <p className="eh-lede f2d-lede">
        How Americans rate the president, the vice president, Congress and the Supreme Court in national polls: a running average of every
        poll, with each poll linked to where it was published. These are not 2028 vote intentions; for those see the{" "}
        <DrillLink to={{ kind: "f2028", sub: "national" }}>national polling average</DrillLink>.
      </p>
      <DataStatus state={st} what="the approval and favorability polls" retry={st.retry} />
      {file ? <Body file={file} subjects={subjects} q={route.q} /> : null}
    </div>
  );
}

function Body({ file, subjects, q }: { file: ApprovalFile; subjects: Subject[]; q: string }) {
  const lastDay = Math.max(dayOf(file.generatedAt), ...subjects.map((s) => s.polls[s.polls.length - 1]?.day ?? -Infinity));
  const subjParam = param(q, "subj");
  const kindParam = param(q, "kind");
  const subj = subjects.find((s) => s.slug === subjParam && s.kind === kindParam) ?? subjects.find((s) => s.slug === subjParam) ?? subjects[0] ?? null;
  const stale = hoursSince(file.generatedAt) > 72;
  const current = useMemo(() => new Map(subjects.map((s) => [s.id, averageOn(s, lastDay).avg])), [subjects, lastDay]);

  if (!subj)
    return (
      <div className="card f2d-note" role="status">
        The approval file has no polls yet.
      </div>
    );

  const main = subjects.filter((s) => s.polls.length >= 20);
  const few = subjects.filter((s) => s.polls.length < 20);
  const link = (s: Subject): DatumRef => ({ kind: "f2028", sub: "approval", q: withParams(q, { subj: s.slug, kind: s.kind }) });

  return (
    <>
      {stale ? (
        <div className="card f2d-warn" role="status">
          <strong>This file may be out of date.</strong> It was last rebuilt {fmtStamp(file.generatedAt)}; the daily refresh may have failed. Newer polls
          will appear after the next successful update.
        </div>
      ) : null}

      <nav className="card f2d-subjects" aria-labelledby="f2d-subj-h">
        <h2 id="f2d-subj-h">Choose a tracker</h2>
        <ul className="f2d-subject-grid">
          {main.map((s) => {
            const a = current.get(s.id);
            const w = kindWords(s.kind);
            const on = s.id === subj.id;
            return (
              <li key={s.id}>
                <DrillLink to={link(s)} replace className={`f2d-subject${on ? " is-current" : ""}`} aria-current={on ? "true" : undefined}>
                  <span className="f2d-subject-name">
                    {s.subject} <span className="f2d-quiet">{w.noun}</span>
                  </span>
                  <span className="f2d-subject-val">
                    {a ? (
                      <>
                        Net <strong className={a.net >= 0 ? "f2d-pos" : "f2d-neg"}>{fmtSigned(a.net)}</strong>
                      </>
                    ) : (
                      <span className="f2d-quiet">no recent average</span>
                    )}
                    <span className="f2d-quiet"> · {fmtInt(s.polls.length)} polls</span>
                  </span>
                </DrillLink>
              </li>
            );
          })}
        </ul>
        {few.length ? (
          <details className="f2d-few">
            <summary>
              Fewer than 20 polls: {few.length} more {few.length === 1 ? "tracker" : "trackers"} (cabinet members and others, from Wikipedia)
            </summary>
            <ul className="f2d-few-list">
              {few.map((s) => (
                <li key={s.id}>
                  <DrillLink to={link(s)} replace aria-current={s.id === subj.id ? "true" : undefined} className={s.id === subj.id ? "is-current" : undefined}>
                    {s.subject} {kindWords(s.kind).noun}
                  </DrillLink>{" "}
                  <span className="f2d-quiet">
                    ({s.polls.length} {s.polls.length === 1 ? "poll" : "polls"}, last {fmtDate(s.polls[s.polls.length - 1]?.end)})
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </nav>

      <Tracker key={subj.id} s={subj} q={q} lastDay={lastDay} />

      <section className="card f2d-method" aria-labelledby="f2d-method-h">
        <h2 id="f2d-method-h">How the average works</h2>
        <p>
          Each day's average weighs every poll that ended in the previous {MAX_AGE_DAYS} days the way the 2028 model weighs its polls: newer polls
          count more (a poll loses half its weight every {HALF_LIFE_DAYS} days; the model uses 120 days because it looks two years ahead, which would
          hide month-to-month moves in approval), larger samples count more up to 3,000 people, likely voters count fully, registered voters 0.9 and all
          adults 0.75, and each older poll from the same pollster counts half as much as the next newer one, so a daily tracker does not swamp the
          others. A day needs at least {MIN_POLLS} polls in the window to have an average. Net is the approve (or favorable) share minus the
          disapprove (or unfavorable) share of the average.
        </p>
        <p>
          The same poll can come from both VoteHub and Wikipedia; copies with the same pollster, an end date within a day and numbers within a point are
          counted once. Polls are national; the population (LV likely voters, RV registered voters, A all adults) is as each pollster reports it.
        </p>
        {file.coverage ? <p className="f2d-quiet">Coverage: {file.coverage}</p> : null}
      </section>

      <Sources
        asOf={file.generatedAt}
        items={[
          ...(file.sources ?? []).map(
            (s): SrcItem => ({
              id: s.name === "Wikipedia" ? "wikipedia-approval" : s.name === "VoteHub" ? "votehub" : s.name.toLowerCase(),
              url: s.url,
              what: s.name === "VoteHub" ? "approval and favorability polls (Trump, Vance, Congress, Supreme Court)" : "polls VoteHub lacks, and cabinet members",
              fallback:
                s.name === "Wikipedia"
                  ? WIKI_FALLBACK
                  : { name: s.name, url: s.url, licence: s.licence, licenceUrl: s.licenceUrl, publisher: s.name },
            }),
          ),
        ]}
        note={<>Each poll in the tables links to the pollster's own release where the source gives one. Credit: VoteHub (CC BY 4.0) and Wikipedia contributors (CC BY-SA 4.0).</>}
      />
    </>
  );
}

function Tracker({ s, q, lastDay }: { s: Subject; q: string; lastDay: number }) {
  const w = kindWords(s.kind);
  const firstDay = s.polls[0]?.day ?? lastDay;
  const span = lastDay - firstDay;
  const rangeKey = param(q, "range") ?? (span > 400 ? "1y" : "all");
  const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[RANGES.length - 1];
  const view = param(q, "view") === "split" ? "split" : "net";
  const [shown, setShown] = useState(PAGE);

  const daily = useMemo(() => dailySeries(s, lastDay), [s, lastDay]);
  const { avg, share } = useMemo(() => averageOn(s, lastDay), [s, lastDay]);
  const monthAgo = daily.length > 30 ? daily[daily.length - 31] : null;
  const lastPoll = s.polls[s.polls.length - 1] ?? null;
  const daysSinceLast = lastPoll ? lastDay - lastPoll.day : Infinity;
  const viaCount = s.polls.reduce((m, p) => m.set(p.via ?? "VoteHub", (m.get(p.via ?? "VoteHub") ?? 0) + 1), new Map<string, number>());
  const mainVia = [...viaCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "VoteHub";
  const srcOf = (via: string | undefined) => (via === "Wikipedia" ? { id: "wikipedia-approval", fallback: WIKI_FALLBACK } : { id: viaId(via) });

  const xDomain: [number, number] = [range.days == null ? firstDay : Math.max(firstDay, lastDay - range.days), lastDay];
  const canAverage = daily.some((d) => d != null);

  const series: TSeries[] =
    view === "net"
      ? [{ key: "net", label: `Net ${w.noun}`, color: COLOR.net, points: daily.map((d, i) => ({ t: firstDay + i, v: d ? d.net : null })) }]
      : [
          { key: "yes", label: w.yes, color: COLOR.yes, points: daily.map((d, i) => ({ t: firstDay + i, v: d ? d.yes : null })) },
          { key: "no", label: w.no, color: COLOR.no, points: daily.map((d, i) => ({ t: firstDay + i, v: d ? d.no : null })) },
        ];
  const dots: TDot[] =
    view === "net"
      ? s.polls.map((p) => ({ t: p.day, v: p.net, color: "var(--ink-2)" }))
      : s.polls.flatMap((p) => [
          { t: p.day, v: p.yes, color: COLOR.yes },
          { t: p.day, v: p.no, color: COLOR.no },
        ]);
  const byDay = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of s.polls) m.set(p.day, (m.get(p.day) ?? 0) + 1);
    return m;
  }, [s]);

  const rows = useMemo(() => s.polls.map((p, j) => ({ p, j })).reverse(), [s]);
  const profile = PROFILE[s.slug];
  const title = `${s.subject} ${w.noun}`;
  const avgSrc = srcOf(mainVia);

  return (
    <section className="card f2d-tracker" aria-labelledby="f2d-tracker-h">
      <div className="f2d-head">
        <h2 id="f2d-tracker-h">{title}</h2>
        {profile ? (
          <p className="f2d-quiet">
            See{" "}
            {profile.map((p, i) => (
              <span key={i}>
                {i > 0 ? " and " : null}
                <DrillLink to={p.to}>{p.label}</DrillLink>
              </span>
            ))}
            .
          </p>
        ) : null}
      </div>

      {avg ? (
        <dl className="f2d-stats">
          <div>
            <dt>{w.yes}</dt>
            <dd>
              <SrcLink {...avgSrc}>{fmtPct(avg.yes)}</SrcLink>
            </dd>
          </div>
          <div>
            <dt>{w.no}</dt>
            <dd>
              <SrcLink {...avgSrc}>{fmtPct(avg.no)}</SrcLink>
            </dd>
          </div>
          <div>
            <dt>Net</dt>
            <dd className={avg.net >= 0 ? "f2d-pos" : "f2d-neg"}>
              <SrcLink {...avgSrc}>{fmtSigned(avg.net)}</SrcLink>
              {monthAgo ? <span className="f2d-stat-sub">{fmtSigned(avg.net - monthAgo.net)} in 30 days</span> : null}
            </dd>
          </div>
          <div>
            <dt>Polls in the average</dt>
            <dd>
              <SrcLink {...avgSrc}>{fmtInt(avg.polls)}</SrcLink>
              <span className="f2d-stat-sub">ended in the last {MAX_AGE_DAYS} days</span>
            </dd>
          </div>
          {lastPoll ? (
            <div>
              <dt>Latest poll</dt>
              <dd>
                {lastPoll.url ? <ExtLink href={lastPoll.url}>{fmtDate(lastPoll.end)}</ExtLink> : <SrcLink {...srcOf(lastPoll.via)}>{fmtDate(lastPoll.end)}</SrcLink>}
                <span className="f2d-stat-sub">{lastPoll.pollster}</span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="f2d-note card">
          {s.polls.length < MIN_POLLS
            ? `Only ${s.polls.length} ${s.polls.length === 1 ? "poll" : "polls"} in the file, too few for an average. Each poll is listed below.`
            : `No average for ${fmtDate(isoOfDay(lastDay))}: fewer than ${MIN_POLLS} polls ended in the last ${MAX_AGE_DAYS} days.`}
        </p>
      )}
      {lastPoll && daysSinceLast > 45 ? (
        <p className="f2d-warn-inline" role="note">
          No new poll since {fmtDate(lastPoll.end)} ({fmtInt(daysSinceLast)} days). {avg ? "The average leans on older polls." : ""}
        </p>
      ) : null}

      {canAverage || s.polls.length ? (
        <>
          <div className="f2d-controls">
            <LinkSwitch
              label="Time range"
              options={RANGES.filter((r) => r.days == null || r.days < span + 30).map((r) => ({
                key: r.key,
                label: r.label,
                current: r.key === range.key,
                to: { kind: "f2028", sub: "approval", q: withParams(q, { subj: s.slug, kind: s.kind, range: r.key }) },
              }))}
            />
            <LinkSwitch
              label="What to draw"
              options={[
                { key: "net", label: "Net", current: view === "net", to: { kind: "f2028", sub: "approval", q: withParams(q, { subj: s.slug, kind: s.kind, view: null }) } },
                {
                  key: "split",
                  label: `${w.yes} and ${w.no.toLowerCase()}`,
                  current: view === "split",
                  to: { kind: "f2028", sub: "approval", q: withParams(q, { subj: s.slug, kind: s.kind, view: "split" }) },
                },
              ]}
            />
          </div>
          <TimeChart
            series={canAverage ? series : []}
            dots={dots}
            xDomain={xDomain}
            height={280}
            yFmt={(v) => (view === "net" ? fmtSigned(v, 0) : `${Math.round(v)}%`)}
            vFmt={(v) => (view === "net" ? fmtSigned(v) : fmtPct(v))}
            refLine={view === "net" ? { v: 0, label: "Even" } : null}
            label={`${title}: ${view === "net" ? "net" : `${w.yes.toLowerCase()} and ${w.no.toLowerCase()}`} average over time, with each poll as a dot`}
            summary={avg ? `Latest average: ${w.yes.toLowerCase()} ${fmtPct(avg.yes)}, ${w.no.toLowerCase()} ${fmtPct(avg.no)}, net ${fmtSigned(avg.net)}.` : undefined}
            extra={(t) => {
              const n = byDay.get(t);
              return n ? <span className="f2d-readout-item f2d-quiet">{n === 1 ? "1 poll ended this day" : `${n} polls ended this day`}</span> : null;
            }}
          />
          <Legend
            items={[
              ...series.map((x) => ({ key: x.key, color: x.color, label: `${x.label} (average)` })),
              { key: "dots", color: view === "net" ? "var(--ink-2)" : COLOR.yes, label: "One poll", dot: true },
            ]}
          />
        </>
      ) : null}

      <h3 className="f2d-h3" id="f2d-polls-h">
        Every poll, newest first <span className="f2d-quiet">({fmtInt(s.polls.length)})</span>
      </h3>
      <ScrollBox label={`${title} polls`}>
        <table className="f2d-table">
          <caption className="sr-only">
            {title} polls, newest first. Weight is each poll's share of today's average.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="left">
                Pollster
              </th>
              <th scope="col" className="left">
                Dates
              </th>
              <th scope="col" className="num">
                Sample
              </th>
              <th scope="col" className="num">
                {w.yes}
              </th>
              <th scope="col" className="num">
                {w.no}
              </th>
              <th scope="col" className="num">
                Net
              </th>
              <th scope="col" className="num">
                Weight now
              </th>
              <th scope="col" className="left">
                Via
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map(({ p, j }) => (
              <PollRow key={`${p.i}-${p.via}`} p={p} weight={share.get(j) ?? 0} srcOf={srcOf} />
            ))}
          </tbody>
        </table>
      </ScrollBox>
      {rows.length > shown ? (
        <div className="f2d-more">
          <button type="button" className="eh-btn" onClick={() => setShown((n) => n + PAGE * 3)}>
            Show {Math.min(PAGE * 3, rows.length - shown)} more
          </button>
          <button type="button" className="eh-btn" onClick={() => setShown(rows.length)}>
            Show all {fmtInt(rows.length)}
          </button>
        </div>
      ) : null}
      {s.dupes ? (
        <p className="f2d-quiet">
          {s.dupes} {s.dupes === 1 ? "poll appears" : "polls appear"} in both sources and {s.dupes === 1 ? "is" : "are"} counted once.
        </p>
      ) : null}
    </section>
  );
}

const POP_WORDS: Record<string, string> = { LV: "likely voters", RV: "registered voters", A: "adults" };

function PollRow({ p, weight, srcOf }: { p: APoll; weight: number; srcOf: (via: string | undefined) => { id: string; fallback?: SrcItem["fallback"] } }) {
  // Every cell drills to the poll's own release (the pollster cell shows the off-site mark once per row).
  const cell = (text: string) =>
    p.url ? (
      <DrillLink to={{ kind: "external", url: p.url }} className="f2d-xq">
        {text}
      </DrillLink>
    ) : (
      <SrcLink {...srcOf(p.via)}>{text}</SrcLink>
    );
  const via = srcOf(p.via);
  return (
    <tr>
      <th scope="row" className="left">
        {p.url ? <ExtLink href={p.url}>{p.pollster}</ExtLink> : <SrcLink {...via}>{p.pollster}</SrcLink>}
        {p.partisan ? <span className={`f2d-tag f2d-tag-${p.partisan}`}>{p.partisan === "D" ? "Dem sponsor" : "Rep sponsor"}</span> : null}
      </th>
      <td className="left">{cell(fieldDates(p.start, p.end))}</td>
      <td className="num">
        {cell(p.sample ? `${fmtInt(p.sample)}${p.population ? ` ${p.population}` : ""}` : p.population ?? "—")}
        {p.population ? <span className="sr-only"> ({POP_WORDS[p.population]})</span> : null}
      </td>
      <td className="num">{cell(`${p.yes}%`)}</td>
      <td className="num">{cell(`${p.no}%`)}</td>
      <td className={`num ${p.net >= 0 ? "f2d-pos" : "f2d-neg"}`}>{cell(fmtSigned(p.net, 0))}</td>
      <td className="num">{weight > 0 ? cell(fmtPct(weight * 100)) : <span className="f2d-quiet">{cell("0%")}</span>}</td>
      <td className="left">
        <SrcLink {...via}>{p.via ?? "VoteHub"}</SrcLink>
      </td>
    </tr>
  );
}
