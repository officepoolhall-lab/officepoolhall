import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { FitText } from "@/components/FitText";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { SettingRow, SettingsSection, settingInput } from "@/components/SettingsUI";
import { Empty, Medal, SectionLabel, TeamLogo } from "@/components/ui";
import { PickXBracket } from "@/components/pickx/PickXBracket";
import { addCalcuttaTestEntries, bundleLots, loadPastTournament, removeCalcuttaTestEntries, reorderLots, saveCalcuttaSettings, sellLot, unbundleLot, unsellLot } from "@/app/p/[slug]/calcutta/actions";
import { playInName, seedOf } from "@/lib/bracket";
import { ROUND_LABELS, money, payoutTotal, roundGames, type LotResult } from "@/lib/calcutta";
import { getCalcutta, spotTeams } from "@/lib/calcuttaData";
import { isSiteOwner } from "@/lib/siteOwner";
import { getLiveBracket } from "@/lib/tourneyLive";
import type { PoolBase } from "@/lib/pool";
import type { Bracket } from "@/lib/brackets";

// The pages of an NCAA Tournament Calcutta (settings.format = "calcutta"): Home, Auction (every
// lot, its buyers and price; the commissioner records sales here), Standings and Bracket, and
// the rules on Commissioner → Settings. The auction itself happens live; the site keeps the books.

const tzOf = (ctx: PoolBase) => ((ctx.pool.settings as { timezone?: string } | null)?.timezone ?? "America/Chicago");
const NO_FIELD = "The teams load from ESPN once the field is announced on Selection Sunday (March 14). The auction can start then.";
const pct = (n: number) => `${Math.round(n * 100) / 100}%`;

/** A lot in words and logos: one team (seed, name), an Opening Round spot ("A / B"), or a bundle. */
function LotName({ lot, bracket, compact = false }: { lot: LotResult; bracket: Bracket | null; compact?: boolean }) {
  if (lot.slots.length > 1 || lot.label) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface text-[10px] font-bold text-muted">{lot.slots.length}</span>
        <FitText min={10} className="font-semibold">{lot.label ?? `${lot.slots.length} teams`}</FitText>
      </span>
    );
  }
  const spot = spotTeams(bracket, lot.slots[0]);
  const region = bracket?.regions[Math.floor(lot.slots[0] / 16)] ?? "";
  const name = spot.teams.length ? spot.teams.map((t) => t.short_name ?? t.name).join(" / ") : "To be set";
  return (
    <span className="flex min-w-0 items-center gap-2">
      <TeamLogo src={spot.teams.length === 1 ? spot.teams[0].logo_url : null} abbr={spot.teams.length === 1 ? spot.teams[0].abbreviation : String(seedOf(lot.slots[0]))} className="size-7" />
      <span className="min-w-0">
        <FitText min={10} className="font-semibold">
          <span className="mr-1 text-muted tabular-nums">{seedOf(lot.slots[0])}</span>
          {name}
        </FitText>
        {!compact && <span className="block text-[11px] text-muted">{[region, spot.playIn ? playInName(bracket?.firstFour.length ?? 0) : null].filter(Boolean).join(" · ")}</span>}
      </span>
    </span>
  );
}

