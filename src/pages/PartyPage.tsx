import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { RouteOf, PartyCode } from "../lib/route";
import { PARTY_CODES, STATE_TABLE, navigate } from "../lib/route";
import { officeLabel, stateLabel, type DatumRef } from "../lib/links";
import { PARTY_NAME, TERMS, fmtCompact, fmtInt, fmtMargin, fmtPct, partyVar } from "../lib/format";
import { getSnapshot, startLive, subscribe } from "../lib/liveStore";
import { LIVE_YEAR } from "../lib/data";
import type { Office } from "../lib/types";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { ScrollTable } from "../components/person/ScrollTable";
import { SourceBlock, type SourceItem } from "../components/person/SourceBlock";
import { TrendChart, type TrendPoint } from "../components/party/TrendChart";
import { OFFICES, datasetBuilt, isOffice, rankStates, series, type YearStat } from "../components/party/partyData";
import "../styles/candidate-party.css";

export type PartyPageProps = { route: RouteOf<"party"> };

const OFFICE_NOUN: Record<Office, string> = { president: "presidential", senate: "U.S. Senate", house: "U.S. House", governor: "governor", legislature: "state legislative" };
const SOURCES_BY_OFFICE: Record<Office, SourceItem[]> = {
  president: [{ id: "medsl-president", what: "presidential votes by state" }],
  senate: [{ id: "medsl-senate", what: "U.S. Senate votes by state" }],
  house: [
    { id: "medsl-house", what: "U.S. House votes and seats, 1976–2022" },
    { id: "candidates", what: "U.S. House, 2024" },
  ],
  governor: [
    { id: "candidates", what: "governor races from 2006" },
    { id: "wikipedia-statewide", what: "governor races before 2006" },
  ],
  legislature: [
    { id: "slers", what: "state legislative votes and seats to 2022" },
    { id: "wikipedia-legislature", what: "seats from 2023" },
  ],
};
const LIVE_SOURCES: SourceItem[] = [
  { id: "openamerica", what: `${LIVE_YEAR} unofficial counts` },
  { id: "wikipedia-live", what: `${LIVE_YEAR} race calls` },
];

const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** Where a party's vote for an office/year/state drills to: the contest (statewide offices), else the state or national view. */
function voteRef(office: Office, year: number, state: string | null): DatumRef {
  if (!state) return { kind: "us", office, year };
  if (office === "president" || office === "senate" || office === "governor") return { kind: "race", year, state, office };
  return { kind: "state", state, office, year };
}

/** Where a seat or contest count drills to: the balance-of-power seat list (national) or the state view. */
function wonRef(office: Office, year: number, state: string | null, party: PartyCode): DatumRef {
  if (state) return { kind: "state", state, office, year };
  if (office === "house" || office === "senate" || office === "governor") return { kind: "balance", year, chamber: office, party };
  return { kind: "us", office, year };
}

function wonNoun(office: Office, n: number | null): string {
  if (office === "house" || office === "legislature") return n === 1 ? "seat" : "seats";
  if (office === "president") return n === 1 ? "state" : "states";
  return n === 1 ? "race" : "races";
}

/**
 * #/party/<P>?office=&year=&state=: one party's votes, share and seats over time by office (nationally or in one
 * state), and the states ranked for one office and year. Office, year, state and the votes/share view are view
 * settings: changing them replaces the history entry.
 */
