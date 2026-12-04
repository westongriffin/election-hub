import { useMemo } from "react";
import type { F2028Of } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import { loadPolls2028, useData } from "../lib/fetchData";
import { fmtDate, fmtInt, fmtMargin, fmtPct } from "../lib/format";
import { nameSlug, unitLabel } from "../lib/links";
import type { PollsFile } from "../lib/forecast/types";
import { h2hReleaseId, pollIndex, sidesOfMatchup, viaSourceId, withParam, type Release } from "../lib/f2028-trends/polls";
import { houseLean, primaryLean } from "../lib/f2028-trends/trend";
import { ScrollTable, SourcesBlock, plural, pollSourceRows } from "../components/f2028trend/parts";
import { rangeText, sampleText } from "../components/f2028trend/pollBits";
import "../styles/f2028-trends.css";

export type F2028PollsterProps = { route: F2028Of<"pollster"> };

const POLLS = "data/polls-2028.json";

/** "+2.3 pts" / "−1.0 pts" / "0.0 pts". */
const signed = (v: number) => `${v > 0.05 ? "+" : v < -0.05 ? "−" : ""}${Math.abs(v).toFixed(1)} pts`;

/** #/2028/pollster/<slug>: every 2028 poll by one pollster and how its numbers lean against the other pollsters. */
export default function F2028Pollster({ route }: F2028PollsterProps) {
  const polls = useData(loadPolls2028, POLLS);
  return (
    <div className="app eh-page ft-page">
      <SectionNav current={null} q={route.q} />
      {polls.status === "ok" ? (
        <Body file={polls.data} route={route} />
      ) : (
        <>
          <h1>Pollster</h1>
          <DataStatus state={polls} what="the 2028 polls" retry={polls.retry} />
        </>
      )}
    </div>
  );
}

