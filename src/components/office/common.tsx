// Small shared pieces for the office, year and balance pages: party tags, candidate and margin links, the source
// block, load progress, and a year stepper.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import "../../styles/office-year-balance.css";
import { DrillLink } from "../DrillLink";
import type { DatumRef } from "../../lib/links";
import { navigate, type PartyCode } from "../../lib/route";
import { hrefFor } from "../../lib/links";
import type { Race, RaceCand } from "../../lib/datafiles";
import { PARTY_NAME, fmtDate, fmtStamp, partyVar } from "../../lib/format";
import { getSource } from "../../lib/sources";
import { isPerson } from "../../lib/office-year-balance/races";

const LINKABLE_PARTY = new Set(["D", "R", "G", "L", "I"]);

/** A party marker: coloured dot plus the letter or name. Linked to the party page when `to` is given (not for Other). */
export function PartyTag({
  party,
  label,
  to,
  short = true,
}: {
  party: string | null | undefined;
  label?: string;
  to?: Omit<Extract<DatumRef, { kind: "party" }>, "kind" | "party">;
  short?: boolean;
}) {
  if (!party) return <span className="oyb-muted">—</span>;
  const text = label ?? (short ? party : (PARTY_NAME[party] ?? party));
  const body = (
    <>
      <span
        className="oyb-dot"
        style={{ background: partyVar(party) }}
        aria-hidden="true"
      />
      <span>{text}</span>
    </>
  );
  const title = PARTY_NAME[party] ?? party;
  if (to && LINKABLE_PARTY.has(party))
    return (
      <DrillLink
        className="oyb-party"
        to={{ kind: "party", party: party as PartyCode, ...to }}
        title={`${title} Party`}
        aria-label={short ? `${title} Party` : undefined}
      >
        {body}
      </DrillLink>
    );
  return (
    <span className="oyb-party" title={title}>
      {body}
      {short ? <span className="sr-only"> ({title})</span> : null}
    </span>
  );
}

/** A candidate's name: their page when the data links them (pid), else the contest; plain for Write-ins and the like. */
export function CandName({
  c,
  race,
  raceIdFallback,
}: {
  c: RaceCand | null | undefined;
  race?: Race | null;
  raceIdFallback?: string | null;
}) {
  if (!c) return <span className="oyb-muted">—</span>;
  if (c.pid)
    return (
      <DrillLink to={{ kind: "candidate", slug: c.pid }}>{c.name}</DrillLink>
    );
  const id = race?.id ?? raceIdFallback;
  if (!isPerson(c) || !id) return <span>{c.name}</span>;
  return <DrillLink to={{ kind: "race", id }}>{c.name}</DrillLink>;
}

/** A link to a contest around any figure from it. */
export function RaceLink({
  id,
  children,
  label,
}: {
  id: string | null | undefined;
  children: ReactNode;
  label?: string;
}) {
  if (!id) return <span>{children}</span>;
  return (
    <DrillLink to={{ kind: "race", id }} aria-label={label}>
      {children}
    </DrillLink>
  );
}

/** "Flip R→D" badge linking to the previous contest for the seat. */
export function FlipBadge({
  from,
  to,
  prevRaceId,
  tentative,
}: {
  from: string;
  to: string;
  prevRaceId: string | null;
  tentative?: boolean;
}) {
  const text = (
    <>
      Flip {from}
      <span aria-hidden="true">→</span>
      <span className="sr-only"> to </span>
      {to}
      {tentative ? " (leading)" : ""}
    </>
  );
  return (
    <span className="oyb-flip" style={{ borderColor: partyVar(to) }}>
      {prevRaceId ? (
        <DrillLink
          to={{ kind: "race", id: prevRaceId }}
          title="Previous contest for this seat"
        >
          {text}
        </DrillLink>
      ) : (
        text
      )}
    </span>
  );
}

