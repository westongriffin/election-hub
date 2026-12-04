import type { Person } from "../../lib/datafiles";
import { loadPolls2028, useData } from "../../lib/fetchData";
import type { Candidate, CandidateStatus, PollsFile } from "../../lib/forecast/types";
import { fmtDate, fmtInt, fmtPct, PARTY_NAME } from "../../lib/format";
import { nameSlug } from "../../lib/links";
import { STATE_TABLE } from "../../lib/route";
import { DrillLink, ExtLink } from "../DrillLink";

const STATUS_LABEL: Record<CandidateStatus, string> = {
  declared: "a declared candidate",
  exploratory: "exploring a run (exploratory committee)",
  unclear: "a possible candidate (status unclear)",
  interest: "a possible candidate (has expressed interest)",
};

export type Match2028 = {
  slug: string;
  name: string;
  party: "D" | "R" | null;
  cand: Candidate | null;
  matchups: number;
  nationalPolls: number;
  primary: { pct: number; pollster: string; end: string; url: string | null; polls: number } | null;
};

/** The person's 2028 slug, if their name appears in the 2028 poll file and nothing says it is someone else. */
export function match2028(person: Person, file: PollsFile): Match2028 | null {
  const keys = new Set([person.name, ...(person.aliases ?? [])].map(nameSlug));
  const hit = (name: string) => keys.has(nameSlug(name));
  const lists = file.candidates ?? { D: [], R: [] };
  let party: "D" | "R" | null = null;
  let cand: Candidate | null = null;
  for (const p of ["D", "R"] as const)
    for (const c of lists[p] ?? [])
      if (c?.name && hit(c.name)) {
        party = p;
        cand = c;
      }
  // A role naming a state the person never ran in means a different person with the same name.
  if (cand?.role && !person.states.includes("US")) {
    const named = STATE_TABLE.filter(([, n]) => new RegExp(`\\b${n}\\b`).test(cand!.role!)).map(([c]) => c);
    if (named.length && !named.some((c) => person.states.includes(c))) return null;
  }
  let name = cand?.name ?? null;
  let matchups = 0;
  let nationalPolls = 0;
  for (const m of file.matchups ?? []) {
    const c = (m.candidates ?? []).find((x) => hit(x.name));
    if (!c) continue;
    name ??= c.name;
    if (!party && (c.party === "D" || c.party === "R")) party = c.party;
    matchups += 1;
    nationalPolls += (m.national ?? []).length;
  }
  let primary: Match2028["primary"] = null;
  let primaryPolls = 0;
  for (const p of ["D", "R"] as const) {
    for (const poll of file.primaries?.[p] ?? []) {
      const r = (poll.results ?? []).find((x) => hit(x.name));
      if (!r) continue;
      name ??= r.name;
      party ??= p;
      primaryPolls += 1;
      if (!primary || poll.end > primary.end) primary = { pct: r.pct, pollster: poll.pollster, end: poll.end, url: poll.url, polls: 0 };
    }
  }
  if (!name) return null;
  if (primary) primary.polls = primaryPolls;
  return { slug: nameSlug(name), name, party, cand, matchups, nationalPolls, primary };
}

/** "2028" card on the candidate page: shown only when the person is in the 2028 poll file. */
export function Relevance2028({ person }: { person: Person }) {
  const polls = useData(loadPolls2028, "data/polls-2028.json");
  if (polls.status !== "ok") return null; // optional extra: stay quiet while loading or when the file is absent
  const m = match2028(person, polls.data);
  if (!m) return null;
  const page = { kind: "f2028candidate" as const, slug: m.slug };
  const partyName = m.party ? PARTY_NAME[m.party] : null;
  return (
    <section className="card cp-2028" aria-labelledby="cp-2028-h">
      <h2 id="cp-2028-h" className="cp-h2">
        2028 presidential race
      </h2>
      <ul className="cp-facts">
        {m.cand ? (
          <li>
            Listed as <DrillLink to={page}>{STATUS_LABEL[m.cand.status] ?? "a possible candidate"}</DrillLink>
            {partyName ? (
              <>
                {" "}
                for the <DrillLink to={{ kind: "f2028", sub: "primaries" }}>{partyName} nomination</DrillLink>
              </>
            ) : null}
            {m.cand.role ? <span className="cp-quiet"> ({m.cand.role})</span> : null}
            {m.cand.announced ? (
              <>
                , announced <DrillLink to={page}>{fmtDate(m.cand.announced)}</DrillLink>
              </>
            ) : null}
            .
          </li>
        ) : null}
        {m.primary ? (
          <li>
            Latest {partyName ? `${partyName} ` : ""}primary poll:{" "}
            <DrillLink to={page}>{fmtPct(m.primary.pct)}</DrillLink> ({m.primary.url ? <ExtLink href={m.primary.url}>{m.primary.pollster}</ExtLink> : m.primary.pollster}, {fmtDate(m.primary.end)}), in{" "}
            <DrillLink to={{ kind: "f2028", sub: "primaries" }}>
              {fmtInt(m.primary.polls)} primary poll{m.primary.polls === 1 ? "" : "s"}
            </DrillLink>{" "}
            so far.
          </li>
        ) : null}
        {m.matchups ? (
          <li>
            In <DrillLink to={page}>{fmtInt(m.matchups)} polled general-election matchup{m.matchups === 1 ? "" : "s"}</DrillLink> (
            <DrillLink to={{ kind: "f2028", sub: "national" }}>{fmtInt(m.nationalPolls)} national polls</DrillLink>).
          </li>
        ) : null}
        {m.cand?.fecId ? (
          <li>
            FEC filing <ExtLink href={`https://www.fec.gov/data/candidate/${encodeURIComponent(m.cand.fecId)}/`}>{m.cand.fecId}</ExtLink>
            {m.cand.receipts != null ? <>: ${fmtInt(m.cand.receipts)} raised</> : null}.
          </li>
        ) : null}
      </ul>
      <p>
        <DrillLink to={page}>{m.name}’s 2028 page</DrillLink>
        <span className="cp-quiet"> · matched by name</span>
      </p>
    </section>
  );
}
