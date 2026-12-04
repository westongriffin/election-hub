import { fmtInt, fmtPct } from "../../lib/format";
import { stateLabel } from "../../lib/links";
import { seriesRoute } from "../../lib/series-local/hrefs";
import { votersKindLabel, votersSource, type SeriesRow } from "../../lib/series-local/series";
import { DrillLink } from "../DrillLink";
import { RouteLink } from "./RouteLink";
import { PARTY_ROLL, partyRollShare } from "./PartyRoll";

/** "+12,345" / "−12,345" (true minus sign). */
export function fmtSigned(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (Math.round(n) === 0) return "0";
  return `${n > 0 ? "+" : "−"}${fmtInt(Math.abs(n))}`;
}

/** "+1.8%" / "−1.8%" for a relative change. */
export function fmtSignedPct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const r = Math.round(Math.abs(n) * 10) / 10;
  if (r === 0) return "0.0%";
  return `${n > 0 ? "+" : "−"}${r.toFixed(1)}%`;
}

/** Where a year leads outside the series: the state's page that year, or the national page. */
function YearLinks({ state, year }: { state: string; year: number }) {
  return (
    <p className="sl-working-links">
      {state === "US" ? (
        <DrillLink to={{ kind: "us", year }}>United States in {year}</DrillLink>
      ) : (
        <DrillLink to={{ kind: "state", state, year }}>
          {stateLabel(state)} in {year}
        </DrillLink>
      )}
      <DrillLink to={{ kind: "year", year }}>Every {year} race</DrillLink>
    </p>
  );
}

/** The working behind one year's turnout figures. */
export function TurnoutWorking({ state, r }: { state: string; r: SeriesRow }) {
  const us = state === "US";
  return (
    <div className="sl-working">
      <h3 className="sl-h3">
        {r.year}
        {r.pending ? " (unofficial)" : ""}: how turnout is worked out
      </h3>
      <ul>
        {r.voters != null ? (
          <li>
            <strong>Voters {fmtInt(r.voters)}</strong>: {votersKindLabel(r.votersKind, us)}
            {us && r.votersStates != null ? (
              <>
                {" "}
                ({r.votersBallots ?? 0} of {r.votersStates} states report ballots counted)
              </>
            ) : null}
            , from the <DrillLink to={{ kind: "source", id: votersSource(r.votersKind) }}>{r.votersKind === "highest-medsl" ? "MIT returns" : "UF Election Lab"}</DrillLink>.
            {!us && r.ballots != null && r.highest != null && r.ballots > r.highest ? (
              <> Ballots counted exceed the highest-office vote ({fmtInt(r.highest)}) by {fmtInt(r.ballots - r.highest)}: voters who skipped the top race.</>
            ) : null}
          </li>
        ) : (
          <li>No count of voters for {r.year}{r.pending ? " yet: it is added when the UF Election Lab publishes certified figures" : ""}.</li>
        )}
        {r.vep != null ? (
          <li>
            <strong>VEP turnout</strong> = voters {fmtInt(r.voters)} ÷ voting-eligible population {fmtInt(r.vep)}
            {r.vepRate != null ? <> = <strong>{fmtPct(r.vepRate)}</strong></> : null}. The voting-eligible population is adult citizens, minus people
            barred by felony laws, plus eligible voters overseas{r.pending ? " (an estimate for this year)" : ""}.
          </li>
        ) : null}
        {r.vap != null ? (
          <li>
            <strong>VAP turnout</strong> = voters ÷ voting-age population {fmtInt(r.vap)}
            {r.vapRate != null ? <> = <strong>{fmtPct(r.vapRate)}</strong></> : null}. The voting-age population counts every resident 18 or older,
            citizens or not.
          </li>
        ) : null}
        {r.regTurnout != null ? (
          <li>
            <strong>Turnout of registered voters</strong> = voters ÷{" "}
            <RouteLink route={seriesRoute(state, "registration", { year: r.year })}>registered {fmtInt(r.reg)}</RouteLink> ={" "}
            <strong>{fmtPct(r.regTurnout)}</strong>.
          </li>
        ) : null}
        {r.voteCpsPct != null ? (
          <li>
            <strong>Census survey</strong>: {fmtPct(r.voteCpsPct)} of the voting-age population said they voted (
            <DrillLink to={{ kind: "source", id: "cps" }}>Current Population Survey</DrillLink>; a survey, which runs higher than the counts).
          </li>
        ) : null}
      </ul>
      <YearLinks state={state} year={r.year} />
    </div>
  );
}

