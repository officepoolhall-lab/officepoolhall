-- Picksmas: ESPN's short status for each game ("Q3 4:32", "Halftime", "Final/OT"), for the
-- live scoreboard on Home. Refreshed with the scores.
alter table picksmas_games add column if not exists detail text;
