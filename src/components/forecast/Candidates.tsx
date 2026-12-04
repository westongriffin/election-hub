import type { Candidate, CandidateStatus, PollsFile } from "../../lib/forecast/types";
import { nameSlug } from "../../lib/links";
import { DrillLink } from "../DrillLink";
import { fmtDate } from "./shared";

const WIKI = {
  D: "https://en.wikipedia.org/wiki/2028_Democratic_Party_presidential_primaries",
  R: "https://en.wikipedia.org/wiki/2028_Republican_Party_presidential_primaries",
} as const;
const FEC_LIST = "https://www.fec.gov/data/candidates/president/?election_year=2028";

const GROUPS: { status: Exclude<CandidateStatus, "interest">; label: string }[] = [
  { status: "declared", label: "Declared" },
  { status: "exploratory", label: "Exploratory committee" },
  { status: "unclear", label: "Status unclear" },
];

/** "$950", "$78K", "$1.2M". */
function money(n: number): string {
  if (n < 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (n < 999_500) return `$${Math.round(n / 1000)}K`;
  return `$${(n / 1_000_000).toFixed(n < 9_950_000 ? 1 : 0)}M`;
}

function Person({ c, party, q }: { c: Candidate; party: "D" | "R"; q: string }) {
  const raised = c.receipts != null && Number.isFinite(c.receipts) ? `${money(c.receipts)} raised` : null;
  return (
    <li>
      <strong>
        <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q }}>{c.name}</DrillLink>
      </strong>
      {c.role ? <span className="muted"> · {c.role}</span> : null}
      {c.announced || raised ? (
        <div className="muted small tabular">
          {c.announced ? (
            <>
              Announced <DrillLink to={{ kind: "external", url: WIKI[party] }}>{fmtDate(c.announced)}</DrillLink>
            </>
          ) : null}
          {c.announced && raised ? " · " : null}
          {raised ? (
            c.fecId ? (
              <DrillLink to={{ kind: "external", url: `https://www.fec.gov/data/candidate/${encodeURIComponent(c.fecId)}/` }}>{raised}</DrillLink>
            ) : (
              <DrillLink to={{ kind: "source", id: "fec" }}>{raised}</DrillLink>
            )
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Column({ party, list, q }: { party: "D" | "R"; list: Candidate[]; q: string }) {
  const running = GROUPS.map((g) => ({ ...g, people: list.filter((c) => c.status === g.status) })).filter((g) => g.people.length > 0);
  const interest = list.filter((c) => c.status === "interest");
  return (
    <section className="fc-cands-col" aria-label={party === "D" ? "Democratic candidates" : "Republican candidates"}>
      <h3 className={`fc-cands-party fc-cands-${party}`}>{party === "D" ? "Democrats" : "Republicans"}</h3>
      {running.length ? (
        running.map((g) => (
          <div key={g.status} className="fc-cands-group">
            <h4>
              {g.label} · {g.people.length}
            </h4>
            <ul className="fc-cands-list">
              {g.people.map((c) => (
                <Person key={c.name} c={c} party={party} q={q} />
              ))}
            </ul>
          </div>
        ))
      ) : (
        <p className="muted small">No declared candidates yet.</p>
      )}
      {interest.length ? (
        <p className="small fc-cands-interest">
          <span className="muted">Expressed interest:</span>{" "}
          {interest.map((c, i) => (
            <span key={c.name}>
              {i > 0 ? ", " : ""}
              <DrillLink to={{ kind: "f2028candidate", slug: nameSlug(c.name), q }}>{c.name}</DrillLink>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}

export function Candidates({ file, q }: { file: PollsFile; q: string }) {
  const c = file.candidates;
  if (!c) return null;
  // Credit FEC only when some candidate actually shows a fundraising figure.
  const hasReceipts = [...(c.D ?? []), ...(c.R ?? [])].some((p) => p.receipts != null && Number.isFinite(p.receipts));
  return (
    <div className="card span-12 fc-cands">
      <div className="card-head">
        <h2>Candidates</h2>
        <p>Declared, exploring or unclear, then those who have expressed interest</p>
      </div>
      <div className="fc-cands-grid">
        <Column party="D" list={c.D ?? []} q={q} />
        <Column party="R" list={c.R ?? []} q={q} />
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>
        From Wikipedia's primary articles (<DrillLink to={{ kind: "external", url: WIKI.D }}>Democratic</DrillLink>,{" "}
        <DrillLink to={{ kind: "external", url: WIKI.R }}>Republican</DrillLink>; <DrillLink to={{ kind: "source", id: "wikipedia-polls" }}>about this source</DrillLink>)
        {hasReceipts ? (
          <>
            ; fundraising from <DrillLink to={{ kind: "external", url: FEC_LIST }}>FEC filings</DrillLink> (<DrillLink to={{ kind: "source", id: "fec" }}>about this source</DrillLink>)
          </>
        ) : null}
        .
      </p>
    </div>
  );
}
