// The nomination polling average, as shown on #/2028 (nomination cards), #/2028/primaries and #/2028/candidate/<slug>:
// one rule everywhere, so a number on one page is the number on the page it links to.
//
// National primary polls that ended in the last NOMINATION_WINDOW_DAYS days, weighted by the model's poll weights
// (nominationAverage in model.ts); when no poll falls in that window, every poll (the weights still favor newer ones).
import { nominationAverage } from "./model";
import type { NominationAverage, PrimaryPoll } from "./types";

export const NOMINATION_WINDOW_DAYS = 120;

/** The polls the nomination average uses, and whether they are the window (true) or the all-polls fallback (false). */
export function nominationPolls(polls: PrimaryPoll[], asOf: Date): { used: PrimaryPoll[]; windowed: boolean } {
  const cutoff = asOf.getTime() - NOMINATION_WINDOW_DAYS * 86_400_000;
  const inWindow = polls.filter((p) => {
    const t = Date.parse(`${p.end}T00:00:00Z`);
    return Number.isFinite(t) && t >= cutoff;
  });
  return inWindow.length ? { used: inWindow, windowed: true } : { used: polls, windowed: false };
}

/** The standings: top `top` candidates by weighted share, with the polls used. */
export function nominationStandings(polls: PrimaryPoll[], asOf: Date, top: number): { list: NominationAverage; used: PrimaryPoll[]; windowed: boolean } {
  const { used, windowed } = nominationPolls(polls, asOf);
  return { list: nominationAverage(used, asOf, top), used, windowed };
}
