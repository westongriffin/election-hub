import { useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import shapes from "../data/state-paths.json";
import { TipRow, Tooltip, centreOf, useTooltip } from "./Tooltip";
import { LIVE_YEAR, PARTY_META, stateName } from "../lib/data";
import { fmtInt } from "../lib/format";
import { hrefFor, type DatumRef } from "../lib/links";
import { navigate, useRoute } from "../lib/route";
import { rdMargin, up2026, viewRef } from "../lib/maps-tables/refs";
import type { Office, Party } from "../lib/types";
import "../styles/maps-tables.css";

type Shape = { abbr: string; name: string; d: string; x: number; y: number };
const states = shapes as Shape[];
const BY_ABBR = new Map(states.map((s) => [s.abbr, s]));

/** Keyboard order: reading order (rows of the map, north to south, then west to east). */
const ORDER = [...states].sort((a, b) => Math.floor(a.y / 50) - Math.floor(b.y / 50) || a.x - b.x).map((s) => s.abbr);

/** The nearest state above (dir -1) or below (dir 1), by label position. */
function vertical(from: Shape, dir: 1 | -1): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const s of states) {
    const dy = (s.y - from.y) * dir;
    if (dy < 15) continue;
    const d = dy + 1.6 * Math.abs(s.x - from.x);
    if (d < bestD) {
      bestD = d;
      best = s.abbr;
    }
  }
  return best;
}

export type MapStatus = "called" | "leading" | "runoff";
export type MapValue = {
  margin: number | null;
  total: number | null;
  sub?: string;
  /** Race status for the projection paint: called (called or certified), leading (no call), runoff. */
  status?: MapStatus | null;
  /** Leader or winner name. */
  leader?: string;
  /** Leader's party; non-D/R leaders get the independent / other shades. */
  party?: Party | null;
  /** Paint by the winner's party instead of the vote margin (races decided in a runoff). */
  byWinner?: boolean;
  /** Tooltip label for `leader` (default: Winner / Called / Leading by status). */
  leaderLabel?: string;
  /** No contest for this office in this state and year (hatched "No race"). Default: worked out from office and year. */
  noRace?: boolean;
  /** A contest exists but there is no count yet (dotted "No count yet"). */
  pending?: boolean;
};

type Props = {
  value: (abbr: string) => MapValue;
  selected: string | null;
  caption: string;
  /** "margin": diverging by vote share. "projection": solid when called, light when only leading. */
  paint?: "margin" | "projection";
  /** Office and year the state links keep. Default: the current route's office and year. */
  office?: string | null;
  year?: number | null;
  /** Where a state links to (default: the history view of that state with the same office and year). */
  link?: (abbr: string) => DatumRef;
  /** Element id the "Skip map" link moves focus to (default "states-table", the id StateTable uses). */
  skipTo?: string;
};

type Kind = "value" | "none" | "pending" | "runoff" | "ind" | "oth";
type Fill = { fill: string; opacity?: number; kind: Kind };

/** Diverging fill: Democratic blue to Republican red through a neutral midpoint (margin under 2 points). */
export function marginFill(m: number | null): string {
  if (m == null) return "var(--map-none)";
  const a = Math.abs(m);
  const step = a < 0.02 ? 0 : a < 0.08 ? 1 : a < 0.16 ? 2 : a < 0.28 ? 3 : 4;
  if (step === 0) return "var(--mt-mid)";
  return `var(--mt-${m < 0 ? "D" : "R"}-${step})`;
}

const STATUS_TEXT: Record<MapStatus, string> = { called: "called", leading: "leading, not called", runoff: "headed to a runoff" };

function leaderText(v: MapValue): string {
  return `${v.leader}${v.party ? ` (${PARTY_META[v.party].short})` : ""}`;
}

function leaderLabel(v: MapValue, paint: "margin" | "projection"): string {
  return v.leaderLabel ?? (v.status === "called" ? (paint === "projection" ? "Called" : "Winner") : "Leading");
}

