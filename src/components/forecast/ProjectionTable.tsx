import type { ReactNode } from "react";
import type { UnitCode, UnitProjection } from "../../lib/forecast/types";
import { ratingParam } from "../../lib/f2028-main/evSegments";
import { withParams } from "../../lib/f2028-main/forecastData";
import type { DatumRef } from "../../lib/links";
import { DrillLink } from "../DrillLink";
import { ScrollTable } from "../maps-tables/ScrollTable";
import { shownRating } from "./colors";
import { Chip, PICKS, USE_MODEL_LABEL, isLockPick, pickLabelLong, sourceText, unitMarginText, useMediaQuery, winText, type Override, type Sides } from "./shared";

type Props = {
  units: UnitProjection[];
  sides: Sides;
  tippingPoint: UnitCode | null;
  onSet: (code: UnitCode, o: Override | undefined) => void;
  /** The scenario query the drill links carry (without "?"). */
  q: string;
};

/** Below this width the table becomes two-line rows so the pick control needs no sideways scrolling. */
const COMPACT = "(max-width: 1100px)"; // the wide 7-column table needs ~1040 px; below that use two-line rows

/** The page behind a unit's source: its 2024/2020 presidential race, the national average, or the unit's own page. */
function sourceRef(u: UnitProjection, q: string): DatumRef {
  const state = u.code.split("-")[0];
  const district = u.code.includes("-");
  if ((u.source === "2024 result" || u.source === "2020 result") && !district) return { kind: "race", year: u.source === "2024 result" ? 2024 : 2020, state, office: "president" };
  if (u.source === "national swing") return { kind: "f2028", sub: "national", q };
  return { kind: "unit", code: u.code, q };
}

/** Safe model ratings (no pick, not the tipping point) fold into one expandable row on narrow screens. */
const foldable = (u: UnitProjection, tp: UnitCode | null) => !u.override && u.code !== tp && (u.rating === "Safe D" || u.rating === "Safe R");

