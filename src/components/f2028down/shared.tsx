// Helpers shared by the 2028 Senate, governor and House map components (#/2028/senate, /governor, /house).
import { Fragment, useCallback, useSyncExternalStore, type ReactNode } from "react";
import { DrillLink } from "../DrillLink";
import { fmtChance, fmtMargin } from "../../lib/format";
import { districtLabel, districtShort, nameSlug, stateLabel } from "../../lib/links";
import { PICK_RATING, range80, type DbChamber, type Pick, type Rating, type SeatProjection } from "../../lib/downballot/model";

/** Shade step for a rating: Safe 4, Likely 3, Lean 2, Tossup 0. */
export function ratingStep(r: Rating): { side: "D" | "R" | null; step: number } {
  if (r === "Tossup") return { side: null, step: 0 };
  return { side: r.endsWith("D") ? "D" : "R", step: r.startsWith("Safe") ? 4 : r.startsWith("Likely") ? 3 : 2 };
}

/** Fill for a rating: a CSS variable set on the page root by f2028-downballot.css (light and dark). */
export function ratingFill(r: Rating): string {
  const { side, step } = ratingStep(r);
  return side ? `var(--db-${side}-${step})` : "var(--db-mid)";
}

/** Class for text on a rating fill: strong fills (steps 3-4) need the high-contrast text color. */
export const onFillClass = (r: Rating): string => (ratingStep(r).step >= 3 ? "db-on-strong" : "db-on-soft");

/** "Safe D", "Lean R", "Tossup". */
export const pickLabel = (p: Pick): string => PICK_RATING[p];

/** The seat's name: "Pennsylvania", "Tennessee (special)", "PA-07". */
export function seatName(p: SeatProjection, chamber: DbChamber): string {
  if (chamber === "house") return districtShort(p.code);
  return `${stateLabel(p.seat.state)}${p.seat.special ? " (special)" : ""}`;
}

/** The long form for dialogs and screen readers: "Pennsylvania Senate seat", "Pennsylvania's 7th District". */
export function seatLongName(p: SeatProjection, chamber: DbChamber): string {
  if (chamber === "house") return districtLabel(p.code);
  if (chamber === "governor") return `${stateLabel(p.seat.state)} governor`;
  return `${stateLabel(p.seat.state)} Senate${p.seat.special ? " special election" : " seat"}`;
}

/** "Katie Britt (R)", "Open seat", "Vacant or appointee". */
export function incumbentText(p: SeatProjection): string {
  const i = p.seat.incumbent;
  if (!i) return p.seat.special ? "Appointee or vacant" : "No 2026 winner yet";
  return `${i.name} (${i.party})`;
}

/** "D 64%" (the favorite's chance) or "Even". */
export function chanceText(pD: number): string {
  if (Math.abs(pD - 0.5) < 0.005) return "50–50";
  return pD > 0.5 ? `D ${fmtChance(pD)}` : `R ${fmtChance(1 - pD)}`;
}

export function rangeText(p: SeatProjection): string {
  const [lo, hi] = range80(p);
  return `${fmtMargin(lo)} to ${fmtMargin(hi)}`;
}

/** The facts read out for a seat on the map (its accessible name). */
export function seatFacts(p: SeatProjection, chamber: DbChamber): string {
  const bits = [seatLongName(p, chamber), incumbentText(p), `Model ${fmtMargin(p.margin)}, ${chanceText(p.pD)}, ${p.rating}`];
  if (p.pick) bits.push(`Your pick: ${pickLabel(p.pick)}`);
  bits.push("Press Enter to choose a rating");
  return bits.join(". ");
}

/** True while the media query matches; follows resizes and rotation. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** Phones and touch screens: small units become tap buttons under the map, and the picker a bottom sheet. */
export const TOUCH_QUERY = "(max-width: 900px), (pointer: coarse)";
export const SHEET_QUERY = "(max-width: 520px)";

/** Where a picker opens: the pointer (or the element's center for the keyboard) and the element to refocus on close. */
export type PickerAnchor = { x: number; y: number; el: HTMLElement | SVGElement };

export function centerOf(el: HTMLElement | SVGElement): PickerAnchor {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
}

/** "Lisa Murkowski (R)" or "Patricia "Pat" Moore (D) 17.89%" inside a data note. */
const NOTE_PERSON = /([A-Z][A-Za-z.'"\u2019\- ]*?) \(([A-Z])\)( \d+(?:\.\d+)?%)?/g;

/**
 * A seat's data note with its people and numbers linked: each "Name (P)" to the person's page (the site's person-id
 * pattern, name + state, as for incumbents) and each vote share to the race the note is about.
 */
export function NoteText({ p, chamber }: { p: SeatProjection; chamber: DbChamber }): ReactNode {
  const note = p.seat.note ?? "";
  const race = { kind: "race" as const, id: p.seat.raceId ?? `${p.seat.prior.year}-${p.seat.state}-${chamber}` };
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of note.matchAll(NOTE_PERSON)) {
    const at = m.index ?? 0;
    if (at > last) out.push(note.slice(last, at));
    const [, name, party, share] = m;
    out.push(
      <Fragment key={k++}>
        <DrillLink to={{ kind: "candidate", slug: `${nameSlug(name.replace(/"[^"]*"\s*/g, ""))}-${p.seat.state.toLowerCase()}` }}>{name}</DrillLink> ({party})
        {share ? (
          <>
            {" "}
            <DrillLink to={race}>{share.trim()}</DrillLink>
          </>
        ) : null}
      </Fragment>,
    );
    last = at + m[0].length;
  }
  if (last < note.length) out.push(note.slice(last));
  return <>{out}</>;
}
