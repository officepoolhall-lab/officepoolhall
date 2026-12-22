-- Picksmas, per-game locks (undoes part 4's whole-pool lock). Each game's spread and over/under
-- picks lock when that game starts, each lineup player when his game starts, and the tiebreaker
-- when its game starts (the submit functions already check all three). Everyone else's picks show
-- game by game as each starts, and tiebreakers once the tiebreaker game starts. Lineups are read
-- only by their owner; the server shows others' players as their games start.
-- Salaries and tiers now come only from the commissioner's DraftKings files: estimates are cleared.

-- No more whole-pool lock.
drop trigger if exists picksmas_picks_pool_lock on picksmas_picks;
drop trigger if exists picksmas_entries_pool_lock on picksmas_entries;
drop trigger if exists picksmas_lineups_pool_lock on picksmas_lineups;
drop function if exists picksmas_block_after_lock();

-- Your own picks always; everyone's once that game has started.
drop policy if exists picksmas_picks_read on picksmas_picks;
create policy picksmas_picks_read on picksmas_picks for select to authenticated
  using (
    pool_id = any (my_viewable_pools())
    and (user_id = auth.uid()
         or exists (select 1 from games g where g.id = picksmas_picks.game_id
                    and (g.start_at <= now() or g.status in ('in_progress', 'final'))))
  );

-- Tiebreaker guesses: your own; everyone's once the tiebreaker game has started.
drop policy if exists picksmas_entries_read on picksmas_entries;
create policy picksmas_entries_read on picksmas_entries for select to authenticated
  using (
    pool_id = any (my_viewable_pools())
    and (user_id = auth.uid()
         or exists (select 1 from pools p join games g on g.id = (p.settings->'picksmas'->>'tiebreak_game_id')::uuid
                    where p.id = picksmas_entries.pool_id
                      and (g.start_at <= now() or g.status in ('in_progress', 'final'))))
  );

-- No estimated salaries or tiers.
delete from picksmas_dk where source = 'estimate';
