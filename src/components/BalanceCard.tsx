import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { LIVE_YEAR } from "../lib/data";
import { balanceOfPower, sum, type Chamber, type Seats } from "../lib/balance";
import type { Chamber as ChamberKey } from "../lib/route";
import { DrillLink } from "./DrillLink";
import { SourceLine } from "./maps-tables/SourceLine";
import "../styles/maps-tables.css";

const ORDER: (keyof Seats)[] = ["D", "I", "O", "R"];
const COLOR: Record<keyof Seats, string> = { D: "var(--D)", R: "var(--R)", I: "var(--I)", O: "var(--O)" };
const LABEL: Record<keyof Seats, string> = { D: "Dem", R: "Rep", I: "Ind", O: "Other" };
const NAME: Record<keyof Seats, string> = { D: "Democratic", R: "Republican", I: "Independent", O: "Other party" };
type Kind = "holdover" | "called" | "leading";
/** Status values in #/balance/<year>/<chamber>?status= . */
const STATUS: Record<Kind, string> = { holdover: "held", called: "called", leading: "leading" };
const KIND_TEXT: Record<Kind, string> = { holdover: "held, not up", called: "called", leading: "leading, not called" };

/** Route key of a balance chamber, from its label. */
function chamberKey(c: Chamber): ChamberKey {
  return c.label === "U.S. House" ? "house" : c.label === "Governors" ? "governor" : "senate";
}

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

function midText(c: Chamber): string {
  const { dSafe, rSafe, control, leadsFor, dNeed, rNeed } = chamberControl(c);
  if (control) return `${control === "D" ? "Democratic" : "Republican"} control`;
  if (leadsFor) return `${leadsFor === "D" ? "Democrats" : "Republicans"} lead for control, not called`;
  if (c.final)
    // Only say "no majority" when the unknown seats could not have produced one.
    return Math.max(dSafe, rSafe) + c.uncalled + c.untracked < c.majority ? "No single-party majority" : `Majority not determined: ${c.uncalled + c.untracked} seats without data`;
  return `D needs ${dNeed} · R needs ${rNeed}`;
}

/** One sentence for screen readers and the live announcement. */
function summary(c: Chamber): string {
  const { dSide, rSide } = chamberControl(c);
  const indep = c.holdover.I + c.called.I + c.leading.I;
  const other = c.holdover.O + c.called.O + c.leading.O;
  const leading = sum(c.leading);
  return `${c.label}: ${dSide} Democratic, ${rSide} Republican${indep ? `, ${indep} independent` : ""}${other ? `, ${other} other` : ""}${leading ? ` (${leading} only leading)` : ""}${c.runoff ? `, ${c.runoff} in runoffs` : ""}${c.uncalled ? `, ${c.uncalled} ${c.uncalledLabel ?? "undecided"}` : ""}${c.untracked ? `, ${c.untracked} ${c.untrackedLabel ?? "not tracked"}` : ""}. ${midText(c)}.`;
}

/** Rendered width of a seat bar, and whether the pointer is coarse (touch). */
function useBarWidth(ref: RefObject<HTMLDivElement | null>) {
  const [st, setSt] = useState({ width: 0, coarse: false });
  useEffect(() => {
    const el = ref.current;
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => {
      const width = el?.clientWidth ?? 0;
      setSt((s) => (s.width === width && s.coarse === mq.matches ? s : { width, coarse: mq.matches }));
    };
    update();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (el && ro) ro.observe(el);
    mq.addEventListener("change", update);
    return () => {
      ro?.disconnect();
      mq.removeEventListener("change", update);
    };
  }, [ref]);
  return st;
}

