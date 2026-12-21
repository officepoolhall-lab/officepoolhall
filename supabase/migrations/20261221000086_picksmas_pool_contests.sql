-- Picksmas: the commissioner chooses each pool's contests (settings.picksmas.contests):
-- NFL / NBA All Day, NFL / NBA Tiers, NFL / NBA Single Stat, and a Showdown on any of the pool's
-- games, by id "sd_<league>_<away>_<home>" (e.g. sd_nfl_gb_chi). With no list set, a pool has the
-- default set (both All Days, both Tiers, NBA Single Stat). Lineups are only taken for contests
-- the pool has turned on.

-- Is this contest turned on in this pool?
create or replace function picksmas_contest_on(p_pool_id uuid, p_contest text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case
       when jsonb_typeof(p.settings -> 'picksmas' -> 'contests') = 'array' then (p.settings -> 'picksmas' -> 'contests') ? p_contest
       else p_contest in ('nfl_classic', 'nba_classic', 'nfl_tiers', 'nba_tiers', 'nba_single')
     end
     from pools p where p.id = p_pool_id),
    false)
$$;

-- The roster spots of each DraftKings-style contest, in order: the fixed contests, and a
-- Showdown on any game (NFL: Captain + 5 FLEX; NBA: Captain + 5 UTIL).
create or replace function picksmas_dk_slots(p_contest text)
returns text[] language sql immutable as $$
  select case
    when p_contest = 'nfl_classic' then array['QB','RB','RB','WR','WR','WR','TE','FLEX','DST']
    when p_contest = 'nba_classic' then array['PG','SG','SF','PF','C','G','F','UTIL']
    when p_contest in ('nfl_tiers', 'nba_tiers') then array['T1','T2','T3','T4','T5','T6']
    when p_contest ~ '^sd_nfl_[a-z0-9]+_[a-z0-9]+$' then array['CPT','FLEX','FLEX','FLEX','FLEX','FLEX']
    when p_contest ~ '^sd_nba_[a-z0-9]+_[a-z0-9]+$' then array['CPT','UTIL','UTIL','UTIL','UTIL','UTIL']
  end
$$;

create or replace function submit_picksmas_dk_lineup(p_pool_id uuid, p_contest text, p_players text[])
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_slots text[] := picksmas_dk_slots(p_contest);
  v_old text[];
  v_filled text[];
  v_salary int := 0;
  v_i int;
  v_row record;
begin
  if auth.uid() is null or not exists (select 1 from pool_members where pool_id = p_pool_id and user_id = auth.uid()) then
    raise exception 'Join the pool to set lineups.' using errcode = 'P0001';
  end if;
  if v_slots is null or not picksmas_contest_on(p_pool_id, p_contest) then
    raise exception 'That contest isn''t open.' using errcode = 'P0001';
  end if;
  p_players := coalesce(p_players, '{}');
  if cardinality(p_players) <> cardinality(v_slots) then
    raise exception 'That lineup doesn''t fit this contest.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(x), '{}') into v_filled from unnest(p_players) x where x <> '';
  if (select count(distinct x) from unnest(v_filled) x) <> cardinality(v_filled) then
    raise exception 'A player can only be in your lineup once.' using errcode = 'P0001';
  end if;

  for v_i in 1 .. cardinality(v_slots) loop
    continue when p_players[v_i] = '';
    select d.salary, d.positions into v_row from picksmas_dk d
      where d.pool_id = p_pool_id and d.contest = p_contest and d.player_key = p_players[v_i];
    if not found then
      raise exception 'One of those players isn''t in this contest.' using errcode = 'P0001';
    end if;
    if not (v_slots[v_i] = any (v_row.positions)) then
      raise exception 'That player can''t fill the % spot.', v_slots[v_i] using errcode = 'P0001';
    end if;
    if v_slots[v_i] = 'CPT' then
      v_salary := v_salary + ceil(coalesce(v_row.salary, 0) * 1.5 / 100.0)::int * 100;
    else
      v_salary := v_salary + coalesce(v_row.salary, 0);
    end if;
  end loop;
  if p_contest not like '%tiers' and v_salary > 50000 then
    raise exception 'That''s over the $50,000 salary cap.' using errcode = 'P0001';
  end if;

  if cardinality(v_filled) = cardinality(v_slots) then
    if p_contest like 'sd\_%' then
      if (select count(distinct pp.team_id) from unnest(v_filled) k
          join picksmas_players pp on pp.pool_id = p_pool_id and pp.league || ':' || pp.espn_id = k) < 2 then
        raise exception 'A Showdown lineup needs players from both teams.' using errcode = 'P0001';
      end if;
    elsif (select count(distinct pp.game_id) from unnest(v_filled) k
           join picksmas_players pp on pp.pool_id = p_pool_id and pp.league || ':' || pp.espn_id = k) < 2 then
      raise exception 'Your lineup needs players from at least 2 games.' using errcode = 'P0001';
    end if;
  end if;

  -- Locks: a started player must stay in the same spot.
  select players into v_old from picksmas_lineups where pool_id = p_pool_id and user_id = auth.uid() and contest = p_contest;
  v_old := coalesce(v_old, array_fill(''::text, array[cardinality(v_slots)]));
  for v_i in 1 .. cardinality(v_slots) loop
    continue when coalesce(v_old[v_i], '') = coalesce(p_players[v_i], '');
    if exists (
      select 1 from picksmas_players pp join games g on g.id = pp.game_id
      where pp.pool_id = p_pool_id and pp.league || ':' || pp.espn_id in (coalesce(v_old[v_i], ''), p_players[v_i])
        and (g.start_at <= now() or g.status <> 'scheduled')
    ) then
      raise exception 'A player whose game has started is locked: he can''t be added, dropped or moved.' using errcode = 'P0001';
    end if;
  end loop;

  insert into picksmas_lineups (pool_id, user_id, contest, players, captain)
  values (p_pool_id, auth.uid(), p_contest, p_players, case when v_slots[1] = 'CPT' then nullif(p_players[1], '') end)
  on conflict (pool_id, user_id, contest) do update set players = excluded.players, captain = excluded.captain, updated_at = now();
