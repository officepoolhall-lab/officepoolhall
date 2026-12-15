// Who may run these jobs: only callers holding the project's own server key. pg_cron sends it
// from the vault (service_role_key), and the app's server actions send it through supabase-js.
//
// Supabase is retiring the JWT-style service_role key for secret keys (sb_secret_…), which
// aren't JWTs, so the gateway can't verify them. JWT verification is therefore off for these
// functions (deploy workflow: --no-verify-jwt), and each call is checked here instead: the key it
// carries must exactly match one this project issued. That accepts the legacy service_role key
// (SUPABASE_SERVICE_ROLE_KEY) while it lasts and the new secret keys (SUPABASE_SECRET_KEYS), and
// nothing else: unlike the old check, a made-up token claiming "service_role" no longer passes.

function serverKeys(): string[] {
  const keys: string[] = [];
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) keys.push(legacy);
  try {
    const secret = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    for (const v of Object.values(secret)) if (typeof v === "string" && v) keys.push(v);
  } catch {
    // not set: legacy key only
  }
  return keys;
}

/** Compare without stopping at the first different character. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True if the request carries one of this project's server keys (Authorization: Bearer … or apikey). */
export function isServiceCall(req: Request): boolean {
  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const apikey = req.headers.get("apikey")?.trim() ?? "";
  const keys = serverKeys();
  return [bearer, apikey].some((t) => t !== "" && keys.some((k) => same(t, k)));
}
