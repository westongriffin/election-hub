import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { fmtMargin } from "../../lib/format";
import { AT_LARGE } from "../../lib/route";
import { stateLabel } from "../../lib/links";
import type { Pick, SeatProjection } from "../../lib/downballot/model";
import { TipRow, Tooltip } from "../Tooltip";
import { SeatPicker } from "./SeatPicker";
import { SHEET_QUERY, TOUCH_QUERY, centerOf, chanceText, incumbentText, onFillClass, pickLabel, ratingFill, seatFacts, seatLongName, useMediaQuery, type PickerAnchor } from "./shared";

// The House map: a tile per district, grouped by state (alphabetical by state name). One tab stop for the grid
// (roving focus): Left and Right step through every district, Up and Down move a row within a state and on to the
// next or previous state, Home and End jump to the first or last district.

type Props = {
  seats: SeatProjection[];
  onSet: (code: string, o: Pick | undefined) => void;
  onSkip: () => void;
};

type Group = { state: string; seats: SeatProjection[]; cols: number };
type Open = { code: string; anchor: PickerAnchor; n: number } | null;
type Hover = { code: string; x: number; y: number } | null;

const colsFor = (n: number) => (n <= 4 ? n : Math.min(8, Math.ceil(Math.sqrt(n * 1.3))));
const tileText = (code: string) => {
  const d = code.split("-")[1];
  return d === AT_LARGE ? "AL" : String(Number(d));
};