export function ProjectionTable({ units, sides, tippingPoint, onSet, q }: Props) {
  const compact = useMediaQuery(COMPACT);
  // Most Democratic first; the model's order breaks ties.
  const rows = [...units].sort((a, b) => b.margin - a.margin);
  const marginClass = (u: UnitProjection) => (u.override ? "muted" : u.margin > 0 ? "fc-d" : u.margin < 0 ? "fc-r" : undefined);
  const unit = (u: UnitProjection): DatumRef => ({ kind: "unit", code: u.code, q });
  const ratingRef = (u: UnitProjection): DatumRef => {
    const r = shownRating(u);
    return { kind: "f2028", sub: "ev", q: withParams(q, { side: r === "Tossup" ? "T" : r.endsWith("D") ? "D" : "R", rating: ratingParam(r) }) };
  };
  const tpTag = (
    <DrillLink to={{ kind: "f2028", sub: "ev", q }} className="fc-tag" title="The state that delivers the 270th electoral vote">
      Tipping point
    </DrillLink>
  );

  if (compact) {
    const item = (u: UnitProjection) => {
      const tp = u.code === tippingPoint;
      return (
        <li key={u.code} className={`${tp ? "fc-tp" : ""}${u.override ? " fc-overridden" : ""}`.trim() || undefined}>
          <div className="fc-plist-top">
            <span className="fc-plist-name">
              <DrillLink to={unit(u)}>{u.name}</DrillLink>{" "}
              <DrillLink to={unit(u)} className="fc-nowrap" aria-label={`${u.ev} electoral votes`}>
                · {u.ev} EV
              </DrillLink>
              {tp ? tpTag : null}
            </span>
            <PickSelect u={u} sides={sides} onSet={onSet} />
          </div>
          <div className="fc-plist-facts tabular">
            <DrillLink to={ratingRef(u)} className="fcm-chip-link">
              <Chip u={u} sides={sides} />
            </DrillLink>
            <DrillLink to={unit(u)} className={marginClass(u)}>
              {unitMarginText(u, sides)}
            </DrillLink>
            {isLockPick(u.override) ? null : (
              <DrillLink to={unit(u)} className="muted">
                {winText(u, sides)}
              </DrillLink>
            )}
          </div>
        </li>
      );
    };
    // Runs of foldable rows become one expandable row each ("22 Safe D states, 191 EV").
    const out: ReactNode[] = [];
    for (let i = 0; i < rows.length; ) {
      if (!foldable(rows[i], tippingPoint)) {
        out.push(item(rows[i]));
        i += 1;
        continue;
      }
      let j = i;
      while (j < rows.length && foldable(rows[j], tippingPoint) && rows[j].rating === rows[i].rating) j += 1;
      const run = rows.slice(i, j);
      if (run.length < 3) {
        run.forEach((u) => out.push(item(u)));
      } else {
        const r = run[0].rating;
        const ev = run.reduce((a, u) => a + u.ev, 0);
        const who = r.endsWith("D") ? sides.D.short : sides.R.short;
        out.push(
          <li key={`fold-${run[0].code}`} className="fcm-fold">
            <details>
              <summary>
                <span>
                  <strong>
                    {run.length} {r} states and districts
                  </strong>{" "}
                  <span className="muted">
                    ({who}), {ev} EV
                  </span>
                </span>
                <span className="fcm-fold-hint" aria-hidden="true">
                  Show
                </span>
              </summary>
              <ul className="fc-plist">{run.map(item)}</ul>
            </details>
          </li>,
        );
      }
      i = j;
    }
    return <ul className="fc-plist">{out}</ul>;
  }

  return (
    <ScrollTable label="Model projection by state and district">
      <table className="fc-table">
        <thead>
          <tr>
            <th scope="col">State or district</th>
            <th scope="col">EV</th>
            <th scope="col" className="left">
              Rating
            </th>
            <th scope="col">Margin</th>
            <th scope="col">Chance</th>
            <th scope="col" className="left">
              Source
            </th>
            <th scope="col" className="left">
              Your pick
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => {
            const tp = u.code === tippingPoint;
            return (
              <tr key={u.code} className={`${tp ? "fc-tp" : ""}${u.override ? " fc-overridden" : ""}`.trim() || undefined}>
                <th scope="row">
                  <DrillLink to={unit(u)}>{u.name}</DrillLink>
                  {tp ? tpTag : null}
                </th>
                <td>
                  <DrillLink to={unit(u)}>{u.ev}</DrillLink>
                </td>
                <td className="left">
                  <DrillLink to={ratingRef(u)} className="fcm-chip-link">
                    <Chip u={u} sides={sides} />
                  </DrillLink>
                </td>
                <td className={marginClass(u)}>
                  <DrillLink to={unit(u)}>{unitMarginText(u, sides)}</DrillLink>
                </td>
                <td className={u.override ? "muted" : undefined}>
                  <DrillLink to={unit(u)}>{winText(u, sides)}</DrillLink>
                </td>
                <td className="left muted">
                  <DrillLink to={sourceRef(u, q)}>{sourceText(u)}</DrillLink>
                </td>
                <td className="left">
                  <PickSelect u={u} sides={sides} onSet={onSet} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function PickSelect({ u, sides, onSet }: { u: UnitProjection; sides: Sides; onSet: Props["onSet"] }) {
  return (
    <select
      className="select fc-row-select"
      value={u.override ?? "model"}
      aria-label={`${u.name}: your pick`}
      onChange={(e) => onSet(u.code, e.target.value === "model" ? undefined : (e.target.value as Override))}
    >
      <option value="model">{USE_MODEL_LABEL}</option>
      {PICKS.map((o) => (
        <option key={o} value={o}>
          {pickLabelLong(o, sides)}
        </option>
      ))}
    </select>
  );
}
