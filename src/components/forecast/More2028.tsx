import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { withLive2026House } from "../../lib/downballot/model";
import type { LiveFile } from "../../lib/live";
import { getSnapshot as liveSnapshot, startLive, subscribe as liveSubscribe } from "../../lib/liveStore";
import type { Downballot2028, ForecastHistory, MarketsFile, Primaries2028 } from "../../lib/datafiles";
import { loadDownballot2028, loadForecastHistory, loadMarkets, loadPrimaries2028, useData, type DataState } from "../../lib/fetchData";
import type { Forecast } from "../../lib/forecast/types";
import { fmtChance, fmtDate, fmtInt } from "../../lib/format";
import { F2028_LABELS, stateLabel, type DatumRef } from "../../lib/links";
import type { F2028Plain } from "../../lib/route";
import { DrillLink } from "../DrillLink";
import { marginText, type Sides } from "./shared";

/** True once the element has come within 600 px of the viewport (the extra files load only then). */
function useNear<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

/** A line from a loaded file, or a plain note while it loads or when it is missing. */
function line<T>(st: DataState<T>, f: (d: T) => string | null): string {
  if (st.status === "ok") return f(st.data) ?? "No summary in the file yet.";
  if (st.status === "missing") return "Not published yet.";
  if (st.status === "error") return "Summary unavailable right now; the page has the details.";
  return "Loading the latest numbers…";
}

function historyLine(h: ForecastHistory, fc: Forecast, sides: Sides): string | null {
  const snaps = h.snapshots ?? [];
  if (!snaps.length) return null;
  const key = snaps[snaps.length - 1].matchups.some((m) => m.key === fc.matchup.key) ? fc.matchup.key : snaps[snaps.length - 1].defaultKey;
  const pts = snaps.map((s) => ({ date: s.date, m: s.matchups.find((m) => m.key === key) })).filter((p): p is { date: string; m: NonNullable<typeof p.m> } => !!p.m);
  if (!pts.length) return null;
  const last = pts[pts.length - 1];
  const target = new Date(`${last.date}T12:00:00Z`).getTime() - 30 * 86_400_000;
  const prev = [...pts].reverse().find((p) => new Date(`${p.date}T12:00:00Z`).getTime() <= target) ?? pts[0];
  const same = key === fc.matchup.key;
  const dn = same ? sides.D.short : "Democrat";
  const rn = same ? sides.R.short : "Republican";
  const fav = (m: typeof last.m) => (m.pDwin >= m.pRwin ? `${dn} ${fmtChance(m.pDwin)}` : `${rn} ${fmtChance(m.pRwin)}`);
  // Snapshots are the model from polls alone (no swings or picks).
  const label = same ? "Polls only: " : `${last.m.label}, polls only: `;
  return prev === last ? `${label}${fav(last.m)} on ${fmtDate(last.date)} (${pts.length} day${pts.length === 1 ? "" : "s"} saved).` : `${label}${fav(last.m)} on ${fmtDate(last.date)}, ${fav(prev.m)} on ${fmtDate(prev.date)}.`;
}

function marketsLine(m: MarketsFile): string | null {
  const party = m.markets.find((x) => x.group === "party" && x.source === "Polymarket") ?? m.markets.find((x) => x.group === "party");
  if (!party) return null;
  const top = [...party.outcomes].sort((a, b) => b.price - a.price).slice(0, 2);
  return `${party.source}, which party wins: ${top.map((o) => `${o.name} ${fmtChance(o.price)}`).join(", ")} (read ${fmtDate(party.updated)}). Market prices, not this model.`;
}

function primariesLine(p: Primaries2028): string | null {
  const dated = [
    ...p.D.contests.filter((c) => c.date).map((c) => ({ ...c, party: "Democratic" })),
    ...p.R.contests.filter((c) => c.date).map((c) => ({ ...c, party: "Republican" })),
  ].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const first = dated[0];
  const head = first ? `First contest: ${stateLabel(first.state)} ${first.party} ${first.type === "caucus" ? "caucuses" : "primary"}, ${fmtDate(first.date)}` : "No contest dates set yet";
  const del = [
    p.D.toWin ? `${fmtInt(p.D.toWin)} pledged delegates win the Democratic nomination` : null,
    p.R.toWin ? `${fmtInt(p.R.toWin)} the Republican (estimate)` : null,
  ]
    .filter(Boolean)
    .join("; ");
  return del ? `${head}. ${del}.` : `${head}.`;
}

