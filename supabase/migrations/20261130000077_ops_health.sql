-- Daily health check (risk register R3): the Step 4 jobs check plus the key integrity checks,
-- as one function the /api/ops/health cron calls each morning. It emails officepoolhall@gmail.com
-- when any row is an error or warning. Scheduled-job runs and backend replies are judged over
-- the last p_hours (default 26: a day plus slack); the data checks look at the current state.
-- Service role only: it reads scheduler history and backend replies.
create or replace function ops_health(p_hours int default 26)
returns table (status text, area text, check_name text, detail text)
language sql stable security definer set search_path = public as $$
with
jobs as (
  select j.jobid, j.jobname, j.schedule, j.active,
         case
           when j.schedule ~ '^\*/[0-9]+ \* \* \* \*$' then split_part(split_part(j.schedule, ' ', 1), '/', 2)::int
           when j.schedule ~ '^[0-9]+ \* \* \* \*$' then 60
           when j.schedule ~ '^[0-9]+ [0-9]+,[0-9]+ \* \* \*$' then 720
           when j.schedule ~ '^[0-9]+ \*/[0-9]+ \* \* \*$' then 60 * split_part(split_part(j.schedule, ' ', 2), '/', 2)::int
           when j.schedule ~ '^[0-9]+ [0-9]+ \* \* \*$' then 1440
         end as every_min
  from cron.job j
),
runs as (
  select d.jobid, d.status, d.return_message, d.start_time,
         d.start_time - lag(d.start_time) over (partition by d.jobid order by d.start_time) as gap
  from cron.job_run_details d
  where d.start_time > now() - make_interval(hours => greatest(p_hours, 1) + 48)
),
job_stats as (
  select j.jobname, j.schedule, j.active, j.every_min,
         count(*) filter (where r.start_time > now() - make_interval(hours => p_hours)) as runs,
         count(*) filter (where r.status = 'failed' and r.start_time > now() - make_interval(hours => p_hours)) as failed,
         count(*) filter (where r.status in ('running', 'starting') and r.start_time < now() - interval '15 minutes') as stuck,
         max(r.start_time) filter (where r.status = 'succeeded') as last_ok,
         (array_agg(left(r.return_message, 120) order by r.start_time desc)
            filter (where r.status = 'failed' and r.start_time > now() - make_interval(hours => p_hours)))[1] as last_error,
         max(r.gap) filter (where r.start_time > now() - make_interval(hours => p_hours)) as longest_gap
  from jobs j left join runs r on r.jobid = j.jobid
  group by j.jobname, j.schedule, j.active, j.every_min
)
-- Scheduled jobs
select case when not s.active then 'error'
            when s.failed > 0 or s.stuck > 0 then 'error'
            when s.last_ok is null or s.last_ok < now() - make_interval(mins => 3 * coalesce(s.every_min, 1440)) then 'error'
            when s.longest_gap > make_interval(mins => 3 * coalesce(s.every_min, 1440)) then 'warn'
            else 'ok' end,
       'jobs', s.jobname,
       concat_ws('; ',
         case when not s.active then 'turned OFF' end,
         s.runs || ' runs, ' || s.failed || ' failed',
         case when s.stuck > 0 then s.stuck || ' stuck running' end,
         'last success ' || coalesce(to_char(s.last_ok at time zone 'America/Chicago', 'Mon DD HH24:MI'), 'never'),
         case when s.failed > 0 then 'last error: ' || s.last_error end,
         case when s.longest_gap > make_interval(mins => 3 * coalesce(s.every_min, 1440))
              then 'longest gap ' || to_char(s.longest_gap, 'HH24"h"MI"m"') || ' (expected ~' || s.every_min || 'm)' end)
