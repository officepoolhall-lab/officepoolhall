import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { buttonClass } from "@/components/ui";
import { safeNext } from "@/lib/auth";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Where an emailed sign-in link lands (via /auth/confirm). The link alone doesn't sign in: the
 * button does (a POST to /auth/confirm), so an email scanner opening the link can't use up the
 * one-time token before the person does. See app/auth/confirm/route.ts.
 */
export default async function SignInLinkPage({ searchParams }: PageProps<"/auth/link">) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const tokenHash = one(params.token_hash);
  const type = one(params.type) || "email";
  const next = safeNext(one(params.next));

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-12">
      <div className="mb-8 text-center">
        <Logo />
      </div>
      {tokenHash ? (
        <form method="post" action="/auth/confirm" className="space-y-4 text-center">
          <input type="hidden" name="token_hash" value={tokenHash} />
          <input type="hidden" name="type" value={type} />
          <input type="hidden" name="next" value={next} />
          <h1 className="text-xl font-bold">Almost there</h1>
          <p className="text-sm text-muted">Press the button to finish signing in.</p>
          <button type="submit" className={buttonClass("accent", "w-full")}>
            Sign in
          </button>
        </form>
      ) : (
        <p className="text-center text-sm text-muted">
          That sign-in link is incomplete. <a href="/login" className="font-semibold text-accent">Request a new one</a>.
        </p>
      )}
    </main>
  );
}
