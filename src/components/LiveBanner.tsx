// The 2026 strip on history pages: one line, below the office and year controls, always the same height (a
// placeholder while public/live/2026.json loads), so nothing jumps. The file is rebuilt once a day at 7 a.m. Central
// until the count is final; the browser reads it once per visit and never polls.
import { useId, useState } from "react";
import { DrillLink } from "./DrillLink";
import { fmtStamp } from "../lib/format";
import { retryLive, type LiveStatus } from "../lib/liveStore";
import "../styles/history-page.css";

export function LiveBanner({
  status,
  onOpen,
  active,
  openLabel = "View 2026 results",
}: {
  status: LiveStatus;
  onOpen: () => void;
  active: boolean;
  /** Accessible name of the open button (its visible text is "View 2026", or "View" on phones). */
  openLabel?: string;
}) {
  const f = status.file;
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const cls = `hp-live${active ? " is-active" : ""}`;

  if (!f) {
    if (status.loading)
      return (
        <section className={`${cls} is-loading`} aria-label="2026 results" aria-busy="true">
          <div className="hp-live-line">
            <span className="hp-live-tag">2026</span>
            <span className="hp-live-text muted">Loading the unofficial 2026 count…</span>
          </div>
        </section>
      );
    return (
      <section className={`${cls} is-error`} aria-label="2026 results">
        <div className="hp-live-line" role="alert">
          <span className="hp-live-tag">2026</span>
          <span className="hp-live-text">The 2026 results could not be loaded{status.error ? ` (${status.error})` : ""}.</span>
          <button type="button" className="hp-live-btn" onClick={retryLive}>
            Try again
          </button>
        </div>
      </section>
    );
  }

  const oa = f.openamerica;
  const states = Object.values(f.states).filter(
    (s) => s.senate?.some((c) => c.total != null) || s.governor?.total != null || (s.house && Object.values(s.house.districts).some((d) => d.total != null)),
  ).length;
  const official = Object.values(f.states).filter((s) => s.senate?.[0]?.source === "openamerica" || s.house?.source === "openamerica" || s.governor?.source === "openamerica").length;
  const final = Boolean(oa?.final);
  const cadence = final ? "Final count; no longer updated" : "Updated daily at 7 a.m. Central until final";
  const cadenceShort = active ? (final ? "Final count" : "Daily 7 a.m. CT until final") : final ? "2026: final count" : "2026: daily 7 a.m. CT until final";

  return (
    <section className={cls} aria-label="2026 results">
      <div className="hp-live-line">
        <span className="hp-live-tag">
          2026 <span className="hp-wide-inline">{final ? "final" : "unofficial"}</span>
        </span>
        <span className="hp-live-text">
          <span className="hp-wide-inline">
            Midterm count in{" "}
            <DrillLink to={{ kind: "us", office: "house", year: 2026 }}>
              {states} state{states === 1 ? "" : "s"}
            </DrillLink>
            {" · "}
          </span>
          <span className="hp-cad-long">{cadence}</span>
          <span className="hp-cad-short">{cadenceShort}</span>
          <span className="hp-wide-inline">
            {" · last update "}
            <DrillLink to={{ kind: "source", id: "live-2026" }}>{fmtStamp(f.generatedAt)}</DrillLink>
          </span>
        </span>
        {!active ? (
          <button type="button" className="hp-live-btn" onClick={onOpen} aria-label={openLabel}>
            View<span className="hp-btn-wide"> 2026</span>
          </button>
        ) : (
          <button type="button" className="hp-live-btn" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
            Sources
          </button>
        )}
      </div>
      {active ? (
        <p className="hp-live-detail" id={detailId} hidden={!open}>
          <DrillLink to={{ kind: "source", id: "openamerica" }}>
            {official} state{official === 1 ? "" : "s"} from official state election offices via Open America
          </DrillLink>
          {oa?.asOf ? ` (as of ${fmtStamp(oa.asOf)})` : ""}; the rest from <DrillLink to={{ kind: "source", id: "wikipedia-live" }}>Wikipedia's results tables</DrillLink>
          {f.wikipedia?.fetchedAt ? ` (fetched ${fmtStamp(f.wikipedia.fetchedAt)})` : ""}. Race calls are media calls recorded on Wikipedia, not certified results.
          The page reads the file once per visit; reload after 7 a.m. Central for the next update.
        </p>
      ) : null}
    </section>
  );
}