export function HouseGrid({ seats, onSet, onSkip }: Props) {
  const touch = useMediaQuery(TOUCH_QUERY);
  const sheet = useMediaQuery(SHEET_QUERY);
  const [hover, setHover] = useState<Hover>(null);
  const [open, setOpen] = useState<Open>(null);
  const [active, setActive] = useState<string | null>(null);
  const seq = useRef(0);
  const els = useRef(new Map<string, HTMLButtonElement>());

  const groups: Group[] = useMemo(() => {
    const by = new Map<string, SeatProjection[]>();
    for (const p of seats) {
      const list = by.get(p.seat.state) ?? [];
      list.push(p);
      by.set(p.seat.state, list);
    }
    return [...by.entries()]
      .sort((a, b) => stateLabel(a[0]).localeCompare(stateLabel(b[0])))
      .map(([state, list]) => ({ state, seats: list.sort((a, b) => a.code.localeCompare(b.code)), cols: colsFor(list.length) }));
  }, [seats]);
  const order = useMemo(() => groups.flatMap((g) => g.seats.map((p) => p.code)), [groups]);
  const byCode = useMemo(() => new Map(seats.map((p) => [p.code, p])), [seats]);
  const tabCode = active && byCode.has(active) ? active : (order[0] ?? null);

  const show = useCallback((code: string, anchor: PickerAnchor) => {
    setHover(null);
    setOpen({ code, anchor, n: ++seq.current });
  }, []);
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(null);
      if (open && refocus) open.anchor.el.focus({ preventScroll: true });
    },
    [open],
  );

  const focusCode = (code: string | undefined) => {
    if (!code) return;
    setActive(code);
    els.current.get(code)?.focus();
  };

  const onKey = (code: string, e: KeyboardEvent<HTMLButtonElement>) => {
    const i = order.indexOf(code);
    const gi = groups.findIndex((g) => g.state === code.split("-")[0]);
    const g = groups[gi];
    const k = g.seats.findIndex((p) => p.code === code);
    let target: string | undefined;
    switch (e.key) {
      case "ArrowRight":
        target = order[Math.min(order.length - 1, i + 1)];
        break;
      case "ArrowLeft":
        target = order[Math.max(0, i - 1)];
        break;
      case "ArrowDown":
        target = k + g.cols < g.seats.length ? g.seats[k + g.cols].code : groups[gi + 1]?.seats[Math.min(k % g.cols, groups[gi + 1].seats.length - 1)].code;
        break;
      case "ArrowUp":
        if (k - g.cols >= 0) target = g.seats[k - g.cols].code;
        else if (groups[gi - 1]) {
          const prev = groups[gi - 1];
          const col = Math.min(k % g.cols, prev.cols - 1);
          const lastRow = Math.floor((prev.seats.length - 1) / prev.cols);
          target = prev.seats[Math.min(prev.seats.length - 1, lastRow * prev.cols + col)].code;
        }
        break;
      case "Home":
        target = order[0];
        break;
      case "End":
        target = order[order.length - 1];
        break;
      default:
        return;
    }
    e.preventDefault();
    focusCode(target);
  };

  const hp = hover ? byCode.get(hover.code) : undefined;
  const tip = hp ? (
    <>
      <div className="t-head">{seatLongName(hp, "house")}</div>
      <TipRow label="Member" value={incumbentText(hp)} />
      {hp.pick ? <TipRow label="Your pick" value={pickLabel(hp.pick)} /> : null}
      <TipRow label="Model" value={`${fmtMargin(hp.margin)} · ${hp.rating}`} />
      <TipRow label="Chance" value={chanceText(hp.pD)} />
      <TipRow label={`${hp.seat.prior.year} result`} value={hp.seat.prior.margin == null ? (hp.seat.prior.winner ? `${hp.seat.prior.winner} (no two-party race)` : "Undecided") : fmtMargin(hp.seat.prior.margin)} />
      <div className="muted small">{touch ? "Tap" : "Click or press Enter"} to choose a rating</div>
    </>
  ) : null;

  return (
    <div className="db-map-wrap">
      <button type="button" className="db-skip" onClick={onSkip}>
        Skip the map to the seat table
      </button>
      <div
        className="db-house"
        role="group"
        aria-label={`Editable map of all ${seats.length} House districts, grouped by state. Use the arrow keys to move between districts and Enter to choose a rating.`}
      >
        {groups.map((g) => (
          <div key={g.state} className="db-hgroup">
            <div className="db-hgroup-name" aria-hidden="true" title={stateLabel(g.state)}>
              {g.state}
            </div>
            <div className="db-hgroup-tiles" style={{ gridTemplateColumns: `repeat(${g.cols}, minmax(24px, var(--db-tile)))` }}>
              {g.seats.map((p) => (
                <button
                  key={p.code}
                  ref={(el) => {
                    if (el) els.current.set(p.code, el);
                  }}
                  type="button"
                  tabIndex={tabCode === p.code ? 0 : -1}
                  className={`db-htile ${onFillClass(p.shown)}${p.pick ? " hatch" : ""}${hover?.code === p.code || open?.code === p.code ? " hot" : ""}`}
                  style={{ background: ratingFill(p.shown), ["--db-fill" as string]: ratingFill(p.shown) }}
                  aria-label={seatFacts(p, "house")}
                  aria-haspopup="dialog"
                  aria-expanded={open?.code === p.code}
                  onClick={(e: MouseEvent<HTMLButtonElement>) => {
                    setActive(p.code);
                    const el = e.currentTarget;
                    show(p.code, e.detail === 0 ? centerOf(el) : { x: e.clientX, y: e.clientY, el });
                  }}
                  onKeyDown={(e) => onKey(p.code, e)}
                  onPointerMove={(e) => {
                    if (!open && e.pointerType === "mouse") setHover({ code: p.code, x: e.clientX, y: e.clientY });
                  }}
                  onPointerLeave={() => setHover(null)}
                  onFocus={(e) => {
                    setActive(p.code);
                    if (open) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    setHover({ code: p.code, x: r.left + r.width / 2, y: r.top + r.height / 2 });
                  }}
                  onBlur={() => setHover(null)}
                >
                  {tileText(p.code)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Tooltip tip={hover && tip && !open ? { x: hover.x, y: hover.y, content: tip } : null} />
      {open && byCode.get(open.code) ? (
        <SeatPicker
          key={open.n}
          p={byCode.get(open.code)!}
          chamber="house"
          anchor={open.anchor}
          sheet={sheet}
          onPick={(o) => {
            onSet(open.code, o);
            close(true);
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