function Bar({ c, year }: { c: Chamber; year: number }) {
  const chamber = chamberKey(c);
  const to = (party: keyof Seats | null, status: string | null) => ({ kind: "balance" as const, year, chamber, party, status });
  const segs: { key: keyof Seats; kind: Kind; n: number }[] = [];
  // Left side: Democrats (holdover, called, leading), then I/O, then Republicans mirrored so the two sides meet in the middle.
  for (const key of ORDER) {
    const kinds: Kind[] = key === "R" ? ["leading", "called", "holdover"] : ["holdover", "called", "leading"];
    for (const kind of kinds) if (c[kind][key]) segs.push({ key, kind, n: c[kind][key] });
  }
  const total = c.total;
  const { dSide, rSide } = chamberControl(c);
  const rRest = segs.findIndex((s) => s.key === "R");
  const before = rRest < 0 ? segs : segs.slice(0, rRest);
  const after = rRest < 0 ? [] : segs.slice(rRest);
  const known = segs.reduce((a, s) => a + s.n, 0);
  const open = Math.max(0, total - known - c.runoff);
  const mid = midText(c);
  const indep = c.holdover.I + c.called.I + c.leading.I;
  const other = c.holdover.O + c.called.O + c.leading.O;
  const w = (n: number) => `${(n / total) * 100}%`;
  const barRef = useRef<HTMLDivElement | null>(null);
  const barPx = useBarWidth(barRef);
  // A segment is a link only when it is wide enough to hit: 24px with a mouse, 40px on touch (the bar is 40px tall
  // there). Narrower segments are drawn but not clickable; every destination also has a text link around the bar.
  const tappable = (n: number) => barPx.width > 0 && (n / total) * barPx.width >= (barPx.coarse ? 40 : 24);

  const seg = (s: (typeof segs)[number], i: number) => {
    const text = `${NAME[s.key]}, ${KIND_TEXT[s.kind]}: ${s.n} ${s.n === 1 ? "seat" : "seats"}`;
    const style = { width: w(s.n), backgroundColor: COLOR[s.key] };
    return tappable(s.n) ? (
      <DrillLink key={i} to={to(s.key, STATUS[s.kind])} className={`mt-seg ${s.kind}`} style={style} title={text}>
        <span className="sr-only">{text}</span>
      </DrillLink>
    ) : (
      <span key={i} className={`mt-seg ${s.kind}`} style={style} title={text}>
        <span className="sr-only">{text}</span>
      </span>
    );
  };
  const segLink = (n: number, status: string, cls: string, text: string) =>
    tappable(n) ? (
      <DrillLink to={to(null, status)} className={`mt-seg ${cls}`} style={{ width: w(n) }} title={text}>
        <span className="sr-only">{text}</span>
      </DrillLink>
    ) : (
      <span className={`mt-seg ${cls}`} style={{ width: w(n) }} title={text}>
        <span className="sr-only">{text}</span>
      </span>
    );

  const aside: ReactNode[] = [];
  if (c.leading.D || c.leading.R || c.leading.I || c.leading.O) {
    aside.push(
      <span key="lead">
        Leading, not called:{" "}
        {(["D", "R", "I", "O"] as const)
          .filter((k) => c.leading[k])
          .map((k, i) => (
            <span key={k}>
              {i ? " · " : ""}
              <DrillLink to={to(k, "leading")}>
                {LABEL[k]} {c.leading[k]}
              </DrillLink>
            </span>
          ))}
      </span>,
    );
  }
  if (sum(c.holdover)) {
    // Held seats have no other text link; their bar segments can be too narrow to tap.
    aside.push(
      <span key="held">
        Held, not up:{" "}
        {(["D", "R", "I", "O"] as const)
          .filter((k) => c.holdover[k])
          .map((k, i) => (
            <span key={k}>
              {i ? " · " : ""}
              <DrillLink to={to(k, "held")}>
                {LABEL[k]} {c.holdover[k]}
              </DrillLink>
            </span>
          ))}
      </span>,
    );
  }
  if (indep) aside.push(<DrillLink key="i" to={to("I", null)}>{`${indep} independent${indep === 1 ? "" : "s"}`}</DrillLink>);
  if (other) aside.push(<DrillLink key="o" to={to("O", null)}>{`${other} other`}</DrillLink>);

  return (
    <div className="mt-bop">
      <div className="mt-bop-head">
        <strong>
          <DrillLink to={to(null, null)}>{c.label}</DrillLink>
        </strong>
        <span className="mt-bop-meta">
          <DrillLink to={to(null, null)}>{c.majority} for control</DrillLink>
          {c.uncalled ? (
            <>
              {" · "}
              <DrillLink to={to(null, "undecided")}>
                {c.uncalled} {c.uncalledLabel ?? "not yet decided"}
              </DrillLink>
            </>
          ) : null}
          {c.runoff ? (
            <>
              {" · "}
              <DrillLink to={to(null, "runoff")}>{c.runoff} runoff</DrillLink>
            </>
          ) : null}
          {c.untracked ? (
            <>
              {" · "}
              <DrillLink to={to(null, "untracked")}>
                {c.untracked} {c.untrackedLabel ?? "not tracked"}
              </DrillLink>
            </>
          ) : null}
          {c.before ? (
            <>
              {" · "}
              <DrillLink to={{ kind: "balance", year: year - 2, chamber }} title={`Balance after the ${year - 2} election`}>
                before: D {c.before.D} · R {c.before.R}
                {c.before.I ? ` · I ${c.before.I}` : ""}
              </DrillLink>
            </>
          ) : null}
        </span>
      </div>
      <div className="mt-bop-nums">
        <span className="mt-bop-side d">
          <DrillLink to={to("D", null)}>
            <strong className="tabular">{dSide}</strong> Dem
          </DrillLink>
        </span>
        <span className="mt-bop-mid">
          <DrillLink to={c.final || chamberControl(c).control ? to(null, null) : to(null, "undecided")}>{mid}</DrillLink>
        </span>
        <span className="mt-bop-side r">
          <DrillLink to={to("R", null)}>
            Rep <strong className="tabular">{rSide}</strong>
          </DrillLink>
        </span>
      </div>
      <div ref={barRef} className="mt-bop-bar" role="group" aria-label={`${c.label} seats, ${c.majority} needed for control`}>
        {before.map(seg)}
        {c.runoff ? segLink(c.runoff, "runoff", "runoff", `Runoff: ${c.runoff} ${c.runoff === 1 ? "seat" : "seats"}`) : null}
        {open > 0 ? segLink(open, c.uncalled ? "undecided" : "untracked", "empty", `Not decided or not tracked: ${open} ${open === 1 ? "seat" : "seats"}`) : null}
        {after.map((s, i) => seg(s, before.length + i))}
        <span className="mt-bop-majority" style={{ left: w(c.majority) }} aria-hidden="true" />
      </div>
      {aside.length ? (
        <p className="mt-bop-aside">
          {aside.map((a, i) => (
            <span key={i}>
              {i ? " · " : ""}
              {a}
            </span>
          ))}
        </p>
      ) : null}
      <p className="mt-bop-legend">
        {year === LIVE_YEAR
          ? sum(c.holdover)
            ? "Solid: called (media call, unofficial); lighter: held, not up"
            : "Solid: called (media call, unofficial)"
          : sum(c.holdover)
            ? "Solid: won; lighter: held, not up"
            : "Solid: won"}
        {sum(c.leading) ? " · Striped: leading in the count, not called" : ""}
        {c.runoff ? " · Hatched: runoff" : ""}
        {indep ? " · Purple: independents" : ""}
        {" · "}
        {c.note}
      </p>
    </div>
  );
}

