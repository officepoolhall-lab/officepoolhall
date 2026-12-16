-- Picksmas: each player's season per-game averages of the stats a contest counts ({"PTS": 24.1,
-- "REB": 7.3} for NBA players), beside fppg. Single Stat sorts its players by the contest's stat.
alter table picksmas_players add column if not exists averages jsonb;
