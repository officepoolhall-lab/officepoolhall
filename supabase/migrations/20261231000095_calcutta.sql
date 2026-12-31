-- NCAA Tournament Calcutta pools (settings.format = 'calcutta'): the auction happens live, in the
-- room or on a call; the commissioner records each sale here and the site does the math.
--   calcutta_lots: what's sold. One lot per First Round spot (an Opening Round spot is one lot:
--     whoever wins it), or a bundle of spots. Price and time once sold.
--   calcutta_owners: who bought a lot, and their share (all of it, or a split adding to 100).
-- Pool members and guests read them; only the server writes (the commissioner's actions check the role).

create table if not exists calcutta_lots (
  id uuid primary key default gen_random_uuid(),
  pool_id uuid not null references pools(id) on delete cascade,
  -- The bracket's First Round spots in the lot (region * 16 + position).
  slots int[] not null check (cardinality(slots) >= 1),
  -- A bundle's name ("All 16 seeds"); null for a single spot.
  label text,
  -- The order lots come up in the auction.
  sort_order int not null default 0,
  price numeric(12,2) check (price is null or price >= 0),
  sold_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists calcutta_lots_pool on calcutta_lots (pool_id, sort_order);

create table if not exists calcutta_owners (
  lot_id uuid not null references calcutta_lots(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  -- Percent of the lot (price and winnings), 0 < share ≤ 100; a lot's shares add to 100.
  share numeric(6,3) not null check (share > 0 and share <= 100),
  primary key (lot_id, user_id)
);
create index if not exists calcutta_owners_user on calcutta_owners (user_id);

alter table calcutta_lots enable row level security;
alter table calcutta_owners enable row level security;

drop policy if exists calcutta_lots_read on calcutta_lots;
create policy calcutta_lots_read on calcutta_lots for select to authenticated using (pool_id = any (my_viewable_pools()));
drop policy if exists calcutta_owners_read on calcutta_owners;
create policy calcutta_owners_read on calcutta_owners for select to authenticated
  using (exists (select 1 from calcutta_lots l where l.id = lot_id and l.pool_id = any (my_viewable_pools())));
