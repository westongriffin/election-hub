// County-level results map for one office and year, national or zoomed to a state.
// Data: data/county/<office>-<year>.json (CountyResults) and data/geo/counties-us.json or counties-<ST>.json (CountyGeo);
// Alaska is drawn by state House district (states.AK.geo) because that is how it reports.
// Every county is a real link to #/county/<fips>?office=&year=. Keyboard: one tab stop; arrow keys move between
// counties, Enter opens one, Escape hides the tooltip.

import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import "../../styles/county.css";
import type { CountyGeo, CountyRow } from "../../lib/datafiles";
import { countyStatePath, fetchJson, loadCounty, loadCountyInState, useData, type Loaded } from "../../lib/fetchData";
import { DataStatus } from "../ErrorBoundary";
import { DrillLink } from "../DrillLink";
import { hrefFor, officeLabel, stateLabel } from "../../lib/links";
import { STATE_TABLE, navigate } from "../../lib/route";
import { PARTY_NAME, fmtDate, fmtStamp, fmtInt, fmtMargin, fmtPct, partyVar } from "../../lib/format";
import type { Party } from "../../lib/types";
import {
  RAMP_STEPS,
  akInsetTransform,
  countyFullName,
  countyLabel,
  coverageNotes,
  electionDay,
  nearestInDirection,
  pathBox,
  rowFill,
  rowMargin,
  rowOther,
  rowWinner,
  share,
  type CountyOffice,
} from "../../lib/county/county";
import { SourceCredit, type CreditItem } from "./SourceCredit";
import { getSource } from "../../lib/sources";
import { CmScroll } from "./CmScroll";

export type CountyMapCardProps = {
  office: CountyOffice;
  year: number;
  state: string | null;
  /** Optional: a county to outline (the county page passes its own FIPS). */
  focus?: string | null;
};

const GEO_RE = /^data\/geo\/[A-Za-z0-9-]+\.json$/;
const hasCounties = (d: unknown) =>
  d && typeof d === "object" && "counties" in d ? null : 'The file is not in the expected format (no "counties").';
const loadGeoFile = (path: string): Promise<Loaded<CountyGeo>> =>
  GEO_RE.test(path)
    ? fetchJson<CountyGeo>(path, { check: hasCounties })
    : Promise.resolve({
        status: "error",
        url: path,
        message: "Not a map file.",
      });
const geoPathFor = (scope: string) => (scope === "US" ? "data/geo/counties-us.json" : `data/geo/counties-${scope}.json`);

type Status = "data" | "nodata" | "norace";
type Shape = {
  fips: string;
  name: string;
  state: string;
  d: string;
  row?: CountyRow;
  status: Status;
  inset: boolean;
  label: string;
};

function stateWord(st: string) {
  return st === "AK" ? "Alaska" : stateLabel(st);
}

const noDataText = (fips: string) =>
  fips === "15005" ? "Kalawao County does not run its own elections; its few votes are counted in Maui County." : "No county figures in the source.";

/** One-line spoken summary of a county's result. */
function describe(s: Shape, office: string, year: number): string {
  const where = countyFullName(s.name, s.state, s.fips);
  if (s.status === "norace") return `${where}: no ${office} race in the data for ${year}.`;
  if (s.status === "nodata" || !s.row) return `${where}: ${noDataText(s.fips)}`;
  const r = s.row;
  const top = (r.c ?? []).slice(0, 2).map(([n, p, v]) => `${n} (${p}) ${fmtPct(share(v, r.total))}`);
  const lines = top.length ? top.join(", ") : `Democratic ${fmtPct(share(r.D, r.total))}, Republican ${fmtPct(share(r.R, r.total))}`;
  return `${where}: ${lines}; margin ${fmtMargin(rowMargin(r))}; ${fmtInt(r.total)} votes. Opens the county page.`;
}

