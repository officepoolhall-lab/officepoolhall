import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SettingsSection } from "@/components/SettingsUI";
import { CheckIcon } from "@/components/ui";
import { poolFormat } from "@/lib/formats";
import { contestLabel, isSingleContest, picksmasSettings, poolContests } from "@/lib/picksmas";
import { dkMeta, isDkContest } from "@/lib/picksmasDk";
import { getPicksmas } from "@/lib/picksmasData";
import { requireCommissioner } from "@/lib/pool";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Progress" };

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Commissioner → Progress (Picksmas): who still has picks to make. Counts only: how many of each
 * contest's picks or lineup spots every entry has filled, never which ones (others' picks stay
 * hidden until their games start, even from the commissioner).
 */
export default async function PicksmasProgressPage({ params }: PageProps<"/p/[slug]/admin/progress">) {
  const { slug } = await params;
  const ctx = await requireCommissioner(slug);
  if (poolFormat(ctx.pool.settings) !== "picksmas") notFound();
  const d = await getPicksmas(ctx);
  const contests = poolContests(picksmasSettings(ctx.pool.settings));
  const db = createAdminClient() as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  // Read with the server's access, but only counted here: no pick or player leaves this page.
  const [{ data: pickRows }, { data: lineupRows }, { data: entryRows }, { data: dkRows }, { data: accounts }] = await Promise.all([
    db.from("picksmas_picks").select("user_id, kind").eq("pool_id", ctx.pool.id),
    db.from("picksmas_lineups").select("user_id, contest, players").eq("pool_id", ctx.pool.id),
    db.from("picksmas_entries").select("user_id, tiebreak").eq("pool_id", ctx.pool.id),
    db.from("picksmas_dk").select("contest").eq("pool_id", ctx.pool.id).eq("source", "dk"),
    ctx.supabase.rpc("pool_member_accounts", { p_pool_id: ctx.pool.id }),
  ]);
  const n = d.games.length;
  const picked = new Map<string, number>();
  for (const p of (pickRows ?? []) as Row[]) picked.set(`${p.user_id}:${p.kind}`, (picked.get(`${p.user_id}:${p.kind}`) ?? 0) + 1);
  const filled = new Map<string, number>();
  for (const l of (lineupRows ?? []) as Row[]) filled.set(`${l.user_id}:${l.contest}`, ((l.players ?? []) as string[]).filter(Boolean).length);
  const tie = new Map(((entryRows ?? []) as Row[]).map((e) => [e.user_id as string, e.tiebreak !== null && e.tiebreak !== undefined]));
  // A DraftKings contest opens once its file is imported; until then nobody can enter it.
  const imported = new Set(((dkRows ?? []) as Row[]).map((r) => r.contest as string));
  const emailOf = new Map(((accounts ?? []) as { user_id: string; email: string }[]).map((a) => [a.user_id, a.email]));

  // The columns: spread, total, each contest, the tiebreaker. Each: filled of needed (null: not open).
  type Col = { id: string; label: string; need: number | null; of: (userId: string) => number };
  const cols: Col[] = [
    { id: "ats", label: "Spread", need: n || null, of: (u) => picked.get(`${u}:ats`) ?? 0 },
    { id: "ou", label: "Total", need: n || null, of: (u) => picked.get(`${u}:ou`) ?? 0 },
    ...contests.map((c) => ({
      id: c,
      label: contestLabel(c, d.games).replace("Showdown: ", "SD: "),
      need: isSingleContest(c) ? 3 : isDkContest(c) && imported.has(c) ? dkMeta(c)!.slots.length : null,
      of: (u: string) => filled.get(`${u}:${c}`) ?? 0,
    })),
    ...(d.tiebreakGameId ? [{ id: "tie", label: "Tiebreaker", need: 1, of: (u: string) => (tie.get(u) ? 1 : 0) }] : []),
  ];
  const rows = d.entries
    .map((e) => {
      const cells = cols.map((c) => ({ id: c.id, have: c.of(e.userId), need: c.need }));
      const left = cells.filter((c) => c.need !== null && c.have < c.need).length;
      return { ...e, cells, left };
    })
    .sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
  const notDone = rows.filter((r) => r.left > 0);
  const emails = notDone.map((r) => emailOf.get(r.userId)).filter((e): e is string => Boolean(e) && !/\.invalid$/i.test(e!));

  return (
    <div className="space-y-4">
      <SettingsSection
        title="Pick progress"
        description="How much of each contest every entry has filled in. Their picks stay hidden until each game starts, even here. A contest waiting on its DraftKings file shows a dash."
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
          <span>
            <b className="tabular-nums">{rows.length - notDone.length}</b> of <b className="tabular-nums">{rows.length}</b> entries done
          </span>
          {emails.length > 0 && (
            <a href={`mailto:?bcc=${encodeURIComponent(emails.join(","))}&subject=${encodeURIComponent(`${ctx.pool.name}: finish your picks`)}`} className="font-semibold text-accent hover:underline">
              Email the {notDone.length} not done
            </a>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] font-bold tracking-wide text-muted uppercase">
                <th className="sticky left-0 bg-bg px-2 py-1.5 text-left">Entry</th>
                {cols.map((c) => (
                  <th key={c.id} className="px-2 py-1.5 text-center whitespace-nowrap">{c.label}</th>
                ))}
                <th className="px-2 py-1.5 text-right">Left</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId} className="border-b border-line">
                  <td className="sticky left-0 bg-bg px-2 py-1.5 font-medium whitespace-nowrap">{r.name}</td>
                  {r.cells.map((c) => (
                    <td key={c.id} className="px-2 py-1.5 text-center tabular-nums">
                      {c.need === null ? (
                        <span className="text-faint">–</span>
                      ) : c.have >= c.need ? (
                        <CheckIcon className="inline size-4 text-win" />
                      ) : (
                        <span className={c.have ? "font-semibold text-ink" : "text-loss"}>
                          {c.have}/{c.need}
                        </span>
                      )}
                    </td>
                  ))}
                  <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${r.left ? "text-loss" : "text-win"}`}>{r.left ? r.left : "Done"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>
  );
}
