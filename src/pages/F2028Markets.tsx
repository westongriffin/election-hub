import { useMemo } from "react";
import type { F2028Of } from "../lib/route";
import type { Market } from "../lib/datafiles";
import { loadForecastHistory, loadMarkets, useData } from "../lib/fetchData";
import { fmtStamp } from "../lib/format";
import { knownPeople, MAIN_GROUPS, OTHER_GROUP_TITLES } from "../lib/f2028data/markets";
import { hoursSince } from "../lib/f2028data/days";
import { useScenarioForecast } from "../lib/f2028-odds/useScenarioForecast";
import { SectionNav } from "../components/forecast/SectionNav";
import { DrillLink } from "../components/DrillLink";
import { DataStatus } from "../components/ErrorBoundary";
import { usePageMeta } from "../components/Shell";
import { GroupSection, ModelVsMarkets, OtherMarket, StateTable } from "../components/f2028data/MarketParts";
import { Sources } from "../components/f2028data/Sources";
import "../styles/f2028-data.css";

export type F2028MarketsProps = { route: F2028Of<"markets"> };

/** #/2028/markets: prediction-market prices next to the model, with attribution and links. Data: public/data/markets.json. */
export default function F2028Markets({ route }: F2028MarketsProps) {
  const st = useData(loadMarkets, "data/markets.json");
  const hist = useData(loadForecastHistory, "data/forecast-history.json");
  // The reader's scenario from the link (matchup, picks, swings), run and cached exactly as on #/2028/odds and /ev;
  // with no scenario in the link it is the default matchup, as on #/2028.
  const scen = useScenarioForecast(route.q);
  const run = scen.run;
  const pollFile = scen.polls.status === "ok" ? scen.polls.data : null;
  const fc = run?.fc ?? null;
  const q = run?.scenarioQ ?? "";
  const modelState = scen.polls.status !== "ok" ? scen.polls : scen.base.status !== "ok" ? scen.base : null;
  const file = st.status === "ok" ? st.data : null;
  const known = useMemo(() => knownPeople(pollFile), [pollFile]);
  usePageMeta({ title: "Prediction markets · 2028" });

  const markets: Market[] = useMemo(() => (file && Array.isArray(file.markets) ? file.markets.filter((m) => m && Array.isArray(m.outcomes)) : []), [file]);
  const byGroup = (g: string) => markets.filter((m) => m.group === g);
  const others = markets.filter((m) => m.group && !MAIN_GROUPS.some((x) => x.group === m.group) && m.group !== "state" && m.group !== "party");
  const fileStale = file ? hoursSince(file.generatedAt) > 36 : false;
  const staleMarkets = markets.filter((m) => hoursSince(m.updated) > 72);

  return (
    <div className="app eh-page f2d">
      <SectionNav current={"markets"} q={route.q} />
      <h1>2028 prediction markets</h1>
      <p className="eh-lede f2d-lede">
        What traders on Polymarket and PredictIt are paying for 2028 outcomes, next to this site's{" "}
        <DrillLink to={{ kind: "f2028" }}>2028 forecast</DrillLink>. A price of 17% means a contract that pays $1 if the outcome happens costs 17
        cents. Prices are bets, not polls, and not this site's forecast.
      </p>
      <DataStatus state={st} what="the prediction-market prices" retry={st.retry} />
      {file ? (
        <>
          <p className="f2d-quiet f2d-stamp">
            Prices read {fmtStamp(file.generatedAt)} (refreshed once a day). Each price links to its market.
          </p>
          {fileStale || staleMarkets.length ? (
            <div className="card f2d-warn" role="status">
              <strong>Some prices may be stale.</strong>{" "}
              {fileStale ? `The price file was last rebuilt ${fmtStamp(file.generatedAt)}, more than a day and a half ago; the daily refresh may have failed. ` : ""}
              {staleMarkets.length
                ? `${staleMarkets.length} ${staleMarkets.length === 1 ? "market was" : "markets were"} last read more than three days ago and ${staleMarkets.length === 1 ? "is" : "are"} marked "Stale" below.`
                : ""}{" "}
              Check the market pages for current prices.
            </div>
          ) : null}

          {modelState ? <DataStatus state={modelState} what="the 2028 model's inputs" retry={modelState.retry} /> : null}
          {scen.computing ? (
            <p className="f2d-quiet" role="status">
              Running the model for this scenario…
            </p>
          ) : null}
          {run?.lostMatchup ? (
            <p className="card f2d-note" role="status">
              The matchup in this link is no longer in the poll file and cannot be estimated from it, so the model numbers below use {run.lostMatchup}.
            </p>
          ) : null}
          {hist.status === "missing" || hist.status === "error" ? <DataStatus state={hist} what="the forecast history" retry={hist.retry} /> : null}
          <ModelVsMarkets fc={fc} markets={markets} history={hist.status === "ok" ? hist.data : null} known={known} q={q} />

          {MAIN_GROUPS.map((g) => {
            const ms = byGroup(g.group);
            return ms.length ? <GroupSection key={g.group} id={g.group} title={g.title} about={g.about} markets={ms} known={known} /> : null;
          })}

          {byGroup("state").length ? (
            <StateTable fc={fc} markets={markets} q={q} />
          ) : (
            <p className="card f2d-note">The file has no state-level markets.</p>
          )}

          {others.length ? (
            <section className="card f2d-others" aria-labelledby="f2d-others-h">
              <h2 id="f2d-others-h">Other 2028 markets</h2>
              <p className="f2d-quiet">
                Congress, early-state primaries and Senate primaries. Many of these have few trades; PredictIt leaves out contracts with no trade yet.
              </p>
              <ul className="f2d-other-list">
                {[...others]
                  .sort((a, b) => Object.keys(OTHER_GROUP_TITLES).indexOf(a.group!) - Object.keys(OTHER_GROUP_TITLES).indexOf(b.group!))
                  .map((m) => (
                    <OtherMarket key={m.id} m={m} known={known} eyebrow={OTHER_GROUP_TITLES[m.group!] ?? m.group} />
                  ))}
              </ul>
            </section>
          ) : null}

          <section className="card f2d-about" aria-labelledby="f2d-about-h">
            <h2 id="f2d-about-h">About these prices</h2>
            <p>{file.attribution}</p>
            <p>
              No market price on this page feeds the model; the model uses polls only (<DrillLink to={{ kind: "f2028" }}>method</DrillLink>).
            </p>
          </section>

          <Sources
            asOf={file.generatedAt}
            items={[
              { id: "polymarket", what: "winner, party, nominee, running-mate and state markets; daily price history" },
              { id: "predictit", what: "winner, party, nominee, running-mate, Congress and early-state markets" },
              { id: "wikipedia-polls", what: "the polls behind the model's numbers" },
              { id: "forecast-history", what: "the model's saved daily win chances in the history chart" },
              { id: "medsl-president", what: "the 2020 and 2024 results the model starts from" },
            ]}
            note="Market prices belong to the exchanges and are shown with credit and a link to each market, for non-commercial use."
          />
        </>
      ) : null}
    </div>
  );
}
