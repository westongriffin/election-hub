import { useEffect, useMemo, type CSSProperties } from "react";
import type { F2028Of } from "../lib/route";
import { loadBaselines2028, loadPolls2028, useData } from "../lib/fetchData";
import { fmtDate } from "../lib/format";
import { EV_TO_WIN, TOTAL_EV } from "../lib/forecast/units";
import { evSegments } from "../lib/f2028-main/evSegments";
import { forecastForQuery, forecastUrl, getParam, scenarioOnly } from "../lib/f2028-main/forecastData";
import { BOX_H, BOX_W, BOX_X, CALLOUTS, DISTRICTS, DIST_Y0, STATES, tileY } from "../lib/f2028-main/geometry";
import { PICK_RATING } from "../lib/forecast/model";
import type { PollsFile, UnitProjection } from "../lib/forecast/types";
import { useWidth } from "../lib/useWidth";
import { DataStatus } from "../components/ErrorBoundary";
import { FORECAST_RAMP, RAMP_HEX, THEME_HEX, ratingKey, textOn } from "../components/forecast/colors";
import { LABEL_AT, WIDE_MAP_PX, mapLabel, tileFont } from "../components/forecast/mapLabels";
import { segFill } from "../components/forecast/EvBar";
import { marginText, pctText, sidesOf } from "../components/forecast/shared";
import { DbEmbed } from "../components/f2028down/DbEmbed";
import "../styles/f2028-main.css";

export type F2028EmbedProps = { route: F2028Of<"embed">; isDark: boolean };

/**
 * #/2028/embed?m=...&theme=light|dark: a frameless electoral map for other sites to embed (the Shell renders no header on
 * this route). The whole card is one link that opens the same scenario on the full forecast in a new tab.
 */
export default function F2028Embed({ route, isDark }: F2028EmbedProps) {
  // #/2028/embed?chamber=senate|governor|house: the down-ballot map (src/components/f2028down/DbEmbed.tsx).
  const chamber = getParam(route.q, "chamber");
  if (chamber === "senate" || chamber === "governor" || chamber === "house") {
    const t = getParam(route.q, "theme");
    return <DbEmbed chamber={chamber} q={route.q} theme={t === "light" || t === "dark" ? t : isDark ? "dark" : "light"} />;
  }
  return <PresidentEmbed route={route} isDark={isDark} />;
}

