"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { FitText } from "@/components/FitText";
import { TeamLogo } from "@/components/ui";
import { useScrollLock } from "@/lib/useScrollLock";
import type { PmPlayer } from "@/lib/picksmas";
import type { PmPlayerLog } from "@/lib/picksmasLog";
import { picksmasPlayerLog } from "@/app/p/[slug]/picksmas/actions";

// A player's card on the Picksmas lineup builders: this season's averages and average
// DraftKings points, then his latest games with the DraftKings points each one scored.
// Opens over the page; "Add" puts him in the lineup when he can go in.

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" });
};

export function PmPlayerCard({
  slug,
  player,
  sub,
  onClose,
  actions,
}: {
  slug: string;
  player: PmPlayer;
  /** "LAL · SF · $8,400" */
  sub: string;
  onClose: () => void;
  /** Add/Captain buttons, when he can be added. */
  actions?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useScrollLock();
  const [log, setLog] = useState<PmPlayerLog | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    picksmasPlayerLog(slug, player.key, player.position)
      .then((r) => live && setLog(r))
      .catch(() => live && setLog({ season: null, games: [] }));
    return () => {
      live = false;
    };
  }, [slug, player.key, player.position]);
  const dst = player.position === "DST";

  return (
    <dialog
      ref={dialog}
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-xl border-2 border-accent bg-bg p-0 text-ink shadow-xl backdrop:bg-black/50"
      aria-label={`${player.name}: stats`}
    >
      <div className="max-h-[min(85vh,calc(100dvh-2rem))] overflow-y-auto overscroll-contain p-5">
        <div className="flex items-start gap-3">
          {player.headshot ? (
            // eslint-disable-next-line @next/next/no-img-element -- ESPN headshot
            <img src={player.headshot} alt="" width={56} height={56} className={`size-14 shrink-0 bg-surface ${dst ? "object-contain p-1" : "rounded-full object-cover"}`} />
          ) : (
            <TeamLogo abbr={player.teamAbbr} className="size-14" />
          )}
          <div className="min-w-0 flex-1">
            <FitText min={12} className="block text-lg font-bold">{player.name}</FitText>
            <FitText min={10} className="block text-xs text-muted">{sub}{player.status ? ` · ${/reserve|^ir$/i.test(player.status) ? "IR" : player.status}` : ""}</FitText>
          </div>
          <button type="button" onClick={() => dialog.current?.close()} className="-mt-1 -mr-1.5 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-xl text-muted hover:text-ink" aria-label="Close">
            ×
          </button>
        </div>

        {dst ? (
          <p className="mt-4 border-y border-line py-3 text-sm text-muted">
            Team defenses have no game log. Season average: <span className="font-semibold text-ink">{player.fppg != null ? `${fmt(player.fppg)} fantasy points a game` : "not available"}</span> (sacks, takeaways, defensive scores, about 1 point for points allowed).
          </p>
        ) : !log ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : !log.season ? (
          <p className="mt-4 border-y border-line py-3 text-sm text-muted">ESPN has no games for him this season.</p>
        ) : (
          <>
            <section className="mt-4">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">This season</h3>
              <div className="mt-2 grid grid-cols-3 gap-3 border-y border-line py-3 text-center">
                <div>
                  <div className="text-2xl font-extrabold tabular-nums">{fmt(log.season.fppg)}</div>
                  <div className="text-[11px] text-muted">Fantasy pts a game</div>
                </div>
                <div>
                  <div className="text-2xl font-extrabold tabular-nums">{log.season.gp}</div>
                  <div className="text-[11px] text-muted">Games</div>
                </div>
                <div>
                  <div className="text-2xl font-extrabold tabular-nums">{fmt(log.season.low)}–{fmt(log.season.high)}</div>
                  <div className="text-[11px] text-muted">Low–high</div>
                </div>
              </div>
              <FitText min={10} className="mt-2 block text-sm text-muted">Per game: {log.season.line}</FitText>
            </section>
            <section className="mt-4">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Recent games</h3>
              <table className="mt-2 w-full table-fixed border-y border-line text-xs sm:text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="w-12 py-2 font-medium">Date</th>
                    <th className="w-16 py-2 font-medium">Opp</th>
                    <th className="py-2 font-medium">Stats</th>
                    <th className="w-12 py-2 text-right font-medium">FPTS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {log.games.map((g, i) => (
                    <tr key={i}>
                      <td className="py-1.5 tabular-nums text-muted">{day(g.date)}</td>
                      <td className="py-1.5">
                        <FitText min={9}>{g.home ? "vs" : "@"} {g.opp}</FitText>
                      </td>
                      <td className="py-1.5">
                        <FitText min={9}>{g.line}</FitText>
                      </td>
                      <td className="py-1.5 text-right font-semibold tabular-nums">{fmt(g.pts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1.5 text-[11px] text-muted">Fantasy points from ESPN&apos;s box scores; bonuses for 300 passing or 100 rushing/receiving yards, double-doubles and triple-doubles included.</p>
            </section>
          </>
        )}

        {actions && <div className="mt-4 flex justify-end gap-2">{actions}</div>}
      </div>
    </dialog>
  );
}
