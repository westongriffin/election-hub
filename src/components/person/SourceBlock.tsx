import type { ReactNode } from "react";
import { fmtDate, fmtStamp } from "../../lib/format";
import { getSource } from "../../lib/sources";
import { DrillLink, ExtLink } from "../DrillLink";
import "../../styles/candidate-party.css";

export type SourceItem = {
  /** SourceId (aliases resolve through getSource). */
  id: string;
  /** The exact page or file the numbers came from, when it differs from the source's landing page. */
  url?: string | null;
  /** What on this page comes from it ("2016-2024 U.S. House results"). */
  what?: ReactNode;
};

/**
 * The "Source" block that ends every entity page: each source by name (linked to #/source/<id>), its publisher,
 * licence and link, plus when the data file was built. Deduplicates by resolved source id.
 */
export function SourceBlock({ items, asOf, note, heading = "Sources" }: { items: SourceItem[]; /** ISO timestamp (or date) the data files were built. */ asOf?: string | null; note?: ReactNode; heading?: string }) {
  const seen = new Map<string, SourceItem & { key: string }>();
  for (const it of items) {
    const s = getSource(it.id);
    const key = s?.id ?? it.id;
    if (!seen.has(key)) seen.set(key, { ...it, key });
  }
  const list = [...seen.values()];
  return (
    <section className="card cp-sources" aria-labelledby="cp-sources-h">
      <h2 id="cp-sources-h" className="cp-h2">
        {heading}
      </h2>
      {list.length === 0 ? <p className="cp-quiet">No source is recorded for these numbers.</p> : null}
      <ul className="cp-source-list">
        {list.map((it) => {
          const s = getSource(it.id);
          if (!s)
            return (
              <li key={it.key}>
                <code>{it.id}</code> <span className="cp-quiet">(not in the source registry)</span>
                {it.url ? (
                  <>
                    {" · "}
                    <ExtLink href={it.url}>source page</ExtLink>
                  </>
                ) : null}
              </li>
            );
          return (
            <li key={it.key}>
              <DrillLink to={{ kind: "source", id: s.id }}>{s.name}</DrillLink>
              {s.publisher ? <span className="cp-quiet">, {s.publisher}</span> : null}
              {it.what ? <span className="cp-quiet"> · {it.what}</span> : null}
              <span className="cp-source-meta">
                License: {s.licenceUrl ? <ExtLink href={s.licenceUrl}>{s.licence}</ExtLink> : s.licence}
                {" · "}
                <ExtLink href={it.url || s.url}>{it.url && it.url !== s.url ? "page used" : "publisher's page"}</ExtLink>
              </span>
            </li>
          );
        })}
      </ul>
      {asOf ? <p className="cp-quiet cp-asof">Data files built {asOf.length === 10 ? fmtDate(asOf) : fmtStamp(asOf)}.</p> : null}
      {note ? <p className="cp-quiet cp-asof">{note}</p> : null}
    </section>
  );
}
