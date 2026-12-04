import { useEffect, useMemo, useState } from "react";
import type { Person } from "../lib/datafiles";
import type { RouteOf } from "../lib/route";
import { navigate } from "../lib/route";
import { loadPersonFile, useData } from "../lib/fetchData";
import { officeLabel, stateLabel, type Crumb } from "../lib/links";
import { PARTY_NAME, fmtInt, partyVar } from "../lib/format";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { CareerTable, CHARTED } from "../components/person/CareerTable";
import { CareerTimeline } from "../components/person/CareerTimeline";
import { ExternalIds } from "../components/person/ExternalIds";
import { Relevance2028 } from "../components/person/Relevance2028";
import { SourceBlock, type SourceItem } from "../components/person/SourceBlock";
import { buildRows, findPerson, loadRaceFiles, nearMatches, notACandidacy, planRaces, type CareerRow } from "../components/person/personData";
import type { PartyCode } from "../lib/route";
import "../styles/candidate-party.css";

export type CandidatePageProps = { route: RouteOf<"candidate"> };

const searchWords = (slug: string) => slug.replace(/-[a-z]{2}(-\d+)?$/, "").replace(/-/g, " ");

/**
 * #/candidate/<slug> (or #/candidate/bioguide/<id>): one person, every race they ran in with result, votes, share and
 * margin, a career timeline, outside ids and their 2028 standing. Data: people.json, then the race files behind
 * Person.races (data/races/XX.json, data/statewide/XX.json).
 */
export default function CandidatePage({ route }: CandidatePageProps) {
  // One small shard of data/people/ (the person, a redirect target, namesakes for "Did you mean"), not all of people.json.
  const people = useData(() => loadPersonFile(route.slug, route.bioguide), route.bioguide ? `people:bioguide:${route.bioguide}` : `people:${route.slug}`);
  const lookup = people.status === "ok" ? findPerson(people.data, route.slug, route.bioguide) : null;
  const redirectTo = lookup && !lookup.person ? lookup.redirectTo : null;

  // Old or merged slugs: replace the address with the current one (no extra history entry).
  useEffect(() => {
    if (redirectTo) navigate({ page: "candidate", slug: redirectTo, bioguide: null }, { replace: true });
  }, [redirectTo]);

  const person = lookup?.person ?? null;
  usePageMeta(person ? personMeta(person) : people.status === "ok" && !redirectTo ? { title: "Candidate not found", crumbs: [{ label: "United States", href: "#/us" }, { label: "Candidate not found" }] } : null);

  if (people.status !== "ok") {
    return (
      <div className="app eh-page cp-page">
        <h1>{route.bioguide ? `Member of Congress ${route.bioguide}` : searchWords(route.slug)}</h1>
        <DataStatus state={people} what="the list of candidates" retry={people.retry} />
      </div>
    );
  }
  if (redirectTo) return <div className="app eh-page cp-page" aria-busy="true" />;
  if (!person) return <NotFound route={route} people={people.data} />;
  return <PersonView person={person} />;
}

function personMeta(p: Person): { title: string; crumbs: Crumb[] } {
  const crumbs: Crumb[] = [{ label: "United States", href: "#/us" }];
  const sts = p.states.filter((s) => s !== "US");
  if (sts.length === 1) crumbs.push({ label: stateLabel(sts[0]), href: `#/state/${sts[0]}` });
  crumbs.push({ label: p.name });
  return { title: `${p.name}${sts.length === 1 ? ` (${sts[0]})` : ""}`, crumbs };
}

