import { useId, useMemo } from "react";
import type { RouteOf } from "../lib/route";
import { AT_LARGE } from "../lib/route";
import type { Race } from "../lib/datafiles";
import { loadRaces, useData } from "../lib/fetchData";
import { districtLabel, districtShort, stateLabel, type Crumb } from "../lib/links";
import { fmtInt, partyVar } from "../lib/format";
import { isUnofficial, raceMargin, raceSortKey, sortCands, type SeatChain } from "../lib/race-district/race";
import { DrillLink } from "../components/DrillLink";
import { usePageMeta } from "../components/Shell";
import { DataStatus } from "../components/ErrorBoundary";
import { CandName } from "../components/race/CandidateTable";
import { RaceList, Winners } from "../components/race/SeatHistory";
import { SourceBlock, type SourceEntry } from "../components/race/SourceBlock";
import { TableScroll } from "../components/race/TableScroll";
import "../styles/race-district.css";

export type DistrictPageProps = { route: RouteOf<"district"> };

type EraInfo = { era: number | null; races: Race[]; years: [number, number] };

const eraName = (e: number | null) => (e == null ? "Map not recorded" : `${e} map`);

function crumbs(code: string, era: number | null): Crumb[] {
  const st = code.split("-")[0];
  return [
    { label: "United States", href: "#/us" },
    { label: stateLabel(st), href: `#/state/${st}?office=house` },
    { label: "U.S. House", href: `#/state/${st}/office/house` },
    { label: `${districtShort(code)}${era ? ` (${era} map)` : ""}` },
  ];
}

