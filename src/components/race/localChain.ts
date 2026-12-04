// Local offices across years. MEDSL names the same office differently from year to year ("Alamance County Sheriff" in
// 2022, "County Sheriff (Alamance County)" in another year), so the exact-id match the seat history uses misses them.
// This matches on the counties the contest covers plus the office name with the place words taken out.
import type { Race } from "../../lib/datafiles";
import { raceSortKey, type SeatChain } from "../../lib/race-district/race";

const STOP = new Set(["county", "counties", "city", "town", "township", "village", "parish", "borough", "of", "the", "and", "for", "a"]);

const words = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** "37001|sheriff": the counties, then the office words that are not the place's name. Null when there is nothing to match on. */
export function localKey(r: Race): string | null {
  if (!r.office.startsWith("local-") || r.measure) return null;
  const place = new Set(words(r.place));
  const keep = (w: string) => !STOP.has(w) && !place.has(w);
  const office = [...new Set(words(r.officeLabel).filter(keep))].sort();
  if (!office.length) return null;
  const seat = words(r.seat).filter(keep);
  return `${[...(r.counties ?? [])].sort().join(",")}|${office.join(" ")}|${seat.join(" ")}`;
}

/** The same local office in every loaded year (general elections), oldest first, with previous and next. */
export function localChain(r: Race, all: Race[]): SeatChain | null {
  const key = localKey(r);
  if (!key) return null;
  const races = all
    .filter((x) => x.state === r.state && x.stage === r.stage && !!x.primaryParty === !!r.primaryParty && localKey(x) === key)
    .sort((a, b) => raceSortKey(a).localeCompare(raceSortKey(b)));
  const k = raceSortKey(r);
  const prev = [...races].reverse().find((x) => x.year < r.year && raceSortKey(x) < k) ?? null;
  const next = races.find((x) => x.year > r.year && raceSortKey(x) > k) ?? null;
  return { key: `local:${key}`, races, prev, next };
}
