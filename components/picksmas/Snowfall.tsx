// Picksmas' snowfall: a handful of flakes drifting down behind the page (globals.css:
// .xmas-flake). Fixed to the window and drifting over the page, faint and never in the way of
// a tap (pointer-events: none), under the sticky bars; hidden for anyone who has reduced motion
// turned on. Positions and speeds are fixed numbers, so the server and the
// browser draw the same thing.

const FLAKES = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37) % 100,
  size: 6 + ((i * 5) % 9),
  fall: 11 + ((i * 7) % 12),
  delay: -((i * 13) % 22),
  sway: 12 + ((i * 11) % 30),
  swayTime: 3 + ((i * 3) % 4),
  opacity: 0.35 + ((i * 17) % 40) / 100,
}));

export function Snowfall() {
  return (
    <div aria-hidden className="xmas-snow pointer-events-none fixed inset-0 z-[5] overflow-hidden">
      {FLAKES.map((f, i) => (
        <svg
          key={i}
          viewBox="0 0 24 24"
          width={f.size}
          height={f.size}
          className="xmas-flake text-[#B8BEC4] dark:text-white"
          style={{
            left: `${f.left}%`,
            opacity: f.opacity,
            ["--xmas-fall" as string]: `${f.fall}s`,
            ["--xmas-delay" as string]: `${f.delay}s`,
            ["--xmas-sway" as string]: `${f.sway}px`,
            ["--xmas-sway-time" as string]: `${f.swayTime}s`,
          }}
        >
          {/* A six-armed flake. */}
          <g stroke="currentColor" strokeWidth={2} strokeLinecap="round" fill="none">
            <path d="M12 2v20M3.3 7l17.4 10M3.3 17l17.4-10" />
            <path d="M12 5.5l-2-2M12 5.5l2-2M12 18.5l-2 2M12 18.5l2 2" />
          </g>
        </svg>
      ))}
    </div>
  );
}

/** A red Christmas ornament, for beside the Picksmas title. */
export function Ornament({ className = "size-5" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`inline-block shrink-0 ${className}`}>
      <rect x="9.5" y="2" width="5" height="3.5" rx="1" fill="#C9A227" />
      <path d="M12 2 C10.5 0.5 13.5 0.5 12 2" fill="none" stroke="#C9A227" strokeWidth="1" />
      <circle cx="12" cy="14" r="8.5" fill="#C62828" />
      <path d="M4 12.5 Q12 16 20 12.5" fill="none" stroke="#F9D976" strokeWidth="1.6" />
      <path d="M4.6 16.6 Q12 19.6 19.4 16.6" fill="none" stroke="#F9D976" strokeWidth="1.2" opacity="0.8" />
      <ellipse cx="8.6" cy="10.4" rx="1.6" ry="2.6" fill="#fff" opacity="0.45" transform="rotate(30 8.6 10.4)" />
    </svg>
  );
}
