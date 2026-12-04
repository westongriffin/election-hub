// Keyboard and pointer layer shared by the SVG charts.
//
//  - Marks form a grid: column = cycle (year), row = a layer in that column (party segment, series point, bar).
//  - Roving focus: exactly one mark is in the Tab order (tabIndex 0); Arrow keys move inside the chart,
//    Left/Right between cycles, Up/Down between layers, Home/End to the first/last cycle; Enter follows the link.
//  - The tooltip opens on hover and on keyboard focus (placed over the mark), and Escape closes it.
//    Screen readers get the same facts through aria-describedby, pointing at an always-rendered description of the
//    mark that is in the Tab order, so the text exists before focus lands.
//  - Touch: the first tap on a mark shows its tooltip, a second tap on the same mark opens it.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DrillLink } from "../DrillLink";
import type { DatumRef } from "../../lib/links";

export type MarkCell = { c: number; r: number };

type HoverState = { cell: MarkCell; x: number; y: number } | null;
type FocusState = { cell: MarkCell; rect: DOMRect } | null;

export type ChartNavOptions = {
  cols: number;
  /** Row indices that have a mark in column c, in the order ArrowUp walks them. Empty: the column is skipped. */
  rowsAt: (c: number) => number[];
  /** Column to start on (the selected cycle); otherwise the last column with marks. */
  startCol?: number | null;
  /** Row to prefer when entering a column (e.g. 0 = the whole bar). */
  startRow?: number;
  /** Tooltip and description body for a mark. */
  tip: (cell: MarkCell) => ReactNode;
};

const key = (c: MarkCell) => `${c.c}:${c.r}`;

