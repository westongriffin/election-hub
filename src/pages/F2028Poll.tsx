import { useMemo, useState } from "react";
import type { F2028Of } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink, ExtLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import { loadPolls2028, useData } from "../lib/fetchData";
import { fmtInt, fmtMargin, fmtPct } from "../lib/format";
import { nameSlug, scenarioOnly, unitLabel } from "../lib/links";
import { average } from "../lib/forecast/model";
import { weightBreakdown } from "../lib/f2028-trends/trend";
import type { PollsFile } from "../lib/forecast/types";
import {
  NOT_A_CANDIDATE,
  POPULATION_LABEL,
  findRelease,
  nearReleases,
  pollIndex,
  pollMargin,
  shareIn,
  sidesOfMatchup,
  viaSourceId,
  withParam,
  type H2HQuestion,
  type PrimaryQuestion,
  type Release,
} from "../lib/f2028-trends/polls";
import { ScrollTable, SourcesBlock, plural, pollSourceRows, type SourceRow } from "../components/f2028trend/parts";
import { rangeText, sampleText, shareDigits } from "../components/f2028trend/pollBits";
import "../styles/f2028-trends.css";

export type F2028PollProps = { route: F2028Of<"poll"> };

const POLLS = "data/polls-2028.json";
const PARTY = { D: "Democratic", R: "Republican" } as const;

/** #/2028/poll/<release id>: one poll release, every question in it (head-to-heads and primaries), with sample, dates and source. */
export default function F2028Poll({ route }: F2028PollProps) {
  const polls = useData(loadPolls2028, POLLS);
  return (
    <div className="app eh-page ft-page">
      <SectionNav current={null} q={route.q} />
      {polls.status === "ok" ? (
        <Body file={polls.data} route={route} />
      ) : (
        <>
          <h1>Poll</h1>
          <DataStatus state={polls} what="the 2028 polls" retry={polls.retry} />
        </>
      )}
    </div>
  );
}

