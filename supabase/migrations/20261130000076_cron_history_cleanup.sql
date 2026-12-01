-- pg_cron keeps every run forever: 49,054 rows from Oct 16 to Nov 30, 2026 (~1,600 a day, mostly
-- poll-scores every 2 minutes). Keep 60 days, enough for the 30-day job health check
-- (claude/jobs-health-check.md). Runs daily at 3:41 Central (08:41 UTC in winter).
select cron.schedule('cron-history-cleanup', '41 8 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '60 days'$$);
