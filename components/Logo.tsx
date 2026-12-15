/**
 * The Office Pool Hall logo: an 8-ball with a check mark where the 8 would be ("make your
 * picks"), and the "officepoolhall" wordmark. In dark mode the ball flips to light so it
 * doesn't vanish into the black background; the check is always the accent blue.
 */
export function LogoMark({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="46" fill="var(--ink)" />
      <circle cx="44" cy="42" r="21" fill="var(--bg)" />
      <path d="M34 43 L41 50 L55 34" fill="none" stroke="var(--accent)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M70 22 A30 30 0 0 1 80 40" fill="none" strokeWidth="4" strokeLinecap="round" stroke="var(--bg)" strokeOpacity="0.35" />
    </svg>
  );
}

/**
 * The logo dressed for Christmas (Picksmas pools only): the ball becomes a red ornament with a
 * gold cap and stripe, keeping the white spot and the check mark (in green).
 */
export function LogoOrnament({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <rect x="40" y="2" width="20" height="13" rx="3" fill="#C9A227" />
      <path d="M50 2 C44 -4 56 -4 50 2" fill="none" stroke="#C9A227" strokeWidth="3" />
      <circle cx="50" cy="56" r="42" fill="#C62828" />
      <path d="M10 60 Q50 76 90 60" fill="none" stroke="#F9D976" strokeWidth="5" />
      <circle cx="44" cy="46" r="18" fill="#fff" />
      <path d="M35 47 L41 53 L53 39" fill="none" stroke="#1E7B34" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M72 30 A28 28 0 0 1 82 46" fill="none" strokeWidth="4" strokeLinecap="round" stroke="#fff" strokeOpacity="0.4" />
    </svg>
  );
}

export function LogoWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`leading-none tracking-[-0.03em] text-ink ${className}`}>
      <span className="font-normal">office</span>
      <span className="font-extrabold">poolhall</span>
    </span>
  );
}

/** Mark over the wordmark (sign-in), or side by side (`inline`). */
export function Logo({ inline = false, className = "" }: { inline?: boolean; className?: string }) {
  return inline ? (
    <span role="img" aria-label="Office Pool Hall" className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark className="size-9" />
      <LogoWordmark className="text-[26px]" />
    </span>
  ) : (
    <span role="img" aria-label="Office Pool Hall" className={`flex flex-col items-center gap-4 ${className}`}>
      <LogoMark className="size-24" />
      <LogoWordmark className="text-[40px]" />
    </span>
  );
}
