import type { ReactNode } from "react";
import { getSource } from "../../lib/sources";
import { DrillLink } from "../DrillLink";
import "../../styles/series-local.css";

export type SourceUse = {
  /** Source id (aliases resolve). */
  id: string;
  /** What this source supplies on the page ("Registered voters, 2004–2024"). */
  what?: ReactNode;
  /** Exact file or page the numbers came from, when it differs from the source's landing page. */
  url?: string | null;
  /** Snapshot or build date, already formatted ("Dec 4, 2026", "October 2022"). */
  asOf?: string | null;
};

/**
 * The "Source" block every entity page ends with: each source's name (to #/source/<id>), publisher, licence, the exact
 * file or page, and the as-of date; then the working behind any computed figure.
 */
export function SourceBlock({ uses, working, id = "sec-source", children }: { uses: SourceUse[]; working?: ReactNode[]; id?: string; children?: ReactNode }) {
  return (
    <section className="card sl-source" aria-labelledby={`${id}-h`} id={id}>
      <h2 id={`${id}-h`}>Source</h2>
      <ul className="sl-source-list">
        {uses.map((u, i) => {
          const s = getSource(u.id);
          return (
            <li key={`${u.id}-${i}`}>
              {s ? (
                <>
                  <DrillLink to={{ kind: "source", id: s.id }} className="sl-source-name">
                    {s.name}
                  </DrillLink>
                  {s.publisher ? <span className="sl-muted"> · {s.publisher}</span> : null}
                  {u.what ? <div>{u.what}</div> : null}
                  <div className="sl-source-meta">
                    <span>
                      License:{" "}
                      {s.licenceUrl ? <DrillLink to={{ kind: "external", url: s.licenceUrl }}>{s.licence}</DrillLink> : s.licence}
                    </span>
                    <span>
                      {u.url ? "File" : "Where"}: <DrillLink to={{ kind: "external", url: u.url ?? s.url }}>{shortUrl(u.url ?? s.url)}</DrillLink>
                    </span>
                    {u.asOf ? <span>As of {u.asOf}</span> : null}
                  </div>
                </>
              ) : (
                <>
                  <DrillLink to={{ kind: "source", id: u.id }}>{u.id}</DrillLink>
                  {u.what ? <div>{u.what}</div> : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {working && working.length ? (
        <>
          <h3 className="sl-h3">How the figures are worked out</h3>
          <ul className="sl-working-list">
            {working.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      ) : null}
      {children}
    </section>
  );
}

/** "https://github.com/MEDSL/2024-elections-official/…/nc24.zip" -> "github.com/MEDSL/…/nc24.zip" (readable, still unique). */
export function shortUrl(url: string): string {
  const s = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (s.length <= 56) return s;
  const parts = s.split("/");
  if (parts.length <= 3) return `${s.slice(0, 53)}…`;
  return `${parts[0]}/${parts[1]}/…/${parts[parts.length - 1]}`;
}
