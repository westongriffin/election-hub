import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { pathBox } from "../../lib/f2028-main/geometry";
import shapes from "../../data/state-paths.json";
import { fmtMargin } from "../../lib/format";
import { stateLabel } from "../../lib/links";
import type { DbChamber, Pick, SeatProjection } from "../../lib/downballot/model";
import { TipRow, Tooltip } from "../Tooltip";
import { SeatPicker } from "./SeatPicker";
import { TOUCH_QUERY, SHEET_QUERY, centerOf, chanceText, incumbentText, onFillClass, pickLabel, ratingFill, seatFacts, seatLongName, useMediaQuery, type PickerAnchor } from "./shared";

// The Senate and governor maps: the state shapes of the past-elections map (src/data/state-paths.json), only the
// states with a seat up are interactive. One tab stop for the whole map (roving focus: arrow keys move through the
// seats in alphabetical order of state name, Home and End jump), so keyboard users are not walked across 50 shapes.

type Shape = { abbr: string; name: string; d: string; x: number; y: number };
const states = shapes as Shape[];

const BOX: Record<string, { w: number; h: number }> = Object.fromEntries(states.map((s) => [s.abbr, pathBox(s.d)]));

/** Small eastern states get a callout tile in the Atlantic (desktop) or a tap button under the map (touch). */
/** Hawaii's path center is open ocean between the islands (the on-fill label color vanishes on the card there), so its
 * label sits on the Big Island. */
const LABEL_AT: Record<string, { x: number; y: number }> = { HI: { x: 358, y: 548 } };

const SMALL = ["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"];
const BOX_X = 900;
const BOX_W = 52;
const BOX_H = 22;
const CALLOUT_Y0 = 170;
const STEP = 27;

type Props = {
  chamber: DbChamber;
  seats: SeatProjection[];
  onSet: (code: string, o: Pick | undefined) => void;
  /** Called by the skip button: move focus past the map. */
  onSkip: () => void;
};

type Open = { code: string; anchor: PickerAnchor; n: number } | null;
type Hover = { code: string; x: number; y: number } | null;

