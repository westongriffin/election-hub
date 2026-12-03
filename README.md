# Election Hub

A drillable hub for U.S. federal elections, 1976 to 2024, at the national and state level:

- **Registered voters** per state per cycle (official EAC counts, 2004–2024) and the Census CPS reported-registration rate back to 1974.
- **Voters** (ballots counted, or the highest-office vote where no ballots-counted total exists) for every two-year federal cycle.
- **Party vote** for President, U.S. Senate, U.S. House, Governor and both chambers of every state legislature: Democratic, Republican, Green, Libertarian, Independent and Other, plus seats won.
- **Registered voters by party** (the ~30 states that record it) set against the votes each party's candidates received, cycle by cycle since 2000.
- Turnout as a share of the voting-eligible population.
- **Live 2026 midterm results**, unofficial, refreshing in the browser until the certified returns replace them.

Everything is a static site. There is no server, no database and no sign-in. Open the page, pick an office and a year, click a state.

## Run it

```bash
npm install
npm run dev
```

Then open the printed `http://localhost:5173` URL. `npm run build` writes a deployable static site to `dist/` (works on any static host, including GitHub Pages, Netlify or an S3 bucket).

## Deploy

The site is published at <https://election.wes-griffin.com> by GitHub Pages, using the workflow in `.github/workflows/deploy.yml`. It runs on every push to `main`, on demand (`workflow_dispatch`), and on an hourly schedule. Each run seeds `public/live/2026.json` from the currently deployed file, refreshes it with `npm run data:live` (Open America and Wikipedia; a failure keeps the last good data), builds, and deploys `dist/`.

The hourly schedule exists only for the unofficial 2026 count. Once the certified 2026 returns are folded into `src/data/elections.json`, delete the `schedule` block from the workflow. GitHub pauses scheduled workflows after 60 days without commits; re-enable it from the Actions tab if that happens while results are still changing.

## Rebuild the data

The app reads one file, `src/data/elections.json`. It is generated from public sources by two scripts:

```bash
npm run data:fetch   # downloads the raw files into data/raw/ (about 240 MB; skips files already present)
npm run data:build   # parses them and writes src/data/elections.json
```

### Live 2026 results

```bash
npm run data:live    # writes public/live/2026.json
```

Two more Wikipedia-backed scripts fill state-level history and are safe to re-run (they cache what they have):

```bash
npm run data:history      # governors before 2006 and other statewide offices from 2000 -> data/raw/wikipedia/statewide.json
npm run data:legislature  # legislative seats by party for 2023+ -> data/raw/wikipedia/legislature-seats.json
```

Run `npm run data:build` afterwards. Wikipedia throttles bursts; the scripts use the batch API and back off, and simply stop early if throttled, so re-run them later to finish.

