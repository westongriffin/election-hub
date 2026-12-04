import { Fragment, useMemo, useState, type ReactNode } from "react";
import { fmtInt, fmtPct } from "../../lib/format";
import { stateLabel } from "../../lib/links";
import { navigate, type SeriesKind } from "../../lib/route";
import { seriesHref, seriesRoute, type SeriesSection } from "../../lib/series-local/hrefs";
import { hasTurnout, seriesStates, stateRowFor, type SeriesRow, type VotersKind } from "../../lib/series-local/series";
import { DrillLink } from "../DrillLink";
import { PARTY_ROLL, PartyMixBar, partyRollShare } from "./PartyRoll";
import { RouteLink } from "./RouteLink";
import { ScrollTable } from "./ScrollTable";
import { RegistrationWorking, TurnoutWorking, fmtSigned } from "./Working";

type TableProps = { state: string; rows: SeriesRow[]; selYear: number | null };

/** Year cell: the state's (or nation's) page for that year. */
function YearCell({ state, r }: { state: string; r: SeriesRow }) {
  return (
    <th scope="row">
      {state === "US" ? <DrillLink to={{ kind: "us", year: r.year }}>{r.year}</DrillLink> : <DrillLink to={{ kind: "state", state, year: r.year }}>{r.year}</DrillLink>}
      {r.pending ? <span className="sl-tag">Unofficial</span> : null}
    </th>
  );
}

/** A number that opens its own year on this page (the row's working). */
function Pt({ state, series, year, section, children, label }: { state: string; series: SeriesKind; year: number; section?: SeriesSection; children: ReactNode; label?: string }) {
  return (
    <RouteLink route={seriesRoute(state, series, { year, section })} aria-label={label}>
      {children}
    </RouteLink>
  );
}

const dash = <span className="sl-muted">—</span>;

