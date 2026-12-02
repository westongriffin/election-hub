import { PARTY_META, n, share } from "../lib/data";
import { partyColor } from "./PartyChart";
import type { StatewideContest } from "../lib/types";

/** Other statewide executive offices (attorney general, secretary of state, ...) for one state-year. */
export function StatewideCard({ list, year }: { list: StatewideContest[] | null | undefined; year: number }) {
  if (!list?.length) return null;
  return (
    <div className="card span-12">
      <div className="card-head">
        <h2>Other statewide offices {year}</h2>
        <p>Compiled from Wikipedia's results tables (state canvasses). Winner first.</p>
      </div>
      <div className="grid" style={{ gap: 16 }}>
        {list.map((c) => (
          <div className="span-4" key={c.office}>
            <h3 style={{ marginBottom: 6 }}>
              {c.label} · {n(c.total)} votes{c.marginPct != null ? ` · won by ${c.marginPct.toFixed(1)} pts` : ""}
            </h3>
            <div className="contest">
              {c.top.map(([name, party, votes]) => (
                <div className="cand" key={name + party}>
                  <span className="swatch" style={{ background: partyColor(party) }} />
                  <span className="pname" title={name}>
                    {name} <span className="pparty">{PARTY_META[party].short}</span>
                  </span>
                  <span className="tabular">{n(votes)}</span>
                  <span className="tabular muted">{share(votes, c.total)}</span>
                  <span className="bar-bg">
                    <i style={{ width: `${(votes / Math.max(1, c.top[0][2])) * 100}%`, background: partyColor(party) }} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
