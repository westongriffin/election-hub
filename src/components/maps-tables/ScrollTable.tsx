import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import "../../styles/maps-tables.css";

/**
 * A table's scroll container: a focusable, labelled region (so keyboard users can scroll it), with a max height so the
 * header row sticks, a first column that sticks, edge shadows while there is more to see, and a "Scroll for more" hint.
 */
export function ScrollTable({ id, label, labelledBy, toolbar, children }: { id?: string; label?: string; labelledBy?: string; toolbar?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 1;
    const right = max - el.scrollLeft > 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  const scrollable = edges.left || edges.right;
  return (
    <div className="mt-table">
      <div className="mt-table-bar">
        {toolbar}
        <span className={`mt-scroll-hint${scrollable ? "" : " is-hidden"}`} aria-hidden="true">
          Scroll sideways for more <span className="mt-arrow">→</span>
        </span>
      </div>
      <div className={`mt-tscroll-wrap${edges.left ? " can-left" : ""}${edges.right ? " can-right" : ""}`}>
        <div
          ref={ref}
          id={id}
          className="mt-tscroll"
          role="region"
          tabIndex={0}
          aria-label={labelledBy ? undefined : label}
          aria-labelledby={labelledBy}
          onScroll={measure}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** A sortable column header: a real button inside the <th>, with aria-sort on the <th>. */
export function SortTh<K extends string>({ k, label, sort, dir, onSort, title, className }: { k: K; label: ReactNode; sort: K; dir: 1 | -1; onSort: (k: K) => void; title?: string; className?: string }) {
  const on = sort === k;
  return (
    <th scope="col" className={className} aria-sort={on ? (dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className={`mt-sort${on ? " on" : ""}`} onClick={() => onSort(k)} title={title}>
        {label}
        <span className="mt-sort-ind" aria-hidden="true">
          {on ? (dir === 1 ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}
