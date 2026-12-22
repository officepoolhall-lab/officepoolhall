-- Co-commissioners: a pool's main commissioner (pools.commissioner_id) can make other members
-- commissioners too. They run the pool alongside the main commissioner, but only the main
-- commissioner changes who is one, and nobody can remove or demote the main commissioner.
-- (The database's own jobs and deleting the whole pool are unaffected.)
create or replace function pool_members_role_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
begin
  if not is_end_user_request() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select commissioner_id into v_owner from pools where id = old.pool_id;
  -- The pool itself is being deleted (its members go with it).
  if v_owner is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.user_id = v_owner and (tg_op = 'DELETE' or new.role <> 'commissioner') then
    raise exception 'The pool''s main commissioner can''t be removed or changed.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and new.role is distinct from old.role and auth.uid() is distinct from v_owner then
    raise exception 'Only the main commissioner can add or remove co-commissioners.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' and old.role = 'commissioner' and old.user_id <> auth.uid() and auth.uid() is distinct from v_owner then
    raise exception 'Only the main commissioner can remove a co-commissioner.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists pool_members_role_guard on pool_members;
create trigger pool_members_role_guard before update or delete on pool_members
  for each row execute function pool_members_role_guard();
