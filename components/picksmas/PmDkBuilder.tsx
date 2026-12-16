"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, SectionLabel, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { dkLineupError, salaryUsed, slotFor, type DkMeta, type DkPlayer } from "@/lib/picksmasDk";
import { savePicksmasDkLineup } from "@/app/p/[slug]/picksmas/actions";
import { PmPlayerCard } from "./PmPlayerCard";
import { PmSearch } from "./PmSearch";
import { PlayerDialog } from "@/components/ProfileDialogs";

// One DraftKings-style lineup on My Picks (All Day, Tiers or Showdown). Laid out the way
// DraftKings' builder is, in the site's own style: the games across the top (tap one to show only
// its players) over the players on the right (position chips; POS, PLAYER, OPP, FPPG, SALARY,
// each column sortable; + to add), and the lineup on the left (each roster spot; salary left and
// per open spot). A + fills the first open spot he fits; with Auto advance on, the position chips
// then jump to the next open spot. Every change saves at once, and the database checks the cap,
// the spots and the locks again. In a Showdown a player goes in as Captain (1.5x salary and
// points) or in a flex spot. A player's name opens his card (season stats and recent games).
// Every lineup locks when the pool's first game starts. No scrolling inside the page.

export type DkBuilderPlayer = PmPlayer & DkPlayer & { pts: number };

type SortKey = "name" | "opp" | "pos" | "avg" | "salary";
/** The first tap on a column: names A–Z, games by start time, salary and averages highest first. */
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { name: 1, opp: 1, pos: 1, avg: -1, salary: -1 };

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** Injury tags, short. */
const injuryTag = (s: string | null) =>
  !s ? null
  : /reserve|^ir$/i.test(s) ? "IR"
  : /out/i.test(s) ? "OUT"
  : /doubt/i.test(s) ? "D"
  : /quest/i.test(s) ? "Q"
  : /day/i.test(s) ? "DTD"
  : /susp/i.test(s) ? "SUSP"
  : s.slice(0, 4).toUpperCase();
