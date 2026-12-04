import { useMemo, useState } from "react";
import type { F2028Of } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink, ExtLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import { ChartDataTable } from "../components/chart/ChartFrame";
import { loadForecastHistory, loadPeopleNamed, loadPolls2028, useData } from "../lib/fetchData";
import type { ForecastHistory, PeopleFile } from "../lib/datafiles";
import { fmtChance, fmtDate, fmtInt, fmtMargin, fmtPct, PARTY_NAME } from "../lib/format";
import { nameSlug, officeLabel, slugLabel, stateLabel } from "../lib/links";
import { NOMINATION_WINDOW_DAYS, nominationStandings } from "../lib/forecast/nomination";
import type { CandidateStatus, PollsFile, PrimaryPoll } from "../lib/forecast/types";
import { pollIndex, primaryReleaseId, sidesOfMatchup, shareIn, withParam, type CandidateEntry } from "../lib/f2028-trends/polls";
import { dayOf, isoOfDay, matchupAverage, primaryTrend, today } from "../lib/f2028-trends/trend";
import { matchPerson } from "../lib/f2028-trends/people";
import { TimeChart, shareAxis, type TimeDot } from "../components/f2028trend/TimeChart";
import { ScrollTable, SourcesBlock, plural, pollSourceRows } from "../components/f2028trend/parts";
import { rangeText, sampleText } from "../components/f2028trend/pollBits";
import "../styles/f2028-trends.css";

export type F2028CandidateProps = { route: F2028Of<"candidate"> };

const POLLS = "data/polls-2028.json";
const STATUS: Record<CandidateStatus, string> = {
  declared: "Declared candidate",
  exploratory: "Exploratory committee",
  unclear: "Status unclear",
  interest: "Has expressed interest",
};
const PRIMARY = { D: "Democratic", R: "Republican" } as const;

/** #/2028/candidate/<slug>: one prospective 2028 candidate: primary polling, every matchup, filings, and their past races. */
export default function F2028Candidate({ route }: F2028CandidateProps) {
  const polls = useData(loadPolls2028, POLLS);
  return (
    <div className="app eh-page ft-page">
      <SectionNav current={null} q={route.q} />
      {polls.status === "ok" ? (
        <Body file={polls.data} route={route} />
      ) : (
        <>
          <h1>{slugLabel(route.slug)}</h1>
          <DataStatus state={polls} what="the 2028 polls" retry={polls.retry} />
        </>
      )}
    </div>
  );
}

function Body({ file, route }: { file: PollsFile; route: F2028Of<"candidate"> }) {
  const ix = pollIndex(file);
  const e = ix.candidates.get(route.slug) ?? null;
  const name = e?.name ?? slugLabel(route.slug);
  const [asOf] = useState(() => new Date());
  usePageMeta({ title: `${name} · 2028` });
  const hist = useData(loadForecastHistory, "data/forecast-history.json");
  // The data/people/ shards this name can be in, not all of people.json.
  const people = useData(() => loadPeopleNamed([name]), `people:named:${name}`);

  if (!e)
    return (
      <>
        <h1>{name}</h1>
        <div className="card ft-card" role="status">
          <p>{name} is not in any 2028 poll or candidate list in the current poll file.</p>
          <p>
            <DrillLink to={{ kind: "search", q: name }}>Search past elections for {name}</DrillLink>
          </p>
        </div>
        <PastRaces people={people} name={name} parties={[]} />
      </>
    );

  const parties = e.parties.filter((p) => p !== "I") as ("D" | "R")[];
  const partyWord = e.parties.map((p) => PARTY_NAME[p] ?? p).join(" / ");
  return (
    <>
      <h1>
        {e.name} <span className="ft-badge">{partyWord}</span>
      </h1>
      <p className="eh-lede">
        {e.listing?.role ? `${e.listing.role}. ` : ""}
        In the 2028 poll file: {e.matchups.length ? plural(e.matchups.length, "head-to-head matchup") : "no head-to-head matchups"}
        {e.primary.D.length + e.primary.R.length ? `, ${plural(e.primary.D.length + e.primary.R.length, "primary poll")}` : ""}.
      </p>

      <section className="card ft-card" aria-labelledby="ft-cand-facts">
        <h2 id="ft-cand-facts">At a glance</h2>
        <dl className="ft-dl">
          <dt>Party</dt>
          <dd>
            {e.parties.map((p, i) => (
              <span key={p}>
                {i ? ", " : ""}
                {p === "I" ? "Independent (polled as a third candidate)" : <DrillLink to={{ kind: "party", party: p, office: "president" }}>{PARTY_NAME[p]}</DrillLink>}
              </span>
            ))}
          </dd>
          <dt>2028 status</dt>
          <dd>
            {e.listing ? (
              <>
                {STATUS[e.listing.status] ?? e.listing.status}
                {e.listing.announced ? `, announced ${fmtDate(e.listing.announced)}` : ""}{" "}
                <span className="ft-quiet">
                  (per{" "}
                  <DrillLink to={{ kind: "source", id: "wikipedia-polls" }}>
                    Wikipedia's {PRIMARY[e.listing.party]} primaries page
                  </DrillLink>
                  )
                </span>
              </>
            ) : (
              <span className="ft-quiet">Not on Wikipedia's lists of declared or interested candidates; appears in polls only.</span>
            )}
          </dd>
          {e.listing?.fecId || e.listing?.receipts != null ? (
            <>
              <dt>FEC filing</dt>
              <dd>
                {e.listing.fecId ? <ExtLink href={`https://www.fec.gov/data/candidate/${encodeURIComponent(e.listing.fecId)}/`}>{e.listing.fecId}</ExtLink> : null}
                {e.listing.receipts != null ? (
                  <>
                    {" · "}
                    <DrillLink to={{ kind: "source", id: "fec" }}>${fmtInt(e.listing.receipts)} raised</DrillLink>
                  </>
                ) : null}
              </dd>
            </>
          ) : null}
        </dl>
      </section>

      <PastRaces people={people} name={e.name} parties={e.parties} />

      {parties.map((p) => (e.primary[p].length ? <PrimarySection key={p} file={file} entry={e} party={p} q={route.q} asOf={asOf} /> : null))}
      {!e.primary.D.length && !e.primary.R.length ? (
        <section className="card ft-card">
          <h2>Primary polling</h2>
          <p className="ft-quiet">No primary poll in the file lists {e.name}.</p>
        </section>
      ) : null}

      <Matchups entry={e} q={route.q} asOf={asOf} hist={hist.status === "ok" ? hist.data : null} />

      <SourcesBlock items={pollSourceRows(file, { fec: !!e.listing?.fecId })} asOf={file.checkedAt ?? file.generatedAt} />
    </>
  );
}

