import { getSource } from "../../lib/sources";
import { DrillLink, ExtLink } from "../DrillLink";

export type CreditItem = {
  id: string;
  /** Exact dataset page or file, when known. */ url?: string | null;
  /** What it supplied ("County votes", "County outlines"). */ role: string;
};

/** Source block: each source with its role, licence, dataset link and as-of line. */
export function SourceCredit({ items, asOf, compact }: { items: CreditItem[]; asOf?: string | null; compact?: boolean }) {
  const seen = new Set<string>();
  const list = items.filter((i) => {
    const k = `${i.id}|${i.role}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!list.length) return null;
  return (
    <div className={`cm-source${compact ? " cm-source-compact" : ""}`}>
      {compact ? null : <h2 className="cm-source-title">Sources</h2>}
      <ul>
        {list.map((i) => {
          const s = getSource(i.id);
          return (
            <li key={`${i.id}|${i.role}`}>
              <span className="cm-source-role">{i.role}:</span>{" "}
              {s ? (
                <>
                  <DrillLink to={{ kind: "source", id: s.id }}>{s.name}</DrillLink>
                  {s.publisher ? <span className="muted"> ({s.publisher})</span> : null}
                  {". "}
                  {s.licenceUrl ? <ExtLink href={s.licenceUrl}>{s.licence}</ExtLink> : <span>{s.licence}</span>}
                  {". "}
                  <ExtLink href={i.url || s.url}>Dataset</ExtLink>
                </>
              ) : (
                <>
                  <DrillLink to={{ kind: "source", id: i.id }}>{i.id}</DrillLink>
                  {i.url ? (
                    <>
                      {". "}
                      <ExtLink href={i.url}>Dataset</ExtLink>
                    </>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {asOf ? <p className="muted small">{asOf}</p> : null}
    </div>
  );
}
