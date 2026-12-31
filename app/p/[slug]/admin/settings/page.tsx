import type { ReactNode } from "react";
import type { Metadata } from "next";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { SettingsFields } from "@/components/SettingsFields";
import { SettingRow, SettingsSection, settingInput } from "@/components/SettingsUI";
import { requireCommissioner } from "@/lib/pool";
import { saveSettings } from "../actions";
import { savePickXSettings } from "../../pickx/actions";
import { PickXRulesFields } from "@/components/pickx/PickXRulesFields";
import { CalcuttaSettingsForm } from "@/components/calcutta/CalcuttaPages";
import { getBracket } from "@/lib/brackets";
import { isPickX, pickXSettings } from "@/lib/pickx";
import { formatInTimeZone } from "date-fns-tz";
import { poolFormat, type PoolFormat } from "@/lib/formats";
import { saveFormatSettings } from "../../formats/actions";
import { SurvivorRulesFields } from "@/components/survivor/SurvivorRulesFields";
import { SquaresRulesFields } from "@/components/squares/SquaresRulesFields";
import { PfRulesFields } from "@/components/playoff/PfRulesFields";
import { survivorSettings } from "@/lib/survivor";
import { squaresSettings } from "@/lib/squares";
import { pfSettings } from "@/lib/playoffFantasy";
import { SeasonEndCard } from "@/components/SeasonEndCard";
import { DEFAULT_CONTESTS, NFL_SINGLE_LABEL, NFL_SINGLE_STATS, picksmasSettings } from "@/lib/picksmas";
import { getPicksmas } from "@/lib/picksmasData";
import { showdownId } from "@/lib/picksmasDk";

export const metadata: Metadata = { title: "Pool settings" };

/** The pool's name and entry fee, then its rules by topic (components/SettingsFields). */
export default async function SettingsPage({ params }: PageProps<"/p/[slug]/admin/settings">) {
  const { slug } = await params;
  const ctx = await requireCommissioner(slug);
  const format = poolFormat(ctx.pool.settings);
  return (
    <div className="space-y-4">
      {/* When the pool goes final, reopening it, and next season. */}
      <SeasonEndCard pool={ctx.pool} />
      {/* A final pool is read-only: its rules show, but saving waits until it's reopened. */}
      <fieldset disabled={ctx.pool.status === "final"} className="min-w-0 disabled:opacity-60">
        {isPickX(ctx.pool.settings) ? (
          <PickXSettingsPage slug={slug} ctx={ctx} />
        ) : format === "calcutta" ? (
          <CalcuttaSettingsForm slug={slug} ctx={ctx} />
        ) : format ? (
          <FormatSettingsPage slug={slug} ctx={ctx} format={format} />
        ) : (
          <WeeklySettingsPage slug={slug} ctx={ctx} />
        )}
      </fieldset>
    </div>
  );
}

