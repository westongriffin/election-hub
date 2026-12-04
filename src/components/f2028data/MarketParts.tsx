// Pieces of #/2028/markets: price cells, the merged group tables with history, the state table and other markets.
import { useMemo, useState, type ReactNode } from "react";
import type { ForecastHistory, Market } from "../../lib/datafiles";
import type { Forecast, UnitProjection } from "../../lib/forecast/types";
import { fmtChance, fmtCompact, fmtInt, fmtStamp } from "../../lib/format";
import { changeOver, mergeGroup, partyOfOutcome, whoOf, type Known, type MergedRow } from "../../lib/f2028data/markets";
import { dayOf, hoursSince } from "../../lib/f2028data/days";
import { DrillLink, ExtLink } from "../DrillLink";
import { Legend, TimeChart, type TSeries } from "./TimeChart";
import { ScrollBox, SortTh, type SortDir } from "./ScrollBox";
import { SrcLink } from "./Sources";

/** A price shown as a percent that links to the market it came from (the ↗ mark is hidden; the link says it opens a new tab). */
export function Price({ price, market, className }: { price: number | null | undefined; market: Market | null | undefined; className?: string }) {
  if (price == null || !market) return <span className="f2d-quiet">—</span>;
  return (
    <DrillLink to={{ kind: "external", url: market.url }} className={`f2d-xq${className ? ` ${className}` : ""}`} title={`${market.source}: ${market.question}`}>
      {fmtChance(price)}
    </DrillLink>
  );
}

/** A thin horizontal bar for a 0-1 price. */
export function Bar({ value, tone }: { value: number | null | undefined; tone: "D" | "R" | "N" | null }) {
  const w = value == null ? 0 : Math.max(0, Math.min(1, value)) * 100;
  return (
    <span className="f2d-bar" aria-hidden="true">
      <i className={`f2d-bar-fill t-${tone ?? "N"}`} style={{ width: `${w}%` }} />
    </span>
  );
}

const STALE_HOURS = 72;

/** "read Dec 4, 12:05 a.m. CST", with a warning when older than three days. */
export function ReadAt({ market }: { market: Market }) {
  const old = hoursSince(market.updated) > STALE_HOURS;
  return (
    <span className={old ? "f2d-stale" : undefined}>
      {old ? "Stale: " : ""}price read {fmtStamp(market.updated)}
    </span>
  );
}