function seatsLine(d: Downballot2028, chamber: "senate" | "house" | "governor", live: LiveFile | null): string | null {
  const seats = chamber === "house" ? withLive2026House(d.house ?? [], live) : (d[chamber] ?? []);
  if (chamber === "house") {
    // Same rule as #/2028/house and the 2026 balance of power: a called race or a leader counts for that party.
    const held = { D: 0, R: 0 } as Record<string, number>;
    let open = 0;
    for (const s of seats) {
      if (s.incumbent?.party) held[s.incumbent.party] = (held[s.incumbent.party] ?? 0) + 1;
      else open++;
    }
    return `${seats.length} seats; the 2026 results give ${held.D ?? 0} D and ${held.R ?? 0} R${open ? `, ${open} undecided or in a runoff` : ""} (unofficial). Editable map with 218 to control.`;
  }
  const hold = d.holdovers?.[chamber] ?? {};
  const not = Object.entries(hold)
    .filter(([, n]) => n > 0)
    .map(([p, n]) => `${n} ${p}`)
    .join(", ");
  return `${seats.length} ${chamber === "senate" ? "seats" : "governorships"} up${not ? `; not up: ${not}` : ""}. Editable map.`;
}

type Item = { sub: F2028Plain | "senate" | "house" | "governor"; text: ReactNode; extra?: string };

/** "More 2028": a link to every 2028 page, each with a one-line live summary where it is cheap to compute. */
export function More2028({ fc, sides, q }: { fc: Forecast; sides: Sides; q: string }) {
  const [ref, near] = useNear<HTMLDivElement>();
  const history = useData(loadForecastHistory, near ? "data/forecast-history.json" : null);
  const markets = useData(loadMarkets, near ? "data/markets.json" : null);
  const primaries = useData(loadPrimaries2028, near ? "data/primaries-2028.json" : null);
  const down = useData(loadDownballot2028, near ? "data/downballot-2028.json" : null);
  const houseUndecided = down.status === "ok" && (down.data.house ?? []).some((s) => s.prior?.year === 2026 && !s.prior.winner);
  useEffect(() => {
    if (houseUndecided) startLive();
  }, [houseUndecided]);
  const live = useSyncExternalStore(liveSubscribe, liveSnapshot, liveSnapshot);

  const tp = fc.tippingPoint ? fc.units.find((u) => u.code === fc.tippingPoint) : null;
  const items: Item[] = [
    {
      sub: "national",
      text:
        fc.national.margin != null
          ? `Weighted average ${marginText(fc.national.margin, sides)} from ${fc.national.polls} national poll${fc.national.polls === 1 ? "" : "s"}; the trend over time and how the model's ${marginText(fc.nationalMargin, sides)} is built.`
          : `No national polls of this pairing; the model uses ${marginText(fc.nationalMargin, sides)}. Trend chart of every matchup.`,
    },
    { sub: "history", text: line(history, (h) => historyLine(h, fc, sides)) },
    {
      sub: "ev",
      text: tp
        ? `Tipping point: ${tp.name} (${marginText(tp.margin, sides)}). The states ranked from safest to closest, and the paths to 270.`
        : "No tipping point in this scenario. The states ranked from safest to closest, and the paths to 270.",
    },
    {
      sub: "odds",
      text: `${sides.D.short} electoral votes, 80% range ${Math.round(fc.sims.p10D)}–${Math.round(fc.sims.p90D)}; 269–269 tie ${fmtChance(fc.sims.pTie)}. Landslides, splits and other scenario odds.`,
    },
    { sub: "approval", text: "Approval and favorability averages for Donald Trump, JD Vance, Congress and the Supreme Court, with every poll." },
    { sub: "markets", text: line(markets, marketsLine) },
    { sub: "primaries", text: line(primaries, primariesLine) },
    { sub: "senate", text: line(down, (d) => seatsLine(d, "senate", null)) },
    { sub: "house", text: line(down, (d) => seatsLine(d, "house", live.file)) },
    { sub: "governor", text: line(down, (d) => seatsLine(d, "governor", null)) },
  ];
  const TITLES: Partial<Record<Item["sub"], string>> = { national: "Poll trend and national average", ev: "Electoral votes, snake chart and paths to 270", odds: "Odds and scenarios" };

  return (
    <div className="card span-12 fcm-more" ref={ref}>
      <div className="card-head">
        <h2>More 2028</h2>
        <p>Every 2028 page carries this scenario.</p>
      </div>
      <ul className="fcm-more-list">
        {items.map((it) => {
          const to: DatumRef = { kind: "f2028", sub: it.sub, q };
          return (
            <li key={it.sub}>
              <DrillLink to={to} className="fcm-more-card">
                <span className="fcm-more-title">{TITLES[it.sub] ?? F2028_LABELS[it.sub]}</span>
                <span className="fcm-more-text">{it.text}</span>
              </DrillLink>
            </li>
          );
        })}
        <li>
          <DrillLink to={{ kind: "office", office: "president" }} className="fcm-more-card">
            <span className="fcm-more-title">Past presidential results</span>
            <span className="fcm-more-text">Every state, 1976–2024, with county maps for past elections.</span>
          </DrillLink>
        </li>
      </ul>
    </div>
  );
}
