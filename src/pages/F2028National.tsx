import { useEffect, useMemo, useState } from "react";
import type { F2028Of } from "../lib/route";
import { navigate } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { ChartDataTable } from "../components/chart/ChartFrame";
import { loadPolls2028, useData } from "../lib/fetchData";
import { fmtDate, fmtInt, fmtMargin, fmtPct, TERMS } from "../lib/format";
import { nameSlug, unitLabel } from "../lib/links";
import { decodeScenario, defaultMatchup, resolveMatchup } from "../lib/forecast/model";
import type { Matchup, Poll, PollsFile } from "../lib/forecast/types";
import { h2hReleaseId, pollMargin, pollsterSlug, sidesOfMatchup, viaSourceId, withParam } from "../lib/f2028-trends/polls";
import { dailyTrend, dayOf, isoOfDay, matchupAverage, nationalBlend, today, trendAt, weightBreakdown, type WeightRow } from "../lib/f2028-trends/trend";
import { TimeChart, marginAxis, type TimeDot } from "../components/f2028trend/TimeChart";
import { JumpButton, MatchupSelect, ScrollTable, SourcesBlock, plural, pollSourceRows } from "../components/f2028trend/parts";
import { PollDates, PollTip, pollSentence } from "../components/f2028trend/pollBits";
import "../styles/f2028-trends.css";

export type F2028NationalProps = { route: F2028Of<"national"> };

const POLLS = "data/polls-2028.json";

/**
 * #/2028/national: the national polling average of a matchup over time (each poll a dot that opens its release),
 * the steps that build today's average, and every other matchup's average.
 */
export default function F2028National({ route }: F2028NationalProps) {
  const polls = useData(loadPolls2028, POLLS);
  const [asOf] = useState(() => new Date());
  return (
    <div className="app eh-page ft-page">
      <SectionNav current={"national"} q={route.q} />
      <h1>National polling average</h1>
      <p className="eh-lede">
        The weighted average of national head-to-head polls for a 2028 matchup, how it has moved, and how today's number is built. These are
        hypothetical pairings: neither party has a nominee.
      </p>
      <DataStatus state={polls} what="the 2028 polls" retry={polls.retry} />
      {polls.status === "ok" ? <Body file={polls.data} route={route} asOf={asOf} /> : null}
    </div>
  );
}

