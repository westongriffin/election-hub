import type { ReactNode } from "react";
import { fmtDate, fmtStamp } from "../../lib/format";
import { getSource } from "../../lib/sources";
import { DrillLink, ExtLink } from "../DrillLink";

/** A source to credit. When `id` is not (yet) in the registry, `fallback` is shown as an off-site link instead. */
export type SrcItem = {
  id: string;
  /** The exact page the numbers came from. */
  url?: string | null;
  /** What on this page comes from it. */
  what?: ReactNode;
  fallback?: { name: string; url: string; publisher?: string; licence?: string; licenceUrl?: string | null };
};

/**
 * A link to a source: #/source/<id> when the registry has it, else the fallback page off-site. Off-site fallbacks look
 * like data links (no accent color, no ↗; the link text still says it opens a new tab) unless `loud` is set.
 */
export function SrcLink({ id, fallback, children, loud }: { id: string; fallback?: SrcItem["fallback"]; children?: ReactNode; loud?: boolean }) {
  const s = getSource(id);
  if (s) return <DrillLink to={{ kind: "source", id: s.id }}>{children ?? s.name}</DrillLink>;
  if (fallback)
    return loud ? (
      <ExtLink href={fallback.url}>{children ?? fallback.name}</ExtLink>
    ) : (
      <DrillLink to={{ kind: "external", url: fallback.url }} className="f2d-xq">
        {children ?? fallback.name}
      </DrillLink>
    );
  return <DrillLink to={{ kind: "source" }}>{children ?? id}</DrillLink>;
}

/** The "Sources" block that ends each 2028 data page: name, publisher, license, link and the as-of time. */
export function Sources({ items, asOf, note, id = "f2d-sources" }: { items: SrcItem[]; asOf?: string | null; note?: ReactNode; id?: string }) {
  const seen = new Set<string>();
  const list = items.filter((it) => {
    const key = getSource(it.id)?.id ?? it.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (
    <section className="card f2d-sources" aria-labelledby={id}>
      <h2 id={id}>Sources</h2>
      <ul>
        {list.map((it) => {
          const s = getSource(it.id);
          const name = s?.name ?? it.fallback?.name ?? it.id;
          const publisher = s?.publisher ?? it.fallback?.publisher;
          const licence = s?.licence ?? it.fallback?.licence;
          const licenceUrl = s ? s.licenceUrl : (it.fallback?.licenceUrl ?? null);
          const page = it.url || s?.url || it.fallback?.url;
          return (
            <li key={it.id}>
              <SrcLink id={it.id} fallback={it.fallback} loud>
                {name}
              </SrcLink>
              {publisher ? <span className="f2d-quiet">, {publisher}</span> : null}
              {it.what ? <span className="f2d-quiet"> · {it.what}</span> : null}
              <span className="f2d-src-meta">
                {licence ? (
                  <>
                    License: {licenceUrl ? <ExtLink href={licenceUrl}>{licence.replace(/licence/gi, "license")}</ExtLink> : licence.replace(/licence/gi, "license")}
                  </>
                ) : (
                  "License not stated"
                )}
                {page ? (
                  <>
                    {" · "}
                    <ExtLink href={page}>{it.url && s && it.url !== s.url ? "page used" : "publisher's page"}</ExtLink>
                  </>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {asOf ? <p className="f2d-quiet">Data file built {asOf.length === 10 ? fmtDate(asOf) : fmtStamp(asOf)}.</p> : null}
      {note ? <p className="f2d-quiet">{note}</p> : null}
    </section>
  );
}
