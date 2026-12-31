"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/ActionForm";
import { requirePoolCommissioner } from "@/lib/pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSiteOwner } from "@/lib/siteOwner";
import { poolFormat } from "@/lib/formats";
import { calcuttaBlock, calcuttaSettings, calcuttaSettingsError, defaultLots, ownersError, PER_WIN_DEFAULT, type CalcuttaSettings } from "@/lib/calcutta";
import { seedOf } from "@/lib/bracket";

// Calcutta commissioner actions: recording the auction (sell, change, unsell), bundles, the
// auction order and the payout rules. Each checks the commissioner; the tables are written with
// the server's key (members and guests can only read them).

/* eslint-disable @typescript-eslint/no-explicit-any -- the Calcutta tables aren't in the generated types yet */
type Db = { from: (t: string) => any };
/* eslint-enable @typescript-eslint/no-explicit-any */
const admin = () => createAdminClient() as unknown as Db;

async function commish(slug: string) {
  const ctx = await requirePoolCommissioner(slug);
  if (poolFormat(ctx.pool.settings) !== "calcutta") throw new Error("This isn't a Calcutta pool.");
  return ctx;
}
const refresh = (slug: string) => revalidatePath(`/p/${slug}`, "layout");

/** The lot, if it's this pool's. */
async function lotOf(poolId: string, lotId: string) {
  const { data } = await admin().from("calcutta_lots").select("id, slots, label, sort_order, price").eq("id", lotId).eq("pool_id", poolId).maybeSingle();
  return data as { id: string; slots: number[]; label: string | null; sort_order: number; price: number | null } | null;
}

/**
 * Record a sale (or change one): the price and the buyer, or several buyers with their shares.
 * Form: price, owner_0..owner_3 (member ids) and share_0..share_3 (percents; one owner is 100%).
 */
