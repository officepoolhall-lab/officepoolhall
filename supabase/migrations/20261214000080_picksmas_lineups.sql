-- Picksmas, part 2: player lineups (the DraftKings-style contests). This migration adds the
-- player pool, each entry's lineup per contest and a cache of ESPN box-score stats. The first
-- contest that saves lineups is NBA Single Stat (any 3 NBA players from at least 2 teams);
-- Salary Cap, Tiers and Showdown open once their DraftKings files are loaded.

-- The players a pool's contests draw from, by ESPN id (from ESPN rosters, later matched to
-- DraftKings' files). status: ESPN's injury status ("Out", "Questionable"), if any.
create table if not exists picksmas_players (
  pool_id uuid not null references pools(id) on delete cascade,
  league text not null check (league in ('nfl', 'nba')),
  espn_id text not null,
  name text not null,
  position text,
  team_id uuid not null references teams(id),
  game_id uuid not null references games(id) on delete cascade,
  headshot text,
  status text,
  updated_at timestamptz not null default now(),
  primary key (pool_id, league, espn_id)
);

-- One lineup per entry per contest. players: 'league:espn_id' keys, in slot order.
create table if not exists picksmas_lineups (
  pool_id uuid not null references pools(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  contest text not null,
  players text[] not null default '{}',
  captain text,
  updated_at timestamptz not null default now(),
  primary key (pool_id, user_id, contest)
);

-- ESPN box-score lines, shared by every pool: stats = {"PTS": 31, "REB": 9, ...}.
create table if not exists picksmas_stats (
  game_id uuid not null references games(id) on delete cascade,
  espn_id text not null,
  stats jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (game_id, espn_id)
);

alter table picksmas_players enable row level security;
alter table picksmas_lineups enable row level security;
alter table picksmas_stats enable row level security;

drop policy if exists picksmas_players_read on picksmas_players;
create policy picksmas_players_read on picksmas_players for select to authenticated
  using (pool_id = any (my_viewable_pools()));

-- Your own lineups. Everyone else's are shown by the server, player by player as each game
-- starts, so nobody sees a player before he locks.
drop policy if exists picksmas_lineups_read on picksmas_lineups;
create policy picksmas_lineups_read on picksmas_lineups for select to authenticated
  using (user_id = auth.uid() and pool_id = any (my_viewable_pools()));

drop policy if exists picksmas_stats_read on picksmas_stats;
create policy picksmas_stats_read on picksmas_stats for select to authenticated using (true);

-- Save a lineup. A player whose game has started can't be added or dropped (he's locked);
-- the rest can change until their games start.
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
  if p_contest <> 'nba_single' then
    raise exception 'That contest opens once its DraftKings players are loaded.' using errcode = 'P0001';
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
  if p_contest = 'nba_single' then
    if exists (select 1 from unnest(p_players) k where k not like 'nba:%') then
      raise exception 'Single Stat is NBA players only.' using errcode = 'P0001';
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

-- A final pool is frozen (migration 078).
do $$
begin
  if to_regprocedure('block_final_pool_writes()') is not null then
    drop trigger if exists picksmas_lineups_final_freeze on picksmas_lineups;
    create trigger picksmas_lineups_final_freeze before insert or update on picksmas_lineups
      for each row execute function block_final_pool_writes();
  end if;
end $$;