from job_stats s
union all
select 'error', 'jobs', 'missing: ' || x.name, 'scheduled in the migrations but not in cron.job'
from (values ('close-slates'), ('sync-schedule'), ('sync-lines'), ('poll-scores'), ('poll-golf'), ('sync-ranks'), ('golf-odds'), ('cron-history-cleanup')) x(name)
where not exists (select 1 from cron.job j where j.jobname = x.name)
union all
-- Backend job replies (kept ~6 hours, so this sees the morning's)
select 'error', 'edge functions', 'HTTP ' || coalesce(status_code::text, '-') || ' ' || coalesce(left(error_msg, 60), ''),
       count(*) || ' times; latest ' || to_char(max(created) at time zone 'America/Chicago', 'Mon DD HH24:MI')
       || '; reply: ' || coalesce(left((array_agg(content order by created desc))[1], 160), '-')
from net._http_response
where status_code >= 400 or timed_out or error_msg is not null
group by status_code, left(error_msg, 60)
union all
-- Symptoms in the data
select 'error', 'scores', 'games stuck in progress 6+ hours after kickoff',
       count(*) || ' (e.g. ' || min(sport || ' ' || to_char(start_at at time zone 'America/Chicago', 'Mon DD')) || ')'
from games where status = 'in_progress' and start_at between now() - interval '30 days' and now() - interval '6 hours'
having count(*) > 0
union all
select 'error', 'scores', 'pool games still scheduled 6+ hours after kickoff',
       count(*) || ' (e.g. ' || min(g.sport || ' ' || to_char(g.start_at at time zone 'America/Chicago', 'Mon DD HH24:MI')) || ')'
from games g
where g.status = 'scheduled' and not g.time_tbd
  and g.start_at between now() - interval '30 days' and now() - interval '6 hours'
  and exists (select 1 from slate_games sg join slates s on s.id = sg.slate_id where sg.game_id = g.id and s.status <> 'draft')
having count(*) > 0
union all
select 'error', 'weeks', 'open past their lock',
       count(*) || ' (e.g. ' || min(pl.slug || ' wk ' || s.week) || ')'
from slates s join pools pl on pl.id = s.pool_id
where s.status = 'open' and s.lock_at < now() - interval '15 minutes'
having count(*) > 0
union all
select 'error', 'weeks', 'every game finished but not graded',
       count(*) || ' (e.g. ' || min(x.slug || ' wk ' || x.week) || ')'
from (select pl.slug, s.week from slates s join pools pl on pl.id = s.pool_id
        join slate_games sg on sg.slate_id = s.id join games g on g.id = sg.game_id
      where s.status = 'locked'
      group by s.id, pl.slug, s.week
      having bool_and(sg.voided or sg.override_home_score is not null or g.status in ('final', 'postponed', 'cancelled'))) x
having count(*) > 0
union all
select 'error', 'grading', 'ungraded picks on finished games',
       count(*) || ' picks (e.g. ' || min(pl.slug) || ')'
from picks p join slates s on s.id = p.slate_id join pools pl on pl.id = s.pool_id
  join slate_games sg on sg.slate_id = p.slate_id and sg.game_id = p.game_id join games g on g.id = p.game_id
where s.status <> 'draft' and not sg.voided and g.status = 'final' and g.home_score is not null and p.result is null
having count(*) > 0
union all
select 'error', 'grading', 'picks on postponed/cancelled games not void',
       count(*) || ' picks (e.g. ' || min(pl.slug) || ')'
from picks p join slates s on s.id = p.slate_id join pools pl on pl.id = s.pool_id join games g on g.id = p.game_id
where s.status <> 'draft' and g.status in ('postponed', 'cancelled') and p.result is distinct from 'void'
having count(*) > 0
union all
select 'error', 'standings', 'weekly score differs from the sum of its picks',
       count(*) || ' rows (e.g. ' || min(pl.slug || ' wk ' || s.week) || ')'
from slate_scores ss join slates s on s.id = ss.slate_id join pools pl on pl.id = s.pool_id
where not ss.missed
  and ss.points <> coalesce((select sum(p.points) from picks p where p.slate_id = ss.slate_id and p.user_id = ss.user_id), 0)
                  + coalesce((select sum(tp.points) from tournament_picks tp join tournaments t on t.id = tp.tournament_id
                              where t.pool_id = s.pool_id and t.week = s.week and t.scoring <> 'champion_only'
                                and tp.points is not null and tp.user_id = ss.user_id), 0)
having count(*) > 0
union all
select 'error', 'lines', 'Supercontest games published without a frozen line',
       count(*) || ' (e.g. ' || min(pl.slug || ' wk ' || s.week) || ')'
from slate_games sg join slates s on s.id = sg.slate_id join pools pl on pl.id = s.pool_id
where s.status <> 'draft' and pl.settings->>'pick_type' = 'ats' and sg.locked_home_spread is null and not sg.voided
having count(*) > 0
union all
select 'error', 'golf', 'events past first tee time but never started',
       count(*) || ' (e.g. ' || min(name) || ')'
from golf_events where status = 'scheduled' and start_at between now() - interval '30 days' and now() - interval '1 day'
having count(*) > 0
union all
select 'warn', 'golf', 'events under way 5+ days after starting',
       count(*) || ' (e.g. ' || min(name) || ')'
from golf_events where status = 'in_progress' and start_at < now() - interval '5 days'
having count(*) > 0
union all
select 'error', 'golf', 'final events with no prize money',
       count(*) || ' (e.g. ' || min(e.name) || ')'
from golf_events e
where e.status = 'final' and e.start_at > now() - interval '30 days'
  and not exists (select 1 from golf_results r where r.event_id = e.id and r.earnings > 0)
having count(*) > 0
union all
select 'warn', 'teams', 'unmatched team names from ESPN / odds feed',
       count(*) || ' (e.g. ' || min(sport || ': ' || raw_name) || ')'
from team_match_queue where not resolved and last_seen_at > now() - interval '30 days'
having count(*) > 0
$$;
revoke execute on function ops_health(int) from public, anon, authenticated;
grant execute on function ops_health(int) to service_role;
