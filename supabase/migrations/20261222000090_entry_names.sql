-- Entry names: a commissioner can rename an entry for one pool (pool_members.entry_name). It
-- replaces the person's account name in that pool only; null means the account name. Members
-- can't set it themselves (only commissioners update pool_members).
alter table pool_members add column if not exists entry_name text
  check (entry_name is null or char_length(btrim(entry_name)) between 1 and 40);