/** Polite announcements when the seat counts change after the first render (live 2026 updates). */
function useAnnounce(text: string): string {
  const first = useRef(text);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (text === first.current) return;
    first.current = text;
    setSaid(`Balance of power updated. ${text}`);
  }, [text]);
  return said;
}

export function BalanceCard({ year }: { year: number }) {
  const chambers = balanceOfPower(year);
  const said = useAnnounce(chambers.map(summary).join(" "));
  if (!chambers.length) return null;
  const sources = year === LIVE_YEAR ? ["live-2026", "openamerica", "wikipedia-live", "medsl-senate"] : ["medsl-senate", "medsl-house", "candidates", "wikipedia"];
  return (
    <div className="card span-12 mt-bop-card">
      <div className="card-head">
        <h2>
          Balance of power ·{" "}
          <DrillLink to={{ kind: "year", year }} title={`Every race in ${year}`}>
            {year}
          </DrillLink>
        </h2>
        <p>Seats after the election. Control counts only seats held or called; a seat where a candidate only leads is not called yet. Each number and bar segment opens the seats behind it.</p>
      </div>
      <div className="mt-bop-grid">
        {chambers.map((c) => (
          <Bar key={c.label} c={c} year={year} />
        ))}
      </div>
      <SourceLine ids={sources} />
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {said}
      </p>
    </div>
  );
}
