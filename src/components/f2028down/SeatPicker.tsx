import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { DrillLink } from "../DrillLink";
import { fmtMargin } from "../../lib/format";
import { PICKS, PICK_RATING, type DbChamber, type Pick, type SeatProjection } from "../../lib/downballot/model";
import { chanceText, incumbentText, pickLabel, ratingFill, seatLongName, type PickerAnchor } from "./shared";

// Adapted from src/components/forecast/RatingPicker.tsx (copied, not imported, so the two maps can change apart).

type Props = {
  p: SeatProjection;
  chamber: DbChamber;
  anchor: PickerAnchor;
  /** Phones: a bottom sheet over a dimmed page instead of a popover at the click. */
  sheet: boolean;
  onPick: (o: Pick | undefined) => void;
  /** refocus: move focus back to the seat (Escape, a choice, Close); false after an outside press (focus has already moved there). */
  onClose: (refocus: boolean) => void;
};

const GAP = 8;

/**
 * The rating dialog for one seat: the seven ratings plus "Use model", and links to the seat's history.
 * Focus moves to the current choice on open; arrow keys move between the ratings, Tab cycles through everything in
 * the dialog, Escape (or Close) closes it.
 */
export function SeatPicker({ p, chamber, anchor, sheet, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  // Where the anchor element was when the dialog opened: on scroll or resize the dialog follows it by the same offset.
  const startRect = useRef<DOMRect | null>(null);
  const place = (x: number, y: number) => {
    const el = ref.current;
    if (!el || sheet) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left = x + GAP;
    if (left + w > vw - GAP) left = Math.max(GAP, x - GAP - w);
    let top = y + GAP;
    if (top + h > vh - GAP) top = Math.max(GAP, Math.min(vh - GAP - h, y - GAP - h));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
  };
  const placeRef = useRef(place);
  useLayoutEffect(() => {
    placeRef.current = place;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    startRect.current = anchor.el.getBoundingClientRect();
    place(anchor.x, anchor.y);
    const current = el.querySelector<HTMLButtonElement>('.db-pick-opt[aria-pressed="true"]') ?? el.querySelector<HTMLButtonElement>(".db-pick-opt");
    current?.focus({ preventScroll: true });
  }, [anchor, sheet]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current(false);
    };
    // A scroll or resize (a wheel, a screen reader moving its cursor, the page scrolling a just-focused seat into view)
    // moves the dialog with its anchor instead of closing it, so keyboard focus never drops to the page.
    const onMove = () => {
      const a = anchor.el;
      if (!a.isConnected) return;
      const r = a.getBoundingClientRect();
      const s0 = startRect.current ?? r;
      placeRef.current(anchor.x + (r.left - s0.left), anchor.y + (r.top - s0.top));
    };
    document.addEventListener("pointerdown", onDown, true);
    if (!sheet) {
      window.addEventListener("scroll", onMove, { passive: true, capture: true });
      window.addEventListener("resize", onMove);
    }
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
    };
  }, [sheet, anchor]);

  const onKeyDown = (e: KeyboardEvent) => {
    const root = ref.current;
    if (!root) return;
    const all = [...root.querySelectorAll<HTMLElement>("button, a[href]")];
    const opts = [...root.querySelectorAll<HTMLButtonElement>(".db-pick-opt")];
    const active = document.activeElement as HTMLElement;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const i = all.indexOf(active);
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      return;
    }
    const i = opts.indexOf(active as HTMLButtonElement);
    if (i < 0) return;
    const go = (j: number) => {
      e.preventDefault();
      opts[(j + opts.length) % opts.length]?.focus();
    };
    if (e.key === "ArrowDown" || e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(opts.length - 1);
  };

  const choice = (o: Pick | undefined, label: string, fill: string, hatch: boolean, note?: string) => {
    const current = p.pick === o;
    return (
      <button key={o ?? "model"} type="button" className="db-pick-opt" aria-pressed={current} onClick={() => onPick(o)}>
        <span className={`db-pick-swatch${hatch ? " hatch" : ""}`} style={{ background: fill }} aria-hidden="true" />
        <span className="db-pick-label">
          {label}
          {note ? <span className="db-pick-note"> {note}</span> : null}
        </span>
        <span className="db-pick-check" aria-hidden="true">
          {current ? "✓" : ""}
        </span>
      </button>
    );
  };

  const s = p.seat;
  const history =
    chamber === "house" ? (
      <DrillLink to={{ kind: "district", code: s.code }}>District history</DrillLink>
    ) : (
      <DrillLink to={{ kind: "office", office: chamber, state: s.state }}>
        {chamber === "senate" ? "Senate" : "Governor"} history in {s.state}
      </DrillLink>
    );

  const picker = (
    <div
      ref={ref}
      className={`db-picker${sheet ? " sheet" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={sheet ? undefined : { left: 0, top: 0, visibility: "hidden" }}
      onKeyDown={onKeyDown}
    >
      <div className="db-pick-head">
        <div className="db-pick-headrow">
          <div id={titleId} className="db-pick-title">
            {seatLongName(p, chamber)}
          </div>
          <button type="button" className="db-pick-close" onClick={() => onClose(true)} aria-label="Close">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="db-pick-sub">{incumbentText(p)}</div>
        <div className="db-pick-sub">
          Model: {fmtMargin(p.margin)}, {chanceText(p.pD)} ({p.rating})
        </div>
      </div>
      <div className="db-pick-opts">
        {PICKS.map((o) => choice(o, pickLabel(o), ratingFill(PICK_RATING[o]), true))}
        {choice(undefined, "Use model", "var(--surface-2)", false, "(clears your pick)")}
      </div>
      <div className="db-pick-links">
        <DrillLink to={{ kind: "race", id: s.raceId ?? `${s.prior.year}-${s.state}-${chamber}` }}>Last race ({s.prior.year})</DrillLink>
        {history}
        <DrillLink to={{ kind: "state", state: s.state }}>Open {s.state}</DrillLink>
      </div>
    </div>
  );

  return sheet ? (
    <>
      <div className="db-pick-backdrop" aria-hidden="true" />
      {picker}
    </>
  ) : (
    picker
  );
}