end;
$$;

revoke all on function submit_picksmas_dk_lineup(uuid, text, text[]) from public, anon;
grant execute on function submit_picksmas_dk_lineup(uuid, text, text[]) to authenticated;

create or replace function submit_picksmas_lineup(p_pool_id uuid, p_contest text, p_players text[], p_captain text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_old text[];
  v_changed text[];
  v_count int;
  v_teams int;
begin
  if auth.uid() is null or not exists (select 1 from pool_members where pool_id = p_pool_id and user_id = auth.uid()) then
    raise exception 'Join the pool to set lineups.' using errcode = 'P0001';
  end if;
  if p_contest not in ('nba_single', 'nfl_single') or not picksmas_contest_on(p_pool_id, p_contest) then
    raise exception 'That contest isn''t open.' using errcode = 'P0001';
  end if;
  p_players := coalesce(p_players, '{}');
  if (select count(distinct x) from unnest(p_players) x) <> cardinality(p_players) then
    raise exception 'A player can only be picked once.' using errcode = 'P0001';
  end if;

  -- Every player must be in this pool's NBA pool.
  select count(*), count(distinct pp.team_id) into v_count, v_teams
  from unnest(p_players) k
  join picksmas_players pp on pp.pool_id = p_pool_id and pp.league || ':' || pp.espn_id = k;
  if v_count <> cardinality(p_players) then
    raise exception 'One of those players isn''t in this contest.' using errcode = 'P0001';
  end if;
  if p_contest in ('nba_single', 'nfl_single') then
    -- Each Single Stat is its own league's players only.
    if exists (select 1 from unnest(p_players) k where k not like split_part(p_contest, '_', 1) || ':%') then
      raise exception 'Single Stat is % players only.', upper(split_part(p_contest, '_', 1)) using errcode = 'P0001';
    end if;
    if cardinality(p_players) > 3 then
      raise exception 'Pick 3 players.' using errcode = 'P0001';
    end if;
    if cardinality(p_players) = 3 and v_teams < 2 then
      raise exception 'Your 3 players must come from at least 2 teams.' using errcode = 'P0001';
    end if;
  end if;

  -- Locked players: added or dropped after their game started.
  select players into v_old from picksmas_lineups where pool_id = p_pool_id and user_id = auth.uid() and contest = p_contest;
  v_old := coalesce(v_old, '{}');
  select array_agg(x) into v_changed from (
    (select unnest(p_players) except select unnest(v_old))
    union
    (select unnest(v_old) except select unnest(p_players))
  ) c(x);
  if exists (
    select 1 from unnest(coalesce(v_changed, '{}')) k
    join picksmas_players pp on pp.pool_id = p_pool_id and pp.league || ':' || pp.espn_id = k
    join games g on g.id = pp.game_id
    where g.start_at <= now() or g.status <> 'scheduled'
  ) then
    raise exception 'A player whose game has started is locked: he can''t be added or dropped.' using errcode = 'P0001';
  end if;

  insert into picksmas_lineups (pool_id, user_id, contest, players, captain)
  values (p_pool_id, auth.uid(), p_contest, p_players, p_captain)
  on conflict (pool_id, user_id, contest) do update set players = excluded.players, captain = excluded.captain, updated_at = now();
end;
$$;

revoke all on function submit_picksmas_lineup(uuid, text, text[], text) from public, anon;
grant execute on function submit_picksmas_lineup(uuid, text, text[], text) to authenticated;
