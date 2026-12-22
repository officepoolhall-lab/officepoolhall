import "server-only";
import { cache } from "react";

// Benched entries (pool_member_bench): still in the pool and on the roster, but out of the
// standings, the Grid and the counts, and they can't pick (a trigger in the database stops that).

type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The pool's benched entries. Empty if none, or before the bench migration is in. */
export const getBenchedIds = cache(async (supabase: Db, poolId: string): Promise<Set<string>> => {
  const { data, error } = await supabase.from("pool_member_bench").select("user_id").eq("pool_id", poolId);
  if (error) return new Set();
  return new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id));
});

/**
 * Names the commissioner gave entries in this pool (pool_members.entry_name), by user: they
 * replace the person's account name in this pool only. Empty before the migration is in.
 */
export const getEntryNames = cache(async (supabase: Db, poolId: string): Promise<Map<string, string>> => {
  const { data, error } = await supabase.from("pool_members").select("user_id, entry_name").eq("pool_id", poolId).not("entry_name", "is", null);
  if (error) return new Map();
  return new Map(
    ((data ?? []) as { user_id: string; entry_name: string | null }[]).filter((r) => r.entry_name?.trim()).map((r) => [r.user_id, r.entry_name!.trim()]),
  );
});

/** An entry's name in this pool: the commissioner's name for it, else the account name. */
export const entryName = (names: Map<string, string>, userId: string, accountName: string) => names.get(userId) ?? accountName;

/** Every entry that's playing (not benched), with names: who Standings, the Grid and the rest list. */
export const getActiveMembers = cache(async (supabase: Db, poolId: string) => {
  const [{ data }, benched, names] = await Promise.all([
    supabase.from("pool_members").select("user_id, profile:profiles!inner ( display_name )").eq("pool_id", poolId),
    getBenchedIds(supabase, poolId),
    getEntryNames(supabase, poolId),
  ]);
  const rows = (data ?? []) as { user_id: string; profile: { display_name: string } }[];
  return {
    data: rows
      .filter((m) => !benched.has(m.user_id))
      .map((m) => ({ ...m, profile: { ...m.profile, display_name: entryName(names, m.user_id, m.profile.display_name) } })),
  };
});
