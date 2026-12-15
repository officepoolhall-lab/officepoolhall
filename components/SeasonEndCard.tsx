import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { FitText } from "@/components/FitText";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { SettingRow, SettingsSection, settingInput } from "@/components/SettingsUI";
import { createAdminClient } from "@/lib/supabase/admin";
import { FINALIZE_AFTER_DAYS, championLine, nextSeasonName, poolHref, type FinalSnapshot } from "@/lib/seasonEnd";
import { finalizeNow, reopen, runItBack } from "@/app/p/[slug]/season/actions";

type SeasonPool = {
  id: string;
  name: string;
  slug: string;
  sport: string;
  season: number;
  status?: string;
  finalized_at?: string | null;
  final_standings?: unknown;
  auto_finalize?: boolean;
  complete_since?: string | null;
};

const TZ = "America/Chicago";
const day = (iso: string) => formatInTimeZone(iso, TZ, "MMM d, yyyy");
/** "2026-pickem" → "2027-pickem"; otherwise the slug with the new year on the end. */
const nextSlug = (slug: string, season: number) => (slug.includes(String(season)) ? slug.replace(String(season), String(season + 1)) : `${slug}-${season + 1}`);

/**
 * End of season, at the top of Commissioner → Settings: when the pool goes final, finalize or
 * reopen it, and once it's final, "Run it back" for next season.
 */
export async function SeasonEndCard({ pool }: { pool: SeasonPool }) {
  const final = pool.status === "final";
  const snap = (pool.final_standings ?? null) as FinalSnapshot | null;
  const { data: next } = await createAdminClient().from("pools").select("name, slug, sport").eq("previous_pool_id", pool.id).maybeSingle();

  if (!final) {
    const status = pool.auto_finalize === false
      ? "You reopened this pool, so it won't go final on its own. Finalize it here when your fixes are done."
      : pool.complete_since
        ? `The season is over. The pool goes final on ${day(new Date(Date.parse(pool.complete_since) + FINALIZE_AFTER_DAYS * 86_400_000).toISOString())} unless you finalize it sooner.`
        : `The pool goes final on its own ${FINALIZE_AFTER_DAYS} days after its last game is decided. Its final standings are saved, and it becomes read-only.`;
    return (
      <SettingsSection title="End of season" description={status}>
        <ActionForm action={finalizeNow.bind(null, pool.slug)}>
          <SettingRow label="Finalize now" hint="Saves today's standings as final. Picks, squares and settings lock until you reopen it.">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm whitespace-nowrap text-muted">
                <input type="checkbox" name="confirm" className="size-4 accent-[var(--accent)]" />
                I&apos;m sure
              </label>
              <SubmitButton kind="secondary" pending="Finalizing…">Finalize</SubmitButton>
            </div>
          </SettingRow>
        </ActionForm>
      </SettingsSection>
    );
  }

  const champ = championLine(snap);
  return (
    <SettingsSection
      title="End of season"
      description={
        <FitText min={10} className="block whitespace-nowrap">
          Final since {pool.finalized_at ? day(pool.finalized_at) : "the end of the season"}
          {champ ? <> · Champion: <span className="font-semibold text-ink">{champ}</span></> : null}
        </FitText>
      }
    >
      <ActionForm action={reopen.bind(null, pool.slug)}>
        <SettingRow label="Reopen" hint="For a late fix. It stays open until you finalize it again here.">
          <SubmitButton kind="secondary" pending="Reopening…">Reopen pool</SubmitButton>
        </SettingRow>
      </ActionForm>
      {next ? (
        <SettingRow label="Next season" hint="Started with Run it back.">
          <Link href={poolHref(next)} className="text-[15px] font-semibold whitespace-nowrap text-accent hover:underline">
            {next.name}
          </Link>
        </SettingRow>
      ) : (
        <ActionForm action={runItBack.bind(null, pool.slug)}>
          <SettingRow
            label="Run it back"
            hint="A new pool for next season with these rules. Picks and results don't carry over."
            stack
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input name="name" aria-label="New pool name" defaultValue={nextSeasonName(pool.name, pool.season)} className={`${settingInput} w-full sm:w-64`} />
              <input name="slug" aria-label="New pool URL name" defaultValue={nextSlug(pool.slug, pool.season)} className={`${settingInput} w-full sm:w-56`} />
              <label className="flex items-center gap-2 text-sm whitespace-nowrap text-muted">
                <input type="checkbox" name="invite" defaultChecked className="size-4 accent-[var(--accent)]" />
                Email everyone an invite
              </label>
              <SubmitButton kind="accent" pending="Starting…" className="shrink-0">Run it back</SubmitButton>
            </div>
          </SettingRow>
        </ActionForm>
      )}
    </SettingsSection>
  );
}
