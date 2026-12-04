// Small shared parts of the 2028 trend, poll, pollster and candidate pages.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Matchup, PollsFile } from "../../lib/forecast/types";
import { fmtStamp } from "../../lib/format";
import { getSource } from "../../lib/sources";
import { DrillLink, ExtLink } from "../DrillLink";
import "../../styles/f2028-trends.css";

/**
 * A table that scrolls sideways inside a focusable region when it is wider than the card, says so, and keeps its
 * first column in view (CSS). `label` names the region (use the section heading). It is a region only while it scrolls,
 * named "<label> (scrolls sideways)", so it never repeats the landmark name of the section around it.
 */
export function ScrollTable({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setOver(el.scrollWidth > el.clientWidth + 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      {over ? (
        <p className="ft-scroll-hint" aria-hidden="true">
          Scroll sideways for more columns →
        </p>
      ) : null}
      <div ref={ref} className={`ft-table-wrap${over ? " is-over" : ""}${className ? ` ${className}` : ""}`} {...(over ? { role: "region", "aria-label": `${label} (scrolls sideways)`, tabIndex: 0 } : {})}>
        {children}
      </div>
    </>
  );
}

export type SourceRow = { id: string; url?: string | null; what?: ReactNode };

/** The Source block that ends each page: every source by name (to #/source/<id>), licence, link and as-of time. */
export function SourcesBlock({ items, asOf, note }: { items: SourceRow[]; asOf?: string | null; note?: ReactNode }) {
  const hid = useId();
  const seen = new Set<string>();
  const list = items.filter((it) => {
    const k = getSource(it.id)?.id ?? it.id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <section className="card ft-card ft-sources" aria-labelledby={hid}>
      <h2 id={hid}>Sources</h2>
      <ul>
        {list.map((it) => {
          const s = getSource(it.id);
          if (!s)
            return (
              <li key={it.id}>
                {it.what ?? it.id}
                {it.url ? (
                  <>
                    {" · "}
                    <ExtLink href={it.url}>page used</ExtLink>
                  </>
                ) : null}
              </li>
            );
          return (
            <li key={s.id}>
              <DrillLink to={{ kind: "source", id: s.id }}>{s.name}</DrillLink>
              {s.publisher ? <span className="ft-quiet">, {s.publisher}</span> : null}
              {it.what ? <span className="ft-quiet"> · {it.what}</span> : null}
              <span className="ft-source-meta">
                License: {s.licenceUrl ? <ExtLink href={s.licenceUrl}>{s.licence}</ExtLink> : s.licence}
                {" · "}
                <ExtLink href={it.url || s.url}>{it.url && it.url !== s.url ? "page used" : "publisher's page"}</ExtLink>
              </span>
            </li>
          );
        })}
      </ul>
      {asOf ? <p className="ft-quiet small">Data as of {fmtStamp(asOf)}. The poll file is checked every day at 7 a.m. Central.</p> : null}
      {note ? <div className="ft-quiet small">{note}</div> : null}
    </section>
  );
}

/** The standard poll-file sources: Wikipedia's tables (pages read), VoteHub, PollCheck; FEC optional. */
export function pollSourceRows(file: PollsFile | null, opts: { fec?: boolean; what?: string } = {}): SourceRow[] {
  const wiki = file?.sources?.find((s) => /wikipedia/i.test(s.name ?? s.url ?? ""));
  const vh = file?.sources?.find((s) => /votehub/i.test(s.name ?? s.url ?? ""));
  const pc = file?.sources?.find((s) => /pollcheck/i.test(s.name ?? s.url ?? ""));
  const rows: SourceRow[] = [
    { id: "wikipedia-polls", url: wiki?.url, what: opts.what ?? "head-to-head, state and primary polls" },
    { id: "votehub", url: vh?.url, what: "primary polls not yet in Wikipedia's tables" },
    { id: "pollcheck", url: pc?.url, what: "head-to-head polls not yet in Wikipedia's tables" },
  ];
  if (opts.fec) rows.push({ id: "fec", what: "candidate filings and receipts" });
  return rows;
}

/** A select of matchups. Options carry the national poll count; `extra` adds e.g. an estimated pairing. */
export function MatchupSelect({
  matchups,
  value,
  onChange,
  label = "Matchup",
  count,
  extra,
}: {
  matchups: Matchup[];
  value: string;
  onChange: (key: string) => void;
  label?: string;
  count?: (m: Matchup) => string;
  extra?: { key: string; label: string } | null;
}) {
  const id = useId();
  return (
    <div className="ft-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select ft-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {extra ? <option value={extra.key}>{extra.label}</option> : null}
        {matchups.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
            {count ? ` (${count(m)})` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A party swatch + label for keys and legends. */
export function Key({ color, hollow, dashed, children }: { color: string; hollow?: boolean; dashed?: boolean; children: ReactNode }) {
  return (
    <span className="ft-key">
      <span className={`ft-key-mark${hollow ? " is-hollow" : ""}${dashed ? " is-dashed" : ""}`} style={hollow ? { borderColor: color } : { background: color }} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Scroll to an element on this page (in-page jumps; hash links are routes here). */
export function JumpButton({ target, children }: { target: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className="ft-jump"
      onClick={() => {
        const el = document.getElementById(target);
        if (!el) return;
        el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
        if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
        el.focus({ preventScroll: true });
      }}
    >
      {children}
    </button>
  );
}

/** "1 poll" / "3 polls". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
