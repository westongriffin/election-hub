import { onStickyFocus } from "../forecast/stickyFocus";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A horizontally scrolling box for wide tables. When the content is wider than the box it says so, shows an edge
 * shadow, and becomes a focusable region so keyboard users can scroll it with the arrow keys.
 */
export function ScrollBox({ label, children, className, hint = "Scroll sideways for more columns →" }: { label: string; children: ReactNode; className?: string; hint?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [over, setOver] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setOver(el.scrollWidth > el.clientWidth + 1);
      setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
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
  return (
    <div className={`f2d-scroll${over ? " is-over" : ""}${over && !atEnd ? " has-more" : ""}${className ? ` ${className}` : ""}`}>
      {over ? (
        <p className="f2d-scroll-hint" aria-hidden="true">
          {hint}
        </p>
      ) : null}
      <div ref={ref} className="f2d-scroll-box" role="region" aria-label={label} tabIndex={over ? 0 : undefined} onFocus={onStickyFocus}>
        {children}
      </div>
    </div>
  );
}

export type SortDir = "asc" | "desc";

/** A sortable column header: a button inside the th, with aria-sort on the th. */
export function SortTh({
  id,
  sort,
  dir,
  onSort,
  children,
  num,
  defaultDir = "desc",
  className,
}: {
  id: string;
  sort: string;
  dir: SortDir;
  onSort: (id: string, dir: SortDir) => void;
  children: ReactNode;
  num?: boolean;
  defaultDir?: SortDir;
  className?: string;
}) {
  const active = sort === id;
  return (
    <th scope="col" className={`${num ? "num" : "left"}${className ? ` ${className}` : ""}`} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="f2d-sort" onClick={() => onSort(id, active ? (dir === "asc" ? "desc" : "asc") : defaultDir)}>
        {children}
        <span className="f2d-sort-mark" aria-hidden="true">
          {active ? (dir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}
