"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, SectionLabel, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { dkLineupError, salaryUsed, slotFor, type DkMeta, type DkPlayer } from "@/lib/picksmasDk";
import { savePicksmasDkLineup } from "@/app/p/[slug]/picksmas/actions";
import { PmPlayerCard } from "./PmPlayerCard";
import { PmSearch } from "./PmSearch";
import { PlayerDialog } from "@/components/ProfileDialogs";
import { PmPickSheet, slotName } from "./PmPickSheet";
import { PmPlayerGamePanel, PmToggle, ToggleArrow } from "./PmGameLogLine";
import { useFitScreen } from "./useFitScreen";

// One DraftKings-style lineup on My Picks (All Day, Tiers or Showdown). Laid out the way
// DraftKings' builder is, in the site's own style: the games across the top (tap one to show only
// its players) over the players on the right (position chips; POS, PLAYER, OPP, FPPG, SALARY,
// each column sortable; + to add), and the lineup on the left (each roster spot; salary left and
// per open spot). A + fills the first open spot he fits; with Auto advance on, the position chips
// then jump to the next open spot. Every change saves at once, and the database checks the cap,
// the spots and the locks again. In a Showdown a player goes in as Captain (1.5x salary and
// points) or in a flex spot. A player's name opens his card (season stats and recent games).
// Each player locks when his game starts. On a desktop or laptop the player list
// scrolls on its own and ends at the bottom of the window, so the page itself doesn't scroll.
// On phones it works the way the DraftKings app does: the lineup first, one row per spot
// ("QB · Select Quarterback"); tap a spot for a full-screen list of only the players who fit it,
// tap + and he goes in that spot and you're back at the lineup. A bar along the bottom keeps the
// spots filled and the salary left in view.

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
  owned = null,
  lines = {},
}: {
  slug: string;
  meta: DkMeta;
  games: PmGame[];
  players: DkBuilderPlayer[];
  initial: string[];
  timezone: string;
  readOnly: boolean;
  /** Each started player's ownership across the pool (percent). */
  owned?: Record<string, number> | null;
  /** Each lineup player's line in his game so far (the pool's box scores), for his drop-down. */
  lines?: Record<string, Record<string, number>>;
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
  // Phones: the lineup spot whose player list is open (full screen), or null for the lineup.
  const [pick, setPick] = useState<number | null>(null);
  const closePick = useCallback(() => setPick(null), []);
  const listRef = useRef<HTMLUListElement>(null);
  useFitScreen(listRef);

  const byKey = useMemo(() => new Map(players.map((p) => [p.key, p])), [players]);
  const gameOf = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const locked = (p: DkBuilderPlayer | undefined) => {
    const g = p && gameOf.get(p.gameId);
    return Boolean(g && (Date.parse(g.lockAt) <= now || g.status !== "scheduled"));
  };

  const save = (next: string[]): boolean => {
    const err = dkLineupError(meta, next, byKey);
    if (err) {
      setNotice(err);
      return false;
    }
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
    return true;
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
  /** Phones: put a player in the spot whose list is open (moving him if he's in another spot). */
  const putAt = (p: DkBuilderPlayer, i: number) => {
    if (readOnly || locked(p)) return;
    const cur = byKey.get(lineup[i] ?? "");
    if (cur && cur.key !== p.key && locked(cur)) return setNotice(`${cur.name} is locked in that spot.`);
    const next = lineup.map((k) => (k === p.key ? "" : k));
    next[i] = p.key;
    if (save(next)) setPick(null);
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
  const sortPlayers = (xs: DkBuilderPlayer[]) => [...xs].sort((a, b) => {
    const g = (p: DkBuilderPlayer) => Date.parse(gameOf.get(p.gameId)?.startAt ?? "") || 0;
    const v =
      sort.key === "name" ? shortName(a).localeCompare(shortName(b))
      : sort.key === "opp" ? g(a) - g(b) || a.teamAbbr.localeCompare(b.teamAbbr)
      : sort.key === "pos" ? (meta.kind === "tiers" ? (a.tier ?? 9) - (b.tier ?? 9) : (a.position ?? "").localeCompare(b.position ?? ""))
      : sort.key === "avg" ? (a.fppg ?? -1) - (b.fppg ?? -1)
      : (a.salary ?? 0) - (b.salary ?? 0);
    return v * sort.dir || (b.salary ?? 0) - (a.salary ?? 0) || (b.fppg ?? 0) - (a.fppg ?? 0) || a.name.localeCompare(b.name);
  });
  const sorted = sortPlayers(list);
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
  /** His game's start ("12:00 PM"), or Live / Final once it's under way. */
  const startOf = (p: DkBuilderPlayer) => {
    const g = gameOf.get(p.gameId);
    return !g ? "" : g.status === "scheduled" ? timeOnly(g.startAt, timezone) : g.status === "final" ? "Final" : "Live";
  };
  /** The OPP column on wider screens: the matchup, its start time under it. */
  const oppCell = (p: DkBuilderPlayer) => (
    <span className="hidden min-w-0 text-[13px] leading-tight text-muted tabular-nums sm:block">
      <span className="block whitespace-nowrap">{opp(p)}</span>
      <span className="block text-[11px] whitespace-nowrap">{startOf(p)}</span>
    </span>
  );
  /** A player's ownership across the pool, once it locks. */
  const ownTag = (p: DkBuilderPlayer, inline = false) =>
    owned && owned[p.key] !== undefined ? (
      <span className={`${inline ? "ml-1.5" : "mt-0.5"} inline-block rounded bg-accent/10 px-1 text-[10px] font-semibold text-accent tabular-nums`} title="Share of the pool's lineups with him">
        {owned[p.key]}% owned
      </span>
    ) : null;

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
  const gameButtons = (
    <>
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
    </>
  );
  const gameTiles = games.length > 1 && <div className="mb-4 flex flex-wrap gap-2">{gameButtons}</div>;

  const playerPanel = (
    <section className="hidden min-w-0 lg:block">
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
          <ul ref={listRef} className="max-h-[calc(100dvh-15rem)] divide-y divide-line overflow-y-auto overscroll-contain border-b border-line">
            {sorted.map((p) => {
              return (
                <li key={p.key} className={`${cols} px-1 py-1.5 text-sm ${locked(p) ? "opacity-60" : ""}`}>
                  <span className="text-xs font-semibold text-muted">{meta.kind === "tiers" ? `T${p.tier}` : p.position}</span>
                  <span className="min-w-0">
                    {nameCell(p)}
                    <span className="block text-[11px] whitespace-nowrap text-muted sm:hidden">{opp(p)} · {startOf(p)}</span>
                  </span>
                  {oppCell(p)}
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
    <section className="hidden min-w-0 lg:sticky lg:top-4 lg:block lg:self-start">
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
          const pg = p ? gameOf.get(p.gameId) : undefined;
          // Once his game starts: click his row for his line in it (his name still opens his card).
          if (p && pg && pg.status !== "scheduled")
            return (
              <li key={i}>
                <PmToggle
                  enabled
                  rowClassName={`${lcols} min-h-10 px-1 py-1.5 text-sm`}
                  summary={
                    <>
                      <span className={`text-xs font-bold ${cpt ? "text-[#a8741a]" : "text-ink"}`}>{meta.kind === "tiers" ? `T${slot.slice(1)}` : slot}</span>
                      <span className="min-w-0">
                        {nameCell(p)}
                        <span className="block text-[11px] whitespace-nowrap text-muted sm:hidden">{opp(p)} · {startOf(p)}</span>
                        {ownTag(p)}
                      </span>
                      {oppCell(p)}
                      <span className="justify-self-end font-semibold tabular-nums">{fmt(Math.round(p.pts * (cpt ? 1.5 : 1) * 100) / 100)}</span>
                      <span className="justify-self-end font-semibold tabular-nums">{meta.cap ? price(p, slot) : `T${p.tier}`}</span>
                      <span className="flex justify-end">
                        <ToggleArrow />
                      </span>
                    </>
                  }
                >
                  <PmPlayerGamePanel p={p} g={pg} line={lines[p.key]} slug={slug} back={`/p/${slug}/picks`} className="px-1 pb-2" />
                </PmToggle>
              </li>
            );
          return (
            <li key={i} className={`${lcols} min-h-10 px-1 py-1.5 text-sm`}>
              <span className={`text-xs font-bold ${cpt ? "text-[#a8741a]" : "text-ink"}`}>{meta.kind === "tiers" ? `T${slot.slice(1)}` : slot}</span>
              {p ? (
                <>
                  <span className="min-w-0">
                    {nameCell(p)}
                    <span className="block text-[11px] whitespace-nowrap text-muted sm:hidden">{opp(p)} · {startOf(p)}</span>
                    {ownTag(p)}
                  </span>
                  {oppCell(p)}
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
      {/* The lineup's total, once its games start. */}
      {started && (
        <div className={`${lcols} border-b-2 border-accent px-1 py-2 text-sm`}>
          <span className="col-span-2 text-xs font-bold tracking-wide uppercase">Total points</span>
          <span className="hidden sm:block" />
          <span className="justify-self-end text-base font-extrabold tabular-nums">{fmt(Math.round(total * 100) / 100)}</span>
          <span />
          <span />
        </div>
      )}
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

  // ---- Phones ----
  const face = (p: DkBuilderPlayer) =>
    p.headshot ? (
      // eslint-disable-next-line @next/next/no-img-element -- ESPN headshots, small and many
      <img src={p.headshot} alt="" width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded-full bg-surface object-cover" />
    ) : (
      <TeamLogo abbr={p.teamAbbr} className="size-10" />
    );
  const when = startOf;
  const pointsOrAvg = (p: DkBuilderPlayer, slot: string) =>
    started ? `${fmt(Math.round(p.pts * (slot === "CPT" ? 1.5 : 1) * 100) / 100)} pts` : `FPPG ${p.fppg != null ? fmt(p.fppg) : "–"}`;
  const spotLabel = (slot: string) => (meta.kind === "tiers" ? `T${slot.slice(1)}` : slot);

  // The lineup: one row per spot. An empty spot reads "Select Quarterback" and opens its list;
  // a filled one shows the player (tap to swap him, × to drop him).
  const phoneLineup = (
    <section className="min-w-0 lg:hidden">
      <SectionLabel className="mb-2 !text-sm">My Lineup</SectionLabel>
      <ul className="grid gap-2">
        {meta.slots.map((slot, i) => {
          const p = byKey.get(lineup[i] ?? "");
          const cpt = slot === "CPT";
          const lock = p ? locked(p) : false;
          const pg = p ? gameOf.get(p.gameId) : undefined;
          // Once his game starts: tap him for his line in it.
          if (p && pg && pg.status !== "scheduled")
            return (
              <li key={i} className="rounded-[10px] border border-line">
                <PmToggle
                  enabled
                  rowClassName="flex min-h-16 items-center gap-3 px-3 py-2"
                  summary={
                    <>
                      <span className={`w-11 shrink-0 text-lg font-bold ${cpt ? "text-[#a8741a]" : "text-ink"}`}>{spotLabel(slot)}</span>
                      {face(p)}
                      <span className="min-w-0 flex-1">
                        <FitText min={10} className="row-name block text-[15px] leading-tight font-semibold text-ink transition">{p.name}</FitText>
                        <FitText min={8} className="block text-xs whitespace-nowrap text-muted tabular-nums">
                          {opp(p)} · {when(p)}
                          {ownTag(p, true)}
                        </FitText>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className="block text-[15px] font-bold">{fmt(Math.round(p.pts * (cpt ? 1.5 : 1) * 100) / 100)}</span>
                        <span className="block text-[11px] text-muted">{meta.cap ? price(p, slot) : `Tier ${p.tier}`}</span>
                      </span>
                      <ToggleArrow />
                    </>
                  }
                >
                  <PmPlayerGamePanel p={p} g={pg} line={lines[p.key]} slug={slug} back={`/p/${slug}/picks`} className="px-3 pb-3" />
                </PmToggle>
              </li>
            );
          return (
            <li key={i} className={`flex min-h-16 items-center gap-3 rounded-[10px] border px-3 py-2 ${p ? "border-line" : "border-dashed border-line"}`}>
              <span className={`w-11 shrink-0 text-lg font-bold ${cpt ? "text-[#a8741a]" : "text-ink"}`}>{spotLabel(slot)}</span>
              {p ? (
                <>
                  <button
                    type="button"
                    disabled={readOnly || lock}
                    onClick={() => setPick(i)}
                    aria-label={`${slotName(slot)}: ${p.name}. Tap to swap.`}
                    className="row-link flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left disabled:cursor-default"
                  >
                    {face(p)}
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className="row-name block text-[15px] leading-tight font-semibold text-ink transition">{p.name}</FitText>
                      {/* The game and its start on one line, shrinking to fit. */}
                      <FitText min={8} className="block text-xs whitespace-nowrap text-muted tabular-nums">
                        {opp(p)} · {when(p)}
                        {ownTag(p, true)}
                      </FitText>
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      <span className="block text-sm font-semibold">{meta.cap ? price(p, slot) : `Tier ${p.tier}`}</span>
                      <span className="block text-[11px] text-muted">{pointsOrAvg(p, slot)}</span>
                    </span>
                  </button>
                  {lock ? (
                    <LockIcon className="size-3.5 shrink-0 text-muted" />
                  ) : (
                    !readOnly && (
                      <button type="button" onClick={() => drop(i)} aria-label={`Drop ${p.name}`} className="-mr-1 grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-lg text-muted transition hover:text-accent">
                        ×
                      </button>
                    )
                  )}
                </>
              ) : readOnly ? (
                <span className="text-[13px] text-faint">Empty</span>
              ) : (
                <button type="button" onClick={() => setPick(i)} className="row-link flex min-h-12 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left">
                  <span className="row-name text-[13px] font-medium tracking-wide text-muted uppercase transition">
                    Select {slotName(slot)}
                    {cpt && <span className="block text-[11px] tracking-normal normal-case">1.5x salary and points</span>}
                  </span>
                  <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-faint" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {/* The lineup's total under the spots, once its games start. */}
      {started && (
        <div className="mt-2 flex items-baseline justify-between rounded-[10px] border-2 border-accent px-3 py-2.5">
          <span className="text-xs font-bold tracking-wide uppercase">Total points</span>
          <span className="text-xl font-extrabold tabular-nums">{fmt(Math.round(total * 100) / 100)}</span>
        </div>
      )}
    </section>
  );

  // The full-screen list for one spot: only the players who fit it.
  const pickSlot = pick != null ? meta.slots[pick] : undefined;
  // Sorted the same way as the desktop list, but by the spot, not the position chips.
  const sheetList = pickSlot
    ? sortPlayers(players.filter((p) => (meta.kind === "showdown" || p.slots.includes(pickSlot)) && (game === "all" || p.gameId === game) && (!q || p.name.toLowerCase().includes(q.toLowerCase()))))
    : [];
  const sortValue = `${sort.key}:${sort.dir}`;
  const sheet = pick != null && pickSlot && (
    <PmPickSheet title={`Pick a ${slotName(pickSlot)}`} onClose={closePick}>
      <PmSearch value={q} onChange={setQ} className="mb-3 w-full" />
      {/* The games on one line; swipe for more. */}
      {games.length > 1 && <div className="-mx-3 mb-3 flex gap-2 overflow-x-auto overscroll-x-contain px-3 pb-1 [&>*]:shrink-0">{gameButtons}</div>}
      <label className="mb-1 flex items-center justify-center gap-2 border-y border-line py-2 text-[13px] font-medium tracking-wide text-muted uppercase">
        <span className="sr-only">Sort players</span>
        <select
          value={sortValue}
          onChange={(e) => {
            const [key, dir] = e.target.value.split(":");
            setSort({ key: key as SortKey, dir: Number(dir) as 1 | -1 });
          }}
          style={{ background: "none" }}
          className="cursor-pointer appearance-none border-0 text-center uppercase text-ink outline-none hover:text-accent"
        >
          {meta.cap && <option value="salary:-1">Salary: high to low</option>}
          {meta.cap && <option value="salary:1">Salary: low to high</option>}
          <option value="avg:-1">FPPG: high to low</option>
          <option value="opp:1">Game time</option>
          <option value="name:1">Name: A to Z</option>
        </select>
        <span aria-hidden className="text-[10px] text-ink">▼</span>
      </label>
      {pickSlot === "CPT" && <p className="py-1 text-center text-xs text-muted">Your Captain costs 1.5x and scores 1.5x.</p>}
      <ul className="divide-y divide-line">
        {sheetList.map((p) => {
          const lock = locked(p);
          const here = lineup[pick] === p.key;
          const elsewhere = !here && lineup.includes(p.key);
          return (
            <li key={p.key} className={`flex items-center gap-3 py-2.5 ${lock ? "opacity-60" : ""}`}>
              {face(p)}
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 text-xs font-bold text-muted">{p.position}</span>
                  {nameCell(p)}
                </span>
                <span className="block text-xs text-muted">{opp(p)}</span>
                <span className="block text-xs text-muted">{when(p)}</span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block text-[15px] font-bold">{meta.cap ? money(capCost(pickSlot, p.salary)) : `Tier ${p.tier}`}</span>
                <span className="block text-xs text-muted">
                  FPPG <b className="text-ink">{p.fppg != null ? fmt(p.fppg) : "–"}</b>
                </span>
              </span>
              {lock ? (
                <LockIcon className="size-4 shrink-0 text-muted" />
              ) : here || elsewhere ? (
                <button type="button" onClick={() => add(p)} aria-label={`Drop ${p.name}`} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-[var(--pick-cell)] text-lg font-semibold text-[var(--pick-text)] transition hover:brightness-105">
                  ✓
                </button>
              ) : (
                <button type="button" onClick={() => putAt(p, pick)} aria-label={`Add ${p.name} as ${slotName(pickSlot)}`} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-surface text-xl leading-none font-semibold text-accent transition hover:ring-1 hover:ring-accent">
                  +
                </button>
              )}
            </li>
          );
        })}
        {!sheetList.length && <li className="py-8 text-center text-sm text-muted">No players match.</li>}
      </ul>
    </PmPickSheet>
  );

  // Along the bottom on phones (over the list too): spots filled, salary left, and per open spot.
  // Players still to finish (for the bar once games are under way).
  const toFinish = lineup.filter((k) => {
    const p = byKey.get(k);
    return p && gameOf.get(p.gameId)?.status !== "final";
  }).length;
  const phoneBar = (!readOnly || started) && (
    <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-[45] border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <div className="px-[max(1rem,env(safe-area-inset-left))] py-2 text-sm tabular-nums">
        {notice && (
          <p className="mb-1 text-loss" role="alert">
            {notice}
          </p>
        )}
        {started ? (
          // Once games start: the lineup's total, and how many players are still to finish.
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted">
              {toFinish ? (
                <>
                  <b className="text-ink">{toFinish}</b> player{toFinish === 1 ? "" : "s"} left
                </>
              ) : (
                "All finished"
              )}
            </span>
            <span className="flex items-baseline gap-2">
              <span className="text-xs font-bold tracking-wide text-muted uppercase">Total points</span>
              <span className="text-xl font-extrabold text-ink">{fmt(Math.round(total * 100) / 100)}</span>
            </span>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">
                Spots filled <b className="text-ink">{meta.slots.length - open}/{meta.slots.length}</b>
              </span>
              {meta.cap ? (
                <span className="text-muted">
                  Salary left <b className={left < 0 ? "text-loss" : "text-ink"}>{money(left)}</b>
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-3 text-xs">
              <button type="button" onClick={clear} disabled={!lineup.some(Boolean)} className="cursor-pointer text-muted transition hover:text-accent disabled:cursor-default disabled:opacity-50">
                Clear lineup
              </button>
              <span role="status" aria-live="polite" className="text-muted">
                {saving ? "Saving…" : meta.cap && open ? <>Avg. left per player <b className={left < 0 ? "text-loss" : "text-ink"}>{money(perSpot)}</b></> : !open ? "Lineup set" : ""}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );

  const cardPlayer = card ? byKey.get(card) : undefined;
  const cardSlot = cardPlayer ? meta.slots[lineup.indexOf(cardPlayer.key)] : undefined;

  return (
    <>
      {/* Wide screens: no wider than DraftKings' own builder (72rem), centred, so the columns sit
          close together. data-fit-screen trims the page's bottom padding on desktop, so the
          player list can end at the bottom of the window. */}
      <div data-fit-screen className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-8">
        {/* Phones: the lineup only (players open per spot). Wider: the lineup on the left, the games and players on the right. */}
        {phoneLineup}
        {lineupPanel}
        {readOnly ? null : playerPanel}
      </div>
      {sheet}
      {phoneBar}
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