/** One line per market: source, question (linked), volume, when read, caveat. */
export function MarketMeta({ markets }: { markets: Market[] }) {
  return (
    <ul className="f2d-meta">
      {markets.map((m) => (
        <li key={m.id}>
          <SrcLink id={m.source === "Polymarket" ? "polymarket" : "predictit"}>{m.source}</SrcLink>: <ExtLink href={m.url}>{m.question}</ExtLink>
          <span className="f2d-quiet">
            {" · "}
            {m.volume != null ? `$${fmtCompact(m.volume)} traded · ` : ""}
            <ReadAt market={m} />
          </span>
          {m.note ? <span className="f2d-quiet f2d-meta-note">{m.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Up to five distinct line colors for candidates (not party colors), set per theme in f2028-data.css. */
export const LINE_COLORS = ["var(--f2d-c1)", "var(--f2d-c2)", "var(--f2d-c3)", "var(--f2d-c4)", "var(--f2d-c5)"];

const histSeries = (rows: MergedRow[], n: number): TSeries[] =>
  rows
    .filter((r) => r.hist && r.hist.length > 1)
    .slice(0, n)
    .map((r, i) => ({ key: r.who.key, label: r.who.label, to: r.who.ref ?? undefined, color: LINE_COLORS[i % LINE_COLORS.length], points: r.hist!.map(([d, v]) => ({ t: dayOf(d), v })) }));

/** A merged Polymarket + PredictIt table for one question, with Polymarket's price history for the leaders. */
export function GroupSection({ id, title, about, markets, known }: { id: string; title: string; about: string; markets: Market[]; known: Known[] }) {
  const rows = useMemo(() => mergeGroup(markets, known, id), [markets, known, id]);
  const [all, setAll] = useState(false);
  const hist = histSeries(rows, 5);
  const shown = all ? rows : rows.slice(0, 10);
  const hasPoly = markets.some((m) => m.source === "Polymarket");
  const hasPi = markets.some((m) => m.source === "PredictIt");
  const headId = `f2d-g-${id}`;
  return (
    <section className="card f2d-group" aria-labelledby={headId}>
      <div className="f2d-head">
        <h2 id={headId}>{title}</h2>
        <p className="f2d-quiet">{about}</p>
      </div>
      <ScrollBox label={`${title}: prices`}>
        <table className="f2d-table f2d-price-table">
          <caption className="sr-only">
            {title}: price of each outcome on {[hasPoly ? "Polymarket" : "", hasPi ? "PredictIt" : ""].filter(Boolean).join(" and ")}, highest first
          </caption>
          <thead>
            <tr>
              <th scope="col" className="left">
                Outcome
              </th>
              {hasPoly ? (
                <th scope="col" className="num">
                  Polymarket
                </th>
              ) : null}
              {hasPi ? (
                <th scope="col" className="num">
                  PredictIt
                </th>
              ) : null}
              {hasPoly ? (
                <th scope="col" className="num">
                  30 days
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const ch = changeOver(r.hist, 30, dayOf);
              return (
                <tr key={r.who.key}>
                  <th scope="row" className="left">
                    {r.who.party ? <span className={`f2d-pdot is-lead p-${r.who.party}`} aria-label={r.who.party === "D" ? "Democrat" : "Republican"} role="img" /> : null}
                    {r.who.ref ? <DrillLink to={r.who.ref}>{r.who.label}</DrillLink> : r.who.label}
                  </th>
                  {hasPoly ? (
                    <td className="num f2d-pricecell">
                      <Bar value={r.poly?.price} tone={r.who.party} />
                      <Price price={r.poly?.price} market={r.poly?.market} />
                    </td>
                  ) : null}
                  {hasPi ? (
                    <td className="num f2d-pricecell">
                      <Bar value={r.pi?.price} tone={r.who.party} />
                      <Price price={r.pi?.price} market={r.pi?.market} />
                    </td>
                  ) : null}
                  {hasPoly ? (
                    <td className="num">
                      {ch == null || !r.poly ? (
                        <span className="f2d-quiet">—</span>
                      ) : (
                        <DrillLink to={{ kind: "external", url: r.poly.market.url }} className="f2d-xq">
                          {Math.round(ch * 100) === 0 ? "no change" : `${ch > 0 ? "+" : "−"}${Math.abs(Math.round(ch * 100))} pts`}
                        </DrillLink>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollBox>
      {rows.length > 10 ? (
        <div className="f2d-more">
          <button type="button" className="eh-btn" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Show the top 10" : `Show all ${rows.length}`}
          </button>
        </div>
      ) : null}
      {hist.length ? (
        <>
          <h3 className="f2d-h3">Polymarket price history, top {hist.length}</h3>
          <TimeChart
            series={hist}
            height={220}
            yFmt={(v) => `${Math.round(v * 100)}%`}
            vFmt={(v) => fmtChance(v)}
            holdDays={7}
            label={`${title}: Polymarket daily prices for the ${hist.length} leading outcomes`}
          />
          <Legend items={hist.map((s) => ({ key: s.key, color: s.color, label: s.to ? <DrillLink to={s.to}>{s.label}</DrillLink> : s.label }))} />
        </>
      ) : null}
      <MarketMeta markets={markets} />
    </section>
  );
}

/** The other 2028 markets (Congress, early states, Senate primaries), one small card each. */
export function OtherMarket({ m, known, eyebrow }: { m: Market; known: Known[]; eyebrow?: string }) {
  const outs = [...(m.outcomes ?? [])].filter((o) => Number.isFinite(o.price)).sort((a, b) => b.price - a.price);
  return (
    <li className="f2d-other">
      {eyebrow ? <p className="f2d-eyebrow">{eyebrow}</p> : null}
      <h3 className="f2d-h3">
        <ExtLink href={m.url}>{m.question}</ExtLink>
      </h3>
      <ul className="f2d-outcomes">
        {outs.slice(0, 6).map((o) => {
          const who = whoOf(o.name, known, m.group, m.question);
          return (
            <li key={o.name}>
              <span className="f2d-outcome-name">{who.ref ? <DrillLink to={who.ref}>{who.label}</DrillLink> : who.label}</span>
              <Bar value={o.price} tone={who.party} />
              <Price price={o.price} market={m} />
            </li>
          );
        })}
      </ul>
      {outs.length > 6 ? <p className="f2d-quiet">{outs.length - 6} more on the market page.</p> : null}
      <p className="f2d-quiet">
        <SrcLink id={m.source === "Polymarket" ? "polymarket" : "predictit"}>{m.source}</SrcLink> · <ReadAt market={m} />
        {m.note ? <> · {m.note}</> : null}
      </p>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Model vs markets
// ---------------------------------------------------------------------------

function partyPrices(m: Market | undefined): { D: number | null; R: number | null } {
  const out: { D: number | null; R: number | null } = { D: null, R: null };
  for (const o of m?.outcomes ?? []) {
    const p = partyOfOutcome(o.name);
    if (p) out[p] = o.price;
  }
  return out;
}

function partyHist(m: Market | undefined): { t: number; v: number }[] {
  const h = m?.history?.find((x) => partyOfOutcome(x.name) === "D");
  return (h?.points ?? []).map(([d, v]) => ({ t: dayOf(d), v }));
}

/**
 * The model's chance next to the party markets, with history and a nominee-adjusted comparison. `fc` is the reader's
 * scenario (the page's m=, picks and swings; the default matchup when the link carries none), and `q` that scenario as
 * written in links, so every model number opens the same scenario.
 */
export function ModelVsMarkets({ fc, markets, history, known, q = "" }: { fc: Forecast | null; markets: Market[]; history: ForecastHistory | null; known: Known[]; q?: string }) {
  const polyParty = markets.find((m) => m.group === "party" && m.source === "Polymarket");
  const piParty = markets.find((m) => m.group === "party" && m.source === "PredictIt");
  const poly = partyPrices(polyParty);
  const pi = partyPrices(piParty);
  const dName = fc?.matchup.candidates.find((c) => c.party === "D");
  const rName = fc?.matchup.candidates.find((c) => c.party === "R");

  // Implied chance of winning if nominated: winner price / nominee price, same exchange.
  const implied = (name: string | undefined, party: "D" | "R") => {
    if (!name) return null;
    const win = markets.find((m) => m.group === "winner" && m.source === "Polymarket");
    const nom = markets.find((m) => m.group === `nominee-${party}` && m.source === "Polymarket");
    const slug = whoOf(name, known, "winner").key;
    const w = win?.outcomes.find((o) => whoOf(o.name, known, "winner").key === slug)?.price ?? null;
    const n = nom?.outcomes.find((o) => whoOf(o.name, known, `nominee-${party}`).key === slug)?.price ?? null;
    if (w == null || n == null || n < 0.03) return null;
    return { win: w, nom: n, cond: Math.min(1, w / n), winM: win!, nomM: nom! };
  };
  const impD = implied(dName?.name, "D");
  const impR = implied(rName?.name, "R");

  const series: TSeries[] = [];
  if (history?.snapshots?.length) {
    const pts = history.snapshots
      .map((s) => {
        const m = s.matchups.find((x) => x.key === s.defaultKey);
        return m ? { t: dayOf(s.date), v: m.pDwin } : null;
      })
      .filter((x): x is { t: number; v: number } => x != null && Number.isFinite(x.t))
      .sort((a, b) => a.t - b.t);
    if (pts.length) series.push({ key: "model", label: "Model, Democrat (default matchup)", color: "var(--ink)", points: pts, width: 2.5 });
  }
  const ph = partyHist(polyParty);
  if (ph.length) series.push({ key: "poly", label: "Polymarket, Democratic Party", color: "var(--f2d-c1)", points: ph });
  const pih = partyHist(piParty);
  if (pih.length) series.push({ key: "pi", label: "PredictIt, Democratic Party", color: "var(--f2d-c2)", points: pih, dashed: true });
  const reconstructed = history?.snapshots?.filter((s) => s.reconstructed).length ?? 0;

  const row = (label: ReactNode, d: ReactNode, r: ReactNode, dv: number | null, rv: number | null, key: string) => (
    <tr key={key}>
      <th scope="row" className="left">
        {label}
      </th>
      <td className="num">{d}</td>
      <td className="num">{r}</td>
      <td className="f2d-splitcell">
        <span className="f2d-split" aria-hidden="true">
          <i className="t-D" style={{ width: `${(dv ?? 0) * 100}%` }} />
          <i className="t-R" style={{ width: `${(rv ?? 0) * 100}%` }} />
        </span>
      </td>
    </tr>
  );
  const oddsRef = { kind: "f2028" as const, sub: "odds" as const, q };

  return (
    <section className="card f2d-mvm" aria-labelledby="f2d-mvm-h">
      <div className="f2d-head">
        <h2 id="f2d-mvm-h">Model vs. markets</h2>
      </div>
      <p className="f2d-caveat">
        <strong>Not the same question.</strong> The markets price which <em>party</em> (or which person) wins, whoever is nominated. This site's model
        prices one hypothetical matchup, {fc ? <DrillLink to={{ kind: "f2028", q }}>{fc.matchup.label}</DrillLink> : "its default matchup"}
        {q ? " (the scenario in this link)" : ""}, from
        polls taken two years before the election. A gap between them is expected and is not a market "edge".
      </p>
      <ScrollBox label="Chance of winning the presidency: model and markets">
        <table className="f2d-table f2d-mvm-table">
          <caption className="sr-only">Chance of winning the 2028 presidential election: this site's model and the party markets</caption>
          <thead>
            <tr>
              <th scope="col" className="left">
                Who says
              </th>
              <th scope="col" className="num">
                Democrat
              </th>
              <th scope="col" className="num">
                Republican
              </th>
              <th scope="col" className="left">
                <span className="sr-only">Split</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {fc
              ? row(
                  <>
                    <DrillLink to={oddsRef}>This site's model</DrillLink>{" "}
                    <span className="f2d-quiet">
                      ({dName && rName ? `${dName.short} vs. ${rName.short}` : fc.matchup.label}
                      {fc.sims.pTie > 0.001 ? `; tie ${fmtChance(fc.sims.pTie)}` : ""})
                    </span>
                  </>,
                  <DrillLink to={oddsRef}>{fmtChance(fc.sims.pDwin)}</DrillLink>,
                  <DrillLink to={oddsRef}>{fmtChance(fc.sims.pRwin)}</DrillLink>,
                  fc.sims.pDwin,
                  fc.sims.pRwin,
                  "model",
                )
              : null}
            {polyParty
              ? row(
                  <>
                    <ExtLink href={polyParty.url}>Polymarket</ExtLink> <span className="f2d-quiet">(party market)</span>
                  </>,
                  <Price price={poly.D} market={polyParty} />,
                  <Price price={poly.R} market={polyParty} />,
                  poly.D,
                  poly.R,
                  "poly",
                )
              : null}
            {piParty
              ? row(
                  <>
                    <ExtLink href={piParty.url}>PredictIt</ExtLink> <span className="f2d-quiet">(party market)</span>
                  </>,
                  <Price price={pi.D} market={piParty} />,
                  <Price price={pi.R} market={piParty} />,
                  pi.D,
                  pi.R,
                  "pi",
                )
              : null}
          </tbody>
        </table>
      </ScrollBox>
      {impD || impR ? (
        <div className="f2d-implied">
          <h3 className="f2d-h3">Closer to the model's question: the matchup's candidates</h3>
          <p>
            Dividing a person's price to win the presidency by their price to be nominated gives the markets' rough chance that they win <em>if</em>{" "}
            nominated (both prices from Polymarket; a rough reading, since the two markets trade separately).
          </p>
          <ul>
            {[
              { imp: impD, c: dName, model: fc?.sims.pDwin, p: "D" as const },
              { imp: impR, c: rName, model: fc?.sims.pRwin, p: "R" as const },
            ].map(({ imp, c, model, p }) =>
              imp && c ? (
                <li key={p}>
                  <DrillLink to={whoOf(c.name, known, "winner").ref ?? { kind: "f2028" }}>{c.name}</DrillLink>: {" "}
                  <Price price={imp.win} market={imp.winM} /> to win ÷ <Price price={imp.nom} market={imp.nomM} /> to be nominated ≈{" "}
                  <strong>{fmtChance(imp.cond)}</strong> if nominated; the model gives{" "}
                  <DrillLink to={oddsRef}>{fmtChance(model)}</DrillLink> in this matchup.
                </li>
              ) : null,
            )}
          </ul>
        </div>
      ) : null}
      {series.length ? (
        <>
          <h3 className="f2d-h3">Democratic chance over time</h3>
          <TimeChart
            series={series}
            height={240}
            yDomain={[0, 1]}
            yFmt={(v) => `${Math.round(v * 100)}%`}
            vFmt={(v) => fmtChance(v)}
            refLine={{ v: 0.5, label: "50%" }}
            holdDays={7}
            label="Democratic chance of winning the presidency over time: this site's model and the party markets"
          />
          <Legend
            items={series.map((s) => ({
              key: s.key,
              color: s.color,
              dashed: s.dashed,
              label:
                s.key === "model" ? (
                  <DrillLink to={{ kind: "f2028", sub: "history" }}>{s.label}</DrillLink>
                ) : s.key === "poly" && polyParty ? (
                  <ExtLink href={polyParty.url}>{s.label}</ExtLink>
                ) : s.key === "pi" && piParty ? (
                  <ExtLink href={piParty.url}>{s.label}</ExtLink>
                ) : (
                  s.label
                ),
            }))}
          />
          <p className="f2d-quiet">
            The model line is the Democrat's chance in each day's default matchup (the most-polled pairing, which has changed over time), as saved
            by the daily snapshot; the live run in the table above can differ from today's snapshot by a point.{" "}
            {reconstructed
              ? `${fmtInt(reconstructed)} of ${fmtInt(history!.snapshots.length)} model points were rebuilt later from the polls that had ended by that date, not saved on the day. `
              : ""}
            PredictIt's history covers only its last 90 days plus this site's daily copies.
          </p>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

type StateRow = { code: string; name: string; ev: number; u: UnitProjection | null; m: Market | null; price: number | null; gap: number | null };

export function StateTable({ fc, markets, q = "" }: { fc: Forecast | null; markets: Market[]; q?: string }) {
  const [sort, setSort] = useState<{ id: string; dir: SortDir }>({ id: "model", dir: "desc" });
  const rows: StateRow[] = useMemo(() => {
    const byState = new Map(markets.filter((m) => m.group === "state" && m.state).map((m) => [m.state!, m]));
    const units = (fc?.units ?? []).filter((u) => !u.code.includes("-"));
    return units.map((u) => {
      const m = byState.get(u.code) ?? null;
      const price = m ? (partyPrices(m).D ?? null) : null;
      return { code: u.code, name: u.name, ev: u.ev, u, m, price, gap: price != null ? price - u.pD : null };
    });
  }, [fc, markets]);
  const sorted = useMemo(() => {
    const k = sort.dir === "asc" ? 1 : -1;
    const val = (r: StateRow): number | string => {
      switch (sort.id) {
        case "name":
          return r.name;
        case "ev":
          return r.ev;
        case "market":
          return r.price ?? -1;
        case "gap":
          return r.gap == null ? -1 : Math.abs(r.gap);
        case "volume":
          return r.m?.volume ?? -1;
        default:
          return r.u?.pD ?? -1;
      }
    };
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number)) * k || a.name.localeCompare(b.name);
    });
  }, [rows, sort]);
  const onSort = (id: string, dir: SortDir) => setSort({ id, dir });
  const withMarket = rows.filter((r) => r.price != null);
  const avgGap = withMarket.length ? withMarket.reduce((a, r) => a + (r.gap ?? 0), 0) / withMarket.length : null;
  const bigGaps = withMarket.filter((r) => Math.abs(r.gap ?? 0) >= 0.15).length;

  if (!fc) return null;
  return (
    <section className="card f2d-states" aria-labelledby="f2d-states-h">
      <div className="f2d-head">
        <h2 id="f2d-states-h">States: market prices vs. the model</h2>
        <p className="f2d-quiet">
          Polymarket's state markets ask which party carries each state; the model column is the Democrat's chance in{" "}
          {q ? "the scenario in this link" : "the model's default matchup"} (<DrillLink to={{ kind: "f2028", q }}>{fc.matchup.label}</DrillLink>). Maine and Nebraska are statewide votes only; no market covers their
          districts or D.C.
        </p>
      </div>
      {avgGap != null ? (
        <p>
          Across {withMarket.length} states the markets are on average{" "}
          <strong>
            {Math.abs(avgGap) < 0.005 ? "level with" : `${Math.round(Math.abs(avgGap) * 100)} points ${avgGap > 0 ? "more Democratic" : "more Republican"} than`}
          </strong>{" "}
          the model; {bigGaps} {bigGaps === 1 ? "state differs" : "states differ"} by 15 points or more. Most state markets are thin (a few thousand
          dollars traded), so one trade can move them.
        </p>
      ) : null}
      <ScrollBox label="State market prices and model chances">
        <table className="f2d-table f2d-state-table">
          <caption className="sr-only">
            Democratic chance to carry each state: Polymarket price and this site's model, with the gap between them. Sortable by column.
          </caption>
          <thead>
            <tr>
              <SortTh id="name" sort={sort.id} dir={sort.dir} onSort={onSort} defaultDir="asc">
                State
              </SortTh>
              <SortTh id="ev" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                EV
              </SortTh>
              <SortTh id="model" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Model, D chance
              </SortTh>
              <SortTh id="market" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Market, D price
              </SortTh>
              <SortTh id="gap" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Market − model
              </SortTh>
              <SortTh id="volume" sort={sort.id} dir={sort.dir} onSort={onSort} num>
                Traded
              </SortTh>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.code}>
                <th scope="row" className="left">
                  <DrillLink to={{ kind: "unit", code: r.code, q }}>{r.code === "ME" || r.code === "NE" ? `${r.name} (statewide)` : r.name}</DrillLink>
                </th>
                <td className="num">
                  <DrillLink to={{ kind: "unit", code: r.code, q }}>{r.ev}</DrillLink>
                </td>
                <td className="num">
                  {r.u ? (
                    <DrillLink to={{ kind: "unit", code: r.code, q }} title={r.u.rating}>
                      {fmtChance(r.u.pD)}
                    </DrillLink>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num">{r.m ? <Price price={r.price} market={r.m} /> : <span className="f2d-quiet">no market</span>}</td>
                <td className={`num${r.gap != null && Math.abs(r.gap) >= 0.15 ? " f2d-biggap" : ""}`}>
                  {r.gap == null || !r.m ? (
                    <span className="f2d-quiet">—</span>
                  ) : (
                    <DrillLink to={{ kind: "unit", code: r.code, q }}>
                      {Math.round(r.gap * 100) === 0 ? "0" : `${r.gap > 0 ? "D +" : "R +"}${Math.abs(Math.round(r.gap * 100))}`}
                    </DrillLink>
                  )}
                </td>
                <td className="num">
                  {r.m?.volume != null ? (
                    <DrillLink to={{ kind: "external", url: r.m.url }} className={`f2d-xq${r.m.volume < 5000 ? " f2d-thin" : ""}`}>
                      ${fmtCompact(r.m.volume)}
                    </DrillLink>
                  ) : (
                    <span className="f2d-quiet">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollBox>
      <p className="f2d-quiet">
        "Market − model" is in percentage points of chance: D +20 means the market gives the Democratic Party 20 points more than the model gives its
        Democrat. Under $5,000 traded is shown in italics (thin market). State prices read{" "}
        {markets.find((m) => m.group === "state") ? fmtStamp(markets.find((m) => m.group === "state")!.updated) : "—"}.
      </p>
    </section>
  );
}
