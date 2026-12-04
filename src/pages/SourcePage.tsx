import { useEffect } from "react";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { RouteLink } from "../components/series/RouteLink";
import { loadIndex, useData } from "../lib/fetchData";
import { fmtInt, fmtStamp } from "../lib/format";
import { stateLabel } from "../lib/links";
import { navigate, type RouteOf } from "../lib/route";
import { localRoute } from "../lib/series-local/hrefs";
import { LOCAL_YEARS, loadLocalIndex } from "../lib/series-local/local";
import { SOURCE_CATEGORIES, SOURCE_DETAILS, type SourceDetail } from "../lib/series-local/sourceDetails";
import { SOURCES, SOURCE_ALIASES, getSource, type Source } from "../lib/sources";
import "../styles/series-local.css";

export type SourcePageProps = { route: RouteOf<"source"> };

const detailOf = (s: Source): SourceDetail | null => SOURCE_DETAILS[s.id] ?? null;

function Licence({ s }: { s: Source }) {
  return s.licenceUrl ? <DrillLink to={{ kind: "external", url: s.licenceUrl }}>{s.licence}</DrillLink> : <>{s.licence}</>;
}

/** One source in the list: name (to its page), publisher, coverage, licence and where it is used. */
function SourceCard({ s }: { s: Source }) {
  const d = detailOf(s);
  return (
    <article className="card eh-source sp-card" aria-labelledby={`src-${s.id}`}>
      <h3 id={`src-${s.id}`} className="sp-card-h">
        <DrillLink to={{ kind: "source", id: s.id }}>{s.name}</DrillLink>
      </h3>
      {s.publisher ? <p className="sl-muted small">{s.publisher}</p> : null}
      <dl className="eh-source-facts">
        <dt>Covers</dt>
        <dd>{s.coverage}</dd>
        <dt>License</dt>
        <dd>
          <Licence s={s} />
        </dd>
        {d?.usedBy.length ? (
          <>
            <dt>Used on</dt>
            <dd className="sp-used">
              {d.usedBy.slice(0, 3).map((u, i) => (
                <DrillLink key={i} to={u.to}>
                  {u.label}
                </DrillLink>
              ))}
            </dd>
          </>
        ) : null}
        {s.status === "planned" ? (
          <>
            <dt>Status</dt>
            <dd>Being added to the site</dd>
          </>
        ) : null}
      </dl>
    </article>
  );
}

/** Gaps in the local data by year, from data/local/index.json: each state opens its (empty) page, which explains why. */
function LocalGaps() {
  const ix = useData(loadLocalIndex, "data/local/index.json");
  if (ix.status !== "ok") return null;
  const d = ix.data;
  const row = (label: string, list: string[] | undefined, y: number) =>
    list?.length ? (
      <li key={`${label}-${y}`}>
        <strong>
          {y}, {label}:
        </strong>{" "}
        {list.map((st, i) => (
          <span key={st}>
            <RouteLink route={localRoute(st, y)} aria-label={`${stateLabel(st)} ${y}`}>
              {st}
            </RouteLink>
            {i < list.length - 1 ? ", " : ""}
          </span>
        ))}
      </li>
    ) : null;
  return (
    <>
      <h3 className="sl-h3">Coverage by year</h3>
      <ul className="sp-list">
        {LOCAL_YEARS.map((y) =>
          d.totals?.[String(y)] ? (
            <li key={y}>
              <DrillLink to={{ kind: "year", year: y }}>{y}</DrillLink>: {fmtInt(d.totals[String(y)].races)} races in {d.totals[String(y)].states} states
            </li>
          ) : null,
        )}
      </ul>
      <h3 className="sl-h3">States with no local races</h3>
      <ul className="sp-list">
        {LOCAL_YEARS.map((y) => row("returns not published", d.notPublished?.[String(y)], y))}
        {LOCAL_YEARS.map((y) => row("no local contests in the returns", d.noLocalRows?.[String(y)], y))}
      </ul>
      <p className="sl-muted small">Index built {fmtStamp(d.generatedAt)}.</p>
    </>
  );
}

