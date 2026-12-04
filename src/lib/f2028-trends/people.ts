// Match a 2028 candidate's name to a person in data/people.json (the history side), so the 2028 candidate page can
// link to #/candidate/<id>. Pure.

import type { Person, PeopleFile } from "../datafiles";

/** "Ronald D. (Ron) DeSantis" -> "ronald d ron desantis"; accents, periods and apostrophes dropped. */
export function normName(s: string): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv"]);

/** Spellings of a recorded name: as is, with the nickname in brackets as the first name, and first + last word. */
function variants(name: string): string[] {
  const out = new Set<string>();
  const n = normName(name);
  if (n) out.add(n);
  const nick = /\(([^)]+)\)/.exec(name);
  const words = n.split(" ").filter((w) => w && !SUFFIX.has(w));
  const last = words[words.length - 1];
  if (nick && last) out.add(`${normName(nick[1])} ${last}`);
  const plain = normName(name.replace(/\([^)]*\)/g, " ")).split(" ").filter((w) => w && !SUFFIX.has(w));
  if (plain.length >= 2) out.add(`${plain[0]} ${plain[plain.length - 1]}`);
  return [...out];
}

export type PersonMatch = { best: Person | null; others: Person[]; exact: boolean };

const cache = new WeakMap<PeopleFile, Map<string, Person[]>>();
function byName(file: PeopleFile): Map<string, Person[]> {
  let m = cache.get(file);
  if (m) return m;
  m = new Map();
  for (const p of file.people ?? []) {
    if (!p?.id || !p.name) continue;
    for (const v of new Set([p.name, ...(p.aliases ?? [])].flatMap(variants))) {
      const list = m.get(v) ?? [];
      if (!list.includes(p)) list.push(p);
      m.set(v, list);
    }
  }
  cache.set(file, m);
  return m;
}

/**
 * The person a 2028 candidate most likely is: an exact name or alias match first, then first and last name.
 * Among several, the one of the candidate's party, then the most recent, then the one with the most races.
 */
export function matchPerson(file: PeopleFile, name: string, parties: string[]): PersonMatch {
  const idx = byName(file);
  const full = normName(name);
  let exact = true;
  let list = idx.get(full) ?? [];
  if (!list.length) {
    exact = false;
    const seen = new Set<Person>();
    for (const v of variants(name)) for (const p of idx.get(v) ?? []) seen.add(p);
    list = [...seen];
  }
  if (!list.length) return { best: null, others: [], exact: false };
  const ranked = [...list].sort(
    (a, b) => +parties.includes(b.party) - +parties.includes(a.party) || (b.span?.[1] ?? 0) - (a.span?.[1] ?? 0) || (b.races?.length ?? 0) - (a.races?.length ?? 0),
  );
  const best = ranked[0];
  // A namesake of another party is not offered as the person, only listed.
  if (parties.length && !parties.includes(best.party) && !exact) return { best: null, others: ranked.slice(0, 5), exact };
  return { best, others: ranked.slice(1, 5), exact };
}
