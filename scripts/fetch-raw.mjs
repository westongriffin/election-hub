#!/usr/bin/env node
// Downloads every public source file the build needs into data/raw/.
// Re-run whenever a source publishes a new version. Files already present are skipped.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const RAW = path.join(ROOT, "data", "raw");
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0 Safari/537.36";

const DV = (id) => `https://dataverse.harvard.edu/api/access/datafile/${id}?format=original`;
const UF = (f) => `https://election.lab.ufl.edu/data-downloads/turnoutdata/${f}`;
const CENSUS = (f) => `https://www2.census.gov/programs-surveys/cps/tables/time-series/voting-historical-time-series/${f}`;

/** [destination relative to data/raw, url, unzip into (optional)] */
const FILES = [
  // MIT Election Data + Science Lab, Harvard Dataverse (CC0). File ids from the dataset records:
  // President doi:10.7910/DVN/42MVDX, Senate doi:10.7910/DVN/PEJ5QU.
  ["medsl/1976-2024-president.csv", DV(13887042)],
  ["medsl/1976-2024-senate-state.csv", DV(13887039)],
  ["medsl/codebook-president.md", DV(7241480)],
  ["medsl/codebook-senate.md", DV(6708560)],
  // MEDSL U.S. House 1976–2022 (doi:10.7910/DVN/IG0UN2). The Dataverse copy sits behind a guestbook form,
  // so this pulls the TidyTuesday mirror of the same file. The 1976–2024 version must be downloaded by hand
  // (see README) and saved as medsl/1976-2024-house.csv; the build prefers it when present.
  ["medsl/1976-2022-house.csv", "https://raw.githubusercontent.com/rfordatascience/tidytuesday/master/data/2023/2023-11-07/house.csv"],
  // "Candidates in American General Elections" 2006–2024 (doi:10.7910/DVN/DGDRDT): President, Senate, House and
  // Governor returns by candidate. Fills the 2024 House gap and supplies governor races. Tab-delimited export.
  ["cand/candidates_2006-2024.tsv", "https://dataverse.harvard.edu/api/access/datafile/13461690"],
  // Klarner, State Legislative Election Returns 1967–2022 (doi:10.7910/DVN/FJOGJB, CC0): contest-level file.
  ["slers/202_contest.tsv", "https://dataverse.harvard.edu/api/access/datafile/10273086"],
  ["slers/202_codebook.docx", "https://dataverse.harvard.edu/api/access/datafile/10273082"],
  // Ballotpedia, "Partisan affiliations of registered voters": one registration-by-party table per election cycle, 2000–2026.
  ["ballotpedia/partisan_affiliations.html", "https://ballotpedia.org/Partisan_affiliations_of_registered_voters"],
  // University of Florida Election Lab (Michael McDonald), CC BY 4.0.
  ["uf/Turnout_1980_2022_v1.2.csv", UF("Turnout_1980_2022_v1.2.csv")],
  ["uf/Turnout_1980_2022_v1.2_doc.txt", UF("Turnout_1980_2022_v1.2_doc.txt")],
  ["uf/Turnout_2024G_v0.4.csv", UF("Turnout_2024G_v0.4.csv")],
  ["uf/Turnout_2024G_v0.4_doc.txt", UF("Turnout_2024G_v0.4_doc.txt")],
  ["uf/Turnout_2026G_v0.1.csv", UF("Turnout_2026G_v0.1.csv")],
  ["uf/Turnout_2026G_v0.1_doc.txt", UF("Turnout_2026G_v0.1_doc.txt")],
  // U.S. Census Bureau, CPS Voting and Registration Supplement historical tables (by state).
  ["census/a5a.xlsx", CENSUS("a5a.xlsx")],
  ["census/a5b.xlsx", CENSUS("a5b.xlsx")],
  ["census/hst_vote03a.xlsx", CENSUS("hst_vote03a.xlsx")],
  ["census/hst_vote03b.xlsx", CENSUS("hst_vote03b.xlsx")],
  // U.S. Election Assistance Commission, Election Administration and Voting Survey (EAVS).
  ["eavs/2024.zip", "https://www.eac.gov/sites/default/files/2026-02/2024_EAVS_for_Public_Release_nolabel_V2_csv.zip", "eavs/2024"],
  ["eavs/2022.zip", "https://www.eac.gov/sites/default/files/2023-12/2022_EAVS_for_Public_Release_nolabel_V1.1_CSV.zip", "eavs/2022"],
  ["eavs/2020.zip", "https://www.eac.gov/sites/default/files/2023-12/2020_EAVS_for_Public_Release_nolabel_V1.2_CSV.zip", "eavs/2020"],
  ["eavs/2018.csv", "https://www.eac.gov/sites/default/files/Research/EAVS_2018_for_Public_Release_Updates3.csv"],
  ["eavs/2016.zip", "https://www.eac.gov/sites/default/files/2023-12/EAVS_2016_for_Public_Release_nolabel_V1.1_CSV.zip", "eavs/2016"],
  ["eavs/2014.zip", "https://www.eac.gov/sites/default/files/eac_assets/1/1/2014_EAVS_Excel_Files1.zip", "eavs/2014"],
  ["eavs/2012_NVRA.xlsx", "https://www.eac.gov/sites/default/files/eac_assets/1/1/2012EAVS_NVRAData.xlsx"],
  ["eavs/2010_A.xls", "https://www.eac.gov/sites/default/files/eac_assets/1/6/2010EAVS_A_Final.xls"],
  ["eavs/2008.zip", "https://www.eac.gov/sites/default/files/eac_assets/1/6/2008%20eavs%20xls%20august%2011%202010.zip", "eavs/2008"],
  ["eavs/2006.zip", "https://www.eac.gov/sites/default/files/eac_assets/1/6/2006%20UOCAVA%20Survey%20All%20Data.zip", "eavs/2006"],
  ["eavs/2004.zip", "https://www.eac.gov/sites/default/files/eac_assets/1/6/State%20Data%20Tables%202004%20UOCAVA%20Survey.zip", "eavs/2004"],
];

for (const [rel, url, unzipTo] of FILES) {
  const dest = path.join(RAW, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    console.log(`skip   ${rel}`);
  } else {
    console.log(`fetch  ${rel}`);
    execFileSync("curl", ["-sSL", "--fail", "--max-time", "600", "-A", UA, "-o", dest, url], { stdio: "inherit" });
  }
  if (unzipTo) {
    const dir = path.join(RAW, unzipTo);
    if (!fs.existsSync(dir) || fs.readdirSync(dir).length === 0) {
      fs.mkdirSync(dir, { recursive: true });
      execFileSync("unzip", ["-oq", dest, "-d", dir], { stdio: "inherit" });
      console.log(`unzip  ${rel} -> ${unzipTo}`);
    }
  }
}
console.log("done. Now run: npm run data:build");
