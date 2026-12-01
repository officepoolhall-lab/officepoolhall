-- Access-control test (Step 3) follow-ups.
-- 1. Visitors who aren't signed in can't call commissioner functions. Each already refuses anyone
--    but the commissioner; this removes visitors' access altogether. Signed-in users keep it
--    (commissioners call these from the site).
revoke execute on function add_open_slate_game(uuid, uuid, numeric) from public, anon;
revoke execute on function member_picks(uuid, uuid) from public, anon;
revoke execute on function slate_progress(uuid) from public, anon;
revoke execute on function freeze_slate_lines(uuid) from public, anon;
grant execute on function add_open_slate_game(uuid, uuid, numeric) to authenticated;
grant execute on function member_picks(uuid, uuid) to authenticated;
grant execute on function slate_progress(uuid) to authenticated;
grant execute on function freeze_slate_lines(uuid) to authenticated;

-- 2. Profile names: your own, and people you share a pool with (members, guests and co-managers
--    of any pool you can view). Was: every account's name, to anyone signed in.
drop policy if exists profiles_read on profiles;
create policy profiles_read on profiles for select using (
  id = (select auth.uid())
  or exists (select 1 from pool_members m
             where m.user_id = profiles.id and m.pool_id = any ((select my_viewable_pools())::uuid[]))
  or exists (select 1 from pool_guests g
             where g.user_id = profiles.id and g.pool_id = any ((select my_viewable_pools())::uuid[]))
  or exists (select 1 from entry_managers e
             where e.manager_id = profiles.id and e.pool_id = any ((select my_viewable_pools())::uuid[]))
);
