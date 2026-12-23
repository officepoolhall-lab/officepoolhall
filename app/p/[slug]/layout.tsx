import { poolKind, poolTypeLabel } from "@/lib/poolType";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { PasswordNudge } from "@/components/PasswordNudge";
import { OpenGameFromQuery, RememberPoolPage } from "@/components/OpenGameFromQuery";
import { PoolNav } from "@/components/PoolNav";
import { PoolPresence } from "@/components/PoolPresence";
import { PoolSwitcher } from "@/components/PoolSwitcher";
import { PoolTitle } from "@/components/PoolTitle";
import { getGridWeek, getPoolBase } from "@/lib/pool";
import { poolFormat } from "@/lib/formats";
import { getBenchedIds } from "@/lib/bench";
import { championLine, type FinalSnapshot } from "@/lib/seasonEnd";
import { formatInTimeZone } from "date-fns-tz";
import { FitText } from "@/components/FitText";

export default async function PoolLayout({ children, modal, params }: LayoutProps<"/p/[slug]">) {
  const { slug } = await params;
  const ctx = await getPoolBase(slug);
  const [gridWeek, { data: memberships }, { data: managed }, { data: guestOf }, benched] = await Promise.all([
    // The Grid tab opens on last week until this week's first game starts.
    getGridWeek(ctx),
    // The player's other pools, for the switcher in the header, plus entries they co-manage
    // and pools they view as a guest.
    ctx.supabase.from("pool_members").select("pool:pools!inner ( name, slug )").eq("user_id", ctx.user.id).eq("pool.hidden", false).order("joined_at", { ascending: false }),
    ctx.supabase.rpc("my_comanaged_entries"),
    ctx.supabase.rpc("my_guest_pools"),
    getBenchedIds(ctx.supabase, ctx.pool.id),
  ]);
  // The viewer's own entry (or the one they co-manage) is sitting out.
  const isBenched = benched.has(ctx.entryUserId ?? ctx.user.id);
  const pools = [
    ...(memberships ?? []).map((m) => ({ name: m.pool.name, slug: m.pool.slug })),
    ...(managed ?? []).map((m: { pool_name: string; slug: string }) => ({ name: m.pool_name, slug: m.slug })),
    ...((guestOf ?? []) as { name: string; slug: string }[]).map((g) => ({ name: g.name, slug: g.slug })),
  ];

  // A Picksmas pool dresses for Christmas: green in place of blue, the name in wrapping paper.
  const xmas = poolFormat(ctx.pool.settings) === "picksmas";
  return (
    // Reports the viewer as on the site while any of this pool's pages is open (Roster's green dots).
    <PoolPresence poolId={ctx.pool.id} userId={ctx.user.id}>
      <div {...(xmas ? { "data-xmas": "" } : {})} className="contents">
      <AppHeader festive={xmas}>
        <div className="hidden sm:block">
          <PoolSwitcher current={{ name: ctx.pool.name, slug: ctx.pool.slug }} pools={pools} festive={xmas} />
        </div>
      </AppHeader>
      <PoolTitle slug={slug} name={ctx.pool.name} kind={poolKind(ctx.pool.sport)} type={poolTypeLabel(ctx.pool)} festive={xmas} />
      <PoolNav slug={slug} sport={ctx.pool.sport} isCommissioner={ctx.isCommissioner} week={gridWeek ?? undefined} majors={(ctx.pool.settings as Record<string, unknown> | null)?.golf_format === "majors"} format={poolFormat(ctx.pool.settings)} />
      {/* Bottom padding clears the picks tracker and the home indicator (less on pages that
          fill the viewport, which have no tracker); side padding clears the notch in landscape.
          Pages that fill the viewport (the Grid) and wide pages (Picks) use the full screen width on desktop. */}
      <main className="group/main mx-auto w-full max-w-5xl xl:max-w-6xl 2xl:max-w-7xl has-[[data-fill-viewport]]:max-w-none has-[[data-wide]]:max-w-none flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))] has-[[data-fill-viewport]]:pb-[calc(1rem+env(safe-area-inset-bottom))] lg:has-[[data-fit-screen]]:pb-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-4">
        <Suspense fallback={null}>
          <PasswordNudge />
        </Suspense>
        {ctx.isGuest && (
          <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-muted">
            <span className="font-semibold text-ink">Guest view.</span> You can see everything in this pool but can&apos;t make picks or post.
          </p>
        )}
        {ctx.pool.status === "final" && (
          <p className="mb-4 rounded-lg bg-surface px-3 py-2">
            <FitText min={10} className="block text-sm whitespace-nowrap text-muted">
            <span className="font-semibold text-ink">Final.</span>
            {championLine(ctx.pool.final_standings as FinalSnapshot | null) && (
              <> Champion: <span className="font-semibold text-ink">{championLine(ctx.pool.final_standings as FinalSnapshot | null)}</span>.</>
            )}{" "}
            This pool is read-only{ctx.pool.finalized_at ? ` since ${formatInTimeZone(ctx.pool.finalized_at, "America/Chicago", "MMM d, yyyy")}` : ""}.
            </FitText>
          </p>
        )}
        {isBenched && !(ctx.pool.status === "final") && (
          <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-muted">
            <span className="font-semibold text-ink">This entry is benched.</span> It&apos;s sitting out and can&apos;t make picks. Your commissioner can bring it back.
          </p>
        )}
        {children}
      </main>
      {/* A game opened from inside the app shows here as a pop-up (@modal/(.)game). Outside
          <main>, so its wide layout doesn't change the width of the page underneath. */}
      {modal}
      {/* After a refresh with a game open: reopen its pop-up over this page. */}
      <OpenGameFromQuery slug={slug} />
      <RememberPoolPage slug={slug} />
      </div>
    </PoolPresence>
  );
}
