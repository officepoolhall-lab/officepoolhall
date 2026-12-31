"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/ActionForm";
import { requirePoolCommissioner } from "@/lib/pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailOf, finalizePool, nextSeasonSettings, poolResult, reopenPool, type PoolRow } from "@/lib/seasonEnd";
import { canEmail, sendEmail } from "@/lib/mail";
import type { Json } from "@/lib/database.types";
import { poolFormat } from "@/lib/formats";
import { isSiteOwner } from "@/lib/siteOwner";

// End of season on Commissioner → Settings: finalize now, reopen, and "Run it back" (next
// season's pool with the same rules, and everyone invited back).

const asPool = (p: unknown) => p as PoolRow & { status?: string };

function refresh(slug: string) {
  revalidatePath(`/p/${slug}`, "layout");
  revalidatePath("/pools");
}

/** Save today's standings as final and make the pool read-only, without waiting for the daily job. */
export async function finalizeNow(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const pool = asPool(ctx.pool);
  if (pool.status === "final") return { error: "This pool is already final." };
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  let snapshot;
  try {
    ({ snapshot } = await poolResult(pool));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't read the standings. Try again in a moment." };
  }
  const r = await finalizePool(pool, snapshot, ctx.user.id);
  if (!r.ok) return { error: "Couldn't finalize the pool. Try again in a moment." };
  refresh(slug);
  return { ok: "The pool is final, and its standings are saved." };
}

/** Open a final pool for changes again. It stays open until finalized by hand. */
export async function reopen(slug: string, _: ActionState): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const pool = asPool(ctx.pool);
  if (pool.status !== "final") return { error: "This pool isn't final." };
  const r = await reopenPool(pool, ctx.user.id);
  if (!r.ok) return { error: "Couldn't reopen the pool. Try again in a moment." };
  refresh(slug);
  return { ok: "Reopened. Make your fixes, then finalize it again here." };
}

/**
 * Run it back: a new pool for next season with this one's rules, linked to it, and an email
 * to last season's players with the new pool's invite link (the commissioner can turn that off).
 * Picks, results and squares don't carry over. Starting a pool still needs an approved
 * commissioner account (create_pool checks).
 */
export async function runItBack(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const pool = asPool(ctx.pool);
  const name = String(form.get("name") ?? "").trim();
  const newSlug = String(form.get("slug") ?? "").trim().toLowerCase();
  const invite = form.get("invite") === "on";
  if (!name) return { error: "Give the new pool a name." };
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(newSlug)) return { error: "The URL name can only use lowercase letters, numbers, and dashes." };

  if (poolFormat(pool.settings) === "picksmas" && !isSiteOwner(ctx.user.email)) return { error: "Picksmas pools aren't open to everyone yet." };
  const db = createAdminClient();
  const { data: already } = await db.from("pools").select("slug").eq("previous_pool_id", pool.id).maybeSingle();
  if (already) return { error: `Next season's pool already exists: /p/${already.slug}` };

  const season = pool.season + 1;
  const { data: newId, error } = await ctx.supabase.rpc("create_pool", {
    p_name: name,
    p_slug: newSlug,
    p_sport: pool.sport,
    p_season: season,
    p_entry_fee: Number(pool.entry_fee),
    p_settings: nextSeasonSettings(pool.settings) as Json,
  });
  if (error || !newId) return { error: error?.code === "23505" ? "That URL name is taken; try another." : (error?.message ?? "Couldn't start the pool.") };
  await db.from("pools").update({ previous_pool_id: pool.id }).eq("id", newId);
  await db.from("audit_log").insert({ pool_id: newId, actor_id: ctx.user.id, action: "pool_run_it_back", detail: { from: pool.slug } as never });

  // Golf: a One-and-Done gets next season's tournaments; a majors pool next year's majors, when
  // their ESPN ids are known (as a new pool does). A single-tournament pool starts empty.
  if (pool.sport === "pga") {
    const { golfFormat } = await import("@/lib/golf");
    if (golfFormat(pool) === "season") {
      const { seasonEventRows } = await import("@/lib/golfSeasons");
      const rows = seasonEventRows(season);
      if (rows.length) await db.rpc("ingest_golf_events", { p_pool_id: newId, p_events: rows as unknown as Json });
    } else {
      const { MAJORS, MAJOR_ESPN_IDS } = await import("@/lib/golfMajors");
      const scope = ((pool.settings as Record<string, any> | null)?.majors?.scope ?? "all") as string; // eslint-disable-line @typescript-eslint/no-explicit-any
      const ids = MAJOR_ESPN_IDS[season];
      const majors = scope === "all" ? MAJORS : MAJORS.filter((m) => m.id === scope);
      if (ids && scope !== "event") {
        for (const m of majors) await ctx.supabase.rpc("golf_admin_add_major", { p_pool_id: newId, p_major: m.id, p_espn_id: ids[m.id], p_name: m.name });
      }
    }
  }
  if (pool.sport === "nfl") {
    const { syncNflSeason } = await import("@/lib/nflSchedule");
    after(() => syncNflSeason(season).then(() => undefined));
  }

  if (invite) {
    const { data: link } = await db.from("invites").select("token").eq("pool_id", newId).eq("guest", false).limit(1).maybeSingle();
    const { data: members } = await db.from("pool_members").select("user_id").eq("pool_id", pool.id).neq("user_id", ctx.user.id);
    const replyTo = ctx.user.email ?? null;
    const commissioner = (await db.from("profiles").select("display_name").eq("id", ctx.user.id).maybeSingle()).data?.display_name ?? "Your commissioner";
    const url = `${process.env.NEXT_PUBLIC_APP_URL ?? "https://www.officepoolhall.com"}/join/${link?.token ?? ""}`;
    const ids = (members ?? []).map((m) => m.user_id);
    // After the page answers: one email per player, at a gentle pace for the email service.
    if (link?.token && ids.length) {
      after(async () => {
        for (const id of ids) {
          const to = await emailOf(id);
          if (!canEmail(to)) continue;
          await sendEmail({
            to,
            replyTo,
            subject: `You're invited back: ${name}`,
            text: [
              `${commissioner} is running it back. ${name} is open for the ${season} season, with the same rules as ${pool.name}.`,
              "",
              `Join here: ${url}`,
              "",
              "Reply to this email to reach the commissioner.",
            ].join("\n"),
          });
          await new Promise((r) => setTimeout(r, 600));
        }
      });
    }
  }

  revalidatePath("/pools");
  redirect(pool.sport === "pga" ? `/p/${newSlug}/golf/admin/tournaments` : `/p/${newSlug}/admin/roster`);
}
