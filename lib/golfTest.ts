import "server-only";
import { createAdminClient } from "./supabase/admin";
import { golfFormat } from "./golf";
import { majorsSettings } from "./golfMajors";
import { testMembers } from "./pfTest";

// Site owner only (golf Commissioner → Roster): made-up entries for rehearsing a golf pool, on the
// same test accounts as Playoff Fantasy's (lib/pfTest.ts removes them all). One-and-Done: a pick
// for every tournament whose field ESPN has posted, each golfer once. Majors: a full lineup for
// every tournament whose field the commissioner has built.

/* eslint-disable @typescript-eslint/no-explicit-any -- golf tables aren't all in the generated types */
type Db = { from: (t: string) => any };
const admin = () => createAdminClient() as unknown as Db;
/* eslint-enable @typescript-eslint/no-explicit-any */

const NAMES = [
  "Birdie Bill", "Eagle Eve", "Bogey Bob", "Par Patty", "Fairway Fred", "Greenside Gwen",
  "Sand Trap Sal", "Mulligan Mike", "Albatross Ann", "Chip Shot Chuck", "Dogleg Dana", "Tee Time Tom",
];

const pickOne = <T,>(list: T[]): T | undefined => list[Math.floor(Math.random() * list.length)];
const shuffle = <T,>(list: T[]) => [...list].sort(() => Math.random() - 0.5);

export async function seedGolfTestEntries(pool: { id: string; settings: unknown }): Promise<{ members: number; picks: number; error?: string }> {
  const db = admin();
  const { data: events } = await db.from("golf_events").select("id, name, status, sort_order").eq("pool_id", pool.id).neq("status", "canceled").order("sort_order");
  if (!events?.length) return { members: 0, picks: 0, error: "The pool has no tournaments yet." };

  if (golfFormat(pool) === "season") {
    // Each tournament's field, as ESPN lists it (best finishers first once it's played).
    const fields = new Map<string, { id: string; name: string }[]>();
    for (const e of events as { id: string }[]) {
      const { data } = await db.from("golf_results").select("espn_golfer_id, golfer_name, pos").eq("event_id", e.id).limit(400);
      const rows = ((data ?? []) as { espn_golfer_id: string; golfer_name: string }[]).map((r) => ({ id: r.espn_golfer_id, name: r.golfer_name }));
      if (rows.length) fields.set(e.id, rows);
    }
    if (!fields.size) return { members: 0, picks: 0, error: "ESPN hasn't posted any tournament's field yet (it's read every 10 minutes from the week before)." };
    let picks = 0;
    const members = await testMembers(pool.id, NAMES, "golfer");
    for (const [userId] of members) {
      const used = new Set<string>();
      for (const e of events as { id: string }[]) {
        const field = fields.get(e.id);
        if (!field) continue;
        // Mostly from the top half of the field, like real picks; now and then anyone.
        const top = field.slice(0, Math.max(10, Math.floor(field.length / 2)));
        const g = pickOne((Math.random() < 0.8 ? top : field).filter((x) => !used.has(x.id)));
        if (!g) continue;
        used.add(g.id);
        const { error } = await db
          .from("golf_picks")
          .upsert({ pool_id: pool.id, user_id: userId, event_id: e.id, espn_golfer_id: g.id, golfer_name: g.name }, { onConflict: "pool_id,user_id,event_id" });
        if (error) return { members: members.length, picks, error: error.message };
        picks++;
      }
    }
    return { members: members.length, picks };
  }

  // Majors: a legal lineup from each built field.
  const s = majorsSettings(pool.settings);
  let picks = 0;
  let built = 0;
  const members = await testMembers(pool.id, NAMES, "golfer");
  for (const e of events as { id: string }[]) {
    const { data } = await db.from("golf_field").select("espn_golfer_id, golfer_name, tier, salary").eq("event_id", e.id).limit(400);
    const field = (data ?? []) as { espn_golfer_id: string; golfer_name: string; tier: number | null; salary: number | null }[];
    if (!field.length) continue;
    built++;
    for (const [userId] of members) {
      let lineup: typeof field = [];
      if (s.contest === "tiers") {
        s.tiers.picks.forEach((n, i) => lineup.push(...shuffle(field.filter((g) => g.tier === i + 1)).slice(0, n)));
      } else {
        // Random rosters under the cap: the first of a few hundred tries that fits.
        for (let t = 0; t < 300 && !lineup.length; t++) {
          const tryOne = shuffle(field.filter((g) => g.salary !== null)).slice(0, s.salary.roster);
          if (tryOne.length === s.salary.roster && tryOne.reduce((a, g) => a + (g.salary ?? 0), 0) <= s.salary.budget) lineup = tryOne;
        }
        if (!lineup.length) return { members: members.length, picks, error: "Couldn't fit a roster under the salary cap." };
      }
      await db.from("golf_lineups").delete().eq("event_id", e.id).eq("user_id", userId);
      const { error } = await db
        .from("golf_lineups")
        .insert(lineup.map((g) => ({ pool_id: pool.id, user_id: userId, event_id: e.id, espn_golfer_id: g.espn_golfer_id, golfer_name: g.golfer_name, tier: g.tier, salary: g.salary })));
      if (error) return { members: members.length, picks, error: error.message };
      picks += lineup.length;
    }
  }
  if (!built) return { members: members.length, picks: 0, error: "Build a tournament's field first (Commissioner → Field), then add test entries." };
  return { members: members.length, picks };
}