export async function sellLot(slug: string, lotId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await commish(slug);
  const lot = await lotOf(ctx.pool.id, lotId);
  if (!lot) return { error: "That lot isn't in this pool." };
  const price = Number(String(form.get("price") ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(price) || price < 0 || price > 1e9) return { error: "Enter the price it sold for." };
  const picked = [0, 1, 2, 3]
    .map((i) => ({ userId: String(form.get(`owner_${i}`) ?? ""), share: Number(form.get(`share_${i}`) ?? "") }))
    .filter((o) => o.userId);
  const owners = picked.length === 1 ? [{ userId: picked[0].userId, share: 100 }] : picked;
  const problem = ownersError(owners);
  if (problem) return { error: problem };
  // Owners have to be in the pool.
  const { data: members } = await ctx.supabase.from("pool_members").select("user_id").eq("pool_id", ctx.pool.id).in("user_id", owners.map((o) => o.userId));
  if ((members ?? []).length !== owners.length) return { error: "Every owner has to join the pool first (Commissioner → Roster has the invite link)." };
  const db = admin();
  const { error } = await db.from("calcutta_lots").update({ price, sold_at: new Date().toISOString() }).eq("id", lot.id);
  if (error) return { error: error.message };
  await db.from("calcutta_owners").delete().eq("lot_id", lot.id);
  const { error: ownErr } = await db.from("calcutta_owners").insert(owners.map((o) => ({ lot_id: lot.id, user_id: o.userId, share: o.share })));
  if (ownErr) return { error: ownErr.message };
  refresh(slug);
  return { ok: lot.price === null ? "Sold." : "Sale changed." };
}

/** Take a sale back: no price, no owners. */
export async function unsellLot(slug: string, lotId: string): Promise<ActionState> {
  const ctx = await commish(slug);
  const lot = await lotOf(ctx.pool.id, lotId);
  if (!lot) return { error: "That lot isn't in this pool." };
  const db = admin();
  await db.from("calcutta_owners").delete().eq("lot_id", lot.id);
  await db.from("calcutta_lots").update({ price: null, sold_at: null }).eq("id", lot.id);
  refresh(slug);
  return { ok: "Back up for sale." };
}

/**
 * Bundle the unsold single spots of some seed lines into one lot: every region, or one.
 * Form: seed_from, seed_to (1–16), region ("all" or 0–3), label (optional).
 */
export async function bundleLots(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await commish(slug);
  const from = Number(form.get("seed_from"));
  const to = Number(form.get("seed_to"));
  const region = String(form.get("region") ?? "all");
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 16 || from > to) return { error: "Choose the seeds, low to high (for example 13 to 16)." };
  const db = admin();
  const { data } = await db.from("calcutta_lots").select("id, slots, sort_order, price").eq("pool_id", ctx.pool.id);
  const lots = (data ?? []) as { id: string; slots: number[]; sort_order: number; price: number | null }[];
  const take = lots.filter(
    (l) => l.price === null && l.slots.length === 1 && seedOf(l.slots[0]) >= from && seedOf(l.slots[0]) <= to && (region === "all" || Math.floor(l.slots[0] / 16) === Number(region)),
  );
  if (take.length < 2) return { error: "A bundle needs at least two unsold teams; those seeds don't have them." };
  const { data: pool } = await ctx.supabase.from("brackets").select("regions").eq("pool_id", ctx.pool.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const regionName = region === "all" ? null : ((pool?.regions as string[] | undefined)?.[Number(region)] ?? null);
  const seeds = from === to ? `${from} seeds` : `${from}–${to} seeds`;
  const label = String(form.get("label") ?? "").trim() || (regionName ? `${regionName} ${seeds}` : `All ${seeds}`);
  const slots = take.flatMap((l) => l.slots).sort((a, b) => a - b);
  const { error } = await db.from("calcutta_lots").insert({ pool_id: ctx.pool.id, slots, label, sort_order: Math.min(...take.map((l) => l.sort_order)) });
  if (error) return { error: error.message };
  await db.from("calcutta_lots").delete().in("id", take.map((l) => l.id));
  refresh(slug);
  return { ok: `Bundled ${take.length} teams: ${label}.` };
}

/** Split an unsold bundle back into single spots. */
export async function unbundleLot(slug: string, lotId: string): Promise<ActionState> {
  const ctx = await commish(slug);
  const lot = await lotOf(ctx.pool.id, lotId);
  if (!lot || lot.slots.length < 2) return { error: "That isn't a bundle." };
  if (lot.price !== null) return { error: "Take the sale back first." };
  const db = admin();
  const { error } = await db.from("calcutta_lots").insert(lot.slots.map((slot) => ({ pool_id: ctx.pool.id, slots: [slot], sort_order: lot.sort_order })));
  if (error) return { error: error.message };
  await db.from("calcutta_lots").delete().eq("id", lot.id);
  refresh(slug);
  return { ok: "Unbundled." };
}

/** The payout rules, the pot add-on and the auction order. */
export async function saveCalcuttaSettings(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await commish(slug);
  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "The pool needs a name." };
  const pct = (k: string) => Number(String(form.get(k) ?? "").replace(/[%\s]/g, ""));
  const s: CalcuttaSettings = {
    ...calcuttaSettings(ctx.pool.settings),
    payout: form.get("payout") === "finish" ? "finish" : "per_win",
    perWin: PER_WIN_DEFAULT.map((d, r) => (form.has(`per_win_${r}`) ? pct(`per_win_${r}`) : d)),
    finish: { champion: pct("champion"), runnerUp: pct("runner_up"), finalFour: pct("final_four"), eliteEight: pct("elite_eight") },
    addOn: Number(String(form.get("add_on") ?? "0").replace(/[$,\s]/g, "")) || 0,
    order: form.get("order") === "seed" || form.get("order") === "random" ? (form.get("order") as "seed" | "random") : "region",
  };
  if ([...s.perWin, ...Object.values(s.finish)].some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return { error: "Each payout is a percent from 0 to 100." };
  if (s.addOn < 0) return { error: "The add-on can't be negative." };
  // The play-in games: the bracket's, else 12 from 2027 (76 teams) and 4 before.
  const { data: b } = await (ctx.supabase as unknown as Db).from("brackets").select("first_four").eq("pool_id", ctx.pool.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const playIn = Array.isArray(b?.first_four) && b.first_four.length ? b.first_four.length : ctx.pool.season >= 2027 ? 12 : 4;
  const problem = calcuttaSettingsError(s, playIn);
  if (problem) return { error: problem };
  const settings = { ...((ctx.pool.settings as Record<string, unknown> | null) ?? {}), calcutta: calcuttaBlock(s) };
  const fee = Number(form.get("entry_fee") || 0);
  const { error } = await ctx.supabase.from("pools").update({ name, entry_fee: Number.isFinite(fee) && fee >= 0 ? fee : 0, settings }).eq("id", ctx.pool.id);
  if (error) return { error: error.message };
  refresh(slug);
  return { ok: "Settings saved." };
}

/** Put the unsold lots back in the pool's auction order (sold ones keep their place). */
export async function reorderLots(slug: string): Promise<ActionState> {
  const ctx = await commish(slug);
  const db = admin();
  const order = calcuttaSettings(ctx.pool.settings).order;
  const rank = new Map(defaultLots(order).map((l) => [l.slots[0], l.sort_order]));
  const { data } = await db.from("calcutta_lots").select("id, slots").eq("pool_id", ctx.pool.id);
  for (const l of (data ?? []) as { id: string; slots: number[] }[]) {
    await db.from("calcutta_lots").update({ sort_order: Math.min(...l.slots.map((s) => rank.get(s) ?? 99)) }).eq("id", l.id);
  }
  refresh(slug);
  return { ok: "Lots re-ordered." };
}

// ---------------------------------------------------------------------------------------------
// Test entries (site owner only)

const TEST_NAMES = ["Bracket Buster Bo", "Cinderella Cindy", "Fast Break Fiona", "Buzzer Beater Ben", "Full Court Flo", "Alley Oop Al", "Bank Shot Bev", "Triple Double Tess"];

/** Site owner: made-up members buy every lot at seed-based prices, a few shared and a couple bundled. */
export async function addCalcuttaTestEntries(slug: string): Promise<ActionState> {
  const ctx = await commish(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can add test entries." };
  const { testMembers } = await import("@/lib/pfTest");
  const members = (await testMembers(ctx.pool.id, TEST_NAMES, "calcutta")).map(([id]) => id);
  if (!members.length) return { error: "Couldn't make the test accounts." };
  const db = admin();
  const { data } = await db.from("calcutta_lots").select("id, slots").eq("pool_id", ctx.pool.id);
  const lots = (data ?? []) as { id: string; slots: number[] }[];
  if (!lots.length) return { error: "No lots yet: they appear once the field is in." };
  const pick = () => members[Math.floor(Math.random() * members.length)];
  for (const l of lots) {
    // Better seeds cost more: about $300 for a 1 seed down to $5 for a 16, give or take.
    const base = l.slots.reduce((a, s) => a + Math.max(5, 320 - seedOf(s) * 20), 0);
    const price = Math.round(base * (0.6 + Math.random() * 0.8));
    const a = pick();
    let owners = [{ user_id: a, share: 100 }];
    if (Math.random() < 0.2) {
      const b = members.find((m) => m !== a)!;
      owners = [{ user_id: a, share: 50 }, { user_id: b, share: 50 }];
    }
    await db.from("calcutta_owners").delete().eq("lot_id", l.id);
    await db.from("calcutta_lots").update({ price, sold_at: new Date().toISOString() }).eq("id", l.id);
    await db.from("calcutta_owners").insert(owners.map((o) => ({ lot_id: l.id, ...o })));
  }
  refresh(slug);
  return { ok: `Added ${members.length} test entries and sold all ${lots.length} lots.` };
}

export async function removeCalcuttaTestEntries(slug: string): Promise<ActionState> {
  const ctx = await commish(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can remove test entries." };
  const { clearPfTestEntries } = await import("@/lib/pfTest");
  const r = await clearPfTestEntries();
  // Lots left with no owner go back up for sale.
  const db = admin();
  const { data } = await db.from("calcutta_lots").select("id, price, calcutta_owners ( user_id )").eq("pool_id", ctx.pool.id);
  const empty = ((data ?? []) as { id: string; price: number | null; calcutta_owners: unknown[] }[]).filter((l) => l.price !== null && !l.calcutta_owners?.length).map((l) => l.id);
  if (empty.length) await db.from("calcutta_lots").update({ price: null, sold_at: null }).in("id", empty);
  refresh(slug);
  return { ok: `Removed ${r.removed} test entries; ${empty.length} lots are back up for sale.` };
}

/** Site owner: load a past year's tournament from ESPN into this pool (for a rehearsal). */
export async function loadPastTournament(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await commish(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can do this." };
  const year = Number(form.get("year"));
  if (!Number.isInteger(year) || year < 2015 || year > 2100) return { error: "Choose a year." };
  const { bracketFromEspn } = await import("@/lib/bracketAuto");
  const r = await bracketFromEspn(createAdminClient(), ctx.pool.id, year);
  refresh(slug);
  return r.ok ? { ok: r.message } : { error: r.message };
}