function TipBody({ s, office, year }: { s: Shape; office: string; year: number }) {
  const r = s.row;
  return (
    <>
      <div className="cm-tip-head">{countyFullName(s.name, s.state, s.fips)}</div>
      {s.status === "norace" ? (
        <div className="cm-tip-note">
          No {office} race here in {year} in the data.
        </div>
      ) : s.status === "nodata" || !r ? (
        <div className="cm-tip-note">{noDataText(s.fips)}</div>
      ) : (
        <>
          <table className="cm-tip-table">
            <tbody>
              {(r.c?.length
                ? r.c.slice(0, 3)
                : ([
                    ["Democratic", "D", r.D],
                    ["Republican", "R", r.R],
                  ] as [string, Party, number][])
              ).map(([n, p, v]) => (
                <tr key={`${n}${p}`}>
                  <th scope="row">
                    <span className="cm-chip" style={{ background: partyVar(p) }} aria-hidden="true" />
                    {n} <span className="cm-muted">({p})</span>
                  </th>
                  <td>{fmtPct(share(v, r.total))}</td>
                  <td>{fmtInt(v)}</td>
                </tr>
              ))}
              {!r.c?.length || r.c.length < 3 ? (
                rowOther(r) > 0 ? (
                  <tr>
                    <th scope="row">
                      <span className="cm-chip" style={{ background: "var(--O)" }} aria-hidden="true" />
                      Other
                    </th>
                    <td>{fmtPct(share(rowOther(r), r.total))}</td>
                    <td>{fmtInt(rowOther(r))}</td>
                  </tr>
                ) : null
              ) : null}
            </tbody>
          </table>
          <div className="cm-tip-row">
            <span>Margin</span>
            <strong>{fmtMargin(rowMargin(r))}</strong>
          </div>
          <div className="cm-tip-row">
            <span>Votes</span>
            <strong>{fmtInt(r.total)}</strong>
          </div>
        </>
      )}
    </>
  );
}

type ShapesProps = {
  shapes: Shape[];
  active: string | null;
  hatch: string;
  href: (fips: string) => string;
  inset: string | null;
  stroke: number;
};

/** The county links. Memoised so hover and tooltip updates do not re-render thousands of paths. */
const Shapes = memo(function Shapes({ shapes, active, hatch, href, inset, stroke }: ShapesProps) {
  const one = (s: Shape) => (
    <a key={s.fips} href={href(s.fips)} data-fips={s.fips} tabIndex={s.fips === active ? 0 : -1} aria-label={s.label}>
      <path
        d={s.d}
        className={`cm-shape cm-${s.status}`}
        style={{
          fill: s.status === "data" ? (rowFill(s.row) ?? `url(#${hatch})`) : s.status === "nodata" ? `url(#${hatch})` : undefined,
          strokeWidth: stroke,
        }}
      />
    </a>
  );
  const main = shapes.filter((s) => !s.inset);
  const ak = shapes.filter((s) => s.inset);
  return (
    <>
      <g className="cm-counties">{main.map(one)}</g>
      {ak.length && inset ? (
        <g className="cm-counties" transform={inset}>
          {ak.map(one)}
        </g>
      ) : null}
    </>
  );
});

type Tip = { fips: string; x: number; y: number; below: boolean };