/** One buyer line of the sale form: who, and their share when the lot is shared. */
function OwnerRow({ k, lot, members }: { k: number; lot: LotResult; members: [string, string][] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select name={`owner_${k}`} required={k === 0} defaultValue={lot.owners[k]?.userId ?? ""} aria-label={k ? `Co-owner ${k}` : "Buyer"} className={`${settingInput} w-52`}>
        <option value="">{k ? "Add a co-owner…" : "Buyer…"}</option>
        {members.map(([id, name]) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </select>
      <span className="flex items-center gap-1 text-sm text-muted">
        <input name={`share_${k}`} inputMode="decimal" defaultValue={lot.owners[k] && lot.owners.length > 1 ? lot.owners[k].share : ""} placeholder={k ? "%" : "100%"} aria-label={`Share ${k + 1}`} className={`${settingInput} w-20`} />
        share
      </span>
    </div>
  );
}

function Owners({ lot, names }: { lot: LotResult; names: Map<string, string> }) {
  if (!lot.owners.length) return <span className="text-muted">—</span>;
  return <>{lot.owners.map((o) => `${names.get(o.userId) ?? "Former member"}${o.share < 100 ? ` (${pct(o.share)})` : ""}`).join(", ")}</>;
}

// ---------------------------------------------------------------------------------------------
// Home

export async function CalcuttaHome({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getCalcutta(ctx);
  const now = Date.now(); // eslint-disable-line react-hooks/purity -- render-time snapshot
  const me = d.owners.find((o) => o.userId === ctx.entryUserId);
  const mine = d.lots.filter((l) => l.owners.some((o) => o.userId === ctx.entryUserId));
  const stat = "mt-0.5 text-3xl font-extrabold tracking-[-0.03em] tabular-nums";
  return (
    <div className="space-y-6">
      <AutoRefresh active={d.sold < d.lots.length || d.started} seconds={30} />
      <PoolPageHeader title={ctx.pool.name} now={now} timezone={tzOf(ctx)} />
      {!d.bracket ? (
        <Empty>{NO_FIELD}</Empty>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-4 sm:grid-cols-4 [&>*]:min-w-0">
            <div><FitText min={9} className="text-xs text-muted">Pot</FitText><FitText min={16} className={stat}>{money(d.pot)}</FitText></div>
            <div><FitText min={9} className="text-xs text-muted">Sold</FitText><div className={stat}>{d.sold}<span className="text-muted">/{d.lots.length}</span></div></div>
            {me && <div><FitText min={9} className="text-xs text-muted">My Spend</FitText><FitText min={16} className={stat}>{money(me.spent)}</FitText></div>}
            {me && <div><FitText min={9} className="text-xs text-muted">My Winnings</FitText><FitText min={16} className={`${stat} ${me.won > 0 ? "text-win" : ""}`}>{money(me.won)}</FitText></div>}
          </section>
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <SectionLabel>My Teams</SectionLabel>
              {mine.length ? (
                <ul className="mt-2 divide-y divide-line">
                  {mine.map((l) => {
                    const share = l.owners.find((o) => o.userId === ctx.entryUserId)!.share;
                    return (
                      <li key={l.id} className={`flex items-center gap-3 py-2 text-sm ${l.alive ? "" : "opacity-50"}`}>
                        <span className="min-w-0 flex-1"><LotName lot={l} bracket={d.bracket} /></span>
                        <span className="text-right tabular-nums">
                          <span className="block font-semibold">{money((l.winnings * share) / 100)}</span>
                          <span className="block text-[11px] text-muted">paid {money(((l.price ?? 0) * share) / 100)}{share < 100 ? ` · ${pct(share)}` : ""}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-muted">No teams yet. <Link href={`/p/${slug}/auction`} className="font-semibold text-accent hover:underline">See the auction</Link></p>
              )}
            </section>
            <section>
              <SectionLabel>Standings</SectionLabel>
              <ol className="mt-2 divide-y divide-line">
                {d.owners.filter((o) => o.lots.length).slice(0, 10).map((o) => (
                  <li key={o.userId} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-6 text-muted tabular-nums">{o.rank}</span>
                    <FitText min={10} className={`min-w-0 flex-1 font-semibold ${o.userId === ctx.entryUserId ? "text-accent" : ""}`}>{o.name}</FitText>
                    <span className={`tabular-nums font-semibold ${o.net > 0 ? "text-win" : o.net < 0 ? "text-loss" : ""}`}>{o.net > 0 ? "+" : ""}{money(o.net)}</span>
                  </li>
                ))}
              </ol>
              <Link href={`/p/${slug}/standings`} className="mt-2 inline-block text-sm font-semibold text-accent hover:underline">All standings</Link>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Auction: every lot; the commissioner records sales here

export async function CalcuttaAuctionPage({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getCalcutta(ctx);
  const now = Date.now(); // eslint-disable-line react-hooks/purity -- render-time snapshot
  const commish = Boolean(ctx.isCommissioner);
  const members = [...d.names].sort((a, b) => a[1].localeCompare(b[1]));
  const next = d.lots.find((l) => l.price === null);
  return (
    <div data-wide className="space-y-4">
      {/* Everyone else's view follows the sales as they're entered. */}
      <AutoRefresh active={!commish && d.sold < d.lots.length} seconds={10} />
      <PoolPageHeader title="Auction" now={now} timezone={tzOf(ctx)} />
      {!d.bracket ? (
        <>
          <Empty>{NO_FIELD}</Empty>
          {commish && isSiteOwner(ctx.user.email) && (
            <SettingsSection title="Rehearse" description="Site owner only. Load a past tournament from ESPN (its field and results) to try the auction and the payouts.">
              <ActionForm action={loadPastTournament.bind(null, slug)} className="flex flex-wrap items-center gap-2 py-3">
                <select name="year" defaultValue="2026" aria-label="Year" className={`${settingInput} w-28`}>
                  {[2026, 2025, 2024].map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
                <SubmitButton kind="secondary" pending="Loading…">Load tournament</SubmitButton>
              </ActionForm>
            </SettingsSection>
          )}
        </>
      ) : (
        <>
          <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-bg/90 px-4 py-2 text-sm backdrop-blur">
            <span>Pot <b className="tabular-nums">{money(d.pot)}</b></span>
            <span>Sold <b className="tabular-nums">{d.sold}/{d.lots.length}</b></span>
            {next && <span className="min-w-0">Up next: <b>{next.label ?? spotTeams(d.bracket, next.slots[0]).teams.map((t) => t.short_name ?? t.name).join(" / ")}</b></span>}
          </div>
          {commish && (
            <p className="text-sm text-muted">
              Tap a lot to record its sale: the buyer (or up to four, with their shares) and the price. Buyers have to join the pool first
              (<Link href={`/p/${slug}/admin/roster`} className="font-semibold text-accent hover:underline">invite link</Link>).
            </p>
          )}
          <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-3 border-b border-line pb-2 text-[11px] font-semibold tracking-wide text-muted uppercase sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,14rem)_6rem_6rem]">
            <span>#</span>
            <span>Team</span>
            <span className="hidden sm:block">Owners</span>
            <span className="text-right">Price</span>
            <span className="hidden text-right sm:block">Won</span>
          </div>
          <ul className="divide-y divide-line">
            {d.lots.map((l, i) => (
              <li key={l.id}>
                <details className="group">
                  <summary className={`grid cursor-pointer list-none grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-sm sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,14rem)_6rem_6rem] [&::-webkit-details-marker]:hidden ${l.price === null ? "" : l.alive || !d.started ? "" : "opacity-60"}`}>
                    <span className="text-muted tabular-nums">{i + 1}</span>
                    <LotName lot={l} bracket={d.bracket} />
                    <span className="hidden min-w-0 truncate text-muted sm:block"><Owners lot={l} names={d.names} /></span>
                    <span className="text-right tabular-nums font-semibold">{l.price === null ? <span className="text-muted">Unsold</span> : money(l.price)}</span>
                    <span className="hidden text-right tabular-nums sm:block">{l.winnings ? <span className="text-win font-semibold">{money(l.winnings)}</span> : <span className="text-muted">—</span>}</span>
                  </summary>
                  <div className="space-y-3 pb-4 pl-11">
                    <p className="text-sm sm:hidden"><Owners lot={l} names={d.names} />{l.winnings ? <> · won <b className="text-win">{money(l.winnings)}</b></> : null}</p>
                    {l.slots.length > 1 && (
                      <ul className="grid gap-1 text-sm sm:grid-cols-2">
                        {l.slots.map((s) => (
                          <li key={s}><LotName lot={{ ...l, slots: [s], label: null }} bracket={d.bracket} /></li>
                        ))}
                      </ul>
                    )}
                    {commish && (
                      <ActionForm key={`${l.price}|${l.owners.map((o) => `${o.userId}:${o.share}`).join(",")}`} action={sellLot.bind(null, slug, l.id)} className="space-y-2">
                        {[0, 1].map((k) => (
                          <OwnerRow key={k} k={k} lot={l} members={members} />
                        ))}
                        <details className="text-sm" open={l.owners.length > 2}>
                          <summary className="cursor-pointer text-xs font-semibold text-accent">More co-owners</summary>
                          <div className="mt-2 space-y-2">
                            {[2, 3].map((k) => (
                              <OwnerRow key={k} k={k} lot={l} members={members} />
                            ))}
                          </div>
                        </details>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-muted">$</span>
                          <input name="price" inputMode="decimal" required defaultValue={l.price ?? ""} aria-label="Price" placeholder="Price" className={`${settingInput} w-28`} />
                          <SubmitButton kind="accent" pending="Saving…">{l.price === null ? "Sold" : "Save changes"}</SubmitButton>
                          {l.price !== null && <ActionButton action={unsellLot.bind(null, slug, l.id)} kind="secondary" pendingLabel="Working…">Take back</ActionButton>}
                          {l.price === null && l.slots.length > 1 && <ActionButton action={unbundleLot.bind(null, slug, l.id)} kind="secondary" pendingLabel="Working…">Unbundle</ActionButton>}
                        </div>
                        <p className="text-xs text-muted">One buyer owns all of it. For a shared team, add co-owners and give each a share (they add up to 100%).</p>
                      </ActionForm>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
          {commish && (
            <SettingsSection title="Bundles" description="Sell several teams as one lot, like all the 16 seeds or the 13–16 seeds in one region. Only unsold teams are bundled; Unbundle splits a bundle back up.">
              <ActionForm action={bundleLots.bind(null, slug)} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <span>Seeds</span>
                <select name="seed_from" defaultValue="13" aria-label="From seed" className={`${settingInput} w-20`}>
                  {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
                <span>to</span>
                <select name="seed_to" defaultValue="16" aria-label="To seed" className={`${settingInput} w-20`}>
                  {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
                <select name="region" defaultValue="all" aria-label="Region" className={`${settingInput} w-40`}>
                  <option value="all">Every region</option>
                  {d.bracket.regions.map((r, i) => <option key={r} value={i}>{r}</option>)}
                </select>
                <input name="label" placeholder="Name (optional)" aria-label="Bundle name" className={`${settingInput} w-48`} />
                <SubmitButton kind="secondary" pending="Bundling…">Make bundle</SubmitButton>
              </ActionForm>
              <div className="pb-3">
                <ActionButton action={reorderLots.bind(null, slug)} kind="secondary" pendingLabel="Working…">Re-order the lots</ActionButton>
                <p className="mt-1 text-xs text-muted">Puts the lots back in the order set on Commissioner → Settings.</p>
              </div>
            </SettingsSection>
          )}
          {commish && isSiteOwner(ctx.user.email) && (
            <SettingsSection title="Test entries" description="Site owner only. Adds 8 made-up members who buy every lot (some shared), so standings and payouts can be checked. Remove them before the real auction.">
              <div className="flex flex-wrap gap-3 py-3">
                <ActionButton action={addCalcuttaTestEntries.bind(null, slug)} kind="secondary" pendingLabel="Adding…">Add test entries</ActionButton>
                <ActionButton action={removeCalcuttaTestEntries.bind(null, slug)} kind="secondary" pendingLabel="Removing…">Remove test entries</ActionButton>
              </div>
            </SettingsSection>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Standings

export async function CalcuttaStandingsPage({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getCalcutta(ctx);
  const now = Date.now(); // eslint-disable-line react-hooks/purity -- render-time snapshot
  const byId = new Map(d.lots.map((l) => [l.id, l]));
  const rows = d.owners.filter((o) => o.lots.length);
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_5.5rem_5.5rem] sm:grid-cols-[2rem_minmax(0,1fr)_6rem_6rem_6rem_4rem] items-center gap-x-3";
  return (
    <div data-wide className="space-y-4">
      <AutoRefresh active={d.started && !d.over} seconds={60} />
      <PoolPageHeader title="Standings" sub={<>Pot {money(d.pot)} · {d.settings.payout === "per_win" ? "paid per win" : "paid by finish"}</>} now={now} timezone={tzOf(ctx)} />
      {!rows.length ? (
        <Empty>{d.bracket ? "Standings show once teams are sold." : NO_FIELD}</Empty>
      ) : (
        <div>
          <div className={`${grid} border-b border-line px-2 pb-2 text-[11px] font-semibold tracking-wide text-muted uppercase`}>
            <span>#</span>
            <span>Owner</span>
            <span className="hidden text-right sm:block">Spent</span>
            <span className="text-right">Won</span>
            <span className="text-right">Net</span>
            <span className="hidden text-right sm:block">Alive</span>
          </div>
          {rows.map((o) => (
            <details key={o.userId} className={`group border-b border-line ${o.userId === ctx.entryUserId ? "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]" : ""}`}>
              <summary className={`${grid} cursor-pointer list-none px-2 py-2 text-sm [&::-webkit-details-marker]:hidden`}>
                <span className="flex tabular-nums text-muted">{d.over ? <Medal place={o.rank} className="size-6" /> : o.rank}</span>
                <FitText min={10} className={`font-semibold ${o.userId === ctx.entryUserId ? "text-accent" : ""}`}>{o.name}</FitText>
                <span className="hidden text-right tabular-nums sm:block">{money(o.spent)}</span>
                <span className="text-right tabular-nums">{money(o.won)}</span>
                <span className={`text-right font-bold tabular-nums ${o.net > 0 ? "text-win" : o.net < 0 ? "text-loss" : ""}`}>{o.net > 0 ? "+" : ""}{money(o.net)}</span>
                <span className="hidden text-right tabular-nums sm:block">{o.alive}</span>
              </summary>
              <ul className="divide-y divide-line pb-2 pl-10 pr-2">
                {o.lots.map(({ lotId, share }) => {
                  const l = byId.get(lotId)!;
                  return (
                    <li key={lotId} className={`flex items-center gap-3 py-1.5 text-sm ${l.alive ? "" : "opacity-50"}`}>
                      <span className="min-w-0 flex-1"><LotName lot={l} bracket={d.bracket} compact /></span>
                      <span className="text-right text-xs text-muted tabular-nums">{share < 100 ? `${pct(share)} of ` : ""}{money(l.price ?? 0)}</span>
                      <span className="w-20 text-right font-semibold tabular-nums">{money((l.winnings * share) / 100)}</span>
                    </li>
                  );
                })}
              </ul>
            </details>
          ))}
          <p className="mt-3 text-xs text-muted">Net is winnings so far less what was spent. Shared teams split both by share.</p>
        </div>
      )}
      <Link href={`/p/${slug}/auction`} className="inline-block text-sm font-semibold text-accent hover:underline">Every team, its owners and price</Link>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Bracket: the live bracket, with the viewer's teams marked

export async function CalcuttaBracketPage({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getCalcutta(ctx);
  const tz = tzOf(ctx);
  const now = Date.now(); // eslint-disable-line react-hooks/purity -- render-time snapshot
  if (!d.bracket) return (<div data-wide><PoolPageHeader title="Bracket" now={now} timezone={tz} /><Empty>{NO_FIELD}</Empty></div>);
  const live = await getLiveBracket(d.bracket, tz, now);
  const mine = d.lots
    .filter((l) => l.owners.some((o) => o.userId === ctx.entryUserId))
    .flatMap((l) => l.slots.flatMap((s) => spotTeams(d.bracket, s).teams.map((t) => t.id)));
  return (
    <div data-wide>
      <AutoRefresh active={live.live || live.soon} seconds={30} />
      <PoolPageHeader title="Bracket" now={now} timezone={tz} />
      <PickXBracket b={live} mine={mine} printHref={`/print/bracket/${slug}`} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Commissioner → Settings

export async function CalcuttaSettingsForm({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getCalcutta(ctx);
  const s = d.settings;
  const playIn = d.playInGames || (ctx.pool.season >= 2027 ? 12 : 4);
  const games = roundGames(playIn);
  const num = `${settingInput} w-24 text-right tabular-nums`;
  return (
    <ActionForm action={saveCalcuttaSettings.bind(null, slug)} className="space-y-4 pb-20">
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
      <SettingsSection title="The pot" description="The sale prices add up to the pot. Add any other money going in (the site records it; it never collects or pays).">
        <SettingRow label="Added to the pot">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">$</span>
            <input name="add_on" inputMode="decimal" aria-label="Added to the pot" defaultValue={s.addOn || ""} placeholder="0" className={`${settingInput} w-28`} />
          </div>
        </SettingRow>
        <SettingRow label="Auction order" hint="The order the lots come up in.">
          <select name="order" defaultValue={s.order} aria-label="Auction order" className={`${settingInput} w-56`}>
            <option value="region">By region, then seed</option>
            <option value="seed">By seed, across regions</option>
            <option value="random">Random</option>
          </select>
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Payouts" description="Percent of the pot. Choose how it's paid; the table you choose has to add up to 100%.">
        <SettingRow label="Paid" stack>
          <div className="flex flex-col gap-2 text-sm sm:flex-row sm:gap-6">
            <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="payout" value="per_win" defaultChecked={s.payout === "per_win"} className="accent-[var(--accent)]" /> Per win, by round</label>
            <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="payout" value="finish" defaultChecked={s.payout === "finish"} className="accent-[var(--accent)]" /> By finish</label>
          </div>
        </SettingRow>
        <div className="grid gap-6 py-3 lg:grid-cols-2">
          <div>
            <div className="mb-1 text-xs font-bold tracking-wide text-muted uppercase">Per win (each win in the round)</div>
            {s.perWin.map((p, r) => (
              <label key={r} className="flex items-center gap-3 py-1 text-sm">
                <span className="min-w-0 flex-1">{r === 0 ? playInName(playIn) : ROUND_LABELS[r]} <span className="text-muted">· {games[r]} {games[r] === 1 ? "game" : "games"}</span></span>
                <input name={`per_win_${r}`} inputMode="decimal" defaultValue={p} aria-label={`${ROUND_LABELS[r]} percent per win`} className={num} />
                <span className="w-16 text-right text-xs text-muted tabular-nums">{pct(p * games[r])}</span>
              </label>
            ))}
            <p className="mt-1 text-xs text-muted">Now: {pct(payoutTotal({ ...s, payout: "per_win" }, playIn))} of the pot in all.</p>
          </div>
          <div>
            <div className="mb-1 text-xs font-bold tracking-wide text-muted uppercase">By finish</div>
            {([
              ["champion", "Champion", s.finish.champion, 1],
              ["runner_up", "Runner-up", s.finish.runnerUp, 1],
              ["final_four", "Each Final Four loser", s.finish.finalFour, 2],
              ["elite_eight", "Each Elite 8 loser", s.finish.eliteEight, 4],
            ] as const).map(([name, label, v, n]) => (
              <label key={name} className="flex items-center gap-3 py-1 text-sm">
                <span className="min-w-0 flex-1">{label}{n > 1 && <span className="text-muted"> · {n} teams</span>}</span>
                <input name={name} inputMode="decimal" defaultValue={v} aria-label={`${label} percent`} className={num} />
                <span className="w-16 text-right text-xs text-muted tabular-nums">{pct(v * n)}</span>
              </label>
            ))}
            <p className="mt-1 text-xs text-muted">Now: {pct(payoutTotal({ ...s, payout: "finish" }, playIn))} of the pot in all.</p>
          </div>
        </div>
      </SettingsSection>
      <p className="text-sm text-muted">The teams load from ESPN on Selection Sunday. Sales are recorded on the Auction page.</p>
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-bg/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <SubmitButton kind="accent" className="w-full sm:w-auto">Save settings</SubmitButton>
      </div>
    </ActionForm>
  );
}
