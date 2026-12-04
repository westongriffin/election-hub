import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { CountyGeo, CountyResults, Race } from "../../lib/datafiles";
import { countyStatePath, fetchJson, loadCountyInState, loadGeo, loadIndex, useData } from "../../lib/fetchData";
import { fmtInt, fmtMargin, fmtPct } from "../../lib/format";
import { hrefFor, type DatumRef } from "../../lib/links";
import { COUNTY_FILE_OFFICES, surname } from "../../lib/race-district/race";
import { LEAD_STEPS, fromByCounty, fromCountyFile, leadStep, pickCountyRows, type CountyLine, type CountyModel } from "../../lib/race-district/county";
import { DataStatus } from "../ErrorBoundary";
import { DrillLink } from "../DrillLink";
import { nameRef, votesRef } from "./refs";
import { TableScroll } from "./TableScroll";
import type { SourceEntry } from "./SourceBlock";

type Props = { race: Race; onSource?: (e: SourceEntry | null) => void };

const countyRef = (race: Race, fips: string): DatumRef => ({
  kind: "county",
  fips,
  office: COUNTY_FILE_OFFICES.has(race.office) ? race.office : null,
  year: race.year,
});

function leadText(m: CountyModel, l: CountyLine): string {
  if (l.lead < 0) return l.total ? "Tied" : "—";
  if (m.drPair && (l.lead === m.dIdx || l.lead === m.rIdx)) return fmtMargin(l.dr);
  const col = m.cols[l.lead];
  const short = col.cand ? col.cand.name.split(/\s+/).slice(-1)[0] : col.label;
  return `${short} +${(Math.round((l.pts ?? 0) * 10) / 10).toFixed(1)}`;
}

function describe(m: CountyModel, l: CountyLine): string {
  const parts = m.cols.map((c, i) => `${c.label} ${l.total ? fmtPct(((l.vals[i] ?? 0) / l.total) * 100) : "—"}`);
  return `${l.name}: ${parts.join(", ")}. ${leadText(m, l)}. ${fmtInt(l.total)} votes.`;
}

type SortKey = "name" | "total" | "lead" | number;

