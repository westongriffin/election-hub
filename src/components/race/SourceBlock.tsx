import type { ReactNode } from "react";
import { getSource } from "../../lib/sources";
import { fmtStamp } from "../../lib/format";
import { DrillLink } from "../DrillLink";

export type SourceEntry = {
  /** Source id (Race.src, evSrc, CountyResults.src). */
  id: string;
  /** What this source supplied on the page ("Candidate votes", "Electoral votes", "County results"). */
  what: string;
  /** Exact page or file the numbers came from. */
  url?: string | null;
  /** When the site's copy was built (file generatedAt). */
  asOf?: string | null;
  note?: ReactNode;
};

const short = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The "Source" block every entity page ends with: source, publisher, licence, exact file, as-of date. */
export function SourceBlock({ entries, coverage, id = "rc-source" }: { entries: SourceEntry[]; coverage?: ReactNode; id?: string }) {
  // One row per source id + what (the same source may supply two things).
  const seen = new Set<string>();
  const list = entries.filter((e) => {
    const k = `${e.id}|${e.what}|${e.url ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <section className="card rc-card rc-source" aria-labelledby={id}>
      <h2 id={id}>Source</h2>
      {list.length === 0 ? <p className="rc-note">No source is recorded for these numbers.</p> : null}
      {list.map((e) => {
        const s = getSource(e.id);
        return (
          <dl className="rc-source-facts" key={`${e.id}|${e.what}|${e.url ?? ""}`}>
            <dt>{e.what}</dt>
            <dd>
              {s ? <DrillLink to={{ kind: "source", id: s.id }}>{s.name}</DrillLink> : <DrillLink to={{ kind: "source", id: e.id }}>{e.id}</DrillLink>}
              {s?.publisher ? <span className="rc-source-pub">, {s.publisher}</span> : null}
            </dd>
            {s ? (
              <>
                <dt>License</dt>
                <dd>{s.licenceUrl ? <DrillLink to={{ kind: "external", url: s.licenceUrl }}>{s.licence}</DrillLink> : s.licence}</dd>
              </>
            ) : null}
            {e.url || s?.url ? (
              <>
                <dt>{e.url ? "Exact file or page" : "Where"}</dt>
                <dd className="rc-break">
                  <DrillLink to={{ kind: "external", url: (e.url || s?.url)! }}>{short((e.url || s?.url)!)}</DrillLink>
                </dd>
              </>
            ) : null}
            {e.asOf ? (
              <>
                <dt>Site data as of</dt>
                <dd>{fmtStamp(e.asOf)}</dd>
              </>
            ) : null}
            {e.note ? (
              <>
                <dt>Note</dt>
                <dd>{e.note}</dd>
              </>
            ) : null}
          </dl>
        );
      })}
      {coverage ? <div className="rc-coverage">{coverage}</div> : null}
    </section>
  );
}