The page loads that file, then polls [Open America](https://openamerica.io/elections/api/) directly every minute for the states whose election offices publish machine-readable feeds (official counts, no race calls). The other states come from Wikipedia's results tables, which editors fill in from official returns; they refresh each time `data:live` runs, which the deploy workflow does hourly (see [Deploy](#deploy)). Nothing in the live layer is certified. Once MIT and the UF Election Lab publish the 2026 files, add them to `fetch-raw.mjs`, run the two data scripts, and 2026 becomes a normal certified cycle; then remove the workflow's `schedule` block.

Sources and their terms (each data source keeps its own license; see [Data notice](#data-notice)):

| What | Source | Years | Terms |
| --- | --- | --- | --- |
| President, Senate and House returns by candidate and party | [MIT Election Data + Science Lab](https://electionlab.mit.edu/data) on Harvard Dataverse | 1976–2024 (House 1976–2022, see below) | CC0 1.0 |
| Ballots counted, voting-age and voting-eligible population | [University of Florida Election Lab](https://election.lab.ufl.edu/voter-turnout/) | 1980–2024, plus 2026 population estimates | CC BY 4.0 (attribution required) |
| Registered voters (question A1a, all registered) | [U.S. Election Assistance Commission, EAVS](https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys) | 2004–2024 | Public domain (U.S. government work) |
| Reported registration and voting rates by state | [U.S. Census Bureau, CPS historical tables A-3 and A-5](https://www.census.gov/data/tables/time-series/demo/voting-and-registration/voting-historical-time-series.html) | 1974–2024 | Public domain (U.S. government work) |
| 2024 House and 2006–2024 governor returns by candidate | [Candidates in American General Elections](https://doi.org/10.7910/DVN/DGDRDT) (Snyder et al.) | 2006–2024 | CC0 1.0 |
| State house and senate votes and seats by party | [Klarner, State Legislative Election Returns](https://doi.org/10.7910/DVN/FJOGJB) | 1967–2022 | CC0 1.0 |
| Registered voters by party, one snapshot per cycle | [Ballotpedia, Partisan affiliations of registered voters](https://ballotpedia.org/Partisan_affiliations_of_registered_voters) | 2000–2026 | CC BY-SA (attribution, share-alike) |
| Governors before 2006, other statewide offices, legislative seats from 2023, 2026 results tables and race calls | [Wikipedia](https://en.wikipedia.org/) election and results pages | 1976–2026 | CC BY-SA 4.0 (attribution, share-alike) |
| Unofficial 2026 counts from official state feeds | [Open America](https://openamerica.io/elections/api/) | 2026 | Open America's API terms (attribution to Open America and the state election offices) |
| Odd-year governors (KY, LA, MS, NJ, VA) for the 2026 balance of power | Small hand-kept table in `src/lib/balance.ts` | 2023, 2025 | Facts, documented in the code |

### Known gaps

- State legislative vote totals stop at 2022 (the Klarner dataset's last release); from 2023 only seats by party are shown, with odd-year elections (LA, MS, NJ, VA) attached to the following even cycle. Nebraska's nonpartisan legislature is excluded.
- Statewide offices other than governor depend on a Wikipedia results page existing for that office, state and year.
- Senate composition is derived from election winners plus a small table of party switches (Shelby, Campbell, Jeffords, Sinema); appointments between elections are not reflected.
- No official statewide registration counts exist before 2004; party registration is available only for the states that record it.

## 2028 forecast

`#/2028` (the "2028 forecast" link in the header) is an early, poll-based projection of the 2028 presidential election with an editable electoral map. It reads `public/data/polls-2028.json`, which `npm run data:polls` (`scripts/fetch-polls-2028.mjs`) builds from Wikipedia's 2028 polling tables (CC BY-SA 4.0); the deploy workflow refreshes it with each build.

- **Projection.** Pick a matchup (sorted by how often it has been polled). States start from their 2024 two-party margin, move with the weighted national polling average (uniform swing) and blend in any state polls. 10,000 correlated simulations give win probabilities, an 80% electoral-vote range and Safe/Likely/Lean/Tossup ratings. "2024 result" and "2020 result" start from those maps instead.
- **Custom scenarios.** Click a state (or a Maine/Nebraska district tile) to cycle model → Democrat → Republican → tossup; hatched states are your picks. National and regional swing sliders, "Blank map", "Reset" and per-row pickers in the projections table all update the electoral-vote bar at once.
- **Shareable.** The scenario lives in the address, e.g. `#/2028?m=Vance%7CNewsom&s=2&o=PA:R,ME-2:T` (`m` matchup, `b` base, `s` national swing, `rN`/`rM`/`rS`/`rW` regional swings, `o` picks). "Copy link" copies it.
- **Code.** Model: `src/lib/forecast/` (`model.ts`, `units.ts`, `types.ts`; pure functions, `node scripts/test-forecast.mjs` exercises them). Page: `src/pages/Forecast2028.tsx` and `src/components/forecast/`. Maine and Nebraska district baselines: `src/data/district-results.json`.

These are hypothetical matchups two years out with no nominees; the page says so and is not a prediction.

## How the numbers are built

See `scripts/build-data.mjs`; the main rules are:

- Candidate lines are merged across ballot labels (fusion tickets), and a candidate with any Democratic or Republican line is credited to that party. Other candidates take the party of their largest line.
- Party buckets: Democratic, Republican, Libertarian, Green (any "Green" party), Independent (listed as independent, unaffiliated, no party or nonpartisan) and Other (all other parties, write-ins, scattering). Blank, void, over/under votes and exhausted ranked-choice ballots are dropped.
- Senate: general-election stage only. A state with both a regular and a special election keeps both; the regular one feeds the map, charts and national totals.
- House: regular general elections only (no specials or runoffs), summed across districts per state. Seats are the leading candidate per district.
- Registration: sum of jurisdictions reporting A1a in each EAVS; the counts of reporting and missing jurisdictions are kept so the app can flag low totals. North Dakota is excluded (no registration).
- Voters: UF ballots counted, else UF highest-office vote, else the largest MEDSL contest total that year.

The build prints warnings when a year or office comes back with fewer states than expected.

## How 2026 race calls, runoffs and Senate seats are handled

- A 2026 race is "projected" only when Wikipedia's election summary pages mark a winner (the `{{aye}}` mark editors add when citing AP or other media calls). Nothing else counts as a call; Open America publishes counts, never calls.
- A race where two candidates advance to a runoff shows as "runoff" and counts as neither called nor leading.
- The balance of power shows control only from seats held over plus called seats; a majority that depends on leading seats reads "leads for control, not called".
- Senate seats carry their class (1, 2 or 3). Regular 2026 races are for class 2 seats, the Florida and Ohio specials for class 3; holdovers are the seats of classes not on the ballot. Earlier cycles use the same rule (the regular race is for the class elected that year, a special for the other seat).
- Flip badges appear only for decided races.

## License

The code in this repository is released under the [MIT License](LICENSE).

### Data notice

The MIT License covers the code only. The data files (`src/data/elections.json`, `public/live/2026.json`, and anything under `data/raw/`) are compiled from the sources above and keep their sources' terms: CC0 for MIT MEDSL, the candidates dataset and Klarner; CC BY 4.0 for the UF Election Lab; public domain for the EAC and Census tables; CC BY-SA for Ballotpedia and Wikipedia material; and Open America's terms for the live feed. If you reuse the data, credit the sources and follow their terms (share-alike for the Wikipedia- and Ballotpedia-derived parts).

## Layout

```
.github/        workflows/deploy.yml (GitHub Pages build and hourly 2026 refresh)
scripts/        fetch-raw.mjs, build-data.mjs, fetch-live-2026.mjs, fetch-wikipedia-history.mjs, fetch-legislature-seats.mjs, wiki.mjs, lib.mjs
public/live/    2026.json (generated by data:live)
data/raw/       downloaded sources (git-ignored)
src/data/       elections.json (generated), state-paths.json (map outlines)
src/lib/        types, data accessors and formatting, hash routing
src/components/ map, charts, tiles, contest cards, tables, notes
```
