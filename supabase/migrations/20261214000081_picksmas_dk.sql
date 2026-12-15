-- Picksmas, part 3: the DraftKings-style contests (Salary Cap, Tiers and Showdown for NFL and
-- NBA). Each contest's player pool, salary, tier and roster spots live in picksmas_dk: until
-- DraftKings posts its Christmas files they're estimated from season stats (source 'estimate'),
-- and a DraftKings file replaces them (source 'dk'). Lineups for these contests are checked and
-- saved by the server (salary cap, roster spots, locks), into picksmas_lineups.

-- Each player's season average of DraftKings points, for the estimates.
alter table picksmas_players add column if not exists fppg numeric(6,2);

create table if not exists picksmas_dk (
  pool_id uuid not null references pools(id) on delete cascade,
  contest text not null,
  player_key text not null,          -- 'nfl:3139477', 'nfl:dst-8', 'nba:3112335'
  salary int,                        -- Salary Cap and Showdown (a Captain costs 1.5x)
  tier int,                          -- Tiers: 1 = the top tier
  positions text[] not null default '{}', -- roster spots he can fill
  source text not null default 'estimate' check (source in ('estimate', 'dk')),
  updated_at timestamptz not null default now(),
  primary key (pool_id, contest, player_key)
);

alter table picksmas_dk enable row level security;
drop policy if exists picksmas_dk_read on picksmas_dk;
create policy picksmas_dk_read on picksmas_dk for select to authenticated
  using (pool_id = any (my_viewable_pools()));

-- The roster spots of each DraftKings-style contest, in order.
create or replace function picksmas_dk_slots(p_contest text)
returns text[] language sql immutable as $$
  select case p_contest
    when 'nfl_classic' then array['QB','RB','RB','WR','WR','WR','TE','FLEX','DST']
    when 'nba_classic' then array['PG','SG','SF','PF','C','G','F','UTIL']
    when 'nfl_tiers' then array['T1','T2','T3','T4','T5','T6']
    when 'nba_tiers' then array['T1','T2','T3','T4','T5','T6']
    when 'sd_gb_chi' then array['CPT','FLEX','FLEX','FLEX','FLEX','FLEX']
    when 'sd_lar_sea' then array['CPT','FLEX','FLEX','FLEX','FLEX','FLEX']
    when 'sd_phi_lal' then array['CPT','UTIL','UTIL','UTIL','UTIL','UTIL']
  end
$$;

-- Save a DraftKings-style lineup: p_players in roster-spot order, '' for an open spot. In a
-- Showdown the first spot is the Captain (1.5x salary and points). Checks each player is in
-- the contest and fits his spot, the $50,000 cap, the game rules once the lineup is full, and
-- locks (a player whose game has started can't be added, dropped or moved).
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
  if v_slots is null then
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
