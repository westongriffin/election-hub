import { useMemo, useState } from "react";
import { TipRow, Tooltip, useTooltip } from "./Tooltip";
import { compact, n, stateCycle, stateList, statePartyVotes, share } from "../lib/data";
import { useWidth } from "../lib/useWidth";
import type { Office, PartyReg, StateCycle } from "../lib/types";

/**
 * Registered voters by party versus ballots cast for that party's candidates, cycle by cycle.
 * Three groups per cycle (Democratic, Republican, Independent/other); in each group the hollow bar is
 * registration and the solid bar is the office vote.
 */
type Group = { key: "D" | "R" | "X"; label: string; color: string };
const GROUPS: Group[] = [
  { key: "D", label: "Democratic", color: "var(--D)" },
  { key: "R", label: "Republican", color: "var(--R)" },
  { key: "X", label: "Independent / other", color: "var(--I)" },
];

export type RegCell = {
  year: number;
  reg: { D: number; R: number; X: number; total: number } | null;
  votes: { D: number; R: number; X: number; total: number } | null;
  states?: number;
  asOf?: string;
};

/** Build the cells for one state, or for all party-registration states combined when abbr is null. */
export function registrationCells(abbr: string | null, office: Office, years: number[]): RegCell[] {
  return years.map((year) => {
    let reg: RegCell["reg"] = null;
    let votes: RegCell["votes"] = null;
    let states = 0;
    let asOf: string | undefined;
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
      asOf = pr.asOf;
    };
    if (abbr) add(stateCycle(abbr, year));
    else for (const s of stateList) add(stateCycle(s.abbr, year));
    return { year, reg, votes, states, asOf };
  });
}

const PAD = { l: 52, r: 16, t: 14, b: 28 };

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const rough = max / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v);
  return ticks;
}

export function RegistrationChart({ cells, highlightYear, onPickYear, height = 280 }: { cells: RegCell[]; highlightYear?: number; onPickYear?: (y: number) => void; height?: number }) {
  const { tip, show, hide } = useTooltip();
  const [wrapRef, W] = useWidth<HTMLDivElement>();
  const [mode, setMode] = useState<"count" | "share">("count");
  const [hover, setHover] = useState<number | null>(null);
  const withData = cells.filter((c) => c.reg && c.votes);

  const max = useMemo(() => {
    if (mode === "share") return 1;
    let m = 1;
    for (const c of withData) for (const g of GROUPS) m = Math.max(m, c.reg![g.key], c.votes![g.key]);
    return m;
  }, [withData, mode]);
  const ticks = mode === "share" ? [0, 0.25, 0.5, 0.75, 1] : niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const H = height;
  const slot = (W - PAD.l - PAD.r) / Math.max(1, cells.length);
  const groupW = slot * 0.82;
  const barW = Math.min(12, groupW / 6 - 1);
  const x0 = (i: number) => PAD.l + slot * i + (slot - groupW) / 2;
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  const val = (c: RegCell, kind: "reg" | "votes", key: Group["key"]) => {
    const src = c[kind]!;
    return mode === "share" ? src[key] / (src.total || 1) : src[key];
  };

  if (!withData.length) return <p className="empty">No state in this view registers voters by party for these cycles.</p>;
  return (
    <div ref={wrapRef}>
      <div className="toggle-row" style={{ marginBottom: 6 }}>
        <div className="seg" role="group" aria-label="Units">
          <button type="button" aria-pressed={mode === "count"} onClick={() => setMode("count")}>
            People
          </button>
          <button type="button" aria-pressed={mode === "share"} onClick={() => setMode("share")}>
            Share
          </button>
        </div>
        <span className="muted small">Hollow bars: registered. Solid bars: votes for that party's candidates.</span>
      </div>
      <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Registered voters by party versus votes by party">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end">
              {mode === "share" ? `${Math.round(t * 100)}%` : compact(t)}
            </text>
          </g>
        ))}
        <line className="axis" x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} />
        {cells.map((c, i) => (
          <text key={c.year} x={x0(i) + groupW / 2} y={H - 8} textAnchor="middle">
            {c.year}
          </text>
        ))}
        {cells.map((c, i) => {
          const lift = hover === i || (hover == null && highlightYear === c.year);
          return (
            <g key={c.year} opacity={c.reg && c.votes ? 1 : 0.35}>
              {c.reg && c.votes
                ? GROUPS.map((g, gi) => {
                    const gx = x0(i) + gi * (groupW / 3);
                    const r = val(c, "reg", g.key);
                    const v = val(c, "votes", g.key);
                    return (
                      <g key={g.key} className={lift ? "lift" : undefined}>
                        <rect x={gx} y={y(r)} width={barW} height={Math.max(0, y(0) - y(r))} fill="none" stroke={g.color} strokeWidth={2} rx={2} />
                        <rect x={gx + barW + 2} y={y(v)} width={barW} height={Math.max(0, y(0) - y(v))} fill={g.color} rx={2} />
                      </g>
                    );
                  })
                : null}
              <rect
                className="hit"
                x={PAD.l + slot * i}
                y={PAD.t}
                width={slot}
                height={H - PAD.t - PAD.b}
                style={{ cursor: onPickYear ? "pointer" : "default" }}
                onPointerMove={(e) => {
                  setHover(i);
                  show(
                    e,
                    <>
                      <div className="t-head">
                        {c.year}
                        {c.asOf ? <span className="muted"> · rolls as of {c.asOf}</span> : null}
                      </div>
                      {c.reg && c.votes ? (
                        <>
                          {GROUPS.map((g) => (
                            <div key={g.key}>
                              <TipRow rect color={g.color} label={`${g.label} registered`} value={`${n(c.reg![g.key])} · ${share(c.reg![g.key], c.reg!.total)}`} />
                              <TipRow label={`${g.label} votes`} value={`${n(c.votes![g.key])} · ${share(c.votes![g.key], c.votes!.total)}`} />
                            </div>
                          ))}
                          <TipRow label="Registered total" value={n(c.reg.total)} />
                          <TipRow label="Votes total" value={n(c.votes.total)} />
                          {c.states != null && c.states > 1 ? <div className="muted small">{c.states} states register by party and had this race.</div> : null}
                        </>
                      ) : (
                        <div className="muted small">No party-registration snapshot or no race this cycle.</div>
                      )}
                    </>,
                  );
                }}
                onPointerLeave={() => {
                  setHover(null);
                  hide();
                }}
                onClick={() => onPickYear?.(c.year)}
              />
            </g>
          );
        })}
      </svg>
      <div className="legend" aria-label="Groups">
        {GROUPS.map((g) => (
          <span key={g.key}>
            <span className="key rect" style={{ background: g.color }} />
            {g.label}
          </span>
        ))}
        <span>
          <span className="key rect" style={{ border: "2px solid var(--ink-2)", background: "transparent", boxSizing: "border-box" }} />
          registered
        </span>
        <span>
          <span className="key rect" style={{ background: "var(--ink-2)" }} />
          votes
        </span>
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}
