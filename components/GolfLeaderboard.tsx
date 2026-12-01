"use client";

import { Fragment, useState } from "react";
import { AxisLockScroll } from "./AxisLockScroll";
import { GolfScorecard } from "./GolfScorecard";

export type LeaderRow = {
  id: string;
  name: string;
  country: string | null;
  /** The country's flag image, when known. */
  flag: string | null;
  /** "1", "T7"; "MC"/"WD" for a golfer out of the event; "" before it starts. */
  pos: string;
  toPar: string | null;
  /** "F", "14" (holes played), or a tee time label ("Thu 7:40 AM") for a golfer yet to start the round. */
  thru: string | null;
  rounds: (number | null)[];
  /** Score to par for the round being played, for a golfer part-way through it ("-2"); else null. */
  today: string | null;
  earnings: number;
  /** An amateur: "(a)" follows the name, and no prize money is projected. */
  amateur?: boolean;
  /** While under way: prize money projected from the golfer's current place and the purse. */
  projected?: number | null;
  /** How many entries picked this golfer (only counted once picks are visible). */
  pickedBy: number;
  /** Share of the pool's entries with this golfer (0-100), once the event is under way. */
  own?: number | null;
  mine: boolean;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const toParText = (t: string | null) => (t ? t.replace(/^-/, "−") : "");

/**
 * A tournament's leaderboard: place, golfer, score to par, holes played, each round and the
 * total (prize money once final). Golfers picked in the pool are marked, the viewer's own pick
 * outlined. Missed cuts sit below a cut line. Selecting a golfer opens their scorecard.
 */
export function GolfLeaderboard({
  rows,
  round,
  state,
  tournamentId,
  eventName,
  projectedCut = null,
}: {
  /** Before the cut: its projected score, and the row it falls after. */
  projectedCut?: { score: string; after: number } | null;
  rows: LeaderRow[];
  /** The round being played, while live. */
  round?: number | null;
  state: "scheduled" | "live" | "final";
  /** ESPN's tournament, for scorecards; null when there's none to read. */
  tournamentId: string | null;
  eventName: string;
}) {
  const [open, setOpen] = useState<LeaderRow | null>(null);
  const started = state !== "scheduled";
  const cutAt = rows.findIndex((r) => /^(MC|CUT)$/.test(r.pos));
  const hasProjection = rows.some((r) => (r.projected ?? 0) > 0);
  // Each header cell is pinned itself (not the <thead>, which mobile Safari doesn't pin
  // reliably), with a solid page-colored band above it so no row ever shows over or through
  // it at the top of the box, and its bottom rule drawn as a shadow so it stays with it.
  const th = "sticky top-0 lg:top-[calc(3rem+3px+env(safe-area-inset-top))] z-20 bg-bg py-2 text-[11px] font-medium text-muted shadow-[0_-8px_0_var(--bg),inset_0_-1px_0_var(--line)]";

  return (
    <div className="flex min-h-0 flex-1 gap-6 2xl:gap-8">
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Its own scroll box filling the screen (as on the League Grid): the column labels stay
          pinned at its top, so they never slide under the app's header. */}
      <AxisLockScroll className="relative -mx-4 min-h-0 flex-1 overflow-auto overscroll-contain isolate sm:mx-0 lg:flex-none lg:overflow-visible">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-left">
              <th className={`${th} w-12 pl-4 pr-1 sm:pl-2`}>{started ? "Pos" : ""}</th>
              <th className={`${th} px-2`}>Golfer</th>
              <th className={`${th} w-14 px-1 text-center leading-tight`} title="Share of the pool's entries with each golfer">Own</th>
              {started ? (
                <>
                  <th className={`${th} w-14 px-1 text-right 2xl:w-20`}>To Par</th>
                  <th className={`${th} w-16 px-1 text-right 2xl:w-20`}>{state === "final" ? "" : "Thru"}</th>
                  {[1, 2, 3, 4].map((n) => (
                    <th key={n} className={`${th} hidden w-10 px-1 text-right sm:table-cell 2xl:w-14`}>
                      R{n}
                    </th>
                  ))}
                  {state === "final" && <th className={`${th} hidden w-28 pl-2 pr-4 text-right md:table-cell md:pr-0`}>Earnings</th>}
                  {state === "live" && hasProjection && (
                    <th className={`${th} hidden w-28 pl-2 pr-4 text-right md:table-cell md:pr-0`} title="Projected from current standings and the purse">
                      Proj. Earnings
                    </th>
                  )}
                </>
              ) : (
                <th className={`${th} w-32 pl-2 pr-4 text-right sm:pr-0`}>Tee Time</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <Fragment key={r.id}>
                {i === cutAt && (
                  <tr>
                    <td colSpan={12} className="border-b border-line bg-surface px-4 py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted sm:px-0">
                      Missed the Cut
                    </td>
                  </tr>
                )}
                {projectedCut && i === projectedCut.after + 1 && (
                  <tr>
                    <td colSpan={12} className="border-b border-accent bg-[color-mix(in_srgb,var(--accent)_10%,var(--bg))] px-4 py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-accent sm:px-0">
                      Projected Cut {projectedCut.score.replace(/^-/, "−")}
                    </td>
                  </tr>
                )}
                <tr
                  onClick={() => started && tournamentId && setOpen(r)}
                  className={`${started && tournamentId ? "cursor-pointer hover:bg-surface" : ""} ${r.mine ? "[&>td]:bg-[color-mix(in_srgb,var(--accent)_18%,var(--bg))] hover:[&>td]:bg-[color-mix(in_srgb,var(--accent)_24%,var(--bg))]" : ""}`}
                >
                  <td className={`border-b border-line py-2 pl-4 pr-1 tabular-nums text-muted sm:pl-2 ${r.mine ? "shadow-[inset_3px_0_0_var(--accent)]" : ""}`}>{r.pos}</td>
                  <td className="border-b border-line px-2 py-2">
                    <div className="flex flex-wrap items-baseline gap-x-1.5">
                      {started && tournamentId ? (
                        <button type="button" className={`text-left font-medium -mx-1.5 -my-0.5 rounded-md px-1.5 py-0.5 transition hover:bg-hover ${r.mine ? "text-accent" : ""}`} onClick={(e) => (e.stopPropagation(), setOpen(r))}>
                          {r.name}
                        </button>
                      ) : (
                        <span className={`font-medium ${r.mine ? "text-accent" : ""}`}>{r.name}</span>
                      )}
                      {r.flag && (
                        // eslint-disable-next-line @next/next/no-img-element -- ESPN's flag image, as with team logos
                        <img
                          src={r.flag}
                          alt={r.country ?? ""}
                          title={r.country ?? undefined}
                          loading="lazy"
                          className="h-3 w-4 shrink-0 self-center rounded-[2px] object-cover"
                          onError={(e) => (e.currentTarget.style.display = "none")}
                        />
                      )}
                    </div>
                  </td>
                  {/* How many entries in the pool picked this golfer (yours highlighted). */}
                  <td className="border-b border-line px-1 py-2 text-center">
                    {r.pickedBy > 0 && (
                      <span
                        className={`inline-grid min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${r.mine ? "bg-accent text-bg" : "bg-surface text-ink"}`}
                        title={`${r.pickedBy} ${r.pickedBy === 1 ? "entry" : "entries"} in the pool picked ${r.name}${r.mine ? ", including you" : ""}`}
                      >
                        {r.own != null ? `${r.own}%` : r.pickedBy}
                      </span>
                    )}
                  </td>
                  {started ? (
                    <>
                      <td className={`border-b border-line px-1 py-2 text-right font-semibold tabular-nums ${r.toPar?.startsWith("-") ? "text-loss" : ""}`}>{toParText(r.toPar)}</td>
                      <td className="whitespace-nowrap border-b border-line px-1 py-2 text-right text-xs tabular-nums text-muted">{state === "final" ? "" : r.thru}</td>
                      {[0, 1, 2, 3].map((n) => {
                        // The round being played shows the score to par so far for a golfer on the course.
                        const live = r.today !== null && round === n + 1 && r.rounds[n] === null;
                        return (
                          <td
                            key={n}
                            className={`hidden border-b border-line px-1 py-2 text-right tabular-nums sm:table-cell ${
                              live ? `font-semibold ${r.today!.startsWith("-") ? "text-loss" : "text-ink"}` : "text-muted"
                            }`}
                          >
                            {live ? r.today!.replace(/^-/, "−") : (r.rounds[n] ?? "")}
                          </td>
                        );
                      })}
                      {state === "final" && (
                        <td className={`hidden border-b border-line py-2 pl-2 pr-4 text-right tabular-nums md:table-cell md:pr-0 ${r.earnings > 0 ? "" : "text-muted"}`}>{r.earnings > 0 ? money(r.earnings) : "–"}</td>
                      )}
                      {state === "live" && hasProjection && (
                        <td className={`hidden border-b border-line py-2 pl-2 pr-4 text-right tabular-nums text-muted md:table-cell md:pr-0`}>{r.projected ? money(r.projected) : "–"}</td>
                      )}
                    </>
                  ) : (
                    <td className="border-b border-line py-2 pl-2 pr-4 text-right text-xs tabular-nums text-muted sm:pr-0">{r.thru ?? "TBA"}</td>
                  )}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </AxisLockScroll>
      {started && (
        <p className="mt-1.5 shrink-0 text-[11px] text-muted">
          Select a Golfer to See Their Scorecard
          {state === "live" && hasProjection && " · Projected earnings are based on current standings and the purse (ties split), until prize money is posted"}
        </p>
      )}
    </div>
    {open && tournamentId && <GolfScorecard key={open.id} tournamentId={tournamentId} eventName={eventName} golfer={open} live={state === "live"} onClose={() => setOpen(null)} />}
    </div>
  );
}
