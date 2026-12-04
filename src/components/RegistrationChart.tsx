import { useId, useMemo, useState } from "react";
import { stateCycle, stateList, statePartyVotes } from "../lib/data";
import type { DatumRef } from "../lib/links";
import { OFFICE_LABELS, officeLabel, stateLabel } from "../lib/links";
import { fmtCompact, fmtInt, fmtPct } from "../lib/format";
import { useWidth } from "../lib/useWidth";
import type { Office, PartyReg, StateCycle } from "../lib/types";
import { DrillLink } from "./DrillLink";
import { ChartHelp, ChartMark, useChartNav, type MarkCell } from "./chart/nav";
import { ChartDataTable, ChartSources } from "./chart/ChartFrame";
import { cycleRef, opensText, partyRef, seriesRef } from "./chart/refs";
import { PARTIAL_YEARS_DEFAULT, SHARE_TICKS, barPath, niceTicks, yearLabels, yearText } from "./chart/scale";
import "../styles/charts.css";

/**
 * Registered voters by party versus ballots cast for that party's candidates, cycle by cycle.
 * Three groups per cycle (Democratic, Republican, Independent/other); in each group the hatched, outlined bar is
 * registration and the solid bar is the office vote. Wide screens: grouped bars. Narrow screens (or many cycles):
 * small multiples, one panel per group on a shared scale.
 */
type GroupKey = "D" | "R" | "X";
type Group = { key: GroupKey; label: string; short: string; color: string };
const GROUPS: Group[] = [
  { key: "D", label: "Democratic", short: "Dem", color: "var(--D)" },
  { key: "R", label: "Republican", short: "Rep", color: "var(--R)" },
  { key: "X", label: "Independent / other", short: "Ind/other", color: "var(--I)" },
];

export type RegCell = {
  year: number;
  reg: { D: number; R: number; X: number; total: number } | null;
  votes: { D: number; R: number; X: number; total: number } | null;
  states?: number;
  /** Snapshot date of the rolls ("October 2022"); "various dates" when states differ. */
  asOf?: string;
  partial?: boolean;
};

/** Build the cells for one state, or for all party-registration states combined when abbr is null. */
export function registrationCells(abbr: string | null, office: Office, years: number[]): RegCell[] {
  return years.map((year) => {
    let reg: RegCell["reg"] = null;
    let votes: RegCell["votes"] = null;
    let states = 0;
    const asOfs = new Map<string, number>();
    const add = (c: StateCycle | undefined) => {
      const pr: PartyReg | null | undefined = c?.partyReg;
      if (!pr) return;
      const pv = statePartyVotes(c, office);
      if (!pv) return; // compare only where both sides exist
      reg ??= { D: 0, R: 0, X: 0, total: 0 };
      votes ??= { D: 0, R: 0, X: 0, total: 0 };
      reg.D += pr.D;
      reg.R += pr.R;
      reg.X += pr.I + pr.L + pr.G + pr.O;
      reg.total += pr.total;
      votes.D += pv.parties.D;
      votes.R += pv.parties.R;
      votes.X += pv.total - pv.parties.D - pv.parties.R;
      votes.total += pv.total;
      states += 1;
      if (pr.asOf) asOfs.set(pr.asOf, (asOfs.get(pr.asOf) ?? 0) + 1);
    };
    if (abbr) add(stateCycle(abbr, year));
    else for (const s of stateList) add(stateCycle(s.abbr, year));
    const asOf = asOfs.size === 1 ? [...asOfs.keys()][0] : asOfs.size > 1 ? "various dates" : undefined;
    return { year, reg, votes, states, asOf };
  });
}

type Props = {
  cells: RegCell[];
  highlightYear?: number;
  /** Used only when no office/yearRef is given: the cycle then becomes a button. */
  onPickYear?: (y: number) => void;
  height?: number;
  /** State code; null or "US" for the sum of party-registration states. Registered bars link to its registration page. */
  state?: string | null;
  /** Office slug of the vote side ("house" ...). Vote bars link to the party (D, R) or office (other) page. */
  office?: string | null;
  /** Override the page behind a cycle (the "other" votes and the table's year cells). */
  yearRef?: (year: number) => DatumRef | null;
  /** Cycles with an unofficial, partial count (default: 2026). */
  partialYears?: readonly number[];
  /** Source ids for the source line (default: Ballotpedia's registration compilation). */
  sources?: string[];
};

const PAD = { l: 50, r: 12, t: 12, b: 30 };
const MIN_BAR = 6;