function Body({ file, route, asOf }: { file: PollsFile; route: F2028Of<"national">; asOf: Date }) {
  const scenario = useMemo(() => decodeScenario(route.q, file, asOf), [route.q, file, asOf]);
  const matchup: Matchup | null = useMemo(() => resolveMatchup(file, scenario.matchupKey, asOf) ?? defaultMatchup(file, asOf), [file, scenario.matchupKey, asOf]);
  const polled = useMemo(() => [...(file.matchups ?? [])].filter((m) => m.national.length > 0).sort((a, b) => b.national.length - a.national.length || a.label.localeCompare(b.label)), [file]);
  // A link whose m= names a pairing that is neither polled nor estimable falls back to the default: say so (as the main
  // map and the history page do) and rewrite the address to the matchup shown, so a copied link names it.
  const asked = new URLSearchParams(route.q).get("m");
  const [lost, setLost] = useState<string | null>(null);
  const isLost = !!asked && !(file.matchups ?? []).some((x) => x.key === asked) && !resolveMatchup(file, asked, asOf);
  useEffect(() => {
    if (!isLost || !matchup || !asked) return;
    setLost(asked);
    navigate({ page: "f2028", sub: "national", q: withParam(route.q, "m", matchup.key) }, { replace: true });
  }, [isLost, asked, matchup, route.q]);
  const setKey = (key: string) => {
    setLost(null);
    navigate({ page: "f2028", sub: "national", q: withParam(route.q, "m", key) });
  };

  if (!matchup)
    return (
      <div className="card ft-card" role="status">
        <p>The poll file has no head-to-head matchups yet, so there is no national average to show.</p>
        <DrillLink to={{ kind: "f2028" }}>Back to the 2028 forecast</DrillLink>
      </div>
    );

  const estimatedOnly = !matchup.national.length;
  return (
    <>
      {lost ? (
        <div className="card ft-note" role="status">
          <p>
            The matchup in this link ({lost.split("|").join(" vs. ")}) is not in the poll file and cannot be estimated from it, so this page shows {matchup.label}{" "}
            instead.
          </p>
        </div>
      ) : null}
      <section className="card ft-card ft-controls" aria-label="Choose a matchup">
        <MatchupSelect
          matchups={polled}
          value={matchup.key}
          onChange={setKey}
          count={(m) => plural(m.national.length, "national poll")}
          extra={estimatedOnly ? { key: matchup.key, label: `${matchup.label} (not polled)` } : null}
        />
        <p className="ft-quiet small">The choice carries over to the forecast map, the electoral-vote and odds pages.</p>
      </section>
      {estimatedOnly ? <Unpolled file={file} matchup={matchup} q={route.q} /> : <Trend file={file} matchup={matchup} q={route.q} asOf={asOf} />}
      <AllMatchups file={file} current={matchup.key} q={route.q} asOf={asOf} />
      <StatePolls matchup={matchup} q={route.q} asOf={asOf} />
      <SourcesBlock items={pollSourceRows(file)} asOf={file.checkedAt ?? file.generatedAt} note={<p>The average and the trend are computed on this page with the site's 2028 poll model from the polls in the file.</p>} />
    </>
  );
}

/** A pairing nobody has polled: say so and point at the matchups its estimate rests on. */
function Unpolled({ file, matchup, q }: { file: PollsFile; matchup: Matchup; q: string }) {
  const s = sidesOfMatchup(matchup);
  const e = matchup.estimate;
  return (
    <section className="card ft-card" aria-labelledby="ft-unpolled-h">
      <h2 id="ft-unpolled-h">No national polls of {matchup.label}</h2>
      {e ? (
        <p>
          The model estimates this pairing at{" "}
          <DrillLink to={{ kind: "f2028", q: withParam(q, "m", matchup.key) }}>{fmtMargin(e.margin, { D: s.D.short, R: s.R.short })}</DrillLink> from {plural(e.polls, "national poll")} of
          the matchups that include either candidate:{" "}
          {e.basis.map((k, i) => {
            const m = file.matchups.find((x) => x.key === k);
            return (
              <span key={k}>
                {i ? ", " : ""}
                <DrillLink to={{ kind: "f2028", sub: "national", q: withParam(q, "m", k) }}>{m?.label ?? k.split("|").join(" vs. ")}</DrillLink>
              </span>
            );
          })}
          . There is no trend to draw until the pairing itself is polled.
        </p>
      ) : (
        <p>There are no polls to average for this pairing, and the model cannot estimate it from the other matchups.</p>
      )}
    </section>
  );
}

function Trend({ file, matchup, q, asOf }: { file: PollsFile; matchup: Matchup; q: string; asOf: Date }) {
  const s = sidesOfMatchup(matchup);
  const names = { D: s.D.short, R: s.R.short };
  const now = today(asOf);
  const trend = useMemo(() => dailyTrend(matchup.national, matchup, now), [matchup, now]);
  const { rows, avg } = useMemo(() => weightBreakdown(matchup.national, matchup, asOf), [matchup, asOf]);
  const blend = useMemo(() => nationalBlend(file, matchup.key, asOf), [file, matchup.key, asOf]);
  const polls = useMemo(() => [...matchup.national].sort((a, b) => a.end.localeCompare(b.end) || a.pollster.localeCompare(b.pollster)), [matchup]);
  const mq = withParam(q, "m", matchup.key);

  const dots: TimeDot[] = polls.flatMap((p) => {
    const m = pollMargin(p, matchup);
    if (m == null || !Number.isFinite(dayOf(p.end))) return [];
    const w = avg.weights[p.id] ?? 0;
    return [
      {
        key: p.id,
        day: dayOf(p.end),
        v: m,
        color: m > 0 ? "var(--D)" : m < 0 ? "var(--R)" : "var(--O)",
        faint: w === 0,
        to: { kind: "poll", id: h2hReleaseId(p, "US"), q: mq },
        dest: "Opens this poll release.",
        label: `${pollSentence(p, matchup)} ${fmtMargin(m, names)} two-party.${w === 0 ? " Not in today's average." : ""}`,
        tip: <PollTip poll={p} matchup={matchup} margin={m} avgOnDay={trendAt(trend, dayOf(p.end))?.margin ?? null} />,
      },
    ];
  });
  const axis = marginAxis([...dots.map((d) => d.v), ...trend.map((t) => t.margin ?? 0)]);
  const latest = trend[trend.length - 1];
  const newest = [...polls].reverse()[0];
  const sumWM = rows.reduce((t, r) => t + (r.margin ?? 0) * r.weight, 0);

  return (
    <>
      <section className="card ft-card ft-headline" aria-labelledby="ft-today-h">
        <h2 id="ft-today-h">{matchup.label}: today's average</h2>
        <div className="ft-stats">
          <div className="ft-stat">
            <span className="ft-stat-k">Poll average</span>
            <span className="ft-stat-v">
              {avg.margin != null ? (
                <DrillLink to={{ kind: "f2028", q: mq }} title="Open the forecast map for this matchup">
                  {fmtMargin(avg.margin, names)}
                </DrillLink>
              ) : (
                "No current polls"
              )}
            </span>
            <span className="ft-stat-sub">two-party margin</span>
          </div>
          {[s.R, s.D, ...(s.I ? [s.I] : [])].map((c) => (
            <div key={c.name} className="ft-stat">
              <span className="ft-stat-k">
                <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q: mq }}>{c.name}</DrillLink>
              </span>
              <span className={`ft-stat-v ft-${c.party}`}>
                {avg.shares[c.name] != null ? <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q: mq }}>{fmtPct(avg.shares[c.name])}</DrillLink> : "—"}
              </span>
              <span className="ft-stat-sub">average share</span>
            </div>
          ))}
          <div className="ft-stat">
            <span className="ft-stat-k">Polls in it</span>
            <span className="ft-stat-v">
              <JumpButton target="ft-steps">{fmtInt(avg.polls)}</JumpButton>
            </span>
            <span className="ft-stat-sub">
              newest{" "}
              {newest ? (
                <DrillLink to={{ kind: "poll", id: h2hReleaseId(newest, "US"), q: mq }}>{fmtDate(newest.end)}</DrillLink>
              ) : (
                "—"
              )}
            </span>
          </div>
          {blend ? (
            <div className="ft-stat">
              <span className="ft-stat-k">{TERMS.projection}</span>
              <span className="ft-stat-v">
                <DrillLink to={{ kind: "f2028", q: mq }} title="Open the forecast map for this matchup">
                  {fmtMargin(blend.margin, names)}
                </DrillLink>
              </span>
              <span className="ft-stat-sub">national popular vote</span>
            </div>
          ) : null}
        </div>
      </section>

      <section className="card ft-card" aria-labelledby="ft-trend-h">
        <div className="ft-card-head">
          <h2 id="ft-trend-h">The average over time</h2>
          <p>
            Each dot is one national poll's two-party margin; the line is the weighted average on each day, from the polls that had ended by then.
            Select a dot to open the poll.
          </p>
        </div>
        <TimeChart
          title={`${matchup.label}: national poll average and individual polls, ${fmtDate(isoOfDay(trend[0]?.day ?? now))} to ${fmtDate(isoOfDay(now))}`}
          series={[{ key: "avg", label: "Weighted average", color: "var(--ink)", points: trend.map((t) => ({ day: t.day, v: t.margin })) }]}
          dots={dots}
          y={axis}
          refLines={[{ v: 0, strong: true }]}
          sides={{ at: 0, above: "color-mix(in srgb, var(--D) 7%, transparent)", below: "color-mix(in srgb, var(--R) 7%, transparent)" }}
          readout={(day) => {
            const t = trendAt(trend, day);
            return (
              <>
                <strong>{fmtDate(isoOfDay(day))}</strong> · average {t?.margin != null ? fmtMargin(t.margin, names) : "—"} · {plural(t?.polls ?? 0, "poll")}
              </>
            );
          }}
        />
        <div className="ft-legend">
          <span className="ft-key">
            <span className="ft-key-line" aria-hidden="true" /> Weighted average
          </span>
          <span className="ft-key">
            <span className="ft-key-mark" style={{ background: "var(--D)" }} aria-hidden="true" /> Poll with {s.D.short} ahead
          </span>
          <span className="ft-key">
            <span className="ft-key-mark" style={{ background: "var(--R)" }} aria-hidden="true" /> Poll with {s.R.short} ahead
          </span>
          <span className="ft-key">
            <span className="ft-key-mark is-faint" style={{ background: "var(--O)" }} aria-hidden="true" /> Smaller: no longer counted today
          </span>
          <span className="ft-quiet">Above the middle line: {s.D.short} ahead. Below: {s.R.short} ahead.</span>
        </div>
        <ChartDataTable
          caption={`${matchup.label}: every national poll and the average on its end date`}
          rowHead="Poll ended"
          cols={[
            { key: "pollster", label: "Pollster" },
            { key: "margin", label: "Poll margin", num: true },
            { key: "avg", label: "Average that day", num: true },
            { key: "weight", label: "Share of today's average", num: true },
          ]}
          rows={[...polls].reverse().map((p) => {
            const m = pollMargin(p, matchup);
            const a = trendAt(trend, dayOf(p.end));
            const to = { kind: "poll" as const, id: h2hReleaseId(p, "US"), q: mq };
            return {
              key: p.id,
              head: <DrillLink to={to}>{fmtDate(p.end)}</DrillLink>,
              cells: [
                <DrillLink key="p" to={{ kind: "pollster", slug: pollsterSlug(p.pollster), q: mq }}>
                  {p.pollster}
                </DrillLink>,
                <DrillLink key="m" to={to}>
                  {fmtMargin(m, names)}
                </DrillLink>,
                a?.margin != null ? fmtMargin(a.margin, names) : "—",
                avg.weightSum > 0 ? fmtPct(((avg.weights[p.id] ?? 0) / avg.weightSum) * 100) : "—",
              ],
            };
          })}
        />
        {latest ? (
          <p className="ft-quiet small">
            Margins are two-party margins, (D − R) / (D + R), so undecided and third-party shares drop out. Days are counted in UTC like the model.
          </p>
        ) : null}
      </section>

      <section className="card ft-card" aria-labelledby="ft-steps" id="ft-steps-sec">
        <h2 id="ft-steps">How today's average is built</h2>
        <ol className="ft-steps">
          <li>
            <strong>Each poll's margin.</strong> Every national poll of {matchup.label} gives a two-party margin: {s.D.short}'s share minus {s.R.short}'s, over
            their sum.
          </li>
          <li>
            <strong>Each poll's weight</strong> = recency × sample × population × repeat-pollster. Recency halves every 120 days after the poll ends
            (polls over two years old drop out). Sample is √(sample ÷ 1,000), capped at 3,000 and 0.6 when not reported. Likely voters count 1.0,
            registered 0.9, unspecified voters 0.85, adults 0.75. Each older poll from the same pollster counts half as much as its next newer one.
          </li>
          <li>
            <strong>The average</strong> = Σ(weight × margin) ÷ Σ weight
            {avg.weightSum > 0 ? (
              <>
                {" "}
                = {sumWM.toFixed(2)} ÷ {avg.weightSum.toFixed(3)} = <strong>{fmtMargin(avg.margin, names)}</strong> (margins count positive for {s.D.short}).
              </>
            ) : (
              <> — no poll has weight today.</>
            )}
          </li>
          {blend ? (
            <li>
              <strong>The model's national number.</strong>{" "}
              {blend.fitMargin != null ? (
                <>
                  The model pulls the average toward its estimate for this pairing from every polled matchup (
                  {fmtMargin(blend.fitMargin, names)}), taking {fmtPct(blend.fitShare * 100, 0)} from it; the share shrinks as the summed poll weight grows. Result:{" "}
                </>
              ) : (
                <>This matchup is not a two-way pairing the cross-matchup fit covers, so the model uses the average as is: </>
              )}
              <DrillLink to={{ kind: "f2028", q: mq }}>{fmtMargin(blend.margin, names)}</DrillLink>, which drives the forecast map.
            </li>
          ) : null}
        </ol>
        <WeightTable rows={rows} matchup={matchup} names={names} q={mq} />
      </section>
    </>
  );
}