export function useChartNav(o: ChartNavOptions) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState<MarkCell | null>(null);
  const [hover, setHover] = useState<HoverState>(null);
  const [focused, setFocused] = useState<FocusState>(null);
  const [dismissed, setDismissed] = useState(false);
  const armed = useRef<string | null>(null);
  const lastPointer = useRef<string>("mouse");
  const descId = useId();
  const tipId = useId();
  const { cols, rowsAt, startCol, startRow = 0 } = o;

  const valid = (c: number) => c >= 0 && c < cols && rowsAt(c).length > 0;
  const nearestRow = (c: number, r: number) => {
    const rows = rowsAt(c);
    if (rows.includes(r)) return r;
    return rows.reduce((best, x) => (Math.abs(x - r) < Math.abs(best - r) ? x : best), rows[0]);
  };

  // The mark in the Tab order: the one last focused, else the selected cycle, else the latest cycle.
  let current: MarkCell | null = null;
  if (active && valid(active.c) && rowsAt(active.c).includes(active.r)) current = active;
  else {
    let c = startCol != null && valid(startCol) ? startCol : -1;
    if (c < 0) for (let i = cols - 1; i >= 0; i--) if (valid(i)) { c = i; break; }
    if (c >= 0) current = { c, r: nearestRow(c, active?.r ?? startRow) };
  }

  const focusCell = (cell: MarkCell) => {
    setActive(cell);
    const el = rootRef.current?.querySelector<HTMLElement | SVGElement>(`[data-mark="${key(cell)}"]`);
    el?.focus();
  };

  const onKeyDown = (cell: MarkCell) => (e: KeyboardEvent<Element>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let next: MarkCell | null = null;
    const rows = rowsAt(cell.c);
    const idx = rows.indexOf(cell.r);
    switch (e.key) {
      case "ArrowRight":
        for (let c = cell.c + 1; c < cols; c++) if (valid(c)) { next = { c, r: nearestRow(c, cell.r) }; break; }
        break;
      case "ArrowLeft":
        for (let c = cell.c - 1; c >= 0; c--) if (valid(c)) { next = { c, r: nearestRow(c, cell.r) }; break; }
        break;
      case "ArrowUp":
        if (idx + 1 < rows.length) next = { c: cell.c, r: rows[idx + 1] };
        break;
      case "ArrowDown":
        if (idx > 0) next = { c: cell.c, r: rows[idx - 1] };
        break;
      case "Home":
        for (let c = 0; c < cols; c++) if (valid(c)) { next = { c, r: nearestRow(c, cell.r) }; break; }
        break;
      case "End":
        for (let c = cols - 1; c >= 0; c--) if (valid(c)) { next = { c, r: nearestRow(c, cell.r) }; break; }
        break;
      case "Escape":
        setDismissed(true);
        setHover(null);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (next) focusCell(next);
  };

  // Escape closes a tooltip opened by hover too; a tap outside the chart closes a touch preview.
  const tipOpen = hover != null || (focused != null && !dismissed);
  useEffect(() => {
    if (!tipOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setDismissed(true);
        setHover(null);
      }
    };
    const onDown = (e: globalThis.PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        armed.current = null;
        setHover(null);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [tipOpen]);

  const markProps = (cell: MarkCell) => {
    const isCurrent = current != null && current.c === cell.c && current.r === cell.r;
    return {
      "data-mark": key(cell),
      tabIndex: isCurrent ? 0 : -1,
      "aria-describedby": isCurrent ? descId : undefined,
      onFocus: (e: { currentTarget: Element }) => {
        setActive(cell);
        setDismissed(false);
        setFocused({ cell, rect: e.currentTarget.getBoundingClientRect() });
      },
      onBlur: () => setFocused(null),
      onKeyDown: onKeyDown(cell),
      onPointerDown: (e: PointerEvent<Element>) => {
        lastPointer.current = e.pointerType;
      },
      onPointerMove: (e: PointerEvent<Element>) => {
        lastPointer.current = e.pointerType;
        if (e.pointerType === "touch") return;
        setDismissed(false);
        setHover({ cell, x: e.clientX, y: e.clientY });
      },
      onPointerLeave: (e: PointerEvent<Element>) => {
        if (e.pointerType !== "touch") setHover(null);
      },
      onClick: (e: MouseEvent<Element>) => {
        // Touch: preview first, open on the second tap of the same mark.
        if (lastPointer.current === "touch" && armed.current !== key(cell)) {
          e.preventDefault();
          armed.current = key(cell);
          setDismissed(false);
          setHover({ cell, x: e.clientX, y: e.clientY });
        }
      },
    };
  };

  /** Hover-only handlers for decorative hit areas (e.g. a whole year column): they show a tooltip but take no focus. */
  const pointerProps = (cell: MarkCell, onPick?: () => void) => ({
    onPointerMove: (e: PointerEvent<Element>) => {
      lastPointer.current = e.pointerType;
      setDismissed(false);
      setHover({ cell, x: e.clientX, y: e.clientY });
    },
    onPointerLeave: (e: PointerEvent<Element>) => {
      if (e.pointerType !== "touch") setHover(null);
    },
    onClick: onPick,
  });

  const shown: { cell: MarkCell; anchor: TipAnchor } | null = hover
    ? { cell: hover.cell, anchor: { kind: "point", x: hover.x, y: hover.y } }
    : focused && !dismissed
      ? { cell: focused.cell, anchor: { kind: "rect", rect: focused.rect } }
      : null;

  const isOn = useCallback((cell: MarkCell) => (hover && key(hover.cell) === key(cell)) || (focused && key(focused.cell) === key(cell)), [hover, focused]);

  return {
    rootRef,
    current,
    descId,
    tipId,
    markProps,
    pointerProps,
    /** The mark under the pointer or keyboard focus (for "lift" styling). */
    hot: hover?.cell ?? focused?.cell ?? null,
    isOn,
    /** Rendered once per chart: the hidden description of the Tab-order mark and the floating tooltip. */
    layer: (
      <>
        <div id={descId} hidden>
          {current ? o.tip(current) : null}
        </div>
        {shown ? (
          <ChartTip id={tipId} anchor={shown.anchor}>
            {o.tip(shown.cell)}
            {lastPointer.current === "touch" && armed.current === key(shown.cell) ? <div className="ch-tip-hint">Tap again to open</div> : null}
          </ChartTip>
        ) : null}
      </>
    ),
  };
}

export type ChartNav = ReturnType<typeof useChartNav>;

type TipAnchor = { kind: "point"; x: number; y: number } | { kind: "rect"; rect: DOMRect };

/** The floating tooltip. aria-hidden: assistive tech reads the same text through the mark's aria-describedby. */
function ChartTip({ id, anchor, children }: { id: string; anchor: TipAnchor; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (anchor.kind === "point") {
      left = anchor.x + 14 + w > vw - 8 ? anchor.x - 14 - w : anchor.x + 14;
      top = anchor.y + 12 + h > vh - 8 ? anchor.y - 12 - h : anchor.y + 12;
    } else {
      const r = anchor.rect;
      left = r.left + r.width / 2 - w / 2;
      top = r.top - h - 10;
      if (top < 8) top = r.bottom + 10;
      if (top + h > vh - 8) top = Math.max(8, vh - 8 - h);
    }
    left = Math.min(Math.max(8, left), Math.max(8, vw - 8 - w));
    top = Math.max(8, top);
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  }, [anchor.kind, anchor.kind === "point" ? anchor.x : anchor.rect.left, anchor.kind === "point" ? anchor.y : anchor.rect.top, children]);
  return createPortal(
    <div ref={ref} id={id} className="tip ch-tip" aria-hidden="true" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}>
      {children}
    </div>,
    document.body,
  );
}

/**
 * One focusable mark: a real link (DrillLink renders an SVG <a href>) when `to` is given, else a button calling
 * `onActivate`, else a focusable item that only shows its tooltip.
 */
export function ChartMark({
  nav,
  cell,
  to,
  onActivate,
  label,
  className,
  children,
}: {
  nav: ChartNav;
  cell: MarkCell;
  to?: DatumRef | null;
  onActivate?: () => void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const p = nav.markProps(cell);
  const cls = `ch-mark${nav.isOn(cell) ? " is-on" : ""}${className ? ` ${className}` : ""}`;
  if (to) {
    return (
      <DrillLink to={to} className={cls} aria-label={label} {...p}>
        {children}
      </DrillLink>
    );
  }
  return (
    <g
      {...p}
      className={cls}
      role={onActivate ? "button" : "img"}
      aria-label={label}
      onClick={(e) => {
        p.onClick(e);
        if (!e.defaultPrevented) onActivate?.();
      }}
      onKeyDown={(e) => {
        if (onActivate && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onActivate();
          return;
        }
        p.onKeyDown(e);
      }}
    >
      {children}
    </g>
  );
}

/** Visually hidden keyboard instructions, referenced by each chart's aria-describedby. */
export function ChartHelp({ id, what = "marks" }: { id: string; what?: string }) {
  return (
    <p id={id} className="sr-only">
      Chart with links. Press Tab to reach it, then use the arrow keys to move between {what}, Home and End for the first and last cycle, and Enter to open the page behind a mark. A data table version is below the chart.
    </p>
  );
}
