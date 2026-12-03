import { useEffect, useRef, useState } from "react";
import type { PollsFile, Region, Scenario } from "../../lib/forecast/types";
import { REGIONS, UNITS } from "../../lib/forecast/units";
import { shiftText, type Sides } from "./shared";

type Props = {
  file: PollsFile;
  scenario: Scenario;
  sides: Sides;
  /** Recomputes are slow on this device: debounce slider drags. */
  slow: boolean;
  onChange: (s: Scenario) => void;
  onReset: () => void;
};

const BASES: { id: Scenario["base"]; label: string }[] = [
  { id: "polls", label: "Poll projection" },
  { id: "2024", label: "2024 result" },
  { id: "2020", label: "2020 result" },
];

const REGION_STATES: Record<Region, string> = Object.fromEntries(
  REGIONS.map((r) => [
    r,
    UNITS.filter((u) => u.region === r && !u.district)
      .map((u) => u.code)
      .join(", "),
  ]),
) as Record<Region, string>;

export function ScenarioPanel({ file, scenario, sides, slow, onChange, onReset }: Props) {
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const matchups = [...file.matchups].sort((a, b) => b.national.length - a.national.length || a.label.localeCompare(b.label));
  const overrideCount = Object.keys(scenario.overrides).length;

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

  const blank = () => onChange({ ...scenario, overrides: Object.fromEntries(UNITS.map((u) => [u.code, "T" as const])) });

  return (
    <div className="fc-panel">
      <div className="fc-panel-row">
        <label className="fc-field">
          <span className="fc-label">Matchup</span>
          <select className="select" value={scenario.matchupKey} onChange={(e) => onChange({ ...scenario, matchupKey: e.target.value })}>
            {matchups.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} ({m.national.length} national poll{m.national.length === 1 ? "" : "s"})
              </option>
            ))}
          </select>
        </label>
        <div className="fc-field">
          <span className="fc-label" id="fc-base-label">
            Starting map
          </span>
          <div className="seg" role="group" aria-labelledby="fc-base-label">
            {BASES.map((b) => (
              <button key={b.id} type="button" aria-pressed={scenario.base === b.id} onClick={() => onChange({ ...scenario, base: b.id })}>
                {b.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="fc-sliders">
        <Slider
          label="National swing"
          hint="Moves every state"
          value={scenario.nationalShift}
          sides={sides}
          slow={slow}
          onCommit={(v) => onChange({ ...scenario, nationalShift: v })}
        />
        {REGIONS.map((r) => (
          <Slider
            key={r}
            label={r}
            hint={REGION_STATES[r]}
            value={scenario.regionShift[r]}
            sides={sides}
            slow={slow}
            onCommit={(v) => onChange({ ...scenario, regionShift: { ...scenario.regionShift, [r]: v } })}
          />
        ))}
      </div>

      <div className="fc-actions">
        <button type="button" className="fc-btn" onClick={blank}>
          Blank map
        </button>
        <button type="button" className="fc-btn" disabled={overrideCount === 0} onClick={() => onChange({ ...scenario, overrides: {} })}>
          Clear picks{overrideCount ? ` (${overrideCount})` : ""}
        </button>
        <button type="button" className="fc-btn" onClick={onReset}>
          Reset
        </button>
        <button type="button" className="fc-btn primary" onClick={copy}>
          {copied === "ok" ? "Copied" : copied === "fail" ? "Copy failed" : "Copy link"}
        </button>
        <span className="sr-only" role="status">
          {copied === "ok" ? "Link copied" : copied === "fail" ? "Could not copy the link" : ""}
        </span>
      </div>
      <p className="muted small">
        Swings are points of two-party margin added on top of the starting map. Every change updates the count, map and table, and the page address, so the link
        reproduces this scenario.
      </p>
    </div>
  );
}

type SliderProps = {
  label: string;
  hint: string;
  value: number;
  sides: Sides;
  slow: boolean;
  onCommit: (v: number) => void;
};

function Slider({ label, hint, value, sides, slow, onCommit }: SliderProps) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  // Follow outside changes (reset, a pasted link).
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const set = (v: number) => {
    setDraft(v);
    window.clearTimeout(timer.current);
    if (slow) timer.current = window.setTimeout(() => onCommit(v), 150);
    else onCommit(v);
  };
  const flush = () => {
    if (draft !== value) {
      window.clearTimeout(timer.current);
      onCommit(draft);
    }
  };

  const side = draft > 0 ? "D" : draft < 0 ? "R" : "";
  return (
    <label className="fc-slider">
      <span className="fc-slider-head">
        <span className="fc-label">{label}</span>
        <strong className={`tabular fc-shift ${side}`}>{shiftText(draft, sides)}</strong>
      </span>
      <input
        type="range"
        min={-15}
        max={15}
        step={0.5}
        value={draft}
        aria-valuetext={shiftText(draft, sides)}
        onChange={(e) => set(Number(e.target.value))}
        onPointerUp={flush}
        onKeyUp={flush}
        onBlur={flush}
      />
      <span className="fc-slider-scale muted" aria-hidden="true">
        <span>{sides.R.short} +15</span>
        <span>0</span>
        <span>{sides.D.short} +15</span>
      </span>
      <span className="fc-slider-hint muted">{hint}</span>
    </label>
  );
}