function PresidentEmbed({ route, isDark }: F2028EmbedProps) {
  const polls = useData(loadPolls2028, "data/polls-2028.json");
  const base = useData(loadBaselines2028, "data/baselines-2028.json");
  const t = getParam(route.q, "theme");
  const theme: "light" | "dark" = t === "light" || t === "dark" ? t : isDark ? "dark" : "light";
  const scen = scenarioOnly(route.q);

  const pollFile = polls.status === "ok" && Array.isArray(polls.data?.matchups) ? polls.data : null;
  const baseFile = base.status === "ok" ? base.data : null;
  const fc = useMemo(() => (pollFile && baseFile ? forecastForQuery(pollFile, baseFile, scen, new Date()) : null), [pollFile, baseFile, scen]);

  // The frame's own background, in the embed's theme (it may differ from the site's).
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

  if (!fc) {
    return (
      <div className="fcm-embed" style={style}>
        <h1 className="fcm-e-title">2028 presidential forecast</h1>
        <DataStatus state={polls} what="the 2028 polls" retry={polls.retry} />
        {polls.status === "ok" ? <DataStatus state={base} what="the 2020 and 2024 baseline results" retry={base.retry} /> : null}
        <p className="fcm-e-foot">
          <a href={forecastUrl(scen)} target="_blank" rel="noopener noreferrer">
            Open the forecast on Election Hub ↗
          </a>
        </p>
      </div>
    );
  }

  const sides = sidesOf(fc.matchup);
  const units = Object.fromEntries(fc.units.map((u) => [u.code, u]));
  const { ev, sims } = fc;
  const winner = ev.D >= EV_TO_WIN ? "D" : ev.R >= EV_TO_WIN ? "R" : null;
  const goal = winner ? `${sides[winner].short} reaches 270` : ev.D === ev.R && ev.D * 2 === TOTAL_EV ? "Tied at 269" : "270 to win";
  const picks = /(?:^|&)(o|s|rN|rM|rS|rW|b)=/.test(scen);
  const title = picks ? "2028 forecast: a reader's scenario" : "2028 presidential forecast";
  const label = `${title}. ${fc.matchup.label}: ${sides.D.short} ${ev.D}, ${sides.R.short} ${ev.R} electoral votes; model win chance ${sides.D.short} ${pctText(sims.pDwin)}, ${sides.R.short} ${pctText(sims.pRwin)}. Open the full forecast on Election Hub (opens in a new tab).`;
  const credit = pollCredit(pollFile, fc.matchup.key);

  return (
    <div className="fcm-embed" style={style}>
      <a className="fcm-e-link" href={forecastUrl(scen)} target="_blank" rel="noopener noreferrer" aria-label={label}>
        <h1 className="fcm-e-title">{title}</h1>
        <p className="fcm-e-sub">
          {fc.matchup.label}
          {fc.matchup.estimate ? " (estimated)" : ""}
        </p>
        <div className="fcm-e-nums">
          <span className="fcm-e-side D">
            <strong>{ev.D}</strong> {sides.D.short}
          </span>
          <span className="fcm-e-mid">{ev.T ? `Tossup ${ev.T} · ${goal}` : goal}</span>
          <span className="fcm-e-side R">
            {sides.R.short} <strong>{ev.R}</strong>
          </span>
        </div>
        <div className="fcm-e-track" aria-hidden="true">
          {evSegments(fc.units).map((s) => (
            <span key={s.key} className={`fcm-e-seg${s.hatch ? " hatch" : ""}`} style={{ width: `${(s.ev / TOTAL_EV) * 100}%`, background: segFill(s) }} />
          ))}
          <span className="fcm-e-270" />
        </div>
        <p className="fcm-e-meta">
          Model win chance {sides.D.short} {pctText(sims.pDwin)} · {sides.R.short} {pctText(sims.pRwin)} · Popular vote {marginText(fc.nationalMargin, sides)}
        </p>
        <EmbedMap units={units} theme={theme} title={`Electoral map, ${fc.matchup.label}`} />
        <p className="fcm-e-foot">
          <span>
            Model projection, polls checked {fmtDate(pollFile?.checkedAt ?? pollFile?.generatedAt ?? new Date().toISOString())}. Early and very uncertain.
          </span>
          <span>
            <span className="fcm-e-brand">Election Hub</span> · polls: {credit} · <span className="fcm-e-open">Open full forecast ↗</span>
          </span>
        </p>
      </a>
    </div>
  );
}

/**
 * Credit line for the polls behind the embedded matchup: each source the matchup's polls came from (a poll without `via`
 * is from Wikipedia's tables), with its licence from the poll file. An estimated matchup (no polls of its own) is built
 * from the other matchups, so it credits every source in the file.
 */
function pollCredit(file: PollsFile | null, key: string): string {
  if (!file) return "Wikipedia (CC BY-SA 4.0)";
  const m = file.matchups.find((x) => x.key === key);
  const polls = (m ? [m] : file.matchups).flatMap((x) => [...(x.national ?? []), ...Object.values(x.states ?? {}).flat()]);
  const names = new Set<string>();
  for (const p of polls) names.add(p.via ?? "Wikipedia");
  if (!names.size) names.add("Wikipedia");
  const licence = (n: string) => file.sources?.find((s) => s.name === n)?.licence;
  return [...names]
    .sort((a, b) => (a === "Wikipedia" ? -1 : b === "Wikipedia" ? 1 : a.localeCompare(b)))
    .map((n) => (licence(n) ? `${n} (${licence(n)})` : n))
    .join(", ");
}

