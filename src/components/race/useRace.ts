// Loading a race by id: finds the file that holds it (races, statewide or local; see locateRace), and for the seat
// history also the files that hold the same seat's other races (governors sit in both files; local races in one file
// per year).

import { useMemo } from "react";
import type { Race, StateRaces } from "../../lib/datafiles";
import { loadLocal, loadRaces, loadStatewide, useData, type Loaded, type UseData } from "../../lib/fetchData";
import { locateRace, type FileKind, type RaceLocation } from "../../lib/race-district/race";

export type LoadedFile = { kind: FileKind; path: string; data: StateRaces };

export type RaceLoad =
  | { status: "bad-id" }
  | { status: "loading"; what: string }
  | { status: "failed"; state: UseData<StateRaces>; what: string }
  | { status: "not-found"; loc: RaceLocation; files: LoadedFile[]; missing: string[] }
  | { status: "ok"; loc: RaceLocation; race: Race; file: LoadedFile; files: LoadedFile[]; all: Race[]; extraLoading: boolean; canWiden: boolean };

function loaderFor(kind: FileKind, path: string): () => Promise<Loaded<StateRaces>> {
  if (kind === "local") {
    const m = /data\/local\/(\d{4})\/([A-Z]{2})\.json$/.exec(path);
    return () => loadLocal(Number(m?.[1]), m?.[2] ?? "");
  }
  const st = /([A-Z]{2})\.json$/.exec(path)?.[1] ?? "";
  return kind === "races" ? () => loadRaces(st) : () => loadStatewide(st);
}

const what = (kind: FileKind) => (kind === "local" ? "local results" : kind === "statewide" ? "statewide results" : "race results");

/** Local results exist for even-year November ballots in this range. */
export const LOCAL_YEARS: [number, number] = [2016, 2026];
const LOCAL_LIST = [2016, 2018, 2020, 2022, 2024, 2026];

export function useRace(id: string, wide = false): RaceLoad {
  const loc = useMemo(() => locateRace(id), [id]);
  const f0 = loc?.files[0] ?? null;
  const f1 = loc?.files[1] ?? null;
  const s0 = useData(loaderFor(f0?.kind ?? "races", f0?.path ?? ""), f0?.path ?? null);
  const found0 = s0.status === "ok" ? (s0.data.races.find((r) => r.id === id) ?? null) : null;
  // Second file: when the first does not hold the id, or for governors (whose odd-year races sit in the statewide file).
  const need1 = !!f1 && (s0.status === "missing" || (s0.status === "ok" && (!found0 || found0.office === "governor")));
  const s1 = useData(loaderFor(f1?.kind ?? "races", f1?.path ?? ""), need1 && f1 ? f1.path : null);
  const found1 = !found0 && s1.status === "ok" ? (s1.data.races.find((r) => r.id === id) ?? null) : null;
  const race = found0 ?? found1;

  // Local seats: the same office in other years (one file per year). Two years either side load at once; the rest
  // (four-year terms) when the visitor asks (`wide`), since local files are large.
  const isLocal = loc?.files[0]?.kind === "local" && !!race;
  const slot = (y: number) => (isLocal && loc && y !== loc.year && (wide || Math.abs(y - loc.year) === 2) ? `data/local/${y}/${loc.state}.json` : null);
  const st = loc?.state ?? "";
  const l0 = useData(() => loadLocal(LOCAL_LIST[0], st), slot(LOCAL_LIST[0]));
  const l1 = useData(() => loadLocal(LOCAL_LIST[1], st), slot(LOCAL_LIST[1]));
  const l2 = useData(() => loadLocal(LOCAL_LIST[2], st), slot(LOCAL_LIST[2]));
  const l3 = useData(() => loadLocal(LOCAL_LIST[3], st), slot(LOCAL_LIST[3]));
  const l4 = useData(() => loadLocal(LOCAL_LIST[4], st), slot(LOCAL_LIST[4]));
  const l5 = useData(() => loadLocal(LOCAL_LIST[5], st), slot(LOCAL_LIST[5]));
  const others = [l0, l1, l2, l3, l4, l5];

  return useMemo<RaceLoad>(() => {
    if (!loc || !f0) return { status: "bad-id" };
    if (s0.status === "idle" || s0.status === "loading") return { status: "loading", what: what(f0.kind) };
    if (s0.status === "error") return { status: "failed", state: s0, what: what(f0.kind) };
    if (need1 && f1 && (s1.status === "idle" || s1.status === "loading")) return { status: "loading", what: what(f1.kind) };
    if (need1 && f1 && s1.status === "error" && !found0) return { status: "failed", state: s1, what: what(f1.kind) };
    const files: LoadedFile[] = [];
    const missing: string[] = [];
    if (s0.status === "ok") files.push({ ...f0, data: s0.data });
    else missing.push(f0.path);
    if (need1 && f1) {
      if (s1.status === "ok") files.push({ ...f1, data: s1.data });
      else if (s1.status === "missing") missing.push(f1.path);
    }
    if (!race) return { status: "not-found", loc, files, missing };
    const file = files.find((f) => f.data.races.includes(race))!;
    const extra: LoadedFile[] = [];
    others.forEach((o, i) => {
      const path = slot(LOCAL_LIST[i]);
      if (path && o.status === "ok") extra.push({ kind: "local", path, data: o.data });
    });
    const all = [...files, ...extra].flatMap((f) => f.data.races);
    const extraLoading = others.some((o, i) => slot(LOCAL_LIST[i]) != null && o.status === "loading");
    const canWiden = isLocal && !wide && LOCAL_LIST.some((y) => loc.year !== y && Math.abs(y - loc.year) > 2);
    return { status: "ok", loc, race, file, files: [...files, ...extra], all, extraLoading, canWiden };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc, f0, f1, s0, s1, l0, l1, l2, l3, l4, l5, race, need1, found0, wide, isLocal]);
}