export function StateSeatMap({ chamber, seats, onSet, onSkip }: Props) {
  const touch = useMediaQuery(TOUCH_QUERY);
  const sheet = useMediaQuery(SHEET_QUERY);
  const hatchId = `db-hatch-${useId().replace(/:/g, "")}`;
  const [hover, setHover] = useState<Hover>(null);
  const [open, setOpen] = useState<Open>(null);
  const seq = useRef(0);
  const els = useRef(new Map<string, SVGElement>());

  const byCode = useMemo(() => new Map(seats.map((p) => [p.seat.state, p])), [seats]);
  const smallUp = SMALL.filter((c) => byCode.has(c));
  /** Seats in keyboard order (state name). On touch screens the small states are reached through their buttons. */
  const order = useMemo(
    () =>
      [...byCode.keys()]
        .filter((c) => !(touch && SMALL.includes(c)))
        .sort((a, b) => stateLabel(a).localeCompare(stateLabel(b))),
    [byCode, touch],
  );
  const [active, setActive] = useState<string | null>(null);
  const tabCode = active && order.includes(active) ? active : (order[0] ?? null);

  const show = useCallback((code: string, anchor: PickerAnchor) => {
    setHover(null);
    setOpen({ code, anchor, n: ++seq.current });
  }, []);
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(null);
      if (open && refocus) open.anchor.el.focus({ preventScroll: true });
    },
    [open],
  );
  const openFromClick = (code: string, e: MouseEvent<Element>) => {
    const el = e.currentTarget as HTMLElement | SVGElement;
    show(code, e.detail === 0 ? centerOf(el) : { x: e.clientX, y: e.clientY, el });
  };

  const move = (from: string, e: KeyboardEvent) => {
    const i = order.indexOf(from);
    let j = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") j = i + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = i - 1;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = order.length - 1;
    else return false;
    e.preventDefault();
    const code = order[(j + order.length) % order.length];
    setActive(code);
    els.current.get(code)?.focus();
    return true;
  };

  const interactive = (code: string, focusable: boolean) => {
    const p = byCode.get(code)!;
    return {
      ref: (el: SVGElement | null) => {
        if (el && focusable) els.current.set(code, el);
      },
      tabIndex: focusable ? (tabCode === code ? 0 : -1) : undefined,
      role: focusable ? "button" : undefined,
      "aria-label": focusable ? seatFacts(p, chamber) : undefined,
      "aria-haspopup": focusable ? ("dialog" as const) : undefined,
      "aria-expanded": focusable ? open?.code === code : undefined,
      "aria-hidden": focusable ? undefined : true,
      onClick: (e: MouseEvent<SVGElement>) => {
        setActive(code);
        openFromClick(code, e);
      },
      onKeyDown: (e: KeyboardEvent<SVGElement>) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          show(code, centerOf(e.currentTarget));
        } else move(code, e);
      },
      onPointerMove: (e: { clientX: number; clientY: number }) => {
        if (!open) setHover({ code, x: e.clientX, y: e.clientY });
      },
      onPointerLeave: () => setHover(null),
      onFocus: (e: { currentTarget: Element }) => {
        setActive(code);
        if (open) return;
        const r = e.currentTarget.getBoundingClientRect();
        setHover({ code, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      },
      onBlur: () => setHover(null),
    };
  };

  const hp = hover ? byCode.get(hover.code) : undefined;
  const tip = hp ? (
    <>
      <div className="t-head">{seatLongName(hp, chamber)}</div>
      <TipRow label="Incumbent" value={incumbentText(hp)} />
      {hp.pick ? <TipRow label="Your pick" value={pickLabel(hp.pick)} /> : null}
      <TipRow label="Model" value={`${fmtMargin(hp.margin)} · ${hp.rating}`} />
      <TipRow label="Chance" value={chanceText(hp.pD)} />
      <TipRow label={`Last race (${hp.seat.prior.year})`} value={fmtMargin(hp.seat.prior.margin)} />
      <TipRow label="2024 president" value={fmtMargin(hp.seat.pres2024)} />
      <div className="muted small">{touch ? "Tap" : "Click or press Enter"} to choose a rating</div>
    </>
  ) : null;

  const what = chamber === "senate" ? "Senate seat" : "governor's race";

  return (
    <div className="db-map-wrap">
      <button type="button" className="db-skip" onClick={onSkip}>
        Skip the map to the seat table
      </button>
      <svg
        className="db-map"
        viewBox="0 0 960 600"
        role="group"
        aria-label={`Editable map of the ${seats.length} states with a ${what} in 2028. Use the arrow keys to move between states and Enter to choose a rating.`}
      >
        <defs>
          <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2.6" height="7" fill="var(--db-hatch)" />
          </pattern>
        </defs>
        {states.map((s) => {
          const p = byCode.get(s.abbr);
          if (!p) return <path key={s.abbr} d={s.d} className="db-none" aria-hidden="true" />;
          return (
            <g key={s.abbr}>
              <path
                d={s.d}
                fill={ratingFill(p.shown)}
                className={`db-up${hover?.code === s.abbr || open?.code === s.abbr ? " hot" : ""}`}
                {...interactive(s.abbr, !SMALL.includes(s.abbr))}
              />
              {p.pick ? <path d={s.d} fill={`url(#${hatchId})`} className="db-hatch" aria-hidden="true" /> : null}
            </g>
          );
        })}
        {states.map((s) => {
          const p = byCode.get(s.abbr);
          const b = BOX[s.abbr];
          if (!p || SMALL.includes(s.abbr) || !b || b.w < 24 || b.h < 18) return null;
          return (
            <text key={`t-${s.abbr}`} x={(LABEL_AT[s.abbr] ?? s).x} y={(LABEL_AT[s.abbr] ?? s).y + 4} className={`db-map-label ${onFillClass(p.shown)}${p.pick ? " picked" : ""}`} style={{ ["--db-fill" as string]: ratingFill(p.shown) }} aria-hidden="true">
              {s.abbr}
            </text>
          );
        })}
        {touch
          ? null
          : smallUp.map((code, i) => {
              const p = byCode.get(code)!;
              const y = CALLOUT_Y0 + i * STEP;
              return (
                <g key={`c-${code}`} className={`db-tile${hover?.code === code || open?.code === code ? " hot" : ""}`} {...interactive(code, true)}>
                  <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={ratingFill(p.shown)} />
                  {p.pick ? <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={`url(#${hatchId})`} pointerEvents="none" /> : null}
                  <text x={BOX_X + BOX_W / 2} y={y + 15} className={`db-map-label ${onFillClass(p.shown)}${p.pick ? " picked" : ""}`} style={{ ["--db-fill" as string]: ratingFill(p.shown) }}>
                    {code}
                  </text>
                </g>
              );
            })}
      </svg>
      {touch && smallUp.length ? (
        <div className="db-tapgroup" role="group" aria-label="Small states">
          <div className="db-tapgroup-title">Small states</div>
          <div className="db-tapgroup-grid">
            {smallUp.map((code) => {
              const p = byCode.get(code)!;
              return (
                <button
                  key={code}
                  type="button"
                  className={`db-tap ${onFillClass(p.shown)}${p.pick ? " hatch" : ""}`}
                  style={{ background: ratingFill(p.shown), ["--db-fill" as string]: ratingFill(p.shown) }}
                  aria-label={seatFacts(p, chamber)}
                  aria-haspopup="dialog"
                  aria-expanded={open?.code === code}
                  onClick={(e) => openFromClick(code, e)}
                >
                  {code}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <Tooltip tip={hover && tip && !open ? { x: hover.x, y: hover.y, content: tip } : null} />
      {open && byCode.get(open.code) ? (
        <SeatPicker
          key={open.n}
          p={byCode.get(open.code)!}
          chamber={chamber}
          anchor={open.anchor}
          sheet={sheet}
          onPick={(o) => {
            onSet(byCode.get(open.code)!.code, o);
            close(true);
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
