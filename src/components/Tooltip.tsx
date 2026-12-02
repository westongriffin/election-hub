import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type TipState = { x: number; y: number; content: ReactNode } | null;

/** Floating tooltip anchored to the pointer. Call `show(event, content)` from pointer handlers and `hide()` on leave. */
export function useTooltip() {
  const [tip, setTip] = useState<TipState>(null);
  const show = useCallback((e: { clientX: number; clientY: number }, content: ReactNode) => {
    setTip({ x: e.clientX, y: e.clientY, content });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  return { tip, show, hide };
}

export function Tooltip({ tip }: { tip: TipState }) {
  if (!tip) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = tip.x + 16 + 280 > vw ? Math.max(8, tip.x - 16 - 280) : tip.x + 16;
  const top = tip.y + 12 + 160 > vh ? Math.max(8, tip.y - 12 - 160) : tip.y + 12;
  return createPortal(
    <div className="tip" style={{ left, top }} role="status">
      {tip.content}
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
