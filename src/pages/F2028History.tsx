import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Cand2028 } from "../components/forecast/shared";
import type { F2028Of } from "../lib/route";
import { navigate } from "../lib/route";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink, ExtLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { ChartDataTable } from "../components/chart/ChartFrame";
import { dataUrl, loadForecastHistory, useData } from "../lib/fetchData";
import type { ForecastHistory, ForecastSnapshot } from "../lib/datafiles";
import { fmtChance, fmtDate, fmtInt, fmtMargin, fmtStamp } from "../lib/format";
import { unitLabel } from "../lib/links";
import { paramOf, withParam } from "../lib/f2028-trends/polls";
import { dayOf } from "../lib/f2028-trends/trend";
import { TimeChart, type TimeDot, type YAxis } from "../components/f2028trend/TimeChart";
import { MatchupSelect, ScrollTable, SourcesBlock, plural, pollSourceRows } from "../components/f2028trend/parts";
import "../styles/f2028-trends.css";

export type F2028HistoryProps = { route: F2028Of<"history"> };

const FILE = "data/forecast-history.json";
type Row = ForecastSnapshot["matchups"][number];
type Point = { date: string; day: number; row: Row; reconstructed: boolean; model: string | null };

/** "Vance|Newsom" -> { D: "Newsom", R: "Vance" } (keys list R first, then D). */
function namesOf(key: string) {
  const [R = "Republican", D = "Democrat"] = key.split("|");
  return { D, R };
}

/** Candidate names as links to their 2028 pages: full names from the label ("JD Vance vs. Gavin Newsom", R first). */
type NameLinks = { D: ReactNode; R: ReactNode };
function nameLinks(label: string, names: { D: string; R: string }): NameLinks {
  const [r, d] = label.split(" vs. ");
  const full = { R: r && r.endsWith(names.R) ? r : names.R, D: d && d.endsWith(names.D) ? d : names.D };
  return { D: <Cand2028 name={full.D}>{names.D}</Cand2028>, R: <Cand2028 name={full.R}>{names.R}</Cand2028> };
}

/** A snapshot's own numbers: this page with date=<snapshot date>, which shows that snapshot's card (the live 2028 pages
 * show today's model, so a past snapshot's numbers never appear there). */
const snapRef = (mq: string, date: string) => ({ kind: "f2028" as const, sub: "history" as const, q: withParam(mq, "date", date) });

/**
 * #/2028/history: how the model's electoral votes and win chances have moved, one snapshot per day (weekly for the
 * reconstructed stretch before daily saving began), per matchup.
 */
export default function F2028History({ route }: F2028HistoryProps) {
  const hist = useData(loadForecastHistory, FILE);
  return (
    <div className="app eh-page ft-page">
      <SectionNav current={"history"} q={route.q} />
      <h1>Forecast history</h1>
      <p className="eh-lede">
        How the 2028 model's electoral votes and win chances have moved for each matchup. Early, hypothetical matchups: the model is a scenario tool,
        not a prediction.
      </p>
      <DataStatus state={hist} what="the forecast history" retry={hist.retry} />
      {hist.status === "ok" ? <Body file={hist.data} q={route.q} /> : null}
    </div>
  );
}

