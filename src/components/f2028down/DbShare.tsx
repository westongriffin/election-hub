// Download (PNG, SVG) or embed the 2028 Senate, governor or House scenario map: the down-ballot counterpart of the
// presidential map's SharePanel (src/components/forecast/SharePanel.tsx), with the same layout and classes.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fmtDate, fmtMargin } from "../../lib/format";
import { embedUrl, siteBase, withParams } from "../../lib/f2028-main/forecastData";
import { saveBlob, svgToPng, type Theme } from "../../lib/f2028-main/mapSvg";
import { framedSeatSvg, type SeatFrame } from "../../lib/downballot/seatSvg";
import { PICK_PARAM, RATINGS, SWING_PARAM, ratingCounts, type ChamberOdds, type ChamberRules, type DbChamber, type SeatProjection } from "../../lib/downballot/model";
import { DrillLink } from "../DrillLink";
import "../../styles/f2028-main.css";

const NAME: Record<DbChamber, string> = { senate: "Senate", governor: "governor", house: "House" };

type Size = { id: string; label: string; w: number | null; h: number };
const SIZES: Size[] = [
  { id: "s", label: "Small, 400 × 560", w: 400, h: 560 },
  { id: "m", label: "Medium, 640 × 600", w: 640, h: 600 },
  { id: "l", label: "Large, 900 × 760", w: 900, h: 760 },
  { id: "r", label: "Full width (responsive)", w: null, h: 600 },
];
type EmbedTheme = "auto" | "light" | "dark";

