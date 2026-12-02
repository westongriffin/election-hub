import { balanceOfPower, sum, type Chamber, type Seats } from "../lib/balance";

const ORDER: (keyof Seats)[] = ["D", "I", "O", "R"];
const COLOR: Record<keyof Seats, string> = { D: "var(--D)", R: "var(--R)", I: "var(--I)", O: "var(--O)" };
const LABEL: Record<keyof Seats, string> = { D: "Dem", R: "Rep", I: "Ind", O: "Other" };

/** Control from decided seats only (held or called). Leading seats never decide control. */
export function chamberControl(c: Chamber) {
  const dSafe = c.holdover.D + c.called.D;
  const rSafe = c.holdover.R + c.called.R;
  const dSide = dSafe + c.leading.D;
  const rSide = rSafe + c.leading.R;
  const control: "D" | "R" | null = dSafe >= c.majority ? "D" : rSafe >= c.majority ? "R" : null;
  const leadsFor: "D" | "R" | null = control ? null : dSide >= c.majority ? "D" : rSide >= c.majority ? "R" : null;
  return { dSafe, rSafe, dSide, rSide, control, leadsFor, dNeed: Math.max(0, c.majority - dSafe), rNeed: Math.max(0, c.majority - rSafe) };
}

function Bar({ c }: { c: Chamber }) {
  const segs: { key: keyof Seats; kind: "called" | "leading" | "holdover"; n: number }[] = [];
  // Left side: Democrats (holdover, called, leading), then I/O, then Republicans mirrored so the two sides meet in the middle.
  for (const key of ORDER) {
    const kinds: ("holdover" | "called" | "leading")[] = key === "R" ? ["leading", "called", "holdover"] : ["holdover", "called", "leading"];
    for (const kind of kinds) if (c[kind][key]) segs.push({ key, kind, n: c[kind][key] });
  }
  const total = c.total;
  const { dSafe, rSafe, dSide, rSide, control, leadsFor, dNeed, rNeed } = chamberControl(c);
  const rRest = segs.findIndex((s) => s.key === "R");
  const before = rRest < 0 ? segs : segs.slice(0, rRest);
  const after = rRest < 0 ? [] : segs.slice(rRest);
  const known = segs.reduce((a, s) => a + s.n, 0);
  const open = Math.max(0, total - known - c.runoff);
  const mid = control
    ? `${control === "D" ? "Democratic" : "Republican"} control`
    : leadsFor
      ? `${leadsFor} leads for control, not called`
      : c.final
        ? // Only say "no majority" when the unknown seats could not have produced one.
          Math.max(dSafe, rSafe) + c.uncalled + c.untracked < c.majority
          ? "No single-party majority"
          : `Majority not determined: ${c.uncalled + c.untracked} seats without data`
        : `D needs ${dNeed} · R needs ${rNeed}`;
  const indep = c.holdover.I + c.called.I + c.leading.I;
  const other = c.holdover.O + c.called.O + c.leading.O;
  const seg = (s: (typeof segs)[number], i: number) => (
    <i key={i} className={`seg ${s.kind}`} style={{ width: `${(s.n / total) * 100}%`, backgroundColor: COLOR[s.key] }} title={`${LABEL[s.key]} ${s.kind === "holdover" ? "not up" : s.kind}: ${s.n}`} />
  );
  return (
    <div className="bop">
      <div className="bop-head">
        <strong>{c.label}</strong>
        <span className="muted small">
          {c.majority} for control
          {c.uncalled ? ` · ${c.uncalled} ${c.uncalledLabel ?? "not yet decided"}` : ""}
          {c.runoff ? ` · ${c.runoff} runoff` : ""}
          {c.untracked ? ` · ${c.untracked} ${c.untrackedLabel ?? "not tracked"}` : ""}
          {c.before ? ` · before: D ${c.before.D} · R ${c.before.R}${c.before.I ? ` · I ${c.before.I}` : ""}` : ""}
        </span>
      </div>
      <div className="bop-nums">
        <span className="bop-side d">
          <strong className="tabular">{dSide}</strong> Dem{c.leading.D ? <span className="muted"> ({c.leading.D} leading)</span> : null}
        </span>
        <span className="bop-mid muted small">{mid}</span>
        <span className="bop-side r">
          {c.leading.R ? <span className="muted">({c.leading.R} leading) </span> : null}Rep <strong className="tabular">{rSide}</strong>
        </span>
      </div>
      <div
        className="bop-bar"
        role="img"
        aria-label={`${c.label}: ${dSide} Democratic, ${rSide} Republican${indep ? `, ${indep} independent` : ""}${other ? `, ${other} other` : ""}${c.leading.D + c.leading.R + c.leading.I + c.leading.O ? ` (${sum(c.leading)} only leading)` : ""}${c.runoff ? `, ${c.runoff} in runoffs` : ""}${c.uncalled ? `, ${c.uncalled} ${c.uncalledLabel ?? "undecided"}` : ""}${c.untracked ? `, ${c.untracked} ${c.untrackedLabel ?? "not tracked"}` : ""}. ${mid}.`}
      >
        {before.map(seg)}
        {c.runoff ? <i className="seg runoff" style={{ width: `${(c.runoff / total) * 100}%` }} title={`Runoff: ${c.runoff}`} /> : null}
        {open > 0 ? <i className="seg empty" style={{ width: `${(open / total) * 100}%` }} /> : null}
        {after.map((s, i) => seg(s, before.length + i))}
        <span className="bop-majority" style={{ left: `${(c.majority / total) * 100}%` }} />
      </div>
      <div className="bop-legend muted small">
        {sum(c.holdover) ? <span>Solid: held or called</span> : <span>Solid: decided</span>}
        {sum(c.leading) ? <span> · Striped: leading in the count, not called</span> : null}
        {c.runoff ? <span> · Gray hatch: runoff</span> : null}
        {indep ? <span> · Purple: independents</span> : null}
        <span> · {c.note}</span>
      </div>
    </div>
  );
}

export function BalanceCard({ year }: { year: number }) {
  const chambers = balanceOfPower(year);
  if (!chambers.length) return null;
  return (
    <div className="card span-12">
      <div className="card-head">
        <h2>Balance of power · {year}</h2>
        <p>Seats after the election. Control counts only seats held or called; leading seats are not called.</p>
      </div>
      <div className="bop-grid">
        {chambers.map((c) => (
          <Bar key={c.label} c={c} />
        ))}
      </div>
    </div>
  );
}
