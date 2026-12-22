import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { ActionButton } from "@/components/ActionButton";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { SettingsSection, settingInput } from "@/components/SettingsUI";
import { TeamLogo } from "@/components/ui";
import { poolFormat } from "@/lib/formats";
import { contestLabel, contestStarted, picksmasSettings, pmLocked, poolContests, spreadLabel } from "@/lib/picksmas";
import { isDkContest } from "@/lib/picksmasDk";
import { getPicksmas } from "@/lib/picksmasData";
import { requireCommissioner } from "@/lib/pool";
import { addPicksmasTestData, clearPicksmasDk, clearPicksmasSimulation, importPicksmasDk, reloadPicksmas, removePicksmasGameAction, removePicksmasTestData, savePicksmasLine, simulatePicksmasGames } from "../../picksmas/actions";
import { getPicksmasSim } from "@/lib/picksmasSim";
import { isSiteOwner } from "@/lib/siteOwner";

export const metadata: Metadata = { title: "Games" };

/**
 * A Picksmas pool's games, for the commissioner: the day's NFL and NBA games load from ESPN by
 * themselves, with ESPN's spread and total kept current until each game starts. A line set here
 * replaces ESPN's for that game; clearing both fields hands it back to ESPN.
 */
export default async function PicksmasGamesAdminPage({ params }: PageProps<"/p/[slug]/admin/games">) {
  const { slug } = await params;
  const ctx = await requireCommissioner(slug);
  if (poolFormat(ctx.pool.settings) !== "picksmas") notFound();
  const d = await getPicksmas(ctx);
  const sim = isSiteOwner(ctx.user.email) ? await getPicksmasSim(ctx.pool.id) : null;
  // The simulation's default stopping point: 76ers at Lakers, else the last game.
  const simDefault = (d.games.find((g) => g.home.abbr === "LAL" && g.away.abbr === "PHI") ?? d.games[d.games.length - 1])?.id;
  const tz = ctx.settings.timezone;
  // The DraftKings-style contests and how many players each has imported.
  const dkContests = poolContests(picksmasSettings(ctx.pool.settings)).filter(isDkContest);
  const { data: dkRows } = await ctx.supabase.from("picksmas_dk" as never).select("contest, source").eq("pool_id", ctx.pool.id).eq("source", "dk");
  const fromDk = new Map<string, number>();
  for (const r of (dkRows ?? []) as { contest: string }[]) fromDk.set(r.contest, (fromDk.get(r.contest) ?? 0) + 1);
  // A contest's salaries are set once its first game starts.
  const open = dkContests.filter((c) => !contestStarted(c, d.games));
  return (
    <div className="space-y-4">
      <SettingsSection
        title="Games and lines"
        description="ESPN's spread and total update by themselves until each game starts. Set your own to fix them; clear both to follow ESPN again."
      >
        <div className="flex flex-wrap items-center gap-3 py-2">
          <ActionButton action={reloadPicksmas.bind(null, slug, null)} pendingLabel="Loading…">Reload from ESPN</ActionButton>
          {d.syncError && <p className="text-sm text-loss">{d.syncError}</p>}
        </div>
        {!d.games.length ? (
          <p className="py-4 text-sm text-muted">No games yet. ESPN usually lists Christmas Day&apos;s games well ahead; try Reload from ESPN.</p>
        ) : (
          <ul className="divide-y divide-line">
            {d.games.map((g) => {
              const locked = pmLocked(g);
              return (
                <li key={g.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <span className="rounded bg-hover px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-muted uppercase">{g.league}</span>
                    <TeamLogo src={g.away.logo} abbr={g.away.abbr} className="size-6" />
                    <span className="truncate font-medium whitespace-nowrap">{g.away.abbr} at {g.home.abbr}</span>
                    <TeamLogo src={g.home.logo} abbr={g.home.abbr} className="size-6" />
                    <span className="text-xs whitespace-nowrap text-muted">{formatInTimeZone(g.startAt, tz, "h:mm a")}</span>
                    <span className="text-xs whitespace-nowrap text-muted">· {g.lineSource === "commissioner" ? "your line" : "ESPN"}</span>
                  </div>
                  {locked ? (
                    <p className="text-sm whitespace-nowrap tabular-nums text-muted">{spreadLabel(g)} · O/U {g.total ?? "—"} · final</p>
                  ) : (
                    <ActionForm action={savePicksmasLine.bind(null, slug, g.id)} className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-xs whitespace-nowrap text-muted">
                        {g.home.abbr}
                        <input name="home_spread" inputMode="decimal" aria-label={`${g.home.abbr} spread`} defaultValue={g.homeSpread ?? ""} placeholder="-4.5" className={`${settingInput} w-20 text-center tabular-nums`} />
                      </label>
                      <label className="flex items-center gap-1 text-xs whitespace-nowrap text-muted">
                        O/U
                        <input name="total" inputMode="decimal" aria-label="Total" defaultValue={g.total ?? ""} placeholder="221.5" className={`${settingInput} w-20 text-center tabular-nums`} />
                      </label>
                      <SubmitButton kind="secondary">Save</SubmitButton>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsSection>
      {dkContests.length > 0 && (
        <SettingsSection
          title="Salaries and tiers from DraftKings"
          description={
            <>
              A contest opens for lineups once its file is imported; until then it tells everyone its salaries and tiers will be available soon. On DraftKings, open the contest&apos;s lineup page and use <b>Export to CSV</b> (it downloads DKSalaries.csv), then import it here for that contest. Players are matched by name and team; any that don&apos;t match are listed and left out.
            </>
          }
        >
          <ul className="divide-y divide-line">
            {dkContests.map((c) => (
              <li key={c} className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                <span className="min-w-0 flex-1 font-medium">{contestLabel(c, d.games)}</span>
                {fromDk.get(c) ? (
                  <>
                    <span className="rounded bg-accent/10 px-1.5 py-0.5 text-xs font-semibold text-accent">DraftKings · {fromDk.get(c)} players</span>
                    {open.includes(c) && (
                      <ActionButton action={clearPicksmasDk.bind(null, slug, c)} kind="secondary" pendingLabel="Clearing…">Clear</ActionButton>
                    )}
                  </>
                ) : (
                  <span className="text-xs font-semibold text-loss">Not imported yet</span>
                )}
              </li>
            ))}
          </ul>
          {!open.length ? (
            <p className="py-2 text-sm text-muted">Every contest&apos;s games have started, so its salaries and tiers are set.</p>
          ) : (
            <ActionForm action={importPicksmasDk.bind(null, slug)} className="flex flex-wrap items-center gap-3 py-2">
              <select name="contest" aria-label="Contest" className={`${settingInput} w-56 cursor-pointer`} defaultValue={open.find((c) => !fromDk.get(c)) ?? open[0]}>
                {open.map((c) => (
                  <option key={c} value={c}>{contestLabel(c, d.games)}</option>
                ))}
              </select>
              <input type="file" name="file" accept=".csv,text/csv" aria-label="DraftKings file" className="min-w-0 cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-line file:bg-bg file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ink hover:file:border-accent" />
              <SubmitButton pending="Importing…">Import</SubmitButton>
            </ActionForm>
          )}
        </SettingsSection>
      )}
      {d.games.length > 1 && !d.games.some((g) => pmLocked(g)) && (
        <SettingsSection
          title="Remove a game"
          description="Takes a game out of the pool for good: its spread and over/under picks are deleted, and its players leave every lineup and contest."
        >
          {/* Deletes picks: confirmed first. */}
          <ActionForm action={removePicksmasGameAction.bind(null, slug)} className="flex flex-wrap items-center gap-3 py-2">
            <select name="game_id" required defaultValue="" aria-label="Game to remove" className={`${settingInput} w-64`}>
              <option value="" disabled>
                Choose a game
              </option>
              {d.games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.league.toUpperCase()} · {g.away.short} at {g.home.short} · {formatInTimeZone(g.startAt, tz, "h:mm a")}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-sm whitespace-nowrap text-muted">
              <input type="checkbox" name="confirm" required className="size-4 accent-[var(--accent)]" />
              Delete its picks and lineup spots
            </label>
            <SubmitButton kind="secondary" pending="Removing…">Remove game</SubmitButton>
          </ActionForm>
        </SettingsSection>
      )}
      {isSiteOwner(ctx.user.email) && (
        <SettingsSection
          title="Test data"
          description="For trying the pool out: 14 made-up members with spread, over/under, tiebreaker and Single Stat picks, and a line and total for any game ESPN hasn't priced yet. Remove takes the members and all their picks back out."
        >
          <div className="flex flex-wrap items-center gap-3 py-2">
            <ActionButton action={addPicksmasTestData.bind(null, slug, null)} pendingLabel="Adding…">Add test data</ActionButton>
          </div>
          {/* Deleting accounts: confirmed first. */}
          <ActionForm action={removePicksmasTestData.bind(null, slug)} className="flex flex-wrap items-center gap-3 pb-2">
            <label className="flex items-center gap-2 text-sm whitespace-nowrap text-muted">
              <input type="checkbox" name="confirm" required className="size-4 accent-[var(--accent)]" />
              Delete the 14 test members and their picks
            </label>
            <SubmitButton kind="secondary" pending="Removing…">Remove test data</SubmitButton>
          </ActionForm>
        </SettingsSection>
      )}
      {isSiteOwner(ctx.user.email) && d.games.length > 0 && (
        <SettingsSection
          title="Simulation"
          description="For trying out Standings before Christmas Day. Fills in any entry's missing lineups, then makes up final scores and box scores for the chosen game and every game before it, from the players' season averages and the lines. Only this pool sees it: the real games and scores aren't touched. While it's on, the simulated games show as started, so their picks and players lock and show. Run it again to re-roll; Clear ends it (the filled-in lineups stay)."
        >
          {sim && (
            <p className="py-1 text-sm text-muted">
              <span className="font-semibold text-ink">On:</span> {sim.games.size} game{sim.games.size === 1 ? "" : "s"} simulated.
            </p>
          )}
          <ActionForm action={simulatePicksmasGames.bind(null, slug)} className="flex flex-wrap items-center gap-3 py-2">
            <label className="flex min-w-0 items-center gap-2 text-sm text-muted">
              Through
              <select name="game_id" defaultValue={simDefault} className={`${settingInput} min-w-0 cursor-pointer`}>
                {d.games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.league.toUpperCase()} · {g.away.short} at {g.home.short} · {formatInTimeZone(g.startAt, tz, "h:mm a")}
                  </option>
                ))}
              </select>
            </label>
            <SubmitButton pending="Simulating…">Simulate</SubmitButton>
          </ActionForm>
          {sim && (
            <div className="pb-2">
              <ActionButton action={clearPicksmasSimulation.bind(null, slug, null)} kind="secondary" pendingLabel="Clearing…">Clear simulation</ActionButton>
            </div>
          )}
        </SettingsSection>
      )}
    </div>
  );
}
