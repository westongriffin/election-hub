import { dataset } from "../lib/data";

export function Notes() {
  const m = dataset.meta;
  return (
    <div className="card span-12 notes">
      <h2>About the numbers</h2>
      <ul>
        <li>
          <strong>Registered voters</strong> are official counts reported by state and local election offices to the U.S. Election Assistance
          Commission (EAVS, question A1a: all registered voters, active and inactive), summed by state, for 2004 through 2024. Where a jurisdiction
          did not report, the state total is marked ‡ and runs low. North Dakota has no voter registration. There is no official nationwide
          state-by-state registration series before 2004, so for every cycle back to 1974 the table shows the Census Bureau's Current Population
          Survey reported-registration rate instead (percent of the voting-age population who said they were registered).
        </li>
        <li>
          <strong>Voters</strong> is the number of ballots counted in the November general election, from the University of Florida Election Lab's
          turnout series (1980–2024). Before 2010 many states did not publish a ballots-counted total; those cycles show the vote for the highest
          office on the ballot instead (marked †). For 1976 and 1978, and anywhere the turnout series has no figure, the highest-office vote comes
          from the MIT returns. A few recent state figures in the UF series are rounded estimates pending certification.
        </li>
        <li>
          <strong>VEP turnout</strong> is voters divided by the voting-eligible population (voting-age citizens minus ineligible felons, plus
          eligible overseas voters), as estimated by the UF Election Lab.
        </li>
        <li>
          <strong>Party votes</strong> come from the MIT Election Data and Science Lab's certified returns for President, U.S. Senate and U.S.
          House. Votes for a candidate on several ballot lines (New York fusion tickets) are credited to the candidate's major party. Parties are
          grouped as Democratic, Republican, Green, Libertarian, Independent (candidates listed with no party or as independent/unaffiliated) and
          Other (every other party, write-ins and scattering). House figures are the sum of every district in the state; seats are the district
          leaders in the November vote. Where a state held both a regular and a special Senate election, the regular one feeds the map, charts and
          totals and both appear in the state's Senate card. Ranked-choice and top-two states show first-round or general-election totals as
          reported.
        </li>
        <li>
          <strong>Governors and other statewide offices.</strong> Governor returns 2006–2024 come from the Candidates in American General
          Elections dataset (the same lineage as the MIT files); governors before 2006 and the other statewide executive offices (attorney general,
          secretary of state, lieutenant governor, treasurer, auditor, comptroller) from 2000 are compiled from Wikipedia's results tables, which
          cite each state's canvass, so pre-2006 governor results are labeled "final" rather than certified. Offices without a Wikipedia results
          page are absent, not zero. Kentucky, Louisiana, Mississippi, New Jersey and Virginia elect governors in odd years, which fall outside
          the even-year cycles in the dataset.
        </li>
        <li>
          <strong>Winners and race calls.</strong> For certified cycles the winner is the top vote-getter (runoffs decided Georgia's 2020 and
          2022 Senate seats). For 2026, a check mark and "projected" mean one thing only: a media race call recorded on Wikipedia's election
          summary pages, where editors mark the winner (the {"{{aye}}"} mark) citing AP or other outlets. Nothing else counts as a call: not a
          large lead, not 100% reporting, and never Open America, which publishes counts but no calls. "Leading" is the count so far with no
          recorded call. Lead sizes are leader minus runner-up.
        </li>
        <li>
          <strong>Runoffs.</strong> Where no candidate wins outright and two candidates advance to a later runoff (for example Georgia's majority
          rule or Louisiana's December runoffs), the race shows as "runoff" with the advancing candidates marked →. A runoff counts as neither
          called nor leading in the balance of power until a winner is recorded.
        </li>
        <li>
          <strong>Flips.</strong> A Flip badge appears only for decided races (a recorded call in 2026, or a certified or final result before),
          comparing the winner with the party that held the seat. An uncalled race where the other party leads shows neutral text such as
          "R-held, D leading", and is not counted under the Flipped filter.
        </li>
        <li>
          <strong>Balance of power.</strong> Control is shown only when seats held over plus called seats reach a majority. If a majority depends
          on seats that are only leading, the card says the party "leads for control, not called". Senate composition is rebuilt from election
          winners: each state's two seats carry their Senate class (1, 2 or 3), and each race is matched to the seat of its class. Regular 2026
          races are for class 2 seats; the Florida and Ohio specials are for class 3 seats; the class 1 seats (and the other class elsewhere) are
          held over. Earlier cycles work the same way, a regular race in a year being for the class elected that year and a special for the
          other seat. Four party switches that change a post-election composition are applied (Shelby 1994, Campbell 1995, Jeffords 2001, Sinema 2022); appointments between elections are not reflected. House seats are district winners or leaders.
          Governors count the most recent winner in each state. Because the dataset never covers the odd-year governor states, the 2026 view
          uses a small table of the governors in office there: Kentucky (D, Beshear, elected 2023), Louisiana (R, Landry, 2023), Mississippi
          (R, Reeves, 2023), New Jersey (D, Sherrill, 2025) and Virginia (D, Spanberger, 2025), counted as not up. Earlier cycles show those
          five as "odd-year, not tracked" rather than undecided.
        </li>
        <li>
          <strong>Registered voters by party</strong> are the rolls of the roughly 30 states that record party when voters register, as
          compiled by Ballotpedia from each state's election office, using the snapshot nearest each November election (
          {m.partyRegSnapshots?.map((s) => `${s.cycle}: ${s.asOf}`).join("; ")}). "Independent / other" combines unaffiliated voters and
          minor parties. The comparison chart pairs those rolls with the votes cast for each party's candidates in the selected office, in the
          same states. States such as Texas, Georgia and Virginia do not register by party and show nothing there.
        </li>
        <li>
          <strong>State legislatures</strong> come from Carl Klarner's State Legislative Election Returns (every general-election contest,
          1967–2022). Votes and seats are summed per chamber; third parties and independents are grouped as Other. Many states do not print
          unopposed races on the ballot, so those seats count but carry no votes. Nebraska's nonpartisan legislature is not included. Louisiana,
          Mississippi, New Jersey and Virginia elect legislators in odd years, which fall outside the two-year federal cycles shown here.
          From 2023 on, seats by party come from Wikipedia's yearly summaries (state canvasses) without vote totals; odd-year elections are shown
          under the following even cycle.
        </li>
        <li>
          <strong>2026 (live).</strong> The 2026 midterm count is unofficial and updates while you watch. Where a state election office
          publishes a machine-readable feed, counts come from it via Open America (openamerica.io) and refresh about once a minute; the other
          states are compiled from Wikipedia's results tables, which editors fill in from official returns, and refresh hourly. A check mark next to a candidate is a projected winner marked on Wikipedia; Open America never calls races. 2026 moves
          into the certified series when the MIT and UF files for 2026 are published and the data build is re-run.
        </li>
        <li>
          <strong>Coverage.</strong> President 1976–2024. Senate 1976–2024. House {m.houseYears[0]}–{m.houseYears[m.houseYears.length - 1]}
          {m.houseFilledFrom?.length ? ` (${m.houseFilledFrom.join(", ")} from the candidates dataset)` : ""}. Governor{" "}
          {m.governorYears?.[0]}–{m.governorYears?.[m.governorYears.length - 1]} (even years; Wikipedia results tables before 2006). Registration {m.eavsYears[0]}–{m.eavsYears[m.eavsYears.length - 1]}.
          Turnout 1980–2024. 2026 is live and unofficial.
        </li>
        <li>
          <strong>Sources</strong>
          <ul>
            {m.sources.map((s) => (
              <li key={s.id}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.name}
                </a>{" "}
                <span className="muted">({s.license})</span>
              </li>
            ))}
            <li>
              2026 counts (unofficial, updated daily at 7 a.m. Central until final): official state election offices via{" "}
              <a href="https://openamerica.io/elections/" target="_blank" rel="noreferrer">
                Open America (openamerica.io)
              </a>
              , and the 2026 election pages on{" "}
              <a href="https://en.wikipedia.org/wiki/2026_United_States_elections" target="_blank" rel="noreferrer">
                Wikipedia
              </a>{" "}
              <span className="muted">(CC BY-SA 4.0)</span>, which also supply the media race calls.
            </li>
          </ul>
        </li>
        <li className="muted">
            Data built {m.built}. Everything is reproducible from the scripts in{" "}
            <a href="https://github.com/westongriffin/election-hub" target="_blank" rel="noreferrer">
              the project repository
            </a>
            .
          </li>
      </ul>
    </div>
  );
}
