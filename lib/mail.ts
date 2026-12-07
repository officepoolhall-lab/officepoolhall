import "server-only";

// Email to players and commissioners (a pool going final, an invite to next season), sent
// through Resend with RESEND_API_KEY from NOTIFY_EMAIL_FROM. Emails to the site's creator go
// through lib/notify.ts instead.

/** Sign-in placeholders for players added without an email (name@….invalid) can't receive mail. */
export const canEmail = (email: string | null | undefined): email is string =>
  Boolean(email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !/\.invalid$/i.test(email));

/** True if Resend took it. Failures are logged, never thrown. */
export async function sendEmail({ to, subject, text, replyTo }: { to: string; subject: string; text: string; replyTo?: string | null }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !canEmail(to)) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.NOTIFY_EMAIL_FROM || "Office Pool Hall <onboarding@resend.dev>",
        to: [to],
        subject,
        text,
        ...(canEmail(replyTo) ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error("sendEmail: Resend refused:", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (e) {
    console.error("sendEmail: send failed:", e);
    return false;
  }
}