function Body({ file, route }: { file: PollsFile; route: F2028Of<"poll"> }) {
  const ix = pollIndex(file);
  const found = findRelease(ix, route.id);
  const [asOf] = useState(() => new Date());
  const r = found?.release ?? null;
  const where = r ? (r.geo === "US" ? "national" : unitLabel(r.geo)) : "";
  // Only the shared scenario settings travel with the trail (not this page's own view settings).
  const sq = scenarioOnly(route.q ?? "");
  const title = r ? `${r.pollster} poll, ${rangeText(r.start, r.end)}${r.geo !== "US" ? `, ${unitLabel(r.geo)}` : ""}` : "Poll not found";
  usePageMeta(
    r
      ? {
          title: `${title} · 2028`,
          crumbs: [
            { label: "2028 forecast", href: `#/2028${sq ? `?${sq}` : ""}` },
            { label: "National polls", href: `#/2028/national${sq ? `?${sq}` : ""}` },
            { label: r.pollster, href: `#/2028/pollster/${encodeURIComponent(r.slug)}${sq ? `?${sq}` : ""}` },
            { label: rangeText(r.start, r.end) },
          ],
        }
      : { title: "Poll not found · 2028" },
  );

  if (!r) {
    const near = nearReleases(ix, route.id.toLowerCase());
    return (
      <>
        <h1>Poll not found</h1>
        <div className="card ft-card" role="status">
          <p>
            No poll in the current 2028 poll file matches this address. Polls drop out when Wikipedia's tables remove or merge them, or when the pollster
            or dates are corrected.
          </p>
          {near.length ? (
            <>
              <p>Other polls by what looks like the same pollster:</p>
              <ul className="ft-list">
                {near.map((x) => (
                  <li key={x.id}>
                    <DrillLink to={{ kind: "poll", id: x.id, q: route.q }}>
                      {x.pollster}, {rangeText(x.start, x.end)}
                      {x.geo !== "US" ? `, ${unitLabel(x.geo)}` : ""}
                    </DrillLink>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p>
            <DrillLink to={{ kind: "f2028", sub: "national", q: route.q }}>See every national poll</DrillLink>
          </p>
        </div>
      </>
    );
  }

  const h2h = r.questions.filter((x): x is H2HQuestion => x.kind === "h2h");
  const prim = r.questions.filter((x): x is PrimaryQuestion => x.kind === "primary");
  const samples = [...new Set(r.questions.map((x) => sampleText(x.poll)))];
  const others = (ix.pollsters.get(r.slug)?.releases ?? []).filter((x) => x.id !== r.id);
  const srcRows: SourceRow[] = [
    ...r.urls.map((u, i) => ({ id: `poll-url-${i}`, what: <ExtLink href={u}>{r.pollster}: the poll as published{r.urls.length > 1 ? ` (link ${i + 1})` : ""}</ExtLink> })),
    ...[...new Set(r.questions.map((x) => viaSourceId(x.poll.via)))].map((id) => ({ id, what: id === "wikipedia-polls" ? "where the numbers were read" : "where the numbers were read (not yet in Wikipedia's tables)" })),
  ];

  return (
    <>
      <h1>{title}</h1>
      <p className="eh-lede">
        {plural(r.questions.length, "question")} from this release in the 2028 poll file: {h2h.length ? plural(h2h.length, "head-to-head matchup") : "no head-to-heads"}
        {prim.length ? ` and ${plural(prim.length, "primary question")}` : ""}.
      </p>
      <section className="card ft-card" aria-labelledby="ft-poll-facts">
        <h2 id="ft-poll-facts">About this poll</h2>
        <dl className="ft-dl">
          <dt>Pollster</dt>
          <dd>
            <DrillLink to={{ kind: "pollster", slug: r.slug, q: route.q }}>{r.pollster}</DrillLink>
          </dd>
          <dt>Field dates</dt>
          <dd>{rangeText(r.start, r.end)}</dd>
          <dt>Where</dt>
          <dd>{r.geo === "US" ? <DrillLink to={{ kind: "f2028", sub: "national", q: route.q }}>National</DrillLink> : <DrillLink to={{ kind: "unit", code: r.geo, q: route.q }}>{where}</DrillLink>}</dd>
          <dt>Sample</dt>
          <dd>
            {samples.length === 1 ? samples[0] : `${samples.join("; ")} (differs by question)`}
            {r.questions.some((x) => x.poll.population) ? (
              <span className="ft-quiet">
                {" "}
                ·{" "}
                {[...new Set(r.questions.map((x) => x.poll.population).filter(Boolean))]
                  .map((p) => `${p} = ${POPULATION_LABEL[p!]}`)
                  .join(", ")}
              </span>
            ) : null}
          </dd>
          <dt>Source</dt>
          <dd>
            {r.urls.length ? (
              r.urls.map((u, i) => (
                <span key={u}>
                  {i ? " · " : ""}
                  <ExtLink href={u}>{r.urls.length > 1 ? `Link ${i + 1}` : "The poll as published"}</ExtLink>
                </span>
              ))
            ) : (
              <span className="ft-quiet">No link in the source table</span>
            )}
          </dd>
          <dt>Read from</dt>
          <dd>
            {[...new Set(r.questions.map((x) => viaSourceId(x.poll.via)))].map((id, i) => (
              <span key={id}>
                {i ? ", " : ""}
                <DrillLink to={{ kind: "source", id }}>{id === "wikipedia-polls" ? "Wikipedia's polling tables" : id === "votehub" ? "VoteHub" : id === "pollcheck" ? "PollCheck" : id}</DrillLink>
              </span>
            ))}
          </dd>
        </dl>
      </section>

      {h2h.length ? <H2HTable questions={h2h} focus={found?.focus ?? null} q={route.q} asOf={asOf} geo={r.geo} /> : null}
      {prim.map((p, i) => (
        <PrimaryCard key={`${p.party}-${i}`} q={p} route={route} />
      ))}

      <OtherPolls others={others} release={r} q={route.q} />
      <SourcesBlock items={[...srcRows, ...pollSourceRows(file).filter((x) => r.questions.some((y) => viaSourceId(y.poll.via) === x.id))]} asOf={file.checkedAt ?? file.generatedAt} />
    </>
  );
}

function H2HTable({ questions, focus, q, asOf, geo }: { questions: H2HQuestion[]; focus: string | null; q: string; asOf: Date; geo: string }) {
  const rows = useMemo(
    () =>
      questions.map((x) => {
        const pool = x.geo === "US" ? x.matchup.national : (x.matchup.states[x.geo] ?? []);
        const a = average(pool, x.matchup, asOf);
        const w = weightBreakdown(pool, x.matchup, asOf).rows.find((r) => r.poll.id === x.poll.id) ?? null;
        return { x, w, margin: pollMargin(x.poll, x.matchup), share: a.weightSum > 0 ? (a.weights[x.poll.id] ?? 0) / a.weightSum : 0 };
      }),
    [questions, asOf],
  );
  const digits = shareDigits(questions.flatMap((x) => x.poll.results.map((r) => r.pct)));
  const hasI = questions.some((x) => sidesOfMatchup(x.matchup).I);
  const hasUnd = questions.some((x) => x.poll.undecided != null);
  return (
    <section className="card ft-card" aria-labelledby="ft-h2h-h">
      <div className="ft-card-head">
        <h2 id="ft-h2h-h">Head-to-head matchups</h2>
        <p>Each candidate's share opens their 2028 page; the margin opens that matchup's {geo === "US" ? "national average" : "state forecast"}.</p>
      </div>
      <ScrollTable label="Head-to-head matchups in this poll">
        <table className="ft-table">
          <thead>
            <tr>
              <th scope="col">Matchup</th>
              <th scope="col" className="num">
                Republican
              </th>
              <th scope="col" className="num">
                Democrat
              </th>
              {hasI ? (
                <th scope="col" className="num">
                  Independent
                </th>
              ) : null}
              {hasUnd ? (
                <th scope="col" className="num">
                  Undecided
                </th>
              ) : null}
              <th scope="col" className="num">
                Two-party margin
              </th>
              <th scope="col" className="num">
                Share of today's average
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ x, margin, share }) => {
              const s = sidesOfMatchup(x.matchup);
              const mq = withParam(q, "m", x.matchup.key);
              const cell = (c: typeof s.D | null) => {
                if (!c) return <td className="num">—</td>;
                const v = shareIn(x.poll.results, c.name);
                return (
                  <td className={`num ft-${c.party}`}>
                    <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q: mq }}>
                      {c.short} {v != null ? fmtPct(v, digits) : "—"}
                    </DrillLink>
                  </td>
                );
              };
              const target = x.geo === "US" ? { kind: "f2028" as const, sub: "national" as const, q: mq } : { kind: "unit" as const, code: x.geo, q: mq };
              return (
                <tr key={x.poll.id} className={x.poll.id === focus ? "is-focus" : undefined} aria-current={x.poll.id === focus ? "true" : undefined}>
                  <th scope="row">
                    <DrillLink to={target}>{x.matchup.label}</DrillLink>
                  </th>
                  {cell(s.R)}
                  {cell(s.D)}
                  {hasI ? cell(s.I) : null}
                  {hasUnd ? <td className="num">{x.poll.undecided != null ? fmtPct(x.poll.undecided, digits) : "—"}</td> : null}
                  <td className={`num ft-${margin != null && margin > 0 ? "D" : margin != null && margin < 0 ? "R" : "O"}`}>
                    <DrillLink to={target}>{fmtMargin(margin, { D: s.D.short, R: s.R.short })}</DrillLink>
                  </td>
                  <td className="num">{share > 0 ? <DrillLink to={target}>{fmtPct(share * 100)}</DrillLink> : <span className="ft-quiet">not counted today</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
      <p className="ft-quiet small">
        Two-party margin is (D − R) / (D + R). Share of today's average is this poll's weight among all {geo === "US" ? "national" : "state"} polls of the matchup; it falls as the poll ages and
        when the pollster releases a newer one.
      </p>
      <h3 className="ft-h3" id="ft-weight-h">
        How this poll is weighted today
      </h3>
      <ul className="ft-weights" aria-labelledby="ft-weight-h">
        {rows.map(({ x, w, share }) => {
          const mq = withParam(q, "m", x.matchup.key);
          const avgRef = x.geo === "US" ? { kind: "f2028" as const, sub: "national" as const, q: mq } : { kind: "unit" as const, code: x.geo, q: mq };
          const f = (n: number) => `×${n.toFixed(2)}`;
          return (
            <li key={x.poll.id}>
              <strong>{x.matchup.label}:</strong>{" "}
              {!w ? (
                "not in the average."
              ) : w.dropped ? (
                <>not counted ({w.dropped}).</>
              ) : (
                <>
                  weight <strong className="tabular">{w.weight.toFixed(3)}</strong>
                  {w.factorsOk ? (
                    <>
                      {" "}
                      = recency <span className="tabular">{f(w.recency)}</span> ({fmtInt(w.age)} days old; halves every 120 days) × sample{" "}
                      <span className="tabular">{f(w.sample)}</span> ({x.poll.sample != null ? `n = ${fmtInt(x.poll.sample)}` : "sample not reported"}) × population{" "}
                      <span className="tabular">{f(w.population)}</span> ({x.poll.population ?? "not stated"}) × repeat pollster <span className="tabular">{f(w.repeat)}</span>
                      {w.rank ? ` (the pollster's ${w.rank + 1}${w.rank === 1 ? "nd" : w.rank === 2 ? "rd" : "th"} newest)` : " (the pollster's newest)"}
                    </>
                  ) : null}
                  , <strong className="tabular">{fmtPct(share * 100)}</strong> of{" "}
                  <DrillLink to={avgRef}>{x.geo === "US" ? "today's national average" : `today's ${unitLabel(x.geo)} average`}</DrillLink>.
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PrimaryCard({ q, route }: { q: PrimaryQuestion; route: F2028Of<"poll"> }) {
  const res = q.poll.results.filter((r) => Number.isFinite(r.pct)).sort((a, b) => b.pct - a.pct);
  const max = Math.max(10, ...res.map((r) => r.pct));
  const digits = shareDigits(res.map((r) => r.pct));
  const color = q.party === "D" ? "var(--D)" : "var(--R)";
  return (
    <section className="card ft-card" aria-labelledby={`ft-prim-${q.party}`}>
      <div className="ft-card-head">
        <h2 id={`ft-prim-${q.party}`}>
          <DrillLink to={{ kind: "f2028", sub: "primaries", q: route.q }}>{PARTY[q.party]} primary</DrillLink>
        </h2>
        <p>
          {sampleText(q.poll)} · {rangeText(q.poll.start, q.poll.end)}
          {q.poll.via ? (
            <>
              {" "}
              · via <DrillLink to={{ kind: "source", id: viaSourceId(q.poll.via) }}>{q.poll.via}</DrillLink>
            </>
          ) : null}
        </p>
      </div>
      <ul className="ft-bars" aria-label={`${PARTY[q.party]} primary results in this poll`}>
        {res.map((r) => {
          const named = !NOT_A_CANDIDATE.test(r.name) && nameSlug(r.name);
          return (
            <li key={r.name}>
              <span>{named ? <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(r.name), q: route.q }}>{r.name}</DrillLink> : r.name}</span>
              <span className="ft-bar" aria-hidden="true">
                <span style={{ width: `${(r.pct / max) * 100}%`, background: named ? color : "var(--O)" }} />
              </span>
              <span className="num">{named ? <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(r.name), q: route.q }}>{fmtPct(r.pct, digits)}</DrillLink> : fmtPct(r.pct, digits)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function OtherPolls({ others, release, q }: { others: Release[]; release: Release; q: string }) {
  return (
    <section className="card ft-card" aria-labelledby="ft-other-h">
      <h2 id="ft-other-h">Other polls by {release.pollster}</h2>
      {others.length ? (
        <ul className="ft-list">
          {others.slice(0, 12).map((x) => (
            <li key={x.id}>
              <DrillLink to={{ kind: "poll", id: x.id, q }}>
                {rangeText(x.start, x.end)}
                {x.geo !== "US" ? `, ${unitLabel(x.geo)}` : ""}
              </DrillLink>{" "}
              <span className="ft-quiet">· {plural(x.questions.length, "question")}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ft-quiet">This is the only {release.pollster} poll in the file.</p>
      )}
      <p>
        <DrillLink to={{ kind: "pollster", slug: release.slug, q }}>
          All {release.pollster} polls and how they lean ({fmtInt(others.length + 1)})
        </DrillLink>
      </p>
    </section>
  );
}