function WeightTable({ rows, matchup, names, q }: { rows: WeightRow[]; matchup: Matchup; names: { D: string; R: string }; q: string }) {
  const f = (n: number) => `×${n.toFixed(2)}`;
  return (
    <ScrollTable label={`Weights of the polls in the ${matchup.label} average`}>
      <table className="ft-table">
        <caption className="sr-only">Each national poll's margin, weight factors and share of today's average, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Pollster</th>
            <th scope="col" className="num">
              Margin
            </th>
            <th scope="col" className="num">
              Share of average
            </th>
            <th scope="col" className="num">
              Weight
            </th>
            <th scope="col">Dates</th>
            <th scope="col" className="num">
              Days old
            </th>
            <th scope="col" className="num">
              Recency
            </th>
            <th scope="col" className="num">
              Sample
            </th>
            <th scope="col" className="num">
              Population
            </th>
            <th scope="col" className="num">
              Repeat pollster
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const to = { kind: "poll" as const, id: h2hReleaseId(r.poll, "US"), q };
            return (
              <tr key={r.poll.id} className={r.weight === 0 ? "is-dropped" : undefined}>
                <th scope="row">
                  <DrillLink to={{ kind: "pollster", slug: pollsterSlug(r.poll.pollster), q }}>{r.poll.pollster}</DrillLink>
                  {r.poll.via ? (
                    <span className="ft-via">
                      {" "}
                      via <DrillLink to={{ kind: "source", id: viaSourceId(r.poll.via) }}>{r.poll.via}</DrillLink>
                    </span>
                  ) : null}
                </th>
                <td className={`num ft-${r.margin != null && r.margin > 0 ? "D" : r.margin != null && r.margin < 0 ? "R" : "O"}`}>
                  <DrillLink to={to}>{fmtMargin(r.margin, names)}</DrillLink>
                </td>
                <td className="num">
                  {r.weight > 0 ? <DrillLink to={to}>{fmtPct(r.share * 100)}</DrillLink> : <span className="ft-quiet">{r.dropped ?? "0%"}</span>}
                </td>
                <td className="num">
                  <DrillLink to={to}>{r.weight.toFixed(3)}</DrillLink>
                </td>
                <td>
                  <DrillLink to={to}>
                    <PollDates poll={r.poll} />
                  </DrillLink>
                </td>
                <td className="num">
                  <DrillLink to={to}>{fmtInt(r.age)}</DrillLink>
                </td>
                {r.factorsOk ? (
                  <>
                    <td className="num">
                      <DrillLink to={to}>{f(r.recency)}</DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={to} title={r.poll.sample != null ? `n = ${fmtInt(r.poll.sample)}` : "sample not reported"}>
                        {f(r.sample)}
                      </DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={to} title={r.poll.population ?? "not stated"}>
                        {f(r.population)}
                      </DrillLink>
                    </td>
                    <td className="num">
                      <DrillLink to={to}>{f(r.repeat)}</DrillLink>
                    </td>
                  </>
                ) : (
                  <td colSpan={4} className="ft-quiet">
                    see the model's weight
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function AllMatchups({ file, current, q, asOf }: { file: PollsFile; current: string; q: string; asOf: Date }) {
  const list = useMemo(
    () =>
      (file.matchups ?? [])
        .map((m) => ({ m, a: matchupAverage(m, asOf), states: Object.values(m.states ?? {}).reduce((t, l) => t + l.length, 0), newest: [...m.national].sort((x, y) => y.end.localeCompare(x.end))[0] as Poll | undefined }))
        .sort((x, y) => y.m.national.length - x.m.national.length || x.m.label.localeCompare(y.m.label)),
    [file, asOf],
  );
  return (
    <section className="card ft-card" aria-labelledby="ft-all-h">
      <div className="ft-card-head">
        <h2 id="ft-all-h">Every polled matchup</h2>
        <p>National averages today. Open a matchup to see its trend.</p>
      </div>
      <ScrollTable label="Every polled matchup">
        <table className="ft-table">
          <thead>
            <tr>
              <th scope="col">Matchup</th>
              <th scope="col" className="num">
                Average
              </th>
              <th scope="col" className="num">
                National polls
              </th>
              <th scope="col" className="num">
                State polls
              </th>
              <th scope="col">Newest poll</th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ m, a, states, newest }) => {
              const s = sidesOfMatchup(m);
              const to = { kind: "f2028" as const, sub: "national" as const, q: withParam(q, "m", m.key) };
              return (
                <tr key={m.key} className={m.key === current ? "is-current" : undefined} aria-current={m.key === current ? "true" : undefined}>
                  <th scope="row">
                    <DrillLink to={to}>{m.label}</DrillLink>
                  </th>
                  <td className={`num ft-${a.margin != null && a.margin > 0 ? "D" : a.margin != null && a.margin < 0 ? "R" : "O"}`}>
                    {a.margin != null ? <DrillLink to={to}>{fmtMargin(a.margin, { D: s.D.short, R: s.R.short })}</DrillLink> : <span className="ft-quiet">polls too old</span>}
                  </td>
                  <td className="num">
                    <DrillLink to={to}>{fmtInt(m.national.length)}</DrillLink>
                  </td>
                  <td className="num">{states ? <DrillLink to={to}>{fmtInt(states)}</DrillLink> : "—"}</td>
                  <td>{newest ? <DrillLink to={{ kind: "poll", id: h2hReleaseId(newest, "US"), q: withParam(q, "m", m.key) }}>{fmtDate(newest.end)}</DrillLink> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
    </section>
  );
}

function StatePolls({ matchup, q, asOf }: { matchup: Matchup; q: string; asOf: Date }) {
  const s = sidesOfMatchup(matchup);
  const mq = withParam(q, "m", matchup.key);
  const states = Object.entries(matchup.states ?? {}).filter(([, l]) => l.length);
  return (
    <section className="card ft-card" aria-labelledby="ft-states-h">
      <h2 id="ft-states-h">State polls of {matchup.label}</h2>
      {states.length ? (
        <ul className="ft-list">
          {states.map(([code, list]) => {
            const a = matchupAverage({ ...matchup, national: list }, asOf);
            return (
              <li key={code}>
                <DrillLink to={{ kind: "unit", code, q: mq }}>{unitLabel(code)}</DrillLink>: {plural(list.length, "poll")}, average{" "}
                {fmtMargin(a.margin, { D: s.D.short, R: s.R.short })} ·{" "}
                {list.map((p, i) => (
                  <span key={p.id}>
                    {i ? ", " : ""}
                    <DrillLink to={{ kind: "poll", id: h2hReleaseId(p, code), q: mq }}>
                      {p.pollster}, {fmtDate(p.end)}
                    </DrillLink>
                  </span>
                ))}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ft-quiet">No state polls of this matchup yet. On the forecast map every state follows the national swing from its 2024 result.</p>
      )}
    </section>
  );
}