/** EAVS registered voters, change, coverage, share of VEP and the CPS rate: one row per cycle, newest first. */
export function RegistrationTable({ state, rows, selYear }: TableProps) {
  const us = state === "US";
  const list = rows.filter((r) => r.reg != null || r.regCpsPct != null).slice().reverse();
  const cols = us ? 5 : 6;
  const P = (r: SeriesRow, v: ReactNode, what: string) => (
    <Pt state={state} series="registration" year={r.year} section="eavs" label={`${r.year} ${what}: ${typeof v === "string" ? v : ""}`.trim()}>
      {v}
    </Pt>
  );
  return (
    <ScrollTable label={`Registered voters in ${stateLabel(state)}, by year`}>
      <table className="sl-table">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Registered</th>
            {us ? null : (
              <th scope="col">
                Said registered <span className="sl-th-sub">Census survey</span>
              </th>
            )}
            <th scope="col">Change</th>
            <th scope="col">{us ? "States counted" : "Jurisdictions reporting"}</th>
            <th scope="col">
              Share of eligible <span className="sl-th-sub">registered ÷ VEP</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const sel = r.year === selYear;
            return (
              <Fragment key={r.year}>
                <tr id={`y-${r.year}`} className={sel ? "sl-sel" : undefined}>
                  <YearCell state={state} r={r} />
                  <td>
                    {r.reg != null ? P(r, fmtInt(r.reg), "registered") : dash}
                    {r.regMissing ? <span className="sl-flag" title="Some jurisdictions did not report; the total runs low."> partial</span> : null}
                  </td>
                  {us ? null : <td>{r.regCpsPct != null ? P(r, fmtPct(r.regCpsPct), "said registered in the Census survey") : dash}</td>}
                  <td>{r.regChange != null ? P(r, fmtSigned(r.regChange), `change since ${r.regPrevYear}`) : dash}</td>
                  <td>
                    {us
                      ? r.regStates != null
                        ? P(r, `${r.regStates} states`, "states counted")
                        : dash
                      : r.regN != null
                        ? P(r, r.regMissing ? `${fmtInt(r.regN - r.regMissing)} of ${fmtInt(r.regN)}` : `all ${fmtInt(r.regN)}`, "jurisdictions reporting")
                        : dash}
                  </td>
                  <td>{r.regOfVep != null ? P(r, fmtPct(r.regOfVep), "registered as a share of eligible voters") : dash}</td>
                </tr>
                {sel ? (
                  <tr className="sl-detail">
                    <td colSpan={cols}>
                      <RegistrationWorking state={state} r={r} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

/** Party rolls (Ballotpedia snapshots), one row per cycle, newest first. Each count opens that party's page. */
export function PartyTable({ state, rows, selYear }: TableProps) {
  const us = state === "US";
  const list = rows.filter((r) => r.partyReg).slice().reverse();
  const cols = PARTY_ROLL.filter((p) => list.some((r) => (r.partyReg?.[p.key] ?? 0) > 0));
  return (
    <ScrollTable label={`Registered voters by party in ${stateLabel(state)}, by year`}>
      <table className="sl-table">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">As of</th>
            {us ? <th scope="col">States</th> : null}
            {cols.map((p) => (
              <th scope="col" key={p.key}>
                {p.label}
              </th>
            ))}
            <th scope="col">On the rolls</th>
            <th scope="col">
              <span className="sr-only">Mix</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const pr = r.partyReg!;
            return (
              <tr key={r.year} id={`p-${r.year}`} className={r.year === selYear ? "sl-sel" : undefined}>
                <YearCell state={state} r={r} />
                <td className="sl-left">
                  <Pt state={state} series="registration" year={r.year} section="party">
                    {pr.asOf}
                  </Pt>
                </td>
                {us ? (
                  <td>
                    <Pt state={state} series="registration" year={r.year} section="party">
                      {pr.states ?? "—"}
                    </Pt>
                  </td>
                ) : null}
                {cols.map((p) => (
                  <td key={p.key}>
                    {pr[p.key] > 0 ? (
                      <DrillLink
                        to={{ kind: "series", state, series: "registration", year: r.year, section: "party" }}
                        aria-label={`${r.year} ${p.label}: ${fmtInt(pr[p.key])}, ${fmtPct(partyRollShare(pr, p.key))} (how this is counted)`}
                      >
                        {fmtInt(pr[p.key])}
                        <span className="sl-cell-sub">{fmtPct(partyRollShare(pr, p.key))}</span>
                      </DrillLink>
                    ) : (
                      dash
                    )}
                  </td>
                ))}
                <td>
                  <Pt state={state} series="registration" year={r.year} section="party">
                    {fmtInt(pr.total)}
                  </Pt>
                </td>
                <td className="sl-mix-cell">
                  <PartyMixBar p={pr} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

const KIND_SHORT: Record<string, string> = { ballots: "Ballots counted", highest: "Top-office vote", "highest-medsl": "Top-office vote (MIT)" };
const kindShort = (k: VotersKind) => (k ? KIND_SHORT[k] : "—");

/** Voters, what was counted, VEP and VAP with both rates, the CPS rate and turnout of registered voters. */
export function TurnoutTable({ state, rows, selYear }: TableProps) {
  const us = state === "US";
  const list = rows.filter(hasTurnout).slice().reverse();
  const cols = us ? 8 : 9;
  const P = (r: SeriesRow, v: string, what: string, section: SeriesSection = "vep") => (
    <Pt state={state} series="turnout" year={r.year} section={section} label={`${r.year} ${what}: ${v}`}>
      {v}
    </Pt>
  );
  return (
    <ScrollTable label={`Turnout in ${stateLabel(state)}, by year`}>
      <table className="sl-table">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Voters</th>
            <th scope="col">{us ? "States with ballots counted" : "What was counted"}</th>
            <th scope="col">
              VEP <span className="sl-th-sub">eligible voters</span>
            </th>
            <th scope="col">
              Turnout <span className="sl-th-sub">voters ÷ VEP</span>
            </th>
            <th scope="col">
              VAP <span className="sl-th-sub">adults 18+</span>
            </th>
            <th scope="col">
              VAP turnout <span className="sl-th-sub">voters ÷ VAP</span>
            </th>
            {us ? null : (
              <th scope="col">
                Said they voted <span className="sl-th-sub">Census survey</span>
              </th>
            )}
            <th scope="col">
              Of registered <span className="sl-th-sub">voters ÷ registered</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const sel = r.year === selYear;
            return (
              <Fragment key={r.year}>
                <tr id={`y-${r.year}`} className={sel ? "sl-sel" : undefined}>
                  <YearCell state={state} r={r} />
                  <td>{r.voters != null ? P(r, fmtInt(r.voters), "voters") : <span className="sl-muted">{r.pending ? "Not yet" : "—"}</span>}</td>
                  <td className="sl-left">
                    {r.voters == null
                      ? dash
                      : us
                        ? P(r, `${r.votersBallots ?? 0} of ${r.votersStates ?? 0}`, "states reporting ballots counted")
                        : P(r, kindShort(r.votersKind), "voters counted as")}
                  </td>
                  <td>{r.vep != null ? P(r, fmtInt(r.vep), "voting-eligible population") : dash}</td>
                  <td className="sl-strong">{r.vepRate != null ? P(r, fmtPct(r.vepRate), "turnout of eligible voters") : dash}</td>
                  <td>{r.vap != null ? P(r, fmtInt(r.vap), "voting-age population", "vap") : dash}</td>
                  <td>{r.vapRate != null ? P(r, fmtPct(r.vapRate), "turnout of voting-age population", "vap") : dash}</td>
                  {us ? null : <td>{r.voteCpsPct != null ? P(r, fmtPct(r.voteCpsPct), "said they voted in the Census survey", "cps") : dash}</td>}
                  <td>{r.regTurnout != null ? P(r, fmtPct(r.regTurnout), "turnout of registered voters") : dash}</td>
                </tr>
                {sel ? (
                  <tr className="sl-detail">
                    <td colSpan={cols}>
                      <TurnoutWorking state={state} r={r} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

type SortKey = "name" | "a" | "b";

/** National pages: every state in one year, each linking to its own series page at that year. */
export function StatesTable({ series, year, years }: { series: SeriesKind; year: number; years: number[] }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "name", desc: false });
  const reg = series === "registration";
  const rows = useMemo(
    () =>
      seriesStates()
        .map(([code, name]) => ({ code, name, r: stateRowFor(code, year) }))
        .filter((x): x is { code: string; name: string; r: SeriesRow } => x.r != null),
    [year],
  );
  const val = (r: SeriesRow, k: SortKey): number | null => (k === "a" ? (reg ? r.reg : r.voters) : k === "b" ? (reg ? r.regOfVep : r.vepRate) : null);
  const sorted = rows.slice().sort((x, y) => {
    if (sort.key === "name") return sort.desc ? y.name.localeCompare(x.name) : x.name.localeCompare(y.name);
    const a = val(x.r, sort.key);
    const b = val(y.r, sort.key);
    if (a == null && b == null) return x.name.localeCompare(y.name);
    if (a == null) return 1;
    if (b == null) return -1;
    return sort.desc ? b - a : a - b;
  });
  const SortTh = ({ k, children }: { k: SortKey; children: ReactNode }) => {
    const on = sort.key === k;
    return (
      <th scope="col" aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button type="button" className="sl-sort" onClick={() => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : k !== "name" }))}>
          {children}
          <span aria-hidden="true" className="sl-sort-mark">
            {on ? (sort.desc ? "▼" : "▲") : "↕"}
          </span>
        </button>
      </th>
    );
  };
  const link = (code: string, v: string, what: string, section: SeriesSection) => (
    <RouteLink route={seriesRoute(code, series, { year, section })} aria-label={`${stateLabel(code)} ${what}: ${v}`}>
      {v}
    </RouteLink>
  );
  return (
    <>
      <div className="sl-controls">
        <label className="sl-field">
          <span>Year</span>
          <select className="select" value={year} onChange={(e) => navigate(seriesHref("US", series, { year: Number(e.target.value), section: "states" }))}>
            {years
              .slice()
              .reverse()
              .map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
          </select>
        </label>
      </div>
      <ScrollTable label={`${reg ? "Registered voters" : "Turnout"} by state, ${year}`}>
        <table className="sl-table">
          <thead>
            <tr>
              <SortTh k="name">State</SortTh>
              <SortTh k="a">{reg ? "Registered" : "Voters"}</SortTh>
              {reg ? <th scope="col">Jurisdictions reporting</th> : <th scope="col">What was counted</th>}
              <SortTh k="b">{reg ? "Share of eligible" : "Turnout (VEP)"}</SortTh>
              <th scope="col">{reg ? "Said registered" : "Said they voted"}</th>
              {reg ? <th scope="col">Party rolls</th> : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ code, name, r }) => (
              <tr key={code}>
                <th scope="row">
                  <RouteLink route={seriesRoute(code, series, { year })}>{name}</RouteLink>
                </th>
                {reg ? (
                  <>
                    <td>
                      {r.reg != null ? link(code, fmtInt(r.reg), "registered", "eavs") : <span className="sl-muted">{code === "ND" ? "No registration" : "—"}</span>}
                      {r.regMissing ? <span className="sl-flag"> partial</span> : null}
                    </td>
                    <td>{r.regN != null ? link(code, r.regMissing ? `${fmtInt(r.regN - r.regMissing)} of ${fmtInt(r.regN)}` : `all ${fmtInt(r.regN)}`, "jurisdictions reporting", "eavs") : dash}</td>
                    <td>{r.regOfVep != null ? link(code, fmtPct(r.regOfVep), "registered as a share of eligible voters", "eavs") : dash}</td>
                    <td>{r.regCpsPct != null ? link(code, fmtPct(r.regCpsPct), "said registered", "eavs") : dash}</td>
                    <td className="sl-left">
                      {r.partyReg ? (
                        <RouteLink route={seriesRoute(code, "registration", { year, section: "party" })} aria-label={`${name} party rolls, as of ${r.partyReg.asOf}`}>
                          <PartyMixBar p={r.partyReg} />
                          <span className="sl-cell-sub">
                            D {fmtPct(partyRollShare(r.partyReg, "D"), 0)} · R {fmtPct(partyRollShare(r.partyReg, "R"), 0)}
                          </span>
                        </RouteLink>
                      ) : (
                        <span className="sl-muted">No party registration</span>
                      )}
                    </td>
                  </>
                ) : (
                  <>
                    <td>{r.voters != null ? link(code, fmtInt(r.voters), "voters", "vep") : dash}</td>
                    <td className="sl-left">{r.voters != null ? link(code, kindShort(r.votersKind), "voters counted as", "vep") : dash}</td>
                    <td className="sl-strong">{r.vepRate != null ? link(code, fmtPct(r.vepRate), "turnout of eligible voters", "vep") : dash}</td>
                    <td>{r.voteCpsPct != null ? link(code, fmtPct(r.voteCpsPct), "said they voted", "cps") : dash}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
    </>
  );
}
