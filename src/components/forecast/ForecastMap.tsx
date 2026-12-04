import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Override, UnitProjection } from "../../lib/forecast/types";
import { BOX_H, BOX_W, BOX_X, CALLOUTS, DISTRICTS, DIST_Y0, STATES, tileY } from "../../lib/f2028-main/geometry";
import { useWidth } from "../../lib/useWidth";
import { LABEL_AT, WIDE_MAP_PX, mapLabel, tileFont } from "./mapLabels";
import { TipRow, Tooltip } from "../Tooltip";
import { ratingFill, shownRating, unitFill, unitSwatch, unitText } from "./colors";
import { DrillLink } from "../DrillLink";
import { ratingParam } from "../../lib/f2028-main/evSegments";
import { withParams } from "../../lib/f2028-main/forecastData";
import { RatingPicker, type PickerAnchor } from "./RatingPicker";
import { MODEL_LABEL, RATINGS, isLockPick, marginText, pickText, sourceText, unitFacts, useMediaQuery, winText, type Sides } from "./shared";

/** Below this width, or on touch screens below tablet-landscape width, the callouts and district tiles become HTML buttons
 * under the map (40 px or taller), and the map labels switch to large type on the big states only. */
const NARROW = "(max-width: 600px), (pointer: coarse) and (max-width: 900px)";
/** At or below this width the rating picker is a bottom sheet instead of a popover. */
const SHEET = "(max-width: 520px)";

type Props = {
  units: Record<string, UnitProjection>;
  sides: Sides;
  /** Set a unit's pick (a rating), or clear it with undefined. */
  onSet: (code: string, o: Override | undefined) => void;
  /** The scenario query (without "?"): when given, each legend entry links to the states with that rating. */
  q?: string;
};

type Open = { code: string; anchor: PickerAnchor; n: number } | null;
type Hover = { code: string; x: number; y: number } | null;
type Mark = { code: string; name: string; x: number; y: number };

/** Props of one focusable mark (state shape or tile). */
type MarkProps = {
  ref: (el: SVGElement | null) => void;
  tabIndex: number;
  role: string;
  "aria-label": string;
  "aria-haspopup": "dialog";
  "aria-expanded": boolean;
  onClick: (e: MouseEvent<Element>) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onPointerMove: (e: { clientX: number; clientY: number }) => void;
  onPointerLeave: () => void;
  onFocus: (e: { currentTarget: Element }) => void;
  onBlur: () => void;
};

/** Anchor for an element opened from the keyboard: its center. */
function centerOf(el: HTMLElement | SVGElement): PickerAnchor {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
}

/**
 * The nearest mark from `from` in an arrow direction: candidates must lie in that half-plane; distance along the
 * direction counts once and the sideways offset twice, so Right from Ohio goes to Pennsylvania, not to Michigan.
 */
function nearest(from: Mark, marks: Mark[], dir: "left" | "right" | "up" | "down"): Mark | null {
  let best: Mark | null = null;
  let score = Infinity;
  for (const m of marks) {
    if (m.code === from.code) continue;
    const dx = m.x - from.x;
    const dy = m.y - from.y;
    const along = dir === "right" ? dx : dir === "left" ? -dx : dir === "down" ? dy : -dy;
    const side = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    if (along <= 2) continue;
    const s = along + side * 2;
    if (s < score) {
      score = s;
      best = m;
    }
  }
  return best;
}

/**
 * The editable electoral map. Clicking (or Enter on) a state opens the rating picker, which also links to the state's
 * page; the projection table under the map links every state too. The map is one tab stop: arrow keys move to the
 * nearest state in that direction, Home and End to the first and last state by name, and typing a letter jumps to the
 * next state starting with it.
 */
