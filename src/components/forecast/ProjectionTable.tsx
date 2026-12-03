import type { UnitCode, UnitProjection } from "../../lib/forecast/types";
import { Chip, sourceText, unitMarginText, useMediaQuery, winText, type Override, type Sides } from "./shared";

type Props = {
  units: UnitProjection[];
  sides: Sides;
  tippingPoint: UnitCode | null;
  onSet: (code: UnitCode, o: Override | undefined) => void;
};

/** Below this width the table becomes two-line rows so the pick control needs no sideways scrolling. */
const COMPACT = "(max-width: 1100px)"; // the wide 7-column table needs ~1040 px; below that use two-line rows

export function ProjectionTable({ units, sides, tippingPoint, onSet }: Props) {
  const compact = useMediaQuery(COMPACT);
  // Most Democratic first; the model's order breaks ties.
  const rows = [...units].sort((a, b) => b.margin - a.margin);
  const marginClass = (u: UnitProjection) => (u.override ? "muted" : u.margin > 0 ? "fc-d" : u.margin < 0 ? "fc-r" : undefined);

  if (compact) {
    return (
      <ul className="fc-plist">
        {rows.map((u) => {
          const tp = u.code === tippingPoint;
          return (
            <li key={u.code} className={`${tp ? "fc-tp" : ""}${u.override ? " fc-overridden" : ""}`.trim() || undefined}>
              <div className="fc-plist-top">
                <span className="fc-plist-name">
                  {u.name} <span className="fc-nowrap">· {u.ev} EV</span>{tp ? <span className="fc-tag">Tipping point</span> : null}
                </span>
                <PickSelect u={u} sides={sides} onSet={onSet} />
              </div>
              <div className="fc-plist-facts tabular">
                <Chip u={u} sides={sides} />
                <span className={marginClass(u)}>{unitMarginText(u, sides)}</span>
                {u.override === "D" || u.override === "R" ? null : <span className="muted">{u.override === "T" ? `model: ${winText(u, sides)}` : winText(u, sides)}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="table-wrap fc-table-wrap">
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
                <td>
                  {u.name}
                  {tp ? <span className="fc-tag">Tipping point</span> : null}
                </td>
                <td>{u.ev}</td>
                <td className="left">
                  <Chip u={u} sides={sides} />
                </td>
                <td className={marginClass(u)}>{unitMarginText(u, sides)}</td>
                <td className={u.override ? "muted" : undefined}>{u.override === "T" ? `model: ${winText(u, sides)}` : winText(u, sides)}</td>
                <td className="left muted">{sourceText(u)}</td>
                <td className="left">
                  <PickSelect u={u} sides={sides} onSet={onSet} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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
      <option value="model">Model</option>
      <option value="D">{sides.D.short}</option>
      <option value="R">{sides.R.short}</option>
      <option value="T">Tossup</option>
    </select>
  );
}
