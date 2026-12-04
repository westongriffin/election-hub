import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Forecast, Scenario } from "../../lib/forecast/types";
import { fmtDate } from "../../lib/format";
import { embedUrl, forecastUrl, withParams } from "../../lib/f2028-main/forecastData";
import { IMAGE_H, IMAGE_W, framedMapSvg, saveBlob, svgToPng, type MapFrame, type Theme } from "../../lib/f2028-main/mapSvg";
import { DrillLink } from "../DrillLink";
import { marginText, pctText, shiftText, type Sides } from "./shared";
import "../../styles/f2028-main.css";

type Props = {
  fc: Forecast;
  sides: Sides;
  scenario: Scenario;
  asOf: Date;
  /** The scenario query (without "?"). */
  q: string;
  isDark: boolean;
};

type Size = { id: string; label: string; w: number | null; h: number };
const SIZES: Size[] = [
  { id: "s", label: "Small, 400 × 560", w: 400, h: 560 },
  { id: "m", label: "Medium, 640 × 600", w: 640, h: 600 },
  { id: "l", label: "Large, 900 × 760", w: 900, h: 760 },
  { id: "r", label: "Full width (responsive)", w: null, h: 600 },
];
type EmbedTheme = "auto" | "light" | "dark";

const BASE_TEXT: Record<Scenario["base"], string> = { polls: "Model projection from polls", "2024": "Starting from the 2024 result", "2020": "Starting from the 2020 result" };

/** The title, matchup, totals and attribution drawn into the downloadable image. */
export function imageFrame(fc: Forecast, sides: Sides, scenario: Scenario, asOf: Date, q: string): MapFrame {
  const picks = Object.keys(scenario.overrides).length;
  const shifts = [
    scenario.nationalShift ? `national swing ${shiftText(scenario.nationalShift, sides)}` : null,
    ...Object.entries(scenario.regionShift)
      .filter(([, v]) => v !== 0)
      .map(([r, v]) => `${r} ${shiftText(v, sides)}`),
    picks ? `${picks} pick${picks === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  const url = forecastUrl(q).replace(/^https?:\/\//, "");
  return {
    title: shifts.length ? "2028 presidential forecast: my scenario" : "2028 presidential forecast",
    subtitle: `${fc.matchup.label}${fc.matchup.estimate ? " (estimated, not yet polled)" : ""} · ${BASE_TEXT[scenario.base]}${shifts.length ? ` · ${shifts.join(", ")}` : ""}`,
    dName: sides.D.short,
    rName: sides.R.short,
    ev: fc.ev,
    summary: `Model win chance: ${sides.D.short} ${pctText(fc.sims.pDwin)} · ${sides.R.short} ${pctText(fc.sims.pRwin)} · Popular vote ${marginText(fc.nationalMargin, sides)}`,
    footLeft: `Model projection as of ${fmtDate(asOf.toISOString())}. Early and very uncertain. ${url.length > 90 ? url.replace(/\?.*$/, "") : url}`,
    footRight: "Election Hub · Polls: Wikipedia contributors (CC BY-SA 4.0), VoteHub (CC BY 4.0), PollCheck · 2020/2024 results: MIT Election Data and Science Lab (CC0)",
  };
}

function fileStem(fc: Forecast, asOf: Date): string {
  const key = fc.matchup.key.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `election-hub-2028-${key || "map"}-${asOf.toISOString().slice(0, 10)}`;
}

/** Feature 9: download the current scenario map as PNG or SVG, and copy embed code for other sites. */
export function SharePanel({ fc, sides, scenario, asOf, q, isDark }: Props) {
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

  const frame = useMemo(() => imageFrame(fc, sides, scenario, asOf, q), [fc, sides, scenario, asOf, q]);
  const src = embedUrl(withParams(q, { theme: embedTheme === "auto" ? null : embedTheme }));
  const code =
    size.w == null
      ? `<iframe src="${src}" title="2028 electoral map: ${fc.matchup.label.replace(/"/g, "&quot;")} (Election Hub)" style="width:100%;aspect-ratio:1;min-height:500px;max-height:900px;border:0" loading="lazy"></iframe>`
      : `<iframe src="${src}" title="2028 electoral map: ${fc.matchup.label.replace(/"/g, "&quot;")} (Election Hub)" width="${size.w}" height="${size.h}" style="border:0;max-width:100%" loading="lazy"></iframe>`;

  const flash = (text: string) => {
    setMsg(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(""), 4000);
  };

  const download = async (kind: "png" | "svg") => {
    setBusy(kind);
    try {
      const svg = framedMapSvg(fc.units, imgTheme, frame);
      if (kind === "svg") {
        saveBlob(new Blob([svg], { type: "image/svg+xml" }), `${fileStem(fc, asOf)}.svg`);
      } else {
        const png = await svgToPng(svg, IMAGE_W, IMAGE_H, 2);
        saveBlob(png, `${fileStem(fc, asOf)}.png`);
      }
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
      // Select the code so the status line is true and the reader can copy it by hand (Ctrl+C or Command+C).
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
    <div className="card span-12 fcm-share">
      <div className="card-head">
        <h2>Download or embed this map</h2>
        <p>The image and the embed show the scenario above, picks and swings included.</p>
      </div>
      <div className="fcm-share-grid">
        <section aria-labelledby={`${uid}-img`}>
          <h3 id={`${uid}-img`}>Image</h3>
          <p className="small muted">
            1200 × 1040 with the title, matchup, electoral votes, date and sources. PNG for posts and slides, SVG for print and editing.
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
            Credit "Election Hub" and keep the source line when you share it; the polls are from{" "}
            <DrillLink to={{ kind: "source", id: "wikipedia-polls" }}>Wikipedia</DrillLink> under CC BY-SA 4.0.
          </p>
        </section>
        <section aria-labelledby={`${uid}-embed`}>
          <h3 id={`${uid}-embed`}>Embed</h3>
          <p className="small muted">A compact map with the electoral-vote count. Clicking it opens this scenario on Election Hub in a new tab.</p>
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
            <p className="small muted">
              Preview at {size.w == null ? "full width" : `${size.w} × ${size.h}`}. The live page updates when the daily poll check finds new polls.
            </p>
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
    </div>
  );
}
