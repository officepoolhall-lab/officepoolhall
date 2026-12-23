import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyCreator } from "@/lib/notify";
import { FINALIZE_AFTER_DAYS, championLine, finalizePool, isDemoPool, poolResult, type PoolRow } from "@/lib/seasonEnd";

export const maxDuration = 300;

/**
 * Vercel Cron, each morning: the end of each contest. For every active pool (not demo pools, not
 * one the commissioner reopened) it asks whether the season is over, by the same test the pool's
 * pages use for medals. The first morning it is, the pool is marked complete; three days later
 * (time for stat corrections and the commissioner's last fixes) the final standings are saved on
 * the pool, it goes read-only, and the commissioner gets an email. If a season stops looking
 * complete in between (a result reopened), the wait starts over.
 *
 * officepoolhall@gmail.com gets a summary when a pool goes final or a pool can't be checked.
 * Needs CRON_SECRET, like the other ops routes.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = createAdminClient();
  const { data, error } = await db
    .from("pools")
    .select("id, name, slug, sport, season, commissioner_id, entry_fee, settings, created_at, complete_since")
    .eq("status", "active")
    .eq("auto_finalize", true)
    // Hidden pools (the homepage previews' pool) are left as they are.
    .eq("hidden", false)
    .order("created_at");
  if (error) {
    await notifyCreator("Office Pool Hall: finalize job failed to run", `Reading the pools failed:\n\n${error.message}`);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  const started = Date.now();
  const finalized: string[] = [];
  const waiting: string[] = [];
  const failed: string[] = [];
  let checked = 0;
  for (const p of (data ?? []) as (PoolRow & { complete_since: string | null })[]) {
    if (isDemoPool(p)) continue;
    // Leave room to answer before Vercel stops the function; the rest wait for tomorrow.
    if (Date.now() - started > 240_000) break;
    checked++;
    try {
      const { complete, snapshot } = await poolResult(p);
      if (!complete) {
        if (p.complete_since) await db.from("pools").update({ complete_since: null }).eq("id", p.id);
        continue;
      }
      if (!p.complete_since) {
        await db.from("pools").update({ complete_since: new Date().toISOString() }).eq("id", p.id);
        waiting.push(`${p.name} (${p.slug}): season over; final in ${FINALIZE_AFTER_DAYS} days`);
        continue;
      }
      if (Date.now() - Date.parse(p.complete_since) < FINALIZE_AFTER_DAYS * 86_400_000) continue;
      const r = await finalizePool(p, snapshot, null);
      if (r.ok) finalized.push(`${p.name} (${p.slug})${championLine(snapshot) ? `: ${championLine(snapshot)}` : ""}`);
      else failed.push(`${p.name} (${p.slug}): ${r.message}`);
    } catch (e) {
      failed.push(`${p.name} (${p.slug}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  let emailed = false;
  if (finalized.length || failed.length || waiting.length) {
    emailed = await notifyCreator(
      `Office Pool Hall: ${finalized.length} pool${finalized.length === 1 ? "" : "s"} final${failed.length ? `, ${failed.length} couldn't be checked` : ""}`,
      [
        finalized.length ? `Final today:\n${finalized.map((x) => `  ${x}`).join("\n")}` : null,
        waiting.length ? `Season over, waiting ${FINALIZE_AFTER_DAYS} days:\n${waiting.map((x) => `  ${x}`).join("\n")}` : null,
        failed.length ? `Couldn't check (tried again tomorrow):\n${failed.map((x) => `  ${x}`).join("\n")}` : null,
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
  }
  return NextResponse.json({ ok: true, checked, finalized: finalized.length, waiting: waiting.length, failed: failed.length, emailed });
}