/** A weekly pick pool (Pick 'Em, Confidence, Supercontest): name and fee, then its rules by topic. */
async function WeeklySettingsPage({ slug, ctx }: { slug: string; ctx: Awaited<ReturnType<typeof requireCommissioner>> }) {
  const { count } = await ctx.supabase
    .from("slates").select("*", { count: "exact", head: true }).eq("pool_id", ctx.pool.id).neq("status", "draft");

  return (
    <ActionForm action={saveSettings.bind(null, slug)} className="space-y-4 pb-20">
      <SettingsSection title="Pool details" description="The name players see, and the entry fee for your records.">
        <SettingRow label="Pool name">
          <input name="name" aria-label="Pool name" defaultValue={ctx.pool.name} className={`${settingInput} w-full sm:w-72`} />
        </SettingRow>
        <SettingRow label="Entry fee">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">$</span>
            <input name="entry_fee" type="number" min={0} aria-label="Entry fee" defaultValue={Number(ctx.pool.entry_fee)} className={`${settingInput} w-28 text-center tabular-nums`} />
          </div>
        </SettingRow>
      </SettingsSection>
      <SettingsFields initial={ctx.settings} lockedCore={Boolean(count)} sport={ctx.pool.sport} />
      {/* Always in reach on a long page. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-bg/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <SubmitButton kind="accent" className="w-full sm:w-auto">Save settings</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** An NCAA Pick X pool: its name and fee, then the Pick X rules (teams, scoring, limits). */
async function PickXSettingsPage({ slug, ctx }: { slug: string; ctx: Awaited<ReturnType<typeof requireCommissioner>> }) {
  const bracket = await getBracket(ctx);
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot of the lock
  const locked = bracket ? Date.parse(bracket.lockAt) <= Date.now() : false;
  return (
    <ActionForm action={savePickXSettings.bind(null, slug)} className="space-y-4">
      <SettingsSection title="Pool details" description="The name players see, and the entry fee for your records.">
        <SettingRow label="Pool name">
          <input name="name" aria-label="Pool name" defaultValue={ctx.pool.name} className={`${settingInput} w-full sm:w-72`} />
        </SettingRow>
        <SettingRow label="Entry fee">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">$</span>
            <input name="entry_fee" type="number" min={0} aria-label="Entry fee" defaultValue={Number(ctx.pool.entry_fee)} className={`${settingInput} w-28 text-center tabular-nums`} />
          </div>
        </SettingRow>
      </SettingsSection>
      <PickXRulesFields initial={pickXSettings(ctx.pool.settings)} locked={locked} />
      <p className="text-sm text-muted">The tournament field, the lock time and each game&apos;s winner are set on Commissioner → Bracket.</p>
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-bg/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <SubmitButton kind="accent" className="w-full sm:w-auto">Save settings</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** A Survivor, Squares or Playoff Fantasy pool: its name and fee, then that format's rules. */
async function FormatSettingsPage({ slug, ctx, format }: { slug: string; ctx: Awaited<ReturnType<typeof requireCommissioner>>; format: PoolFormat }) {
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot of the lock
  const now = Date.now();
  let fields: ReactNode = null;
  let note: string | null = null;
  if (format === "survivor") {
    const { count } = await ctx.supabase.from("slates").select("*", { count: "exact", head: true }).eq("pool_id", ctx.pool.id).neq("status", "draft");
    fields = <SurvivorRulesFields initial={survivorSettings(ctx.pool.settings)} started={Boolean(count)} />;
    note = "Each week's games are set on Commissioner → Slate, the same as any weekly pool.";
  } else if (format === "squares") {
    fields = <SquaresRulesFields initial={squaresSettings(ctx.pool.settings)} />;
    note = "The teams, the numbers and the scores are on Commissioner → Board.";
  } else if (format === "playoff_fantasy") {
    const s = pfSettings(ctx.pool.settings);
    fields = (
      <PfRulesFields
        initial={s}
        lockLocal={s.lock_at ? formatInTimeZone(s.lock_at, ctx.settings.timezone, "yyyy-MM-dd'T'HH:mm") : ""}
        locked={Boolean(s.lock_at && Date.parse(s.lock_at) <= now)}
      />
    );
    note = "The playoff teams and the player list are on Commissioner → Players.";
  } else if (format === "picksmas") {
    // The pool's contests: the commissioner turns each on or off (spread and total picks are
    // always on). Showdowns: one per game the pool has. Fixed once the pool locks.
    const ps = picksmasSettings(ctx.pool.settings);
    const on = new Set(ps.contests ?? DEFAULT_CONTESTS);
    const d = await getPicksmas(ctx);
    const locked = d.games.some((g) => Date.parse(g.lockAt) <= now);
    const box = (id: string, label: ReactNode, extra?: ReactNode) => (
      <label key={id} className="flex min-h-10 cursor-pointer items-center gap-3 py-1.5 text-sm">
        <input type="checkbox" name="contest" value={id} defaultChecked={on.has(id)} disabled={locked} className="size-4 shrink-0 cursor-pointer accent-[var(--accent)]" />
        <span className="min-w-0 flex-1">{label}</span>
        {extra}
      </label>
    );
    fields = (
      <>
        <input type="hidden" name="payouts_form" value="1" />
        <SettingsSection title="Payouts" description="Prize money shown on Home. Once the pool is over, Home shows who won each one. Leave a place blank to pay fewer places.">
          {[1, 2, 3].map((i) => (
            <SettingRow key={i} label={["1st place", "2nd place", "3rd place"][i - 1]!}>
              <div className="flex items-center gap-1.5">
                <span className="text-muted">$</span>
                <input name={`payout_${i}`} inputMode="decimal" aria-label={`${["1st", "2nd", "3rd"][i - 1]} place payout`} defaultValue={ps.payouts[i - 1] ?? ""} className={`${settingInput} w-28`} />
              </div>
            </SettingRow>
          ))}
        </SettingsSection>
        <input type="hidden" name="contests_form" value="1" />
        <SettingsSection
          title="Contests"
          description={
            locked
              ? "Games have started, so the pool's contests are set."
              : "Choose the daily fantasy contests in this pool. Spread and total picks are always on. Each contest you add counts toward the overall standings."
          }
        >
          <div className="divide-y divide-line">
            <div className="py-2">
              <div className="text-xs font-bold tracking-wide text-muted uppercase">All Day</div>
              {box("nfl_classic", "NFL All Day")}
              {box("nba_classic", "NBA All Day")}
            </div>
            <div className="py-2">
              <div className="text-xs font-bold tracking-wide text-muted uppercase">Tiers</div>
              {box("nfl_tiers", "NFL Tiers")}
              {box("nba_tiers", "NBA Tiers")}
            </div>
            <div className="py-2">
              <div className="text-xs font-bold tracking-wide text-muted uppercase">Single Stat</div>
              {box(
                "nfl_single",
                "NFL Single Stat",
                <select name="nfl_single_stat" defaultValue={ps.nfl_single_stat} disabled={locked} aria-label="NFL Single Stat stat" className={`${settingInput} w-40`}>
                  {NFL_SINGLE_STATS.map((x) => (
                    <option key={x} value={x}>{NFL_SINGLE_LABEL[x]}</option>
                  ))}
                </select>,
              )}
              {box(
                "nba_single",
                "NBA Single Stat",
                <select name="single_stat" defaultValue={ps.single_stat} disabled={locked} aria-label="NBA Single Stat stat" className={`${settingInput} w-40`}>
                  <option value="points">Points</option>
                  <option value="rebounds">Rebounds</option>
                </select>,
              )}
            </div>
            <div className="py-2">
              <div className="text-xs font-bold tracking-wide text-muted uppercase">Showdowns</div>
              {d.games.length ? (
                d.games.map((g) =>
                  box(
                    showdownId(g.league, g.away.abbr, g.home.abbr),
                    <>
                      {g.away.short} at {g.home.short}
                      <span className="ml-2 text-xs text-muted">
                        {g.league.toUpperCase()} · {formatInTimeZone(g.startAt, ctx.settings.timezone, "h:mm a")}
                      </span>
                    </>,
                  ),
                )
              ) : (
                <p className="py-1.5 text-sm text-muted">The games show here once ESPN lists them (Commissioner → Games).</p>
              )}
            </div>
          </div>
        </SettingsSection>
      </>
    );
  }
  return (
    <ActionForm action={saveFormatSettings.bind(null, slug)} className="space-y-4 pb-20">
      <SettingsSection title="Pool details" description="The name players see, and the entry fee for your records.">
        <SettingRow label="Pool name">
          <input name="name" aria-label="Pool name" defaultValue={ctx.pool.name} className={`${settingInput} w-full sm:w-72`} />
        </SettingRow>
        <SettingRow label="Entry fee">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">$</span>
            <input name="entry_fee" type="number" min={0} aria-label="Entry fee" defaultValue={Number(ctx.pool.entry_fee)} className={`${settingInput} w-28 text-center tabular-nums`} />
          </div>
        </SettingRow>
      </SettingsSection>
      {fields}
      {note && <p className="text-sm text-muted">{note}</p>}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-bg/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <SubmitButton kind="accent" className="w-full sm:w-auto">Save settings</SubmitButton>
      </div>
    </ActionForm>
  );
}
