import type { LiveStatus } from "../lib/liveStore";

function when(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function LiveBanner({ status, onOpen, active }: { status: LiveStatus; onOpen: () => void; active: boolean }) {
  const f = status.file;
  if (status.loading && !f) return null;
  if (!f) return null;
  const oa = f.openamerica;
  const states = Object.values(f.states).filter(
    (s) => s.senate?.some((c) => c.total != null) || s.governor?.total != null || (s.house && Object.values(s.house.districts).some((d) => d.total != null)),
  ).length;
  const official = Object.values(f.states).filter((s) => s.senate?.[0]?.source === "openamerica" || s.house?.source === "openamerica" || s.governor?.source === "openamerica").length;
  const state = oa?.final ? "All precincts reported" : oa?.live ? "Live" : oa?.stale ? "Live (feed lagging)" : "Unofficial";
  return (
    <div className={`live-banner${active ? " active" : ""}`}>
      <span className="live-pill">
        <span className="live-dot" aria-hidden="true" />
        <span role="status">
          {state}
          <span className="sr-only">: 2026 unofficial count, {states} states with vote counts</span>
        </span>
      </span>
      <span>
        2026 midterms, unofficial count: {states} states with vote counts so far. {official} come from official state election offices via{" "}
        <a href="https://openamerica.io/elections/" target="_blank" rel="noreferrer">
          Open America
        </a>{" "}
        (as of {when(oa?.asOf)}); the rest are compiled from{" "}
        <a href="https://en.wikipedia.org/wiki/2026_United_States_elections" target="_blank" rel="noreferrer">
          Wikipedia
        </a>{" "}
        (fetched {when(f.wikipedia?.fetchedAt ?? f.generatedAt)}). Race calls are media projections, not certified results.
        {status.error ? ` Feed error: ${status.error}.` : ""}
      </span>
      {!active ? (
        <button type="button" onClick={onOpen}>
          Open 2026
        </button>
      ) : null}
    </div>
  );
}