function SourceDetailPage({ s }: { s: Source }) {
  const d = detailOf(s);
  const ix = useData(loadIndex, "data/index.json");
  const aliases = Object.entries(SOURCE_ALIASES)
    .filter(([, v]) => v === s.id)
    .map(([k]) => k);
  const cat = d ? SOURCE_CATEGORIES.find((c) => c.key === d.category)?.label : null;
  return (
    <div className="app eh-page sl-page">
      <h1>{s.name}</h1>
      <p className="eh-lede">
        {s.publisher ? <>Published by {s.publisher}. </> : null}
        {s.coverage}
      </p>
      <section className="card sl-card" aria-labelledby="sp-facts-h">
        <h2 id="sp-facts-h" className="sl-h3">
          At a glance
        </h2>
        <dl className="eh-source-facts">
          <dt>License</dt>
          <dd>
            <Licence s={s} />
          </dd>
          <dt>Where</dt>
          <dd>
            <DrillLink to={{ kind: "external", url: s.url }}>{s.url.replace(/^https?:\/\//, "")}</DrillLink>
          </dd>
          {cat ? (
            <>
              <dt>Kind</dt>
              <dd>{cat}</dd>
            </>
          ) : null}
          <dt>Status</dt>
          <dd>{s.status === "planned" ? "Being added to the site" : "In use"}</dd>
          <dt>Id</dt>
          <dd>
            <code>{s.id}</code>
            {aliases.length ? <span className="sl-muted"> (also written {aliases.map((a) => `“${a}”`).join(", ")})</span> : null}
          </dd>
          {ix.status === "ok" ? (
            <>
              <dt>As of</dt>
              <dd>Data files last built {fmtStamp(ix.data.generatedAt)}</dd>
            </>
          ) : null}
        </dl>
        {s.notes ? <p className="sp-notes">{s.notes}</p> : null}
      </section>

      {d ? (
        <div className="sp-grid">
          <section className="card sl-card" aria-labelledby="sp-fields-h">
            <h2 id="sp-fields-h" className="sl-h3">
              What the site takes from it
            </h2>
            <ul className="sp-list">
              {d.fields.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            {d.files?.length ? (
              <>
                <h3 className="sl-h3">Data files built from it</h3>
                <ul className="sp-list sp-files">
                  {d.files.map((f) => (
                    <li key={f}>
                      <code>{f}</code>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
          <section className="card sl-card" aria-labelledby="sp-gaps-h">
            <h2 id="sp-gaps-h" className="sl-h3">
              Known gaps
            </h2>
            {d.gaps?.length ? (
              <ul className="sp-list">
                {d.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            ) : (
              <p className="sl-muted">None recorded beyond the coverage above.</p>
            )}
            {s.id === "medsl-local" ? <LocalGaps /> : null}
          </section>
          <section className="card sl-card" aria-labelledby="sp-used-h">
            <h2 id="sp-used-h" className="sl-h3">
              Pages that use it
            </h2>
            {d.usedBy.length ? (
              <ul className="sp-list">
                {d.usedBy.map((u, i) => (
                  <li key={i}>
                    <DrillLink to={u.to}>{u.label}</DrillLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sl-muted">No page shows its numbers yet.</p>
            )}
          </section>
        </div>
      ) : null}
      <p className="eh-links">
        <DrillLink to={{ kind: "source" }}>Every data source</DrillLink>
      </p>
    </div>
  );
}

/** #/source lists every data source by kind; #/source/<id> shows one (aliases such as "klarner" redirect to the canonical id). */
export default function SourcePage({ route }: SourcePageProps) {
  const s = route.id ? getSource(route.id) : null;
  usePageMeta(
    route.id
      ? s
        ? { title: `${s.name} · Source`, crumbs: [{ label: "Sources", href: "#/source" }, { label: s.name }] }
        : { title: "Unknown source" }
      : { title: "Data sources" },
  );
  // An alias ("klarner") is the same page as its canonical id ("slers").
  useEffect(() => {
    if (s && route.id && s.id !== route.id) navigate({ page: "source", id: s.id }, { replace: true });
  }, [s, route.id]);

  if (route.id && !s) {
    return (
      <div className="app eh-page">
        <h1>Unknown source “{route.id}”</h1>
        <p className="eh-lede">
          No source has that id. <DrillLink to={{ kind: "source" }}>See every source</DrillLink>.
        </p>
      </div>
    );
  }
  if (s) return <SourceDetailPage s={s} />;

  const used = SOURCES.filter((x) => x.status !== "planned");
  const planned = SOURCES.filter((x) => x.status === "planned");
  const uncategorised = used.filter((x) => !detailOf(x));
  return (
    <div className="app eh-page sl-page">
      <h1>Data sources</h1>
      <p className="eh-lede">
        Every number on this site comes from one of these {used.length} sources and keeps its source's terms. Results pages end with a Source block naming the exact file,
        its licence and its date; each name there opens the page for that source, with the fields used, the known gaps and the pages that show it.
      </p>
      <nav aria-label="Kinds of source" className="sp-toc">
        <ul>
          {SOURCE_CATEGORIES.map((c) => {
            const n = used.filter((x) => detailOf(x)?.category === c.key).length;
            return n ? (
              <li key={c.key}>
                <button type="button" className="sl-linkbtn" onClick={() => document.getElementById(`cat-${c.key}`)?.focus()}>
                  {c.label} <span className="sl-muted">({n})</span>
                </button>
              </li>
            ) : null;
          })}
        </ul>
      </nav>
      {SOURCE_CATEGORIES.map((c) => {
        const list = used.filter((x) => detailOf(x)?.category === c.key);
        return list.length ? (
          <section key={c.key} aria-labelledby={`cat-${c.key}`}>
            <h2 className="eh-section" id={`cat-${c.key}`} tabIndex={-1}>
              {c.label}
            </h2>
            <div className="eh-source-grid">
              {list.map((x) => (
                <SourceCard key={x.id} s={x} />
              ))}
            </div>
          </section>
        ) : null;
      })}
      {uncategorised.length ? (
        <section aria-labelledby="cat-other">
          <h2 className="eh-section" id="cat-other">
            Other sources
          </h2>
          <div className="eh-source-grid">
            {uncategorised.map((x) => (
              <SourceCard key={x.id} s={x} />
            ))}
          </div>
        </section>
      ) : null}
      {planned.length ? (
        <section aria-labelledby="cat-planned">
          <h2 className="eh-section" id="cat-planned">
            Being added
          </h2>
          <div className="eh-source-grid">
            {planned.map((x) => (
              <SourceCard key={x.id} s={x} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
