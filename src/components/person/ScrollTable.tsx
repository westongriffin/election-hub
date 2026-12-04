import { useEffect, useRef, useState, type ReactNode } from "react";
import "../../styles/candidate-party.css";

/**
 * A horizontally scrolling table container that shows it scrolls: edge shadows, a "scroll sideways" hint while
 * columns are hidden, and keyboard access (the region is focusable, so arrow keys scroll it).
 */
export function ScrollTable({ label, children, className, hint = "Scroll sideways for more columns" }: { /** Accessible name of the scroll region (the table's caption). It is a region only while it scrolls, and its name then
 * adds "(scrolls sideways)", so it never repeats the heading of the section around it (axe landmark-unique). */ label: string; children: ReactNode; className?: string; hint?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 2);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const inner = el.firstElementChild;
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`cp-scroll-outer${className ? ` ${className}` : ""}`}>
      {overflow ? (
        <p className="cp-scroll-hint" aria-hidden="true">
          {hint} <span className="cp-arrow">→</span>
        </p>
      ) : null}
      <div ref={ref} className={`cp-scroll${overflow ? " is-overflow" : ""}`} {...(overflow ? { role: "region", "aria-label": `${label} (scrolls sideways)`, tabIndex: 0 } : {})}>
        {children}
      </div>
    </div>
  );
}
