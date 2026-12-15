import { NextResponse } from "next/server";
import { gzipSync } from "node:zlib";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyCreator } from "@/lib/notify";

export const maxDuration = 120;

/**
 * Vercel Cron, Mondays (risk register R6): a copy of every pool's own data — settings, members,
 * weeks, picks, scores, and each format's entries — emailed to officepoolhall@gmail.com as one
 * gzipped JSON file. Supabase keeps 7 days of nightly backups; this copy sits outside Supabase
 * and goes back as far as the inbox does. Restoring from it is by hand (runbook C).
 *
 * Left out: ESPN-derived data that can be fetched again (games, teams, rankings, lines) except
 * the games pools use, golf scorecards (large, re-fetchable), and sign-in emails (accounts live
 * in Supabase Auth). Needs CRON_SECRET, like /api/ops/health.
 */
const TABLES: { table: string; columns?: string }[] = [
  { table: "pools" },
  { table: "pool_members" },
  { table: "profiles", columns: "id, display_name, first_name, last_name" },
  { table: "pool_guests" },
  { table: "entry_managers" },
  { table: "pool_member_bench" },
  { table: "slates" },
  { table: "slate_games" },
  { table: "picks" },
  { table: "slate_scores" },
  { table: "tournaments" },
  { table: "tournament_teams" },
  { table: "tournament_picks" },
  { table: "survivor_picks" },
  { table: "survivor_splits" },
  { table: "golf_events" },
  { table: "golf_picks" },
  { table: "golf_lineups" },
  { table: "golf_results", columns: "event_id, espn_golfer_id, golfer_name, pos, earnings, to_par, out, thru, rounds, amateur" },
  { table: "brackets" },
  { table: "bracket_teams" },
  { table: "bracket_entries" },
  { table: "bracket_results" },
  { table: "pickx_entries" },
  { table: "pf_teams" },
  { table: "pf_players" },
  { table: "pf_lineups" },
  { table: "pf_weekly_lineups" },
  { table: "squares_boards" },
  { table: "squares_claims" },
  { table: "board_posts" },
  { table: "board_replies" },
  { table: "audit_log" },
];

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = createAdminClient();
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  const problems: string[] = [];

  // PostgREST returns at most 1,000 rows a request: page through each table.
  const all = async (table: string, columns = "*") => {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error } = await db
        .from(table as never)
        .select(columns)
        .range(from, from + 999);
      if (error) throw new Error(`${table}: ${error.message}`);
      rows.push(...((page ?? []) as unknown[]));
      if (!page || page.length < 1000) return rows;
    }
  };

  for (const t of TABLES) {
    try {
      data[t.table] = await all(t.table, t.columns);
      counts[t.table] = data[t.table].length;
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  // The games pools use (their teams and scores), so picks can be read without ESPN.
  try {
    const ids = [...new Set((data.slate_games ?? []).map((r) => (r as { game_id: string }).game_id))];
    const games: unknown[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const { data: page, error } = await db.from("games").select("*").in("id", ids.slice(i, i + 200));
      if (error) throw new Error(`games: ${error.message}`);
      games.push(...(page ?? []));
    }
    data.games = games;
    counts.games = games.length;
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }

  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const json = JSON.stringify({ exported_at: new Date().toISOString(), counts, data });
  const file = gzipSync(Buffer.from(json));
  const mb = (file.length / 1048576).toFixed(1);
  const summary = Object.entries(counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

  const emailed = await notifyCreator(
    `Office Pool Hall: weekly data export ${day}${problems.length ? " (incomplete)" : ""}`,
    `Attached: every pool's data as of this morning (${mb} MB, gzipped JSON). Keep these emails: together with Supabase's 7 days of nightly backups, they're the history to restore from (runbook C in the risk register).\n\n${
      problems.length ? `Tables that failed:\n${problems.join("\n")}\n\n` : ""
    }Rows per table:\n${summary}`,
    [{ filename: `officepoolhall-export-${day}.json.gz`, content: file }],
  );

  return NextResponse.json({ ok: problems.length === 0, emailed, tables: Object.keys(counts).length, sizeMb: Number(mb), problems: problems.length });
}
