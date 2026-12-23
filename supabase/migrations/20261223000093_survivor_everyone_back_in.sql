-- Survivor: when every entry still alive goes out in the same week, nobody is out. That week
-- doesn't cost them a life and they're all still in the next week (two or more of them, any
-- week but the Super Bowl, week 23, where they share the pool as before). The pages work
-- this out the same way (lib/survivor.ts, survivorStandings).
--
-- Lives now depend on everyone's week, not one entry's, so the count is worked out for the
-- whole pool, week by week (survivor_loss_counts), and survivor_losses reads its entry from
-- that. Entries counted are the pool's members not benched, as on the pages. An entry stops
-- counting losses once it's out (it can't pick after that anyway).

create or replace function survivor_loss_counts(p_pool_id uuid)
returns table (user_id uuid, losses int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_rules jsonb;
  v_lives int;
  v_start int;
  v_users uuid[];
  v_joined timestamptz[];
  v_losses int[];
  v_loss boolean[];
  v_week record;
  v_alive int;
  v_falling int;
  i int;
begin
  select coalesce(settings->'survivor', '{}'::jsonb) into v_rules from pools where id = p_pool_id;
  if v_rules is null then return; end if;
  v_lives := coalesce(nullif(v_rules->>'lives', '')::int, 1);
  v_start := coalesce(nullif(v_rules->>'start_week', '')::int, 1);

  select coalesce(array_agg(pm.user_id order by pm.user_id), '{}'), coalesce(array_agg(pm.joined_at order by pm.user_id), '{}')
    into v_users, v_joined
  from pool_members pm
  where pm.pool_id = p_pool_id
    and not exists (select 1 from pool_member_bench b where b.pool_id = pm.pool_id and b.user_id = pm.user_id);
  if cardinality(v_users) = 0 then return; end if;
  v_losses := array_fill(0, array[cardinality(v_users)]);

  for v_week in
    select sl.id, sl.week,
      (select max(g.start_at) from slate_games sg join games g on g.id = sg.game_id where sg.slate_id = sl.id and not sg.voided) as last_start,
      not exists (
        select 1 from slate_games sg join games g on g.id = sg.game_id
        where sg.slate_id = sl.id and not sg.voided and not game_started(g.start_at, g.time_tbd, g.status)
      ) as closed
    from slates sl
    where sl.pool_id = p_pool_id and sl.status <> 'draft' and sl.week >= v_start
    order by sl.week
  loop
    -- This week, for every entry (in v_users order): did it cost a life? (The same tests as before.)
    select array_agg(
      (p.user_id is null and v_week.last_start is not null and v_week.closed and u.joined <= v_week.last_start)
      or
      (p.user_id is not null and not coalesce(sg.voided, false) and g.status = 'final'
       and coalesce(sg.override_home_score, g.home_score) is not null
       and coalesce(sg.override_away_score, g.away_score) is not null
       and (
         case when p.team_id = g.home_team_id
           then coalesce(sg.override_home_score, g.home_score) - coalesce(sg.override_away_score, g.away_score)
           else coalesce(sg.override_away_score, g.away_score) - coalesce(sg.override_home_score, g.home_score)
         end < 0
         or (coalesce(sg.override_home_score, g.home_score) = coalesce(sg.override_away_score, g.away_score)
             and coalesce(v_rules->>'tie', 'loss') <> 'win')
       ))
      order by u.ord)
      into v_loss
    from unnest(v_users, v_joined) with ordinality as u(uid, joined, ord)
    left join survivor_picks p on p.slate_id = v_week.id and p.user_id = u.uid
    left join slate_games sg on sg.slate_id = v_week.id and sg.game_id = p.game_id
    left join games g on g.id = p.game_id;

    v_alive := 0;
    v_falling := 0;
    for i in 1 .. cardinality(v_users) loop
      if v_losses[i] < v_lives then
        v_alive := v_alive + 1;
        if coalesce(v_loss[i], false) and v_losses[i] + 1 >= v_lives then v_falling := v_falling + 1; end if;
      end if;
    end loop;

    -- Everyone still alive went out together: the week doesn't count for them.
    continue when v_alive >= 2 and v_falling = v_alive and v_week.week < 23;

    for i in 1 .. cardinality(v_users) loop
      if v_losses[i] < v_lives and coalesce(v_loss[i], false) then v_losses[i] := v_losses[i] + 1; end if;
    end loop;
  end loop;

  return query select u.uid, v_losses[u.ord::int] from unnest(v_users) with ordinality as u(uid, ord);
end;
$$;

/** How many lives an entry has lost (see survivor_loss_counts). Same name and use as before. */
create or replace function survivor_losses(p_pool_id uuid, p_user_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select l.losses from survivor_loss_counts(p_pool_id) l where l.user_id = p_user_id), 0);
$$;

revoke execute on function survivor_loss_counts(uuid) from public, anon, authenticated;
revoke execute on function survivor_losses(uuid, uuid) from public, anon;
grant execute on function survivor_losses(uuid, uuid) to authenticated;
