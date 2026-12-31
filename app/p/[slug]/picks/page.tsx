import type { Metadata } from "next";
import { isPickX } from "@/lib/pickx";
import { PickXPicksPage } from "@/components/pickx/PickXPages";
import { redirect } from "next/navigation";
import { poolFormat } from "@/lib/formats";
import { SurvivorPicksPage } from "@/components/survivor/SurvivorPages";
import { PfPicksPage } from "@/components/playoff/PfPages";
import { PmPicksPage } from "@/components/picksmas/PicksmasPages";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { chipClass, Empty, PageTitle } from "@/components/ui";
import { hasStarted } from "@/lib/locks";
import { getCurrentSlate, getPoolContext, getPublishedSlates, getSlateGames, getUpcomingSlate } from "@/lib/pool";
import { UpcomingWeekNote } from "@/components/UpcomingWeekNote";
import { TournamentPicks } from "@/components/TournamentPicks";
import { BracketCard } from "@/components/BracketCard";
import { pickCount } from "@/lib/bracket";
import { getBracket, getBracketEntries } from "@/lib/brackets";
import { SCORING_LABEL, getMemberTournamentPicks, getTournamentPicks, getTournaments, placeLabel } from "@/lib/tournaments";
import { getTeamRecords } from "@/lib/teamRecords";
import { withLiveClocks } from "@/lib/liveClock";
import { PickBoard } from "./PickBoard";
import { teamSport } from "@/lib/sports";
import { entryName, getEntryNames } from "@/lib/bench";

export const metadata: Metadata = { title: "My Picks" };

