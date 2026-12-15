"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { dkLineupError, salaryUsed, slotFor, type DkMeta, type DkPlayer } from "@/lib/picksmasDk";
import { savePicksmasDkLineup } from "@/app/p/[slug]/picksmas/actions";

// One DraftKings-style lineup on My Picks (All Day, Tiers or Showdown): the roster spots across
// the top, the contest's players below (filter by spot and game, search by name). A tap fills the
// first open spot he fits, or drops him; every change saves at once and the database checks the
// cap, the spots and the locks again. In a Showdown a player goes in as Captain (1.5x salary and
// points) or in a flex spot. A player locks at his game's start.

export type DkBuilderPlayer = PmPlayer & DkPlayer & { pts: number };

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
const injuryShort = (s: string | null) => (!s ? null : /out/i.test(s) ? "Out" : /doubt/i.test(s) ? "D" : /quest/i.test(s) ? "Q" : /day/i.test(s) ? "DTD" : s);
const capCost = (meta: DkMeta, slot: string, salary: number | null) => (slot === "CPT" ? Math.ceil(((salary ?? 0) * 1.5) / 100) * 100 : (salary ?? 0));

export function PmDkBuilder({
  slug,
  meta,
  games,
  players,
  initial,
  timezone,
  readOnly,
}: {
  slug: string;
  meta: DkMeta;
  games: PmGame[];
  players: DkBuilderPlayer[];
  initial: string[];
  timezone: string;
  readOnly: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const empty = () => meta.slots.map(() => "");
  const [lineup, setLineup] = useState<string[]>(() => (initial.length === meta.slots.length ? initial : empty()));
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const [spot, setSpot] = useState<string>("all");
  const [game, setGame] = useState<string>("all");
  const [q, setQ] = useState("");

  const byKey = useMemo(() => new Map(players.map((p) => [p.key, p])), [players]);
  const gameOf = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const locked = (p: DkBuilderPlayer | undefined) => {
    const g = p && gameOf.get(p.gameId);
    return Boolean(g && (Date.parse(g.startAt) <= now || g.status !== "scheduled"));
  };

  const save = (next: string[]) => {
    const err = dkLineupError(meta, next, byKey);
    if (err) return setNotice(err);
    const before = lineup;
    setLineup(next);
    setNotice(null);
    start(async () => {
      const r = await savePicksmasDkLineup(slug, meta.id, next);
      if (r.error) {
        setLineup(before);
        setNotice(r.error);
      }
    });
  };
  const drop = (i: number) => {
    const p = byKey.get(lineup[i] ?? "");
    if (readOnly || !p || locked(p)) return;
    save(lineup.map((k, j) => (j === i ? "" : k)));
  };
  /** Add a player: to a given spot ("CPT" or the flex spot in a Showdown), else the first he fits. */
  const add = (p: DkBuilderPlayer, as?: "CPT" | "FLEX") => {
    if (readOnly || locked(p)) return;
    const at = lineup.indexOf(p.key);
    if (at >= 0) return drop(at);
    let i: number;
    if (as === "CPT") i = lineup[0] ? -1 : 0;
    else if (as === "FLEX") i = meta.slots.findIndex((s, j) => j > 0 && !lineup[j]);
    else i = slotFor(meta, lineup, p);
    if (i < 0) return setNotice(as === "CPT" ? "Your Captain spot is taken. Drop him first." : lineup.every(Boolean) ? "Your lineup is full. Drop a player first." : "No open spot fits him. Drop a player first.");
    save(lineup.map((k, j) => (j === i ? p.key : k)));
  };

  const used = salaryUsed(meta, lineup, byKey);
  const open = lineup.filter((k) => !k).length;
  const left = meta.cap ? meta.cap - used : 0;
  const total = lineup.reduce((t, k, i) => t + (byKey.get(k)?.pts ?? 0) * (meta.slots[i] === "CPT" ? 1.5 : 1), 0);

  // Spot filters: the positions (All Day), the tiers (Tiers); none in a Showdown.
  const spots = meta.kind === "showdown" ? [] : [...new Set(meta.slots.filter((s) => !["FLEX", "G", "F", "UTIL"].includes(s)))];
  const list = players
    .filter((p) => (spot === "all" || p.slots.includes(spot)) && (game === "all" || p.gameId === game) && (!q || p.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0) || (b.salary ?? 0) - (a.salary ?? 0) || (b.fppg ?? 0) - (a.fppg ?? 0) || a.name.localeCompare(b.name));

  return (
    <>
      <section className="mb-5">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-semibold tracking-wide text-accent uppercase">My Lineup</h2>
          <span className="text-sm text-muted tabular-nums">
            {meta.cap ? <>Salary left: <span className={`font-bold ${left < 0 ? "text-loss" : "text-ink"}`}>{money(left)}</span> · </> : null}
            Points: <span className="font-bold text-ink">{fmt(Math.round(total * 100) / 100)}</span>
          </span>
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {meta.slots.map((slot, i) => {
            const p = byKey.get(lineup[i] ?? "");
            const g = p && gameOf.get(p.gameId);
            const cpt = slot === "CPT";
            return (
              <li key={i} className={`flex min-h-14 items-center gap-2.5 rounded-[10px] px-2.5 py-2 ${p ? "bg-accent/10 ring-1 ring-accent" : "border border-dashed border-line"}`}>
                <span className={`grid h-6 w-10 shrink-0 place-items-center rounded text-[11px] font-bold ${cpt ? "bg-[#c9a227] text-white" : "bg-surface text-muted"}`}>{slot}</span>
                {p ? (
                  <>
                    <PlayerFace p={p} />
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className="block text-[15px] leading-tight font-semibold text-ink">{p.name}</FitText>
                      <FitText min={9} className="block text-xs text-muted">
                        {p.teamAbbr}{p.position ? ` · ${p.position}` : ""}{meta.cap ? ` · ${money(capCost(meta, slot, p.salary))}` : ""}{g ? ` · ${g.status === "final" ? "Final" : g.status === "in_progress" ? "Live" : timeOnly(g.startAt, timezone)}` : ""}
                      </FitText>
                    </span>
                    <span className="text-right text-[15px] font-bold tabular-nums">{fmt(Math.round(p.pts * (cpt ? 1.5 : 1) * 100) / 100)}</span>
                    {locked(p) ? (
                      <LockIcon className="size-3.5 shrink-0 text-muted" />
                    ) : (
                      !readOnly && (
                        <button type="button" onClick={() => drop(i)} aria-label={`Drop ${p.name}`} className="-mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition hover:bg-hover hover:text-ink">
                          ×
                        </button>
                      )
                    )}
                  </>
                ) : (
                  <FitText min={10} className="min-w-0 flex-1 text-sm text-muted">{cpt ? "Captain · 1.5x points" : meta.kind === "tiers" ? `Tier ${slot.slice(1)}` : "Open"}</FitText>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {!readOnly && (
        <section>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1">
              {spots.length > 0 && (
                <>
                  <button type="button" onClick={() => setSpot("all")} className={`${chipClass(spot === "all", "", "xs")} cursor-pointer`}>All</button>
                  {spots.map((s) => (
                    <button key={s} type="button" onClick={() => setSpot(s)} className={`${chipClass(spot === s, "", "xs")} cursor-pointer`}>
                      {meta.kind === "tiers" ? `Tier ${s.slice(1)}` : s}
                    </button>
                  ))}
                </>
              )}
              {games.length > 1 && (
                <>
                  <span aria-hidden className="mx-1 self-center text-faint">|</span>
                  <button type="button" onClick={() => setGame("all")} className={`${chipClass(game === "all", "", "xs")} cursor-pointer`}>All games</button>
                  {games.map((g) => (
                    <button key={g.id} type="button" onClick={() => setGame(g.id)} className={`${chipClass(game === g.id, "", "xs")} cursor-pointer whitespace-nowrap`}>
                      {g.away.abbr} @ {g.home.abbr}
                    </button>
                  ))}
                </>
              )}
            </div>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search players"
              aria-label="Search players"
              className="h-8 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-accent sm:ml-auto sm:w-56"
            />
          </div>
          {!players.length ? (
            <p className="py-10 text-center text-sm text-muted">The player list loads from ESPN with the games. Check back soon.</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line lg:grid lg:grid-cols-2 lg:gap-x-6 lg:divide-y-0">
              {list.map((p) => {
                const on = lineup.includes(p.key);
                const lock = locked(p);
                const inj = injuryShort(p.status);
                const g = gameOf.get(p.gameId);
                const info = (
                  <span className="min-w-0 flex-1">
                    <FitText min={10} className={`block text-sm leading-tight font-semibold ${on ? "text-accent" : "text-ink"}`}>{p.name}</FitText>
                    <FitText min={9} className="block text-xs text-muted">
                      {p.teamAbbr}{p.position ? ` · ${p.position}` : ""}{p.fppg != null ? ` · ${fmt(p.fppg)} avg` : ""}{g && games.length > 1 ? ` · ${g.away.abbr} @ ${g.home.abbr}` : ""}{g && g.status !== "scheduled" ? ` · ${fmt(p.pts)} pts` : ""}
                    </FitText>
                  </span>
                );
                const price = meta.cap ? <span className="shrink-0 text-sm font-semibold tabular-nums">{money(p.salary ?? 0)}</span> : <span className="shrink-0 text-xs font-semibold text-muted">Tier {p.tier}</span>;
                if (meta.kind === "showdown") {
                  return (
                    <li key={p.key} className={`flex items-center gap-2.5 px-1 py-1.5 lg:border-b lg:border-line ${on ? "bg-accent/10" : ""} ${lock ? "opacity-50" : ""}`}>
                      <PlayerFace p={p} />
                      {info}
                      {inj && <span className="shrink-0 rounded bg-loss/15 px-1.5 py-px text-[10px] font-bold text-loss">{inj}</span>}
                      {price}
                      {lock ? (
                        <LockIcon className="size-3.5 shrink-0 text-muted" />
                      ) : on ? (
                        <button type="button" onClick={() => add(p)} aria-label={`Drop ${p.name}`} className="grid h-7 w-[4.25rem] shrink-0 cursor-pointer place-items-center rounded-full bg-accent text-xs font-semibold text-white transition hover:brightness-110">
                          ✓ {lineup[0] === p.key ? "CPT" : "Flex"}
                        </button>
                      ) : (
                        <span className="flex shrink-0 gap-1">
                          <button type="button" onClick={() => add(p, "CPT")} aria-label={`${p.name} as Captain, ${money(capCost(meta, "CPT", p.salary))}`} className="grid h-7 w-9 cursor-pointer place-items-center rounded-full bg-surface text-[11px] font-bold text-[#a8861a] transition hover:bg-hover">CPT</button>
                          <button type="button" onClick={() => add(p, "FLEX")} aria-label={`Add ${p.name}`} className="grid size-7 cursor-pointer place-items-center rounded-full bg-surface text-base font-semibold text-accent transition hover:bg-hover">+</button>
                        </span>
                      )}
                    </li>
                  );
                }
                return (
                  <li key={p.key} className="lg:border-b lg:border-line">
                    <button
                      type="button"
                      onClick={() => add(p)}
                      disabled={lock}
                      aria-pressed={on}
                      className={`flex w-full cursor-pointer items-center gap-2.5 px-1 py-1.5 text-left transition hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-accent/10" : ""}`}
                    >
                      <PlayerFace p={p} />
                      {info}
                      {inj && <span className="shrink-0 rounded bg-loss/15 px-1.5 py-px text-[10px] font-bold text-loss">{inj}</span>}
                      {price}
                      {lock ? (
                        <LockIcon className="size-3.5 shrink-0 text-muted" />
                      ) : (
                        <span className={`grid size-7 shrink-0 place-items-center rounded-full text-base font-semibold ${on ? "bg-accent text-white" : "bg-surface text-accent"}`}>{on ? "✓" : "+"}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      <div className="h-16" />

      <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-5xl py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-none">
          {notice && <p className="mb-1.5 text-sm text-loss" role="alert">{notice}</p>}
          <div className="flex items-center gap-3">
            <FitText min={10} className="min-w-0 flex-1 text-sm text-muted tabular-nums">
              {readOnly
                ? "View only"
                : !open
                  ? "Lineup set"
                  : meta.cap
                    ? `${open} spot${open === 1 ? "" : "s"} left · ${money(Math.max(0, Math.floor(left / open / 100) * 100))} a player`
                    : `${open} tier${open === 1 ? "" : "s"} left`}
            </FitText>
            <span className="shrink-0 text-right text-[15px] font-semibold tabular-nums">
              {meta.slots.length - open}/{meta.slots.length}
              <span role="status" aria-live="polite" className="ml-2 text-xs font-normal text-muted">{saving ? "Saving…" : ""}</span>
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

function PlayerFace({ p }: { p: PmPlayer }) {
  return p.headshot ? (
    // eslint-disable-next-line @next/next/no-img-element -- ESPN headshots, small and many
    <img src={p.headshot} alt="" width={32} height={32} loading="lazy" className={`size-8 shrink-0 bg-surface ${p.position === "DST" ? "object-contain p-0.5" : "rounded-full object-cover"}`} />
  ) : (
    <TeamLogo abbr={p.teamAbbr} className="size-8" />
  );
}
