// The site's owner: the only account that can start pool types still kept private (Picksmas).
// Checked on the server when a pool is created or run back; the pool list hides those types
// from everyone else.
export const SITE_OWNER_EMAILS = ["cross.brooks.a@gmail.com"];

export const isSiteOwner = (email: string | null | undefined) => Boolean(email && SITE_OWNER_EMAILS.includes(email.trim().toLowerCase()));
