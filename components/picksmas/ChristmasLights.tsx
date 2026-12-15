// A string of Christmas lights across the top of Picksmas' pages: a drooping wire with bulbs in
// reds, greens and golds, each twinkling on its own beat (globals.css: .xmas-bulb). Drawn in
// SVG, so it scales cleanly; the strand repeats across any width and the overflow is clipped.

const COLORS = ["#E53935", "#2E7D32", "#F9A825", "#C62828", "#43A047", "#FFD54F"];
const SPAN = 64; // one dip of the wire, in px
const DIPS = 40; // wide enough for any screen

export function ChristmasLights({ className = "" }: { className?: string }) {
  const width = SPAN * DIPS;
  // The wire: a gentle sag between hooks.
  let wire = "M0 4";
  for (let i = 0; i < DIPS; i++) wire += ` Q${i * SPAN + SPAN / 2} 18 ${(i + 1) * SPAN} 4`;
  return (
    <div aria-hidden className={`pointer-events-none -mx-4 h-9 overflow-hidden lg:mx-0 ${className}`}>
      <svg width={width} height={36} viewBox={`0 0 ${width} 36`} className="block">
        <path d={wire} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-ink/40" />
        {Array.from({ length: DIPS }, (_, i) => {
          // One bulb at the bottom of each dip, tilted a little alternately.
          const x = i * SPAN + SPAN / 2;
          const color = COLORS[i % COLORS.length]!;
          const tilt = i % 2 ? 10 : -10;
          return (
            <g key={i} transform={`translate(${x} 11) rotate(${tilt})`}>
              {/* The socket. */}
              <rect x={-2.5} y={0} width={5} height={5} rx={1} className="fill-ink/50" />
              {/* The bulb and its glow. */}
              <g className="xmas-bulb" style={{ ["--xmas-delay" as string]: `${((i * 7) % 11) * 0.23}s`, ["--xmas-speed" as string]: `${2 + (i % 4) * 0.45}s` }}>
                <ellipse cx={0} cy={13} rx={9} ry={11} fill={color} opacity={0.22} />
                <path d="M-4.5 5 C-6.5 9 -6 16 0 20 C6 16 6.5 9 4.5 5 Z" fill={color} />
                <ellipse cx={-1.6} cy={9.5} rx={1.2} ry={2.6} fill="#fff" opacity={0.55} />
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
