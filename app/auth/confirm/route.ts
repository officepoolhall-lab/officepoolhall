import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { doneUrl, safeNext } from "@/lib/auth";

// Magic-link target. Uses token_hash (not PKCE) so the link works even when the
// email opens in a different browser than the one that requested it.
//
// Opening the link (GET) doesn't sign in: it shows a "Sign in" button (/auth/link), and only
// pressing it (POST here) uses up the one-time token. Work email systems (Microsoft Defender,
// Proofpoint, Mimecast) open every link in an email within seconds to scan it. When opening
// signed in, the scanner used the token first, so the person's own click, and the code in the
// same email (the same token), came back "invalid or expired" (seen Dec 24, 2026).

const loginError = (request: NextRequest, next: string) => {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", "That sign-in link is invalid or expired. Request a new one.");
  url.searchParams.set("next", next);
  return url;
};

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const next = safeNext(params.get("next"));
  if (!tokenHash) return NextResponse.redirect(loginError(request, next));
  const url = new URL("/auth/link", request.url);
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", params.get("type") ?? "email");
  url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const tokenHash = String(form.get("token_hash") ?? "");
  const type = String(form.get("type") ?? "email") as EmailOtpType;
  const next = safeNext(String(form.get("next") ?? ""));
  if (tokenHash) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    // 303: the browser follows a POST's redirect with a GET.
    if (!error) return NextResponse.redirect(doneUrl(next, request.url), 303);
  }
  return NextResponse.redirect(loginError(request, next), 303);
}
