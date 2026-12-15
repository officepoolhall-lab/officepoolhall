-- Picksmas: a one-day contest on the Christmas Day NFL and NBA games (settings.format = 'picksmas').
-- This first part: NBA games, the pool's game list with its spreads and totals, and each entry's
-- against-the-spread pick and over/under pick for every game (plus a tiebreaker guess). Salary-cap and Tiers
-- lineups come in a later migration.

-- NBA teams and games, from the same ESPN import as the other sports.
alter table teams drop constraint if exists teams_sport_check;
alter table teams add constraint teams_sport_check check (sport in ('ncaab','ncaaf','nfl','nba'));
alter table team_match_queue drop constraint if exists team_match_queue_sport_check;
alter table team_match_queue add constraint team_match_queue_sport_check check (sport in ('ncaab','ncaaf','nfl','nba'));
alter table games drop constraint if exists games_sport_check;
alter table games add constraint games_sport_check check (sport in ('ncaab','ncaaf','nfl','nba'));

-- The pool's games, in order, with the lines the picks are graded on: home_spread (negative =
-- home favored) and total (combined points for the over/under). The site keeps them in step with
-- ESPN until the game starts (line_source 'espn'); a commissioner's lines (line_source
-- 'commissioner') are kept. Lines are final once the game starts.
create table if not exists picksmas_games (
  pool_id uuid not null references pools(id) on delete cascade,
  game_id uuid not null references games(id) on delete cascade,
  sort int not null default 0,
  home_spread numeric(4,1),
  total numeric(5,1),
  line_source text not null default 'espn' check (line_source in ('espn', 'commissioner')),
  updated_at timestamptz not null default now(),
  primary key (pool_id, game_id)
);

