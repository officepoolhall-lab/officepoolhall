import { FitText } from "@/components/FitText";
import { FitName } from "@/components/FitName";
import { Medal } from "@/components/ui";
import type { FinalSnapshot } from "@/lib/seasonEnd";

/**
 * Home, once a pool is final: a banner with the champion (or co-champions, or a Survivor split)
 * up top and the rest of the top three under them, from the standings saved when it went final.
 */
export function FinalPodium({ pool, me }: { pool: { name: string; status?: string; final_standings?: unknown }; me: string | null | undefined }) {
  if (pool.status !== "final") return null;
  const snap = (pool.final_standings ?? null) as FinalSnapshot | null;
  if (!snap?.rows?.length && !snap?.champions?.length) return null;
  const rows = snap.rows ?? [];
  // The champions: the snapshot's list (it knows about splits), with their scores from the rows.
  const scoreOf = (userId: string | null, name: string) => rows.find((r) => (userId ? r.userId === userId : r.name === name))?.score ?? "";
  const champs = (snap.champions?.length ? snap.champions : rows.filter((r) => r.place === 1)).map((c) => ({ ...c, score: scoreOf(c.userId, c.name) }));
  const champIds = new Set(champs.map((c) => c.userId ?? c.name));
  // 2nd and 3rd (ties included), whoever isn't already a champion; a 3-way tie for 1st leaves none.
  const rest = rows.filter((r) => r.place >= 2 && r.place <= 3 && !champIds.has(r.userId ?? r.name)).slice(0, 6);
  const unit = snap.scoreLabel && snap.scoreLabel !== "Quarter" ? snap.scoreLabel.toLowerCase() : "";
  const scoreText = (s: string) => (!s ? "" : unit && /^-?\d+(\.\d+)?$/.test(s) ? `${s} ${unit}` : s);
  const isMe = (userId: string | null) => Boolean(me && userId === me);

  return (
    <section
      aria-label="Final standings"
      className="mb-5 overflow-hidden rounded-2xl border border-[#D4A017]/50 bg-[linear-gradient(135deg,color-mix(in_srgb,#D4A017_14%,transparent),transparent_60%)] px-4 py-4 sm:px-6 sm:py-5"
    >
      <FitText min={9} className="block text-xs font-bold tracking-wide text-[#a8741a] uppercase">
        {pool.name} · Final
      </FitText>

      {/* The champion(s). */}
      <div className="mt-3 flex items-center gap-3 sm:gap-4">
        <Medal place={1} className="size-12 sm:size-14" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold tracking-wide text-muted uppercase">{champs.length > 1 ? "Champions" : "Champion"}</div>
          {champs.map((c) => (
            <div key={c.userId ?? c.name} className="flex min-w-0 items-baseline gap-2">
              <FitName name={c.name} min={14} className={`min-w-0 text-2xl leading-tight font-extrabold tracking-[-0.02em] sm:text-3xl ${isMe(c.userId) ? "text-accent" : "text-ink"}`} />
              {c.score && <span className="shrink-0 text-sm font-semibold whitespace-nowrap text-muted tabular-nums">{scoreText(c.score)}</span>}
            </div>
          ))}
        </div>
      </div>

      {/* The rest of the top three. */}
      {rest.length > 0 && (
        <ul className="mt-4 grid gap-2 border-t border-[#D4A017]/30 pt-3 sm:grid-cols-2">
          {rest.map((r) => (
            <li key={r.userId ?? r.name} className="flex min-w-0 items-center gap-2.5">
              <Medal place={r.place} className="size-7" />
              <FitName name={r.name} min={11} className={`min-w-0 flex-1 text-base font-semibold ${isMe(r.userId) ? "text-accent" : "text-ink"}`} />
              {r.score && <span className="shrink-0 text-sm whitespace-nowrap text-muted tabular-nums">{scoreText(r.score)}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