/** The working behind one year's registration figures. */
export function RegistrationWorking({ state, r }: { state: string; r: SeriesRow }) {
  const us = state === "US";
  const pr = r.partyReg;
  return (
    <div className="sl-working">
      <h3 className="sl-h3">
        {r.year}
        {r.pending ? " (unofficial)" : ""}: where the registration figures come from
      </h3>
      <ul>
        {r.reg != null ? (
          <li>
            <strong>Registered {fmtInt(r.reg)}</strong>: every registered voter, active and inactive (question A1a of the{" "}
            <DrillLink to={{ kind: "source", id: "eavs" }}>EAVS</DrillLink>),{" "}
            {us ? (
              <>summed over {r.regStates ?? "—"} states.</>
            ) : r.regN != null ? (
              <>
                summed over {fmtInt(r.regN)} local jurisdictions
                {r.regMissing ? <>; {fmtInt(r.regMissing)} did not report, so the total runs low.</> : <>; all reported.</>}
              </>
            ) : (
              <>summed by state.</>
            )}
          </li>
        ) : (
          <li>
            No official registration count for {r.year}
            {r.year < 2004 ? " (the EAVS series starts in 2004)" : state === "ND" ? " (North Dakota has no voter registration)" : r.pending ? " yet" : ""}.
          </li>
        )}
        {r.regChange != null && r.regPrevYear != null && r.reg != null ? (
          <li>
            Change since <RouteLink route={seriesRoute(state, "registration", { year: r.regPrevYear })}>{r.regPrevYear}</RouteLink>: {fmtSigned(r.regChange)} (
            {fmtSignedPct((r.regChange / (r.reg - r.regChange)) * 100)}).
          </li>
        ) : null}
        {r.regOfVep != null ? (
          <li>
            <strong>Registered as a share of eligible voters</strong> = {fmtInt(r.reg)} ÷{" "}
            <RouteLink route={seriesRoute(state, "turnout", { year: r.year })}>VEP {fmtInt(r.vep)}</RouteLink> = <strong>{fmtPct(r.regOfVep)}</strong>
            {r.regOfVep > 100 ? ". It passes 100% because the rolls keep inactive voters who have moved or died until they are removed." : "."}
          </li>
        ) : null}
        {r.regCpsPct != null ? (
          <li>
            <strong>Census survey</strong>: {fmtPct(r.regCpsPct)} of the voting-age population said they were registered (
            <DrillLink to={{ kind: "source", id: "cps" }}>Current Population Survey</DrillLink>; self-reported).
          </li>
        ) : null}
        {pr ? (
          <li>
            <strong>By party</strong>, as of {pr.asOf}
            {us && pr.states ? <> in the {pr.states} states that register by party</> : null} (
            <DrillLink to={{ kind: "source", id: "ballotpedia-reg" }}>Ballotpedia, from state election offices</DrillLink>):{" "}
            {PARTY_ROLL.filter((p) => pr[p.key] > 0).map((p, i, all) => (
              <span key={p.key}>
                {/* The party name opens the party's results; the registration count opens the source it was taken from. */}
                <DrillLink to={{ kind: "party", party: p.party, state: us ? null : state, year: r.year }}>{p.label}</DrillLink>{" "}
                <DrillLink to={{ kind: "source", id: "ballotpedia-reg" }} aria-label={`${p.label}: ${fmtInt(pr[p.key])} registered, ${fmtPct(partyRollShare(pr, p.key))} (source)`}>
                  {fmtInt(pr[p.key])} ({fmtPct(partyRollShare(pr, p.key))})
                </DrillLink>
                {i < all.length - 1 ? ", " : ""}
              </span>
            ))}
            {" "}of {fmtInt(pr.total)} on the party rolls.
          </li>
        ) : null}
      </ul>
      <YearLinks state={state} year={r.year} />
    </div>
  );
}
