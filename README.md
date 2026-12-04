# Election Hub

A drillable, static site for U.S. election results, live at <https://election.wes-griffin.com>. There is no server, no database and no sign-in: the pages load JSON files and every number links to where it came from.

## What it covers

- **Federal elections, 1976–2026.** President (with electoral votes), U.S. Senate (regular, special and runoff contests) and U.S. House, every candidate line. 2026 results are unofficial until the certified returns replace them.
- **Governors and state legislatures.** Every governor contest 1976–2026, including the odd-year states (KY, LA, MS, NJ, VA). State house and senate votes and seats by party through 2022, and seats by party from 2023.
- **Every other statewide contest, 1976–2026.** Executive offices (attorney general, secretary of state, treasurer and so on), state supreme and appellate courts, judicial retention votes and statewide ballot measures, with primaries and runoffs where a source has them.
- **Local contests on the November ballot, 2016–2026**, from MEDSL's official precinct returns: county, municipal, school board, judicial and special-district offices and local ballot measures (see [Known gaps](#known-gaps)).
- **County maps** for President (1976–2024), U.S. Senate (1976–2024) and governor (1976–2024, odd years through 2019), plus county pages.
- **Registration and turnout.** Official registered voters (EAC, 2004–2024), the Census CPS reported registration and voting rates (1974–2024), ballots counted and turnout of the voting-eligible population (UF Election Lab, 1980–2024), and registered voters by party in the roughly 30 states that record it, set against each party's votes.
- **People.** One page per candidate in federal and statewide contests, with their whole record, linked to Bioguide where they served in Congress.
- **2028 forecast** (see [2028 forecast](#2028-forecast)).

## Everything is drillable

The site uses hash routes (`src/lib/route.ts`). Path segments name an entity and push a history entry; the query holds view settings (office, year, sort, filter, scenario) and replaces it. Unknown addresses show a not-found page; old links (`#/us?office=&year=`, `#/state/XX?office=&year=`, `#2028`) still work.

| Route | Page |
| --- | --- |
| `#/us?office=&year=` | National history: map, party vote, seats, registration, turnout (`#/` redirects here) |
| `#/state/XX?office=&year=` | One state's history |
| `#/us/registration`, `#/us/turnout`, `#/state/XX/registration`, `#/state/XX/turnout` | Registration and turnout series with the working behind each number (`?year=&section=`) |
| `#/office/<office>?year=` | One office in every state (e.g. `#/office/attorney_general?year=2018`, `#/office/ballot_measure?year=2026`) |
| `#/state/XX/office/<office>?year=` | One office in one state, every year |
| `#/race/<id>` | One contest with every candidate, county results and sources. Ids look like `2022-PA-house-07`, `2020-GA-senate-special-runoff`, `2024-US-president`; the path form `#/race/PA/house/2022/07` also works |
| `#/district/XX-NN?era=` | A House district across elections (`AK-00` for at-large) |
| `#/candidate/<slug>`, `#/candidate/bioguide/<id>` | A person's record |
| `#/party/<D\|R\|G\|L\|I\|O>?office=&year=&state=` | A party's totals |
| `#/year/<YYYY>` | Every contest in one election year, by state |
| `#/balance/<year>/<senate\|house\|governor>?party=&status=` | Balance of power, seat by seat |
| `#/county/<FIPS>?office=&year=` | One county (`#/place/<FIPS>` is an alias) |
| `#/local/XX/<year>` | Local contests in one state and year (`#/state/XX/local/<year>` is an alias) |
| `#/source`, `#/source/<id>` | The source registry (`src/lib/sources.ts`): what each source covers, its license and where it is used |
| `#/search?q=` | Search across people, places, offices, races and local contests |
| `#/2028` and sub-pages | The 2028 forecast (below) |

## 2028 forecast

`#/2028` is an early, poll-based projection of the 2028 presidential election with an editable electoral map. It is a set of hypothetical matchups with no nominees, and the page says so.

- **Model** (`src/lib/forecast/`, pure functions run in a web worker). Pick a matchup. Each state starts from its 2024 two-party margin, moves with a weighted national polling average (polls lose half their weight every 120 days; repeat polls by one pollster count less) and blends in state polls. 10,000 correlated simulations give win chances, an 80% electoral-vote range, Safe/Likely/Lean/Tossup ratings and tipping-point odds. "2024 result" and "2020 result" start from those maps instead. Maine and Nebraska districts are separate units.
- **Custom scenarios.** Click a state or district to cycle model → Democrat → Republican → tossup. National and regional swing sliders, "Blank map" and "Reset" update the electoral-vote bar at once.
- **Shareable.** The scenario lives in the address, e.g. `#/2028?m=Vance%7CNewsom&s=2&o=PA:R,ME-2:T` (`m` matchup, `b` base, `s` national swing, `rN`/`rM`/`rS`/`rW` regional swings, `o` picks). The share panel copies the link, downloads the map as PNG or SVG, and gives embed code for `#/2028/embed`.
- **Sub-pages:** `#/2028/national` (polling average and poll weights), `#/2028/ev` (electoral votes, snake chart, paths to 270), `#/2028/odds` (outcome distribution, tipping points), `#/2028/state/<XX or ME-2>`, `#/2028/candidate/<slug>`, `#/2028/poll/<id>`, `#/2028/pollster/<slug>`, `#/2028/primaries` (calendar and delegate tracker), `#/2028/approval`, `#/2028/markets` (prediction-market prices beside the model), `#/2028/history` (one snapshot per day), `#/2028/senate`, `#/2028/governor` and `#/2028/house` (editable down-ballot seat maps, with their own downloads and `#/2028/embed?chamber=`).

## Run it

Needs Node 22.6 or later (the scripts import TypeScript files directly; CI uses Node 24).

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # type-checks, then writes the static site to dist/
npm run preview      # serves dist/ at http://localhost:4173
```

The derived data files are not committed (see below), so on a fresh checkout run `npm run data:catalog` once before `npm run dev`; without it the office, year, people and search pages have nothing to load.

## Data layout

The site reads `src/data/` (bundled or loaded as JSON assets) and `public/data/` plus `public/live/` (fetched at runtime). `src/lib/datafiles.ts` is the contract for every file under `public/data/`.

| Path | What | Committed? |
| --- | --- | --- |
| `src/data/elections.json` | History dataset: party vote, seats, registration and turnout by state and cycle | Yes |
| `src/data/state-paths.json`, `src/data/district-results.json` | State outlines; Maine and Nebraska district results for 2028 | Yes |
| `public/live/2026.json` | Unofficial 2026 results and race calls | Yes (refreshed daily in CI) |
| `public/data/races/XX.json`, `races/US.json` | President, Senate, House and governor contests, every candidate, 1976–2026 | Yes (2026 refreshed daily) |
| `public/data/statewide/XX.json` | Every other statewide contest | Yes (this year and last refreshed daily) |
| `public/data/local/YYYY/XX.json`, `local/index.json`, `XX-renamed.json` | Local contests and coverage | Yes (2026 refreshed daily) |
| `public/data/county/`, `public/data/geo/` | County results (national and by state) and pre-projected outlines | Yes |
| `public/data/people.json`, `public/data/index.json` | Every person with a stable id; the coverage index | Yes (rewritten by `build-catalog`) |
| `public/data/polls-2028.json`, `approval.json`, `markets.json`, `primaries-2028.json`, `downballot-2028.json`, `forecast-history.json` | 2028 data | Yes (refreshed daily) |
| `public/data/baselines-2028.json` | 2020/2024 presidential baselines | Yes (rebuilt on every CI run) |
| `public/data/office/`, `years/`, `people/`, `search.json`, `search-local.json`, `search-local-names/`, `offices.json` | Per-office and per-year files, people shards, search indexes, office registry | **No:** derived by `scripts/build-catalog.mjs` on every build (git-ignored) |
| `data/raw/` | Downloaded sources and caches | No (git-ignored) |
| `data/people-overrides.json` | Hand-made person merges, splits and fixed slugs | Yes |
| `data/congress-legislators.json` | Copy of the congress-legislators ids, so refreshes in CI match people without `data/raw` | Yes |

CI starts the daily-refreshed files from the copies already deployed, not the committed ones (unless the committed copy is newer), so a failed fetch keeps the last good data.

## Data scripts

Historical data is built locally and committed. Several scripts need `curl`, `unzip`, `git` and `bsdtar`; the full historical runs download several GB.

| Command | Script | What it does | When |
| --- | --- | --- | --- |
| `npm run data:fetch` | `fetch-raw.mjs` | Downloads the raw sources into `data/raw/` (skips files already present) | One-off; again when a source publishes a new version |
| `npm run data:history` | `fetch-wikipedia-history.mjs` | Governors 1976–2004 and other statewide offices from 2000, from Wikipedia, cached in `data/raw/wikipedia/` | One-off (resumes if Wikipedia throttles) |
| `npm run data:legislature` | `fetch-legislature-seats.mjs` | Legislative seats by party from 2023 (Wikipedia) | One-off; after each election |
| `npm run data:build` | `build-data.mjs` | Writes `src/data/elections.json` | After the three above |
| `npm run data:races` | `build-races.mjs` | Writes `public/data/races/`; `--live` replaces only the 2026 races from `public/live/2026.json` | Full run one-off; `--live` daily in CI |
| `npm run data:statewide` | `fetch-statewide.mjs` | Writes `public/data/statewide/`: MEDSL precinct aggregates (`statewide-medsl.mjs`, slow), Kritzer, Wikipedia (`statewide-wiki-fetch.mjs`), NCSL | Full run one-off |
| `npm run data:statewide:recent` | `fetch-statewide.mjs --recent` | Re-fetches this year's and last year's Wikipedia pages and rebuilds | Daily in CI |
| `npm run data:local` | `fetch-local.mjs` | Writes `public/data/local/` from MEDSL (incremental; `--years 2026` for just 2026) | Full run one-off; `--years 2026` daily in CI |
| `npm run data:county` | `fetch-county.mjs` | Writes `public/data/county/` and `public/data/geo/` | One-off; when a new county release appears |
| `npm run data:live` | `fetch-live-2026.mjs` | Writes `public/live/2026.json` from Open America and Wikipedia | Daily in CI until the count is final |
| `npm run data:polls` | `fetch-polls-2028.mjs` | Writes `public/data/polls-2028.json` (Wikipedia, VoteHub, PollCheck, FEC) and the Maine/Nebraska district results | Daily in CI |
| `npm run data:2028` | `fetch-2028-extras.mjs` | Approval, markets, primary calendar and delegates, 2028 down-ballot seats | Daily in CI |
| `npm run data:snapshot` | `forecast-snapshot.mjs` | Appends today's forecast to `forecast-history.json` (CI uses `--no-backfill`) | Daily in CI |
| `npm run data:baselines` | `build-baselines-2028.mjs` | Writes `baselines-2028.json` from `elections.json` | Every CI run; locally after `data:build` |
| `npm run data:catalog` | `build-catalog.mjs` | People, person ids in the race files, year and office files, search, offices, index | Every CI run; locally after any data change |
| `npm run data:validate` | `validate-data.mjs` | Checks the whole `public/data/` tree (below) | Every CI run; locally before committing data |

A full rebuild runs, in order: `data:fetch`, `data:history`, `data:legislature`, `data:build`, `data:races`, `data:statewide`, `data:local`, `data:county`, `data:baselines`, `data:catalog`, `data:validate`.

Shared helpers: `lib.mjs`, `names.mjs` (name casing and typo fixes), `wiki.mjs`, `wikitable.mjs`, `poll-sources.mjs`, `statewide-*.mjs`, `polls-due.mjs` (the daily gate), `canonical-routes.mjs` (one real address per page kind, for the tests).

## Daily refresh and deployment

`.github/workflows/deploy.yml` builds the site and publishes `dist/` to GitHub Pages.

- **Schedule.** Crons at 12:05 and 13:05 UTC (7:05 a.m. Central in summer and in winter) and catch-ups at 14:35 and 16:35 UTC. A `check` job runs `scripts/polls-due.mjs` against the deployed files: each refresh runs once a day, on the first run at or after 7 a.m. Central. A scheduled run with nothing due stops there.
- **2026 results** (until Open America marks the count final): `data:live`, `build-races.mjs --live`, `fetch-statewide.mjs --recent` and `fetch-local.mjs --years 2026`.
- **2028:** `data:polls`, then `fetch-2028-extras.mjs` and `forecast-snapshot.mjs --no-backfill` (these also run after a results refresh, so 2026 winners reach the 2028 seat lists the same day).
- **Every run:** `data:baselines`, `build-catalog.mjs`, `validate-data.mjs --quiet` (reports, never blocks), `npm run build`, deploy.
- **Pushes** to `main` deploy the data already published without refreshing it. **Manual runs** (`workflow_dispatch`) refresh everything.

Each refresh step keeps the last good data when a source fails, and a failed step does not stop the deploy.

## Tests and validation

```bash
npm test              # test-forecast (model), test-sources (poll sources, no network), test-routes (route table, links, sources)
npm run typecheck
npm run data:validate # --all for every message, --quiet for counts, --data <dir> for a copy of the tree
npm run test:smoke    # opens every canonical route in headless Chrome; needs `npm run build && npm run preview` running
```

The validator checks every file against `src/lib/datafiles.ts`: shapes and ids, unique race ids, known source ids, winners and vote arithmetic, people and person ids, every search link, the index against the files on disk, county codes against the outlines, and the 2028 files. It exits 1 on any error.

## Known gaps

- **Local contests** cover only the November even-year general election as MEDSL compiles it: no off-cycle, spring, odd-year or runoff municipal elections, and nothing before 2016. 2020 comes from an older MEDSL version (March 2022). Missing state-years:

  | Year | MEDSL published no local file | Returns hold no local contests |
  | --- | --- | --- |
  | 2016 | AK, CA, CT, IA, ID, KS, MI, MO, ND, NE, OH, PA, TN, TX, UT, VT, WY | IN |
  | 2018 | AK, AR, CA, GA, ID, KS, MA, MO, ND, NE, NM, NY, PA, SC, SD, TN, UT, WI | MI |
  | 2020 | AZ, CA, IA, IN, KS, MA, MI, MN, MO, MS, ND, NJ, NM, NY, OR, PA, SD, TN, UT, WA | ID |
  | 2022 | none | CA, IA, KS, MI, NJ, NY, OR, PA, SC, TN, WI |
  | 2024 | none | PA, TN |
  | 2026 | Preliminary: grows daily as MEDSL publishes states | |

  `public/data/local/index.json` is the current list.
- **Statewide contests** from 2016 come from MEDSL's precinct returns, which miss some states in some years (Wikipedia fills what it can). Earlier years depend on Kritzer (state supreme courts and retention), a Wikipedia results page existing, or NCSL (ballot measures before 2012: pass/fail and percent yes only, no vote counts).
- **State legislatures:** vote totals stop at 2022 (Klarner's last release); from 2023 only seats by party, with odd-year elections attached to the following even cycle. Nebraska's nonpartisan legislature is excluded.
- **County maps:** none yet for 2026. Algara & Amlani has no Alaska, so Alaska appears only in MEDSL precinct years (2016, 2022, 2024), by state House district. Connecticut uses its 8 historical counties. Missouri 2004–2018 Senate and governor rows leave out Kansas City; the residual is added to Jackson County as a labeled estimate.
- **Senate composition** comes from election winners plus a few party switches; appointments between elections are not reflected.
- **Registration:** no official statewide counts before 2004; North Dakota has no registration; party registration only where states record it.

## How the numbers are built

- Candidate lines are merged across ballot labels (fusion tickets); a candidate with any Democratic or Republican line is credited to that party, others to their largest line.
- Party buckets: Democratic, Republican, Libertarian, Green, Independent (independent, unaffiliated, no party, nonpartisan) and Other (all other parties, write-ins, scattering). Blank, void, over/under votes and exhausted ranked-choice ballots are dropped.
- Shares are computed from votes and the contest total; a stored percentage is used only when votes are missing.
- House seats are the leading candidate per district; the House vote is summed across districts.
- Registration is the sum of jurisdictions reporting EAVS question A1a; the app flags low totals.
- Voters: UF ballots counted, else UF highest-office vote, else the largest contest total that year.
- 2026 race calls come only from the winner marks Wikipedia editors add when citing AP or other media calls; Open America publishes counts, never calls. Runoff races count as neither called nor leading, and the balance of power shows control only from holdovers plus called seats.

## Sources and licenses

Each source keeps its own terms; `#/source` lists them with exact URLs.

| Source | Used for | Terms |
| --- | --- | --- |
| [MIT Election Data and Science Lab](https://electionlab.mit.edu/data): President, Senate, House, state precinct, local precinct and county datasets | Federal returns 1976–2024, statewide contests 2016–2026, local contests, county results | CC0 1.0 (the 2016 local repository is MIT-licensed) |
| [Candidates in American General Elections](https://doi.org/10.7910/DVN/DGDRDT) (Snyder et al.) | 2024 House, governors 2006–2024, incumbency | CC0 1.0 |
| [UF Election Lab](https://election.lab.ufl.edu/voter-turnout/) | Ballots counted, VAP, VEP, 1980–2024 and 2026 estimates | CC BY 4.0 (attribution required) |
| [EAC, EAVS](https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys) | Registered voters 2004–2024 | Public domain |
| [Census Bureau, CPS tables A-3 and A-5](https://www.census.gov/data/tables/time-series/demo/voting-and-registration/voting-historical-time-series.html) | Reported registration and voting 1974–2024 | Public domain |
| [Klarner, State Legislative Election Returns](https://doi.org/10.7910/DVN/FJOGJB) | Legislative votes and seats 1967–2022 | CC0 1.0 |
| [Ballotpedia, Partisan affiliations of registered voters](https://ballotpedia.org/Partisan_affiliations_of_registered_voters) | Registration by party 2000–2026 | Numbers only (facts from state election offices); Ballotpedia's own text is GNU FDL and is not used. Not re-fetched automatically (bot challenge) |
| [Wikipedia](https://en.wikipedia.org/) | Older governors and statewide offices, ballot measures, legislative seats from 2023, 2026 counts and race calls, 2028 polls, approval polls, 2028 calendar and seats | CC BY-SA 4.0 (share-alike) |
| [Open America](https://openamerica.io/elections/api/) | Unofficial 2026 counts from state feeds | API terms: credit Open America and the state election offices |
| [VoteHub](https://votehub.com/polls/api/) | 2028 primary polls, approval and favorability | CC BY 4.0 per the API; VoteHub's site also says data may not be collected automatically without permission, and written confirmation is pending |
| [PollCheck](https://www.pollcheck.com/president-2028/) | 2028 head-to-head polls | CC BY-SA 4.0 |
| [FEC (OpenFEC)](https://www.fec.gov/data/candidates/president/?election_year=2028) | 2028 candidate filings | Public domain |
| [NARA Electoral College results](https://www.archives.gov/electoral-college) | Electoral votes | Public domain |
| [congress-legislators](https://github.com/unitedstates/congress-legislators) | Bioguide and other ids, name casing | CC0 1.0 |
| [Kritzer, State Supreme Court Election Data](https://doi.org/10.7910/DVN/1P1JFG) | Supreme court elections and retention votes | CC0 1.0 |
| [Algara & Amlani, county returns](https://doi.org/10.7910/DVN/DGUMFI) | County results through 2020 | CC0 1.0 |
| [NCSL ballot measures database via MSU IPPSR](https://ippsr.msu.edu/sites/default/files/ncsl/ncslballotmeasures.csv) | Ballot measures before 2012 | Facts only (title, year, pass/fail, percent yes) |
| [us-atlas](https://github.com/topojson/us-atlas) (Census cartographic boundaries) | State and county outlines | ISC; Census boundaries are public domain |
| [Polymarket](https://polymarket.com/), [PredictIt](https://www.predictit.org/) | 2028 market prices | Shown with credit and a link to each market; PredictIt's API is non-commercial with attribution. Kalshi is not used (its terms forbid display) |
| [DNC Rules and Bylaws Committee report, Aug 2026](https://demrulz.org/?p=6619) | 2028 Democratic calendar and delegates | Facts |
| [Rules of the Republican Party, Rule 14](https://prod-static.gop.com/media/Rules_Of_The_Republican_Party.pdf) | 2028 Republican delegate estimate | Facts |

## Maintenance

- **Retire the 2026 live refresh after certification.** The live step stops by itself once Open America marks the count final. When MEDSL and the UF Election Lab publish the certified 2026 files, add them to `fetch-raw.mjs`, rerun `data:fetch`, `data:build`, `data:races` and `data:catalog`, commit, then remove the live-results steps from the workflow. Keep the 7 a.m. crons for the 2028 data, and keep `fetch-local.mjs --years 2026` running (under the polls gate, or locally) until MEDSL's 2026 local release is complete.
- **After a push during the 2026 count,** start a manual run: pushes deploy the committed race, statewide and local files, which can be older than the last daily refresh.
- **GitHub pauses scheduled workflows after 60 days without commits.** Re-enable the workflow from the Actions tab if that happens.
- **`FEC_API_KEY`** (optional repository secret): a free api.data.gov key for the FEC lookups. Without it the public `DEMO_KEY` is used, which is often rate-limited; the polls file then keeps the previous FEC data.

## License

The code in this repository is released under the [MIT License](LICENSE).

### Data notice

The MIT License covers the code only. The data files (`src/data/*.json`, `public/live/`, `public/data/` and anything under `data/raw/`) are compiled from the sources above and keep their sources' terms: CC0 for MEDSL, the candidates dataset, Klarner, Kritzer, Algara & Amlani and congress-legislators; CC BY 4.0 for the UF Election Lab and VoteHub; public domain for the EAC, Census, FEC and National Archives material; CC BY-SA 4.0 for Wikipedia and PollCheck material; and the stated terms for Open America and the prediction markets. If you reuse the data, credit the sources and follow their terms (share-alike for the Wikipedia- and PollCheck-derived parts).
