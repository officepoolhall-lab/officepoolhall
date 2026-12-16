"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { dkLineupError, salaryUsed, slotFor, type DkMeta, type DkPlayer } from "@/lib/picksmasDk";
import { savePicksmasDkLineup } from "@/app/p/[slug]/picksmas/actions";
import { PmPlayerCard } from "./PmPlayerCard";

// One DraftKings-style lineup on My Picks (All Day, Tiers or Showdown): the roster spots across
// the top, the contest's players below (filter by spot and game, search by name). A tap fills the
// first open spot he fits, or drops him; every change saves at once and the database checks the
// cap, the spots and the locks again. In a Showdown a player goes in as Captain (1.5x salary and
// points) or in a flex spot. Every lineup locks when the pool's first game starts.

export type DkBuilderPlayer = PmPlayer & DkPlayer & { pts: number };

type SortKey = "name" | "game" | "pos" | "avg" | "value" | "salary";
/** The first tap on a column: names A–Z, games by start time, salary and averages highest first. */
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { name: 1, game: 1, pos: 1, avg: -1, value: -1, salary: -1 };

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
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(() => ({ key: meta.kind === "tiers" ? "pos" : "salary", dir: meta.kind === "tiers" ? 1 : -1 }));
  const [card, setCard] = useState<string | null>(null);

  const byKey = useMemo(() => new Map(players.map((p) => [p.key, p])), [players]);
  const gameOf = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const locked = (p: DkBuilderPlayer | undefined) => {
    const g = p && gameOf.get(p.gameId);
    return Boolean(g && (Date.parse(g.lockAt) <= now || g.status !== "scheduled"));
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
  const list = players.filter((p) => (spot === "all" || p.slots.includes(spot)) && (game === "all" || p.gameId === game) && (!q || p.name.toLowerCase().includes(q.toLowerCase())));
  /** Average points per $1,000 of salary. */
  const value = (p: DkBuilderPlayer) => (p.salary ? ((p.fppg ?? 0) * 1000) / p.salary : 0);

  const sorted = [...list].sort((a, b) => {
    const dir = sort.dir;
    const g = (p: DkBuilderPlayer) => Date.parse(gameOf.get(p.gameId)?.startAt ?? "") || 0;
    const v =
      sort.key === "name" ? a.name.localeCompare(b.name)
      : sort.key === "game" ? g(a) - g(b) || a.teamAbbr.localeCompare(b.teamAbbr)
      : sort.key === "pos" ? (meta.kind === "tiers" ? (a.tier ?? 9) - (b.tier ?? 9) : (a.position ?? "").localeCompare(b.position ?? ""))
      : sort.key === "avg" ? (a.fppg ?? -1) - (b.fppg ?? -1)
      : sort.key === "value" ? value(a) - value(b)
      : (a.salary ?? 0) - (b.salary ?? 0);
    return v * dir || (b.salary ?? 0) - (a.salary ?? 0) || a.name.localeCompare(b.name);
  });
  const head = (key: SortKey, label: string, cls = "") => (
    <button
      type="button"
      onClick={() => setSort((s0) => ({ key, dir: s0.key === key ? (-s0.dir as 1 | -1) : DEFAULT_DIR[key] }))}
      aria-label={`Sort by ${label}`}
      className={`flex cursor-pointer items-center gap-0.5 rounded px-0.5 hover:bg-hover hover:text-ink ${sort.key === key ? "text-ink" : ""} ${cls}`}
    >
      {label}
      {sort.key === key && <span aria-hidden>{sort.dir === 1 ? "▲" : "▼"}</span>}
    </button>
  );
  const sub = (p: DkBuilderPlayer, slot?: string) =>
    [p.teamAbbr, p.position, meta.cap ? money(capCost(meta, slot ?? "", p.salary)) : `Tier ${p.tier}`].filter(Boolean).join(" · ");
  // Player, (game from sm up), position or tier, average, (salary), add.
  const cols = meta.cap
    ? "grid-cols-[minmax(0,1fr)_2.25rem_2.75rem_4rem_auto] sm:grid-cols-[minmax(0,1fr)_4.5rem_2.5rem_3rem_4.25rem_auto]"
    : "grid-cols-[minmax(0,1fr)_2.25rem_2.75rem_auto] sm:grid-cols-[minmax(0,1fr)_4.5rem_2.5rem_3rem_auto]";

  const lineupPanel = (
    <section className="min-w-0 lg:sticky lg:top-4 lg:self-start">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-semibold tracking-wide text-accent uppercase">My Lineup</h2>
        <FitText min={10} className="text-right text-sm text-muted tabular-nums">
          {meta.cap ? <>Left: <span className={`font-bold ${left < 0 ? "text-loss" : "text-ink"}`}>{money(left)}</span> · </> : null}
          Pts: <span className="font-bold text-ink">{fmt(Math.round(total * 100) / 100)}</span>
        </FitText>
      </div>
      <ul className="grid gap-1.5">
        {meta.slots.map((slot, i) => {
          const p = byKey.get(lineup[i] ?? "");
          const g = p && gameOf.get(p.gameId);
          const cpt = slot === "CPT";
          return (
            <li key={i} className={`flex min-h-12 items-center gap-2 rounded-[10px] px-2 py-1.5 ${p ? "bg-[var(--pick-soft)] ring-1 ring-[var(--pick-ring)]" : "border border-dashed border-line"}`}>
              <span className={`grid h-6 w-10 shrink-0 place-items-center rounded text-[11px] font-bold ${cpt ? "bg-[#c9a227] text-white" : "bg-surface text-muted"}`}>{slot}</span>
              {p ? (
                <>
                  <button type="button" onClick={() => setCard(p.key)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded text-left hover:bg-hover">
                    <PlayerFace p={p} />
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className="block text-sm leading-tight font-semibold text-ink">{p.name}</FitText>
                      <FitText min={9} className="block text-xs text-muted">
                        {sub(p, slot)}{g ? ` · ${g.status === "final" ? "Final" : g.status === "in_progress" ? "Live" : timeOnly(g.startAt, timezone)}` : ""}
                      </FitText>
                    </span>
                  </button>
                  <span className="text-right text-sm font-bold tabular-nums">{fmt(Math.round(p.pts * (cpt ? 1.5 : 1) * 100) / 100)}</span>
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
  );

  const addButtons = (p: DkBuilderPlayer, after?: () => void) => {
    const on = lineup.includes(p.key);
    if (locked(p)) return <LockIcon className="size-3.5 shrink-0 text-muted" />;
    if (readOnly) return null;
    if (on)
      return (
        <button type="button" onClick={() => (add(p), after?.())} aria-label={`Drop ${p.name}`} className="grid h-7 min-w-7 shrink-0 cursor-pointer place-items-center rounded-full bg-[var(--pick-cell)] px-2 text-xs font-semibold text-[var(--pick-text)] transition hover:brightness-110">
          {meta.kind === "showdown" ? (lineup[0] === p.key ? "✓ CPT" : "✓ Flex") : "✓"}
        </button>
      );
    if (meta.kind === "showdown")
      return (
        <span className="flex shrink-0 gap-1">
          <button type="button" onClick={() => (add(p, "CPT"), after?.())} aria-label={`${p.name} as Captain, ${money(capCost(meta, "CPT", p.salary))}`} className="grid h-7 w-9 cursor-pointer place-items-center rounded-full bg-surface text-[11px] font-bold text-[#a8861a] transition hover:bg-hover">CPT</button>
          <button type="button" onClick={() => (add(p, "FLEX"), after?.())} aria-label={`Add ${p.name}`} className="grid size-7 cursor-pointer place-items-center rounded-full bg-surface text-base font-semibold text-accent transition hover:bg-hover">+</button>
        </span>
      );
    return (
      <button type="button" onClick={() => (add(p), after?.())} aria-label={`Add ${p.name}`} className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-surface text-base font-semibold text-accent transition hover:bg-hover">+</button>
    );
  };

  const playerPanel = (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {spots.length > 0 && (
            <>
              <button type="button" onClick={() => setSpot("all")} className={`${chipClass(spot === "all", "", "xs")} cursor-pointer`}>All</button>
              {spots.map((s0) => (
                <button key={s0} type="button" onClick={() => setSpot(s0)} className={`${chipClass(spot === s0, "", "xs")} cursor-pointer`}>
                  {meta.kind === "tiers" ? `Tier ${s0.slice(1)}` : s0}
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
        <>
          <div className={`grid ${cols} items-center gap-2 border-b border-line px-1 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase`}>
            {head("name", "Player")}
            {head("game", "Game", "hidden sm:flex")}
            {head("pos", meta.kind === "tiers" ? "Tier" : "Pos")}
            {head("avg", "Avg", "justify-self-end")}
            {meta.cap && head("salary", "Salary", "justify-self-end")}
            <span className="w-7" />
          </div>
          <ul className="divide-y divide-line border-b border-line">
            {sorted.map((p) => {
              const on = lineup.includes(p.key);
              const inj = injuryShort(p.status);
              const g = gameOf.get(p.gameId);
              return (
                <li key={p.key} className={`grid ${cols} items-center gap-2 px-1 py-1.5 ${on ? "bg-[var(--pick-soft)]" : ""} ${locked(p) ? "opacity-60" : ""}`}>
                  <button type="button" onClick={() => setCard(p.key)} className="flex min-w-0 cursor-pointer items-center gap-2 rounded text-left hover:bg-hover" aria-label={`${p.name}: stats`}>
                    <PlayerFace p={p} />
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className={`block text-sm leading-tight font-semibold text-ink`}>{p.name}</FitText>
                      <FitText min={9} className="block text-xs text-muted">
                        {p.teamAbbr}
                        {g ? <span className="sm:hidden"> · {g.away.abbr}@{g.home.abbr}</span> : ""}
                        {meta.cap && p.fppg != null && p.salary ? ` · ${value(p).toFixed(1)}x value` : ""}
                        {g && g.status !== "scheduled" ? ` · ${fmt(p.pts)} pts` : ""}
                      </FitText>
                    </span>
                    {inj && <span className="shrink-0 rounded bg-loss/15 px-1.5 py-px text-[10px] font-bold text-loss">{inj}</span>}
                  </button>
                  <FitText min={9} className="hidden text-xs text-muted sm:block">{g ? `${g.away.abbr}@${g.home.abbr}` : ""}</FitText>
                  <span className="text-xs font-semibold text-muted">{meta.kind === "tiers" ? `T${p.tier}` : p.position}</span>
                  <span className="justify-self-end text-sm tabular-nums text-muted">{p.fppg != null ? fmt(p.fppg) : "–"}</span>
                  {meta.cap && <span className="justify-self-end text-sm font-semibold tabular-nums">{money(p.salary ?? 0)}</span>}
                  <span className="flex justify-end">{addButtons(p)}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-[11px] text-muted">Avg: DraftKings points a game this season.{meta.cap ? " Value: average points per $1,000 of salary." : ""} Tap a player for his game log.</p>
        </>
      )}
    </section>
  );

  const cardPlayer = card ? byKey.get(card) : undefined;
  const cardSlot = cardPlayer ? meta.slots[lineup.indexOf(cardPlayer.key)] : undefined;

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
        {lineupPanel}
        {readOnly ? <div /> : playerPanel}
      </div>
      {cardPlayer && (
        <PmPlayerCard
          slug={slug}
          player={cardPlayer}
          sub={sub(cardPlayer, cardSlot)}
          onClose={() => setCard(null)}
          actions={addButtons(cardPlayer, () => setCard(null))}
        />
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
