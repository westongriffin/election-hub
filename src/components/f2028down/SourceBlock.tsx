import type { ReactNode } from "react";
import { DrillLink } from "../DrillLink";
import { fmtStamp } from "../../lib/format";
import { getSource } from "../../lib/sources";

export type SourceEntry = { id: string; what: string; url?: string | null; asOf?: string | null; note?: ReactNode };

const short = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The Source block the 2028 Senate, governor and House pages end with: each source, licence, link and as-of date. */
export function SourceBlock({ entries, children }: { entries: SourceEntry[]; children?: ReactNode }) {
  return (
    <section className="card db-card db-source" aria-labelledby="db-source-h">
      <h2 id="db-source-h" className="db-h2">
        Source
      </h2>
      {entries.map((e) => {
        const s = getSource(e.id);
        const url = e.url || s?.url;
        return (
          <dl key={`${e.id}|${e.what}`} className="db-source-facts">
            <dt>{e.what}</dt>
            <dd>
              <DrillLink to={{ kind: "source", id: s?.id ?? e.id }}>{s?.name ?? e.id}</DrillLink>
              {s?.publisher ? <span className="muted">, {s.publisher}</span> : null}
            </dd>
            {s ? (
              <>
                <dt>License</dt>
                <dd>{s.licenceUrl ? <DrillLink to={{ kind: "external", url: s.licenceUrl }}>{s.licence}</DrillLink> : s.licence}</dd>
              </>
            ) : null}
            {url ? (
              <>
                <dt>{e.url ? "Exact file or page" : "Where"}</dt>
                <dd className="db-break">
                  <DrillLink to={{ kind: "external", url }}>{short(url)}</DrillLink>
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
      {children}
    </section>
  );
}
