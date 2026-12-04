import type { PartyCode } from "../../lib/route";
import type { PartyRegRow } from "../../lib/series-local/series";
import { fmtPct } from "../../lib/format";

type Key = "D" | "R" | "I" | "L" | "G" | "O";

/** Party roll columns, in display order. "I" is unaffiliated/independent registrants. */
export const PARTY_ROLL: { key: Key; party: PartyCode; label: string; short: string }[] = [
  { key: "D", party: "D", label: "Democratic", short: "Dem" },
  { key: "R", party: "R", label: "Republican", short: "Rep" },
  { key: "I", party: "I", label: "Unaffiliated", short: "Unaff." },
  { key: "L", party: "L", label: "Libertarian", short: "Lib" },
  { key: "G", party: "G", label: "Green", short: "Green" },
  { key: "O", party: "O", label: "Other parties", short: "Other" },
];

export const partyRollShare = (p: PartyRegRow, k: Key): number => (p.total > 0 ? (p[k] / p.total) * 100 : 0);

/** A 100% bar of the party rolls (decoration: the numbers are in the same row as text). */
export function PartyMixBar({ p }: { p: PartyRegRow }) {
  return (
    <span className="sl-mix" aria-hidden="true" title={PARTY_ROLL.filter((x) => p[x.key] > 0).map((x) => `${x.short} ${fmtPct(partyRollShare(p, x.key))}`).join(" · ")}>
      {PARTY_ROLL.map((x) =>
        p[x.key] > 0 ? <i key={x.key} style={{ width: `${partyRollShare(p, x.key)}%`, background: `var(--${x.party})` }} /> : null,
      )}
    </span>
  );
}
