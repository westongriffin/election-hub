import { useCallback, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import shapes from "../../data/state-paths.json";
import type { Override, UnitProjection } from "../../lib/forecast/types";
import { TipRow, Tooltip } from "../Tooltip";
import { ratingFill, strongFill, unitFill, unitSwatch } from "./colors";
import { RatingPicker, type PickerAnchor } from "./RatingPicker";
import { MODEL_LABEL, RATINGS, isLockPick, marginText, pickText, sourceText, unitFacts, useMediaQuery, winText, type Sides } from "./shared";

type Shape = { abbr: string; name: string; d: string; x: number; y: number };
const states = shapes as Shape[];

/** Bounding boxes from the path coordinates (M/L/Z only), to decide which states get an on-map label. */
const BOX: Record<string, { w: number; h: number }> = Object.fromEntries(
  states.map((s) => {
    const nums = (s.d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      x0 = Math.min(x0, nums[i]);
      x1 = Math.max(x1, nums[i]);
      y0 = Math.min(y0, nums[i + 1]);
      y1 = Math.max(y1, nums[i + 1]);
    }
    return [s.abbr, { w: x1 - x0, h: y1 - y0 }];
  }),
);

/** Small eastern states get a clickable callout box in the Atlantic. */
const CALLOUTS = ["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"];
const DISTRICTS = ["ME-1", "ME-2", "NE-1", "NE-2", "NE-3"];
const BOX_X = 908;
const BOX_W = 46;
const BOX_H = 20;
const CALLOUT_Y0 = 190;
const STEP = 24;
const DIST_Y0 = 438;
/** Below this width the callouts and district tiles become HTML buttons under the map (44 x 32 px or more). */
const NARROW = "(max-width: 600px)";
/** At or below this width the colour picker is a bottom sheet instead of a popover. */
const SHEET = "(max-width: 520px)";

type Props = {
  units: Record<string, UnitProjection>;
  sides: Sides;
  /** Set a unit's pick (a rating colour), or clear it with undefined. */
  onSet: (code: string, o: Override | undefined) => void;
};

type Open = { code: string; anchor: PickerAnchor; n: number } | null;

/** Anchor for an element opened from the keyboard: its centre. */
function centreOf(el: HTMLElement | SVGElement): PickerAnchor {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
}

type Hover = { code: string; x: number; y: number } | null;

type Handlers = {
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

export function ForecastMap({ units, sides, onSet }: Props) {
  const [hover, setHover] = useState<Hover>(null);
  const [open, setOpen] = useState<Open>(null);
  const narrow = useMediaQuery(NARROW);
  const sheet = useMediaQuery(SHEET);
  const hatchId = `fc-hatch-${useId().replace(/:/g, "")}`;

  const seq = useRef(0);
  const show = useCallback((code: string, anchor: PickerAnchor) => {
    setHover(null);
    setOpen({ code, anchor, n: ++seq.current });
  }, []);
  /** A click opens the picker at the pointer; a keyboard "click" (detail 0) at the element's centre. */
  const openFromClick = useCallback(
    (code: string, e: MouseEvent<Element>) => {
      const el = e.currentTarget as HTMLElement | SVGElement;
      show(code, e.detail === 0 ? centreOf(el) : { x: e.clientX, y: e.clientY, el });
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

  const handlers = (code: string): Handlers => ({
    tabIndex: 0,
    role: "button",
    "aria-label": units[code] ? unitFacts(units[code], sides) : code,
    "aria-haspopup": "dialog",
    "aria-expanded": open?.code === code,
    onClick: (e: MouseEvent<Element>) => openFromClick(code, e),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show(code, centreOf(e.currentTarget as HTMLElement | SVGElement));
      }
    },
    onPointerMove: (e: { clientX: number; clientY: number }) => {
      if (!open) setHover({ code, x: e.clientX, y: e.clientY });
    },
    onPointerLeave: () => setHover(null),
    onFocus: (e: { currentTarget: Element }) => {
      if (open) return;
      const r = e.currentTarget.getBoundingClientRect();
      setHover({ code, x: r.left + r.width / 2, y: r.top + r.height / 2 });
    },
    onBlur: () => setHover(null),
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
      <div className="muted small">{narrow ? "Tap to choose a colour" : "Click to choose a colour"}</div>
    </>
  ) : null;

  const textClass = (u: UnitProjection | undefined) => (u && strongFill(u) ? "fc-on-strong" : undefined);

  return (
    <div className="map-wrap fc-map-wrap">
      <svg className="us-map fc-map" viewBox="0 0 960 600" role="group" aria-label="Editable electoral map. Each state is a button that opens a dialog with a list of rating colours.">
        <defs>
          <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2.6" height="7" fill="var(--fc-hatch)" />
          </pattern>
        </defs>
        {states.map((s) => {
          const u = units[s.abbr];
          if (!u) return null;
          return (
            <g key={s.abbr}>
              <path d={s.d} fill={unitFill(u)} className={hover?.code === s.abbr || open?.code === s.abbr ? "picked" : undefined} {...handlers(s.abbr)} />
              {u.override ? <path d={s.d} fill={`url(#${hatchId})`} className="fc-hatch-overlay" aria-hidden="true" /> : null}
            </g>
          );
        })}
        {states.map((s) => {
          if (CALLOUTS.includes(s.abbr)) return null;
          const b = BOX[s.abbr];
          const u = units[s.abbr];
          if (!b || !u || b.w < 24 || b.h < 18) return null;
          const big = b.w >= 40 && b.h >= 34;
          return (
            <text key={s.abbr} x={s.x} y={s.y + (big ? -1 : 4)} className={textClass(u)}>
              {s.abbr}
              {big ? (
                <tspan x={s.x} dy={12} className="fc-map-ev">
                  {u.ev}
                </tspan>
              ) : null}
            </text>
          );
        })}
        {narrow ? null : (
          <>
            {CALLOUTS.map((code, i) => (
              <Tile key={code} label={`${code} ${units[code]?.ev ?? ""}`} y={CALLOUT_Y0 + i * STEP} u={units[code]} hatchId={hatchId} props={handlers(code)} textClass={textClass(units[code])} hover={hover?.code === code || open?.code === code} />
            ))}
            <text x={BOX_X + BOX_W / 2} y={DIST_Y0 - 8} className="fc-map-note">
              Districts
            </text>
            {DISTRICTS.map((code, i) => (
              <Tile key={code} label={code} y={DIST_Y0 + i * STEP} u={units[code]} hatchId={hatchId} props={handlers(code)} textClass={textClass(units[code])} hover={hover?.code === code || open?.code === code} />
            ))}
          </>
        )}
      </svg>
      {narrow ? (
        <div className="fc-tapgrid">
          <TapGroup title="Small states" codes={CALLOUTS} label={(c) => `${c} ${units[c]?.ev ?? ""}`} units={units} sides={sides} openCode={open?.code ?? null} onOpen={openFromClick} />
          <TapGroup title="Maine and Nebraska districts" codes={DISTRICTS} label={(c) => c} units={units} sides={sides} openCode={open?.code ?? null} onOpen={openFromClick} />
        </div>
      ) : null}
      <div className="map-legend fc-legend" aria-hidden="true">
        {RATINGS.map((r) => (
          <span key={r} className="fc-legend-item">
            <span className="fc-swatch" style={{ background: ratingFill(r) }} />
            {r}
          </span>
        ))}
        <span className="fc-legend-item">
          <span className="fc-swatch hatch" style={{ background: "var(--D-3)" }} />
          <span className="fc-swatch hatch" style={{ background: "var(--mid)" }} />
          <span className="fc-swatch hatch" style={{ background: "var(--R-3)" }} />
          Your picks (hatched)
        </span>
      </div>
      <p className="muted small fc-map-hint">
        <strong>{narrow ? "Tap" : "Click"} a state to colour it</strong> Safe, Likely or Lean {sides.D.short}, Tossup, or Lean, Likely or Safe {sides.R.short}; "Use model" clears
        your pick. Maine and Nebraska also award one vote per district ({narrow ? "buttons above" : "tiles at right"}).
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
  label: string;
  y: number;
  u: UnitProjection | undefined;
  hatchId: string;
  props: Handlers;
  textClass: string | undefined;
  hover: boolean;
};

function Tile({ label, y, u, hatchId, props, textClass, hover }: TileProps) {
  if (!u) return null;
  return (
    <g className={`fc-tile${hover ? " picked" : ""}`} {...props}>
      <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={unitFill(u)} />
      {u.override ? <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={`url(#${hatchId})`} pointerEvents="none" /> : null}
      <text x={BOX_X + BOX_W / 2} y={y + 14} className={textClass}>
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

/** Phone-sized buttons for units too small to tap on the map: same colours and hatch, same colour picker. */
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
              className={`fc-tap${strongFill(u) ? " strong" : ""}${u.override ? " hatch" : ""}`}
              style={unitSwatch(u)}
              aria-label={unitFacts(u, sides)}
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
