-- A hidden pool: kept (its weeks, picks and members stay), but off everyone's My Pools list and
-- left alone by the daily finalize job. Pages still open by link. Used for RT Supercontest,
-- which the signed-out homepage draws its previews from (lib/landingShots.ts).
alter table pools add column if not exists hidden boolean not null default false;

update pools set hidden = true where slug = 'rt-supercontest';
