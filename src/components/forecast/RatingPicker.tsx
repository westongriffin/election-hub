import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Override, UnitProjection } from "../../lib/forecast/types";
import { PICK_RATING, ratingFill } from "./colors";
import { DrillLink } from "../DrillLink";
import { MODEL_LABEL, PICKS, USE_MODEL_LABEL, marginText, pickChanceText, pickLabel, type Sides } from "./shared";

/** Where the picker opens: the pointer (or the element's center for the keyboard) and the element to refocus on close. */
export type PickerAnchor = { x: number; y: number; el: HTMLElement | SVGElement };

type Props = {
  u: UnitProjection;
  sides: Sides;
  anchor: PickerAnchor;
  /** Phones: a bottom sheet over a dimmed page instead of a popover at the click. */
  sheet: boolean;
  onPick: (o: Override | undefined) => void;
  /** refocus: move focus back to the state (Escape, a choice); false after an outside click (focus has already moved there). */
  onClose: (refocus: boolean) => void;
};

const GAP = 8;

/**
 * The rating dialog for one state or district: the seven ratings (with the candidate each favors) plus "Use model", a
 * link to the state's page and a Close button. Focus moves to the current choice on open; arrow keys move between
 * choices, Tab stays inside, Escape closes.
 */
export function RatingPicker({ u, sides, anchor, sheet, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  // Place the popover next to the click (flipped and clamped to stay on screen), show it, then focus the current choice.
  // Written straight to the element so the choice is focusable in the same pass.
  // Where the anchor element was when the dialog opened: on scroll or resize the dialog follows it by the same offset.
  const startRect = useRef<DOMRect | null>(null);
  const place = (x: number, y: number) => {
    const el = ref.current;
    if (!el || sheet) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left = x + GAP;
    if (left + w > vw - GAP) left = Math.max(GAP, x - GAP - w);
    let top = y + GAP;
    if (top + h > vh - GAP) top = Math.max(GAP, Math.min(vh - GAP - h, y - GAP - h));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
  };
  const placeRef = useRef(place);
  useLayoutEffect(() => {
    placeRef.current = place;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    startRect.current = anchor.el.getBoundingClientRect();
    place(anchor.x, anchor.y);
    const current = el.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? el.querySelector<HTMLButtonElement>(".fc-pick-opt");
    current?.focus({ preventScroll: true });
  }, [anchor, sheet]);

  // Close on a press outside; (popover only) follow the anchor when the page scrolls or resizes.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current(false);
    };
    // A scroll or resize (a wheel, a screen reader moving its cursor, the page scrolling a just-focused seat into view)
    // moves the dialog with its anchor instead of closing it, so keyboard focus never drops to the page.
    const onMove = () => {
      const a = anchor.el;
      if (!a.isConnected) return;
      const r = a.getBoundingClientRect();
      const s0 = startRect.current ?? r;
      placeRef.current(anchor.x + (r.left - s0.left), anchor.y + (r.top - s0.top));
    };
    document.addEventListener("pointerdown", onDown, true);
    if (!sheet) {
      window.addEventListener("scroll", onMove, { passive: true, capture: true });
      window.addEventListener("resize", onMove);
    }
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
    };
  }, [sheet, anchor]);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>("a[href], button") ?? [])];
    const opts = all.filter((b) => b.classList.contains("fc-pick-opt"));
    // Arrows move between the choices; Tab cycles through everything (link, Close, choices) and stays inside.
    const arrow = e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End";
    const buttons = arrow ? opts : all;
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => {
      e.preventDefault();
      buttons[(j + buttons.length) % buttons.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(buttons.length - 1);
    else if (e.key === "Tab") go(e.shiftKey ? i - 1 : i + 1);
  };

  const choice = (o: Override | undefined, label: string, fill: string, hatch: boolean, note?: string) => {
    const current = u.override === o;
    return (
      <button key={o ?? "model"} type="button" className="fc-pick-opt" aria-pressed={current} onClick={() => onPick(o)}>
        <span className={`fc-pick-swatch${hatch ? " hatch" : ""}`} style={{ background: fill }} aria-hidden="true" />
        <span className="fc-pick-label">
          {label}
          {note ? <span className="fc-pick-note"> {note}</span> : null}
        </span>
        <span className="fc-pick-check" aria-hidden="true">
          {current ? "✓" : ""}
        </span>
      </button>
    );
  };

  const picker = (
    <div
      ref={ref}
      className={`fc-picker${sheet ? " sheet" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={sheet ? undefined : { left: 0, top: 0, visibility: "hidden" }}
      onKeyDown={onKeyDown}
    >
      <div className="fc-pick-head fcm-pick-head">
        <div>
          <div id={titleId} className="fc-pick-title">
            {u.name} · {u.ev} EV
          </div>
          <div className="fc-pick-sub">
            {MODEL_LABEL}: {marginText(u.margin, sides)}
          </div>
          <DrillLink to={{ kind: "unit", code: u.code }} className="fcm-pick-open">
            Open {u.name} page <span aria-hidden="true">→</span>
          </DrillLink>
        </div>
        <button type="button" className="fcm-pick-close" onClick={() => onClose(true)} aria-label="Close">
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <div className="fc-pick-opts" role="group" aria-label="Rating">
        {PICKS.map((o) => choice(o, pickLabel(o), ratingFill(PICK_RATING[o]), true, o === "D" ? `(${sides.D.short}, locked)` : o === "R" ? `(${sides.R.short}, locked)` : `(${pickChanceText(o, sides)})`))}
        {choice(undefined, USE_MODEL_LABEL, "var(--surface-2)", false, "(clears your pick)")}
      </div>
    </div>
  );

  // Rendered at the page root (which carries the ramp variables), outside the sticky map card and count, whose
  // stacking contexts would otherwise draw the sticky count over the dialog.
  const host = (anchor.el.closest(".fc-page") as HTMLElement | null) ?? document.body;
  return createPortal(
    sheet ? (
      <>
        <div className="fc-pick-backdrop" aria-hidden="true" />
        {picker}
      </>
    ) : (
      picker
    ),
    host,
  );
}
