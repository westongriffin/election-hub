import type { PollsFile, SourceStatus } from "../../lib/forecast/types";
import { getSource } from "../../lib/sources";
import { DrillLink } from "../DrillLink";
import { fmtCheckDate } from "./shared";

const CC_BY_SA = "https://creativecommons.org/licenses/by-sa/4.0/";

/** The site's source entry for a poll-file source name ("Wikipedia" -> wikipedia-polls). */
const SITE_SOURCE: Record<string, string> = { Wikipedia: "wikipedia-polls", VoteHub: "votehub", PollCheck: "pollcheck", FEC: "fec" };
const siteSource = (name: string | undefined) => getSource(SITE_SOURCE[name ?? ""] ?? (name ?? "").toLowerCase());

export function Methodology({ file, baselinesAsOf }: { file: PollsFile; /** generatedAt of data/baselines-2028.json, when known. */ baselinesAsOf?: string | null }) {
  const failed = (file.sourceStatus ?? []).filter((st) => st && !st.ok);
  // Only say data was carried over when some actually was: the script sets kept even when the previous file had none.
  const hasFec = [...(file.candidates?.D ?? []), ...(file.candidates?.R ?? [])].some((c) => c.fecId != null || c.receipts != null);
  const carried = (st: SourceStatus) => st.kept && (st.name === "FEC" ? hasFec : st.polls > 0);
  return (
    <div className="card span-12 notes fc-method">
      <h2>How this forecast works</h2>
      <ul>
        <li>
          <strong>Early and very uncertain.</strong> These are hypothetical matchups almost two years before the election. Neither party has a nominee,
          most candidates have not declared, and early general-election polls have a weak record this far out. The win chances describe this model
          only; use them to explore scenarios.
        </li>
        <li>
          <strong>Polls.</strong> Head-to-head and primary polls come from Wikipedia's polling tables, plus primary polls from VoteHub's polling
          API and head-to-heads from PollCheck that Wikipedia does not list yet (marked "via" in the poll tables; the nomination cards say how many they include). A poll from another source that
          matches a Wikipedia poll (same pollster within 3 days, or the same numbers) is dropped, so nothing counts twice. Polls are checked daily
          at 7 a.m. Central, last checked {fmtCheckDate(file.checkedAt ?? file.generatedAt)}. Margins are two-party margins: (D − R) / (D + R), so
          undecided and third-party shares drop out.
        </li>
        <li>
          <strong>Weighting.</strong> A poll's weight halves every 120 days after it ends. Larger samples count more (square root of the sample over
          1,000, capped at 3,000; 0.6 when not reported). Likely voters count 1.0, registered voters 0.9, unspecified voters 0.85 and adults 0.75.
          Each older poll from the same pollster counts half as much as its next newer one, so no firm dominates. Polls more than two years old are
          dropped.
        </li>
        <li>
          <strong>States.</strong> With the model projection, every state starts from its 2024 two-party margin and moves by the same amount as the
          national average moved from 2024 (uniform swing). Where a state has its own polls for the matchup, they are blended in with weight
          W / (W + 1.5), W being the summed poll weight, so one poll moves a state partway and several polls move it most of the way. A statewide poll of Maine
          or Nebraska moves that state's districts by the same amount, unless a district has polls of its own. "2024 result"
          and "2020 result" start every state from that year's margin instead. Your national and regional swings are added on top.
        </li>
        <li>
          <strong>Uncertainty.</strong> The error widens with time to the election: national ±(2.5 + 4.5t), regional ±(1.5 + 1.0t) and state
          ±(2.5 + 2.0t) points (one standard deviation), with t = √(days to election / 730), capped at 800 days. Maine's and Nebraska's districts add ±2.0 points of their
          own.
        </li>
        <li>
          <strong>Simulation.</strong> 10,000 simulated elections draw one national error, one per region, one per state (shared with its districts)
          and one per district, so neighboring states move together. Model win chances, the 80% range of electoral votes and the 269–269 tie share
          come from those runs.
        </li>
        <li>
          <strong>Your picks.</strong> Click a state to give it any rating. Safe locks it for that party in every simulated election. Likely
          and Lean set its chance to 85% and 68% for that party, and Tossup to 50%: the simulation moves the state's average just enough to win that
          often, so it still moves with the national and regional errors. In the electoral-vote count, Safe, Likely and Lean picks count for their
          party and Tossup picks for neither. The table and tooltips keep showing the model's own margin.
        </li>
        <li>
          <strong>Ratings.</strong> From the chance of a Democratic win: Safe D at 95% or more, Likely D 80%, Lean D 60%, Tossup between 40% and 60%,
          and the same thresholds for Republicans. The electoral-vote count gives each state to the side its model margin favors, or to your
          pick. The tipping point is the state that delivers the 270th vote when states are lined up from the winner's best to worst (your Safe
          picks for the winner first and for the loser last; Likely, Lean and Tossup picks are placed at the margin that gives their chance, among
          the other states); none is marked
          when the count is tied at 269, when neither side reaches 270, or when the 270th vote comes from a state you set to tossup.
        </li>
        <li>
          <strong>Unpolled pairings.</strong> You can pick any Republican and Democrat who appear in a poll. When that pairing has not been polled,
          its national margin is estimated by an additive fit across all polled head-to-heads: each candidate gets a strength (margin ≈ average +
          the Democrat's strength − the Republican's), held toward zero when polls are few. A pairing is offered only when the polls link its two
          candidates. Estimated pairings have no state polls. When the map starts from the model projection, a 1.5-point error is added to the national error
          in quadrature (√(national² + 1.5²)), which widens it only slightly; from the 2024 or 2020 result the estimate is not used. Polled head-to-heads lean on the same fit when their
          polling is thin: the national average is (W × poll average + 0.5 × fit) / (W + 0.5), W being the summed poll weight, and the extra
          error is scaled by the fit's share, so a heavily polled matchup barely moves while a one-poll matchup is pulled toward the fit.
          Independents are offered only in three-way matchups that were polled.
        </li>
        <li>
          <strong>Electoral votes</strong> follow the 2020 census apportionment (unchanged for 2028). Maine and Nebraska award two votes statewide and
          one per congressional district; the district baselines are the 2020 and 2024 presidential results by district.
        </li>
      </ul>
      <h3 style={{ marginTop: 12 }} id="fc-sources">
        Sources
      </h3>
      <ul>
        {file.sources.map((src, i) => {
          const site = siteSource(src.name);
          return (
            <li key={`${src.url}|${i}`}>
              <DrillLink to={{ kind: "external", url: src.url }}>{src.title}</DrillLink> (
              {src.licence ? (
                <>
                  {src.name ? `${src.name}, ` : ""}
                  {src.licenceUrl ? <DrillLink to={{ kind: "external", url: src.licenceUrl }}>{src.licence}</DrillLink> : src.licence}
                </>
              ) : (
                <>
                  Wikipedia, <DrillLink to={{ kind: "external", url: CC_BY_SA }}>CC BY-SA 4.0</DrillLink>
                </>
              )}
              {site ? (
                <>
                  ; <DrillLink to={{ kind: "source", id: site.id }}>about this source</DrillLink>
                </>
              ) : null}
              )
            </li>
          );
        })}
        <li>
          Past results: <DrillLink to={{ kind: "source", id: "medsl-president" }}>{getSource("medsl-president")?.name ?? "MIT Election Data and Science Lab presidential returns"}</DrillLink> (
          {getSource("medsl-president")?.licence ?? "CC0"}
          {baselinesAsOf ? `, built ${fmtCheckDate(baselinesAsOf)}` : ""}) and Maine and Nebraska district results compiled from{" "}
          <DrillLink to={{ kind: "source", id: "wikipedia" }}>Wikipedia</DrillLink>.
        </li>
      </ul>
      {failed.map((st) => (
        <p key={st.name} className="muted small fc-src-note">
          {st.name} could not be reached at the last check
          {carried(st) ? `; its ${st.name === "FEC" ? "fundraising figures are" : "polls are"} from the previous check.` : "."}
        </p>
      ))}
    </div>
  );
}