function Body({ file, q }: { file: ForecastHistory; q: string }) {
  const snaps = useMemo(() => [...(file.snapshots ?? [])].filter((s) => s && Number.isFinite(dayOf(s.date))).sort((a, b) => a.date.localeCompare(b.date)), [file]);
  const latest = snaps[snaps.length - 1];
  const keys = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; n: number; inLatest: boolean }>();
    for (const s of snaps)
      for (const m of s.matchups ?? []) {
        const e = seen.get(m.key) ?? { key: m.key, label: m.label, n: 0, inLatest: false };
        e.n++;
        e.label = m.label;
        seen.set(m.key, e);
      }
    for (const m of latest?.matchups ?? []) {
      const e = seen.get(m.key);
      if (e) e.inLatest = true;
    }
    return [...seen.values()].sort((a, b) => +b.inLatest - +a.inLatest || b.n - a.n || a.label.localeCompare(b.label));
  }, [snaps, latest]);

  if (!latest || !keys.length)
    return (
      <div className="card ft-card" role="status">
        <p>The history file has no snapshots yet. The daily job adds one each morning after the polls are refreshed.</p>
      </div>
    );

  const asked = paramOf(q, "m");
  const key = keys.some((k) => k.key === asked) ? asked : (latest.defaultKey && keys.some((k) => k.key === latest.defaultKey) ? latest.defaultKey : keys[0].key);
  const missing = asked && asked !== key ? asked : null;
  const points: Point[] = snaps.flatMap((s) => {
    const row = s.matchups.find((m) => m.key === key);
    return row ? [{ date: s.date, day: dayOf(s.date), row, reconstructed: !!s.reconstructed, model: s.model ?? null }] : [];
  });
  const label = keys.find((k) => k.key === key)?.label ?? key;
  const names = namesOf(key);
  const links = nameLinks(label, names);
  const mq = withParam(withParam(q, "date", null), "m", key);
  const setKey = (k: string) => navigate({ page: "f2028", sub: "history", q: withParam(withParam(q, "date", null), "m", k) });
  const recon = points.filter((p) => p.reconstructed).length;
  const firstSaved = points.find((p) => !p.reconstructed);
  const askedDate = paramOf(q, "date");
  const snapPoint = askedDate ? (points.find((p) => p.date === askedDate) ?? null) : null;
  const markers = points.flatMap((p, i) => (i > 0 && p.model && points[i - 1].model && p.model !== points[i - 1].model ? [{ day: p.day, label: "Method changed" }] : []));

  return (
    <>
      <section className="card ft-card ft-controls" aria-label="Choose a matchup">
        <MatchupSelect
          matchups={keys.map((k) => ({ key: k.key, label: k.label, candidates: [], national: [], states: {} }))}
          value={key}
          onChange={setKey}
          count={(m) => plural(keys.find((k) => k.key === m.key)?.n ?? 0, "snapshot")}
        />
        <p className="ft-quiet small">
          {plural(snaps.length, "snapshot")} from {fmtDate(snaps[0].date)} to {fmtDate(latest.date)}. Latest written {fmtStamp(file.generatedAt)}.
        </p>
      </section>
      {missing ? (
        <div className="card ft-note" role="status">
          <p>The forecast history has no snapshots of the matchup in this link ({missing.split("|").join(" vs. ")}), so it shows {label} instead.</p>
        </div>
      ) : null}

      <div className="card ft-note">
        <p>
          <strong>Reconstructed points</strong> (dashed lines, hollow dots) were rebuilt later: the model was re-run for that date using only the polls that
          had ended by then. Polls added to the sources afterwards and later corrections are included, so they are not exactly what the site showed on
          the day. {recon ? `${fmtInt(recon)} of the ${fmtInt(points.length)} points for this matchup are reconstructed. ` : ""}
          <strong>Filled dots</strong> were saved on the day{firstSaved ? `, from ${fmtDate(firstSaved.date)}` : ""}.
        </p>
      </div>

      {askedDate && !snapPoint ? (
        <div className="card ft-note" role="status">
          <p>There is no snapshot of {label} dated {askedDate}. Pick a date from the table below.</p>
        </div>
      ) : null}
      {snapPoint ? <SnapshotCard p={snapPoint} names={names} label={label} mq={mq} /> : null}

      {points.length ? (
        <>
          <EvChart points={points} label={label} names={names} links={links} mq={mq} markers={markers} />
          <WinChart points={points} label={label} names={names} links={links} mq={mq} markers={markers} />
          <section className="card ft-card" aria-labelledby="ft-hist-table-h">
            <h2 id="ft-hist-table-h">Every snapshot of {label}</h2>
            <HistoryTable points={points} names={names} links={links} mq={mq} />
          </section>
        </>
      ) : null}

      <Latest snap={latest} current={key} q={withParam(q, "date", null)} />

      <SourcesBlock
        items={[{ id: "forecast-history", what: "the saved daily model snapshots shown here" }, ...pollSourceRows(null, { what: "the polls each snapshot was computed from" })]}
        asOf={file.generatedAt}
        note={
          <p>
            Each snapshot is computed by this site's 2028 model (10,000 simulated elections) from the poll file of that day.{" "}
            <ExtLink href={dataUrl(FILE)}>Download the history file (JSON)</ExtLink>.
          </p>
        }
      />
    </>
  );
}

