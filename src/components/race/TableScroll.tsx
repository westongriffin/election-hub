import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * A table container that scrolls sideways when the table is wider than the card, and says so: edge shadows on the
 * side with more columns, a "Scroll sideways" hint, and keyboard access (the region is focusable, so arrow keys scroll).
 */
export function TableScroll({ labelledBy, label, children, className }: { labelledBy?: string; label?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const suffixId = useId();
  const [state, setState] = useState<{ over: boolean; start: boolean; end: boolean }>({ over: false, start: true, end: true });

  // Measured before paint, so the hint above the table does not appear a frame later and push the table down.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const over = el.scrollWidth > el.clientWidth + 1;
      const start = el.scrollLeft <= 1;
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setState((s) => (s.over === over && s.start === start && s.end === end ? s : { over, start, end }));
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

  return (
    <div
      className={`rc-scroll${state.over ? " is-over" : ""}${state.start ? "" : " not-start"}${state.end ? "" : " not-end"}${className ? ` ${className}` : ""}`}
    >
      {state.over ? (
        // Above the table, so it is seen before the rows (a 51-row table would otherwise hide it at the bottom).
        <p className="rc-scroll-hint rc-scroll-hint-top" aria-hidden="true">
          {state.end ? "← Scroll back for the first columns" : "Scroll sideways for more columns →"}
        </p>
      ) : null}
      <span id={suffixId} hidden>
        (scrolls sideways)
      </span>
      <div className="rc-scroll-box">
        <div
          ref={ref}
          className="rc-scroll-inner"
          role={state.over ? "region" : undefined}
          // Named "<section heading> (scrolls sideways)", so the region never repeats its section's landmark name.
          aria-labelledby={state.over && labelledBy ? `${labelledBy} ${suffixId}` : undefined}
          aria-label={state.over && !labelledBy && label ? `${label} (scrolls sideways)` : undefined}
          // Focusable only when there is something to scroll, so keyboard users can reach the hidden columns.
          tabIndex={state.over ? 0 : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
