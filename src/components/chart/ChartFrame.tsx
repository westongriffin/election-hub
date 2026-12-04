// The parts around a chart: the "Show data table" alternative, notes, and the source line.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DrillLink } from "../DrillLink";
import { getSource } from "../../lib/sources";
import "../../styles/charts.css";

export type TableCol = { key: string; label: ReactNode; /** Right-aligned numbers. */ num?: boolean };
export type TableRow = { key: string; head: ReactNode; cells: ReactNode[]; partial?: boolean; selected?: boolean };

/**
 * A toggle that reveals a real <table> with every number the chart draws (years in rows). Cells may hold links.
 * The table scrolls sideways inside a focusable region on narrow screens and says so.
 */
export function ChartDataTable({ caption, rowHead, cols, rows, foot }: { caption: string; rowHead: string; cols: TableCol[]; rows: TableRow[]; foot?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!open || !el) return;
    const update = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, rows.length, cols.length]);
  return (
    <div className="ch-data">
      <button type="button" className="ch-data-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true" className="ch-data-caret">
          {open ? "▾" : "▸"}
        </span>
        {open ? "Hide data table" : "Show data table"}
      </button>
      <div id={id} hidden={!open}>
        {open ? (
          <>
            {overflow ? (
              <p className="ch-scroll-hint" aria-hidden="true">
                Scroll sideways for more columns →
              </p>
            ) : null}
            <div ref={wrap} className={`ch-table-wrap${overflow ? " is-overflow" : ""}`} role="region" aria-label={caption} tabIndex={overflow ? 0 : undefined}>
              <table className="ch-table">
                <caption className="sr-only">{caption}</caption>
                <thead>
                  <tr>
                    <th scope="col">{rowHead}</th>
                    {cols.map((c) => (
                      <th key={c.key} scope="col" className={c.num ? "num" : undefined}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={`${r.partial ? "is-partial" : ""}${r.selected ? " is-selected" : ""}`.trim() || undefined} aria-current={r.selected ? "true" : undefined}>
                      <th scope="row">{r.head}</th>
                      {r.cells.map((cell, i) => (
                        <td key={cols[i]?.key ?? i} className={cols[i]?.num ? "num" : undefined}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {foot ? <div className="ch-table-foot">{foot}</div> : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** "Source: <name>" links to #/source/<id> for each id, with an optional as-of note. */
export function ChartSources({ ids, asOf }: { ids: string[]; asOf?: string | null }) {
  const list = ids.map((id) => ({ id, src: getSource(id) })).filter((x) => x.src);
  if (!list.length) return null;
  return (
    <p className="ch-source">
      Source{list.length > 1 ? "s" : ""}:{" "}
      {list.map((x, i) => (
        <span key={x.id}>
          {i > 0 ? "; " : null}
          <DrillLink to={{ kind: "source", id: x.src!.id }}>{x.src!.publisher ? `${x.src!.publisher}, ` : ""}{x.src!.name}</DrillLink>
        </span>
      ))}
      {asOf ? <span>. {asOf}</span> : null}
    </p>
  );
}