/** "Jaxon Smith-Njigba" → "J. Smith-Njigba"; "Seattle Seahawks DST" → "Seahawks DST". */
const shortName = (p: PmPlayer) => {
  if (p.position === "DST") return p.name.replace(/^.*\s(\S+\sDST)$/, "$1");
  const parts = p.name.trim().split(/\s+/);
  return parts.length < 2 ? p.name : `${parts[0]![0]}. ${parts.slice(1).join(" ")}`;
};
const capCost = (slot: string, salary: number | null) => (slot === "CPT" ? Math.ceil(((salary ?? 0) * 1.5) / 100) * 100 : (salary ?? 0));
const headRow = "border-b border-line px-1 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase";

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

  // Position chips: the roster spots (All Day: QB … FLEX, DST; Tiers: T1–T6), or in a Showdown
  // the positions on the field; then All.
  const tabs = useMemo(() => {
    if (meta.kind === "showdown") {
      // In a set order: NFL QB, RB, WR, TE, DST, PK; NBA PG, SG, SF, PF, C; anything else after.
      const ORDER = ["QB", "RB", "WR", "TE", "DST", "PK", "K", "PG", "SG", "SF", "PF", "C", "G", "F"];
      const rank = (pos: string) => (ORDER.includes(pos) ? ORDER.indexOf(pos) : ORDER.length);
      return [...new Set(players.map((p) => p.position ?? "").filter(Boolean))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    }
    return [...new Set(meta.slots)];
  }, [meta, players]);
  const firstOpenTab = (keys: string[]) => {
    if (meta.kind === "showdown") return "ALL";
    const i = keys.findIndex((k) => !k);
    return i < 0 ? "ALL" : meta.slots[i]!;
  };
  const [tab, setTab] = useState<string>(() => firstOpenTab(initial.length === meta.slots.length ? initial : empty()));
  const [auto, setAuto] = useState(true);
  const [game, setGame] = useState<string>("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(() => (meta.cap ? { key: "salary", dir: -1 } : { key: "avg", dir: -1 }));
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
    if (auto) setTab(firstOpenTab(next));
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
  /** Clear: every player who isn't locked comes out. */
  const clear = () => {
    if (readOnly) return;
    const next = lineup.map((k) => (k && locked(byKey.get(k)) ? k : ""));
    if (next.some((k, i) => k !== lineup[i])) save(next);
  };

  const used = salaryUsed(meta, lineup, byKey);
  const open = lineup.filter((k) => !k).length;
  const left = meta.cap ? meta.cap - used : 0;
  const perSpot = open ? Math.floor(left / open) : 0;
  const total = lineup.reduce((t, k, i) => t + (byKey.get(k)?.pts ?? 0) * (meta.slots[i] === "CPT" ? 1.5 : 1), 0);
  const started = games.some((g) => g.status !== "scheduled");

  const list = players.filter(
    (p) =>
      (tab === "ALL" || (meta.kind === "showdown" ? p.position === tab : p.slots.includes(tab))) &&
      (game === "all" || p.gameId === game) &&
      (!q || p.name.toLowerCase().includes(q.toLowerCase())),
  );
  const sorted = [...list].sort((a, b) => {
    const g = (p: DkBuilderPlayer) => Date.parse(gameOf.get(p.gameId)?.startAt ?? "") || 0;
    const v =
      sort.key === "name" ? shortName(a).localeCompare(shortName(b))
      : sort.key === "opp" ? g(a) - g(b) || a.teamAbbr.localeCompare(b.teamAbbr)
      : sort.key === "pos" ? (meta.kind === "tiers" ? (a.tier ?? 9) - (b.tier ?? 9) : (a.position ?? "").localeCompare(b.position ?? ""))
      : sort.key === "avg" ? (a.fppg ?? -1) - (b.fppg ?? -1)
      : (a.salary ?? 0) - (b.salary ?? 0);
    return v * sort.dir || (b.salary ?? 0) - (a.salary ?? 0) || (b.fppg ?? 0) - (a.fppg ?? 0) || a.name.localeCompare(b.name);
  });
  const head = (key: SortKey, label: string, cls = "") => (
    <button
      type="button"
      onClick={() => setSort((s0) => ({ key, dir: s0.key === key ? (-s0.dir as 1 | -1) : DEFAULT_DIR[key] }))}
      aria-label={`Sort by ${label}`}
      className={`flex cursor-pointer items-center gap-0.5 uppercase hover:text-ink ${sort.key === key ? "text-ink" : ""} ${cls}`}
    >
      {label}
      {sort.key === key && <span aria-hidden className="text-[9px]">{sort.dir === 1 ? "▲" : "▼"}</span>}
    </button>
  );

  /** "LAR @ SEA" with the player's own team in bold. */
  const opp = (p: DkBuilderPlayer) => {
    const g = gameOf.get(p.gameId);
    if (!g) return p.teamAbbr;
    const mine = (abbr: string) => (abbr === p.teamAbbr ? "font-bold text-ink" : "");
    return (
      <>
        <span className={mine(g.away.abbr)}>{g.away.abbr}</span> @ <span className={mine(g.home.abbr)}>{g.home.abbr}</span>
      </>
    );
  };
  const nameCell = (p: DkBuilderPlayer) => {
    const tag = injuryTag(p.status);
    return (
      <button type="button" onClick={() => setCard(p.key)} aria-label={`${p.name}: stats and recent games`} className="flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded text-left hover:text-accent">
        <FitText min={10} className="min-w-0 font-semibold">{shortName(p)}</FitText>
        {tag && <span className={`shrink-0 rounded px-1 py-px text-[10px] leading-tight font-bold ${tag === "Q" || tag === "DTD" || tag === "D" ? "bg-[#fdebd0] text-[#a3520a]" : "bg-loss/15 text-loss"}`}>{tag}</span>}
      </button>
    );
  };
  const addButtons = (p: DkBuilderPlayer, after?: () => void) => {
    const on = lineup.includes(p.key);
    if (locked(p)) return <LockIcon className="size-3.5 shrink-0 text-muted" />;
    if (readOnly) return null;
    const round = "grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-base leading-none font-semibold transition";
    if (on)
      return (
        <button type="button" onClick={() => (add(p), after?.())} aria-label={`Drop ${p.name}`} className={`${round} bg-[var(--pick-cell)] text-[var(--pick-text)] hover:brightness-105`}>
          ✓
        </button>
      );
    if (meta.kind === "showdown")
      return (
        <span className="flex shrink-0 gap-1">
          <button type="button" onClick={() => (add(p, "CPT"), after?.())} aria-label={`${p.name} as Captain, ${money(capCost("CPT", p.salary))}`} className="grid h-7 w-10 cursor-pointer place-items-center rounded-full bg-surface text-[11px] font-bold text-[#a8741a] transition hover:ring-1 hover:ring-accent">
            CPT
          </button>
          <button type="button" onClick={() => (add(p, "FLEX"), after?.())} aria-label={`Add ${p.name}`} className={`${round} bg-surface text-accent hover:ring-1 hover:ring-accent`}>
            +
          </button>
        </span>
      );
    return (
      <button type="button" onClick={() => (add(p), after?.())} aria-label={`Add ${p.name}`} className={`${round} bg-surface text-accent hover:ring-1 hover:ring-accent`}>
        +
      </button>
    );
  };

  const tabLabel = (t: string) => (t === "ALL" ? "All" : meta.kind === "tiers" ? `Tier ${t.slice(1)}` : t);
  const price = (p: DkBuilderPlayer, slot?: string) => (meta.cap ? money(capCost(slot ?? "", p.salary)) : `Tier ${p.tier}`);
  // Players: POS, PLAYER, OPP (from sm up), FPPG, SALARY (Tiers: the position), add.
  const cols =
    meta.kind === "showdown"
      ? "grid grid-cols-[2.25rem_minmax(0,1fr)_3rem_4rem_5.25rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_6rem_3.25rem_4.25rem_5.25rem] items-center gap-2"
      : "grid grid-cols-[2.25rem_minmax(0,1fr)_3rem_4rem_1.75rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_6rem_3.25rem_4.25rem_1.75rem] items-center gap-2";
  // Lineup: POS, PLAYER, OPP (from sm up), FPPG (points once games start), SALARY or TIER, remove.
  const lcols = "grid grid-cols-[2.5rem_minmax(0,1fr)_3rem_4rem_1.5rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_5.5rem_3rem_4rem_1.5rem] items-center gap-2";

  // The games, as tiles that wrap (no scrolling strip): All Games, then each game.
  const gameTiles = games.length > 1 && (
    <div className="mb-4 flex flex-wrap gap-2">
      <button
        type="button"
        onClick={() => setGame("all")}
        aria-pressed={game === "all"}
        className={`grid h-[3.75rem] min-w-24 cursor-pointer place-items-center rounded-lg border px-3 text-sm font-semibold transition ${game === "all" ? "border-accent bg-accent/10 text-accent" : "border-line text-ink hover:border-accent"}`}
      >
        All games ({games.length})
      </button>
      {games.map((g) => (
        <button
          key={g.id}
          type="button"
          onClick={() => setGame(game === g.id ? "all" : g.id)}
          aria-pressed={game === g.id}
          aria-label={`Only ${g.away.name} at ${g.home.name}`}
          className={`h-[3.75rem] min-w-24 cursor-pointer rounded-lg border px-2.5 text-left text-[13px] leading-tight transition ${game === g.id ? "border-accent bg-accent/10" : "border-line hover:border-accent"}`}
        >
          {[g.away, g.home].map((t) => (
            <span key={t.id} className="flex items-center gap-1.5 font-semibold">
              <TeamLogo src={t.logo} abbr={t.abbr} className="size-3.5" />
              {t.abbr}
            </span>
          ))}
          <span className="mt-0.5 block text-[11px] text-muted">{g.status === "scheduled" ? timeOnly(g.startAt, timezone) : g.status === "final" ? "Final" : "Live"}</span>
        </button>
      ))}
    </div>
  );

  const playerPanel = (
    <section className="min-w-0">
      {/* The game tiles, over the players they filter. */}
      {gameTiles}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Positions" className="flex flex-wrap gap-1">
          {[...tabs, "ALL"].map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`${chipClass(tab === t, "", "sm")} cursor-pointer`}>
              {tabLabel(t)}
            </button>
          ))}
        </div>
        <PmSearch value={q} onChange={setQ} className="w-full sm:ml-auto sm:w-56" />
      </div>
      {!players.length ? (
        <p className="py-10 text-center text-sm text-muted">The player list loads from ESPN with the games. Check back soon.</p>
      ) : (
        <>
          <div className={`${cols} ${headRow}`}>
            {head("pos", meta.kind === "tiers" ? "Tier" : "Pos")}
            {head("name", "Player")}
            {head("opp", "Opp", "hidden sm:flex")}
            {head("avg", "FPPG", "justify-self-end")}
            {meta.cap ? head("salary", "Salary", "justify-self-end") : <span className="justify-self-end">Pos</span>}
            <span />
          </div>
          {/* The players scroll on their own, so the page stays put beside the lineup. */}
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto overscroll-contain border-b border-line lg:max-h-[calc(100dvh-15rem)]">
            {sorted.map((p) => {
              return (
                <li key={p.key} className={`${cols} px-1 py-1.5 text-sm ${locked(p) ? "opacity-60" : ""}`}>
                  <span className="text-xs font-semibold text-muted">{meta.kind === "tiers" ? `T${p.tier}` : p.position}</span>
                  <span className="min-w-0">
                    {nameCell(p)}
                    <span className="block text-[11px] text-muted sm:hidden">{opp(p)}</span>
                  </span>
                  <span className="hidden text-[13px] text-muted tabular-nums sm:block">{opp(p)}</span>
                  <span className="justify-self-end tabular-nums">{p.fppg != null ? fmt(p.fppg) : "–"}</span>
                  <span className="justify-self-end font-semibold tabular-nums">{meta.cap ? money(p.salary ?? 0) : <span className="text-xs text-muted">{p.position}</span>}</span>
                  <span className="flex justify-end">{addButtons(p)}</span>
                </li>
              );
            })}
            {!sorted.length && <li className="px-1 py-6 text-center text-sm text-muted">No players match.</li>}
          </ul>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            {!readOnly && meta.kind !== "showdown" ? (
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="size-4 accent-[var(--accent)]" />
                Auto advance positions
              </label>
            ) : (
              <span />
            )}
            <span>FPPG: fantasy points a game this season. Tap a name for his game log.</span>
          </div>
        </>
      )}
    </section>
  );

  const lineupPanel = (
    <section className="min-w-0 lg:sticky lg:top-4 lg:self-start">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <SectionLabel className="!text-sm lg:!text-base">My Lineup</SectionLabel>
        <span className="text-[13px] text-muted tabular-nums">
          {meta.cap ? (
            <>
              Avg. left per player <b className={left < 0 ? "text-loss" : "text-ink"}>{money(perSpot)}</b>
              <span className="mx-1.5 text-faint">·</span>
              Salary left <b className={left < 0 ? "text-loss" : "text-ink"}>{money(left)}</b>
            </>
          ) : (
            <>
              <b className="text-ink">{meta.slots.length - open}</b> of {meta.slots.length} picked
            </>
          )}
          {started && (
            <>
              <span className="mx-1.5 text-faint">·</span>
              Pts <b className="text-ink">{fmt(Math.round(total * 100) / 100)}</b>
            </>
          )}
        </span>
      </div>
      <div className={`${lcols} ${headRow}`}>
        <span>Pos</span>
        <span>Player</span>
        <span className="hidden sm:block">Opp</span>
        <span className="justify-self-end">{started ? "Pts" : "FPPG"}</span>
        <span className="justify-self-end">{meta.cap ? "Salary" : "Tier"}</span>
        <span />
      </div>
      <ul className="divide-y divide-line border-b border-line">
        {meta.slots.map((slot, i) => {
          const p = byKey.get(lineup[i] ?? "");
          const cpt = slot === "CPT";
          return (
            <li key={i} className={`${lcols} min-h-10 px-1 py-1.5 text-sm`}>
              <span className={`text-xs font-bold ${cpt ? "text-[#a8741a]" : "text-ink"}`}>{meta.kind === "tiers" ? `T${slot.slice(1)}` : slot}</span>
              {p ? (
                <>
                  <span className="min-w-0">
                    {nameCell(p)}
                    <span className="block text-[11px] text-muted sm:hidden">{opp(p)}</span>
                  </span>
                  <span className="hidden text-[13px] text-muted tabular-nums sm:block">{opp(p)}</span>
                  <span className="justify-self-end tabular-nums">{started ? fmt(Math.round(p.pts * (cpt ? 1.5 : 1) * 100) / 100) : p.fppg != null ? fmt(p.fppg) : "–"}</span>
                  <span className="justify-self-end font-semibold tabular-nums">{meta.cap ? price(p, slot) : `T${p.tier}`}</span>
                  <span className="flex justify-end">
                    {locked(p) ? (
                      <LockIcon className="size-3.5 text-muted" />
                    ) : (
                      !readOnly && (
                        <button type="button" onClick={() => drop(i)} aria-label={`Drop ${p.name}`} className="grid size-6 cursor-pointer place-items-center rounded-full text-muted transition hover:text-ink">
                          ×
                        </button>
                      )
                    )}
                  </span>
                </>
              ) : (
                <span className="col-span-3 text-[13px] text-faint sm:col-span-4">{cpt ? "Captain · 1.5x salary and points" : ""}</span>
              )}
            </li>
          );
        })}
      </ul>
      {notice && (
        <p className="mt-2 text-sm text-loss" role="alert">
          {notice}
        </p>
      )}
      {!readOnly && (
        <div className="mt-2 flex items-center justify-between gap-3">
          <button type="button" onClick={clear} disabled={!lineup.some(Boolean)} className="cursor-pointer rounded px-1 text-sm text-muted transition hover:text-ink disabled:cursor-default disabled:opacity-50">
            Clear lineup
          </button>
          <span role="status" aria-live="polite" className="text-xs text-muted">
            {saving ? "Saving…" : !open ? "Lineup set" : `${open} spot${open === 1 ? "" : "s"} left`}
          </span>
        </div>
      )}
    </section>
  );

  const cardPlayer = card ? byKey.get(card) : undefined;
  const cardSlot = cardPlayer ? meta.slots[lineup.indexOf(cardPlayer.key)] : undefined;

  return (
    <>
      {/* Wide screens: no wider than DraftKings' own builder (72rem), so the columns sit close together. */}
      <div className="grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-8">
        {/* The lineup on the left (first on phones), the games and players on the right. */}
        {lineupPanel}
        {readOnly ? null : playerPanel}
      </div>
      {/* A player's game log with each game's fantasy points, as in the college pools' player
          pop-up; a team defense (no ESPN game log) gets the short card. */}
      {cardPlayer &&
        (cardPlayer.position === "DST" ? (
          <PmPlayerCard
            slug={slug}
            player={cardPlayer}
            sub={[cardPlayer.teamAbbr, cardPlayer.position, price(cardPlayer, cardSlot)].filter(Boolean).join(" · ")}
            onClose={() => setCard(null)}
            actions={addButtons(cardPlayer, () => setCard(null))}
          />
        ) : (
          <PlayerDialog
            sport={cardPlayer.league}
            id={cardPlayer.espnId}
            name={cardPlayer.name}
            fantasy
            sub={meta.cap ? `Salary ${price(cardPlayer, cardSlot)}` : `Tier ${cardPlayer.tier}`}
            onClose={() => setCard(null)}
            actions={addButtons(cardPlayer, () => setCard(null))}
          />
        ))}
    </>
  );
}
