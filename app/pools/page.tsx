import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Logo } from "@/components/Logo";
import { PasswordNudge } from "@/components/PasswordNudge";
import { FitText } from "@/components/FitText";
import { ChevronIcon, Empty, LinkButton, PageTitle } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My pools" };

/** The circle beside a pool: which sport. */
const sportBadge = (sport: string) => ({ ncaab: "CBB", ncaaf: "CFB", nfl: "NFL", pga: "PGA" })[sport] ?? sport.toUpperCase();
/** "2026–27" for a season that crosses New Year; golf seasons are one year. */
const seasonLabel = (sport: string, season: number) => (sport === "pga" ? String(season) : `${season}–${String(season + 1).slice(2)}`);

export default async function PoolsPage() {
  const user = await requireUser("/pools");
  const supabase = await createClient();
  const [{ data: memberships }, { data: canCreate }, { data: profile }, { data: managed }, { data: guestOf }] = await Promise.all([
    supabase
      .from("pool_members")
      .select("role, paid, pool:pools!inner ( name, slug, sport, season, entry_fee, status, finalized_at, champions:final_standings->champions )")
      .eq("user_id", user.id)
      // Hidden pools (pools.hidden: kept for the homepage previews, say) stay off the list.
      .eq("pool.hidden", false)
      .order("joined_at", { ascending: false }),
    // Only approved commissioners can start pools (enforced in create_pool too).
    supabase.rpc("can_create_pools"),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    // Entries they help run for someone else (co-manager).
    supabase.rpc("my_comanaged_entries"),
    // Pools they can view as a guest.
    supabase.rpc("my_guest_pools"),
  ]);
  const guestPools = (guestOf ?? []) as { slug: string; name: string; sport: string }[];
  // Pools whose season is over go under Archived Pools, newest first, with their champion.
  const current = (memberships ?? []).filter((m) => m.pool.status !== "final");
  const past = (memberships ?? [])
    .filter((m) => m.pool.status === "final")
    .sort((a, b) => b.pool.season - a.pool.season || String(b.pool.finalized_at).localeCompare(String(a.pool.finalized_at)));
  const coManaged = (managed ?? []) as { slug: string; pool_name: string; sport: string; season: number; owner_name: string }[];

  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl px-4 xl:max-w-6xl 2xl:max-w-7xl py-6">
        <Suspense fallback={null}>
          <PasswordNudge />
        </Suspense>
        <div className="mb-6 flex justify-center sm:justify-start">
          <Logo inline />
        </div>
        {/* The player's name ("First Last"); the email only if no name is set yet. */}
        <PageTitle sub={profile?.display_name?.trim() || user.email}>My pools</PageTitle>
        {current.length || coManaged.length || guestPools.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {current.map((m) => (
              <li key={m.pool.slug}>
                <Link href={`/p/${m.pool.slug}`} className="flex min-h-16 items-center gap-3 py-3 transition hover:opacity-80">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-xs font-medium text-muted">
                    {sportBadge(m.pool.sport)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{m.pool.name}</span>
                    <span className="block text-sm text-muted tabular-nums">
                      {seasonLabel(m.pool.sport, m.pool.season)}
                      {m.role === "commissioner" && " · Commissioner"}
                      {!m.paid && Number(m.pool.entry_fee) > 0 && " · Unpaid"}
                    </span>
                  </span>
                  <ChevronIcon className="size-4 text-faint" />
                </Link>
              </li>
            ))}
            {coManaged.map((m) => (
              <li key={`co-${m.slug}`}>
                <Link href={`/p/${m.slug}`} className="flex min-h-16 items-center gap-3 py-3 transition hover:opacity-80">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-xs font-medium text-muted">
                    {sportBadge(m.sport)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{m.pool_name}</span>
                    <span className="block text-sm text-muted tabular-nums">
                      {m.season}–{String(m.season + 1).slice(2)} · Co-managing {m.owner_name}&apos;s entry
                    </span>
                  </span>
                  <ChevronIcon className="size-4 text-faint" />
                </Link>
              </li>
            ))}
            {guestPools.map((g) => (
              <li key={`guest-${g.slug}`}>
                <Link href={`/p/${g.slug}`} className="flex min-h-16 items-center gap-3 py-3 transition hover:opacity-80">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-xs font-medium text-muted">
                    {sportBadge(g.sport)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{g.name}</span>
                    <span className="block text-sm text-muted">Guest · view only</span>
                  </span>
                  <ChevronIcon className="size-4 text-faint" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>
            {past.length ? "No pools under way right now." : "You're not in any pools yet."} Ask your commissioner for an invite link{canCreate ? ", or start one" : ""}.
          </Empty>
        )}
        {past.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-1 text-sm font-semibold tracking-wide text-muted uppercase">Archived Pools</h2>
            <ul className="divide-y divide-line border-y border-line">
              {past.map((m) => {
                const champs = ((m.pool.champions ?? []) as { name: string }[]).map((c) => c.name).filter(Boolean);
                return (
                  <li key={`past-${m.pool.slug}`}>
                    <Link href={m.pool.sport === "pga" ? `/p/${m.pool.slug}/golf` : `/p/${m.pool.slug}`} className="flex min-h-16 items-center gap-3 py-3 transition hover:opacity-80">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-xs font-medium text-muted">{sportBadge(m.pool.sport)}</span>
                      <span className="min-w-0 flex-1">
                        <FitText min={11} className="text-[15px] font-semibold">{m.pool.name}</FitText>
                        <FitText min={10} className="text-sm text-muted tabular-nums">
                          {seasonLabel(m.pool.sport, m.pool.season)} · {champs.length ? `Champion: ${champs.join(" & ")}` : "Final"}
                          {m.role === "commissioner" && " · Commissioner"}
                        </FitText>
                      </span>
                      <ChevronIcon className="size-4 text-faint" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <LinkButton href="/pools/new" kind="secondary" className="mt-6 w-full">
          {canCreate ? "Start a new pool" : "Want to run a pool?"}
        </LinkButton>
      </main>
    </>
  );
}
