// "About the numbers" and the Source block at the end of the history pages. Every source named links to its
// #/source/<id> page; the list gives licence, the original link and the as-of dates.
import type { ReactNode } from "react";
import { dataset } from "../lib/data";
import { getSource } from "../lib/sources";
import { fmtDate, fmtStamp } from "../lib/format";
import { DrillLink, ExtLink } from "./DrillLink";
import "../styles/history-page.css";

const Src = ({ id, children }: { id: string; children: ReactNode }) => <DrillLink to={{ kind: "source", id }}>{children}</DrillLink>;

export function Notes({ liveAsOf }: { /** generatedAt of public/live/2026.json, when loaded. */ liveAsOf?: string | null }) {
  const m = dataset.meta;
  return (
    <section className="card span-12 notes hp-notes" aria-labelledby="hp-notes-h">
      <h2 id="hp-notes-h">About the numbers</h2>
      <ul>
        <li>
          <strong>Registered voters</strong> are official counts reported by state and local election offices to the{" "}
          <Src id="eavs">U.S. Election Assistance Commission</Src> (EAVS, question A1a: all registered voters, active and inactive), summed by state, for 2004 through
          2024. Where a jurisdiction did not report, the state total is marked ‡ and runs low. North Dakota has no voter registration. There is no official nationwide
          state-by-state registration series before 2004, so for every cycle back to 1974 the table shows the Census Bureau's <Src id="cps">Current Population Survey</Src>{" "}
          reported-registration rate instead (percent of the voting-age population who said they were registered).
        </li>
        <li>
          <strong>Voters</strong> is the number of ballots counted in the November general election, from the{" "}
          <Src id="uf-turnout">University of Florida Election Lab's turnout series</Src> (1980–2024). Before 2010 many states did not publish a ballots-counted total;
          those cycles show the vote for the highest office on the ballot instead (marked †). For 1976 and 1978, and anywhere the turnout series has no figure, the
          highest-office vote comes from the MIT returns. A few recent state figures in the UF series are rounded estimates pending certification.
        </li>
        <li>
          <strong>Turnout</strong> (VEP turnout) is voters divided by the voting-eligible population (voting-age citizens minus ineligible felons, plus eligible
          overseas voters), as estimated by the <Src id="uf-turnout">UF Election Lab</Src>.
        </li>
        <li>
          <strong>Party votes</strong> come from the MIT Election Data and Science Lab's certified returns for <Src id="medsl-president">President</Src>,{" "}
          <Src id="medsl-senate">U.S. Senate</Src> and <Src id="medsl-house">U.S. House</Src>. Votes for a candidate on several ballot lines (New York fusion tickets)
          are credited to the candidate's major party. Parties are grouped as Democratic, Republican, Green, Libertarian, Independent (candidates listed with no party
          or as independent/unaffiliated) and Other (every other party, write-ins and scattering). House figures are the sum of every district in the state; seats are
          the district leaders in the November vote. Where a state held both a regular and a special Senate election, the regular one feeds the map, charts and totals
          and both appear in the state's Senate card. Ranked-choice and top-two states show first-round or general-election totals as reported.
        </li>
        <li>
          <strong>Electoral votes</strong> on presidential views are the votes cast by the electors, from the <Src id="nara-ev">National Archives</Src>.
        </li>
        <li>
          <strong>Governors and other statewide offices.</strong> Governor returns 2006–2024 come from the <Src id="candidates">Candidates in American General Elections</Src>{" "}
          dataset (the same lineage as the MIT files); governors before 2006 from <Src id="wikipedia-statewide">Wikipedia's results tables</Src>, which cite each
          state's canvass, so pre-2006 governor results are labeled "final" rather than certified. The other statewide contests on state pages (executive offices,
          boards, courts, retention votes and ballot measures) come from <Src id="medsl-statewide">MEDSL's precinct returns</Src> (2016–2024),{" "}
          <Src id="kritzer">Kritzer's state supreme court data</Src>, <Src id="ncsl">NCSL</Src> and Wikipedia; offices with no source are absent, not zero, and each
          state's coverage note says what is there. Kentucky, Louisiana, Mississippi, New Jersey and Virginia elect governors in odd years. Those races (1977 onward)
          are on the <DrillLink to={{ kind: "office", office: "governor" }}>governor page</DrillLink> (for one state, for example{" "}
          <DrillLink to={{ kind: "office", office: "governor", state: "NJ" }}>New Jersey</DrillLink>) and the year pages (for example{" "}
          <DrillLink to={{ kind: "year", year: 2025 }}>2025</DrillLink>), but the national map, charts and totals for an even-year cycle do not count them.
        </li>
        <li>
          <strong>Local elections</strong> are the county, city, school, judicial and special-district contests on the November ballot of even years from 2016, from{" "}
          <Src id="medsl-local">MEDSL's official precinct returns</Src>. Odd-year, spring and runoff local elections are not in any open national source.
        </li>
        <li>
          <strong>Winners and race calls.</strong> For certified cycles the winner is the top vote-getter (runoffs decided Georgia's 2020 and 2022 Senate seats). For
          2026, a check mark and "Called" mean one thing only: a media race call recorded on <Src id="wikipedia-live">Wikipedia's election summary pages</Src>, where
          editors mark the winner citing AP or other outlets. Nothing else counts as a call: not a large lead, not 100% reporting, and never Open America, which
          publishes counts but no calls. "Leading" is the count so far with no recorded call. Leads are the leader's share minus the runner-up's, written "D +4.2".
        </li>
        <li>
          <strong>Runoffs.</strong> Where no candidate wins outright and two candidates advance to a later runoff (for example Georgia's majority rule or Louisiana's
          December runoffs), the race shows as "runoff" with the advancing candidates marked →. A runoff counts as neither called nor leading in the balance of power
          until a winner is recorded.
        </li>
        <li>
          <strong>Flips.</strong> A Flip badge appears only for decided races (a recorded call in 2026, or a certified or final result before), comparing the winner
          with the party that held the seat; it links to the previous election for that seat. An uncalled race where the other party leads shows neutral text such as
          "R-held, D leading", and is not counted under the Flipped filter.
        </li>
        <li>
          <strong>Balance of power.</strong> Control is shown only when seats held over plus called seats reach a majority. If a majority depends on seats that are
          only leading, the card says the party "leads for control, not called". Senate composition is rebuilt from election winners: each state's two seats carry
          their Senate class (1, 2 or 3), and each race is matched to the seat of its class. Regular 2026 races are for class 2 seats; the Florida and Ohio specials
          are for class 3 seats; the class 1 seats (and the other class elsewhere) are held over. Earlier cycles work the same way, a regular race in a year being for
          the class elected that year and a special for the other seat. Four party switches that change a post-election composition are applied (Shelby 1994,
          Campbell 1995, Jeffords 2001, Sinema 2022); appointments between elections are not reflected. House seats are district winners or leaders. Governors count
          the most recent winner in each state. The odd-year governor races are on the{" "}
          <DrillLink to={{ kind: "office", office: "governor" }}>governor page</DrillLink> and the year pages, but the even-year balance does not count them for
          its cycle. Instead every cycle carries those five states' governors in office from a table of odd-year winners, counted as not up. For 2026 that is
          Kentucky (D, Beshear, elected 2023), Louisiana (R, Landry, 2023), Mississippi (R, Reeves, 2023), New Jersey (D, Sherrill, 2025) and Virginia (D,
          Spanberger, 2025).
        </li>
        <li>
          <strong>Registered voters by party</strong> are the rolls of the roughly 30 states that record party when voters register, as compiled by{" "}
          <Src id="ballotpedia-reg">Ballotpedia</Src> from each state's election office, using the snapshot nearest each November election (
          {m.partyRegSnapshots?.map((s) => `${s.cycle}: ${s.asOf}`).join("; ")}). "Independent / other" combines unaffiliated voters and minor parties. The
          comparison chart pairs those rolls with the votes cast for each party's candidates in the selected office, in the same states. States such as Texas,
          Georgia and Virginia do not register by party and show nothing there.
        </li>
        <li>
          <strong>State legislatures</strong> come from <Src id="slers">Carl Klarner's State Legislative Election Returns</Src> (every general-election contest,
          1967–2022). Votes and seats are summed per chamber; third parties and independents are grouped as Other. Many states do not print unopposed races on the
          ballot, so those seats count but carry no votes. Nebraska's nonpartisan legislature is not included. Louisiana, Mississippi, New Jersey and Virginia elect
          legislators in odd years, which fall outside the two-year federal cycles shown here. From 2023 on, seats by party come from{" "}
          <Src id="wikipedia-legislature">Wikipedia's yearly summaries</Src> (state canvasses) without vote totals; odd-year elections are shown under the following
          even cycle.
        </li>
        <li>
          <strong>2026 (unofficial).</strong> The 2026 midterm count is unofficial. The results file is rebuilt once a day at about 7 a.m. Central until the count is
          final: from <Src id="openamerica">Open America</Src> where a state election office publishes a machine-readable feed, and from{" "}
          <Src id="wikipedia-live">Wikipedia's results tables</Src> (filled in by editors from official returns) for the other states. The page reads that file once
          per visit and does not update while it is open; reload after 7 a.m. Central to see the next update. A check mark next to a candidate is a race call
          recorded on Wikipedia; Open America never calls races. 2026 moves into the certified series when the MIT and UF files for 2026 are published and the data
          build is re-run.
        </li>
        <li>
          <strong>Coverage.</strong> President 1976–2024. Senate 1976–2024. House {m.houseYears[0]}–{m.houseYears[m.houseYears.length - 1]}
          {m.houseFilledFrom?.length ? ` (${m.houseFilledFrom.join(", ")} from the candidates dataset)` : ""}. Governor {m.governorYears?.[0]}–
          {m.governorYears?.[m.governorYears.length - 1]} (even years; Wikipedia results tables before 2006). Registration {m.eavsYears[0]}–
          {m.eavsYears[m.eavsYears.length - 1]}. Turnout 1980–2024. 2026 is unofficial.
        </li>
      </ul>

      <h2 className="hp-source-h" id="hp-sources-h">
        Sources
      </h2>
      <ul className="hp-sources" aria-labelledby="hp-sources-h">
        {m.sources.map((s) => {
          const src = getSource(s.id);
          return (
            <li key={s.id}>
              <Src id={s.id}>{src ? `${src.publisher ? `${src.publisher}: ` : ""}${src.name}` : s.name}</Src>{" "}
              <span className="muted">
                ({src?.licenceUrl ? <ExtLink href={src.licenceUrl}>{src.licence}</ExtLink> : (src?.licence ?? s.license)})
              </span>{" "}
              <ExtLink href={src?.url ?? s.url}>original</ExtLink>
            </li>
          );
        })}
        <li>
          <Src id="live-2026">2026 counts</Src> (unofficial, rebuilt daily at 7 a.m. Central until final): official state election offices via{" "}
          <Src id="openamerica">Open America</Src>, and the 2026 election pages on <Src id="wikipedia-live">Wikipedia</Src>{" "}
          <span className="muted">(CC BY-SA 4.0)</span>, which also supply the media race calls.
        </li>
        <li>
          Statewide and local contests: <Src id="medsl-statewide">MEDSL statewide returns</Src>, <Src id="medsl-local">MEDSL local returns</Src>,{" "}
          <Src id="kritzer">Kritzer</Src>, <Src id="ncsl">NCSL</Src>, <Src id="wikipedia-statewide">Wikipedia</Src>.{" "}
          <DrillLink to={{ kind: "source" }}>Every source the site uses</DrillLink>
        </li>
      </ul>
      <p className="muted small hp-asof">
        As of: history dataset built {fmtDate(m.built)}
        {liveAsOf ? `; 2026 file generated ${fmtStamp(liveAsOf)}` : ""}. Everything is reproducible from the scripts in{" "}
        <ExtLink href="https://github.com/westongriffin/election-hub">the project repository</ExtLink>.
      </p>
    </section>
  );
}
