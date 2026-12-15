"use client";

import { useEffect, useRef, useState } from "react";
import { FitText } from "@/components/FitText";
import { TeamLogo } from "@/components/ui";
import { formatSpread } from "@/lib/format";
import { useScrollLock } from "@/lib/useScrollLock";
import type { PmTeamLog } from "@/lib/picksmasTeamLog";
import { picksmasTeamLog } from "@/app/p/[slug]/picksmas/actions";

// A team's card on Picksmas' Spread & Total page: its record against the spread and over/under
// in its last 10 games, then each game with the line, the score and how it graded.

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" });
};
const tone = (r: string | null, good: string) => (r === null ? "text-faint" : r === "P" ? "text-muted" : r === good ? "text-win" : "text-loss");

export function PmTeamCard({ slug, team, onClose }: { slug: string; team: { id: string; name: string; abbr: string; logo: string | null }; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useScrollLock();
  const [log, setLog] = useState<PmTeamLog | null | undefined>(undefined);
  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    picksmasTeamLog(slug, team.id)
      .then((r) => live && setLog(r))
      .catch(() => live && setLog(null));
    return () => {
      live = false;
    };
  }, [slug, team.id]);

  const priced = log?.games.filter((g) => g.spread !== null || g.total !== null).length ?? 0;
  return (
    <dialog
      ref={dialog}
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border-2 border-accent bg-bg p-0 text-ink shadow-xl backdrop:bg-black/50"
      aria-label={`${team.name}: recent results`}
    >
      <div className="max-h-[min(85vh,calc(100dvh-2rem))] overflow-y-auto overscroll-contain p-5">
        <div className="flex items-center gap-3">
          <TeamLogo src={team.logo} abbr={team.abbr} className="size-10" />
          <div className="min-w-0 flex-1">
            <FitText min={12} className="block text-lg font-bold">{team.name}</FitText>
            <p className="text-xs text-muted">Last {log?.games.length || 10} games</p>
          </div>
          <button type="button" onClick={() => dialog.current?.close()} className="-mr-1.5 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-xl text-muted hover:bg-surface" aria-label="Close">
            ×
          </button>
        </div>

        {log === undefined ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : !log || !log.games.length ? (
          <p className="mt-4 border-y border-line py-3 text-sm text-muted">ESPN has no recent games for this team.</p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-3 gap-3 border-y border-line py-3 text-center">
              <div>
                <div className="text-2xl font-extrabold tabular-nums">{log.su.w}–{log.su.l}</div>
                <div className="text-[11px] text-muted">Record</div>
              </div>
              <div>
                <div className="text-2xl font-extrabold tabular-nums">{log.ats.w}–{log.ats.l}{log.ats.p ? `–${log.ats.p}` : ""}</div>
                <div className="text-[11px] text-muted">Against the spread</div>
              </div>
              <div>
                <div className="text-2xl font-extrabold tabular-nums">{log.ou.o}–{log.ou.u}{log.ou.p ? `–${log.ou.p}` : ""}</div>
                <div className="text-[11px] text-muted">Over–under</div>
              </div>
            </div>
            <table className="mt-3 w-full table-fixed border-y border-line text-xs sm:text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="w-11 py-2 font-medium">Date</th>
                  <th className="w-16 py-2 font-medium">Opp</th>
                  <th className="py-2 font-medium">Score</th>
                  <th className="w-[4.5rem] py-2 text-right font-medium">Spread</th>
                  <th className="w-[4.5rem] py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {log.games.map((g, i) => (
                  <tr key={i}>
                    <td className="py-1.5 tabular-nums text-muted">{day(g.date)}</td>
                    <td className="py-1.5 whitespace-nowrap">{g.home ? "vs" : "@"} {g.opp}</td>
                    <td className="py-1.5 tabular-nums whitespace-nowrap">
                      <span className={g.us > g.them ? "font-semibold text-win" : "text-loss"}>{g.us > g.them ? "W" : "L"}</span> {g.us}–{g.them}
                    </td>
                    <td className="py-1.5 text-right tabular-nums whitespace-nowrap">
                      {g.spread === null ? <span className="text-faint">—</span> : <>{formatSpread(g.spread)} <span className={`font-semibold ${tone(g.ats, "W")}`}>{g.ats}</span></>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums whitespace-nowrap">
                      {g.total === null ? <span className="text-faint">—</span> : <>{g.total} <span className={`font-semibold ${g.ou === "P" ? "text-muted" : "text-ink"}`}>{g.ou}</span></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1.5 text-[11px] text-muted">
              Lines from ESPN&apos;s odds.{priced < log.games.length ? ` ${log.games.length - priced} game${log.games.length - priced === 1 ? " has" : "s have"} no line and ${log.games.length - priced === 1 ? "isn't" : "aren't"} counted.` : ""}
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