function NotFound({ route, people }: { route: CandidatePageProps["route"]; people: import("../lib/datafiles").PeopleFile }) {
  const near = route.slug ? nearMatches(people, route.slug) : [];
  const q = route.bioguide ?? searchWords(route.slug);
  return (
    <div className="app eh-page cp-page">
      <h1>Candidate not found</h1>
      <p className="eh-lede">
        {route.bioguide ? (
          <>
            No candidate in the data has the Bioguide id <code>{route.bioguide}</code>. Ids come from the congress-legislators crosswalk and cover members of Congress who
            ran in a general election from 1976 on.
          </>
        ) : (
          <>
            No candidate has the address <code>{route.slug}</code>. Names may be spelled differently in the source, or the person may have run only in local
            contests, which have no candidate pages.
          </>
        )}
      </p>
      {near.length ? (
        <>
          <h2 className="cp-h2">Did you mean</h2>
          <ul className="cp-near">
            {near.map((p) => (
              <li key={p.id}>
                <DrillLink to={{ kind: "candidate", slug: p.id }}>{p.name}</DrillLink>{" "}
                <span className="cp-quiet">
                  {p.states.filter((s) => s !== "US").join(", ") || "National"} · {p.offices.map(officeLabel).join(", ")} · {p.span[0] === p.span[1] ? p.span[0] : `${p.span[0]}–${p.span[1]}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="eh-links">
        <DrillLink to={{ kind: "search", q }}>Search for “{q}”</DrillLink>
        <DrillLink to={{ kind: "us" }}>Past elections</DrillLink>
      </p>
    </div>
  );
}

function PersonView({ person }: { person: Person }) {
  const plan = useMemo(() => planRaces(person), [person]);
  const filesKey = `person:${plan.files.join(",")}`;
  const files = useData(() => loadRaceFiles(plan.files), plan.files.length ? filesKey : null);
  const rows: CareerRow[] | null = useMemo(() => (files.status === "ok" ? buildRows(person, plan, files.data) : null), [files, person, plan]);
  const states = person.states.filter((s) => s !== "US");
  const party = (person.party in PARTY_NAME ? person.party : "O") as PartyCode;
  const record = rows ? tally(rows) : null;
  // The record's counts filter the race table to the races won, lost or sent to a runoff.
  const [only, setOnly] = useState<"won" | "lost" | "advanced" | null>(null);
  const shownRows = rows && only ? rows.filter((r) => r.result === only && !notACandidacy(r)) : rows;
  const pick = (v: typeof only) => {
    setOnly(v);
    requestAnimationFrame(() => {
      const h = document.getElementById("cp-races-h");
      h?.scrollIntoView({ block: "start" });
      h?.focus({ preventScroll: true });
    });
  };
  const countBtn = (v: typeof only, n: number, words: string) => (
    <button type="button" className="cp-linkbtn" aria-pressed={only === v} aria-label={`${n} ${words}: show those races in the table`} onClick={() => pick(v)}>
      {fmtInt(n)}
    </button>
  );

  const sources: SourceItem[] = [{ id: "congress-legislators", what: "outside ids (Bioguide, Wikidata, FEC, Wikipedia, Ballotpedia)" }];
  if (rows) for (const r of rows) if (r.race?.src) sources.push({ id: r.race.src, url: r.race.url ?? null });
  const asOf = files.status === "ok" ? ([...files.data.generatedAt].sort().pop() ?? null) : null;

  return (
    <div className="app eh-page cp-page">
      <header className="cp-head">
        <h1>{person.name}</h1>
        <p className="cp-meta">
          <DrillLink to={{ kind: "party", party }} className="cp-party">
            <span className="cp-swatch" style={{ background: partyVar(party) }} aria-hidden="true" />
            {PARTY_NAME[party]}
          </DrillLink>
          <span aria-hidden="true"> · </span>
          {states.length ? (
            states.map((s, i) => (
              <span key={s}>
                {i ? ", " : ""}
                <DrillLink to={{ kind: "state", state: s }}>{stateLabel(s)}</DrillLink>
              </span>
            ))
          ) : (
            <DrillLink to={{ kind: "us" }}>National ticket</DrillLink>
          )}
          <span aria-hidden="true"> · </span>
          <span>
            <DrillLink to={{ kind: "year", year: person.span[0] }}>{person.span[0]}</DrillLink>
            {person.span[1] !== person.span[0] ? (
              <>
                –<DrillLink to={{ kind: "year", year: person.span[1] }}>{person.span[1]}</DrillLink>
              </>
            ) : null}
          </span>
        </p>
        <p className="cp-meta">
          Ran for{" "}
          {person.offices.map((o, i) => (
            <span key={o}>
              {i ? (i === person.offices.length - 1 ? " and " : ", ") : ""}
              <DrillLink to={{ kind: "office", office: o, state: states.length === 1 && o !== "president" ? states[0] : null }}>{officeLabel(o)}</DrillLink>
            </span>
          ))}
          {record ? (
            <>
              {" · "}
              {countBtn("won", record.won, "won")} won, {countBtn("lost", record.lost, "lost")} lost
              {record.advanced ? <>, {countBtn("advanced", record.advanced, "advanced to a runoff")} advanced to a runoff</> : null} of {countBtn(null, record.total, record.total === 1 ? "contest" : "contests")}{" "}
              contest{record.total === 1 ? "" : "s"}
              {record.notRuns ? ` (not counting ${record.notRuns} presidential write-in or elector's ${record.notRuns === 1 ? "vote" : "votes"})` : ""}
            </>
          ) : plan.files.length && files.status === "loading" ? (
            // Same length as the record, so the line does not wrap differently when the races arrive.
            <span aria-hidden="true"> · … won, … lost of … contests</span>
          ) : null}
        </p>
        {person.aliases?.length ? <p className="cp-quiet">Also listed in the sources as {person.aliases.join("; ")}.</p> : null}
      </header>

      <section aria-labelledby="cp-races-h" className={files.status === "loading" ? "cp-races-wait" : undefined}>
        <h2 id="cp-races-h" className="eh-section" tabIndex={-1}>
          Every race
        </h2>
        {plan.files.length === 0 ? <p className="cp-quiet">No races are listed for this person.</p> : null}
        <DataStatus state={files} what={`${person.name}'s race results`} retry={files.retry} />
        {rows ? (
          <>
            {files.status === "ok" && files.data.missing.length ? (
              <p className="cp-quiet">
                Some result files are not published yet ({files.data.missing.map((f) => f.replace("/", " ")).join(", ")}); those races are listed without numbers.
              </p>
            ) : null}
            <CareerTimeline rows={rows} />
            {only && shownRows ? (
              <p className="cp-filter" role="status">
                Showing the {fmtInt(shownRows.length)} {shownRows.length === 1 ? "race" : "races"} {only === "advanced" ? "that went to a runoff" : only}.{" "}
                <button type="button" className="eh-btn" onClick={() => setOnly(null)}>
                  Show every race
                </button>
              </p>
            ) : null}
            <CareerTable rows={shownRows ?? rows} name={person.name} />
            <p className="cp-quiet cp-note">
              Newest first. Margin is the gap to the runner-up for a winner, and to the winner otherwise. Presidential rows show the national popular vote; open the state contests
              for each state. Local contests are not linked to candidate pages.
            </p>
          </>
        ) : null}
      </section>

      {/* Optional (only for people in the 2028 polls) and loaded separately: below the race table, so it does not push
          the table down when it arrives. */}
      <Relevance2028 person={person} />

      <section aria-labelledby="cp-ids-h">
        <h2 id="cp-ids-h" className="eh-section">
          Records elsewhere
        </h2>
        <ExternalIds person={person} />
      </section>

      <p className="eh-links">
        {states.map((s) => (
          <DrillLink key={s} to={{ kind: "state", state: s, office: person.offices.find((o) => CHARTED.has(o)) ?? null }}>
            {stateLabel(s)} results
          </DrillLink>
        ))}
        <DrillLink to={{ kind: "search", q: person.name }}>Others named {person.name}</DrillLink>
      </p>

      <SourceBlock items={sources} asOf={asOf} note={<>Candidate list (people.json) matches names across sources; a person may appear twice if a source spells the name differently.</>} />
    </div>
  );
}

function tally(rows: CareerRow[]) {
  let won = 0;
  let lost = 0;
  let advanced = 0;
  let notRuns = 0;
  for (const r of rows) {
    // Write-in votes for president in a state, or a faithless elector's vote, are not a run for the office.
    if (notACandidacy(r)) {
      notRuns++;
      continue;
    }
    if (r.result === "won") won++;
    else if (r.result === "lost") lost++;
    else if (r.result === "advanced") advanced++;
  }
  return { won, lost, advanced, total: rows.length - notRuns, notRuns };
}