export function RegistrationChart({ cells: allCells, highlightYear, onPickYear, height = 280, state, office, yearRef, partialYears = PARTIAL_YEARS_DEFAULT, sources = ["ballotpedia-reg"] }: Props) {
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [mode, setMode] = useState<"count" | "share">("count");
  const helpId = useId();
  const patId = useId().replace(/:/g, "");

  // Drop leading and trailing cycles with nothing to compare; keep gaps in the middle.
  const cells = useMemo(() => {
    const has = (c: RegCell) => !!(c.reg && c.votes);
    let a = 0;
    let b = allCells.length;
    while (a < b && !has(allCells[a])) a++;
    while (b > a && !has(allCells[b - 1])) b--;
    return allCells.slice(a, b);
  }, [allCells]);

  const isPartial = (c: RegCell) => c.partial === true || partialYears.includes(c.year);
  const officeName = office ? (OFFICE_LABELS[office] ?? officeLabel(office)) : "the office";
  const where = state && state.toUpperCase() !== "US" ? stateLabel(state.toUpperCase()) : "states that register by party";
  const toYear = (y: number) => (yearRef ? yearRef(y) : cycleRef(office, state, y));
  const regRef = seriesRef(state, "registration");
  const votesRef = (g: GroupKey, y: number): DatumRef | null => (g === "X" ? toYear(y) : partyRef(g, office, state, y));
  const refFor = (g: GroupKey, kind: 0 | 1, y: number) => (kind === 0 ? seriesRef(state, "registration", y, "party") : votesRef(g, y));

  const val = (c: RegCell, kind: "reg" | "votes", key: GroupKey) => {
    const src = c[kind]!;
    return mode === "share" ? src[key] / (src.total || 1) : src[key];
  };
  const max = useMemo(() => {
    if (mode === "share") return 1;
    let m = 1;
    for (const c of cells) if (c.reg && c.votes) for (const g of GROUPS) m = Math.max(m, c.reg[g.key], c.votes[g.key]);
    return m;
  }, [cells, mode]);
  const ticks = mode === "share" ? SHARE_TICKS : niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const n = Math.max(1, cells.length);

  // Layout: grouped bars when each bar gets at least MIN_BAR px and the screen is 600px or wider; else small multiples.
  const groupedSlot = (W - PAD.l - PAD.r) / n;
  const groupedBar = (groupedSlot * 0.84) / 3 / 2 - 2;
  const layout: "grouped" | "multiples" = W >= 600 && groupedBar >= MIN_BAR ? "grouped" : "multiples";
  let panelCols = 1;
  if (layout === "multiples") {
    for (const k of [3, 2]) {
      const pw = (W - (k - 1) * 16) / k;
      const slot = (pw - PAD.l - PAD.r) / n;
      if ((slot * 0.8) / 2 - 1 >= MIN_BAR && pw >= 260) {
        panelCols = k;
        break;
      }
    }
  }
  const panelRows = layout === "multiples" ? Math.ceil(3 / panelCols) : 1;
  const panelW = layout === "multiples" ? (W - (panelCols - 1) * 16) / panelCols : W;
  const PANEL_TITLE = layout === "multiples" ? 20 : 0;
  const panelH = layout === "multiples" ? Math.max(150, Math.round(height * 0.62)) : height;
  const H = layout === "multiples" ? panelRows * panelH + (panelRows - 1) * 14 : height;
  const plotW = Math.max(40, panelW - PAD.l - PAD.r);
  const slot = plotW / n;
    const hiIdx = highlightYear != null ? cells.findIndex((c) => c.year === highlightYear) : -1;
  const labels = yearLabels(cells.length, slot, hiIdx);
  const anyPartial = cells.some((c) => c.reg && isPartial(c));

  // Geometry of one bar: returns x, width, and the panel's vertical frame.
  type Frame = { ox: number; oy: number; h: number };
  const frameOf = (gi: number): Frame => {
    if (layout === "grouped") return { ox: 0, oy: 0, h: height };
    const col = gi % panelCols;
    const row = Math.floor(gi / panelCols);
    return { ox: col * (panelW + 16), oy: row * (panelH + 14), h: panelH };
  };
  const yIn = (f: Frame, v: number) => f.oy + PAD.t + PANEL_TITLE + (1 - v / top) * (f.h - PAD.t - PANEL_TITLE - PAD.b);
  const colX = (f: Frame, i: number) => f.ox + PAD.l + slot * i;
  const barGeom = (i: number, gi: number, kind: 0 | 1) => {
    if (layout === "grouped") {
      const groupW = slot * 0.84;
      const pw = groupW / 3;
      const bw = Math.min(16, (pw - 4) / 2);
      const x0 = colX(frameOf(0), i) + (slot - groupW) / 2 + gi * pw + (pw - (2 * bw + 2)) / 2;
      return { x: x0 + kind * (bw + 2), w: bw };
    }
    const bw = Math.min(18, (slot * 0.8) / 2 - 1);
    const x0 = colX(frameOf(gi), i) + (slot - (2 * bw + 2)) / 2;
    return { x: x0 + kind * (bw + 2), w: bw };
  };

  const rowOf = (gi: number, kind: 0 | 1) => gi * 2 + kind;
  const nav = useChartNav({
    cols: cells.length,
    rowsAt: (c) => (cells[c]?.reg && cells[c]?.votes ? [0, 1, 2, 3, 4, 5] : []),
    startCol: hiIdx >= 0 ? hiIdx : null,
    tip: (cell) => tipBody(cell),
  });

  const denomNote =
    mode === "share"
      ? `Registered share: of all registered voters in ${where}. Vote share: of all votes cast for ${officeName}.`
      : `People. Independent / other registered: unaffiliated plus minor parties. Independent / other votes: every vote not for the Democratic or Republican candidate.`;

  function tipBody({ c: i, r }: MarkCell) {
    const c = cells[i];
    if (!c) return null;
    const gi = r >= 0 ? Math.floor(r / 2) : -1;
    const kind = (r % 2) as 0 | 1;
    const dest = gi >= 0 ? refFor(GROUPS[gi].key, kind, c.year) : null;
    return (
      <>
        <div className="t-head">
          {c.year}
          {isPartial(c) ? <span className="ch-badge">partial, unofficial</span> : null}
        </div>
        {c.asOf ? <div className="ch-tip-note">Rolls as of {c.asOf}</div> : null}
        {c.reg && c.votes ? (
          <>
            {GROUPS.map((g, k) => (
              <div key={g.key} className="ch-tip-group">
                <div className={`t-row${gi === k && kind === 0 ? " is-focus" : ""}`}>
                  <span className="k">
                    <span className="ch-key-hollow" style={{ borderColor: g.color }} />
                    {g.label} registered
                  </span>
                  <strong>
                    {fmtInt(c.reg![g.key])} · {fmtPct((c.reg![g.key] / (c.reg!.total || 1)) * 100)}
                  </strong>
                </div>
                <div className={`t-row${gi === k && kind === 1 ? " is-focus" : ""}`}>
                  <span className="k">
                    <span className="key rect" style={{ background: g.color }} />
                    {g.label} votes
                  </span>
                  <strong>
                    {fmtInt(c.votes![g.key])} · {fmtPct((c.votes![g.key] / (c.votes!.total || 1)) * 100)}
                  </strong>
                </div>
              </div>
            ))}
            <div className="t-row">
              <span className="k">All registered</span>
              <strong>{fmtInt(c.reg.total)}</strong>
            </div>
            <div className="t-row">
              <span className="k">All votes for {officeName}</span>
              <strong>{fmtInt(c.votes.total)}</strong>
            </div>
            {c.states != null && c.states > 1 ? <div className="ch-tip-note">{c.states} states register by party and had this race.</div> : null}
            <div className="ch-tip-note">Registered shares are of all registered; vote shares of all votes for {officeName}.</div>
          </>
        ) : (
          <div className="ch-tip-note">No party-registration snapshot, or no race, this cycle.</div>
        )}
        {dest ? <div className="ch-tip-dest">{opensText(dest)}</div> : null}
      </>
    );
  }

  if (!cells.length)
    return <p className="empty">{state && state.toUpperCase() !== "US" ? `${stateLabel(state.toUpperCase())} does not register voters by party, or has no race to compare in these cycles.` : "No state in this view registers voters by party for these cycles."}</p>;

  const frames = layout === "grouped" ? [frameOf(0)] : GROUPS.map((_, gi) => frameOf(gi));

  return (
    <div ref={wrapRef} className="ch ch-reg">
      <div className="ch-reg-controls">
        <div className="seg" role="group" aria-label="Units">
          <button type="button" aria-pressed={mode === "count"} onClick={() => setMode("count")}>
            People
          </button>
          <button type="button" aria-pressed={mode === "share"} onClick={() => setMode("share")}>
            Share
          </button>
        </div>
        <div className="ch-reg-key" role="group" aria-label="How to read the bars">
          <span>
            <span className="ch-key-hollow" style={{ borderColor: "var(--ink-2)" }} aria-hidden="true" /> Registered (hatched outline)
          </span>
          <span>
            <span className="key rect" style={{ background: "var(--ink-2)" }} aria-hidden="true" /> Votes for that party's candidates (solid)
          </span>
        </div>
      </div>
      <p className="ch-axis-note">{denomNote}</p>
      <div ref={nav.rootRef} className="ch-plot">
        <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Registered voters by party versus votes for ${officeName}, ${where}, ${cells[0].year} to ${cells[cells.length - 1].year}`} aria-describedby={helpId}>
          <defs>
            {GROUPS.map((g) => (
              <pattern key={g.key} id={`${patId}-h${g.key}`} patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(45)">
                <rect width="5" height="5" style={{ fill: "var(--surface)" }} />
                <line x1="0" y1="0" x2="0" y2="5" style={{ stroke: g.color, strokeWidth: 1.6, opacity: 0.7 }} />
              </pattern>
            ))}
            <pattern id={`${patId}-partial`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(-45)">
              <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: "var(--grid)", strokeWidth: 2 }} />
            </pattern>
          </defs>

          {frames.map((f, fi) => {
            const gi = layout === "grouped" ? -1 : fi;
            const base = yIn(f, 0);
            return (
              <g key={fi} aria-hidden="true">
                {layout === "multiples" ? (
                  <text x={f.ox + PAD.l} y={f.oy + 14} className="ch-panel-title">
                    {GROUPS[gi].label}
                  </text>
                ) : null}
                {cells.map((c, i) =>
                  c.reg && isPartial(c) ? <rect key={`p${i}`} x={colX(f, i)} y={yIn(f, top)} width={slot} height={base - yIn(f, top)} style={{ fill: `url(#${patId}-partial)` }} /> : null,
                )}
                {ticks.map((t) => (
                  <g key={t}>
                    <line className="grid-line" x1={f.ox + PAD.l} x2={f.ox + panelW - PAD.r} y1={yIn(f, t)} y2={yIn(f, t)} />
                    <text x={f.ox + PAD.l - 8} y={yIn(f, t) + 4} textAnchor="end">
                      {mode === "share" ? `${Math.round(t * 100)}%` : fmtCompact(t)}
                    </text>
                  </g>
                ))}
                {hiIdx >= 0 ? <rect className="ch-selected" x={colX(f, hiIdx) + 1} y={yIn(f, top) - 4} width={slot - 2} height={base - yIn(f, top) + 6} rx={5} /> : null}
                <line className="axis" x1={f.ox + PAD.l} x2={f.ox + panelW - PAD.r} y1={base} y2={base} />
                {cells.map((c, i) =>
                  labels.show(i) ? (
                    <text key={c.year} x={colX(f, i) + slot / 2} y={f.oy + f.h - 12} textAnchor="middle" className={i === hiIdx ? "ch-year is-selected" : "ch-year"}>
                      {yearText(c.year, labels.short)}
                      {c.reg && isPartial(c) ? "*" : ""}
                    </text>
                  ) : null,
                )}
                {hiIdx >= 0 ? <line className="ch-year-mark" x1={colX(f, hiIdx) + slot / 2 - 12} x2={colX(f, hiIdx) + slot / 2 + 12} y1={f.oy + f.h - 6} y2={f.oy + f.h - 6} /> : null}
                {cells.map((c, i) =>
                  !(c.reg && c.votes) ? (
                    <text key={`n${i}`} x={colX(f, i) + slot / 2} y={base - 6} textAnchor="middle" className="ch-none">
                      –
                    </text>
                  ) : null,
                )}
              </g>
            );
          })}

          {cells.map((c, i) =>
            c.reg && c.votes
              ? GROUPS.map((g, gi) => {
                  const f = frameOf(layout === "grouped" ? 0 : gi);
                  const base = yIn(f, 0);
                  return ([0, 1] as const).map((kind) => {
                    const v = val(c, kind === 0 ? "reg" : "votes", g.key);
                    const raw = kind === 0 ? c.reg![g.key] : c.votes![g.key];
                    const tot = kind === 0 ? c.reg!.total : c.votes!.total;
                    const { x, w } = barGeom(i, gi, kind);
                    const yTop = yIn(f, v);
                    const d = barPath(x, w, yTop, base, Math.min(3, w / 3));
                    const to = refFor(g.key, kind, c.year);
                    const sw = Math.min(2, Math.max(1, w / 4));
                    return (
                      <ChartMark
                        key={`${c.year}-${g.key}-${kind}`}
                        nav={nav}
                        cell={{ c: i, r: rowOf(gi, kind) }}
                        to={to}
                        onActivate={!to && onPickYear ? () => onPickYear(c.year) : undefined}
                        label={`${g.label} ${kind === 0 ? "registered" : `votes for ${officeName}`}, ${c.year}${isPartial(c) ? " (partial count)" : ""}: ${fmtInt(raw)}, ${fmtPct((raw / (tot || 1)) * 100)} of all ${kind === 0 ? "registered voters" : "votes"}. ${to ? opensText(to) : ""}`}
                      >
                        <rect className="hit" x={x - 1} y={Math.min(yTop, base - 24)} width={w + 2} height={Math.max(24, base - yTop)} />
                        {kind === 0 ? (
                          <path d={d} style={{ fill: `url(#${patId}-h${g.key})`, stroke: g.color, strokeWidth: sw }} />
                        ) : (
                          <path d={d} style={{ fill: g.color, opacity: isPartial(c) ? 0.6 : 1 }} />
                        )}
                        <rect className="ch-ring-o" x={x - 3} y={yTop - 3} width={w + 6} height={Math.max(6, base - yTop + 5)} rx={3} />
                        <rect className="ch-ring" x={x - 3} y={yTop - 3} width={w + 6} height={Math.max(6, base - yTop + 5)} rx={3} />
                      </ChartMark>
                    );
                  });
                })
              : null,
          )}
        </svg>
        <ChartHelp id={helpId} what="cycles (left and right) and bars within a cycle (up and down)" />
        {nav.layer}
      </div>

      {layout === "grouped" ? (
        <div className="legend ch-legend" role="group" aria-label="Groups">
          {GROUPS.map((g) => (
            <span key={g.key} className="ch-legend-item">
              <span className="key rect" style={{ background: g.color }} aria-hidden="true" />
              {g.key === "X" ? g.label : <DrillLink to={partyRef(g.key, office, state, null)}>{g.label}</DrillLink>}
            </span>
          ))}
        </div>
      ) : null}
      {anyPartial ? <p className="ch-note">* Shaded column: a partial, unofficial count that is still changing.</p> : null}

      <ChartDataTable
        caption={`Registered voters by party and votes for ${officeName}, ${where}`}
        rowHead="Cycle"
        cols={[
          ...GROUPS.flatMap((g) => [
            { key: `${g.key}r`, label: `${g.short} registered`, num: true },
            { key: `${g.key}v`, label: `${g.short} votes`, num: true },
          ]),
          { key: "rt", label: "All registered", num: true },
          { key: "vt", label: "All votes", num: true },
          { key: "asof", label: "Rolls as of" },
        ]}
        rows={cells.map((c) => {
          const yr = toYear(c.year);
          return {
            key: String(c.year),
            partial: isPartial(c),
            selected: c.year === highlightYear,
            head: (
              <>
                {yr ? <DrillLink to={yr}>{c.year}</DrillLink> : c.year}
                {c.reg && isPartial(c) ? <span className="ch-badge">partial</span> : null}
              </>
            ),
            cells:
              c.reg && c.votes
                ? [
                    ...GROUPS.flatMap((g) =>
                      ([0, 1] as const).map((kind) => {
                        const raw = kind === 0 ? c.reg![g.key] : c.votes![g.key];
                        const tot = kind === 0 ? c.reg!.total : c.votes!.total;
                        const to = refFor(g.key, kind, c.year);
                        const body = (
                          <>
                            {fmtInt(raw)} <span className="ch-sub">({fmtPct((raw / (tot || 1)) * 100)})</span>
                          </>
                        );
                        return to ? (
                          <DrillLink key={`${g.key}${kind}`} to={to}>
                            {body}
                          </DrillLink>
                        ) : (
                          body
                        );
                      }),
                    ),
                    <DrillLink key="rt" to={regRef}>
                      {fmtInt(c.reg.total)}
                    </DrillLink>,
                    yr ? (
                      <DrillLink key="vt" to={yr}>
                        {fmtInt(c.votes.total)}
                      </DrillLink>
                    ) : (
                      fmtInt(c.votes.total)
                    ),
                    c.asOf ? (
                      <DrillLink key="as" to={{ kind: "source", id: "ballotpedia-reg" }}>
                        {c.asOf}
                      </DrillLink>
                    ) : (
                      "—"
                    ),
                  ]
                : [...GROUPS.flatMap(() => ["—", "—"]), "—", "—", "No snapshot or no race"],
          };
        })}
        foot={<span>Shares in brackets: registered of all registered voters; votes of all votes cast for {officeName}.</span>}
      />
      <ChartSources ids={[...sources, ...(office === "house" ? ["medsl-house"] : office === "senate" ? ["medsl-senate"] : office === "president" ? ["medsl-president"] : [])]} />
    </div>
  );
}