export default function PartyPage({ route }: PartyPageProps) {
  const live = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => startLive(), []);
  const party = route.party;
  const name = PARTY_NAME[party];
  const office = isOffice(route.office) ? route.office : null;
  const state = route.state && route.state !== "US" ? route.state : null;
  const view = route.extra?.view === "votes" ? "votes" : "share";
  const where = state ? stateLabel(state) : "the United States";

  // Recompute when the live 2026 file arrives (yearsFor includes 2026 once it has counts).
  const liveKey = live.file ? 1 : 0;
  const rows = useMemo(() => (office ? series(office, party, state) : []), [office, party, state, liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const years = rows.map((r) => r.year);
  const year = office ? (route.year && years.includes(route.year) ? route.year : (years[years.length - 1] ?? null)) : null;
  const sel = office && year ? (rows.find((r) => r.year === year) ?? null) : null;

  usePageMeta({
    title: `${name} Party${office ? ` · ${officeLabel(office)}` : ""}${year ? ` ${year}` : ""}${state ? ` · ${stateLabel(state)}` : ""}`,
    crumbs: [
      { label: "United States", href: "#/us" },
      ...(state ? [{ label: stateLabel(state), href: `#/state/${state}` }] : []),
      { label: `${name} Party` },
    ],
  });

  const set = (patch: { office?: string | null; year?: number | null; state?: string | null; view?: string }) => {
    const extra = { ...(route.extra ?? {}) };
    if (patch.view !== undefined) {
      if (patch.view === "share") delete extra.view;
      else extra.view = patch.view;
    }
    navigate(
      {
        page: "party",
        party,
        office: patch.office !== undefined ? patch.office : route.office,
        year: patch.year !== undefined ? patch.year : route.year,
        state: patch.state !== undefined ? patch.state : route.state,
        ...(Object.keys(extra).length ? { extra } : {}),
      },
      { replace: true },
    );
  };

  const sources: SourceItem[] = office ? [...SOURCES_BY_OFFICE[office]] : OFFICES.flatMap((o) => SOURCES_BY_OFFICE[o]);
  if (years.includes(LIVE_YEAR) || !office) sources.push(...LIVE_SOURCES);

  return (
    <div className="app eh-page cp-page">
      <header className="cp-head">
        <h1>
          <span className="cp-swatch cp-swatch-lg" style={{ background: partyVar(party) }} aria-hidden="true" />
          {name} Party{state ? ` in ${stateLabel(state)}` : ""}
        </h1>
        <p className="eh-lede">
          {name} votes, vote share and wins in {where}, election by election, for President, U.S. Senate, U.S. House, governor and the state legislatures
          {state ? "" : ", with the states ranked"}.
          {party === "O" ? " “Other” groups every candidate outside the five named parties." : ""}
          {party === "I" ? " Independents are candidates with no party label; they are not an organized party." : ""}
        </p>
        <nav className="cp-partynav" aria-label="Other parties">
          {PARTY_CODES.map((p) => (
            <DrillLink key={p} to={{ kind: "party", party: p, office: route.office, year: route.year, state: route.state }} aria-current={p === party ? "page" : undefined} className={p === party ? "is-current" : undefined}>
              <span className="cp-swatch" style={{ background: partyVar(p) }} aria-hidden="true" />
              {PARTY_NAME[p]}
            </DrillLink>
          ))}
        </nav>
      </header>

      <div className="cp-filters" role="group" aria-label="View settings">
        <label>
          <span>Office</span>
          <select className="select" value={office ?? ""} onChange={(e) => set({ office: e.target.value || null, year: null })}>
            <option value="">All offices (overview)</option>
            {OFFICES.map((o) => (
              <option key={o} value={o}>
                {officeLabel(o)}
              </option>
            ))}
          </select>
        </label>
        {office ? (
          <label>
            <span>Year</span>
            <select className="select" value={year ?? ""} onChange={(e) => set({ year: Number(e.target.value) || null })}>
              {[...years].reverse().map((y) => (
                <option key={y} value={y}>
                  {y}
                  {y === LIVE_YEAR ? " (unofficial)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          <span>Where</span>
          <select className="select" value={state ?? ""} onChange={(e) => set({ state: e.target.value || null })}>
            <option value="">United States</option>
            {STATE_TABLE.map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="cp-seg-wrap">
          <span id="cp-view-l">Chart</span>
          <div className="seg cp-seg" role="group" aria-labelledby="cp-view-l">
            <button type="button" aria-pressed={view === "share"} onClick={() => set({ view: "share" })}>
              Share
            </button>
            <button type="button" aria-pressed={view === "votes"} onClick={() => set({ view: "votes" })}>
              Votes
            </button>
          </div>
        </div>
      </div>

      {office ? (
        <OfficeView office={office} party={party} state={state} year={year} rows={rows} sel={sel} view={view} />
      ) : (
        <Overview party={party} state={state} view={view} liveKey={liveKey} />
      )}

      {live.loading ? null : live.error ? <p className="cp-quiet">The {LIVE_YEAR} count could not be loaded ({live.error}), so {LIVE_YEAR} is left out.</p> : null}

      <SourceBlock
        items={sources}
        asOf={datasetBuilt()}
        note={
          <>
            Votes are summed from each state’s certified results; {LIVE_YEAR} numbers are {TERMS.unofficial.toLowerCase()} and change as states certify. National U.S. Senate and
            governor totals add up only the states with a race that year, so they are not a national popular vote.
          </>
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview: every office, small multiples and a year table
// ---------------------------------------------------------------------------

function Overview({ party, state, view, liveKey }: { party: PartyCode; state: string | null; view: "share" | "votes"; liveKey: number }) {
  const all = useMemo(() => OFFICES.map((o) => ({ office: o, rows: series(o, party, state) })), [party, state, liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const allYears = [...new Set(all.flatMap((a) => a.rows.map((r) => r.year)))].sort((a, b) => b - a);
  const name = PARTY_NAME[party];
  return (
    <>
      <section aria-labelledby="cp-multi-h">
        <h2 id="cp-multi-h" className="eh-section">
          {view === "share" ? "Share of the vote" : "Votes"} by office
        </h2>
        <div className="cp-multiples">
          {all.map(({ office, rows }) => (
            <article className="card cp-multiple" key={office}>
              <h3>
                <DrillLink to={{ kind: "party", party, office, state }}>{officeLabel(office)}</DrillLink>
              </h3>
              {rows.some((r) => (view === "share" ? r.share : r.votes) != null) ? (
                <TrendChart small {...chartProps(rows, office, party, state, view, null)} />
              ) : (
                <p className="cp-quiet">{noVotesText(office, party)}</p>
              )}
            </article>
          ))}
        </div>
      </section>
      <section aria-labelledby="cp-years-h">
        <h2 id="cp-years-h" className="eh-section">
          {name} share by year and office{state ? `, ${stateLabel(state)}` : ""}
        </h2>
        <ScrollTable label={`${name} share by year and office`}>
          <table className="cp-table">
            <caption className="sr-only">
              {name} share of the vote by year and office{state ? ` in ${stateLabel(state)}` : ""}, newest first. Each number opens that election.
            </caption>
            <thead>
              <tr>
                <th scope="col">Year</th>
                {OFFICES.map((o) => (
                  <th scope="col" className="cp-num" key={o}>
                    <DrillLink to={{ kind: "party", party, office: o, state }}>{officeLabel(o)}</DrillLink>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allYears.map((y) => (
                <tr key={y}>
                  <th scope="row">
                    <DrillLink to={{ kind: "year", year: y }}>{y}</DrillLink>
                    {y === LIVE_YEAR ? <span className="cp-tag">{TERMS.unofficial}</span> : null}
                  </th>
                  {all.map(({ office, rows }) => {
                    const r = rows.find((x) => x.year === y);
                    return (
                      <td className="cp-num" key={office}>
                        {r?.share != null ? (
                          <DrillLink to={voteRef(office, y, state)} aria-label={`${y} ${officeLabel(office)}: ${fmtPct(r.share)}, ${fmtInt(r.votes)} votes`}>
                            {fmtPct(r.share)}
                          </DrillLink>
                        ) : r?.won != null ? (
                          <DrillLink to={wonRef(office, y, state, party)}>
                            {fmtInt(r.won)} {wonNoun(office, r.won)}
                          </DrillLink>
                        ) : (
                          <span className="cp-quiet" aria-label="no race">
                            —
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
        <p className="cp-quiet cp-note">— means no race for that office that year{state ? " in this state" : ""}, or no vote count in the data. Pick an office above to see votes, wins and the states ranked.</p>
      </section>
    </>
  );
}

function noVotesText(office: Office, party: PartyCode): string {
  if (office === "legislature" && !(party === "D" || party === "R" || party === "O")) return "State legislative results group this party under Other.";
  return "No votes for this party in the data.";
}

function chartProps(rows: YearStat[], office: Office, party: PartyCode, state: string | null, view: "share" | "votes", selected: number | null) {
  const name = PARTY_NAME[party];
  const points: TrendPoint[] = rows.map((r) => {
    const value = view === "share" ? r.share : r.votes;
    const text = view === "share" ? `${fmtPct(r.share)} of the vote` : `${fmtInt(r.votes)} votes`;
    return {
      year: r.year,
      value,
      text: `${text}${r.pending ? " (unofficial)" : ""}`,
      label: `${r.year}: ${name} ${view === "share" ? fmtPct(r.share) : `${fmtInt(r.votes)} votes`}${view === "share" && r.votes != null ? `, ${fmtInt(r.votes)} votes` : ""}${r.won != null ? `, ${fmtInt(r.won)} of ${fmtInt(r.of)} ${wonNoun(office, r.of)} won` : ""}${r.pending ? ", unofficial" : ""}`,
      to: voteRef(office, r.year, state),
    };
  });
  return {
    points,
    color: partyVar(party),
    title: `${name} ${view === "share" ? "share of the" : "votes in the"} ${OFFICE_NOUN[office]} vote${state ? ` in ${stateLabel(state)}` : ""}, ${rows[0]?.year ?? ""} to ${rows[rows.length - 1]?.year ?? ""}`,
    tick: view === "share" ? (v: number, top: number) => `${top >= 10 ? Math.round(v) : +v.toFixed(2)}%` : (v: number) => fmtCompact(v),
    selected,
  };
}

// ---------------------------------------------------------------------------
// One office: headline, trend, year table, states ranked
// ---------------------------------------------------------------------------

function Tile({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card cp-tile">
      <div className="cp-tile-label">{label}</div>
      <div className="cp-tile-value">{children}</div>
      {sub ? <div className="cp-tile-sub">{sub}</div> : null}
    </div>
  );
}

function OfficeView({ office, party, state, year, rows, sel, view }: { office: Office; party: PartyCode; state: string | null; year: number | null; rows: YearStat[]; sel: YearStat | null; view: "share" | "votes" }) {
  const name = PARTY_NAME[party];
  const where = state ? stateLabel(state) : "the United States";
  if (!rows.length || !year) {
    return (
      <div className="card eh-missing" role="status">
        <strong>No {officeLabel(office)} results for this party{state ? ` in ${stateLabel(state)}` : ""}.</strong>
        <span>{noVotesText(office, party)}</span>
      </div>
    );
  }
  const tracked = rows.some((r) => r.votes != null);
  return (
    <>
      <section aria-labelledby="cp-sel-h">
        <h2 id="cp-sel-h" className="eh-section">
          {year} {officeLabel(office)}, {where}
          {sel?.pending ? <span className="cp-tag">{TERMS.unofficial}</span> : null}
        </h2>
        {sel ? (
          <div className="cp-tiles">
            <Tile label="Votes" sub={sel.total != null ? <>of {fmtInt(sel.total)} cast</> : undefined}>
              {sel.votes != null ? <DrillLink to={voteRef(office, year, state)}>{fmtInt(sel.votes)}</DrillLink> : "—"}
            </Tile>
            <Tile label="Share of the vote" sub={sel.place ? <>{ord(sel.place)} among parties</> : undefined}>
              {sel.share != null ? <DrillLink to={voteRef(office, year, state)}>{fmtPct(sel.share)}</DrillLink> : "—"}
            </Tile>
            <Tile label="Margin (Democratic minus Republican)">
              {sel.margin != null ? <DrillLink to={voteRef(office, year, state)}>{fmtMargin(sel.margin)}</DrillLink> : "—"}
            </Tile>
            <Tile label={`${wonNoun(office, 2).replace(/^./, (c) => c.toUpperCase())} won`} sub={sel.states != null && office !== "house" && office !== "legislature" ? <>{fmtInt(sel.states)} states with a race</> : undefined}>
              {sel.won != null ? (
                <DrillLink to={wonRef(office, year, state, party)}>
                  {fmtInt(sel.won)} of {fmtInt(sel.of)}
                </DrillLink>
              ) : (
                "—"
              )}
            </Tile>
            {office === "senate" && sel.held != null ? (
              <Tile label="Senate seats held after">
                <DrillLink to={state ? { kind: "state", state, office: "senate", year } : { kind: "balance", year, chamber: "senate", party }}>
                  {fmtInt(sel.held)} of {fmtInt(sel.heldOf)}
                </DrillLink>
              </Tile>
            ) : null}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="cp-trend-h">
        <h2 id="cp-trend-h" className="eh-section">
          {view === "share" ? "Share of the vote" : "Votes"} over time
        </h2>
        <div className="card">
          {tracked ? <TrendChart {...chartProps(rows, office, party, state, view, year)} /> : <p className="cp-quiet">{noVotesText(office, party)}</p>}
        </div>
      </section>

      <section aria-labelledby="cp-ytab-h">
        <h2 id="cp-ytab-h" className="eh-section">
          Every {officeLabel(office)} election{state ? ` in ${stateLabel(state)}` : ""}
        </h2>
        <ScrollTable label={`${name} ${officeLabel(office)} results by year`}>
          <table className="cp-table">
            <caption className="sr-only">
              {name} {officeLabel(office)} results by year, newest first
            </caption>
            <thead>
              <tr>
                <th scope="col">Year</th>
                <th scope="col" className="cp-num">Votes</th>
                <th scope="col" className="cp-num">Share</th>
                <th scope="col" className="cp-num">Place</th>
                <th scope="col" className="cp-num">
                  <abbr title="Democratic share minus Republican share of the office vote">Margin (D−R)</abbr>
                </th>
                <th scope="col" className="cp-num">Won</th>
                {office === "senate" ? <th scope="col" className="cp-num">Seats held after</th> : null}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => {
                const vr = voteRef(office, r.year, state);
                return (
                  <tr key={r.year} className={r.year === year ? "cp-sel" : undefined} aria-current={r.year === year ? "true" : undefined}>
                    <th scope="row">
                      <DrillLink to={{ kind: "party", party, office, year: r.year, state }} aria-label={`Show ${r.year}`}>
                        {r.year}
                      </DrillLink>
                      {r.pending ? <span className="cp-tag">{TERMS.unofficial}</span> : null}
                    </th>
                    <td className="cp-num">{r.votes != null ? <DrillLink to={vr}>{fmtInt(r.votes)}</DrillLink> : "—"}</td>
                    <td className="cp-num">{r.share != null ? <DrillLink to={vr}>{fmtPct(r.share)}</DrillLink> : "—"}</td>
                    <td className="cp-num">{r.place ? <DrillLink to={vr}>{ord(r.place)}</DrillLink> : "—"}</td>
                    <td className="cp-num">{r.margin != null ? <DrillLink to={vr}>{fmtMargin(r.margin)}</DrillLink> : "—"}</td>
                    <td className="cp-num">
                      {r.won != null ? (
                        <DrillLink to={wonRef(office, r.year, state, party)}>
                          {fmtInt(r.won)} of {fmtInt(r.of)}
                        </DrillLink>
                      ) : (
                        "—"
                      )}
                    </td>
                    {office === "senate" ? (
                      <td className="cp-num">
                        {r.held != null ? (
                          <DrillLink to={state ? { kind: "state", state, office: "senate", year: r.year } : { kind: "balance", year: r.year, chamber: "senate", party }}>
                            {fmtInt(r.held)} of {fmtInt(r.heldOf)}
                          </DrillLink>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
        <p className="cp-quiet cp-note">
          The year link switches this page to that year; every number opens the election behind it. — means no {name} candidate on the ballot, or no count in the data.
          {office === "house" ? " House votes are the sum of every district race in the state or country." : ""}
          {office === "legislature" ? " Both chambers combined; vote counts end in 2022, seats continue from Wikipedia." : ""}
        </p>
      </section>

      <StatesRanked office={office} party={party} year={year} state={state} />
    </>
  );
}

function StatesRanked({ office, party, year, state }: { office: Office; party: PartyCode; year: number; state: string | null }) {
  const ranked = useMemo(() => rankStates(office, party, year), [office, party, year]);
  const name = PARTY_NAME[party];
  const withVotes = ranked.filter((r) => r.share != null);
  return (
    <section aria-labelledby="cp-rank-h">
      <h2 id="cp-rank-h" className="eh-section">
        States ranked by {name} share, {year} {officeLabel(office)}
      </h2>
      {withVotes.length === 0 ? (
        <p className="cp-quiet">{ranked.length ? noVotesText(office, party) : `No state had a ${officeLabel(office)} vote count in ${year}.`}</p>
      ) : (
        <ScrollTable label={`States ranked by ${name} share, ${year} ${officeLabel(office)}`}>
          <table className="cp-table">
            <caption className="sr-only">
              States ranked by {name} share of the {year} {officeLabel(office)} vote, highest first
            </caption>
            <thead>
              <tr>
                <th scope="col">Rank and state</th>
                <th scope="col" className="cp-num">Votes</th>
                <th scope="col" className="cp-num">Share</th>
                <th scope="col" className="cp-num">
                  <abbr title="Democratic share minus Republican share">Margin (D−R)</abbr>
                </th>
                <th scope="col" className="cp-num">Result</th>
              </tr>
            </thead>
            <tbody>
              {withVotes.map((r, i) => {
                const vr = voteRef(office, year, r.state);
                const mine = r.state === state;
                return (
                  <tr key={r.state} className={mine ? "cp-sel" : undefined} aria-current={mine ? "true" : undefined}>
                    <th scope="row">
                      <span className="cp-rank">{i + 1}</span>
                      <DrillLink to={{ kind: "state", state: r.state, office, year }}>{r.name}</DrillLink>{" "}
                      <DrillLink to={{ kind: "party", party, office, year, state: r.state }} className="cp-mini" aria-label={`${name} Party in ${r.name}, every year`}>
                        trend
                      </DrillLink>
                    </th>
                    <td className="cp-num">
                      <DrillLink to={vr}>{fmtInt(r.votes)}</DrillLink>
                    </td>
                    <td className="cp-num">
                      <DrillLink to={vr}>{fmtPct(r.share)}</DrillLink>
                      <span className="cp-bar" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, r.share ?? 0)}%`, background: partyVar(party) }} />
                      </span>
                    </td>
                    <td className="cp-num">
                      <DrillLink to={vr}>{fmtMargin(r.margin)}</DrillLink>
                    </td>
                    <td className="cp-num">
                      {r.won != null ? (
                        <DrillLink to={office === "house" || office === "legislature" ? { kind: "state", state: r.state, office, year } : vr}>
                          {office === "house" || office === "legislature" ? `${fmtInt(r.won)} of ${fmtInt(r.of)}` : r.won > 0 ? (r.of && r.of > 1 ? `${r.won} of ${r.of}` : "Won") : r.place ? ord(r.place) : "—"}
                        </DrillLink>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollTable>
      )}
      {ranked.length > withVotes.length ? (
        <p className="cp-quiet cp-note">
          {ranked.length - withVotes.length} other state{ranked.length - withVotes.length === 1 ? "" : "s"} had this race but no {name} candidate on the ballot (or no {name} count in the data):{" "}
          {ranked
            .filter((r) => r.share == null)
            .map((r, i) => (
              <span key={r.state}>
                {i ? ", " : ""}
                <DrillLink to={voteRef(office, year, r.state)}>{r.name}</DrillLink>
              </span>
            ))}
          .
        </p>
      ) : null}
    </section>
  );
}
