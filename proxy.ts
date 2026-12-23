import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { forgetsSession, REMEMBER_COOKIE, sessionOnly } from "./lib/remember";

// Refreshes the Supabase session cookie on every request and sends signed-out
// visitors to /login. This is only an optimistic check; RLS is the real guard.

// Invite links render for signed-out visitors (which pool, then sign in) so texts and group
// chats can show a preview; the share-preview images are public too.
// The cron endpoints are called by Vercel with no session (they check CRON_SECRET themselves).
const PUBLIC_PATHS = ["/login", "/auth", "/join/", "/formats", "/board/", "/opengraph-image", "/twitter-image", "/api/golf/warm", "/api/brackets/sync", "/api/nfl/schedule", "/api/ops/health", "/api/ops/export", "/api/ops/finalize"];

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  // "Keep me signed in" unticked: refreshed sign-in cookies stay browser-session cookies.
  const forget = forgetsSession(request.cookies.get(REMEMBER_COOKIE)?.value);

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, forget ? sessionOnly(options) : options));
          Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const { pathname, search } = request.nextUrl;

  // The site's front page is public too (the landing page for signed-out visitors).
  if (!signedIn && pathname !== "/" && !PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
