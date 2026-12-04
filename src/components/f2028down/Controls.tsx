import { useEffect, useId, useRef, useState } from "react";
import { fmtMargin } from "../../lib/format";
import { MODEL, normSwing } from "../../lib/downballot/model";

type Props = {
  swing: number;
  pickCount: number;
  /** "seats" or "districts" for the button labels. */
  noun: string;
  onSwing: (v: number) => void;
  onBlank: () => void;
  onClear: () => void;
  onReset: () => void;
};

const swingText = (v: number) => (v === 0 ? "No swing" : fmtMargin(v));

/**
 * National swing slider and the map actions. The slider shows its value at once and writes the address a moment after
 * the last change (so dragging does not flood the browser history API).
 */
export function Controls({ swing, pickCount, noun, onSwing, onBlank, onClear, onReset }: Props) {
  const id = useId();
  const [draft, setDraft] = useState(swing);
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  const timer = useRef<number | undefined>(undefined);
  const copyTimer = useRef<number | undefined>(undefined);

  // Follow the address (Back, Reset, a shared link) when no edit is pending.
  useEffect(() => {
    if (timer.current === undefined) setDraft(swing);
  }, [swing]);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const change = (v: number) => {
    const n = normSwing(v);
    setDraft(n);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      onSwing(n);
    }, 180);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied("idle"), 2000);
  };

  const side = draft > 0 ? "D" : draft < 0 ? "R" : "";

  return (
    <section className="card db-card db-controls" aria-label="Scenario">
      <div className="db-slider">
        <div className="db-slider-head">
          <label htmlFor={id} className="db-label">
            National swing
          </label>
          <output htmlFor={id} className={`db-swing ${side}`}>
            {swingText(draft)}
          </output>
        </div>
        <input
          id={id}
          type="range"
          min={-MODEL.SWING_MAX}
          max={MODEL.SWING_MAX}
          step={MODEL.SWING_STEP}
          value={draft}
          aria-describedby={`${id}-hint`}
          aria-valuetext={swingText(draft)}
          onChange={(e) => change(Number(e.target.value))}
        />
        <div className="db-slider-scale small" aria-hidden="true">
          <span>R +{MODEL.SWING_MAX}</span>
          <span>Even</span>
          <span>D +{MODEL.SWING_MAX}</span>
        </div>
        <p id={`${id}-hint`} className="small muted">
          Points of two-party margin added to every {noun.replace(/s$/, "")}'s baseline: the national environment compared with the average of the last race and 2024.
          The same swing applies on the Senate, governor and House maps.
        </p>
      </div>
      <div className="db-actions">
        <button type="button" className="db-btn" onClick={onBlank}>
          Blank map
        </button>
        <button type="button" className="db-btn" disabled={pickCount === 0} onClick={onClear}>
          Clear picks{pickCount ? ` (${pickCount})` : ""}
        </button>
        <button type="button" className="db-btn" onClick={onReset}>
          Reset
        </button>
        <button type="button" className="db-btn primary" onClick={copy}>
          {copied === "ok" ? "Copied" : copied === "fail" ? "Copy failed" : "Copy link"}
        </button>
        <span className="sr-only" role="status">
          {copied === "ok" ? "Link copied" : copied === "fail" ? "Could not copy the link" : ""}
        </span>
      </div>
      <p className="small muted">
        Blank map sets every {noun.replace(/s$/, "")} to Tossup; Reset clears the swing and your picks on this map. Every change is saved in the page address, so the link
        reproduces this map.
      </p>
    </section>
  );
}