function Body({ file, route }: { file: PollsFile; route: F2028Of<"pollster"> }) {
  const ix = pollIndex(file);
  const e = ix.pollsters.get(route.slug) ?? null;
  usePageMeta(e ? { title: `${e.name} · 2028 polls` } : { title: "Pollster not found · 2028" });
  const lean = useMemo(() => (e ? houseLean(e.slug, file) : null), [e, file]);
  const pLean = useMemo(() => (e ? primaryLean(e.slug, file) : []), [e, file]);

  if (!e) {
    const all = [...ix.pollsters.values()].sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        <h1>Pollster not found</h1>
        <div className="card ft-card" role="status">
          <p>No pollster in the current 2028 poll file has this address. These are the pollsters in the file:</p>
          <ul className="ft-list ft-cols">
            {all.map((p) => (
              <li key={p.slug}>
                <DrillLink to={{ kind: "pollster", slug: p.slug, q: route.q }}>{p.name}</DrillLink> <span className="ft-quiet">({fmtInt(p.releases.length)})</span>
              </li>
            ))}
          </ul>
        </div>
      </>
    );
  }

  const rel = e.releases;
  const nQuestions = rel.reduce((t, r) => t + r.questions.length, 0);
  const oldest = rel[rel.length - 1];
  const newest = rel[0];
  const via = [...new Set(rel.flatMap((r) => r.questions.map((q) => viaSourceId(q.poll.via))))];

  return (
    <>
      <h1>{e.name}</h1>
      <p className="eh-lede">
        {plural(rel.length, "poll release")} with {plural(nQuestions, "question")} in the 2028 poll file, from{" "}
        <DrillLink to={{ kind: "poll", id: oldest.id, q: route.q }}>{fmtDate(oldest.end)}</DrillLink> to{" "}
        <DrillLink to={{ kind: "poll", id: newest.id, q: route.q }}>{fmtDate(newest.end)}</DrillLink>.
        {e.names.length > 1 ? ` Listed as ${e.names.join(", ")}.` : ""}
      </p>

      <section className="card ft-card" aria-labelledby="ft-lean-h">
        <div className="ft-card-head">
          <h2 id="ft-lean-h">House lean against the average</h2>
          <p>
            Each head-to-head poll compared with the weighted average of the other pollsters' polls of the same matchup and place that had ended by the
            same date. A positive lean toward one party means this pollster's margins ran more favorable to that party than everyone else's.
          </p>
        </div>
        {lean && lean.rows.length ? (
          <>
            <p className="ft-lean-sum">
              Average lean: <strong className={`ft-${lean.mean! > 0.05 ? "D" : lean.mean! < -0.05 ? "R" : "O"}`}>{leanText(lean.mean!)}</strong> across{" "}
              {plural(lean.rows.length, "comparison")}.
              {lean.rows.length < 5 ? " Few comparisons: read this as a hint, not a measured house effect." : ""}
            </p>
            <ScrollTable label="Head-to-head polls compared with the average">
              <table className="ft-table">
                <thead>
                  <tr>
                    <th scope="col">Matchup</th>
                    <th scope="col" className="num">
                      Lean
                    </th>
                    <th scope="col" className="num">
                      This poll
                    </th>
                    <th scope="col" className="num">
                      Others' average
                    </th>
                    <th scope="col">Ended</th>
                    <th scope="col">Where</th>
                  </tr>
                </thead>
                <tbody>
                  {lean.rows.map((r) => {
                    const s = sidesOfMatchup(r.matchup);
                    const names = { D: s.D.short, R: s.R.short };
                    const mq = withParam(route.q, "m", r.matchup.key);
                    const rid = h2hReleaseId(r.poll, r.geo);
                    const avgTo = r.geo === "US" ? { kind: "f2028" as const, sub: "national" as const, q: mq } : { kind: "unit" as const, code: r.geo, q: mq };
                    return (
                      <tr key={r.poll.id}>
                        <th scope="row">
                          <DrillLink to={avgTo}>{r.matchup.label}</DrillLink>
                        </th>
                        <td className={`num ft-${r.diff > 0.05 ? "D" : r.diff < -0.05 ? "R" : "O"}`}>
                          <DrillLink to={{ kind: "poll", id: rid, q: mq }} title="This poll's margin minus the others' average">
                            {leanText(r.diff)}
                          </DrillLink>
                        </td>
                        <td className="num">
                          <DrillLink to={{ kind: "poll", id: rid, q: mq }}>{fmtMargin(r.margin, names)}</DrillLink>
                        </td>
                        <td className="num">
                          <DrillLink to={avgTo}>{fmtMargin(r.others, names)}</DrillLink>{" "}
                          <span className="ft-quiet">
                            (<DrillLink to={avgTo} aria-label={`${fmtInt(r.othersPolls)} other polls in that average`}>{fmtInt(r.othersPolls)}</DrillLink>)
                          </span>
                        </td>
                        <td>
                          <DrillLink to={{ kind: "poll", id: rid, q: mq }}>{fmtDate(r.poll.end)}</DrillLink>
                        </td>
                        <td>{r.geo === "US" ? "National" : <DrillLink to={{ kind: "unit", code: r.geo, q: mq }}>{unitLabel(r.geo)}</DrillLink>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollTable>
          </>
        ) : (
          <p className="ft-quiet">
            No comparison yet: none of this pollster's head-to-head polls has an earlier or same-day poll of the same matchup by another pollster.
          </p>
        )}
        {pLean.length ? (
          <>
            <h3>Primary polls</h3>
            <p className="ft-quiet small">
              Each candidate's share in this pollster's primary polls minus the other pollsters' primary average on the same date (candidates compared at least
              twice). Differences also reflect which candidates each poll offered, so treat them as rough.
            </p>
            <ScrollTable label="Primary polls compared with the average">
              <table className="ft-table">
                <thead>
                  <tr>
                    <th scope="col">Candidate</th>
                    <th scope="col">Primary</th>
                    <th scope="col" className="num">
                      Average difference
                    </th>
                    <th scope="col" className="num">
                      Comparisons
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pLean.slice(0, 16).map((r) => (
                    <tr key={`${r.party}-${r.name}`}>
                      <th scope="row">
                        <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(r.name), q: route.q }}>{r.name}</DrillLink>
                      </th>
                      <td>
                        <DrillLink to={{ kind: "f2028", sub: "primaries", q: route.q }}>{r.party === "D" ? "Democratic" : "Republican"}</DrillLink>
                      </td>
                      <td className="num">
                        <DrillLink to={{ kind: "f2028", sub: "primaries", q: withParam(route.q, "party", r.party === "D" ? null : r.party) }}>{signed(r.mean)}</DrillLink>
                      </td>
                      <td className="num">
                        <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(r.name), q: route.q }}>{fmtInt(r.n)}</DrillLink>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          </>
        ) : null}
      </section>

      <section className="card ft-card" aria-labelledby="ft-rel-h">
        <h2 id="ft-rel-h">Every poll</h2>
        <ReleaseTable releases={rel} q={route.q} />
      </section>

      <SourcesBlock items={pollSourceRows(file).filter((x) => via.includes(x.id))} asOf={file.checkedAt ?? file.generatedAt} />
    </>
  );
}

/** A lean in the site's margin format: "D +1.2", "R +0.4", "None". */
function leanText(v: number): string {
  const r = Math.round(Math.abs(v) * 10) / 10;
  if (r === 0) return "None";
  return `${v > 0 ? "D" : "R"} +${r.toFixed(1)}`;
}

function ReleaseTable({ releases, q }: { releases: Release[]; q: string }) {
  return (
    <ScrollTable label="Every poll by this pollster">
      <table className="ft-table">
        <thead>
          <tr>
            <th scope="col">Dates</th>
            <th scope="col">Where</th>
            <th scope="col">Questions</th>
            <th scope="col">Sample</th>
          </tr>
        </thead>
        <tbody>
          {releases.map((r) => {
            const h2h = r.questions.filter((x) => x.kind === "h2h");
            const prim = r.questions.filter((x) => x.kind === "primary");
            return (
              <tr key={r.id}>
                <th scope="row">
                  <DrillLink to={{ kind: "poll", id: r.id, q }}>{rangeText(r.start, r.end)}</DrillLink>
                </th>
                <td>{r.geo === "US" ? "National" : <DrillLink to={{ kind: "unit", code: r.geo, q }}>{unitLabel(r.geo)}</DrillLink>}</td>
                <td className="ft-wrap">
                  {h2h.map((x, i) => {
                    if (x.kind !== "h2h") return null;
                    const s = sidesOfMatchup(x.matchup);
                    return (
                      <span key={x.poll.id}>
                        {i ? "; " : ""}
                        <DrillLink to={{ kind: "poll", id: r.id, q: withParam(q, "m", x.matchup.key) }}>
                          {s.R.short}–{s.D.short}
                          {s.I ? `–${s.I.short}` : ""}
                        </DrillLink>
                      </span>
                    );
                  })}
                  {prim.map((x, i) =>
                    x.kind === "primary" ? (
                      <span key={`p${i}`}>
                        {h2h.length || i ? "; " : ""}
                        <DrillLink to={{ kind: "poll", id: r.id, q }}>
                          {x.party === "D" ? "Democratic" : "Republican"} primary
                          {lead(x.poll.results)}
                        </DrillLink>
                      </span>
                    ) : null,
                  )}
                </td>
                <td>
                  <DrillLink to={{ kind: "poll", id: r.id, q }}>{[...new Set(r.questions.map((x) => sampleText(x.poll)))].join("; ")}</DrillLink>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function lead(results: { name: string; pct: number }[]): string {
  const top = [...results].filter((r) => Number.isFinite(r.pct)).sort((a, b) => b.pct - a.pct)[0];
  return top ? ` (${top.name.split(" ").slice(-1)[0]} ${fmtPct(top.pct, Number.isInteger(top.pct) ? 0 : 1)})` : "";
}