export default function CountyMapCard({ office, year, state, focus = null }: CountyMapCardProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const hatch = `cm-hatch-${uid}`;
  const [zoom, setZoom] = useState<string | null>(state);
  useEffect(() => setZoom(state), [state]);
  const scope = zoom ?? "US";

  // The national map needs every county; a state map only that state's (data/county/by-state/<office>/<ST>.json).
  const resKey = scope === "US" ? `data/county/${office}-${year}.json` : `${countyStatePath(office, scope)}#${year}`;
  const res = useData(() => (scope === "US" ? loadCounty(office, year) : loadCountyInState(office, year, scope)), resKey);
  const file = res.status === "ok" ? res.data : null;
  const akGeo = file?.states?.AK?.geo && GEO_RE.test(file.states.AK.geo) ? file.states.AK.geo : null;

  // Outline files: the scope's own file (Alaska: its House districts when the data uses them); on the national map with
  // Alaska districts, also the Alaska borough file (to place the districts on the inset) and the district file.
  const mainGeoPath = res.status === "loading" || res.status === "idle" ? null : scope === "AK" && akGeo ? akGeo : geoPathFor(scope);
  const geo = useData(() => loadGeoFile(mainGeoPath!), mainGeoPath);
  const wantInset = scope === "US" && !!akGeo;
  const akBase = useData(() => loadGeoFile("data/geo/counties-AK.json"), wantInset ? "data/geo/counties-AK.json" : null);
  const akDist = useData(() => loadGeoFile(akGeo!), wantInset ? akGeo : null);

  const geoData = geo.status === "ok" ? geo.data : null;
  const inset = useMemo(() => {
    if (!wantInset || geo.status !== "ok" || akBase.status !== "ok" || akDist.status !== "ok") return null;
    const t = akInsetTransform(geo.data, akBase.data);
    return t
      ? {
          transform: `translate(${t.tx.toFixed(2)} ${t.ty.toFixed(2)}) scale(${t.s.toFixed(5)})`,
          geo: akDist.data,
        }
      : null;
  }, [wantInset, geo, akBase, akDist]);

  const offLabel = office === "president" ? "presidential" : office === "senate" ? "U.S. Senate" : "governor";

  const shapes = useMemo<Shape[]>(() => {
    if (!geoData || !file) return [];
    const withRace = new Set<string>();
    for (const k of Object.keys(file.rows)) withRace.add(k.slice(0, 2));
    const noAkSource = file.src === "algara-amlani" && !file.states?.AK;
    const statusOf = (fips: string, row: CountyRow | undefined, st: string): Status => {
      if (row && row.total) return "data";
      if (office === "president" || withRace.has(fips.slice(0, 2)) || (st === "AK" && noAkSource)) return "nodata";
      return "norace";
    };
    const out: Shape[] = [];
    const useInset = !!inset;
    for (const c of geoData.counties) {
      if (useInset && c.state === "AK") continue;
      const row = file.rows[c.fips];
      const s: Shape = {
        fips: c.fips,
        name: c.name,
        state: c.state,
        d: c.d,
        row,
        status: statusOf(c.fips, row, c.state),
        inset: false,
        label: "",
      };
      s.label = describe(s, offLabel, year);
      out.push(s);
    }
    if (inset)
      for (const c of inset.geo.counties) {
        const row = file.rows[c.fips];
        const s: Shape = {
          fips: c.fips,
          name: c.name,
          state: "AK",
          d: c.d,
          row,
          status: statusOf(c.fips, row, "AK"),
          inset: true,
          label: "",
        };
        s.label = describe(s, offLabel, year);
        out.push(s);
      }
    return out;
  }, [geoData, file, inset, office, offLabel, year]);

  const byFips = useMemo(() => new Map(shapes.map((s) => [s.fips, s])), [shapes]);
  // Centres in the map's own coordinates (the Alaska inset converted), for arrow-key moves.
  const centers = useMemo(() => {
    const m = new Map<string, [number, number]>();
    const t = inset ? /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(inset.transform) : null;
    for (const s of shapes) {
      const b = pathBox(s.d);
      let x = (b[0] + b[2]) / 2,
        y = (b[1] + b[3]) / 2;
      if (s.inset && t) {
        x = +t[1] + x * +t[3];
        y = +t[2] + y * +t[3];
      }
      m.set(s.fips, [x, y]);
    }
    return m;
  }, [shapes, inset]);

  const [active, setActive] = useState<string | null>(null);
  const activeFips = active && byFips.has(active) ? active : focus && byFips.has(focus) ? focus : (shapes[0]?.fips ?? null);

  const [tip, setTip] = useState<Tip | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const href = useMemo(() => (fips: string) => hrefFor({ kind: "county", fips, office, year }), [office, year]);

  const fipsOf = (el: EventTarget | null): string | null => {
    const a = el instanceof Element ? el.closest("a[data-fips]") : null;
    return a ? a.getAttribute("data-fips") : null;
  };
  const place = (fips: string, clientX: number, clientY: number, box?: DOMRect) => {
    const w = wrapRef.current?.getBoundingClientRect();
    if (!w) return;
    const below = clientY - w.top < w.height / 2;
    // A focused county: put the tooltip beside the shape (above or below it), not over it.
    const y = box ? (below ? box.bottom - w.top - 12 : box.top - w.top + 8) : clientY - w.top;
    setTip({ fips, x: clientX - w.left, y, below });
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") return;
    const f = fipsOf(e.target);
    if (!f) {
      if (tip) setTip(null);
      return;
    }
    place(f, e.clientX, e.clientY);
  };
  const onFocus = (e: FocusEvent<SVGSVGElement>) => {
    const f = fipsOf(e.target);
    if (!f) return;
    setActive(f);
    setFocused(f);
    const r = (e.target as Element).getBoundingClientRect();
    place(f, r.left + r.width / 2, r.top + r.height / 2, r);
  };
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const f = fipsOf(e.target);
    if (!f) return;
    if (e.key === "Escape") {
      setTip(null);
      return;
    }
    const dir: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    let next: string | null = null;
    if (dir[e.key]) {
      const from = centers.get(f);
      if (from) next = nearestInDirection(from, centers, dir[e.key][0], dir[e.key][1], f);
    } else if (e.key === "Home") next = shapes[0]?.fips ?? null;
    else if (e.key === "End") next = shapes[shapes.length - 1]?.fips ?? null;
    else return;
    e.preventDefault();
    if (!next) return;
    setActive(next);
    const el = svgRef.current?.querySelector<SVGAElement>(`a[data-fips="${next}"]`);
    el?.focus();
  };
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    const f = fipsOf(e.target);
    if (!f || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href(f));
  };

  const tipShape = tip ? byFips.get(tip.fips) : undefined;
  const kbShape = focused ? byFips.get(focused) : undefined;
  const hi = tipShape && tipShape !== kbShape ? tipShape : null;
  const focusShape = focus ? byFips.get(focus) : undefined;

  // Summary for the scope.
  const summary = useMemo(() => {
    if (!file) return null;
    const won: Record<string, number> = {};
    let total = 0;
    let counted = 0;
    for (const s of shapes) {
      if (s.status !== "data" || !s.row) continue;
      counted++;
      total += s.row.total;
      const w = rowWinner(s.row);
      if (w) won[w] = (won[w] ?? 0) + 1;
    }
    return { won, total, counted };
  }, [file, shapes]);

  const scopeName = scope === "US" ? "United States" : stateWord(scope);
  const notes = file ? coverageNotes(file, scope === "US" ? null : scope) : [];
  const viewBox = geoData?.viewBox ?? "0 0 975 610";
  const vbW = Number(viewBox.split(/\s+/)[2]) || 975;
  const raceRef =
    scope === "US"
      ? office === "president"
        ? ({ kind: "race", id: `${year}-US-president` } as const)
        : ({ kind: "office", office, year } as const)
      : ({
          kind: "race",
          id: `${year}-${scope}-${office}${file?.states?.[scope]?.special ? "-special" : ""}`,
        } as const);

  const credits: CreditItem[] = [];
  if (file) {
    const st = scope !== "US" ? file.states?.[scope] : undefined;
    credits.push({
      id: st?.src ?? file.src,
      url: st?.url ?? file.url,
      role: "County votes",
    });
    if (scope === "US")
      for (const v of Object.values(file.states ?? {}))
        if (v.src && v.src !== file.src)
          credits.push({
            id: v.src,
            url: v.url,
            role: "County votes (some states)",
          });
    credits.push({
      id: "us-atlas",
      role: scope === "AK" && akGeo ? "Outlines (Alaska House districts from Census Bureau district files)" : "County outlines",
    });
  }

  // Download: a stand-alone image with a title, the color key and a source line (a bare copy of the on-screen map has
  // none of them, and its county links point nowhere outside the site). SVG or PNG.
  const buildExport = (): { svg: string; w: number; h: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const NS = "http://www.w3.org/2000/svg";
    const vb = viewBox.split(/\s+/).map(Number);
    const mapW = vb[2] || 975;
    const mapH = vb[3] || 610;
    const W = Math.max(mapW, 720);
    const pad = 24;
    const headH = 78;
    const footH = 124;
    const scale = (W - pad * 2) / mapW;
    const H = headH + mapH * scale + footH;
    const css = getComputedStyle(svg);
    const cssVar = (n: string) => css.getPropertyValue(n).trim();
    const bg = getComputedStyle(svg.closest(".card") ?? svg).backgroundColor || "#fff";
    const ink = getComputedStyle(svg.closest(".card") ?? svg).color || "#111";

    // The map, with the styles inlined and every link turned into a plain group (no href).
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const src = svg.querySelectorAll<SVGElement>("path, line, rect");
    const dst = clone.querySelectorAll<SVGElement>("path, line, rect");
    src.forEach((el, i) => {
      const cs = getComputedStyle(el);
      const d = dst[i];
      if (!d) return;
      d.setAttribute("fill", cs.fill);
      d.setAttribute("stroke", cs.stroke);
      d.setAttribute("stroke-width", cs.strokeWidth);
      d.removeAttribute("style");
      d.removeAttribute("class");
    });
    clone.querySelectorAll("a").forEach((a) => {
      const g = document.createElementNS(NS, "g");
      for (const attr of Array.from(a.attributes)) if (attr.name === "transform") g.setAttribute("transform", attr.value);
      while (a.firstChild) g.appendChild(a.firstChild);
      a.replaceWith(g);
    });
    clone.querySelectorAll(".cm-hi, .cm-kb, .cm-focus").forEach((n) => n.remove());

    const out = document.createElementNS(NS, "svg");
    out.setAttribute("xmlns", NS);
    out.setAttribute("width", String(W));
    out.setAttribute("height", String(Math.round(H)));
    out.setAttribute("viewBox", `0 0 ${W} ${Math.round(H)}`);
    out.setAttribute("font-family", "system-ui, -apple-system, Segoe UI, Roboto, sans-serif");
    const el = (tag: string, attrs: Record<string, string | number>, text?: string) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      if (text != null) n.textContent = text;
      return n;
    };
    const titleText = `${year} ${officeLabel(office)} results by ${unitWord}: ${scopeName}`;
    out.appendChild(el("title", {}, titleText));
    out.appendChild(el("rect", { width: W, height: Math.round(H), fill: bg }));
    out.appendChild(el("text", { x: pad, y: 34, "font-size": 22, "font-weight": 700, fill: ink }, titleText));
    const won = summary?.won ?? {};
    const carried = (["D", "R", "I", "G", "L", "O"] as Party[])
      .filter((p) => won[p])
      .map((p) => `${PARTY_NAME[p]} ${fmtInt(won[p])}`)
      .join(" · ");
    out.appendChild(
      el(
        "text",
        { x: pad, y: 60, "font-size": 14, fill: ink, opacity: 0.8 },
        `Margin of victory in each ${unitWord}${carried ? `. ${unitWord === "district" ? "Districts" : "Counties"} carried: ${carried}` : ""}. General election, ${fmtDate(electionDay(year))}.`,
      ),
    );
    const g = el("g", { transform: `translate(${pad} ${headH}) scale(${scale.toFixed(5)})` });
    // Keep the hatch pattern's <defs> with the shapes that use it.
    while (clone.firstChild) g.appendChild(clone.firstChild);
    out.appendChild(g);

    // Colour key.
    let y = headH + mapH * scale + 26;
    let x = pad;
    out.appendChild(el("text", { x, y: y + 11, "font-size": 12.5, fill: ink }, "D +28"));
    x += 44;
    for (const st of RAMP_STEPS) {
      out.appendChild(el("rect", { x, y, width: 26, height: 14, fill: cssVar(`--cm-${st.v}`) || "#ccc" }));
      x += 27;
    }
    out.appendChild(el("text", { x: x + 6, y: y + 11, "font-size": 12.5, fill: ink }, "R +28"));
    x += 56;
    out.appendChild(el("rect", { x, y, width: 14, height: 14, fill: cssVar("--cm-I") || "#999" }));
    out.appendChild(el("text", { x: x + 20, y: y + 11, "font-size": 12.5, fill: ink }, "Independent or other winner"));
    out.appendChild(el("text", { x: pad, y: y + 34, "font-size": 12, fill: ink, opacity: 0.8 }, "Shades: margin of 2, 8, 16 and 28 points. Gray: within 2 points. Hatched: no figures in the source."));

    // Source line, wrapped to the image width (about 6.4 px a character at 12 px).
    const srcNames = [
      ...new Set(
        credits.map((c) => {
          const so = getSource(c.id);
          return so ? `${so.name}${so.publisher ? ` (${so.publisher})` : ""}` : c.id;
        }),
      ),
    ].join("; ");
    const perLine = Math.floor((W - pad * 2) / 6.4);
    const lines: string[] = [];
    let cur = "";
    for (const word of `Election Hub (election.wes-griffin.com). Sources: ${srcNames}.`.split(" ")) {
      if ((cur + " " + word).trim().length > perLine) {
        lines.push(cur.trim());
        cur = word;
      } else cur += ` ${word}`;
    }
    if (cur.trim()) lines.push(cur.trim());
    y += 58;
    lines.slice(0, 3).forEach((ln, i) => out.appendChild(el("text", { x: pad, y: y + i * 16, "font-size": 12, fill: ink, opacity: 0.8 }, ln)));
    const svgText = new XMLSerializer().serializeToString(out);
    return { svg: svgText, w: W, h: Math.round(H) };
  };
  const fileBase = `election-hub-county-${office}-${year}-${scope.toLowerCase()}`;
  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const download = () => {
    const ex = buildExport();
    if (ex) save(new Blob([ex.svg], { type: "image/svg+xml" }), `${fileBase}.svg`);
  };
  const downloadPng = () => {
    const ex = buildExport();
    if (!ex) return;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([ex.svg], { type: "image/svg+xml" }));
    img.onload = () => {
      const k = 2; // a sharp image on high-density screens and in slides
      const canvas = document.createElement("canvas");
      canvas.width = ex.w * k;
      canvas.height = ex.h * k;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(k, k);
      ctx.drawImage(img, 0, 0, ex.w, ex.h);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? save(b, `${fileBase}.png`) : undefined), "image/png");
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  const unitWord = scope === "AK" && akGeo ? "district" : "county";
  const headId = `cm-h-${uid}`;
  const hintId = `cm-hint-${uid}`;
  const missingYear = res.status === "missing";
  // Every shape hatched (Alaska before 2016 and in 2020: the source has no figures for it): say so, and drop the empty table.
  const hasFigures = shapes.some((s) => s.status === "data");

  return (
    <section className={`card cm-card${!shapes.length && (res.status === "loading" || geo.status === "loading" || res.status === "idle") ? " cm-card-loading" : ""}`} aria-labelledby={headId}>
      <div className="cm-head">
        <h2 id={headId}>
          {year} {officeLabel(office)} by county
          {scope !== "US" ? `: ${scopeName}` : ""}
        </h2>
        <div className="cm-tools">
          <label className="cm-zoom">
            <span>Zoom to</span>
            <select className="select" value={zoom ?? ""} onChange={(e) => setZoom(e.target.value || null)}>
              <option value="">Whole country</option>
              {STATE_TABLE.map(([c, n]) => (
                <option key={c} value={c}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {zoom && zoom !== state ? (
            <button type="button" className="eh-btn cm-btn" onClick={() => setZoom(state)}>
              {state ? `Back to ${stateWord(state)}` : "Whole country"}
            </button>
          ) : null}
          {shapes.length && hasFigures ? (
            <>
              <button type="button" className="eh-btn cm-btn" onClick={download}>
                Download map (SVG)
              </button>
              <button type="button" className="eh-btn cm-btn" onClick={downloadPng}>
                Download map (PNG)
              </button>
            </>
          ) : null}
        </div>
      </div>

      {missingYear ? (
        <div className="card eh-missing" role="status">
          <strong>
            No county results for {officeLabel(office)} in {year}.
          </strong>{" "}
          The county files cover President 1976–2024, U.S. Senate 1976–2024 and governor 1976–2024 (most years); this year is not one of them.
        </div>
      ) : (
        <DataStatus state={res} what={`county results for ${year}`} retry={res.retry} />
      )}
      {file ? <DataStatus state={geo} what="the county outlines" retry={geo.retry} /> : null}

      {shapes.length ? (
        <>
          <p className="cm-hint muted small" id={hintId}>
            Point at or tab to a county for its result; arrow keys move between counties and Enter opens one.
          </p>
          <div className="cm-map" ref={wrapRef} onPointerLeave={() => setTip(null)}>
            <svg
              ref={svgRef}
              className="cm-svg"
              viewBox={viewBox}
              role="group"
              aria-label={`Map of ${scopeName}: ${year} ${officeLabel(office)} result in each county`}
              aria-describedby={hintId}
              onPointerMove={onPointerMove}
              onFocus={onFocus}
              onBlur={() => {
                setTip(null);
                setFocused(null);
              }}
              onKeyDown={onKeyDown}
              onClick={onClick}
            >
              <defs>
                <pattern id={hatch} patternUnits="userSpaceOnUse" width={vbW / 160} height={vbW / 160} patternTransform="rotate(45)">
                  <rect width={vbW / 160} height={vbW / 160} className="cm-hatch-bg" />
                  <line x1="0" y1="0" x2="0" y2={vbW / 160} className="cm-hatch-line" style={{ strokeWidth: vbW / 480 }} />
                </pattern>
              </defs>
              <Shapes
                shapes={shapes}
                active={activeFips}
                hatch={hatch}
                href={href}
                inset={inset?.transform ?? null}
                stroke={scope === "US" ? 0.25 : 0.6}
              />
              {geoData?.borders ? <path className="cm-borders" d={geoData.borders} /> : null}
              {focusShape ? (
                <g transform={focusShape.inset && inset ? inset.transform : undefined} className="cm-focus" aria-hidden="true">
                  <path d={focusShape.d} className="cm-focus-halo" />
                  <path d={focusShape.d} className="cm-focus-line" />
                </g>
              ) : null}
              {[hi, kbShape].map((h, i) =>
                h ? (
                  <g key={i} transform={h.inset && inset ? inset.transform : undefined} className={i ? "cm-hi cm-kb" : "cm-hi"} aria-hidden="true">
                    <path d={h.d} className="cm-hi-halo" />
                    <path d={h.d} className="cm-hi-line" />
                  </g>
                ) : null,
              )}
            </svg>
            {tip && tipShape ? (
              <div
                className={`cm-tip${tip.below ? " below" : ""}`}
                aria-hidden="true"
                style={{
                  left: Math.max(4, Math.min(tip.x - 130, (wrapRef.current?.clientWidth ?? 600) - 264)),
                  top: tip.below ? tip.y + 18 : undefined,
                  bottom: tip.below ? undefined : (wrapRef.current?.clientHeight ?? 0) - tip.y + 14,
                }}
              >
                <TipBody s={tipShape} office={offLabel} year={year} />
              </div>
            ) : null}
          </div>
          <Legend hatchNote={shapes.some((s) => s.status === "nodata")} />
          {summary && summary.counted ? (
            <p className="cm-summary small">
              {unitWord === "district" ? "Districts" : "Counties"} carried:{" "}
              {(["D", "R", "I", "G", "L", "O"] as Party[])
                .filter((p) => summary.won[p])
                .map((p, i) => (
                  <span key={p}>
                    {i ? " · " : ""}
                    <DrillLink
                      to={{
                        kind: "party",
                        party: p,
                        office,
                        year,
                        state: scope === "US" ? null : scope,
                      }}
                    >
                      {PARTY_NAME[p]} {fmtInt(summary.won[p])}
                    </DrillLink>
                  </span>
                ))}
              {". "}
              Votes in these {unitWord === "district" ? "districts" : "counties"}: <DrillLink to={raceRef}>{fmtInt(summary.total)}</DrillLink>.
              {scope !== "US" ? (
                <>
                  {" "}
                  <DrillLink to={raceRef}>
                    Open the {year} {stateWord(scope)} {officeLabel(office)} race
                  </DrillLink>
                  .
                </>
              ) : null}
            </p>
          ) : null}
          {!hasFigures ? (
            <p className="cm-empty-note" role="status">
              <strong>
                No {unitWord}-level figures for {scopeName} in {year}.
              </strong>{" "}
              {scope === "AK"
                ? "The source used for this year has no Alaska results. Alaska figures come from precinct returns by state House district, which the site has only for some years since 2016 (President 2016 and 2024, U.S. Senate 2016 and 2022, governor 2022)."
                : "The source has no county figures for this place and year."}{" "}
              <DrillLink to={raceRef}>The statewide result</DrillLink>
            </p>
          ) : null}
          {scope !== "US" && hasFigures ? <CountyTable shapes={shapes} office={office} year={year} raceRef={raceRef} unit={unitWord} /> : null}
        </>
      ) : null}

      {notes.length || file?.note ? (
        <div className="cm-notes small">
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          {file?.note ? (
            <details>
              <summary>How these county figures were built</summary>
              <p>{file.note}</p>
            </details>
          ) : null}
        </div>
      ) : null}
      {file ? (
        <SourceCredit
          compact
          items={credits}
          asOf={`Final returns for the ${fmtDate(electionDay(year))} general election as published by the source (special elections may fall on other dates).${file.generatedAt ? ` File built ${fmtStamp(file.generatedAt)}.` : ""}`}
        />
      ) : null}
    </section>
  );
}

function Legend({ hatchNote }: { hatchNote: boolean }) {
  return (
    <div className="cm-legend small">
      <span className="cm-leg-ramp">
        <span className="cm-leg-end">D +28</span>
        <span
          className="cm-ramp"
          role="img"
          aria-label="Color scale: darker blue for larger Democratic margins, gray within 2 points, darker red for larger Republican margins; steps at 2, 8, 16 and 28 points."
        >
          {RAMP_STEPS.map((s) => (
            <span key={s.v} className="cm-sw" style={{ background: `var(--cm-${s.v})` }} title={s.label} />
          ))}
        </span>
        <span className="cm-leg-end">R +28</span>
      </span>
      <span className="cm-leg-item">
        <span className="cm-sw" style={{ background: "var(--cm-I)" }} aria-hidden="true" />
        Independent or other winner
      </span>
      {hatchNote ? (
        <span className="cm-leg-item">
          <span className="cm-sw cm-sw-hatch" aria-hidden="true" />
          No county figures
        </span>
      ) : null}
      <span className="cm-leg-item">
        <span className="cm-sw cm-sw-none" aria-hidden="true" />
        No race in the data
      </span>
    </div>
  );
}

type SortKey = "name" | "margin" | "votes";

function CountyTable({
  shapes,
  office,
  year,
  raceRef,
  unit,
}: {
  shapes: Shape[];
  office: CountyOffice;
  year: number;
  raceRef: Parameters<typeof hrefFor>[0];
  unit: string;
}) {
  const [sort, setSort] = useState<SortKey>("name");
  const rows = useMemo(() => {
    const list = shapes.slice();
    const m = (s: Shape) => (s.row ? (rowMargin(s.row) ?? -999) : -999);
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "margin") list.sort((a, b) => m(b) - m(a));
    else list.sort((a, b) => (b.row?.total ?? -1) - (a.row?.total ?? -1));
    return list;
  }, [shapes, sort]);
  const head = (k: SortKey, label: string): ReactNode => (
    <button type="button" className="cm-sort" aria-pressed={sort === k} onClick={() => setSort(k)}>
      {label}
      {sort === k ? <span aria-hidden="true"> ▾</span> : null}
    </button>
  );
  return (
    <details className="cm-details">
      <summary>
        Every {unit} as a table ({fmtInt(shapes.length)})
      </summary>
      <CmScroll label={`${year} ${officeLabel(office)} results by county`}>
        <table className="cm-table">
          <thead>
            <tr>
              <th scope="col" aria-sort={sort === "name" ? "ascending" : undefined}>
                {head("name", unit === "district" ? "District" : "County")}
              </th>
              <th scope="col">Democratic</th>
              <th scope="col">Republican</th>
              <th scope="col">Other</th>
              <th scope="col" aria-sort={sort === "margin" ? "descending" : undefined}>
                {head("margin", "Margin")}
              </th>
              <th scope="col" aria-sort={sort === "votes" ? "descending" : undefined}>
                {head("votes", "Votes")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const r = s.row;
              const to = {
                kind: "county",
                fips: s.fips,
                office,
                year,
              } as const;
              return (
                <tr key={s.fips}>
                  <th scope="row">
                    <DrillLink to={to}>{countyLabel(s.name, s.state, s.fips)}</DrillLink>
                  </th>
                  {r && r.total ? (
                    <>
                      <td>
                        <DrillLink to={raceRef}>{fmtPct(share(r.D, r.total))}</DrillLink>
                      </td>
                      <td>
                        <DrillLink to={raceRef}>{fmtPct(share(r.R, r.total))}</DrillLink>
                      </td>
                      <td>
                        <DrillLink to={raceRef}>{fmtPct(share(rowOther(r), r.total))}</DrillLink>
                      </td>
                      <td>
                        <DrillLink to={to}>{fmtMargin(rowMargin(r))}</DrillLink>
                      </td>
                      <td>
                        <DrillLink to={to}>{fmtInt(r.total)}</DrillLink>
                      </td>
                    </>
                  ) : (
                    <td colSpan={5} className="cm-muted cm-left">
                      {s.status === "norace" ? "No race in the data" : "No county figures in the source"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </CmScroll>
    </details>
  );
}
