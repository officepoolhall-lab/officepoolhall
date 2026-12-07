-- End of a contest: a pool is "active" until its season is over, then "final".
--
-- A daily job (/api/ops/finalize) marks a pool final three days after its last game is decided,
-- and saves the final standings in final_standings (the record of how it ended; Playoff
-- Fantasy points are read from ESPN, so the snapshot is what's kept). A final pool is frozen:
-- players and the commissioner can't change picks, lineups, squares, members or settings until
-- the commissioner reopens it. Reopening turns auto_finalize off, so the job doesn't close it
-- again the next morning; the commissioner finalizes it by hand when they're done.
--
-- previous_pool_id links a pool started with "Run it back" to last season's.
--
-- Only the server (service role) and the database's own jobs change status. A signed-in
-- commissioner can still edit their pool's name and settings while it's active, as before.

alter table pools add column if not exists status text not null default 'active';
alter table pools drop constraint if exists pools_status_check;
alter table pools add constraint pools_status_check check (status in ('active', 'final'));
alter table pools add column if not exists finalized_at timestamptz;
alter table pools add column if not exists final_standings jsonb;
alter table pools add column if not exists auto_finalize boolean not null default true;
-- When the job first saw the season complete; it finalizes three days later.
alter table pools add column if not exists complete_since timestamptz;
alter table pools add column if not exists previous_pool_id uuid references pools(id) on delete set null;
create index if not exists pools_previous_pool_id_idx on pools (previous_pool_id);

-- A request from a player, a commissioner or the public squares link (as opposed to the server's
-- service role or a database job).
create or replace function is_end_user_request() returns boolean
language sql stable set search_path = public as $$
  -- The role from the request's token (PostgREST sets it); none for the database's own jobs.
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  ) in ('anon', 'authenticated');
$$;

-- Pools: end users can't touch the season columns, and can't change a final pool at all.
create or replace function guard_pool_season() returns trigger
language plpgsql set search_path = public as $$
begin
  if not is_end_user_request() then
    return new;
  end if;
  if old.status = 'final' then
    raise exception 'This pool is final. Reopen it on Commissioner → Settings to make changes.'
      using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status
     or new.finalized_at is distinct from old.finalized_at
     or new.final_standings is distinct from old.final_standings
     or new.auto_finalize is distinct from old.auto_finalize
     or new.complete_since is distinct from old.complete_since
     or new.previous_pool_id is distinct from old.previous_pool_id then
    raise exception 'The season status is set by the site.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists pools_guard_season on pools;
create trigger pools_guard_season before update on pools
  for each row execute function guard_pool_season();

-- Picks, lineups and squares: no adds or changes in a final pool from end users.
-- Deletes are left alone (removing a member or deleting the pool cascades through these).
-- The server's service role and the scoring jobs are never blocked, so grading shared games
-- for other pools carries on.
create or replace function block_final_pool_writes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_pool uuid;
begin
  if not is_end_user_request() then
    return new;
  end if;
  r := to_jsonb(new);
  v_pool := case
    when r ? 'pool_id' then (r->>'pool_id')::uuid
    when r ? 'slate_id' then (select pool_id from slates where id = (r->>'slate_id')::uuid)
    when r ? 'tournament_id' then (select pool_id from tournaments where id = (r->>'tournament_id')::uuid)
    when r ? 'bracket_id' then (select pool_id from brackets where id = (r->>'bracket_id')::uuid)
  end;
  if v_pool is not null and exists (select 1 from pools where id = v_pool and status = 'final') then
    raise exception 'This pool is final, so nothing in it can change. The commissioner can reopen it.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'picks', 'survivor_picks', 'survivor_split_requests', 'pickx_entries', 'pf_lineups',
    'pf_weekly_lineups', 'golf_picks', 'golf_lineups', 'squares_claims', 'squares_holds',
    'tournament_picks', 'bracket_entries'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on %I', t || '_final_freeze', t);
      execute format(
        'create trigger %I before insert or update on %I for each row execute function block_final_pool_writes()',
        t || '_final_freeze', t);
    end if;
  end loop;
  -- Members: no one new joins a final pool. Updates stay open, so the commissioner can still
  -- mark entry fees paid after the season.
  drop trigger if exists pool_members_final_freeze on pool_members;
  create trigger pool_members_final_freeze before insert on pool_members
    for each row execute function block_final_pool_writes();
end $$;

revoke all on function block_final_pool_writes() from public, anon, authenticated;
revoke all on function guard_pool_season() from public, anon, authenticated;