function PastRaces({ people, name, parties }: { people: ReturnType<typeof useData<PeopleFile>>; name: string; parties: string[] }) {
  const match = useMemo(() => (people.status === "ok" ? matchPerson(people.data, name, parties) : null), [people, name, parties]);
  return (
    <section className="card ft-card" aria-labelledby="ft-past-h">
      <h2 id="ft-past-h">Past elections</h2>
      {people.status !== "ok" ? (
        <DataStatus state={people} what="the list of past candidates" retry={people.retry} />
      ) : match?.best ? (
        <>
          <p>
            <DrillLink to={{ kind: "candidate", slug: match.best.id }}>
              {match.best.name}
              {match.best.states.length === 1 ? ` (${match.best.states[0]})` : ""}
            </DrillLink>
            : {plural(match.best.races.length, "race")} in the results data, {match.best.span[0] === match.best.span[1] ? match.best.span[0] : `${match.best.span[0]}–${match.best.span[1]}`}, for{" "}
            {match.best.offices.map((o) => officeLabel(o)).join(", ")}
            {match.best.states.length > 1 ? ` in ${match.best.states.map(stateLabel).join(", ")}` : ""}.
          </p>
          {!match.exact ? <p className="ft-quiet small">Matched by first and last name; check the page to confirm it is the same person.</p> : null}
          {match.others.length ? (
            <p className="ft-quiet small">
              Others with a similar name:{" "}
              {match.others.map((p, i) => (
                <span key={p.id}>
                  {i ? ", " : ""}
                  <DrillLink to={{ kind: "candidate", slug: p.id }}>
                    {p.name} ({p.states.join(", ")}, {p.span[0]})
                  </DrillLink>
                </span>
              ))}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p>
            No general-election race for {name} in the site's results data (federal, governor and statewide contests, 1976–2026).
            {match?.others.length ? " Namesakes from another party: " : ""}
            {match?.others.map((p, i) => (
              <span key={p.id}>
                {i ? ", " : ""}
                <DrillLink to={{ kind: "candidate", slug: p.id }}>
                  {p.name} ({p.states.join(", ")}, {p.span[0]})
                </DrillLink>
              </span>
            ))}
          </p>
          <p>
            <DrillLink to={{ kind: "search", q: name }}>Search past elections for {name}</DrillLink>
          </p>
        </>
      )}
    </section>
  );
}

function PrimarySection({ file, entry, party, q, asOf }: { file: PollsFile; entry: CandidateEntry; party: "D" | "R"; q: string; asOf: Date }) {
  const all = file.primaries?.[party] ?? [];
  const now = today(asOf);
  // Same rule as #/2028/primaries and the forecast page's nomination cards (lib/forecast/nomination.ts).
  const avg = useMemo(() => nominationStandings(all, asOf, 12).list, [all, asOf]);
  const full = useMemo(() => nominationStandings(all, asOf, 80).list, [all, asOf]);
  const idx = full.findIndex((a) => nameSlug(a.name) === entry.slug);
  const me = idx >= 0 ? full[idx] : null;
  const trend = useMemo(() => primaryTrend(all, entry.slug, now, 7), [all, entry.slug, now]);
  const mine = useMemo(() => [...entry.primary[party]].sort((a, b) => a.end.localeCompare(b.end)), [entry, party]);
  const color = party === "D" ? "var(--D)" : "var(--R)";
  const pq = q;
  const dots: TimeDot[] = mine.flatMap((p: PrimaryPoll) => {
    const v = shareIn(p.results, entry.name) ?? p.results.find((r) => nameSlug(r.name) === entry.slug)?.pct ?? null;
    if (v == null || !Number.isFinite(dayOf(p.end))) return [];
    return [
      {
        key: `${p.pollster}-${p.end}-${p.start}`,
        day: dayOf(p.end),
        v,
        color,
        to: { kind: "poll", id: primaryReleaseId(p), q: pq },
        dest: "Opens this poll release.",
        label: `${p.pollster}, ${rangeText(p.start, p.end)}, ${sampleText(p)}: ${entry.name} ${fmtPct(v)}.`,
        tip: (
          <>
            <div className="t-head">{p.pollster}</div>
            <div className="ch-tip-note">
              {rangeText(p.start, p.end)} · {sampleText(p)}
            </div>
            <div className="t-row is-focus">
              <span className="k">{entry.name}</span>
              <strong>{fmtPct(v)}</strong>
            </div>
          </>
        ),
      },
    ];
  });
  const shown = avg.some((a) => nameSlug(a.name) === entry.slug) || !me ? avg : [...avg, me];
  const max = Math.max(10, ...shown.map((a) => a.pct));
  return (
    <section className="card ft-card" aria-labelledby={`ft-prim-${party}`}>
      <div className="ft-card-head">
        <h2 id={`ft-prim-${party}`}>
          <DrillLink to={{ kind: "f2028", sub: "primaries", q }}>{PRIMARY[party]} primary</DrillLink> polling
        </h2>
        <p>
          {me ? (
            <>
              Weighted average today: <strong>{fmtPct(me.pct)}</strong>, {ordinal(idx + 1)} of {full.length} named, in {plural(me.polls, "poll")}.
            </>
          ) : (
            <>Not in today's average: none of the polls in it (the last {NOMINATION_WINDOW_DAYS} days) lists {entry.name}.</>
          )}{" "}
          Polls that ended in the last {NOMINATION_WINDOW_DAYS} days (all polls if none did), with the same weights as the head-to-head average (recency,
          sample, population, repeat pollster).
        </p>
      </div>
      {trend.length > 1 ? (
        <>
          <TimeChart
            title={`${entry.name}: ${PRIMARY[party]} primary average and individual polls`}
            series={[{ key: "avg", label: "Weighted average", color, points: trend.map((t) => ({ day: t.day, v: t.pct })) }]}
            dots={dots}
            y={shareAxis([...dots.map((d) => d.v), ...trend.map((t) => t.pct ?? 0)])}
            height={240}
            readout={(day) => {
              let best = trend[0];
              for (const t of trend) if (Math.abs(t.day - day) < Math.abs(best.day - day)) best = t;
              return (
                <>
                  <strong>{fmtDate(isoOfDay(best.day))}</strong> · average {best.pct != null ? fmtPct(best.pct) : "—"}
                  {best.rank ? ` · ${ordinal(best.rank)}` : ""}
                </>
              );
            }}
          />
          <div className="ft-legend">
            <span className="ft-key">
              <span className="ft-key-line" style={{ borderColor: color }} aria-hidden="true" /> Weighted average (weekly)
            </span>
            <span className="ft-key">
              <span className="ft-key-mark" style={{ background: color }} aria-hidden="true" /> One poll
            </span>
          </div>
          <ChartDataTable
            caption={`${entry.name} in ${PRIMARY[party]} primary polls`}
            rowHead="Poll ended"
            cols={[
              { key: "pollster", label: "Pollster" },
              { key: "pct", label: entry.name, num: true },
              { key: "sample", label: "Sample" },
            ]}
            rows={[...mine].reverse().map((p) => {
              const v = shareIn(p.results, entry.name);
              const to = { kind: "poll" as const, id: primaryReleaseId(p), q };
              return {
                key: `${p.pollster}-${p.end}-${p.start}-${p.sample}`,
                head: <DrillLink to={to}>{fmtDate(p.end)}</DrillLink>,
                cells: [
                  <DrillLink key="p" to={{ kind: "pollster", slug: nameSlug(p.pollster) || "pollster", q }}>
                    {p.pollster}
                  </DrillLink>,
                  <DrillLink key="v" to={to}>
                    {v != null ? fmtPct(v) : "—"}
                  </DrillLink>,
                  sampleText(p),
                ],
              };
            })}
          />
        </>
      ) : null}
      <h3>Standings today</h3>
      <ul className="ft-bars" aria-label={`${PRIMARY[party]} primary average today`}>
        {shown.map((a) => {
          const slug = nameSlug(a.name);
          const self = slug === entry.slug;
          return (
            <li key={a.name} className={self ? "is-focus" : undefined} aria-current={self ? "true" : undefined}>
              <span>
                <DrillLink to={{ kind: "f2028candidate", slug, q }}>{a.name}</DrillLink>
              </span>
              <span className="ft-bar" aria-hidden="true">
                <span style={{ width: `${(a.pct / max) * 100}%`, background: self ? color : `color-mix(in srgb, ${color} 45%, var(--surface-2))` }} />
              </span>
              <span className="num">
                <DrillLink to={{ kind: "f2028", sub: "primaries", q }}>{fmtPct(a.pct)}</DrillLink>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="ft-quiet small">As on the main forecast page, candidates named in only a few polls (under a quarter of the total weight) are listed after the rest.</p>
    </section>
  );
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

function Matchups({ entry, q, asOf, hist }: { entry: CandidateEntry; q: string; asOf: Date; hist: ForecastHistory | null }) {
  const latest = hist?.snapshots?.length ? [...hist.snapshots].sort((a, b) => a.date.localeCompare(b.date))[hist.snapshots.length - 1] : null;
  const rows = [...entry.matchups].sort((a, b) => b.national.length - a.national.length || a.label.localeCompare(b.label));
  return (
    <section className="card ft-card" aria-labelledby="ft-match-h">
      <div className="ft-card-head">
        <h2 id="ft-match-h">Head-to-head matchups</h2>
        <p>Every polled general-election pairing that includes {entry.name}. Win chances are from the model's latest daily snapshot.</p>
      </div>
      {rows.length ? (
        <ScrollTable label={`Matchups with ${entry.name}`}>
          <table className="ft-table">
            <thead>
              <tr>
                <th scope="col">Matchup</th>
                <th scope="col" className="num">
                  Poll average
                </th>
                <th scope="col" className="num">
                  {entry.name.split(" ").slice(-1)[0]} win chance
                </th>
                <th scope="col">Against</th>
                <th scope="col" className="num">
                  National polls
                </th>
                <th scope="col" className="num">
                  State polls
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const s = sidesOfMatchup(m);
                const mq = withParam(q, "m", m.key);
                const a = matchupAverage(m, asOf);
                const snap = latest?.matchups.find((x) => x.key === m.key);
                const myParty = m.candidates.find((c) => nameSlug(c.name) === entry.slug)?.party;
                const chance = snap ? (myParty === "D" ? snap.pDwin : myParty === "R" ? snap.pRwin : null) : null;
                const opp = m.candidates.filter((c) => nameSlug(c.name) !== entry.slug);
                const states = Object.values(m.states ?? {}).reduce((t, l) => t + l.length, 0);
                return (
                  <tr key={m.key}>
                    <th scope="row">
                      <DrillLink to={{ kind: "f2028", sub: "national", q: mq }}>{m.label}</DrillLink>
                    </th>
                    <td className={`num ft-${a.margin != null && a.margin > 0 ? "D" : a.margin != null && a.margin < 0 ? "R" : "O"}`}>
                      {a.margin != null ? (
                        <DrillLink to={{ kind: "f2028", sub: "national", q: mq }}>{fmtMargin(a.margin, { D: s.D.short, R: s.R.short })}</DrillLink>
                      ) : (
                        <span className="ft-quiet">polls too old</span>
                      )}
                    </td>
                    <td className="num">
                      {chance != null ? (
                        <DrillLink to={{ kind: "f2028", sub: "history", q: mq }} title={`Model snapshot of ${fmtDate(latest!.date)}`}>
                          {fmtChance(chance)}
                        </DrillLink>
                      ) : (
                        <span className="ft-quiet">{myParty === "I" ? "not modeled" : "—"}</span>
                      )}
                    </td>
                    <td>
                      {opp.map((c, i) => (
                        <span key={c.name}>
                          {i ? ", " : ""}
                          <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q: mq }}>{c.name}</DrillLink> <span className="ft-quiet">({c.party})</span>
                        </span>
                      ))}
                    </td>
                    <td className="num">
                      <DrillLink to={{ kind: "f2028", sub: "national", q: mq }}>{fmtInt(m.national.length)}</DrillLink>
                    </td>
                    <td className="num">{states ? fmtInt(states) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
      ) : (
        <p className="ft-quiet">No head-to-head poll includes {entry.name} yet.</p>
      )}
    </section>
  );
}
