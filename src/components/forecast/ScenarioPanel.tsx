import { useEffect, useId, useMemo, useRef, useState } from "react";
import { candidatesByParty, pairingKey, resolveMatchup } from "../../lib/forecast/model";
import type { Matchup, MatchupCandidate, PollsFile, Region, Scenario } from "../../lib/forecast/types";
import { REGIONS, UNITS } from "../../lib/forecast/units";
import { DrillLink } from "../DrillLink";
import { TERMS } from "../../lib/format";
import { marginText, shiftText, type Sides } from "./shared";

type Props = {
  file: PollsFile;
  asOf: Date;
  /** The matchup the forecast shows (polled or estimated). */
  matchup: Matchup;
  scenario: Scenario;
  sides: Sides;
  /** Recomputes are slow on this device: debounce slider drags. */
  slow: boolean;
  onChange: (s: Scenario) => void;
  onReset: () => void;
};

const BASES: { id: Scenario["base"]; label: string }[] = [
  { id: "polls", label: TERMS.projection },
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

export function ScenarioPanel({ file, asOf, matchup, scenario, sides, slow, onChange, onReset }: Props) {
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const overrideCount = Object.keys(scenario.overrides).length;
  const regionCount = REGIONS.filter((r) => scenario.regionShift[r] !== 0).length;
  // Regional sliders start folded (the panel is long); a link with regional swings opens them.
  const [regionsOpen, setRegionsOpen] = useState(regionCount > 0);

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
        <MatchupPicker
          file={file}
          asOf={asOf}
          matchup={matchup}
          sides={sides}
          scenarioBase={scenario.base}
          onPick={(key) => onChange({ ...scenario, matchupKey: key })} />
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
      </div>
      <details className="fcm-regions" open={regionsOpen} onToggle={(e) => setRegionsOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          Regional swings
          {regionCount ? <span className="muted"> · {regionCount} set</span> : <span className="muted"> · Northeast, Midwest, South, West</span>}
        </summary>
        <div className="fc-sliders">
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
      </details>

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

type PickerProps = {
  file: PollsFile;
  asOf: Date;
  matchup: Matchup;
  sides: Sides;
  /** The starting map: an estimated pairing's margin and extra error apply only under the model projection. */
  scenarioBase: Scenario["base"];
  onPick: (key: string) => void;
};

/** key: picking this option switches straight to that matchup (a candidate who has no pairing with the current opponent). */
type Choice = { c: MatchupCandidate; ok: boolean; text: string; key?: string };

/**
 * One select per party. Any Republican can face any Democrat: a pairing nobody has polled is estimated from the
 * candidates' other polled matchups when they are linked through them, else it is unavailable. A candidate with no
 * pairing against the current opponent stays selectable and switches the other side to their most-polled valid
 * opponent. An independent is offered only for three-way matchups that were polled.
 */
function MatchupPicker({ file, asOf, matchup, sides, scenarioBase, onPick }: PickerProps) {
  const cands = useMemo(() => candidatesByParty(file, asOf), [file, asOf]);
  const get = useMemo(() => {
    const cache = new Map<string, Matchup | null>();
    return (key: string): Matchup | null => {
      if (!cache.has(key)) cache.set(key, resolveMatchup(file, key, asOf));
      return cache.get(key) ?? null;
    };
  }, [file, asOf]);

  if (!cands.R.length || !cands.D.length) return null;

  const r = sides.R.short;
  const d = sides.D.short;
  const i = sides.I?.short ?? null;

  /** The matchup a new Republican or Democrat leads to: with the current independent if polled, else without. */
  const target = (rr: string, dd: string): { m: Matchup | null; dropsI: boolean } => {
    const three = i ? get(pairingKey(rr, dd, i)) : null;
    if (three) return { m: three, dropsI: false };
    return { m: get(pairingKey(rr, dd)), dropsI: i != null };
  };
  /**
   * For a candidate with no pairing against the current opponent: the matchup with their most-polled valid opponent
   * (polled before estimated; the current independent kept where polled), else their most-polled polled matchup of
   * any shape. Null when the candidate has no resolvable pairing at all.
   */
  const altFor = (c: MatchupCandidate, party: "R" | "D"): Matchup | null => {
    let best: { m: Matchup; score: number } | null = null;
    for (const o of party === "R" ? cands.D : cands.R) {
      const { m } = party === "R" ? target(c.short, o.short) : target(o.short, c.short);
      if (!m) continue;
      const score = m.estimate ? -1 : m.national.length;
      if (!best || score > best.score) best = { m, score };
    }
    if (best) return best.m;
    for (const m of file.matchups) {
      if (!m.candidates.some((x) => x.party === party && x.short === c.short)) continue;
      if (!best || m.national.length > best.score) best = { m, score: m.national.length };
    }
    return best?.m ?? null;
  };
  const partyChoices = (list: MatchupCandidate[], party: "R" | "D"): Choice[] =>
    list.map((c) => {
      const current = c.short === (party === "R" ? r : d);
      if (current) return { c, ok: true, text: c.name };
      const { m, dropsI } = party === "R" ? target(c.short, d) : target(r, c.short);
      if (m) {
        const bits = [m.estimate ? "estimated" : null, dropsI && i ? `without ${i}` : null].filter(Boolean);
        return { c, ok: true, text: bits.length ? `${c.name} (${bits.join(", ")})` : c.name };
      }
      const alt = altFor(c, party);
      if (!alt) return { c, ok: false, text: `${c.name} (no polls to estimate from)` };
      const others = alt.candidates.filter((x) => !(x.party === party && x.short === c.short)).map((x) => x.name);
      const tail = alt.estimate ? ", estimated" : "";
      return { c, ok: true, text: `${c.name} (with ${others.join(" and ")}${tail})`, key: alt.key };
    });
  const rChoices = partyChoices(cands.R, "R");
  const dChoices = partyChoices(cands.D, "D");
  const indChoices: Choice[] = cands.I.map((c) => {
    const ok = c.short === i || get(pairingKey(r, d, c.short)) != null;
    return { c, ok, text: ok ? c.name : `${c.name} (not polled with ${r} and ${d})` };
  });

  const choose = (rr: string, dd: string, ii: string | null) => {
    let key = pairingKey(rr, dd, ii);
    if (ii && !get(key)) key = pairingKey(rr, dd);
    if (get(key)) onPick(key);
  };
  /** A party select changed: jump to the option's own matchup when it has one, else pair it with the current opponent. */
  const pickParty = (choices: Choice[], v: string, pair: () => void) => {
    const key = choices.find((ch) => ch.c.short === v)?.key;
    if (key) onPick(key);
    else pair();
  };

  const est = matchup.estimate;
  const statePolls = Object.values(matchup.states).reduce((a, p) => a + p.length, 0);
  const n = matchup.national.length;

  return (
    <fieldset className="fc-matchup">
      <legend className="fc-label">Matchup</legend>
      <PartySelect label="Republican" party="R" value={r} choices={rChoices} onChange={(v) => pickParty(rChoices, v, () => choose(v, d, i))} />
      <PartySelect label="Democrat" party="D" value={d} choices={dChoices} onChange={(v) => pickParty(dChoices, v, () => choose(r, v, i))} />
      {cands.I.length ? (
        <PartySelect label="Independent" party="I" value={i ?? ""} choices={indChoices} none="None" onChange={(v) => choose(r, d, v || null)} />
      ) : null}
      <p className={`fc-match-note${est ? " est" : ""}`} aria-live="polite">
        {est && scenarioBase === "polls" ? (
          <>
            <strong>No polls of this pairing yet.</strong> Estimated at{" "}
            <DrillLink to={{ kind: "f2028", sub: "national" }}>{marginText(est.margin, sides)}</DrillLink> from {est.polls} poll{est.polls === 1 ? "" : "s"} of
            their other matchups (
            {est.basis.map((k, j) => (
              <span key={k}>
                {j > 0 ? ", " : ""}
                <DrillLink to={{ kind: "f2028", q: `m=${encodeURIComponent(k)}` }}>{k.split("|").join(" vs. ")}</DrillLink>
              </span>
            ))}
            ), so its uncertainty is wider than a polled matchup&apos;s.
          </>
        ) : est ? (
          <>
            <strong>No polls of this pairing yet.</strong> The map starts from the {scenarioBase} result, so the estimate from their other matchups is not
            used.
          </>
        ) : (
          <>
            <DrillLink to={{ kind: "f2028", sub: "national" }}>
              {n} national poll{n === 1 ? "" : "s"}
            </DrillLink>
            {statePolls ? `, ${statePolls} state poll${statePolls === 1 ? "" : "s"}` : ""}
          </>
        )}
      </p>
    </fieldset>
  );
}

type PartySelectProps = {
  label: string;
  party: "R" | "D" | "I";
  value: string;
  choices: Choice[];
  /** Label of an empty first option (the independent's "None"). */
  none?: string;
  onChange: (short: string) => void;
};

function PartySelect({ label, party, value, choices, none, onChange }: PartySelectProps) {
  return (
    <label className="fc-party-field">
      <span className="fc-party-label">
        <span className={`fc-party-dot ${party}`} aria-hidden="true" />
        {label}
      </span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {none != null ? <option value="">{none}</option> : null}
        {choices.map((ch) => (
          <option key={ch.c.short} value={ch.c.short} disabled={!ch.ok}>
            {ch.text}
          </option>
        ))}
      </select>
    </label>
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
  const id = useId();
  const hintId = `${id}-hint`;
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
    <div className="fc-slider">
      <span className="fc-slider-head">
        <label className="fc-label" htmlFor={id}>
          {label}
        </label>
        <strong className={`tabular fc-shift ${side}`} aria-hidden="true">
          {shiftText(draft, sides)}
        </strong>
      </span>
      <input
        id={id}
        type="range"
        min={-15}
        max={15}
        step={0.5}
        value={draft}
        aria-valuetext={shiftText(draft, sides)}
        aria-describedby={hintId}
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
      <span className="fc-slider-hint muted" id={hintId}>
        {hint}
      </span>
    </div>
  );
}
