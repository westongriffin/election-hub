// One table for lists of contests (office overview, state office history, year page): every figure links to its contest,
// names to the candidate, states to their page, parties to the party page.
import { useMemo } from "react";
import { DrillLink } from "../DrillLink";
import type { Race } from "../../lib/datafiles";
import { stateLabel } from "../../lib/links";
import { fmtDate, fmtInt, fmtPct } from "../../lib/format";
import { RACE_FILE_OFFICES } from "../../lib/office-year-balance/load";
import {
  candPct,
  contestTitle,
  seatText,
  isMeasure,
  marginSort,
  marginText,
  outcome,
  stageLabel,
  stageOrder,
  type Flip,
  type Outcome,
} from "../../lib/office-year-balance/races";
import { CandName, FlipBadge, PartyTag } from "./common";
import { SortTable, type Col } from "./SortTable";

type Row = { r: Race; o: Outcome; flip: Flip | undefined };

type Props = {
  races: Race[];
  flips?: Map<string, Flip>;
  /** Which identifying columns to show. */
  show: { state?: boolean; year?: boolean; office?: boolean };
  caption: string;
  sort: string | null;
  onSort: (s: string | null) => void;
  /** All measures: show yes/no columns instead of candidates. */
  measures?: boolean;
  empty?: string;
};

function partyCtx(r: Race) {
  return {
    office: r.office.startsWith("local-") ? null : r.office,
    year: r.year,
    state: r.state === "US" ? null : r.state,
  };
}

function WinnerCell({ r, o }: { r: Race; o: Outcome }) {
  if (o.winner)
    return (
      <span className="oyb-cand">
        <CandName c={o.winner} race={r} />{" "}
        <PartyTag party={o.winner.party} to={partyCtx(r)} />
        {o.winner.inc ? (
          <span className="oyb-tag" title="Incumbent">
            Inc.
          </span>
        ) : null}
        {o.others.length ? (
          <DrillLink className="oyb-more" to={{ kind: "race", id: r.id }}>
            +{o.others.length} more
          </DrillLink>
        ) : null}
      </span>
    );
  if (o.advanced.length)
    return (
      <span className="oyb-cand">
        <span className="oyb-muted">To runoff: </span>
        {o.advanced.slice(0, 2).map((c, i) => (
          <span key={c.name}>
            {i ? <span className="oyb-muted"> and </span> : null}
            <CandName c={c} race={r} />
          </span>
        ))}
      </span>
    );
  return (
    <DrillLink to={{ kind: "race", id: r.id }}>
      <span className="oyb-muted">No winner recorded</span>
    </DrillLink>
  );
}