export function ForecastMap({ units, sides, onSet, q }: Props) {
  const [hover, setHover] = useState<Hover>(null);
  const [open, setOpen] = useState<Open>(null);
  const [ring, setRing] = useState<string | null>(null);
  const [wrapRef, wrapW] = useWidth<HTMLDivElement>(960);
  const scale = wrapW / 960;
  const narrow = useMediaQuery(NARROW) || wrapW < WIDE_MAP_PX;
  const sheet = useMediaQuery(SHEET);
  const uid = useId().replace(/:/g, "");
  const hatchId = `fc-hatch-${uid}`;
  const helpId = `fc-map-help-${uid}`;
  const els = useRef(new Map<string, SVGElement>());

  // Focus order and positions. Wide: every state shape except the nine small eastern states (their tiles stand in for
  // them) plus the tiles. Narrow: the shapes only; the small states and districts are buttons under the map.
  const marks = useMemo<Mark[]>(() => {
    const out: Mark[] = [];
    for (const s of STATES) {
      if (!units[s.abbr] || CALLOUTS.includes(s.abbr)) continue;
      out.push({ code: s.abbr, name: units[s.abbr].name, x: s.x, y: s.y });
    }
    if (!narrow) {
      for (const code of [...CALLOUTS, ...DISTRICTS]) {
        const y = tileY(code);
        if (units[code] && y != null) out.push({ code, name: units[code].name, x: BOX_X + BOX_W / 2, y: y + BOX_H / 2 });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  }, [units, narrow]);
  /** Electoral votes per shown rating (picks count under the picked rating), for the legend links. */
  const evByRating = useMemo(() => {
    const out: Partial<Record<string, number>> = {};
    for (const u of Object.values(units)) out[shownRating(u)] = (out[shownRating(u)] ?? 0) + u.ev;
    return out;
  }, [units]);
  const [active, setActive] = useState<string>("");
  const activeCode = marks.some((m) => m.code === active) ? active : (marks[0]?.code ?? "");

  const seq = useRef(0);
  const show = useCallback((code: string, anchor: PickerAnchor) => {
    setHover(null);
    setOpen({ code, anchor, n: ++seq.current });
  }, []);
  /** A click opens the picker at the pointer; a keyboard "click" (detail 0) at the element's center. */
  const openFromClick = useCallback(
    (code: string, e: MouseEvent<Element>) => {
      const el = e.currentTarget as HTMLElement | SVGElement;
      show(code, e.detail === 0 ? centerOf(el) : { x: e.clientX, y: e.clientY, el });
    },
    [show],
  );
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(null);
      if (open && refocus) open.anchor.el.focus({ preventScroll: true });
    },
    [open],
  );

  const focusMark = (code: string) => {
    setActive(code);
    els.current.get(code)?.focus({ preventScroll: false });
  };

  const onKey = (code: string, e: KeyboardEvent) => {
    const i = marks.findIndex((m) => m.code === code);
    const here = marks[i];
    const dirs: Record<string, "left" | "right" | "up" | "down"> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      show(code, centerOf(e.currentTarget as HTMLElement | SVGElement));
    } else if (dirs[e.key] && here) {
      e.preventDefault();
      const next = nearest(here, marks, dirs[e.key]);
      if (next) focusMark(next.code);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const m = e.key === "Home" ? marks[0] : marks[marks.length - 1];
      if (m) focusMark(m.code);
    } else if (/^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase();
      for (let j = 1; j <= marks.length; j++) {
        const m = marks[(i + j) % marks.length];
        if (m.name.toLowerCase().startsWith(k)) {
          e.preventDefault();
          focusMark(m.code);
          break;
        }
      }
    }
  };

  /** Props for one focusable mark (state shape or tile). */
  const markProps = (code: string): MarkProps => ({
    ref: (el: SVGElement | null) => {
      if (el) els.current.set(code, el);
      else els.current.delete(code);
    },
    tabIndex: code === activeCode ? 0 : -1,
    role: "button",
    "aria-label": units[code] ? `${unitFacts(units[code], sides)} Press Enter to choose a rating.` : code,
    "aria-haspopup": "dialog",
    "aria-expanded": open?.code === code,
    onClick: (e: MouseEvent<Element>) => openFromClick(code, e),
    onKeyDown: (e: KeyboardEvent) => onKey(code, e),
    onPointerMove: (e: { clientX: number; clientY: number }) => {
      if (!open) setHover({ code, x: e.clientX, y: e.clientY });
    },
    onPointerLeave: () => setHover(null),
    onFocus: (e: { currentTarget: Element }) => {
      setActive(code);
      if (e.currentTarget.matches(":focus-visible")) setRing(code);
      if (open) return;
      const r = e.currentTarget.getBoundingClientRect();
      setHover({ code, x: r.left + r.width / 2, y: r.top + r.height / 2 });
    },
    onBlur: () => {
      setHover(null);
      setRing((c) => (c === code ? null : c));
    },
  });
  /** Pointer-only props for the small-state shapes the tiles or buttons stand in for. */
  const pointerOnly = (code: string) => ({
    "aria-hidden": true,
    onClick: (e: MouseEvent<Element>) => openFromClick(code, e),
    onPointerMove: (e: { clientX: number; clientY: number }) => {
      if (!open) setHover({ code, x: e.clientX, y: e.clientY });
    },
    onPointerLeave: () => setHover(null),
  });

  const hu = hover ? units[hover.code] : undefined;
  const pick = hu ? pickText(hu, sides) : null;
  const tipContent: ReactNode = hu ? (
    <>
      <div className="t-head">
        {hu.name} · {hu.ev} EV
      </div>
      {pick ? <TipRow label="Rating" value={pick} /> : <TipRow label="Rating" value={hu.rating} />}
      <TipRow label={hu.override ? MODEL_LABEL : "Margin"} value={marginText(hu.margin, sides)} />
      {isLockPick(hu.override) ? null : <TipRow label="Chance" value={winText(hu, sides)} />}
      <TipRow label="Source" value={sourceText(hu)} />
      <div className="muted small">{narrow ? "Tap" : "Click"} to choose a rating or open the state's page</div>
    </>
  ) : null;

  const ringShape = ring ? STATES.find((s) => s.abbr === ring && !CALLOUTS.includes(s.abbr)) : undefined;
  const ringTile = ring && !ringShape ? tileY(ring) : null;

  return (
    <div className="map-wrap fc-map-wrap" ref={wrapRef}>
      <p id={helpId} className="sr-only">
        Editable electoral map, one stop in the tab order. Arrow keys move to the nearest state in that direction, Home and End go to the first and last
        state by name, and typing a letter jumps to the next state starting with it. Enter opens the rating dialog, which also links to the state's page.
        The table after the scenario controls lists every state with a link.
      </p>
      <svg className={`us-map fc-map${narrow ? " fcm-narrow" : ""}`} viewBox="0 0 960 600" role="group" aria-label="Electoral map" aria-describedby={helpId}>
        <defs>
          <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2.6" height="7" fill="var(--fc-hatch)" />
          </pattern>
        </defs>
        {STATES.map((s) => {
          const u = units[s.abbr];
          if (!u) return null;
          const small = CALLOUTS.includes(s.abbr);
          const cls = hover?.code === s.abbr || open?.code === s.abbr ? "picked" : undefined;
          return (
            <g key={s.abbr}>
              {small ? <path d={s.d} fill={unitFill(u)} className={cls} {...pointerOnly(s.abbr)} /> : <path d={s.d} fill={unitFill(u)} className={cls} {...markProps(s.abbr)} />}
              {u.override ? <path d={s.d} fill={`url(#${hatchId})`} className="fc-hatch-overlay" aria-hidden="true" /> : null}
            </g>
          );
        })}
        <g aria-hidden="true">
          {STATES.map((s) => {
            const u = units[s.abbr];
            const l = mapLabel(s.abbr, scale);
            if (!u || !l) return null;
            const at = LABEL_AT[s.abbr] ?? s;
            const style = { fill: unitText(u), fontSize: l.fontSize };
            return l.showEv ? (
              <text key={s.abbr} x={at.x} y={at.y - 1} style={style}>
                {s.abbr}
                <tspan x={at.x} dy={l.evSize * 1.15} className="fc-map-ev" style={{ fontSize: l.evSize }}>
                  {u.ev}
                </tspan>
              </text>
            ) : (
              <text key={s.abbr} x={at.x} y={at.y + l.fontSize * 0.35} style={style}>
                {s.abbr}
              </text>
            );
          })}
        </g>
        {narrow ? null : (
          <>
            {CALLOUTS.map((code) => (
              <Tile key={code} code={code} label={`${code} ${units[code]?.ev ?? ""}`} u={units[code]} hatchId={hatchId} props={markProps(code)} hover={hover?.code === code || open?.code === code} fontSize={tileFont(scale)} />
            ))}
            <text x={BOX_X + BOX_W / 2} y={DIST_Y0 - 8} className="fc-map-note" aria-hidden="true" style={{ fontSize: tileFont(scale) }}>
              Districts
            </text>
            {DISTRICTS.map((code) => (
              <Tile key={code} code={code} label={code} u={units[code]} hatchId={hatchId} props={markProps(code)} hover={hover?.code === code || open?.code === code} fontSize={tileFont(scale)} />
            ))}
          </>
        )}
        {/* Keyboard focus ring, drawn last so no neighbor paints over it: a wide page-colored halo under an ink line. */}
        {ringShape ? (
          <g className="fcm-ring" aria-hidden="true">
            <path d={ringShape.d} className="fcm-ring-outer" />
            <path d={ringShape.d} className="fcm-ring-inner" />
          </g>
        ) : ringTile != null ? (
          <g className="fcm-ring" aria-hidden="true">
            <rect x={BOX_X - 1} y={ringTile - 1} width={BOX_W + 2} height={BOX_H + 2} rx={5} className="fcm-ring-outer" />
            <rect x={BOX_X - 1} y={ringTile - 1} width={BOX_W + 2} height={BOX_H + 2} rx={5} className="fcm-ring-inner" />
          </g>
        ) : null}
      </svg>
      {narrow ? (
        <div className="fc-tapgrid">
          <TapGroup title="Small states" codes={CALLOUTS} label={(c) => `${c} ${units[c]?.ev ?? ""}`} units={units} sides={sides} openCode={open?.code ?? null} onOpen={openFromClick} />
          <TapGroup title="Maine and Nebraska districts" codes={DISTRICTS} label={(c) => c} units={units} sides={sides} openCode={open?.code ?? null} onOpen={openFromClick} />
        </div>
      ) : null}
      <ul className="map-legend fc-legend fcm-legend" aria-label="Legend">
        {RATINGS.map((r) => {
          const ev = evByRating[r] ?? 0;
          return (
            <li key={r} className="fc-legend-item">
              <span className="fc-swatch" style={{ background: ratingFill(r) }} aria-hidden="true" />
              {q === undefined ? (
                r
              ) : (
                <DrillLink to={{ kind: "f2028", sub: "ev", q: withParams(q, { rating: ratingParam(r), side: null }) }} aria-label={`${r}: ${ev} electoral votes. Open these states`}>
                  {r} <span className="tabular fcm-legend-ev">{ev}</span>
                </DrillLink>
              )}
            </li>
          );
        })}
        <li className="fc-legend-item">
          <span className="fc-swatch hatch" style={{ background: "var(--D-3)" }} aria-hidden="true" />
          <span className="fc-swatch hatch" style={{ background: "var(--mid)" }} aria-hidden="true" />
          <span className="fc-swatch hatch" style={{ background: "var(--R-3)" }} aria-hidden="true" />
          Your picks (hatched)
        </li>
      </ul>
      <p className="muted small fc-map-hint">
        <strong>{narrow ? "Tap" : "Click"} a state to give it a rating</strong>: Safe, Likely or Lean D ({sides.D.short}), Tossup, or Lean, Likely or Safe R (
        {sides.R.short}). "Use model" clears your pick, and the dialog links to the state's page. Maine and Nebraska also award one vote per district (
        {narrow ? "buttons above" : "tiles at right"}).
      </p>
      <Tooltip tip={hover && tipContent && !open ? { x: hover.x, y: hover.y, content: tipContent } : null} />
      {open && units[open.code] ? (
        <RatingPicker
          key={open.n}
          u={units[open.code]}
          sides={sides}
          anchor={open.anchor}
          sheet={sheet}
          onPick={(o) => {
            onSet(open.code, o);
            close(true);
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

type TileProps = {
  code: string;
  label: string;
  u: UnitProjection | undefined;
  hatchId: string;
  props: MarkProps;
  hover: boolean;
  /** Type size in viewBox units (tileFont: at least 10.5 px rendered). */
  fontSize: number;
};

function Tile({ code, label, u, hatchId, props, hover, fontSize }: TileProps) {
  if (!u) return null;
  const y = tileY(code) ?? 0;
  return (
    <g className={`fc-tile${hover ? " picked" : ""}`} {...props}>
      <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={unitFill(u)} />
      {u.override ? <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={`url(#${hatchId})`} pointerEvents="none" /> : null}
      <text x={BOX_X + BOX_W / 2} y={y + BOX_H / 2 + fontSize * 0.36} style={{ fill: unitText(u), fontSize }}>
        {label}
      </text>
    </g>
  );
}

type TapGroupProps = {
  title: string;
  codes: string[];
  label: (code: string) => string;
  units: Record<string, UnitProjection>;
  sides: Sides;
  openCode: string | null;
  onOpen: (code: string, e: MouseEvent<Element>) => void;
};

/** Phone-sized buttons for units too small to tap on the map: same colors and hatch, same rating picker. */
function TapGroup({ title, codes, label, units, sides, openCode, onOpen }: TapGroupProps) {
  return (
    <div className="fc-tapgroup" role="group" aria-label={title}>
      <div className="fc-tapgroup-title">{title}</div>
      <div className="fc-tapgroup-grid">
        {codes.map((code) => {
          const u = units[code];
          if (!u) return null;
          return (
            <button
              key={code}
              type="button"
              className={`fc-tap${u.override ? " hatch" : ""}`}
              style={unitSwatch(u)}
              aria-label={`${unitFacts(u, sides)} Choose a rating.`}
              aria-haspopup="dialog"
              aria-expanded={openCode === code}
              onClick={(e) => onOpen(code, e)}
            >
              {label(code)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