function evAxis(points: Point[]): YAxis {
  let lo = 270;
  let hi = 270;
  for (const p of points) {
    const r = p.row;
    for (const v of [r.evD, r.evR, ...(r.ev80 ?? [])]) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  }
  const min = Math.max(0, Math.floor((lo - 10) / 50) * 50);
  const max = Math.min(538, Math.ceil((hi + 10) / 50) * 50);
  const ticks: number[] = [];
  for (let t = min; t <= max; t += 50) ticks.push(t);
  return { min, max, ticks, format: (t) => String(t) };
}

type ChartProps = { points: Point[]; label: string; names: { D: string; R: string }; links: NameLinks; mq: string; markers: { day: number; label: string }[] };

function snapTip(p: Point, names: { D: string; R: string }, focus: "D" | "R" | "pD" | "pR") {
  const r = p.row;
  return (
    <>
      <div className="t-head">
        {fmtDate(p.date)}
        {p.reconstructed ? <span className="ch-badge">reconstructed</span> : null}
      </div>
      <div className={`t-row${focus === "D" ? " is-focus" : ""}`}>
        <span className="k">{names.D} electoral votes</span>
        <strong>{fmtInt(r.evD)}</strong>
      </div>
      <div className={`t-row${focus === "R" ? " is-focus" : ""}`}>
        <span className="k">{names.R} electoral votes</span>
        <strong>{fmtInt(r.evR)}</strong>
      </div>
      {r.ev80 ? (
        <div className="t-row">
          <span className="k">{names.D} 80% range</span>
          <strong>
            {fmtInt(r.ev80[0])}–{fmtInt(r.ev80[1])}
          </strong>
        </div>
      ) : null}
      <div className={`t-row${focus === "pD" ? " is-focus" : ""}`}>
        <span className="k">{names.D} win chance</span>
        <strong>{fmtChance(r.pDwin)}</strong>
      </div>
      <div className={`t-row${focus === "pR" ? " is-focus" : ""}`}>
        <span className="k">{names.R} win chance</span>
        <strong>{fmtChance(r.pRwin)}</strong>
      </div>
      <div className="t-row">
        <span className="k">National popular vote</span>
        <strong>{fmtMargin(r.national, names)}</strong>
      </div>
      <div className="ch-tip-note">{plural(r.polls, "national poll")}</div>
    </>
  );
}

