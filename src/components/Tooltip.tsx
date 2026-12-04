import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../styles/maps-tables.css";

export type TipState = { x: number; y: number; content: ReactNode } | null;

/**
 * Floating tooltip state. Call `show(point, content)` from pointer handlers (or from onFocus with the centre of the
 * focused mark, so keyboard users see the same facts) and `hide()` on leave / blur. Escape hides it (WCAG 1.4.13).
 */
export function useTooltip() {
  const [tip, setTip] = useState<TipState>(null);
  const show = useCallback((e: { clientX: number; clientY: number }, content: ReactNode) => {
    setTip({ x: e.clientX, y: e.clientY, content });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  return { tip, show, hide };
}

/** The centre of an element in client coordinates, for showing a tooltip at a keyboard-focused mark. */
export function centreOf(el: Element): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
}

const GAP_X = 16;
const GAP_Y = 12;
const EDGE = 8;

/**
 * The floating box. It is never a live region (it used to be role="status", which re-announced on every mouse move).
 * - Without `id`: decorative (aria-hidden); the same facts must be in the control's name or description.
 * - With `id`: role="tooltip", always mounted (hidden while closed) so a control can point at it with aria-describedby.
 * Escape dismisses the current tip; the next show() brings it back.
 */
export function Tooltip({ tip, id }: { tip: TipState; id?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] = useState<TipState>(null);
  const visible = tip != null && dismissed !== tip;

  useEffect(() => {
    if (!tip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDismissed(tip);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tip]);

  // Place it beside the point, flipped and clamped to the viewport using its real size.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !tip || !visible) return;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = tip.x + GAP_X + w > vw - EDGE ? tip.x - GAP_X - w : tip.x + GAP_X;
    let top = tip.y + GAP_Y + h > vh - EDGE ? tip.y - GAP_Y - h : tip.y + GAP_Y;
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    top = Math.max(EDGE, Math.min(top, vh - h - EDGE));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [tip, visible]);

  if (typeof document === "undefined") return null;
  if (!tip && !id) return null;
  return createPortal(
    <div
      ref={ref}
      id={id}
      className="tip mt-tip"
      role={id ? "tooltip" : undefined}
      aria-hidden={id ? undefined : true}
      hidden={!visible}
      style={tip ? { left: tip.x + GAP_X, top: tip.y + GAP_Y } : undefined}
    >
      {tip?.content}
    </div>,
    document.body,
  );
}

export function TipRow({ color, label, value, rect }: { color?: string; label: string; value: string; rect?: boolean }) {
  return (
    <div className="t-row">
      <span className="k">
        {color ? <span className={rect ? "key rect" : "key"} style={{ background: color }} /> : null}
        {label}
      </span>
      <strong>{value}</strong>
    </div>
  );
}
