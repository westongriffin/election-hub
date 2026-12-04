import { useMemo } from "react";
import type { PollsFile, PrimaryPoll } from "../../lib/forecast/types";
import { nominationAverage } from "../../lib/forecast/model";
import { fmtDate } from "./shared";

const WINDOW_DAYS = 120;
const TOP = 6;

function recent(polls: PrimaryPoll[], asOf: Date): PrimaryPoll[] {
  const cutoff = asOf.getTime() - WINDOW_DAYS * 86_400_000;
  return polls.filter((p) => {
    const t = Date.parse(`${p.end}T00:00:00Z`);
    return Number.isFinite(t) && t >= cutoff;
  });
}

function Card({ party, polls, asOf }: { party: "D" | "R"; polls: PrimaryPoll[]; asOf: Date }) {
  const { list, used, windowed, newest, viaText } = useMemo(() => {
    const inWindow = recent(polls, asOf);
    // Fall back to every poll (the model still down-weights old ones) when the window is empty.
    const used = inWindow.length ? inWindow : polls;
    const newest = used.reduce<string | null>((a, p) => (a == null || p.end > a ? p.end : a), null);
    const via: Record<string, number> = {};
    for (const p of used) if (p.via) via[p.via] = (via[p.via] ?? 0) + 1;
    const viaText = Object.entries(via)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([n, k]) => `${k} from ${n}`)
      .join(", ");
    return { list: nominationAverage(used, asOf, TOP), used: used.length, windowed: inWindow.length > 0, newest, viaText };
  }, [polls, asOf]);
  const max = Math.max(1, ...list.map((c) => c.pct));
  const name = party === "D" ? "Democratic" : "Republican";
  return (
    <div className="card span-6 fc-nom">
      <div className="card-head">
        <h2>{name} nomination</h2>
        <p className="tabular">
          {used} poll{used === 1 ? "" : "s"}
          {viaText ? ` (incl. ${viaText})` : ""} · {windowed ? `last ${WINDOW_DAYS} days` : "all polls (none in the last 120 days)"}
          {newest ? ` · newest ${fmtDate(newest)}` : ""}
        </p>
      </div>
      {list.length ? (
        <ol className="fc-nom-list">
          {list.map((c) => (
            <li key={c.name}>
              <span className="fc-nom-name">{c.name}</span>
              <span className="fc-nom-bar" aria-hidden="true">
                <i style={{ width: `${(c.pct / max) * 100}%`, background: `var(--${party})` }} />
              </span>
              <strong className="tabular">{c.pct.toFixed(1)}%</strong>
              <span className="muted small tabular">
                {c.polls} poll{c.polls === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">No primary polls in the file.</p>
      )}
    </div>
  );
}

export function NominationCards({ file, asOf }: { file: PollsFile; asOf: Date }) {
  return (
    <>
      <Card party="D" polls={file.primaries?.D ?? []} asOf={asOf} />
      <Card party="R" polls={file.primaries?.R ?? []} asOf={asOf} />
    </>
  );
}
