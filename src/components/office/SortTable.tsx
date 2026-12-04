import { useId, useMemo, type ReactNode } from "react";
import "../../styles/office-year-balance.css";
import { ScrollHint, useSideScroll } from "./common";

export type Col<T> = {
  key: string;
  label: ReactNode;
  /** Plain-text name for the sort button (defaults to label when it is a string). */
  name?: string;
  align?: "left" | "right" | "center";
  /** Sort value; columns without one are not sortable. Nulls sort last. */
  sort?: (row: T) => number | string | null | undefined;
  /** Sort descending first (numbers usually). */
  descFirst?: boolean;
  cell: (row: T) => ReactNode;
  /** This column's cell is the row header. */
  rowHeader?: boolean;
  className?: string;
};

type Props<T> = {
  rows: T[];
  cols: Col<T>[];
  rowKey: (row: T) => string;
  caption: ReactNode;
  /** Visually hide the caption (still read by screen readers). */
  captionHidden?: boolean;
  /** "key" ascending or "-key" descending; null keeps the given order. */
  sort: string | null;
  onSort: (sort: string | null) => void;
  rowClass?: (row: T) => string | undefined;
  /** Let the table scroll inside a fixed height so the header stays in view (long lists, wide screens). */
  tall?: boolean;
  empty?: ReactNode;
};

const cmp = (
  a: number | string | null | undefined,
  b: number | string | null | undefined,
): number => {
  const an = a == null || (typeof a === "number" && !Number.isFinite(a));
  const bn = b == null || (typeof b === "number" && !Number.isFinite(b));
  if (an || bn) return an && bn ? 0 : an ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en-US", {
    numeric: true,
    sensitivity: "base",
  });
};

/**
 * A data table with sortable headers (buttons with aria-sort), a row header per row, and a scroll container that can be
 * focused and scrolled from the keyboard, with edge shadows when there is more to the side.
 */
export function SortTable<T>({
  rows,
  cols,
  rowKey,
  caption,
  captionHidden,
  sort,
  onSort,
  rowClass,
  tall,
  empty,
}: Props<T>) {
  const capId = useId();
  const desc = sort?.startsWith("-") ?? false;
  const key = sort?.replace(/^-/, "") ?? null;
  const col = cols.find((c) => c.key === key && c.sort);
  const sorted = useMemo(() => {
    if (!col?.sort) return rows;
    const f = col.sort;
    const out = rows.map((r, i) => ({ r, i, v: f(r) }));
    out.sort((a, b) => {
      const an = a.v == null;
      const bn = b.v == null;
      if (an || bn) return an && bn ? a.i - b.i : an ? 1 : -1; // empty values last either way
      return (desc ? -cmp(a.v, b.v) : cmp(a.v, b.v)) || a.i - b.i;
    });
    return out.map((x) => x.r);
  }, [rows, col, desc]);

  const side = useSideScroll<HTMLDivElement>();
  return (
    <>
    <ScrollHint over={side.over} end={side.end} />
    <div
      ref={side.ref}
      className={`oyb-scroll${tall ? " oyb-tall" : ""}`}
      tabIndex={0}
      role="region"
      aria-labelledby={capId}
    >
      <table className="oyb-table">
        <caption
          id={capId}
          className={captionHidden ? "sr-only" : "oyb-caption"}
        >
          {caption}
          {col ? (
            <span className="sr-only">
              , sorted by{" "}
              {col.name ??
                (typeof col.label === "string" ? col.label : col.key)}{" "}
              {desc ? "descending" : "ascending"}
            </span>
          ) : null}
        </caption>
        <thead>
          <tr>
            {cols.map((c) => {
              const active = c.key === key && Boolean(c.sort);
              const ariaSort = active
                ? desc
                  ? "descending"
                  : "ascending"
                : undefined;
              const name =
                c.name ?? (typeof c.label === "string" ? c.label : c.key);
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={ariaSort}
                  className={`oyb-al-${c.align ?? (c.rowHeader ? "left" : "right")}${c.className ? ` ${c.className}` : ""}`}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      className="oyb-sort"
                      onClick={() => {
                        if (!active) onSort(c.descFirst ? `-${c.key}` : c.key);
                        else if (desc === Boolean(c.descFirst))
                          onSort(desc ? c.key : `-${c.key}`);
                        else onSort(null);
                      }}
                      aria-label={`Sort by ${name}`}
                    >
                      {c.label}
                      <span className="oyb-sort-mark" aria-hidden="true">
                        {active ? (desc ? "▼" : "▲") : "↕"}
                      </span>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 ? (
            <tr>
              <td colSpan={cols.length} className="oyb-al-left oyb-empty">
                {empty ?? "Nothing to show."}
              </td>
            </tr>
          ) : (
            sorted.map((r) => (
              <tr key={rowKey(r)} className={rowClass?.(r)}>
                {cols.map((c) =>
                  c.rowHeader ? (
                    <th
                      key={c.key}
                      scope="row"
                      className={`oyb-al-${c.align ?? "left"}${c.className ? ` ${c.className}` : ""}`}
                    >
                      {c.cell(r)}
                    </th>
                  ) : (
                    <td
                      key={c.key}
                      className={`oyb-al-${c.align ?? "right"}${c.className ? ` ${c.className}` : ""}`}
                    >
                      {c.cell(r)}
                    </td>
                  ),
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
    </>
  );
}
