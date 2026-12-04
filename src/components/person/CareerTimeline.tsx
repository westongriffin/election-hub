import type { CSSProperties } from "react";
import { PARTY_NAME, fmtPct, partyVar } from "../../lib/format";
import { officeLabel } from "../../lib/links";
import { DrillLink } from "../DrillLink";
import { contestName, RESULT_LABEL, type CareerRow } from "./personData";
import { placeRef } from "./CareerTable";
import { ScrollTable } from "./ScrollTable";

const ORDER = ["president", "senate", "governor", "house"];
const STAGE_PICK: Record<string, number> = { general: 3, runoff: 2, primary: 1 };

/**
 * A small career timeline: one row per office, one column per year from the first race to the last. Each race is a
 * link to its result. Shape carries the result (filled = won, half = advanced, ring = lost, dashed = no result), colour
 * the party; the table below holds the same facts as text.
 */
export function CareerTimeline({ rows }: { rows: CareerRow[] }) {
  const usable = rows.filter((r) => r.result !== "measure");
  if (usable.length < 2) return null;
  const y0 = Math.min(...usable.map((r) => r.year));
  const y1 = Math.max(...usable.map((r) => r.year));
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  const offices = [...new Set(usable.map((r) => r.office))].sort((a, b) => {
    const ia = ORDER.indexOf(a);
    const ib = ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || officeLabel(a).localeCompare(officeLabel(b));
  });
  // One mark per office and year: the general election when there is one, else the runoff, else the primary.
  const cell = new Map<string, CareerRow>();
  for (const r of usable) {
    const k = `${r.office}|${r.year}`;
    const cur = cell.get(k);
    const rank = (x: CareerRow) => STAGE_PICK[x.race?.stage ?? "general"] ?? 0;
    if (!cur || rank(r) > rank(cur) || (rank(r) === rank(cur) && r.result === "won" && cur.result !== "won")) cell.set(k, r);
  }
  const n = years.length;
  const step = n <= 4 ? 1 : n <= 24 ? 2 : 4;
  const showLabel = (y: number) => y === y1 || ((y - y0) % step === 0 && y1 - y >= step);
  const style = { "--tl-n": n } as CSSProperties;
  return (
    <div className="cp-tl-wrap">
      <ScrollTable label={`Career timeline, ${y0} to ${y1}`} className="cp-tl-outer" hint="Scroll sideways for more years">
        <div className="cp-tl" style={style}>
          {offices.map((office) => (
            <div className="cp-tl-row" role="group" aria-label={officeLabel(office)} key={office}>
              <div className="cp-tl-label">
                <DrillLink to={{ kind: "office", office }}>{officeLabel(office)}</DrillLink>
              </div>
              {years.map((y) => {
                const r = cell.get(`${office}|${y}`);
                if (!r) return <div className="cp-tl-cell" key={y} aria-hidden="true" />;
                const party = r.cand?.party ?? "O";
                const place = placeRef(r).label;
                const what = `${y} ${contestName(r, (p) => PARTY_NAME[p] ?? p)}, ${place}: ${RESULT_LABEL[r.result]}${r.share != null ? `, ${fmtPct(r.share)}` : ""}${r.unofficial ? " (unofficial)" : ""}`;
                return (
                  <div className="cp-tl-cell" key={y}>
                    <DrillLink to={{ kind: "race", id: r.id }} className={`cp-dot cp-dot-${r.result}`} style={{ "--c": partyVar(party) } as CSSProperties} aria-label={what} title={what}>
                      <span className="cp-dot-mark" aria-hidden="true" />
                    </DrillLink>
                  </div>
                );
              })}
            </div>
          ))}
          <div className="cp-tl-row cp-tl-axis" aria-hidden="true">
            <div className="cp-tl-label" />
            {years.map((y) => (
              <div className="cp-tl-cell" key={y}>
                {showLabel(y) ? <span className="cp-tl-year">{y}</span> : null}
              </div>
            ))}
          </div>
        </div>
      </ScrollTable>
      <ul className="cp-tl-legend" aria-label="Timeline key">
        <li>
          <span className="cp-dot-mark cp-key cp-key-won" aria-hidden="true" /> Won
        </li>
        <li>
          <span className="cp-dot-mark cp-key cp-key-advanced" aria-hidden="true" /> Advanced to a runoff
        </li>
        <li>
          <span className="cp-dot-mark cp-key cp-key-lost" aria-hidden="true" /> Lost
        </li>
        <li>
          <span className="cp-dot-mark cp-key cp-key-unknown" aria-hidden="true" /> No result marked
        </li>
        <li className="cp-quiet">Color shows the party. Primaries appear only in years with no general election for that office.</li>
      </ul>
    </div>
  );
}
