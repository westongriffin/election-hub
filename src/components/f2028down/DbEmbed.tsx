// #/2028/embed?chamber=senate|governor|house&ds=…&sp=…&theme=…: a frameless 2028 down-ballot map for other sites (the
// Shell renders no header on the embed route). The whole card is one link that opens the same scenario in a new tab.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { SeatProjection } from "../../lib/downballot/model";
import { loadDownballot2028, useData } from "../../lib/fetchData";
import { fmtStamp } from "../../lib/format";
import { siteBase } from "../../lib/f2028-main/forecastData";
import { FORECAST_RAMP, RAMP_HEX, THEME_HEX, ratingKey, textOn } from "../forecast/colors";
import { useWidth } from "../../lib/useWidth";
import type { DownballotSeat } from "../../lib/datafiles";
import { RATINGS, chamberOdds, decodeScenario, projectSeats, type ChamberRules, type DbChamber } from "../../lib/downballot/model";
import { houseGridBody, stateMapBody } from "../../lib/downballot/seatSvg";
import { DataStatus } from "../ErrorBoundary";
import { dbScenarioQuery, seatTotals } from "./DbShare";
import "../../styles/f2028-main.css";

const NAME: Record<DbChamber, string> = { senate: "Senate", governor: "governor", house: "House" };
const pct = (p: number) => (p > 0.99 ? ">99%" : p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);

export function DbEmbed({ chamber, q, theme }: { chamber: DbChamber; q: string; theme: "light" | "dark" }) {
  const file = useData(loadDownballot2028, "data/downballot-2028.json");
  const hex = THEME_HEX[theme];
  useEffect(() => {
    const prev = document.body.style.background;
    document.body.style.background = hex.page;
    return () => {
      document.body.style.background = prev;
    };
  }, [hex.page]);
  const style = {
    ...FORECAST_RAMP[theme],
    "--fcm-e-page": hex.page,
    "--fcm-e-ink": hex.ink,
    "--fcm-e-ink2": hex.ink2,
    "--fcm-e-muted": hex.muted,
    "--fcm-e-border": hex.border,
    "--fcm-e-D": hex.D,
    "--fcm-e-R": hex.R,
    colorScheme: theme,
  } as CSSProperties;

  const sq = dbScenarioQuery(q, chamber);
  const fullUrl = `${siteBase()}#/2028/${chamber}${sq ? `?${sq}` : ""}`;
  const data = file.status === "ok" ? file.data : null;
  const seats = useMemo<DownballotSeat[]>(() => (data && Array.isArray(data[chamber]) ? data[chamber].filter((s) => s && typeof s.code === "string" && s.prior) : []), [data, chamber]);
  const codes = useMemo(() => new Set(seats.map((s) => s.code)), [seats]);
  const sc = useMemo(() => decodeScenario(sq, chamber, codes), [sq, chamber, codes]);
  const ps = useMemo(() => projectSeats(seats, sc, chamber), [seats, sc, chamber]);
  const rules = useMemo<ChamberRules>(() => {
    const h = chamber === "house" ? {} : (data?.holdovers?.[chamber] ?? {});
    const holdD = Number(h.D) || 0;
    const holdR = Number(h.R) || 0;
    const holdI = Number(h.I) || 0;
    const total = chamber === "house" ? 435 : seats.length + holdD + holdR + holdI;
    return { total, majority: Math.floor(total / 2) + 1, holdD, holdR, holdI, vpTie: chamber === "senate" };
  }, [chamber, data, seats.length]);
  const odds = useMemo(() => chamberOdds(ps, rules), [ps, rules]);

  if (!data || !seats.length) {
    return (
      <div className="fcm-embed" style={style}>
        <h1 className="fcm-e-title">2028 {NAME[chamber]} map</h1>
        <DataStatus state={file} what="the 2028 seat list" retry={file.retry} />
        <p className="fcm-e-foot">
          <a href={fullUrl} target="_blank" rel="noopener noreferrer">
            Open the map on Election Hub ↗
          </a>
        </p>
      </div>
    );
  }

  const tot = seatTotals(ps, rules);
  const picks = ps.filter((p) => p.pick).length;
  const title = `2028 ${NAME[chamber]} map${picks || sc.swing ? ": a reader's scenario" : ""}`;
  const label = `${title}. Democrats ${tot.D}, Republicans ${tot.R}${tot.T ? `, tossup ${tot.T}` : ""}; chance of a majority: Democrats ${pct(odds.pD)}, Republicans ${pct(odds.pR)}. Open the full map on Election Hub (opens in a new tab).`;
  const ramp = RAMP_HEX[theme];
  return (
    <div className="fcm-embed" style={style}>
      <a className="fcm-e-link" href={fullUrl} target="_blank" rel="noopener noreferrer" aria-label={label}>
        <h1 className="fcm-e-title">{title}</h1>
        <p className="fcm-e-sub">Model from each seat's last result and the 2024 presidential margin</p>
        <div className="fcm-e-nums">
          <span className="fcm-e-side D">
            <strong>{tot.D}</strong> Dem.
          </span>
          <span className="fcm-e-mid">
            {tot.T ? `Tossup ${tot.T} · ` : ""}
            {rules.majority} for a majority
          </span>
          <span className="fcm-e-side R">
            Rep. <strong>{tot.R}</strong>
          </span>
        </div>
        <div className="fcm-e-track" aria-hidden="true">
          {RATINGS.map((r) => {
            const n = ps.filter((p) => p.shown === r).length;
            return n ? <span key={r} className="fcm-e-seg" style={{ width: `${(n / ps.length) * 100}%`, background: ramp[ratingKey(r)] }} /> : null;
          })}
        </div>
        <p className="fcm-e-meta">
          Chance of a majority: Democrats {pct(odds.pD)} · Republicans {pct(odds.pR)}
        </p>
        <EmbedSeatMap chamber={chamber} ps={ps} theme={theme} />
        <ul className="fcm-e-chips" aria-label="Ratings">
          {RATINGS.map((r) => (
            <li key={r} style={{ background: ramp[ratingKey(r)], color: textOn(ramp[ratingKey(r)]) }}>
              {r}
            </li>
          ))}
          {chamber === "house" ? null : (
            <li style={{ background: hex.page, color: hex.ink2, boxShadow: `inset 0 0 0 1px ${theme === "light" ? "#b5b3a8" : "#5a5954"}` }}>No race</li>
          )}
        </ul>
        <p className="fcm-e-foot">
          <span>Seat list built {fmtStamp(data.generatedAt)}. Early and very uncertain.</span>
          <span>
            <span className="fcm-e-brand">Election Hub</span> · results: MIT Election Data and Science Lab (CC0), Wikipedia (CC BY-SA 4.0) ·{" "}
            <span className="fcm-e-open">Open full map ↗</span>
          </span>
        </p>
      </a>
    </div>
  );
}

