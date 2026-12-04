import { useEffect, useRef, useState, type ReactNode } from "react";
import "../../styles/series-local.css";
import { onStickyFocus } from "../forecast/stickyFocus";

/**
 * A table container that scrolls sideways when the table is wider than the screen, and says so: a "scroll for more
 * columns" hint and edge shadows appear only while there is more to see. It is a labelled, focusable region, so
 * keyboard users can scroll it with the arrow keys. It is a region only while it scrolls (named "<label> (scrolls
 * sideways)"), so a table that fits does not add a landmark that repeats its section's name.
 */
export function ScrollTable({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);
  const scrolls = edges.left || edges.right;
  return (
    <div className={`sl-scroll-outer${edges.left ? " sl-more-left" : ""}${edges.right ? " sl-more-right" : ""}${className ? ` ${className}` : ""}`}>
      {scrolls ? (
        <p className="sl-scroll-hint" aria-hidden="true">
          Scroll sideways for more columns {edges.right ? "→" : "←"}
        </p>
      ) : null}
      <div className="sl-scroll" ref={ref} onFocus={onStickyFocus} {...(scrolls ? { role: "region", "aria-label": `${label} (scrolls sideways)`, tabIndex: 0 } : {})}>
        {children}
      </div>
    </div>
  );
}
