import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * The project's secret keys (SUPABASE_SECRET_KEYS, a JSON object by name, set by Supabase). The
 * legacy service_role key is off and is never accepted, even though Supabase still sets it.
 */
function secretKeys(): string[] {
  try {
    const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    return Object.values(all).filter((k): k is string => typeof k === "string" && k.length > 0);
  } catch {
    return [];
  }
}

/**
 * The key these functions use for the database: the "default" secret key, else whichever secret
 * key the project has (as when "default" was replaced).
 */
export function serviceKey(): string {
  let all: Record<string, string> = {};
  try {
    all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
  } catch {
    // reported below
  }
  const key = all.default ?? secretKeys()[0];
  if (!key) throw new Error("SUPABASE_SECRET_KEYS has no secret key");
  return key;
}

export function adminClient() {
  return createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Compares in constant time, so a wrong key's timing says nothing about the right one. */
function sameKey(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Whether the caller holds one of the project's secret keys, in the apikey header (as the
 * scheduler sends it) or as the bearer token. The functions run with the gateway's JWT check off
 * (it only understands Supabase's legacy keys), so this is what keeps everyone else out.
 */
export function isServiceCaller(req: Request): boolean {
  const keys = secretKeys();
  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const sent = [req.headers.get("apikey") ?? "", bearer].filter(Boolean);
  return sent.some((s) => keys.some((k) => sameKey(s, k)));
}

/** These jobs spend API quota, so only the server (pg_cron and the app's server actions) may run them. */
export function requireServiceRole(req: Request): Response | null {
  return isServiceCaller(req) ? null : json({ error: "service role required" }, 403);
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export async function readBody<T>(req: Request): Promise<Partial<T>> {
  try {
    return (await req.json()) ?? {};
  } catch {
    return {};
  }
}

/** Wrap a handler so thrown errors (ESPN/Odds API down, etc.) come back as JSON. */
export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      return await fn(req);
    } catch (e) {
      console.error(e);
      return json({ error: e instanceof Error ? e.message : String(e) }, 502);
    }
  };
}
