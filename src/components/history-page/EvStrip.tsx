// Electoral votes for a presidential year on the national history page, from the national contest in
// data/races/US.json (Race.cands[].ev, cast by the electors; National Archives). Names link to people, numbers to the race.
import { DrillLink } from "../DrillLink";
import { DataStatus } from "../ErrorBoundary";
import { partyColor } from "../PartyChart";
import { PARTY_META } from "../../lib/data";
import type { UseData } from "../../lib/fetchData";
import type { StateRaces } from "../../lib/datafiles";
import { personRef } from "../../lib/history-page/refs";
import "../../styles/history-page.css";

export function EvStrip({ year, file }: { year: number; file: UseData<StateRaces> }) {
  if (file.status !== "ok") return <DataStatus state={file} what="the electoral vote count" retry={file.retry} />;
  const race = file.data.races.find((r) => r.year === year && r.office === "president" && r.stage === "general");
  if (!race) return <p className="muted small hp-note">No national presidential contest for {year} in the data.</p>;
  const ref = { kind: "race", id: race.id } as const;
  const got = race.cands.filter((c) => (c.ev ?? 0) > 0).sort((a, b) => (b.ev ?? 0) - (a.ev ?? 0));
  const total = got.reduce((s, c) => s + (c.ev ?? 0), 0) || 538;
  if (!got.length) return <p className="muted small hp-note">Electoral votes for {year} are not in the data yet.</p>;
  return (
    <div className="hp-ev">
      <p className="hp-ev-row">
        <span className="hp-ev-label">Electoral votes</span>
        {got.map((c) => (
          <span key={c.name} className="hp-ev-cand">
            <span className="swatch" aria-hidden="true" style={{ background: partyColor(c.party) }} />
            <DrillLink to={personRef(c.pid, ref)}>{c.name}</DrillLink> <span className="muted">({PARTY_META[c.party].short})</span>{" "}
            <DrillLink to={ref}>
              <strong className="tabular">{c.ev}</strong>
            </DrillLink>
            {c.winner ? <span className="muted"> won</span> : null}
          </span>
        ))}
        <span className="muted hp-ev-need">
          <DrillLink to={ref}>{Math.floor(total / 2) + 1} to win</DrillLink>
        </span>
      </p>
      <div className="hp-ev-bar" aria-hidden="true">
        {got.map((c) => (
          <i key={c.name} style={{ width: `${((c.ev ?? 0) / total) * 100}%`, background: partyColor(c.party) }} />
        ))}
        <b style={{ left: "50%" }} />
      </div>
      <p className="muted small hp-note">
        As cast by the electors (<DrillLink to={{ kind: "source", id: race.evSrc ?? "nara-ev" }}>National Archives</DrillLink>); faithless electors' votes go to the person
        they voted for.
      </p>
    </div>
  );
}