/** Only this map's scenario settings (swing and this chamber's picks) travel to the embed and the image's address. */
export function dbScenarioQuery(q: string, chamber: DbChamber): string {
  const keep = new Set([SWING_PARAM, PICK_PARAM[chamber]]);
  return (q ?? "")
    .replace(/^[?#]/, "")
    .split("&")
    .filter((p) => p && keep.has(decodeURIComponent(p.split("=")[0])))
    .join("&");
}

/** Totals as the page's control card counts them: holdovers plus seats favored (Lean or stronger), and tossups. */
export function seatTotals(seats: SeatProjection[], rules: ChamberRules) {
  const c = ratingCounts(seats);
  const favD = c["Safe D"] + c["Likely D"] + c["Lean D"];
  const favR = c["Safe R"] + c["Likely R"] + c["Lean R"];
  return { D: rules.holdD + rules.holdI + favD, R: rules.holdR + favR, T: c.Tossup };
}

const pct = (p: number) => (p > 0.99 ? ">99%" : p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);

export function seatFrame(chamber: DbChamber, seats: SeatProjection[], rules: ChamberRules, odds: ChamberOdds, swing: number, q: string): SeatFrame {
  const picks = seats.filter((s) => s.pick).length;
  const tot = seatTotals(seats, rules);
  const mine = picks > 0 || swing !== 0;
  const bits = [swing ? `national swing ${fmtMargin(swing)}` : null, picks ? `${picks} pick${picks === 1 ? "" : "s"}` : null].filter(Boolean);
  const url = `${siteBase()}#/2028/${chamber}${q ? `?${q}` : ""}`.replace(/^https?:\/\//, "");
  return {
    title: `2028 ${NAME[chamber]} map${mine ? ": my scenario" : ""}`,
    subtitle: `Model from each seat's last result and the 2024 presidential margin${bits.length ? ` · ${bits.join(", ")}` : ""}`,
    dSeats: tot.D,
    rSeats: tot.R,
    middle: `${tot.T ? `Tossup ${tot.T} · ` : ""}${rules.majority} for a majority`,
    summary: `Chance of a majority: Democrats ${pct(odds.pD)} · Republicans ${pct(odds.pR)}${odds.pTie > 0.005 ? ` · tie ${pct(odds.pTie)}` : ""} · ${seats.length} ${chamber === "house" ? "districts" : chamber === "governor" ? "races" : "seats"} up`,
    footLeft: `Model projection as of ${fmtDate(new Date().toISOString())}. Early and very uncertain. ${url.length > 90 ? url.replace(/\?.*$/, "") : url}`,
    footRight: "Election Hub · Results: MIT Election Data and Science Lab (CC0), Wikipedia contributors (CC BY-SA 4.0)",
  };
}

export function DbShare({
  chamber,
  seats,
  rules,
  odds,
  swing,
  q,
}: {
  chamber: DbChamber;
  seats: SeatProjection[];
  rules: ChamberRules;
  odds: ChamberOdds;
  swing: number;
  q: string;
}) {
  const set = typeof document !== "undefined" ? document.documentElement.dataset.theme : undefined;
  const isDark = set ? set === "dark" : typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const [imgTheme, setImgTheme] = useState<Theme>(isDark ? "dark" : "light");
  const [busy, setBusy] = useState<"png" | "svg" | null>(null);
  const [msg, setMsg] = useState("");
  const [size, setSize] = useState<Size>(SIZES[1]);
  const [embedTheme, setEmbedTheme] = useState<EmbedTheme>("auto");
  const [preview, setPreview] = useState(false);
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const timer = useRef<number | undefined>(undefined);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const uid = useId();

  const sq = dbScenarioQuery(q, chamber);
  const frame = useMemo(() => seatFrame(chamber, seats, rules, odds, swing, sq), [chamber, seats, rules, odds, swing, sq]);
  const src = embedUrl(withParams(sq, { chamber, theme: embedTheme === "auto" ? null : embedTheme }));
  const what = `2028 ${NAME[chamber]} map (Election Hub)`;
  const code =
    size.w == null
      ? `<iframe src="${src}" title="${what}" style="width:100%;aspect-ratio:1;min-height:500px;max-height:900px;border:0" loading="lazy"></iframe>`
      : `<iframe src="${src}" title="${what}" width="${size.w}" height="${size.h}" style="border:0;max-width:100%" loading="lazy"></iframe>`;
  const stem = `election-hub-2028-${chamber}-${new Date().toISOString().slice(0, 10)}`;

  const flash = (text: string) => {
    setMsg(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(""), 4000);
  };

  const download = async (kind: "png" | "svg") => {
    setBusy(kind);
    try {
      const img = framedSeatSvg(chamber, seats, imgTheme, frame);
      if (kind === "svg") saveBlob(new Blob([img.svg], { type: "image/svg+xml" }), `${stem}.svg`);
      else saveBlob(await svgToPng(img.svg, img.width, img.height, 2), `${stem}.png`);
      flash(`${kind.toUpperCase()} image saved (${imgTheme} theme).`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "The image could not be created.");
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied("ok");
    } catch {
      const ta = codeRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(0, ta.value.length);
      }
      setCopied("fail");
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(""), 2500);
  };

  return (
    <section className="card db-card fcm-share" aria-labelledby={`${uid}-h`}>
      <div className="card-head">
        <h2 id={`${uid}-h`} className="db-h2">
          Download or embed this map
        </h2>
        <p>The image and the embed show the scenario above, picks and swing included.</p>
      </div>
      <div className="fcm-share-grid">
        <section aria-labelledby={`${uid}-img`}>
          <h3 id={`${uid}-img`}>Image</h3>
          <p className="small muted">
            1200 px wide with the title, seat totals, chance of a majority, the {RATINGS.length} ratings, date and sources. PNG for posts and slides, SVG for print
            and editing.
          </p>
          <div className="fcm-row">
            <span className="fc-label" id={`${uid}-imgtheme`}>
              Colors
            </span>
            <div className="seg" role="group" aria-labelledby={`${uid}-imgtheme`}>
              {(["light", "dark"] as Theme[]).map((t) => (
                <button key={t} type="button" aria-pressed={imgTheme === t} onClick={() => setImgTheme(t)}>
                  {t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </div>
          <div className="fcm-row">
            <button type="button" className="fc-btn primary" disabled={busy != null} onClick={() => void download("png")}>
              {busy === "png" ? "Saving…" : "Download PNG"}
            </button>
            <button type="button" className="fc-btn" disabled={busy != null} onClick={() => void download("svg")}>
              {busy === "svg" ? "Saving…" : "Download SVG"}
            </button>
          </div>
          <p className="small muted" role="status" aria-live="polite">
            {msg}
          </p>
          <p className="small muted">
            Credit "Election Hub" and keep the source line when you share it; past results are from{" "}
            <DrillLink to={{ kind: "source", id: "medsl-senate" }}>MIT Election Data and Science Lab</DrillLink> and Wikipedia.
          </p>
        </section>
        <section aria-labelledby={`${uid}-embed`}>
          <h3 id={`${uid}-embed`}>Embed</h3>
          <p className="small muted">A compact map with the seat totals. Clicking it opens this scenario on Election Hub in a new tab.</p>
          <div className="fcm-row">
            <span className="fcm-field">
              <label className="fc-label" htmlFor={`${uid}-size`}>
                Size
              </label>
              <select id={`${uid}-size`} className="select" value={size.id} onChange={(e) => setSize(SIZES.find((s) => s.id === e.target.value) ?? SIZES[1])}>
                {SIZES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </span>
            <span className="fcm-field">
              <label className="fc-label" htmlFor={`${uid}-etheme`}>
                Colors
              </label>
              <select id={`${uid}-etheme`} className="select" value={embedTheme} onChange={(e) => setEmbedTheme(e.target.value as EmbedTheme)}>
                <option value="auto">Match the reader's setting</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </span>
          </div>
          <label className="sr-only" htmlFor={`${uid}-code`}>
            Embed code
          </label>
          <textarea ref={codeRef} id={`${uid}-code`} className="fcm-code" readOnly value={code} rows={4} onFocus={(e) => e.currentTarget.select()} />
          <div className="fcm-row">
            <button type="button" className="fc-btn primary" onClick={() => void copy()}>
              {copied === "ok" ? "Copied" : copied === "fail" ? "Copy failed: the code is selected" : "Copy embed code"}
            </button>
            <button type="button" className="fc-btn" aria-expanded={preview} aria-controls={`${uid}-preview`} onClick={() => setPreview((p) => !p)}>
              {preview ? "Hide preview" : "Show preview"}
            </button>
            <span className="sr-only" role="status">
              {copied === "ok" ? "Embed code copied" : copied === "fail" ? "Could not copy automatically. The code is selected in the text box; press Control C or Command C to copy it." : ""}
            </span>
          </div>
        </section>
      </div>
      <div id={`${uid}-preview`} className="fcm-preview" hidden={!preview}>
        {preview ? (
          <>
            <p className="small muted">Preview at {size.w == null ? "full width" : `${size.w} × ${size.h}`}.</p>
            <div className="fcm-preview-frame">
              <iframe
                src={src}
                title="Preview of the embedded map"
                style={size.w == null ? { width: "100%", aspectRatio: "1", minHeight: 500, maxHeight: 900, border: 0 } : { width: size.w, height: size.h, border: 0, maxWidth: "100%" }}
              />
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