export default async function PicksPage({ params, searchParams }: PageProps<"/p/[slug]/picks">) {
  const { slug } = await params;
  const { for: forParam, week: weekParam, c: contestParam, k: dkParam } = await searchParams;
  const ctx = await getPoolContext(slug);
  if (isPickX(ctx.pool.settings)) return <PickXPicksPage ctx={ctx} slug={slug} forUserId={typeof forParam === "string" ? forParam : undefined} />;
  const format = poolFormat(ctx.pool.settings);
  if (format === "survivor") return <SurvivorPicksPage ctx={ctx} slug={slug} forUserId={typeof forParam === "string" ? forParam : undefined} weekParam={typeof weekParam === "string" ? weekParam : undefined} />;
  if (format === "playoff_fantasy")
    return <PfPicksPage ctx={ctx} slug={slug} forUserId={typeof forParam === "string" ? forParam : undefined} round={typeof weekParam === "string" && /^\d$/.test(weekParam) ? Number(weekParam) : undefined} />;
  if (format === "picksmas") return <PmPicksPage ctx={ctx} slug={slug} tab={typeof contestParam === "string" ? contestParam : undefined} contest={typeof dkParam === "string" ? dkParam : undefined} />;
  // Squares are taken on the board itself.
  if (format === "squares") redirect(`/p/${slug}`);
  if (format === "calcutta") redirect(`/p/${slug}/auction`);
  const [slates, current, upcoming] = await Promise.all([getPublishedSlates(ctx), getCurrentSlate(ctx), getUpcomingSlate(ctx)]);

  if (!current) {
    return (
      <>
        <PageTitle>My Picks</PageTitle>
        <Empty>No week is open yet. The commissioner publishes each slate before the first game.</Empty>
      </>
    );
  }

  // Commissioner entering picks on behalf of a player: /picks?for=<user id>
  const forUserId = ctx.isCommissioner && typeof forParam === "string" && forParam !== ctx.user.id ? forParam : undefined;
  // Another week: /picks?week=<n>. Defaults to the current slate.
  const slate = typeof weekParam === "string" ? slates.find((s) => s.week === Number(weekParam)) : current;
  const weekHref = (week: number) => `/p/${slug}/picks?week=${week}${forUserId ? `&for=${forUserId}` : ""}`;

  const weekChips = slates.length > 1 && (
    <div className="-mx-4 mb-3 flex gap-1 overflow-x-auto px-4 py-1.5">
      {[...slates].reverse().map((s) => (
        <Link
          key={s.id}
          href={weekHref(s.week)}
          aria-current={s.id === slate?.id ? "page" : undefined}
          className={chipClass(s.id === slate?.id, "", "sm")}
        >
          {s.label ?? `Week ${s.week}`}
        </Link>
      ))}
    </div>
  );

  if (!slate) {
    return (
      <>
        <PageTitle>My Picks</PageTitle>
        {weekChips}
        <Empty>That week isn&apos;t published.</Empty>
      </>
    );
  }

  // The entry on screen: the commissioner's pick for a player, else the viewer's own entry
  // (for a co-manager, the owner's).
  const userId = forUserId ?? ctx.entryUserId;
  // Next week already open while this one runs: a note, unless that's the week on screen.
  const showUpcoming = upcoming && upcoming.id !== slate.id ? upcoming : null;
  const [{ data: picks }, forName, { data: score }, storedGames, upcomingPicked] = await Promise.all([
    forUserId
      ? ctx.supabase.rpc("member_picks", { p_slate_id: slate.id, p_user_id: forUserId })
      : ctx.supabase.from("picks").select("*").eq("slate_id", slate.id).eq("user_id", ctx.entryUserId),
    forUserId
      ? Promise.all([ctx.supabase.from("profiles").select("display_name").eq("id", forUserId).maybeSingle(), getEntryNames(ctx.supabase, ctx.pool.id)]).then(
          ([{ data }, names]) => entryName(names, forUserId, data?.display_name ?? "player"),
        )
      : null,
    // The week's official total (it includes a missed week's last-place score).
    ctx.supabase.from("slate_scores").select("points, wins, losses, pushes").eq("slate_id", slate.id).eq("user_id", userId).maybeSingle(),
    getSlateGames(ctx, slate.id),
    showUpcoming
      ? ctx.supabase
          .from("picks").select("id", { count: "exact", head: true }).eq("slate_id", showUpcoming.id).eq("user_id", userId)
          .then(({ count }) => count ?? 0)
      : 0,
  ]);

  // This week's tournament champion picks (basketball), with this entry's pick on each.
  const weekTournaments = (await getTournaments(ctx)).filter((t) => t.week === slate.week);
  // The commissioner viewing a player's entry needs their own access (row security hides
  // others' champion picks until the lock), as member_picks does for games.
  const tournamentPicks = forUserId
    ? (await getMemberTournamentPicks(ctx, forUserId)).filter((p) => weekTournaments.some((t) => t.id === p.tournament_id))
    : await getTournamentPicks(ctx, weekTournaments.map((t) => t.id), userId);
  const tournamentCards = weekTournaments.map((t) => {
    const p = tournamentPicks.find((x) => x.tournament_id === t.id);
    const team = p ? t.teams.find((x) => x.id === p.team_id) : undefined;
    return {
      id: t.id,
      name: t.name,
      lockAt: t.lockAt,
      scoringLabel: SCORING_LABEL[t.scoring],
      teams: t.teams,
      decided: t.decided,
      pick: p ? { teamId: p.team_id, points: p.points, place: team ? placeLabel(t.scoring, team.placement) : null } : null,
    };
  });

  // The NCAA Tournament bracket, on the week it belongs to (or any week until it locks).
  const bracket = await getBracket(ctx);
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot of the lock
  const bracketLocked = bracket ? new Date(bracket.lockAt).getTime() <= Date.now() : false;
  const showBracket = bracket && !bracket.results["6-0"] && (bracket.week === slate.week || !bracketLocked);
  const bracketEntry = showBracket ? (await getBracketEntries(ctx, bracket.id, userId))[0] : undefined;

  // eslint-disable-next-line react-hooks/purity -- render-time snapshot of which games are live
  const now = Date.now();
  const sport = teamSport(ctx.pool.sport);
  // Teams' current records (ESPN), shown next to each team name; and for games in progress,
  // the game clock and period with the latest score (ESPN), refreshed each minute while live.
  const [records, games] = await Promise.all([
    getTeamRecords(sport, storedGames.map((g) => g.startAt)),
    withLiveClocks(sport, storedGames, now),
  ]);
  const anyLive = games.some(
    (g) => !g.voided && hasStarted(g, now) && g.status !== "final" && !g.overridden && g.status !== "postponed" && g.status !== "cancelled",
  );

  return (
    // Desktop: the page scrolls as one; My Picks and the games sit side by side, the same length.
    <div>
      {/* Week on the left; live scores fill the space to its right (the shared header). */}
      <PoolPageHeader
        title={
          <>
            {slate.label ?? `Week ${slate.week}`}
            {forName && <span className="text-accent"> for {forName}</span>}
            {!forName && ctx.managing && <span className="text-accent"> · {ctx.managing.ownerName}&apos;s entry</span>}
          </>
        }
        games={games}
        now={now}
        timezone={ctx.displayTz}
      >
        {weekChips}
        {showUpcoming && !ctx.isGuest && (
          <UpcomingWeekNote
            href={weekHref(showUpcoming.week)}
            slate={showUpcoming}
            picked={upcomingPicked}
            picksPerSlate={ctx.settings.picks_per_slate}
            timezone={ctx.settings.timezone}
            className="mb-3"
          />
        )}
        <AutoRefresh active={anyLive} />
      </PoolPageHeader>
      <PickBoard
        // A fresh board per week and player: its draft state belongs to one slate.
        key={`${slate.id}:${userId}`}
        slug={slug}
        slate={{ id: slate.id, week: slate.week, status: slate.status, lockAt: slate.lock_at, firstDayLockAt: slate.first_day_lock_at }}
        games={games}
        initialPicks={(picks ?? []).map((p) => ({ game_id: p.game_id, picked_side: p.picked_side as "home" | "away", confidence: p.confidence }))}
        // What grade_slate actually scored, which the board prefers over its own estimate.
        graded={Object.fromEntries(
          (picks ?? [])
            .filter((p) => p.result !== null)
            .map((p) => [p.game_id, { result: p.result!, points: Number(p.points ?? 0), bonus: Number(p.bonus ?? 0) }]),
        )}
        edited={(picks ?? []).filter((p) => p.edited_by !== null).map((p) => p.game_id)}
        score={score ? { points: Number(score.points), wins: score.wins, losses: score.losses, pushes: score.pushes } : null}
        settings={{
          pickType: ctx.settings.pick_type,
          picksPerSlate: ctx.settings.picks_per_slate,
          tiers: ctx.settings.confidence?.tiers ?? null,
          minusPoints: ctx.settings.confidence?.wrong_pick === "minus_points",
          maxUpsetBonus: ctx.settings.upset_bonus ? Math.max(...ctx.settings.upset_bonus.tiers.map((t) => t.bonus)) : null,
          // Times and day headings in the viewer's zone; deadline labels in the pool's.
          timezone: ctx.displayTz,
          poolTimezone: ctx.settings.timezone,
          bookmaker: ctx.settings.lines.bookmaker,
          lockMode: ctx.settings.lock.mode,
          fullCard: ctx.settings.full_card,
        }}
        forUserId={forUserId}
        // Guests see the board but can't pick anything.
        viewOnly={ctx.isGuest}
        records={records}
        // The entry's Pick History: the same page as their name on Standings.
        historyHref={ctx.isGuest ? undefined : `/p/${slug}/standings/${userId}`}
        // A co-manager saves the owner's entry, with the player's own rules (not the commissioner's).
        saveAs={ctx.managing ? ctx.entryUserId : undefined}
        sport={sport}
        top={
          !ctx.isGuest && (tournamentCards.length > 0 || showBracket) ? (
            <>
              {showBracket && (
                <BracketCard
                  href={`/p/${slug}/bracket${forUserId ? `?for=${forUserId}` : ""}`}
                  name={bracket.name}
                  lockAt={bracket.lockAt}
                  picked={bracketEntry ? pickCount(bracketEntry.picks) : 0}
                  points={Object.keys(bracket.results).length ? (bracketEntry?.points ?? 0) : null}
                  locked={bracketLocked}
                  timezone={ctx.displayTz}
                  className="mb-3"
                />
              )}
              <TournamentPicks
                slug={slug}
                cards={tournamentCards}
                timezone={ctx.displayTz}
                forUserId={forUserId ?? (ctx.managing ? ctx.entryUserId : undefined)}
                canEditLocked={Boolean(forUserId)}
              />
            </>
          ) : undefined
        }
      />
    </div>
  );
}