/**
 * The map at the frame's width: state codes on the Senate and governor maps never render under 10.5 px (mapLabels.ts);
 * the House tiles shrink (17 px down to 7) until the grid fits the frame's height, so a 400 x 560 frame does not scroll.
 */
function EmbedSeatMap({ chamber, ps, theme }: { chamber: DbChamber; ps: SeatProjection[]; theme: "light" | "dark" }) {
  const [ref, w] = useWidth<HTMLDivElement>(640);
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 600 : window.innerHeight));
  useEffect(() => {
    const on = () => setVh(window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const width = Math.max(200, w);
  const house = useMemo(() => {
    if (chamber !== "house") return null;
    const top = ref.current?.getBoundingClientRect().top ?? 190;
    const avail = Math.max(160, vh - top - 96);
    let g = houseGridBody(ps, theme, width, "dbe-h", 17);
    for (let tile = 16; tile >= 7 && g.height > avail; tile--) g = houseGridBody(ps, theme, width, "dbe-h", tile);
    return g;
  }, [chamber, ps, theme, width, vh, ref]);
  return (
    <div className="fcm-e-map" ref={ref}>
      {house ? (
        <svg viewBox={`0 0 ${width} ${house.height}`} role="img" aria-label="2028 House districts by rating" dangerouslySetInnerHTML={{ __html: house.svg }} />
      ) : (
        <svg viewBox="0 0 960 600" role="img" aria-label={`2028 ${NAME[chamber]} races by rating`} dangerouslySetInnerHTML={{ __html: stateMapBody(ps, theme, "dbe-h", width / 960) }} />
      )}
    </div>
  );
}