function EvChart({ points, label, names, links, mq, markers }: ChartProps) {
  const dots: TimeDot[] = points.flatMap((p, i) => [
    {
      key: `${p.date}-D`,
      quiet: i < points.length - 1 && points.length > 40,
      day: p.day,
      v: p.row.evD,
      color: "var(--D)",
      hollow: p.reconstructed,
      to: snapRef(mq, p.date),
      dest: "Opens this snapshot's numbers.",
      label: `${fmtDate(p.date)}${p.reconstructed ? ", reconstructed" : ""}: ${names.D} ${fmtInt(p.row.evD)} mean electoral votes${p.row.ev80 ? ` (80% range ${p.row.ev80[0]} to ${p.row.ev80[1]})` : ""}.`,
      tip: snapTip(p, names, "D"),
    },
    {
      key: `${p.date}-R`,
      quiet: i < points.length - 1 && points.length > 40,
      day: p.day,
      v: p.row.evR,
      color: "var(--R)",
      hollow: p.reconstructed,
      to: snapRef(mq, p.date),
      dest: "Opens this snapshot's numbers.",
      label: `${fmtDate(p.date)}${p.reconstructed ? ", reconstructed" : ""}: ${names.R} ${fmtInt(p.row.evR)} mean electoral votes.`,
      tip: snapTip(p, names, "R"),
    },
  ]);
  return (
    <section className="card ft-card" aria-labelledby="ft-ev-h">
      <div className="ft-card-head">
        <h2 id="ft-ev-h">Electoral votes over time</h2>
        <p>
          {label}: average electoral votes across the simulated elections. The shaded band is {names.D}'s 80% range (the middle 80% of simulations).
        </p>
      </div>
      <TimeChart
        title={`${label}: expected electoral votes by date, ${fmtDate(points[0].date)} to ${fmtDate(points[points.length - 1].date)}`}
        series={[
          { key: "D", label: names.D, color: "var(--D)", points: points.map((p) => ({ day: p.day, v: p.row.evD, alt: p.reconstructed })) },
          { key: "R", label: names.R, color: "var(--R)", points: points.map((p) => ({ day: p.day, v: p.row.evR, alt: p.reconstructed })) },
        ]}
        bands={[{ key: "D80", color: "var(--D)", points: points.filter((p) => p.row.ev80).map((p) => ({ day: p.day, lo: p.row.ev80![0], hi: p.row.ev80![1] })) }]}
        dots={dots}
        y={evAxis(points)}
        refLines={[{ v: 270, label: "270 to win", strong: true }]}
        markers={markers}
        readout={(day) => {
          const p = nearest(points, day);
          return p ? (
            <>
              <strong>{fmtDate(p.date)}</strong> · {names.D} {fmtInt(p.row.evD)} · {names.R} {fmtInt(p.row.evR)}
              {p.reconstructed ? " · reconstructed" : ""}
            </>
          ) : null;
        }}
      />
      <Legend names={links} band />
      <ChartDataTable
        caption={`${label}: electoral votes by snapshot`}
        rowHead="Date"
        cols={[
          { key: "d", label: <>{links.D} mean EV</>, num: true },
          { key: "r", label: <>{links.R} mean EV</>, num: true },
          { key: "range", label: <>{links.D} 80% range</>, num: true },
          { key: "kind", label: "Point" },
        ]}
        rows={[...points].reverse().map((p) => ({
          key: p.date,
          partial: p.reconstructed,
          head: fmtDate(p.date),
          cells: [
            <DrillLink key="d" to={snapRef(mq, p.date)}>
              {fmtInt(p.row.evD)}
            </DrillLink>,
            <DrillLink key="r" to={snapRef(mq, p.date)}>
              {fmtInt(p.row.evR)}
            </DrillLink>,
            p.row.ev80 ? (
              <DrillLink key="range" to={snapRef(mq, p.date)}>
                {p.row.ev80[0]}–{p.row.ev80[1]}
              </DrillLink>
            ) : (
              "—"
            ),
            p.reconstructed ? "reconstructed" : "saved on the day",
          ],
        }))}
      />
    </section>
  );
}