export function UsMap({ value, selected, caption, paint = "margin", office, year, link, skipTo = "states-table" }: Props) {
  const route = useRoute();
  const view = route.page === "us" || route.page === "state" ? route : null;
  const viewOffice = office !== undefined ? office : (view?.office ?? null);
  const viewYear = year !== undefined ? year : (view?.year ?? null);
  const raceOffice = (viewOffice ?? "house") as Office;
  const liveView = viewYear === LIVE_YEAR || paint === "projection";

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pat = `mt-pat-${uid}`;
  const tipKey = `mt-hint-${uid}`;
  const capId = `mt-cap-${uid}`;
  const { tip, show, hide } = useTooltip();
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [ring, setRing] = useState<string | null>(null);
  const anchors = useRef(new Map<string, HTMLElement | SVGElement>());
  const wrapRef = useRef<HTMLDivElement>(null);

  const refFor = (abbr: string): DatumRef => (link ? link(abbr) : viewRef(abbr, viewOffice, viewYear));

  const emptyKind = (abbr: string, v: MapValue): "none" | "pending" => {
    if (v.pending || v.leader) return "pending";
    if (v.noRace) return "none";
    return liveView && up2026(abbr, raceOffice) ? "pending" : "none";
  };

  const paintFor = (abbr: string, v: MapValue): Fill => {
    if (v.status === "runoff") return { fill: `url(#${pat}-runoff)`, kind: "runoff" };
    const empty = (): Fill => {
      const k = emptyKind(abbr, v);
      return { fill: `url(#${pat}-${k})`, kind: k };
    };
    const nonMajor = (v.byWinner || (v.party != null && v.party !== "D" && v.party !== "R")) && v.status != null;
    if (paint === "projection" || nonMajor) {
      if (!v.status) return empty();
      const p = v.party ?? (v.margin == null ? null : v.margin < 0 ? "D" : "R");
      if (!p) return empty();
      if (p === "D" || p === "R") return { fill: `var(--mt-${p}-${v.status === "called" ? 3 : 1})`, kind: "value" };
      return { fill: p === "I" ? "var(--I)" : "var(--O)", opacity: v.status === "called" ? 1 : 0.45, kind: p === "I" ? "ind" : "oth" };
    }
    if (v.margin == null) return empty();
    return { fill: marginFill(v.margin), kind: "value" };
  };

  const describe = (v: MapValue, kind: Kind): string => {
    const bits: string[] = [];
    if (kind === "none") bits.push("no race");
    else if (kind === "pending" && !v.leader) bits.push("no count yet");
    if (v.status === "runoff") bits.push(STATUS_TEXT.runoff);
    else if (v.leader) bits.push(`${leaderLabel(v, paint).toLowerCase()} ${leaderText(v)}${v.status === "leading" ? ", not called" : ""}`);
    if (v.margin != null) bits.push(`${paint === "projection" ? "lead" : "margin"} ${rdMargin(v.margin)}`);
    if (v.total != null) bits.push(`${fmtInt(v.total)} votes`);
    if (v.sub) bits.push(v.sub);
    return bits.length ? `${bits.join("; ")}.` : "";
  };

  const tipContent = (s: Shape, v: MapValue, kind: Kind): ReactNode => (
    <>
      <div className="t-head">{stateName[s.abbr] ?? s.name}</div>
      {kind === "none" ? <div className="muted small">No race</div> : null}
      {kind === "pending" && !v.leader ? <div className="muted small">No count yet</div> : null}
      {v.status === "runoff" ? <TipRow label="Status" value="Runoff" /> : null}
      {v.leader && v.status !== "runoff" ? <TipRow label={leaderLabel(v, paint)} value={leaderText(v)} /> : null}
      {v.status === "leading" ? <div className="muted small">Not called</div> : null}
      {v.margin != null ? <TipRow label={paint === "projection" ? "Lead" : "Margin"} value={rdMargin(v.margin)} /> : null}
      {v.total != null ? <TipRow label="Votes" value={fmtInt(v.total)} /> : null}
      {v.sub ? <div className="muted small">{v.sub}</div> : null}
      <div className="mt-tip-hint">Select to open {stateName[s.abbr] ?? s.name}</div>
    </>
  );

  const cells = states.map((s) => {
    const v = value(s.abbr);
    const f = paintFor(s.abbr, v);
    return { s, v, f };
  });
  const kinds = new Set(cells.map((c) => c.f.kind));
  const cellBy = new Map(cells.map((c) => [c.s.abbr, c]));

  const current = active && BY_ABBR.has(active) ? active : selected && BY_ABBR.has(selected) ? selected : ORDER[0];

  const activate = (abbr: string) => navigate(hrefFor(refFor(abbr)));

  const moveTo = (abbr: string | null | undefined) => {
    if (!abbr) return;
    setActive(abbr);
    anchors.current.get(abbr)?.focus();
  };

  const onKey = (abbr: string) => (e: KeyboardEvent<Element>) => {
    const i = ORDER.indexOf(abbr);
    const s = BY_ABBR.get(abbr)!;
    switch (e.key) {
      case "ArrowRight":
        moveTo(ORDER[(i + 1) % ORDER.length]);
        break;
      case "ArrowLeft":
        moveTo(ORDER[(i - 1 + ORDER.length) % ORDER.length]);
        break;
      case "ArrowDown":
        moveTo(vertical(s, 1));
        break;
      case "ArrowUp":
        moveTo(vertical(s, -1));
        break;
      case "Home":
        moveTo(ORDER[0]);
        break;
      case "End":
        moveTo(ORDER[ORDER.length - 1]);
        break;
      case "Enter":
        activate(abbr);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const onClick = (abbr: string) => (e: MouseEvent<Element>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    activate(abbr);
  };

  const onFocus = (abbr: string) => (e: FocusEvent<Element>) => {
    setActive(abbr);
    let keyboard = true;
    try {
      keyboard = e.currentTarget.matches(":focus-visible");
    } catch {
      /* old browsers: treat as keyboard */
    }
    if (!keyboard) return;
    setRing(abbr);
    const c = cellBy.get(abbr)!;
    const path = e.currentTarget.querySelector("path") ?? e.currentTarget;
    show(centreOf(path), tipContent(c.s, c.v, c.f.kind));
  };

  const onBlur = () => {
    setRing(null);
    hide();
  };

  const skip = () => {
    const target = document.getElementById(skipTo);
    if (target) {
      if (!target.hasAttribute("tabindex") && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) target.setAttribute("tabindex", "-1");
      target.focus();
      return;
    }
    // Fallback: the first focusable element after the map.
    const wrap = wrapRef.current;
    if (!wrap) return;
    const all = Array.from(document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex="0"]'));
    const next = all.find((el) => !wrap.contains(el) && wrap.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    next?.focus();
  };

  const overlay = (abbr: string | null, cls: string) => {
    const s = abbr ? BY_ABBR.get(abbr) : null;
    return s ? <path key={`${cls}-${abbr}`} d={s.d} className={cls} aria-hidden="true" /> : null;
  };

  const picked = selected ? BY_ABBR.get(selected) : undefined;
  const legendItem = (key: string, swatch: string, label: string) => (
    <li key={key} className="mt-legend-item">
      <span className={`mt-sw ${swatch}`} aria-hidden="true" />
      {label}
    </li>
  );
  const swatchStyle = (bg: string, opacity?: number) => (
    <span className="mt-sw" aria-hidden="true" style={{ background: bg, opacity }} />
  );

  return (
    <div className="mt-map-wrap" ref={wrapRef}>
      <button type="button" className="mt-skip" onClick={skip}>
        Skip map
      </button>
      <svg className="mt-map" viewBox="0 0 960 600" role="group" aria-labelledby={capId} aria-describedby={tipKey}>
        <defs>
          <pattern id={`${pat}-none`} patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(45)">
            <rect width="9" height="9" className="mt-pat-none-bg" />
            <line x1="0" y1="0" x2="0" y2="9" className="mt-pat-line" />
          </pattern>
          <pattern id={`${pat}-pending`} patternUnits="userSpaceOnUse" width="8" height="8">
            <rect width="8" height="8" className="mt-pat-pending-bg" />
            <circle cx="4" cy="4" r="1.3" className="mt-pat-dot" />
          </pattern>
          <pattern id={`${pat}-runoff`} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)">
            <rect width="7" height="7" className="mt-pat-runoff-bg" />
            <line x1="0" y1="0" x2="0" y2="7" className="mt-pat-runoff-line" />
            <line x1="0" y1="0" x2="7" y2="0" className="mt-pat-runoff-line" />
          </pattern>
        </defs>
        {cells.map(({ s, v, f }) => (
          <a
            key={s.abbr}
            href={hrefFor(refFor(s.abbr))}
            ref={(el) => {
              if (el) anchors.current.set(s.abbr, el);
              else anchors.current.delete(s.abbr);
            }}
            tabIndex={s.abbr === current ? 0 : -1}
            aria-label={stateName[s.abbr] ?? s.name}
            aria-describedby={`${pat}-d-${s.abbr}`}
            aria-current={s.abbr === selected ? "true" : undefined}
            className="mt-state"
            onClick={onClick(s.abbr)}
            onKeyDown={onKey(s.abbr)}
            onFocus={onFocus(s.abbr)}
            onBlur={onBlur}
            onPointerEnter={() => setHover(s.abbr)}
            onPointerMove={(e: PointerEvent) => show(e, tipContent(s, v, f.kind))}
            onPointerLeave={() => {
              setHover(null);
              hide();
            }}
          >
            <path d={s.d} fill={f.fill} fillOpacity={f.opacity} className={`mt-shape k-${f.kind}`} />
          </a>
        ))}
        {/* Rings drawn last, so no neighbouring state paints over them. */}
        <g className="mt-rings" aria-hidden="true">
          {overlay(picked?.abbr ?? null, "mt-ring-picked")}
          {hover && hover !== ring ? overlay(hover, "mt-ring-hover") : null}
          {overlay(ring, "mt-ring-outer")}
          {overlay(ring, "mt-ring-inner")}
        </g>
        {picked ? (
          <text x={picked.x} y={picked.y + 4} className="mt-label" aria-hidden="true">
            {picked.abbr}
          </text>
        ) : null}
      </svg>
      <div className="sr-only">
        <p id={tipKey}>Arrow keys move between states; Enter opens the state.</p>
        {cells.map(({ s, v, f }) => (
          <span key={s.abbr} id={`${pat}-d-${s.abbr}`}>
            {describe(v, f.kind)}
          </span>
        ))}
      </div>
      {paint === "projection" ? (
        <ul className="mt-legend" aria-label="Map key">
          <li className="mt-legend-item">{swatchStyle("var(--mt-D-3)")}Dem called</li>
          <li className="mt-legend-item">{swatchStyle("var(--mt-D-1)")}Dem leading</li>
          <li className="mt-legend-item">{swatchStyle("var(--mt-R-1)")}Rep leading</li>
          <li className="mt-legend-item">{swatchStyle("var(--mt-R-3)")}Rep called</li>
          {kinds.has("ind") ? <li className="mt-legend-item">{swatchStyle("var(--I)")}Independent</li> : null}
          {kinds.has("oth") ? <li className="mt-legend-item">{swatchStyle("var(--O)")}Other party</li> : null}
          {kinds.has("runoff") ? legendItem("runoff", "mt-sw-runoff", "Runoff") : null}
          {kinds.has("pending") ? legendItem("pending", "mt-sw-pending", "No count yet") : null}
          {kinds.has("none") ? legendItem("none", "mt-sw-none", "No race") : null}
        </ul>
      ) : (
        <ul className="mt-legend" aria-label="Map key">
          <li className="mt-legend-item mt-ramp-item">
            <span className="mt-ramp-end">Dem</span>
            <span className="mt-ramp-box" role="img" aria-label="Margin in points: 28 or more, 16 to 28, 8 to 16, 2 to 8, under 2 (gray), then the same for Republicans">
              <span className="mt-ramp" aria-hidden="true">
                {["D-4", "D-3", "D-2", "D-1", "mid", "R-1", "R-2", "R-3", "R-4"].map((k) => (
                  <span key={k} style={{ background: `var(--mt-${k})` }} />
                ))}
              </span>
              <span className="mt-ticks" aria-hidden="true">
                {["28", "16", "8", "2", "2", "8", "16", "28", ""].map((t, i) => (
                  <span key={i}>{t}</span>
                ))}
              </span>
            </span>
            <span className="mt-ramp-end">Rep</span>
          </li>
          {kinds.has("ind") ? <li className="mt-legend-item">{swatchStyle("var(--I)")}Independent</li> : null}
          {kinds.has("oth") ? <li className="mt-legend-item">{swatchStyle("var(--O)")}Other party</li> : null}
          {kinds.has("runoff") ? legendItem("runoff", "mt-sw-runoff", "Runoff") : null}
          {kinds.has("pending") ? legendItem("pending", "mt-sw-pending", "No count yet") : null}
          {kinds.has("none") ? legendItem("none", "mt-sw-none", raceOffice === "legislature" ? "No race or no data" : "No race") : null}
        </ul>
      )}
      <p id={capId} className="mt-caption">
        {caption}
      </p>
      <Tooltip tip={tip} />
    </div>
  );
}