/** Progress while many files load (a polite status line). */
export function LoadProgress({
  done,
  total,
  what,
  slot = false,
}: {
  done: number;
  total: number;
  what: string;
  /** Keep an empty slot of the same height once loading is done, so the content below does not jump up. */
  slot?: boolean;
}) {
  if (done >= total) return slot ? <div className="oyb-progress oyb-progress-done" aria-hidden="true" /> : null;
  return (
    <div className="oyb-progress" role="status">
      <span>
        Loading {what}: {done} of {total} files
      </span>
      <progress max={total} value={done} aria-hidden="true" />
    </div>
  );
}

/** Files that failed or are missing, said plainly, with a retry. */
export function LoadProblems({
  failed,
  missing,
  retry,
  label,
}: {
  failed: { path: string }[];
  missing: string[];
  retry: () => void;
  label: (path: string) => string;
}) {
  if (!failed.length && !missing.length) return null;
  return (
    <div
      className="card oyb-problems"
      role={failed.length ? "alert" : "status"}
    >
      {failed.length ? (
        <p>
          <strong>
            Could not load {failed.map((f) => label(f.path)).join(", ")}.
          </strong>{" "}
          Those rows are missing below.{" "}
          <button type="button" className="eh-btn" onClick={retry}>
            Try again
          </button>
        </p>
      ) : null}
      {missing.length ? (
        <p>
          <strong>Not published yet:</strong> {missing.map(label).join(", ")}.
          Those rows are missing below.
        </p>
      ) : null}
    </div>
  );
}

