import type { Person } from "../../lib/datafiles";
import { ExtLink } from "../DrillLink";

const wikiTitle = (t: string) => encodeURIComponent(t.replace(/ /g, "_")).replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%2C/g, ",");

/** Links to the person's records elsewhere: Bioguide, Wikipedia, Wikidata, FEC, Ballotpedia. */
export function ExternalIds({ person }: { person: Person }) {
  const ids = person.ids ?? {};
  const items: { label: string; value: string; href: string }[] = [];
  if (ids.bioguide) items.push({ label: "Congressional Biographical Directory", value: ids.bioguide, href: `https://bioguide.congress.gov/search/bio/${encodeURIComponent(ids.bioguide)}` });
  if (ids.wikipedia) items.push({ label: "Wikipedia", value: ids.wikipedia, href: `https://en.wikipedia.org/wiki/${wikiTitle(ids.wikipedia)}` });
  if (ids.wikidata) items.push({ label: "Wikidata", value: ids.wikidata, href: `https://www.wikidata.org/wiki/${encodeURIComponent(ids.wikidata)}` });
  for (const f of ids.fec ?? []) items.push({ label: "Federal Election Commission", value: f, href: `https://www.fec.gov/data/candidate/${encodeURIComponent(f)}/` });
  if (ids.ballotpedia) items.push({ label: "Ballotpedia", value: ids.ballotpedia, href: `https://ballotpedia.org/${wikiTitle(ids.ballotpedia)}` });
  if (!items.length)
    return (
      <p className="cp-quiet">
        No outside records are linked for this person. Ids come from the congress-legislators crosswalk, which covers members of Congress; other candidates have none yet.
      </p>
    );
  return (
    <dl className="cp-ids">
      {items.map((it) => (
        <div key={`${it.label}-${it.value}`}>
          <dt>{it.label}</dt>
          <dd>
            <ExtLink href={it.href}>{it.value}</ExtLink>
          </dd>
        </div>
      ))}
    </dl>
  );
}
