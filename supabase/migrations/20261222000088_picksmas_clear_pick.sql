-- Picksmas: take back a spread or total pick (click it again) before its game starts.
create or replace function clear_picksmas_pick(p_pool_id uuid, p_game_id uuid, p_kind text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  g games;
begin
  if auth.uid() is null or not exists (select 1 from pool_members where pool_id = p_pool_id and user_id = auth.uid()) then
    raise exception 'Join the pool to make picks.' using errcode = 'P0001';
  end if;
  if p_kind not in ('ats', 'ou') then
    raise exception 'Unknown pick type.' using errcode = 'P0001';
  end if;
  select * into g from games where id = p_game_id;
  if not found or not exists (select 1 from picksmas_games where pool_id = p_pool_id and game_id = p_game_id) then
    raise exception 'That game isn''t in this pool.' using errcode = 'P0001';
  end if;
  if g.start_at <= now() or g.status <> 'scheduled' then
    raise exception 'That game has started, so its picks are locked.' using errcode = 'P0001';
  end if;
  delete from picksmas_picks
  where pool_id = p_pool_id and user_id = auth.uid() and game_id = p_game_id and kind = p_kind;
end;
$$;
grant execute on function clear_picksmas_pick(uuid, uuid, text) to authenticated;
