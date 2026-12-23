import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

/**
 * Service-role client: bypasses RLS. Server-only — never import this from a
 * Client Component. Use it only for ingestion (schedule/lines/scores), after
 * checking the caller is the commissioner.
 */
export function createAdminClient() {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * The server's key: Supabase's secret key (SUPABASE_SECRET_KEY), else the legacy service_role
 * key while it's still set. Preview deployments talk to the staging database
 * (NEXT_PUBLIC_SUPABASE_URL is set to staging for Preview in Vercel), so they use staging's
 * (STAGING_SECRET_KEY, else STAGING_SERVICE_ROLE_KEY; Preview only).
 */
function serviceRoleKey(): string {
  const staging = process.env.STAGING_SECRET_KEY || process.env.STAGING_SERVICE_ROLE_KEY;
  if (process.env.VERCEL_ENV !== "production" && staging) return staging;
  return (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!;
}
