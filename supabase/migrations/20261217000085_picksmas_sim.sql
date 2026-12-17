-- Picksmas: a simulation for one pool (site owner, for testing). Made-up final scores and box
-- scores for the pool's games, kept apart from the real games and box scores (which other pools
-- share), and read only by the server while a simulation is on. Clear simulation deletes them.
create table if not exists picksmas_sim (
  pool_id uuid not null references pools(id) on delete cascade,
  game_id uuid not null references games(id) on delete cascade,
  status text not null default 'final',
  home_score int,
  away_score int,
  -- Each player's line, by ESPN id: {"4065648": {"PTS": 31, "REB": 12, ...}}; NFL lines carry DKFP.
  stats jsonb not null default '{}',
  created_at timestamptz not null default now(),
  primary key (pool_id, game_id)
);

-- No policies: only the server (service role) reads or writes it.
alter table picksmas_sim enable row level security;