/** The source block every entity page ends with: each source's name, publisher, licence and link, plus the as-of date. */
export function SourceBlock({
  ids,
  asOf,
  notes,
  extra,
}: {
  ids: (string | null | undefined)[];
  asOf?: string | null;
  notes?: (string | null | undefined)[];
  extra?: ReactNode;
}) {
  const seen = new Set<string>();
  const list = ids
    .map((id) => ({ id, s: getSource(id) }))
    .filter(({ id, s }) => {
      const k = s?.id ?? id ?? "";
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const uniqueNotes = [
    ...new Set(notes?.filter((n): n is string => Boolean(n)) ?? []),
  ];
  return (
    <section className="card oyb-sources" aria-labelledby="oyb-sources-h">
      <h2 id="oyb-sources-h">{list.length > 1 ? "Sources" : "Source"}</h2>
      {list.length ? (
        <ul className="oyb-source-list">
          {list.map(({ id, s }) =>
            s ? (
              <li key={s.id}>
                <DrillLink to={{ kind: "source", id: s.id }}>
                  {s.name}
                </DrillLink>
                {s.publisher ? (
                  <span className="oyb-muted"> · {s.publisher}</span>
                ) : null}
                <span className="oyb-muted"> · </span>
                {s.licenceUrl ? (
                  <DrillLink to={{ kind: "external", url: s.licenceUrl }}>
                    {s.licence}
                  </DrillLink>
                ) : (
                  <span>{s.licence}</span>
                )}
                <span className="oyb-muted"> · </span>
                <DrillLink to={{ kind: "external", url: s.url }}>
                  {s.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </DrillLink>
              </li>
            ) : (
              <li key={id ?? "?"}>
                <DrillLink to={{ kind: "source", id: id ?? null }}>
                  {id}
                </DrillLink>{" "}
                <span className="oyb-muted">(not in the source list)</span>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="oyb-muted">No source recorded.</p>
      )}
      {asOf ? (
        <p className="oyb-asof">
          Data as of {asOf.length === 10 ? fmtDate(asOf) : fmtStamp(asOf)}.
        </p>
      ) : null}
      {uniqueNotes.map((n) => (
        <p key={n} className="oyb-note">
          {n}
        </p>
      ))}
      {extra}
      <p className="oyb-note">
        <DrillLink to={{ kind: "source" }}>
          Every data source used on this site
        </DrillLink>
      </p>
    </section>
  );
}

/** Previous / next links and a select for jumping between years. */
export function YearStepper({
  years,
  current,
  refFor,
  label = "Year",
  all,
}: {
  years: number[];
  current: number | null;
  refFor: (y: number) => DatumRef;
  label?: string;
  all?: { to: DatumRef; text: string };
}) {
  if (!years.length) return null;
  const i = current == null ? -1 : years.indexOf(current);
  const prev = i > 0 ? years[i - 1] : null;
  const next = i >= 0 && i < years.length - 1 ? years[i + 1] : null;
  const id = `oyb-year-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="oyb-stepper">
      {prev != null ? (
        <DrillLink
          className="oyb-step"
          to={refFor(prev)}
          aria-label={`Previous: ${prev}`}
        >
          <span aria-hidden="true">‹ </span>
          {prev}
        </DrillLink>
      ) : (
        <span className="oyb-step oyb-step-off" aria-hidden="true">
          ‹
        </span>
      )}
      <label className="oyb-stepper-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="select"
        value={current ?? ""}
        onChange={(e) =>
          e.target.value
            ? navigate(hrefFor(refFor(Number(e.target.value))))
            : all
              ? navigate(hrefFor(all.to))
              : undefined
        }
      >
        {all || current == null ? (
          <option value="">{all?.text ?? "Choose a year"}</option>
        ) : null}
        {years
          .slice()
          .reverse()
          .map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
      </select>
      {next != null ? (
        <DrillLink
          className="oyb-step"
          to={refFor(next)}
          aria-label={`Next: ${next}`}
        >
          {next}
          <span aria-hidden="true"> ›</span>
        </DrillLink>
      ) : (
        <span className="oyb-step oyb-step-off" aria-hidden="true">
          ›
        </span>
      )}
      {all && current != null ? (
        <DrillLink className="oyb-step" to={all.to}>
          {all.text}
        </DrillLink>
      ) : null}
    </div>
  );
}

/** Scroll to an element on this page and move focus to it (in-page "#id" links would change the hash route). */
export function jumpTo(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "start" });
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
}

/** A small stat: a big linked number over a label. `jump` (an element id) makes the number a button that scrolls to
 *  that part of the page (the contest table), running `onJump` first (e.g. to sort the table). */
export function Stat({
  value,
  label,
  to,
  sub,
  jump,
  onJump,
  jumpLabel,
}: {
  value: ReactNode;
  label: ReactNode;
  to?: DatumRef | null;
  sub?: ReactNode;
  jump?: string;
  onJump?: () => void;
  jumpLabel?: string;
}) {
  return (
    <div className="oyb-stat">
      <span className="oyb-stat-value">
        {to ? (
          <DrillLink to={to}>{value}</DrillLink>
        ) : jump ? (
          <button
            type="button"
            className="oyb-jump"
            aria-label={jumpLabel}
            onClick={() => {
              onJump?.();
              requestAnimationFrame(() => jumpTo(jump));
            }}
          >
            {value}
          </button>
        ) : (
          value
        )}
      </span>
      <span className="oyb-stat-label">{label}</span>
      {sub ? <span className="oyb-stat-sub">{sub}</span> : null}
    </div>
  );
}

/**
 * Whether a scroll box is wider than its content area, and where it is scrolled: drives the "Scroll sideways for more
 * columns →" hint that every wide table shows (the same words as the race and series tables).
 */
export function useSideScroll<T extends HTMLElement>(): { ref: RefObject<T | null>; over: boolean; end: boolean } {
  const ref = useRef<T | null>(null);
  const [st, setSt] = useState({ over: false, end: false });
  // Measured before paint, so the hint does not appear a frame late and push the table down.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const over = el.scrollWidth > el.clientWidth + 1;
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setSt((s) => (s.over === over && s.end === end ? s : { over, end }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, []);
  return { ref, ...st };
}

/** The hint above a wide table (visual only: the scroll region itself is labelled and focusable). */
export function ScrollHint({ over, end, className }: { over: boolean; end: boolean; className?: string }) {
  if (!over) return null;
  return (
    <p className={`oyb-scroll-hint${className ? ` ${className}` : ""}`} aria-hidden="true">
      {end ? "← Scroll back for the first columns" : "Scroll sideways for more columns →"}
    </p>
  );
}
