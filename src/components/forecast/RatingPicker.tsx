import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import type { Override, UnitProjection } from "../../lib/forecast/types";
import { PICK_RATING, ratingFill } from "./colors";
import { MODEL_LABEL, PICKS, USE_MODEL_LABEL, marginText, pickLabel, type Sides } from "./shared";

/** Where the picker opens: the pointer (or the element's centre for the keyboard) and the element to refocus on close. */
export type PickerAnchor = { x: number; y: number; el: HTMLElement | SVGElement };

type Props = {
  u: UnitProjection;
  sides: Sides;
  anchor: PickerAnchor;
  /** Phones: a bottom sheet over a dimmed page instead of a popover at the click. */
  sheet: boolean;
  onPick: (o: Override | undefined) => void;
  /** refocus: move focus back to the state (Escape, a choice); false after an outside click or scroll. */
  onClose: (refocus: boolean) => void;
};

const GAP = 8;

/**
 * The colour dialog for one state or district: the seven rating colours in candidate terms plus "Use model".
 * Focus moves to the current choice on open; arrow keys move between choices, Tab stays inside, Escape closes.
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
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!sheet) {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      let left = anchor.x + GAP;
      if (left + w > vw - GAP) left = Math.max(GAP, anchor.x - GAP - w);
      let top = anchor.y + GAP;
      if (top + h > vh - GAP) top = Math.max(GAP, Math.min(vh - GAP - h, anchor.y - GAP - h));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.visibility = "visible";
    }
    const current = el.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? el.querySelector<HTMLButtonElement>("button");
    current?.focus({ preventScroll: true });
  }, [anchor, sheet]);

  // Close on a press outside, and (popover only) when the page scrolls or resizes away from the anchor.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current(false);
    };
    const onMove = () => closeRef.current(false);
    document.addEventListener("pointerdown", onDown, true);
    if (!sheet) {
      window.addEventListener("scroll", onMove, { passive: true });
      window.addEventListener("resize", onMove);
    }
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onMove);
      window.removeEventListener("resize", onMove);
    };
  }, [sheet]);

  const onKeyDown = (e: KeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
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
      <div className="fc-pick-head">
        <div id={titleId} className="fc-pick-title">
          {u.name} · {u.ev} EV
        </div>
        <div className="fc-pick-sub">
          {MODEL_LABEL}: {marginText(u.margin, sides)}
        </div>
      </div>
      <div className="fc-pick-opts">
        {PICKS.map((o) => choice(o, pickLabel(o, sides), ratingFill(PICK_RATING[o]), true))}
        {choice(undefined, USE_MODEL_LABEL, "var(--surface-2)", false, "(clears your pick)")}
      </div>
    </div>
  );

  return sheet ? (
    <>
      <div className="fc-pick-backdrop" aria-hidden="true" />
      {picker}
    </>
  ) : (
    picker
  );
}