-- One against-the-spread pick ('ats': a team) and one over/under pick ('ou': 'over' or 'under')
-- per game per entry.
create table if not exists picksmas_picks (
  pool_id uuid not null references pools(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  game_id uuid not null references games(id) on delete cascade,
  kind text not null check (kind in ('ats', 'ou')),
  team_id uuid references teams(id),
  side text check (side in ('over', 'under')),
  updated_at timestamptz not null default now(),
  primary key (pool_id, user_id, game_id, kind),
  check ((kind = 'ats' and team_id is not null and side is null) or (kind = 'ou' and side is not null and team_id is null))
);
create index if not exists picksmas_picks_pool_idx on picksmas_picks (pool_id);

-- The tiebreaker guess: total points in the pool's tiebreaker game.
create table if not exists picksmas_entries (
  pool_id uuid not null references pools(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  tiebreak int check (tiebreak between 0 and 500),
  updated_at timestamptz not null default now(),
  primary key (pool_id, user_id)
);

alter table picksmas_games enable row level security;
alter table picksmas_picks enable row level security;
alter table picksmas_entries enable row level security;

-- Anyone in the pool (members, managers, guests) sees the games and lines.
drop policy if exists picksmas_games_read on picksmas_games;
create policy picksmas_games_read on picksmas_games for select to authenticated
  using (pool_id = any (my_viewable_pools()));

-- Your own picks always; everyone's once that game has started.
drop policy if exists picksmas_picks_read on picksmas_picks;
create policy picksmas_picks_read on picksmas_picks for select to authenticated
  using (
    pool_id = any (my_viewable_pools())
    and (user_id = auth.uid()
         or exists (select 1 from games g where g.id = picksmas_picks.game_id and g.start_at <= now()))
  );

-- Tiebreaker guesses: your own; everyone's once the tiebreaker game has started.
drop policy if exists picksmas_entries_read on picksmas_entries;
create policy picksmas_entries_read on picksmas_entries for select to authenticated
  using (
    pool_id = any (my_viewable_pools())
    and (user_id = auth.uid()
         or exists (select 1 from pools p join games g on g.id = (p.settings->'picksmas'->>'tiebreak_game_id')::uuid
                    where p.id = picksmas_entries.pool_id and g.start_at <= now()))
  );

-- Save one pick. Members only, before the game starts: 'ats' takes a team in that game, 'ou'
-- takes 'over' or 'under'. The game needs that line first.
create or replace function submit_picksmas_pick(p_pool_id uuid, p_game_id uuid, p_kind text, p_team_id uuid, p_side text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  g games;
  pg picksmas_games;
begin
  if auth.uid() is null or not exists (select 1 from pool_members where pool_id = p_pool_id and user_id = auth.uid()) then
    raise exception 'Join the pool to make picks.' using errcode = 'P0001';
  end if;
  select * into pg from picksmas_games where pool_id = p_pool_id and game_id = p_game_id;
  if not found then
    raise exception 'That game isn''t in this pool.' using errcode = 'P0001';
  end if;
  select * into g from games where id = p_game_id;
  if g.start_at <= now() or g.status <> 'scheduled' then
    raise exception 'That game has started, so its picks are locked.' using errcode = 'P0001';
  end if;
  if p_kind = 'ats' then
    if p_team_id is null or p_team_id not in (g.home_team_id, g.away_team_id) then
      raise exception 'Pick one of the two teams in that game.' using errcode = 'P0001';
    end if;
    if pg.home_spread is null then
      raise exception 'That game has no spread yet. Check back soon.' using errcode = 'P0001';
    end if;
    insert into picksmas_picks (pool_id, user_id, game_id, kind, team_id, side)
    values (p_pool_id, auth.uid(), p_game_id, 'ats', p_team_id, null)
    on conflict (pool_id, user_id, game_id, kind) do update set team_id = excluded.team_id, updated_at = now();
  elsif p_kind = 'ou' then
    if p_side is null or p_side not in ('over', 'under') then
      raise exception 'Pick the over or the under.' using errcode = 'P0001';
    end if;
    if pg.total is null then
      raise exception 'That game has no total yet. Check back soon.' using errcode = 'P0001';
    end if;
    insert into picksmas_picks (pool_id, user_id, game_id, kind, team_id, side)
    values (p_pool_id, auth.uid(), p_game_id, 'ou', null, p_side)
    on conflict (pool_id, user_id, game_id, kind) do update set side = excluded.side, updated_at = now();
  else
    raise exception 'Unknown pick type.' using errcode = 'P0001';
  end if;
end;
$$;

-- Save the tiebreaker guess, before the tiebreaker game starts.
create or replace function submit_picksmas_tiebreak(p_pool_id uuid, p_total int)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_start timestamptz;
begin
  if auth.uid() is null or not exists (select 1 from pool_members where pool_id = p_pool_id and user_id = auth.uid()) then
    raise exception 'Join the pool to make picks.' using errcode = 'P0001';
  end if;
  if p_total is null or p_total < 0 or p_total > 500 then
    raise exception 'Enter a total between 0 and 500.' using errcode = 'P0001';
  end if;
  select g.start_at into v_start from pools p join games g on g.id = (p.settings->'picksmas'->>'tiebreak_game_id')::uuid
  where p.id = p_pool_id;
  if v_start is not null and v_start <= now() then
    raise exception 'The tiebreaker game has started, so the tiebreaker is locked.' using errcode = 'P0001';
  end if;
  insert into picksmas_entries (pool_id, user_id, tiebreak) values (p_pool_id, auth.uid(), p_total)
  on conflict (pool_id, user_id) do update set tiebreak = excluded.tiebreak, updated_at = now();
end;
$$;

-- The commissioner sets a game's lines by hand (before it starts); both null hand them back to ESPN.
create or replace function set_picksmas_line(p_pool_id uuid, p_game_id uuid, p_home_spread numeric, p_total numeric)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_commissioner(p_pool_id) then
    raise exception 'Only the commissioner can set lines.' using errcode = 'P0001';
  end if;
  if exists (select 1 from games where id = p_game_id and start_at <= now()) then
    raise exception 'That game has started, so its lines are final.' using errcode = 'P0001';
  end if;
  update picksmas_games
  set home_spread = p_home_spread,
      total = p_total,
      line_source = case when p_home_spread is null and p_total is null then 'espn' else 'commissioner' end,
      updated_at = now()
  where pool_id = p_pool_id and game_id = p_game_id;
end;
$$;

revoke all on function submit_picksmas_pick(uuid, uuid, text, uuid, text) from public, anon;
revoke all on function submit_picksmas_tiebreak(uuid, int) from public, anon;
revoke all on function set_picksmas_line(uuid, uuid, numeric, numeric) from public, anon;
grant execute on function submit_picksmas_pick(uuid, uuid, text, uuid, text) to authenticated;
grant execute on function submit_picksmas_tiebreak(uuid, int) to authenticated;
grant execute on function set_picksmas_line(uuid, uuid, numeric, numeric) to authenticated;

-- A final pool is frozen (migration 078): no new or changed picks.
do $$
begin
  if to_regprocedure('block_final_pool_writes()') is not null then
    drop trigger if exists picksmas_picks_final_freeze on picksmas_picks;
    create trigger picksmas_picks_final_freeze before insert or update on picksmas_picks
      for each row execute function block_final_pool_writes();
    drop trigger if exists picksmas_entries_final_freeze on picksmas_entries;
    create trigger picksmas_entries_final_freeze before insert or update on picksmas_entries
      for each row execute function block_final_pool_writes();
  end if;
end $$;