function WinChart({ points, label, names, links, mq, markers }: ChartProps) {
  const dots: TimeDot[] = points.flatMap((p, i) => [
    {
      key: `${p.date}-pD`,
      quiet: i < points.length - 1 && points.length > 40,
      day: p.day,
      v: p.row.pDwin * 100,
      color: "var(--D)",
      hollow: p.reconstructed,
      to: snapRef(mq, p.date),
      dest: "Opens this snapshot's numbers.",
      label: `${fmtDate(p.date)}${p.reconstructed ? ", reconstructed" : ""}: ${names.D} win chance ${fmtChance(p.row.pDwin)}.`,
      tip: snapTip(p, names, "pD"),
    },
    {
      key: `${p.date}-pR`,
      quiet: i < points.length - 1 && points.length > 40,
      day: p.day,
      v: p.row.pRwin * 100,
      color: "var(--R)",
      hollow: p.reconstructed,
      to: snapRef(mq, p.date),
      dest: "Opens this snapshot's numbers.",
      label: `${fmtDate(p.date)}${p.reconstructed ? ", reconstructed" : ""}: ${names.R} win chance ${fmtChance(p.row.pRwin)}.`,
      tip: snapTip(p, names, "pR"),
    },
  ]);
  return (
    <section className="card ft-card" aria-labelledby="ft-win-h">
      <div className="ft-card-head">
        <h2 id="ft-win-h">Win chances over time</h2>
        <p>{label}: share of simulated elections each candidate wins. A 269–269 tie takes the small remainder.</p>
      </div>
      <TimeChart
        title={`${label}: model win chances by date`}
        series={[
          { key: "pD", label: names.D, color: "var(--D)", points: points.map((p) => ({ day: p.day, v: p.row.pDwin * 100, alt: p.reconstructed })) },
          { key: "pR", label: names.R, color: "var(--R)", points: points.map((p) => ({ day: p.day, v: p.row.pRwin * 100, alt: p.reconstructed })) },
        ]}
        dots={dots}
        y={{ min: 0, max: 100, ticks: [0, 25, 50, 75, 100], format: (t) => `${t}%` }}
        refLines={[{ v: 50, strong: true }]}
        markers={markers}
        height={240}
        readout={(day) => {
          const p = nearest(points, day);
          return p ? (
            <>
              <strong>{fmtDate(p.date)}</strong> · {names.D} {fmtChance(p.row.pDwin)} · {names.R} {fmtChance(p.row.pRwin)}
              {p.reconstructed ? " · reconstructed" : ""}
            </>
          ) : null;
        }}
      />
      <Legend names={links} />
      <ChartDataTable
        caption={`${label}: win chances by snapshot`}
        rowHead="Date"
        cols={[
          { key: "d", label: <>{links.D} win</>, num: true },
          { key: "r", label: <>{links.R} win</>, num: true },
          { key: "t", label: "Tie", num: true },
          { key: "kind", label: "Point" },
        ]}
        rows={[...points].reverse().map((p) => ({
          key: p.date,
          partial: p.reconstructed,
          head: fmtDate(p.date),
          cells: [
            <DrillLink key="d" to={snapRef(mq, p.date)}>
              {fmtChance(p.row.pDwin)}
            </DrillLink>,
            <DrillLink key="r" to={snapRef(mq, p.date)}>
              {fmtChance(p.row.pRwin)}
            </DrillLink>,
            <DrillLink key="t" to={snapRef(mq, p.date)}>
              {fmtChance(p.row.pTie ?? 0)}
            </DrillLink>,
            p.reconstructed ? "reconstructed" : "saved on the day",
          ],
        }))}
      />
    </section>
  );
}

function nearest(points: Point[], day: number): Point | null {
  let best: Point | null = null;
  for (const p of points) if (!best || Math.abs(p.day - day) < Math.abs(best.day - day)) best = p;
  return best;
}

function Legend({ names, band }: { names: NameLinks; band?: boolean }) {
  return (
    <div className="ft-legend">
      <span className="ft-key">
        <span className="ft-key-mark" style={{ background: "var(--D)" }} aria-hidden="true" /> {names.D}
      </span>
      <span className="ft-key">
        <span className="ft-key-mark" style={{ background: "var(--R)" }} aria-hidden="true" /> {names.R}
      </span>
      <span className="ft-key">
        <span className="ft-key-mark is-hollow" style={{ borderColor: "var(--ink-2)" }} aria-hidden="true" />
        <span className="ft-key-line is-dashed" style={{ borderColor: "var(--ink-2)" }} aria-hidden="true" /> Reconstructed
      </span>
      <span className="ft-key">
        <span className="ft-key-mark" style={{ background: "var(--ink-2)" }} aria-hidden="true" />
        <span className="ft-key-line" style={{ borderColor: "var(--ink-2)" }} aria-hidden="true" /> Saved on the day
      </span>
      {band ? (
        <span className="ft-key">
          <span className="ft-key-band" style={{ background: "var(--D)" }} aria-hidden="true" /> {names.D} 80% range
        </span>
      ) : null}
    </div>
  );
}

const FIRST_ROWS = 21;

