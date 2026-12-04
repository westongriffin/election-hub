import { Fragment } from "react";
import { DrillLink } from "../DrillLink";
import { getSource } from "../../lib/sources";
import { SOURCE_SHORT } from "../../lib/maps-tables/refs";

/** "Sources: A, B and C." with each source a link to #/source/<id>. */
export function SourceLine({ ids, lead = "Sources", className }: { ids: string[]; lead?: string; className?: string }) {
  const list = [...new Set(ids)].filter((id) => getSource(id));
  if (!list.length) return null;
  return (
    <p className={`mt-sources${className ? ` ${className}` : ""}`}>
      {lead}:{" "}
      {list.map((id, i) => (
        <Fragment key={id}>
          {i > 0 ? (i === list.length - 1 ? " and " : ", ") : null}
          <DrillLink to={{ kind: "source", id }}>{SOURCE_SHORT[id] ?? getSource(id)!.name}</DrillLink>
        </Fragment>
      ))}
      .
    </p>
  );
}
