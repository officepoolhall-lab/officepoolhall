import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyCreator } from "@/lib/notify";

/**
 * Vercel Cron, each morning (risk register R3): runs ops_health (migration 077), the jobs health
 * check plus the key integrity checks, and emails officepoolhall@gmail.com when any row is an
 * error or a warning. On Mondays it also sends an all-clear, so a silent week means the check
 * itself stopped running.
 *
 * Needs CRON_SECRET (Vercel sends it as a Bearer token): without it this route refuses, since it
 * reads scheduler history and sends email. The reply carries counts only, never the details.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data, error } = await createAdminClient().rpc("ops_health", { p_hours: 26 });
  if (error) {
    // The check itself failing is worth an email too.
    await notifyCreator("Office Pool Hall: daily health check failed to run", `ops_health returned an error:\n\n${error.message}`);
    return NextResponse.json({ ok: false, error: "ops_health failed" }, { status: 500 });
  }

  const rows = data ?? [];
  const problems = rows.filter((r) => r.status === "error" || r.status === "warn");
  const errors = problems.filter((r) => r.status === "error").length;
  const monday = new Date().toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Chicago" }) === "Monday";

  let emailed = false;
  if (problems.length) {
    const lines = problems
      .sort((a, b) => (a.status === b.status ? 0 : a.status === "error" ? -1 : 1))
      .map((r) => `${r.status.toUpperCase()} · ${r.area} · ${r.check_name}\n   ${r.detail}`);
    emailed = await notifyCreator(
      `Office Pool Hall: ${errors ? `${errors} error${errors === 1 ? "" : "s"}` : `${problems.length} warning${problems.length === 1 ? "" : "s"}`} in today's health check`,
      `${lines.join("\n\n")}\n\nWhat to do: see the runbooks in the risk register (project doc claude/risk-register.md).\nJob runs and replies are from the last 26 hours; the data checks are as of now.`,
    );
  } else if (monday) {
    const jobs = rows.filter((r) => r.area === "jobs").map((r) => `${r.check_name}: ${r.detail}`);
    emailed = await notifyCreator("Office Pool Hall: weekly all-clear", `Every check passed this morning.\n\n${jobs.join("\n")}`);
  }

  return NextResponse.json({ ok: true, checks: rows.length, errors, warnings: problems.length - errors, emailed });
}
