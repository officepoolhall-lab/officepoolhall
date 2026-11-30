-- 1. Postponed games are voided automatically: when ESPN calls a game postponed, grade_slate
--    scores it 0 for everyone (as a cancellation), and the week can finish grading. The score
--    poller now regrades postponed and cancelled games as well as finished ones.
-- 2. Golf amateurs: golf_results.amateur (ESPN's mark, or once final a golfer who made the cut
--    and took no money). Live prize projections skip amateurs (lib/golfMajors.ts).
-- 3. Confidence point values up to 25 (commissioners choose 1–25 point tiers).

create or replace function grade_slate(p_slate_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_slate slates%rowtype;
  v_settings jsonb;
  v_confidence boolean;
  v_minus boolean;
  v_upset jsonb;
  v_last numeric;
  v_complete boolean;
  v_closed boolean;
begin
  select * into v_slate from slates where id = p_slate_id for update;
  if not found or v_slate.status = 'draft' then
    return;
  end if;
  select settings into v_settings from pools where id = v_slate.pool_id;
  v_confidence := jsonb_typeof(v_settings->'confidence') = 'object';
  v_minus := v_confidence and coalesce(v_settings->'confidence'->>'wrong_pick', 'zero') = 'minus_points';
  v_upset := case when jsonb_typeof(v_settings->'upset_bonus'->'tiers') = 'array'
                  then v_settings->'upset_bonus'->'tiers' end;
  -- grade_game also regrades open slates as games finish. A player with no picks yet can
  -- still pick, so a week only counts as missed once picks have closed.
  v_closed := v_slate.status in ('locked', 'graded');

  with eff as (
    select
      sg.game_id,
      sg.locked_home_spread,
      -- ESPN calling a game postponed voids it automatically, as a cancellation does (it scores 0
      -- for everyone). If ESPN later plays it under the same game, it's graded as normal again.
      (sg.voided or g.status in ('cancelled', 'postponed')) as is_void,
      sg.override_home_score is not null
        or (g.status = 'final' and g.home_score is not null and g.away_score is not null) as is_final,
      coalesce(sg.override_home_score, g.home_score) - coalesce(sg.override_away_score, g.away_score) as margin
    from slate_games sg
    join games g on g.id = sg.game_id
    where sg.slate_id = p_slate_id
  ),
  graded as (
    select
      p.id,
      p.confidence,
      case
        when e.is_void then 'void'
        when not e.is_final then null
        when v_settings->>'pick_type' = 'ats' then
          case
            when e.locked_home_spread is null then null   -- shouldn't happen: publish freezes every line
            when e.margin + e.locked_home_spread = 0 then 'push'
            when (e.margin + e.locked_home_spread > 0) = (p.picked_side = 'home') then 'win'
            else 'loss'
          end
        else
          case
            when e.margin = 0 then 'push'                 -- basketball can't tie; football can in theory
            when (e.margin > 0) = (p.picked_side = 'home') then 'win'
            else 'loss'
          end
      end as result
    from picks p
    join eff e on e.game_id = p.game_id
    where p.slate_id = p_slate_id
  )
  update picks p
  set result = g.result
  from graded g
  where p.id = g.id;

  -- Base points; bonus starts at 0 for every graded pick (recomputed from scratch each run).
  -- A voided, cancelled or postponed game scores 0 for everyone (RULES.md Q5).
  update picks p
  set points = case
        when p.result is null then null
        when p.result = 'void' then 0
        when v_confidence then case
          when p.result = 'win' then coalesce(p.confidence, 0)
          when p.result = 'loss' and v_minus then -coalesce(p.confidence, 0)
          else 0 end
        else coalesce((v_settings->'scoring'->>p.result)::numeric, 0)
      end,
      bonus = case when p.result is null then null else 0 end
  where p.slate_id = p_slate_id;

  if v_upset is not null then
    with weight as (
      -- TODO(brooks): the split is by points (confidence) as the guidelines say, not by
      -- number of players (RULES.md Q2). Flat pools have no points, so each pick counts 1.
      select game_id,
             sum(case when picked_side = 'home' then w else 0 end) as home_pts,
             sum(case when picked_side = 'away' then w else 0 end) as away_pts
      from (select game_id, picked_side,
                   (case when v_confidence then coalesce(confidence, 0) else 1 end)::numeric as w
            from picks where slate_id = p_slate_id) x
      group by game_id
    ),
    split as (
      -- No bonus on an even split or when nobody took the other side.
      select game_id,
             case when home_pts < away_pts then 'home' else 'away' end as minority,
             greatest(home_pts, away_pts) / (home_pts + away_pts) as share
      from weight
      where home_pts <> away_pts and least(home_pts, away_pts) > 0
    ),
    award as (
      -- TODO(brooks): strictly greater than the tier's share, so exactly 80/90/95% falls
      -- in the lower bracket (RULES.md Q1).
      select s.game_id, s.minority,
             (select (t->>'bonus')::numeric
              from jsonb_array_elements(v_upset) t
              where s.share > (t->>'min_share')::numeric
              order by (t->>'min_share')::numeric desc
              limit 1) as bonus
      from split s
    )
    -- result = 'win' already means the game is final and not void.
    update picks p
    set bonus = a.bonus, points = p.points + a.bonus
    from award a
    where p.slate_id = p_slate_id and p.game_id = a.game_id
      and p.picked_side = a.minority and p.result = 'win' and a.bonus is not null;
  end if;

  insert into slate_scores (slate_id, user_id, points, bonus, wins, losses, pushes, missed)
  select p_slate_id, m.user_id,
         coalesce(sum(p.points), 0),
         coalesce(sum(p.bonus), 0),
         count(*) filter (where p.result = 'win'),
         count(*) filter (where p.result = 'loss'),
         count(*) filter (where p.result = 'push'),
         -- TODO(brooks): a member who joined after the week's deadline never had a chance
         -- to pick, so the week isn't "missed" for them: they score 0, not last place.
         v_closed and count(p.id) = 0
           and m.joined_at < coalesce(v_slate.lock_at, v_slate.window_end)
  from pool_members m
  left join picks p on p.slate_id = p_slate_id and p.user_id = m.user_id
  where m.pool_id = v_slate.pool_id
  group by m.user_id, m.joined_at
  on conflict (slate_id, user_id) do update
    set points = excluded.points, bonus = excluded.bonus, wins = excluded.wins,
        losses = excluded.losses, pushes = excluded.pushes, missed = excluded.missed;

  -- A member with no picks at all scores the week's last place (which can be negative).
  -- Members who made even one pick are scored on their picks. Last place is among
  -- members who picked (a late joiner's empty 0 isn't a finish).
  if v_settings->>'missed_week' = 'last_place' then
    select min(ss.points) into v_last
    from slate_scores ss
    join pool_members m on m.pool_id = v_slate.pool_id and m.user_id = ss.user_id
    where ss.slate_id = p_slate_id
      and exists (select 1 from picks p where p.slate_id = p_slate_id and p.user_id = ss.user_id);
    if v_last is not null then
      update slate_scores set points = v_last
      where slate_id = p_slate_id and missed;
    end if;
  end if;

  -- In-season tournament champion picks (not conference tournaments, scored separately)
  -- count toward the week they're set in. Their points are null until the champion is in.
  update slate_scores ss
  set points = ss.points + t.pts
  from (
    select tp.user_id, sum(tp.points) as pts
    from tournament_picks tp
    join tournaments t on t.id = tp.tournament_id
    where t.pool_id = v_slate.pool_id and t.week = v_slate.week
      and t.scoring <> 'champion_only' and tp.points is not null
    group by tp.user_id
  ) t
  where ss.slate_id = p_slate_id and ss.user_id = t.user_id;

  select bool_and(
           sg.voided or g.status in ('cancelled', 'postponed') or sg.override_home_score is not null
           or (g.status = 'final' and g.home_score is not null and g.away_score is not null))
    into v_complete
  from slate_games sg join games g on g.id = sg.game_id
  where sg.slate_id = p_slate_id;

  if v_slate.status = 'locked' and v_complete then
    update slates set status = 'graded' where id = p_slate_id;
  elsif v_slate.status = 'graded' and not v_complete then
    update slates set status = 'locked' where id = p_slate_id;
  end if;
end;
$$;

create or replace function ingest_espn(p_sport text, p_teams jsonb, p_games jsonb)
returns setof uuid
language plpgsql security definer set search_path = public as $$
declare
  v_slate_id uuid;
begin
  insert into teams (sport, espn_id, name, short_name, abbreviation, logo_url, conference, odds_api_name)
  select p_sport, t.espn_id, t.name, t.short_name, t.abbreviation, t.logo_url, t.conference,
         t.name   -- best guess; The Odds API usually uses ESPN's display name. Fix mismatches in the admin queue.
  from jsonb_to_recordset(coalesce(p_teams, '[]')) as t(
    espn_id text, name text, short_name text, abbreviation text, logo_url text, conference text)
  where t.espn_id is not null
  on conflict (sport, espn_id) do update set
    name = excluded.name,
    short_name = excluded.short_name,
    abbreviation = excluded.abbreviation,
    logo_url = coalesce(excluded.logo_url, teams.logo_url),
    conference = coalesce(excluded.conference, teams.conference);

  insert into games (sport, season, home_team_id, away_team_id, neutral_site, start_at, time_tbd, status,
                     home_score, away_score, espn_id, tv_network, home_rank, away_rank, venue)
  select p_sport, g.season, h.id, a.id, coalesce(g.neutral_site, false), g.start_at, coalesce(g.time_tbd, false),
         g.status, g.home_score, g.away_score, g.espn_id, g.tv_network, g.home_rank, g.away_rank, g.venue
  from jsonb_to_recordset(coalesce(p_games, '[]')) as g(
    espn_id text, season int, home_espn_id text, away_espn_id text, start_at timestamptz, time_tbd boolean,
    status text, home_score int, away_score int, neutral_site boolean, tv_network text, home_rank int, away_rank int,
    venue text)
  join teams h on h.sport = p_sport and h.espn_id = g.home_espn_id
  join teams a on a.sport = p_sport and a.espn_id = g.away_espn_id
  on conflict (espn_id) do update set
    start_at = case
      when excluded.time_tbd and games.manual_time then games.start_at
      when game_time_frozen(games.id, games.start_at, games.time_tbd, games.status,
                            excluded.start_at, excluded.time_tbd, excluded.status) then games.start_at
      else excluded.start_at end,
    time_tbd = case
      when excluded.time_tbd and games.manual_time then false
      when game_time_frozen(games.id, games.start_at, games.time_tbd, games.status,
                            excluded.start_at, excluded.time_tbd, excluded.status) then games.time_tbd
      else excluded.time_tbd end,
    manual_time = case
      when excluded.time_tbd and games.manual_time then true
      when game_time_frozen(games.id, games.start_at, games.time_tbd, games.status,
                            excluded.start_at, excluded.time_tbd, excluded.status) then games.manual_time
      else false end,
    status = excluded.status,
    home_score = case when games.home_team_id = excluded.home_team_id then excluded.home_score else excluded.away_score end,
    away_score = case when games.home_team_id = excluded.home_team_id then excluded.away_score else excluded.home_score end,
    neutral_site = excluded.neutral_site,
    tv_network = coalesce(excluded.tv_network, games.tv_network),
    venue = coalesce(excluded.venue, games.venue),
    -- Ranks are "AP rank at slate time": freeze them once the game is on a published slate.
    home_rank = case when exists (select 1 from slate_games sg join slates s on s.id = sg.slate_id
                                  where sg.game_id = games.id and s.status <> 'draft')
                     then games.home_rank else case when games.home_team_id = excluded.home_team_id then excluded.home_rank else excluded.away_rank end end,
    away_rank = case when exists (select 1 from slate_games sg join slates s on s.id = sg.slate_id
                                  where sg.game_id = games.id and s.status <> 'draft')
                     then games.away_rank else case when games.home_team_id = excluded.home_team_id then excluded.away_rank else excluded.home_rank end end,
    updated_at = now();

  -- A moved tip can move a first-day group's deadline on an open slate.
  for v_slate_id in
    select distinct s.id
    from slates s
    join slate_games sg on sg.slate_id = s.id
    join games g on g.id = sg.game_id
    where s.status = 'open'
      and g.espn_id in (select e->>'espn_id' from jsonb_array_elements(coalesce(p_games, '[]')) e)
  loop
    perform refresh_slate_locks(v_slate_id);
  end loop;

  return query
    select g.id from games g
    where g.espn_id in (select e->>'espn_id' from jsonb_array_elements(coalesce(p_games, '[]')) e)
      -- Finished games, and postponed or cancelled ones, which grade_slate voids.
      and g.status in ('final', 'postponed', 'cancelled');
end;
$$;

alter table golf_results add column if not exists amateur boolean;

create or replace function ingest_golf_results(p_event_id uuid, p_status text, p_results jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('scheduled','in_progress','final','canceled') then
    raise exception 'Unknown event status: %', p_status;
  end if;
  if (select status from golf_events where id = p_event_id) = 'final' then
    raise exception 'This event is final; its results are frozen';
  end if;

  delete from golf_results
  where event_id = p_event_id
    and espn_golfer_id not in (select r->>'espn_golfer_id' from jsonb_array_elements(p_results) r);

  insert into golf_results (event_id, espn_golfer_id, golfer_name, pos, earnings, to_par, out, thru, rounds, amateur)
  select p_event_id,
         r->>'espn_golfer_id',
         r->>'golfer_name',
         r->>'pos',
         coalesce(nullif(r->>'earnings', '')::numeric, 0),
         nullif(r->>'to_par', '')::int,
         coalesce((r->>'out')::boolean, false),
         nullif(r->>'thru', '')::int,
         case when jsonb_typeof(r->'rounds') = 'array'
              then array(select nullif(x, 'null')::int from jsonb_array_elements_text(r->'rounds') x)
         end,
         -- ESPN's amateur mark; once final, also a golfer who made the cut and took no money.
         case when (r->>'amateur')::boolean then true
              when p_status = 'final' and not coalesce((r->>'out')::boolean, false)
                   and r->>'pos' ~ '^T?[0-9]+$' and coalesce(nullif(r->>'earnings', '')::numeric, 0) = 0 then true
              else nullif(r->>'amateur', '')::boolean end
  from jsonb_array_elements(p_results) r
  on conflict (event_id, espn_golfer_id) do update
    set golfer_name = excluded.golfer_name,
        pos = excluded.pos,
        earnings = excluded.earnings,
        to_par = excluded.to_par,
        out = excluded.out,
        thru = excluded.thru,
        rounds = excluded.rounds,
        amateur = coalesce(excluded.amateur, golf_results.amateur);

  -- Under way stays under way (between rounds ESPN looks "not started").
  update golf_events
  set status = case when status = 'in_progress' and p_status = 'scheduled' then 'in_progress' else p_status end
  where id = p_event_id;
end $$;

alter table picks drop constraint if exists picks_confidence_check;
alter table picks add constraint picks_confidence_check check (confidence between 1 and 25);

-- Grade every published week now, so postponed games already in a slate are voided.
do $$
declare v uuid;
begin
  for v in select id from slates where status <> 'draft' loop
    perform grade_slate(v);
  end loop;
end $$;