/** County map and table for one race. Says plainly when there are no county results for it. */
export function CountySection({ race, onSource }: Props) {
  const headingId = useId();
  const fromRace = !!race.byCounty && Object.keys(race.byCounty).length > 0;
  const fileOffice = COUNTY_FILE_OFFICES.has(race.office) && race.stage !== "primary" && !race.primaryParty && race.state !== "US";
  const index = useData(loadIndex, fromRace || !fileOffice ? null : "data/index.json");
  const indexSays = index.status === "ok" ? (index.data.county?.[race.office] ?? []).includes(race.year) : null;
  const wantFile = !fromRace && fileOffice && (index.status === "ok" ? indexSays === true : index.status === "missing" || index.status === "error");
  // This state's counties only (data/county/by-state/<office>/<ST>.json), not the national file of every county.
  const file = useData(() => loadCountyInState(race.office, race.year, race.state), wantFile ? `${countyStatePath(race.office, race.state)}#${race.year}` : null);

  const picked = file.status === "ok" ? pickCountyRows(race, file.data) : null;
  const geoPath = file.status === "ok" ? file.data.states?.[race.state]?.geo : undefined;
  const geoOk = !!geoPath && /^data\/geo\/[a-z0-9-]+\.json$/.test(geoPath);
  const covers = !fromRace && !picked?.rows ? (race.counties ?? []) : [];
  const needGeo = fromRace || !!picked?.rows || covers.length > 0;
  const geoKey = !needGeo ? null : geoOk ? geoPath! : `data/geo/counties-${race.state}.json`;
  const geo = useData<CountyGeo>(
    () =>
      geoOk
        ? fetchJson<CountyGeo>(geoPath!, { check: (d) => (d && typeof d === "object" && "counties" in d ? null : "Not an outline file.") })
        : loadGeo(race.state),
    geoKey,
  );
  const geoData = geo.status === "ok" ? geo.data : null;

  const model = useMemo<CountyModel | null>(() => {
    if (fromRace) return fromByCounty(race, geoData);
    if (file.status === "ok" && picked?.rows) return fromCountyFile(race, picked.rows, file.data, geoData);
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [race, fromRace, file.status, picked?.rows, geoData]);

  // Report the county source to the page's Source block.
  const entry: SourceEntry | null =
    file.status === "ok" && picked?.rows
      ? {
          id: file.data.states?.[race.state]?.src ?? file.data.src,
          what: "County results",
          url: file.data.states?.[race.state]?.url ?? file.data.url ?? null,
          note: file.data.note,
        }
      : null;
  useReport(onSource, entry);

  const heading = (
    <div className="rc-card-head">
      <h2 id={headingId}>Results by county</h2>
      {race.state === "AK" && geoOk ? <p className="rc-sub">Alaska reports by state House district, not borough.</p> : null}
    </div>
  );

  if (race.state === "US")
    return (
      <section className="card rc-card" aria-labelledby={headingId}>
        {heading}
        <p className="rc-note">
          State results are in the electoral-vote table above; every state's page has its own county map. The national county map is on the{" "}
          <DrillLink to={{ kind: "us", office: "president", year: race.year }}>{race.year} national view</DrillLink>.
        </p>
      </section>
    );

  let empty: string | null = null;
  if (!fromRace && !fileOffice) {
    empty =
      race.office === "house"
        ? "No county breakdown: the site has no county results for U.S. House districts (districts cross county lines, and the source files report by district)."
        : COUNTY_FILE_OFFICES.has(race.office)
          ? `No county breakdown for ${race.stage === "runoff" ? "runoffs" : "primaries"}: county results cover general elections only.`
          : "No county breakdown for this contest. County results for statewide and local contests come from precinct returns, which the site has for 2016 and later, and only where the source reports them.";
  } else if (!fromRace && indexSays === false) {
    empty = `No county results for ${race.officeLabel} in ${race.year} have been published to the site.`;
  } else if (file.status === "ok" && !picked?.rows) {
    empty = picked?.why ?? "No county results for this race.";
  }

  return (
    <section className="card rc-card" aria-labelledby={headingId}>
      {heading}
      {covers.length ? (
        <p className="rc-covers">
          {covers.length === 1 ? "This contest is in " : `This contest covers ${covers.length} counties: `}
          {covers.map((f, i) => (
            <span key={f}>
              {i > 0 ? (i === covers.length - 1 ? " and " : ", ") : ""}
              <DrillLink to={countyRef(race, f)}>
                {covers.length === 1 && race.place ? race.place : (geoData?.counties.find((c) => c.fips === f)?.name ?? `county ${f}`)}
              </DrillLink>
            </span>
          ))}
          .
        </p>
      ) : null}
      {empty ? (
        <p className="rc-note">
          {empty}
          {picked?.runoffInstead ? (
            <>
              {" "}
              <DrillLink to={{ kind: "race", id: `${race.id}-runoff` }}>County results of the runoff</DrillLink>
            </>
          ) : null}
        </p>
      ) : null}
      {!empty && !fromRace ? <DataStatus state={index.status === "loading" ? index : file} what="county results" retry={file.retry} /> : null}
      {model && model.lines.length ? (
        <CountyBody
          race={race}
          model={model}
          geo={geo.status === "ok" ? geo.data : null}
          geoState={geo}
          headingId={headingId}
          srcId={entry?.id ?? race.src}
        />
      ) : null}
      {model && file.status === "ok" ? <CountyNotes race={race} file={file.data} /> : null}
    </section>
  );
}

function useReport(cb: ((e: SourceEntry | null) => void) | undefined, e: SourceEntry | null) {
  const key = e ? `${e.id}|${e.url}` : "";
  // Report once per distinct entry; the page keeps it in state.
  useEffect(() => {
    cb?.(e);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

function CountyNotes({ race, file }: { race: Race; file: CountyResults }) {
  const info = file.states?.[race.state];
  const notes: string[] = [];
  if (info?.note) notes.push(info.note);
  if (info?.diffPct != null && Math.abs(info.diffPct) > 0.5 && !/add up|statewide/i.test(info.note ?? ""))
    notes.push(
      `County votes add up to ${info.diffPct > 0 ? "more" : "less"} than the statewide total by ${Math.abs(info.diffPct).toFixed(1)}% (the county source counts differently).`,
    );
  if (!notes.length) return null;
  return (
    <ul className="rc-notes-list">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

function CountyBody({
  race,
  model,
  geo,
  geoState,
  headingId,
  srcId,
}: {
  race: Race;
  model: CountyModel;
  geo: CountyGeo | null;
  geoState: { status: string };
  headingId: string;
  /** Source of the county figures (the sums in the footer open it). */
  srcId: string;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const [showAll, setShowAll] = useState(false);
  // "Fetterman led in 13": the count filters the table to those counties.
  const [ledBy, setLedBy] = useState<number | null>(null);
  const tableId = useId();
  const LIMIT = 20;
  const sorted = useMemo(() => {
    const val = (l: CountyLine): number | string => {
      if (sort.key === "name") return l.name;
      if (sort.key === "total") return l.total ?? -1;
      if (sort.key === "lead") return model.drPair ? (l.dr ?? -999) : (l.pts ?? -1);
      return l.total ? ((l.vals[sort.key] ?? 0) / l.total) * 100 : -1;
    };
    return [...model.lines].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
      return sort.desc ? -c : c;
    });
  }, [model, sort]);
  const lines = ledBy == null ? sorted : sorted.filter((l) => l.lead === ledBy);
  const unit = race.state === "AK" && model.lines[0]?.fips.startsWith("029") ? "districts" : "counties";
  const candRef = (i: number): DatumRef | null => {
    const c = model.cols[i].cand;
    return c ? votesRef(race, c) : null;
  };
  const th = (key: SortKey, label: ReactNode, cls?: string) => {
    const on = sort.key === key;
    return (
      <th scope="col" className={cls} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}>
        <button type="button" className="rc-sort" onClick={() => setSort({ key, desc: on ? !sort.desc : key !== "name" })}>
          {label}
          <span className="rc-sort-mark" aria-hidden="true">
            {on ? (sort.desc ? " ▼" : " ▲") : " ↕"}
          </span>
        </button>
      </th>
    );
  };
  const sum = model.cols.map((_, i) => model.lines.reduce((s, l) => s + (l.vals[i] ?? 0), 0) + (model.unassigned?.vals[i] ?? 0));
  const sumTotal = model.lines.reduce((s, l) => s + (l.total ?? 0), 0) + (model.unassigned?.total ?? 0);
  const won = new Set(model.lines.map((l) => l.lead));
  return (
    <>
      <p className="rc-sub rc-county-summary">
        <button
          type="button"
          className="rc-linkbtn"
          aria-pressed={ledBy == null}
          aria-controls={tableId}
          aria-label={`${model.lines.length} ${unit}: show every one in the table`}
          onClick={() => setLedBy(null)}
        >
          {model.lines.length}
        </button>{" "}
        {unit}.{" "}
        {model.cols
          .map((c, i) => ({ c, i, n: model.lines.filter((l) => l.lead === i).length }))
          .filter((x) => x.n > 0)
          .map((x, k, arr) => (
            <span key={x.c.key}>
              {x.c.cand && nameRef(x.c.cand, race) ? <DrillLink to={nameRef(x.c.cand, race)!}>{x.c.label}</DrillLink> : x.c.label} led in{" "}
              <button
                type="button"
                className="rc-linkbtn"
                aria-pressed={ledBy === x.i}
                aria-controls={tableId}
                aria-label={`${x.c.label} led in ${x.n}: show only those ${unit} in the table`}
                onClick={() => {
                  setLedBy((v) => (v === x.i ? null : x.i));
                  setShowAll(true);
                }}
              >
                {x.n}
              </button>
              {k < arr.length - 1 ? "; " : "."}
            </span>
          ))}
      </p>
      {ledBy != null ? (
        <p className="rc-note rc-county-filter" role="status">
          Showing the {lines.length} {unit} {model.cols[ledBy].label} led.{" "}
          <button type="button" className="rc-toggle" onClick={() => setLedBy(null)}>
            Show every {unit === "districts" ? "district" : "county"}
          </button>
        </p>
      ) : null}
      <div className={geo ? "rc-county-wide" : "rc-county-body"}>
        {geo ? (
          <CountyMap race={race} model={model} geo={geo} won={won} />
        ) : geoState.status === "loading" ? (
          <p className="rc-note">Loading the county map…</p>
        ) : (
          <p className="rc-note">The county outlines for this state are not available, so only the table is shown.</p>
        )}
        <TableScroll labelledBy={headingId}>
          <table className="rc-table rc-county-table" id={tableId}>
            <caption className="sr-only">County results; column headers sort the table</caption>
            <thead>
              <tr>
                {th("name", race.state === "AK" && model.lines[0]?.fips.startsWith("029") ? "District" : "County", "rc-sticky")}
                {model.cols.map((c, i) => th(i, c.cand ? `${surname(c.cand.name)}${c.key === "O" ? " and others" : ""}` : c.label))}
                {th("total", "Total")}
                {th("lead", "Lead")}
              </tr>
            </thead>
            <tbody>
              {(showAll ? lines : lines.slice(0, LIMIT)).map((l) => (
                <tr key={l.fips}>
                  <th scope="row" className="rc-sticky">
                    <DrillLink to={countyRef(race, l.fips)}>{l.name}</DrillLink>
                  </th>
                  {model.cols.map((c, i) => (
                    <td key={c.key} className={`rc-num${l.lead === i ? " rc-lead-cell" : ""}`}>
                      <DrillLink to={countyRef(race, l.fips)} className="rc-num-stack">
                        {fmtInt(l.vals[i])}
                        <span className="rc-cell-sub">{l.total ? fmtPct(((l.vals[i] ?? 0) / l.total) * 100) : "—"}</span>
                      </DrillLink>
                    </td>
                  ))}
                  <td className="rc-num">
                    <DrillLink to={countyRef(race, l.fips)}>{fmtInt(l.total)}</DrillLink>
                  </td>
                  <td className="rc-num">
                    <DrillLink to={countyRef(race, l.fips)}>{leadText(model, l)}</DrillLink>
                  </td>
                </tr>
              ))}
              {lines.length > LIMIT ? (
                <tr className="rc-more-row">
                  <th scope="row" colSpan={model.cols.length + 3}>
                    <button type="button" className="rc-toggle rc-sticky-btn" aria-expanded={showAll} onClick={() => setShowAll((x) => !x)}>
                      {showAll ? `Show the first ${LIMIT} only` : `Show all ${lines.length} (${lines.length - LIMIT} more)`}
                    </button>
                  </th>
                </tr>
              ) : null}
            </tbody>
            <tfoot>
              {model.unassigned ? (
                <tr>
                  <th scope="row" className="rc-sticky">
                    Not assigned to a county
                  </th>
                  {model.cols.map((c, i) => (
                    <td key={c.key} className="rc-num">
                      <DrillLink to={{ kind: "source", id: srcId }}>{fmtInt(model.unassigned!.vals[i])}</DrillLink>
                    </td>
                  ))}
                  <td className="rc-num">
                    <DrillLink to={{ kind: "source", id: srcId }}>{fmtInt(model.unassigned.total)}</DrillLink>
                  </td>
                  <td />
                </tr>
              ) : null}
              <tr>
                <th scope="row" className="rc-sticky">
                  Sum of counties
                </th>
                {model.cols.map((c, i) => (
                  <td key={c.key} className="rc-num">
                    <DrillLink
                      to={candRef(i) ?? { kind: "source", id: srcId }}
                      className="rc-num-stack"
                      aria-label={`${c.label}, sum of counties: ${fmtInt(sum[i])} votes, ${sumTotal ? fmtPct((sum[i] / sumTotal) * 100) : "—"}`}
                    >
                      {fmtInt(sum[i])}
                      <span className="rc-cell-sub">{sumTotal ? fmtPct((sum[i] / sumTotal) * 100) : "—"}</span>
                    </DrillLink>
                  </td>
                ))}
                <td className="rc-num">
                  <DrillLink to={{ kind: "source", id: srcId }} aria-label={`Sum of counties: ${fmtInt(sumTotal)} votes (the county source)`}>
                    {fmtInt(sumTotal)}
                  </DrillLink>
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </TableScroll>
      </div>
    </>
  );
}

function fillClass(model: CountyModel, l: CountyLine | undefined): string {
  if (!l || l.lead < 0 || !l.total) return l && l.total ? "rc-f-tie" : "rc-f-none";
  return `rc-f-${model.cols[l.lead].tone} rc-s${leadStep(l.pts)}`;
}

function CountyMap({ race, model, geo, won }: { race: Race; model: CountyModel; geo: CountyGeo; won: Set<number> }) {
  const hatch = useId().replace(/:/g, "");
  const [hover, setHover] = useState<string | null>(null);
  const byFips = useMemo(() => new Map(model.lines.map((l) => [l.fips, l])), [model]);
  const shown = hover ? geo.counties.find((c) => c.fips === hover) : null;
  const shownLine = hover ? byFips.get(hover) : undefined;
  const anyMissing = geo.counties.some((c) => !byFips.has(c.fips));
  const anyTie = model.lines.some((l) => l.lead < 0 && l.total);
  return (
    <figure className="rc-map">
      <svg viewBox={geo.viewBox} aria-hidden="true" focusable="false" onMouseLeave={() => setHover(null)}>
        <defs>
          <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" className="rc-hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="6" className="rc-hatch-line" />
          </pattern>
        </defs>
        {geo.counties.map((c) => {
          const l = byFips.get(c.fips);
          const cls = fillClass(model, l);
          return (
            <a key={c.fips} href={hrefFor(countyRef(race, c.fips))} tabIndex={-1} onMouseEnter={() => setHover(c.fips)} onFocus={() => setHover(c.fips)}>
              <title>{l ? describe(model, l) : `${c.name}: no results`}</title>
              <path d={c.d} className={`rc-county ${cls}`} style={cls === "rc-f-none" ? { fill: `url(#${hatch})` } : undefined} />
            </a>
          );
        })}
        {geo.borders ? <path d={geo.borders} className="rc-map-borders" /> : null}
        {shown ? <path d={shown.d} className="rc-map-hover" /> : null}
      </svg>
      <figcaption>
        <p className="rc-map-readout" aria-hidden="true">
          {shownLine
            ? describe(model, shownLine)
            : shown
              ? `${shown.name}: no results`
              : "Point at a county for its numbers; select it for the county page. The table below has every county."}
        </p>
        <div className="rc-legend">
          {model.cols.map((c, i) =>
            won.has(i) ? (
              <span className="rc-legend-item" key={c.key}>
                <span className="rc-legend-ramp" aria-hidden="true">
                  {[1, 2, 3, 4].map((s) => (
                    <i key={s} className={`rc-f-${c.tone} rc-s${s}`} />
                  ))}
                </span>
                {c.cand && nameRef(c.cand, race) ? <DrillLink to={nameRef(c.cand, race)!}>{c.label}</DrillLink> : c.label} ahead
              </span>
            ) : null,
          )}
          <span className="rc-legend-item rc-legend-steps">Shades: lead of {LEAD_STEPS.join(", ")} points</span>
          {anyTie ? (
            <span className="rc-legend-item">
              <i className="rc-legend-sw rc-f-tie" aria-hidden="true" />
              Tied
            </span>
          ) : null}
          {anyMissing ? (
            <span className="rc-legend-item">
              <svg className="rc-legend-sw" viewBox="0 0 12 12" aria-hidden="true">
                <rect width="12" height="12" style={{ fill: `url(#${hatch})` }} />
              </svg>
              No results
            </span>
          ) : null}
        </div>
      </figcaption>
    </figure>
  );
}