export function RaceTable({
  races,
  flips,
  show,
  caption,
  sort,
  onSort,
  measures,
  empty,
}: Props) {
  const rows = useMemo<Row[]>(
    () => races.map((r) => ({ r, o: outcome(r), flip: flips?.get(r.id) })),
    [races, flips],
  );
  const anyFlip = rows.some((x) => x.flip);
  const anyRunnerUp = rows.some((x) => x.o.runnerUp);
  const cols: Col<Row>[] = [];
  // A contest column only when contests differ by more than the stage (House districts, court seats, measures, places);
  // otherwise the stage ("Runoff", "Special election") goes under the year or state.
  const needContest = Boolean(
    show.office ||
    measures ||
    rows.some((x) => x.r.office === "house" || seatText(x.r) || x.r.place),
  );
  // Name the contest (office and seat: "Supreme Court, Place 7") when rows differ by seat or are not candidate races;
  // the stage alone ("General election") would make every row read the same.
  const titled = Boolean(
    show.office ||
    measures ||
    rows.some((x) => x.r.office === "house" || seatText(x.r) || isMeasure(x.r)),
  );
  const stageNote = (x: Row) =>
    !needContest && (x.r.stage !== "general" || x.r.special) ? (
      <span className="oyb-sub">
        <DrillLink to={{ kind: "race", id: x.r.id }}>
          {stageLabel(x.r)}
        </DrillLink>
        {x.r.date ? `, ${fmtDate(x.r.date)}` : ""}
      </span>
    ) : null;
  const raceLink = (x: Row, text: string, label?: string) => (
    <DrillLink to={{ kind: "race", id: x.r.id }} aria-label={label}>
      {text}
    </DrillLink>
  );
  if (show.year)
    cols.push({
      key: "year",
      label: "Year",
      align: "left",
      rowHeader: !show.state,
      sort: (x) => x.r.year * 10 + stageOrder(x.r) + (x.r.date ? 0.01 : 0),
      descFirst: true,
      cell: (x) => (
        <span className="oyb-contest">
          {RACE_FILE_OFFICES.has(x.r.office) && x.r.state !== "US" ? (
            <DrillLink
              to={{
                kind: "state",
                state: x.r.state,
                office: x.r.office,
                year: x.r.year,
              }}
            >
              {x.r.year}
            </DrillLink>
          ) : (
            <DrillLink to={{ kind: "year", year: x.r.year }}>
              {x.r.year}
            </DrillLink>
          )}
          {show.state ? null : stageNote(x)}
        </span>
      ),
    });
  if (show.state)
    cols.push({
      key: "state",
      label: "State",
      align: "left",
      rowHeader: true,
      sort: (x) => stateLabel(x.r.state),
      cell: (x) => (
        <span className="oyb-contest">
          {x.r.state === "US" ? (
            <DrillLink to={{ kind: "us", office: x.r.office, year: x.r.year }}>
              United States
            </DrillLink>
          ) : (
            <DrillLink
              to={
                RACE_FILE_OFFICES.has(x.r.office)
                  ? {
                      kind: "state",
                      state: x.r.state,
                      office: x.r.office,
                      year: x.r.year,
                    }
                  : { kind: "office", office: x.r.office, state: x.r.state }
              }
            >
              {stateLabel(x.r.state)}
            </DrillLink>
          )}
          {stageNote(x)}
        </span>
      ),
    });
  if (needContest)
    cols.push({
      key: "contest",
      label: measures ? "Measure" : "Contest",
      align: "left",
      sort: (x) =>
        `${x.r.office === "house" ? String(Number(x.r.seat?.replace(/-.*/, "") ?? 0)).padStart(3, "0") : contestTitle(x.r)} ${stageOrder(x.r)}`,
      className: "oyb-wrap",
      cell: (x) => (
        <span className="oyb-contest">
          <DrillLink to={{ kind: "race", id: x.r.id }}>
            {titled ? contestTitle(x.r) : stageLabel(x.r)}
          </DrillLink>
          {titled && (x.r.stage !== "general" || x.r.special) ? (
            <span className="oyb-sub">{stageLabel(x.r)}</span>
          ) : null}
          {x.r.date ? (
            <span className="oyb-sub">{fmtDate(x.r.date)}</span>
          ) : null}
          {x.r.place ? <span className="oyb-sub">{x.r.place}</span> : null}
        </span>
      ),
    });
  if (measures) {
    cols.push(
      {
        key: "result",
        label: "Result",
        align: "left",
        sort: (x) =>
          x.r.measure?.passed == null ? null : x.r.measure.passed ? 1 : 0,
        cell: (x) =>
          raceLink(
            x,
            x.r.measure?.passed == null
              ? // Choices other than yes/no (advisory questions, "Repealed"/"Maintained"): the leading choice.
                (x.o.winner && !/^(yes|no)$/i.test(x.o.winner.name)
                  ? `${x.o.winner.name}${x.o.winner.winner ? "" : " (leading)"}`
                  : "Unknown")
              : x.r.measure.passed
                ? "Passed"
                : "Failed",
          ),
      },
      {
        key: "yes",
        label: "Yes",
        sort: (x) =>
          candPct(
            x.r,
            x.r.cands.find((c) => /^yes$/i.test(c.name)),
          ),
        descFirst: true,
        cell: (x) => {
          const p = candPct(
            x.r,
            x.r.cands.find((c) => /^yes$/i.test(c.name)),
          );
          return p == null ? (
            <span className="oyb-muted">—</span>
          ) : (
            raceLink(x, fmtPct(p))
          );
        },
      },
      {
        key: "yesv",
        label: "Yes votes",
        sort: (x) => x.r.measure?.yes ?? null,
        descFirst: true,
        cell: (x) =>
          x.r.measure?.yes == null ? (
            <span className="oyb-muted">—</span>
          ) : (
            raceLink(x, fmtInt(x.r.measure.yes))
          ),
      },
      {
        key: "nov",
        label: "No votes",
        sort: (x) => x.r.measure?.no ?? null,
        descFirst: true,
        cell: (x) =>
          x.r.measure?.no == null ? (
            <span className="oyb-muted">—</span>
          ) : (
            raceLink(x, fmtInt(x.r.measure.no))
          ),
      },
    );
  } else {
    cols.push(
      {
        key: "winner",
        label: "Winner",
        align: "left",
        sort: (x) => x.o.winner?.name ?? null,
        cell: (x) =>
          isMeasure(x.r) ? (
            raceLink(
              x,
              x.r.measure?.passed == null
                ? "Result unknown"
                : x.r.measure.passed
                  ? "Passed"
                  : "Failed",
            )
          ) : (
            <WinnerCell r={x.r} o={x.o} />
          ),
      },
      {
        key: "share",
        label: "Share",
        sort: (x) => candPct(x.r, x.o.winner),
        descFirst: true,
        cell: (x) => {
          const p = candPct(x.r, x.o.winner);
          return p == null ? (
            <span className="oyb-muted">—</span>
          ) : (
            raceLink(x, fmtPct(p), `${fmtPct(p)}, open the contest`)
          );
        },
      },
    );
    if (anyRunnerUp)
      cols.push({
        key: "runner",
        label: "Runner-up",
        align: "left",
        sort: (x) => x.o.runnerUp?.name ?? null,
        cell: (x) =>
          x.o.runnerUp && !isMeasure(x.r) ? (
            <span className="oyb-cand">
              <CandName c={x.o.runnerUp} race={x.r} />{" "}
              <PartyTag party={x.o.runnerUp.party} to={partyCtx(x.r)} />
            </span>
          ) : (
            <span className="oyb-muted">—</span>
          ),
      });
    cols.push({
      key: "margin",
      label: "Margin",
      sort: (x) => (isMeasure(x.r) ? null : marginSort(x.o)),
      cell: (x) => {
        const t = marginText(x.r, x.o);
        return t === "—" ? (
          <span className="oyb-muted">—</span>
        ) : (
          raceLink(x, t)
        );
      },
    });
  }
  cols.push({
    key: "votes",
    label: "Votes",
    name: "Total votes",
    sort: (x) => x.r.total,
    descFirst: true,
    cell: (x) =>
      x.r.total == null ? (
        <span className="oyb-muted">—</span>
      ) : (
        raceLink(x, fmtInt(x.r.total))
      ),
  });
  if (anyFlip)
    cols.push({
      key: "flip",
      label: "Flip",
      name: "Party flip",
      align: "left",
      sort: (x) => (x.flip ? 1 : null),
      descFirst: true,
      cell: (x) =>
        x.flip ? (
          <FlipBadge
            from={x.flip.from}
            to={x.flip.to}
            prevRaceId={x.flip.prevId}
          />
        ) : null,
    });
  const ORDER = [
    "year",
    "state",
    "contest",
    "winner",
    "margin",
    "share",
    "runner",
    "result",
    "yes",
    "yesv",
    "nov",
    "votes",
    "flip",
  ];
  cols.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  return (
    <SortTable
      rows={rows}
      cols={cols}
      rowKey={(x) => x.r.id}
      caption={caption}
      sort={sort}
      onSort={onSort}
      tall={rows.length > 25}
      empty={empty ?? "No contests match."}
      rowClass={(x) =>
        x.r.stage === "primary" ? "oyb-row-primary" : undefined
      }
    />
  );
}