const shownKey = (u: UnitProjection) => ratingKey(u.override ? PICK_RATING[u.override] : u.rating);

/**
 * The embedded map, laid out for the frame's actual width: state codes never render under 10.5 px (mapLabels.ts). In a
 * narrow frame (a 400 or 640 px iframe) the small eastern states and the Maine and Nebraska districts are listed as
 * chips under the map, as on the forecast page, instead of 11-unit tiles that would render at 4 to 7 px.
 */
function EmbedMap({ units, theme, title }: { units: Record<string, UnitProjection>; theme: "light" | "dark"; title: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(640);
  const scale = w / 960;
  const wide = w >= WIDE_MAP_PX;
  const ramp = RAMP_HEX[theme];
  const t = THEME_HEX[theme];
  const fill = (u: UnitProjection) => ramp[shownKey(u)];
  const hatch = theme === "light" ? "rgba(255,255,255,0.6)" : "rgba(11,11,11,0.55)";
  const chips = [...CALLOUTS, ...DISTRICTS].filter((c) => units[c]);
  return (
    <div className="fcm-e-map" ref={ref}>
      <svg viewBox="0 0 960 600" role="img" aria-label={title}>
        <defs>
          <pattern id="fcm-e-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2.6" height="7" fill={hatch} />
          </pattern>
        </defs>
        <g stroke={t.stroke} strokeWidth={1} strokeLinejoin="round">
          {STATES.map((s) => {
            const u = units[s.abbr];
            if (!u) return null;
            return (
              <g key={s.abbr}>
                <path d={s.d} fill={fill(u)} />
                {u.override ? <path d={s.d} fill="url(#fcm-e-hatch)" stroke="none" /> : null}
              </g>
            );
          })}
        </g>
        <g fontWeight={600} textAnchor="middle">
          {STATES.map((s) => {
            const u = units[s.abbr];
            const l = mapLabel(s.abbr, scale);
            if (!u || !l) return null;
            const at = LABEL_AT[s.abbr] ?? s;
            const color = textOn(fill(u));
            return l.showEv ? (
              <text key={s.abbr} x={at.x} y={at.y - 1} fontSize={l.fontSize} fill={color}>
                {s.abbr}
                <tspan x={at.x} dy={l.evSize * 1.15} fontSize={l.evSize} fontWeight={500}>
                  {u.ev}
                </tspan>
              </text>
            ) : (
              <text key={s.abbr} x={at.x} y={at.y + l.fontSize * 0.35} fontSize={l.fontSize} fill={color}>
                {s.abbr}
              </text>
            );
          })}
        </g>
        {wide ? (
          <g fontWeight={600} fontSize={tileFont(scale)} textAnchor="middle">
            <text x={BOX_X + BOX_W / 2} y={DIST_Y0 - 8} fill={t.muted} fontWeight={500}>
              Districts
            </text>
            {chips.map((code) => {
              const u = units[code];
              const y = tileY(code) ?? 0;
              const f = fill(u);
              return (
                <g key={code}>
                  <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill={f} />
                  {u.override ? <rect x={BOX_X} y={y} width={BOX_W} height={BOX_H} rx={4} fill="url(#fcm-e-hatch)" /> : null}
                  <text x={BOX_X + BOX_W / 2} y={y + BOX_H / 2 + tileFont(scale) * 0.36} fill={textOn(f)}>
                    {CALLOUTS.includes(code) ? `${code} ${u.ev}` : code}
                  </text>
                </g>
              );
            })}
          </g>
        ) : null}
      </svg>
      {wide ? null : (
        <ul className="fcm-e-chips" aria-label="Small states and districts">
          {chips.map((code) => {
            const u = units[code];
            const f = fill(u);
            return (
              <li key={code} className={u.override ? "hatch" : undefined} style={{ background: f, color: textOn(f) }}>
                {CALLOUTS.includes(code) ? `${code} ${u.ev}` : code}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
