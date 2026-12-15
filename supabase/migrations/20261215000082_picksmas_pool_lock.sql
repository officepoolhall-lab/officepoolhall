-- Picksmas, part 4: the whole pool locks at the first game. Every pick, tiebreaker and lineup
-- locks when the pool's earliest game starts (not game by game), and everyone's picks and
-- tiebreakers show from then on. Commissioner tools (service role) are unaffected.

-- When the pool locks: its earliest game's start.
create or replace function picksmas_lock_at(p_pool_id uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select min(g.start_at) from picksmas_games pg join games g on g.id = pg.game_id
  where pg.pool_id = p_pool_id and g.status not in ('postponed', 'cancelled')
$$;

create or replace function picksmas_locked(p_pool_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(picksmas_lock_at(p_pool_id) <= now(), false)
      or exists (select 1 from picksmas_games pg join games g on g.id = pg.game_id
                 where pg.pool_id = p_pool_id and g.status in ('in_progress', 'final'))
$$;
grant execute on function picksmas_lock_at(uuid) to authenticated;
grant execute on function picksmas_locked(uuid) to authenticated;

-- No player changes anything once the pool is locked.
create or replace function picksmas_block_after_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_pool uuid := case when tg_op = 'DELETE' then old.pool_id else new.pool_id end;
begin
  if is_end_user_request() and picksmas_locked(v_pool) then
    raise exception 'Picksmas is locked: every pick and lineup locked when the first game started.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists picksmas_picks_pool_lock on picksmas_picks;
create trigger picksmas_picks_pool_lock before insert or update or delete on picksmas_picks
  for each row execute function picksmas_block_after_lock();
drop trigger if exists picksmas_entries_pool_lock on picksmas_entries;
create trigger picksmas_entries_pool_lock before insert or update or delete on picksmas_entries
  for each row execute function picksmas_block_after_lock();
drop trigger if exists picksmas_lineups_pool_lock on picksmas_lineups;
create trigger picksmas_lineups_pool_lock before insert or update or delete on picksmas_lineups
  for each row execute function picksmas_block_after_lock();

-- Everyone's picks and tiebreakers show once the pool locks (your own always).
drop policy if exists picksmas_picks_read on picksmas_picks;
create policy picksmas_picks_read on picksmas_picks for select to authenticated
  using (pool_id = any (my_viewable_pools()) and (user_id = auth.uid() or picksmas_locked(pool_id)));

drop policy if exists picksmas_entries_read on picksmas_entries;
create policy picksmas_entries_read on picksmas_entries for select to authenticated
  using (pool_id = any (my_viewable_pools()) and (user_id = auth.uid() or picksmas_locked(pool_id)));
