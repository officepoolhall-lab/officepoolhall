import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * The project's server keys: the new secret keys (SUPABASE_SECRET_KEYS, a JSON object by name,
 * added by Supabase) and the legacy service_role key while it's still on.
 */
function secretKeys(): string[] {
  const keys: string[] = [];
  try {
    const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    for (const k of Object.values(all)) if (typeof k === "string" && k) keys.push(k);
  } catch {
    // Not set yet: the legacy key below.
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) keys.push(legacy);
  return keys;
}

/**
 * The key these functions use for the database: a new secret key ("default" if there is one,
 * else whichever the project has, as when "default" was replaced), else the legacy one.
 */
export function serviceKey(): string {
  try {
    const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    const key = all.default ?? Object.values(all).find((k) => typeof k === "string" && k);
    if (key) return key;
  } catch {
    // fall through
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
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
