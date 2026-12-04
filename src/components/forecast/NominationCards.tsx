import { useMemo } from "react";
import type { PollsFile, PrimaryPoll } from "../../lib/forecast/types";
import { NOMINATION_WINDOW_DAYS, nominationStandings } from "../../lib/forecast/nomination";
import { getSource } from "../../lib/sources";
import { nameSlug } from "../../lib/links";
import { DrillLink } from "../DrillLink";
import { fmtDate } from "./shared";

const WINDOW_DAYS = NOMINATION_WINDOW_DAYS;
const TOP = 6;

type Summary = { list: { name: string; pct: number; polls: number }[]; used: number; windowed: boolean; newest: string | null; via: [string, number][] };

function summarize(polls: PrimaryPoll[], asOf: Date): Summary {
  // The shared rule (lib/forecast/nomination.ts), so these match #/2028/primaries and the candidate pages.
  const { list, used, windowed } = nominationStandings(polls, asOf, TOP);
  const newest = used.reduce<string | null>((a, p) => (a == null || p.end > a ? p.end : a), null);
  const via: Record<string, number> = {};
  for (const p of used) if (p.via) via[p.via] = (via[p.via] ?? 0) + 1;
  return {
    list,
    used: used.length,
    windowed,
    newest,
    via: Object.entries(via).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

function Card({ party, s, scaleMax, q }: { party: "D" | "R"; s: Summary; scaleMax: number; q: string }) {
  const name = party === "D" ? "Democratic" : "Republican";
  const primaries = { kind: "f2028" as const, sub: "primaries" as const, q };
  return (
    <div className="card span-6 fc-nom">
      <div className="card-head">
        <h2>
          <DrillLink to={primaries}>{name} nomination</DrillLink>
        </h2>
        <p className="tabular">
          <DrillLink to={primaries}>
            {s.used} poll{s.used === 1 ? "" : "s"}
          </DrillLink>
          {s.via.length ? (
            <>
              {" (incl. "}
              {s.via.map(([n, k], i) => {
                const src = getSource(n.toLowerCase()) ?? getSource(n);
                return (
                  <span key={n}>
                    {i > 0 ? ", " : ""}
                    {k} from {src ? <DrillLink to={{ kind: "source", id: src.id }}>{n}</DrillLink> : n}
                  </span>
                );
              })}
              {")"}
            </>
          ) : null}{" "}
          · {s.windowed ? `last ${WINDOW_DAYS} days` : `all polls (none in the last ${WINDOW_DAYS} days)`}
          {s.newest ? (
            <>
              {" "}
              · newest <DrillLink to={primaries}>{fmtDate(s.newest)}</DrillLink>
            </>
          ) : null}
        </p>
      </div>
      {s.list.length ? (
        <ol className="fc-nom-list fcm-nom-list">
          {s.list.map((c) => (
            <li key={c.name}>
              <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q }} className="fc-nom-name fcm-nom-name">
                {c.name}
              </DrillLink>
              <span className="fc-nom-bar" aria-hidden="true">
                <i style={{ width: `${(c.pct / scaleMax) * 100}%`, background: `var(--${party})` }} />
              </span>
              <DrillLink to={primaries} className="fcm-nom-pct" aria-label={`${c.name}: ${c.pct.toFixed(1)}% average, nomination polls and delegates`}>
                <strong className="tabular">{c.pct.toFixed(1)}%</strong>
              </DrillLink>
              <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q }} className="muted small tabular fcm-nom-polls">
                {c.polls} poll{c.polls === 1 ? "" : "s"}
              </DrillLink>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">No primary polls in the file.</p>
      )}
      <p className="muted small fcm-nom-scale">Bars share one scale across both parties (0 to {scaleMax}%).</p>
    </div>
  );
}

/** The two nomination averages, drawn on one shared scale so a 22% leader does not look like a 37% one. */
export function NominationCards({ file, asOf, q }: { file: PollsFile; asOf: Date; q: string }) {
  const d = useMemo(() => summarize(file.primaries?.D ?? [], asOf), [file, asOf]);
  const r = useMemo(() => summarize(file.primaries?.R ?? [], asOf), [file, asOf]);
  const top = Math.max(1, ...d.list.map((c) => c.pct), ...r.list.map((c) => c.pct));
  const scaleMax = Math.min(100, Math.ceil(top / 10) * 10);
  return (
    <>
      <Card party="D" s={d} scaleMax={scaleMax} q={q} />
      <Card party="R" s={r} scaleMax={scaleMax} q={q} />
    </>
  );
}