/** #/district/XX-NN[?era=YYYY]: one House district, its winners and every contest on each map, with the previous and next maps. */
export default function DistrictPage({ route }: DistrictPageProps) {
  const [st, seat] = route.code.split("-");
  const data = useData(() => loadRaces(st), `data/races/${st}.json`);
  const house = useMemo(() => (data.status === "ok" ? data.data.races.filter((r) => r.office === "house") : []), [data]);
  const mine = useMemo(() => house.filter((r) => r.seat === seat).sort((a, b) => raceSortKey(a).localeCompare(raceSortKey(b))), [house, seat]);
  const eras = useMemo<EraInfo[]>(() => {
    const by = new Map<number | null, Race[]>();
    for (const r of mine) by.set(r.era ?? null, [...(by.get(r.era ?? null) ?? []), r]);
    return [...by.entries()]
      .map(([era, races]) => ({ era, races, years: [races[0].year, races[races.length - 1].year] as [number, number] }))
      .sort((a, b) => (a.era ?? 0) - (b.era ?? 0));
  }, [mine]);
  const stateEras = useMemo(() => [...new Set(house.map((r) => r.era).filter((e): e is number => e != null))].sort((a, b) => a - b), [house]);
  const picked = route.era != null ? (eras.find((e) => e.era === route.era) ?? null) : (eras[eras.length - 1] ?? null);
  const eraShown = route.era ?? picked?.era ?? null;
  usePageMeta({
    title: `${districtShort(route.code)}${eraShown ? ` (${eraShown} map)` : ""} · ${districtLabel(route.code)}`,
    crumbs: crumbs(route.code, eraShown),
  });

  const headId = useId();
  const listId = useId();
  const allId = useId();

  if (data.status !== "ok") {
    return (
      <div className="app eh-page rc-page">
        <h1>{districtLabel(route.code)}</h1>
        <DataStatus state={data} what={`${stateLabel(st)}'s House results`} retry={data.retry} />
      </div>
    );
  }

  const atLarge = seat === AT_LARGE;
  // Districts on the shown map (for the "other districts" strip and the "did not exist" message).
  const onMap = (era: number | null) =>
    [
      ...new Set(
        house
          .filter((r) => (r.era ?? null) === era)
          .map((r) => r.seat!)
          .filter(Boolean),
      ),
    ].sort();
  const idx = picked ? eras.indexOf(picked) : -1;
  const prevEra = idx > 0 ? eras[idx - 1] : null;
  const nextEra = idx >= 0 && idx < eras.length - 1 ? eras[idx + 1] : null;
  // One Source row per source id behind the races shown (MEDSL for 1976-2022, the candidates dataset for 2024, ...).
  const bySrc = new Map<string, SourceEntry>();
  for (const r of picked?.races ?? mine)
    if (!bySrc.has(r.src))
      bySrc.set(r.src, {
        id: r.src,
        what: `Results (${r.year}${(picked?.races ?? mine).some((x) => x.src === r.src && x.year !== r.year) ? " on" : ""})`,
        url: r.url ?? null,
        asOf: data.data.generatedAt,
      });
  const srcList: SourceEntry[] = [...bySrc.values()];
  srcList.push({ id: "congress-legislators", what: "Incumbent marks before 2006" });

  return (
    <div className="app eh-page rc-page">
      <header className="rc-head">
        <h1 id={headId}>
          {districtLabel(route.code)}
          {eraShown ? <span className="rc-h1-sub"> ({eraShown} map)</span> : null}
        </h1>
        <p className="rc-lede">
          {atLarge
            ? `${stateLabel(st)} elects ${picked ? "a single member" : "no member"} for the whole state ("at-large") on ${picked ? "this map" : "the maps in the data"}.`
            : `District numbers are reused when maps are redrawn, so ${districtShort(route.code)} on one map is a different place from ${districtShort(route.code)} on another. Each map is listed separately.`}
        </p>
      </header>

      {mine.length === 0 ? (
        <section className="card rc-card">
          <h2>No elections for {districtShort(route.code)} in the data</h2>
          <p className="rc-note">
            {stateLabel(st)} has {onMap(stateEras[stateEras.length - 1] ?? null).length || "no"} district
            {onMap(stateEras[stateEras.length - 1] ?? null).length === 1 ? "" : "s"} on its latest map.{" "}
            {onMap(stateEras[stateEras.length - 1] ?? null).length === 1 && onMap(stateEras[stateEras.length - 1] ?? null)[0] === AT_LARGE
              ? "It elects one member at-large."
              : ""}
          </p>
          <DistrictStrip st={st} seats={onMap(stateEras[stateEras.length - 1] ?? null)} era={stateEras[stateEras.length - 1] ?? null} current={seat} />
        </section>
      ) : null}

      {mine.length > 0 ? (
        <nav className="rc-era-nav" aria-label="Redistricting maps for this district">
          <span className="rc-era-label">Maps:</span>
          <ul>
            {eras.map((e) => (
              <li key={String(e.era)}>
                <DrillLink
                  to={{ kind: "district", code: route.code, era: e.era }}
                  aria-current={picked === e ? "page" : undefined}
                  className={`rc-era${picked === e ? " is-on" : ""}`}
                  replace
                >
                  {eraName(e.era)}
                  <span className="rc-era-years">
                    {e.years[0]}–{e.years[1]}
                  </span>
                </DrillLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {mine.length > 0 && !picked ? (
        <section className="card rc-card">
          <h2>
            {districtShort(route.code)} is not on the {route.era} map
          </h2>
          <p className="rc-note">
            {stateEras.includes(route.era!) ? (
              onMap(route.era).length === 1 && onMap(route.era)[0] === AT_LARGE ? (
                <>
                  On the {route.era} map {stateLabel(st)} elected one member at-large: see{" "}
                  <DrillLink to={{ kind: "district", code: `${st}-${AT_LARGE}`, era: route.era }}>{stateLabel(st)} at-large</DrillLink>.
                </>
              ) : (
                <>
                  The {route.era} map had {onMap(route.era).length} districts:
                </>
              )
            ) : (
              <>
                {stateLabel(st)} has no map first used in {route.era} in the data. Its maps start in {stateEras.join(", ")}.
              </>
            )}
          </p>
          {stateEras.includes(route.era!) && onMap(route.era).length > 1 ? (
            <DistrictStrip st={st} seats={onMap(route.era)} era={route.era} current={seat} />
          ) : null}
        </section>
      ) : null}

      {picked ? <EraView code={route.code} info={picked} listId={listId} /> : null}

      {picked ? (
        <nav className="rc-nav" aria-label="Previous and next map">
          {prevEra ? (
            <DrillLink to={{ kind: "district", code: route.code, era: prevEra.era }} className="rc-nav-card rc-nav-prev" replace>
              <span className="rc-nav-kicker">← Previous map</span>
              <span className="rc-nav-main">{eraName(prevEra.era)}</span>
              <span className="rc-nav-sub">
                {prevEra.years[0]}–{prevEra.years[1]} · {prevEra.races.length} contest{prevEra.races.length === 1 ? "" : "s"}
              </span>
            </DrillLink>
          ) : (
            <div className="rc-nav-card rc-nav-prev is-empty">
              <span className="rc-nav-kicker">Previous map</span>
              <span className="rc-dim">None earlier in the data (from 1976)</span>
            </div>
          )}
          {nextEra ? (
            <DrillLink to={{ kind: "district", code: route.code, era: nextEra.era }} className="rc-nav-card rc-nav-next" replace>
              <span className="rc-nav-kicker">Next map →</span>
              <span className="rc-nav-main">{eraName(nextEra.era)}</span>
              <span className="rc-nav-sub">
                {nextEra.years[0]}–{nextEra.years[1]} · {nextEra.races.length} contest{nextEra.races.length === 1 ? "" : "s"}
              </span>
            </DrillLink>
          ) : (
            <div className="rc-nav-card rc-nav-next is-empty">
              <span className="rc-nav-kicker">Next map</span>
              <span className="rc-dim">This is the latest map in the data</span>
            </div>
          )}
        </nav>
      ) : null}

      {picked ? (
        <section className="card rc-card">
          <h2>Other districts on the {eraName(picked.era)}</h2>
          <DistrictStrip st={st} seats={onMap(picked.era)} era={picked.era} current={seat} />
        </section>
      ) : null}

      {eras.length > 1 ? (
        <section className="card rc-card" aria-labelledby={allId}>
          <div className="rc-card-head">
            <h2 id={allId}>{districtShort(route.code)} on every map</h2>
            <p className="rc-sub">Different boundaries, same number</p>
          </div>
          <TableScroll labelledBy={allId}>
            <table className="rc-table rc-list">
              <thead>
                <tr>
                  <th scope="col">Map</th>
                  <th scope="col">Years</th>
                  <th scope="col">Contests</th>
                  <th scope="col">Wins by party</th>
                  <th scope="col">Last winner</th>
                </tr>
              </thead>
              <tbody>
                {[...eras].reverse().map((e) => {
                  const gens = e.races.filter((r) => r.stage === "general" || r.stage === "runoff");
                  const wins = new Map<string, number>();
                  for (const r of gens) for (const c of r.cands) if (c.winner) wins.set(c.party, (wins.get(c.party) ?? 0) + 1);
                  const last = [...e.races].reverse().find((r) => r.cands.some((c) => c.winner));
                  return (
                    <tr key={String(e.era)} className={picked === e ? "rc-row-here" : undefined}>
                      <th scope="row">
                        <DrillLink to={{ kind: "district", code: route.code, era: e.era }} replace>
                          {eraName(e.era)}
                        </DrillLink>
                      </th>
                      <td className="rc-num">
                        {e.years[0]}–{e.years[1]}
                      </td>
                      <td className="rc-num">
                        <DrillLink to={{ kind: "district", code: route.code, era: e.era }} replace>
                          {e.races.length}
                        </DrillLink>
                      </td>
                      <td className="rc-num">
                        {[...wins.entries()]
                          .sort((a, b) => b[1] - a[1])
                          .map(([p, n], i) => (
                            <span key={p}>
                              {i > 0 ? ", " : ""}
                              <DrillLink to={{ kind: "party", party: p as "D", office: "house", state: st }}>
                                {p} {n}
                              </DrillLink>
                            </span>
                          ))}
                      </td>
                      <td className="rc-td-left">{last ? <Winners race={last} /> : <span className="rc-dim">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        </section>
      ) : null}

      <SourceBlock
        entries={srcList}
        coverage={
          <p className="rc-note">
            Redistricting maps are marked by the first election year they were used (Race.era), including mid-decade redraws from a hand-kept list. The site has
            no district boundaries, so maps are compared by number only. Specials and runoffs are included from 2006 (earlier only when held with the November
            general).
          </p>
        }
      />
    </div>
  );
}

function EraView({ code, info, listId }: { code: string; info: EraInfo; listId: string }) {
  const st = code.split("-")[0];
  const decided = info.races.filter((r) => r.cands.some((c) => c.winner));
  const lastWin = [...decided].reverse().find((r) => r.stage !== "primary");
  const holder = lastWin ? sortCands(lastWin.cands).find((c) => c.winner) : null;
  const gens = info.races.filter((r) => r.stage === "general" && !r.special);
  const closest = [...gens]
    .filter((r) => raceMargin(r).points != null && !raceMargin(r).unopposed)
    .sort((a, b) => (raceMargin(a).points ?? 99) - (raceMargin(b).points ?? 99))[0];
  const wins = new Map<string, number>();
  for (const r of gens) for (const c of r.cands) if (c.winner) wins.set(c.party, (wins.get(c.party) ?? 0) + 1);
  const chain: SeatChain = { key: `house-${code}`, races: info.races, prev: null, next: null };
  return (
    <>
      <dl className="rc-facts">
        <div className="rc-fact">
          <dt>{lastWin && isUnofficial(lastWin) ? "Latest (called)" : "Latest winner"}</dt>
          <dd className="rc-fact-main">{holder && lastWin ? <CandName c={holder} race={lastWin} /> : "—"}</dd>
          {lastWin ? (
            <dd className="rc-fact-sub">
              <DrillLink to={{ kind: "race", id: lastWin.id }}>
                {lastWin.year} · {raceMargin(lastWin).text}
              </DrillLink>
            </dd>
          ) : null}
        </div>
        <div className="rc-fact">
          <dt>General elections</dt>
          <dd className="rc-fact-main">
            <DrillLink to={{ kind: "office", office: "house", state: st }}>{gens.length}</DrillLink>
          </dd>
          <dd className="rc-fact-sub">
            {[...wins.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([p, n], i) => (
                <span key={p}>
                  {i > 0 ? " · " : ""}
                  <DrillLink to={{ kind: "party", party: p as "D", office: "house", state: st }}>
                    {p} won {n}
                  </DrillLink>
                </span>
              ))}
          </dd>
        </div>
        {closest ? (
          <div className="rc-fact">
            <dt>Closest general</dt>
            <dd className="rc-fact-main">
              <DrillLink to={{ kind: "race", id: closest.id }}>{raceMargin(closest).text}</DrillLink>
            </dd>
            <dd className="rc-fact-sub">
              <DrillLink to={{ kind: "race", id: closest.id }}>{closest.year}</DrillLink>
              {closest.total != null ? (
                <>
                  {" · "}
                  <DrillLink to={{ kind: "race", id: closest.id }}>{fmtInt(closest.total)}</DrillLink> votes
                </>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>

      <section className="card rc-card" aria-labelledby={listId}>
        <div className="rc-card-head">
          <h2 id={listId}>
            Every contest on the {eraName(info.era)} ({info.years[0]}–{info.years[1]})
          </h2>
          <p className="rc-sub">Newest first. Party colors mark each winner; the timeline below runs oldest to newest.</p>
        </div>
        <ol className="rc-timeline" aria-label="Winners, oldest first">
          {info.races
            .filter((r) => r.stage !== "primary")
            .map((r) => {
              const w = sortCands(r.cands).find((c) => c.winner);
              return (
                <li key={r.id}>
                  <DrillLink
                    to={{ kind: "race", id: r.id }}
                    className="rc-tl-item"
                    aria-label={`${r.year}${r.special ? " special" : ""}${r.stage === "runoff" ? " runoff" : ""}: ${w ? `${w.name} (${w.party})` : "no winner recorded"}`}
                  >
                    <span className="rc-tl-bar" style={{ background: w ? partyVar(w.party) : "var(--grid)" }} aria-hidden="true" />
                    <span className="rc-tl-year">
                      {String(r.year).slice(2)}
                      {r.special ? "s" : r.stage === "runoff" ? "r" : ""}
                    </span>
                    <span className="rc-tl-party">{w?.party ?? "–"}</span>
                  </DrillLink>
                </li>
              );
            })}
        </ol>
        <p className="rc-sub rc-tl-key">Years are shown as two digits; “s” marks a special election and “r” a runoff.</p>
        <RaceList races={chain.races} current={null} headingId={listId} />
      </section>
    </>
  );
}

function DistrictStrip({ st, seats, era, current }: { st: string; seats: string[]; era: number | null; current: string }) {
  if (!seats.length) return <p className="rc-note">No districts recorded for this map.</p>;
  return (
    <ul className="rc-chips">
      {seats.map((s) => (
        <li key={s}>
          <DrillLink
            to={{ kind: "district", code: `${st}-${s}`, era }}
            className={`rc-chip-link${s === current ? " is-on" : ""}`}
            aria-current={s === current ? "page" : undefined}
          >
            {districtShort(`${st}-${s}`)}
          </DrillLink>
        </li>
      ))}
    </ul>
  );
}