function HistoryTable({ points, names, links, mq }: { points: Point[]; names: { D: string; R: string }; links: NameLinks; mq: string }) {
  const [all, setAll] = useState(false);
  const rows = [...points].reverse();
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <>
    <ScrollTable label="Every snapshot">
      <table className="ft-table">
        <caption className="sr-only">Every snapshot, newest first: popular vote, electoral votes, win chances, tipping point and polls</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className="num">
              Popular vote
            </th>
            <th scope="col" className="num">
              {links.D} mean EV
            </th>
            <th scope="col" className="num">
              {links.R} mean EV
            </th>
            <th scope="col" className="num">
              {links.D} win
            </th>
            <th scope="col" className="num">
              {links.R} win
            </th>
            <th scope="col">Tipping point</th>
            <th scope="col" className="num">
              Polls
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.date}>
              <th scope="row">
                <DrillLink to={snapRef(mq, p.date)}>{fmtDate(p.date)}</DrillLink>
                {p.reconstructed ? <span className="ft-badge">reconstructed</span> : null}
              </th>
              <td className={`num ft-${p.row.national > 0 ? "D" : p.row.national < 0 ? "R" : "O"}`}>
                <DrillLink to={snapRef(mq, p.date)}>{fmtMargin(p.row.national, names)}</DrillLink>
              </td>
              <td className="num">
                <DrillLink to={snapRef(mq, p.date)}>{fmtInt(p.row.evD)}</DrillLink>
              </td>
              <td className="num">
                <DrillLink to={snapRef(mq, p.date)}>{fmtInt(p.row.evR)}</DrillLink>
              </td>
              <td className="num">
                <DrillLink to={snapRef(mq, p.date)}>{fmtChance(p.row.pDwin)}</DrillLink>
              </td>
              <td className="num">
                <DrillLink to={snapRef(mq, p.date)}>{fmtChance(p.row.pRwin)}</DrillLink>
              </td>
              <td>{p.row.tip ? <DrillLink to={{ kind: "unit", code: p.row.tip, q: mq }}>{unitLabel(p.row.tip)}</DrillLink> : "—"}</td>
              <td className="num">
                <DrillLink to={snapRef(mq, p.date)}>{fmtInt(p.row.polls)}</DrillLink>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
    {rows.length > FIRST_ROWS ? (
      <button type="button" className="eh-btn ft-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
        {all ? `Show the newest ${FIRST_ROWS} only` : `Show all ${fmtInt(rows.length)} snapshots`}
      </button>
    ) : null}
    </>
  );
}

