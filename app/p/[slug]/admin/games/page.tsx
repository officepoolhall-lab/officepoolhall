import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { ActionButton } from "@/components/ActionButton";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { SettingsSection, settingInput } from "@/components/SettingsUI";
import { TeamLogo } from "@/components/ui";
import { poolFormat } from "@/lib/formats";
import { pmLocked, spreadLabel } from "@/lib/picksmas";
import { getPicksmas } from "@/lib/picksmasData";
import { requireCommissioner } from "@/lib/pool";
import { addPicksmasTestData, reloadPicksmas, removePicksmasGameAction, removePicksmasTestData, savePicksmasLine } from "../../picksmas/actions";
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
  const tz = ctx.settings.timezone;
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
      {d.games.length > 1 && !d.games.some((g) => pmLocked(g)) && (
        <SettingsSection
          title="Remove a game"
          description="Takes a game out of the pool for good: its spread and over/under picks are deleted, and its players leave every lineup and contest. The pool then locks at the first remaining game."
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
    </div>
  );
}