function Latest({ snap, current, q }: { snap: ForecastSnapshot; current: string; q: string }) {
  const rows = [...(snap.matchups ?? [])].sort((a, b) => b.polls - a.polls || a.label.localeCompare(b.label));
  return (
    <section className="card ft-card" aria-labelledby="ft-latest-h">
      <div className="ft-card-head">
        <h2 id="ft-latest-h">Latest snapshot, {fmtDate(snap.date)}</h2>
        <p>Every matchup in it. Open one to chart its history.</p>
      </div>
      <ScrollTable label="Latest snapshot by matchup">
        <table className="ft-table">
          <thead>
            <tr>
              <th scope="col">Matchup</th>
              <th scope="col" className="num">
                Popular vote
              </th>
              <th scope="col" className="num">
                D mean EV
              </th>
              <th scope="col" className="num">
                R mean EV
              </th>
              <th scope="col" className="num">
                D win
              </th>
              <th scope="col" className="num">
                R win
              </th>
              <th scope="col" className="num">
                Polls
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const names = namesOf(r.key);
              const mq = withParam(q, "m", r.key);
              return (
                <tr key={r.key} className={r.key === current ? "is-current" : undefined} aria-current={r.key === current ? "true" : undefined}>
                  <th scope="row">
                    <DrillLink to={{ kind: "f2028", sub: "history", q: mq }}>{r.label}</DrillLink>
                    {r.key === snap.defaultKey ? <span className="ft-badge">default</span> : null}
                  </th>
                  <td className={`num ft-${r.national > 0 ? "D" : r.national < 0 ? "R" : "O"}`}>
                    <DrillLink to={snapRef(mq, snap.date)}>{fmtMargin(r.national, names)}</DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={snapRef(mq, snap.date)} aria-label={`${names.D} ${fmtInt(r.evD)} mean electoral votes`}>
                      {fmtInt(r.evD)}
                    </DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={snapRef(mq, snap.date)} aria-label={`${names.R} ${fmtInt(r.evR)} mean electoral votes`}>
                      {fmtInt(r.evR)}
                    </DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={snapRef(mq, snap.date)} aria-label={`${names.D} win chance ${fmtChance(r.pDwin)}`}>
                      {fmtChance(r.pDwin)}
                    </DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={snapRef(mq, snap.date)} aria-label={`${names.R} win chance ${fmtChance(r.pRwin)}`}>
                      {fmtChance(r.pRwin)}
                    </DrillLink>
                  </td>
                  <td className="num">
                    <DrillLink to={snapRef(mq, snap.date)}>{fmtInt(r.polls)}</DrillLink>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollTable>
    </section>
  );
}



/**
 * One snapshot's numbers (#/2028/history?m=…&date=YYYY-MM-DD): where every number in the charts and tables drills to.
 * The live 2028 pages show today's model, so they cannot show a past snapshot's figures; this card links to them as
 * "today's" instead.
 */
function SnapshotCard({ p, names, label, mq }: { p: Point; names: { D: string; R: string }; label: string; mq: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
  }, [p.date, label]);
  const r = p.row;
  const today = withParam(mq, "date", null);
  return (
    <section ref={ref} className="card ft-card ft-snap" id="ft-snap" aria-labelledby="ft-snap-h" tabIndex={-1}>
      <h2 id="ft-snap-h">
        {label}: snapshot of {fmtDate(p.date)}
        {p.reconstructed ? <span className="ft-badge">reconstructed</span> : null}
      </h2>
      <p className="ft-quiet small">
        {p.reconstructed ? "Rebuilt later from the polls that had ended by this date. " : "Saved on the day. "}
        The electoral votes are the <strong>mean</strong> across the model's 10,000 simulated elections, the same measure as "averages" on the odds
        page; the electoral-votes page's headline instead counts each state for its favorite.
      </p>
      <dl className="ft-dl">
        <dt>National popular vote</dt>
        <dd className="tabular">{fmtMargin(r.national, names)}</dd>
        <dt>{names.D}, mean electoral votes</dt>
        <dd className="tabular">
          {fmtInt(r.evD)}
          {r.ev80 ? ` (80% range ${r.ev80[0]}–${r.ev80[1]})` : ""}
        </dd>
        <dt>{names.R}, mean electoral votes</dt>
        <dd className="tabular">{fmtInt(r.evR)}</dd>
        <dt>Win chance</dt>
        <dd className="tabular">
          {names.D} {fmtChance(r.pDwin)} · {names.R} {fmtChance(r.pRwin)} · tie {fmtChance(r.pTie ?? 0)}
        </dd>
        <dt>Tipping point</dt>
        <dd>{r.tip ? <DrillLink to={{ kind: "unit", code: r.tip, q: today }}>{unitLabel(r.tip)}</DrillLink> : "—"}</dd>
        <dt>National polls in the average</dt>
        <dd className="tabular">{fmtInt(r.polls)}</dd>
      </dl>
      <p className="small">
        Today's model for this matchup: <DrillLink to={{ kind: "f2028", sub: "odds", q: today }}>odds and mean electoral votes</DrillLink>,{" "}
        <DrillLink to={{ kind: "f2028", sub: "national", q: today }}>national polling average</DrillLink>,{" "}
        <DrillLink to={{ kind: "f2028", sub: "ev", q: today }}>electoral votes by favorite</DrillLink>.{" "}
        <DrillLink to={{ kind: "f2028", sub: "history", q: today }}>Close this snapshot</DrillLink>
      </p>
    </section>
  );
}
