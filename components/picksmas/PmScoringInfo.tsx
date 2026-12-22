"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { contestScoring } from "@/lib/picksmasScoring";

/**
 * A small (i) beside a daily fantasy contest: hover it (or tap it on a phone) to see how that
 * contest is scored, from the same numbers the site scores with.
 */
export function PmScoringInfo({ contest, statLabel, className = "" }: { contest: string; statLabel?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const s = contestScoring(contest, statLabel);

  // Keep the card on screen: under the icon (or above it near the bottom), inside the window's edges.
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const place = () => {
      const r = btn.current!.getBoundingClientRect();
      const w = Math.min(320, window.innerWidth - 16);
      const h = card.current?.offsetHeight ?? 300;
      const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
      const up = r.bottom + 8 + h > window.innerHeight && r.top - 8 - h > 0;
      setPos({ left, top: up ? r.top - 8 - h : r.bottom + 8, up });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  // Close on a tap elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !btn.current?.contains(e.target as Node) && !card.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("pointerdown", off);
      document.removeEventListener("keydown", off);
    };
  }, [open]);

  // Hover opens it on a computer (a mouse); a short delay on leaving lets the pointer reach the card.
  const enter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    setOpen(true);
  };
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    hoverTimer.current = setTimeout(() => setOpen(false), 150);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={`How ${s.title.replace(/ scoring$/, "")} is scored`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onPointerEnter={enter}
        onPointerLeave={leave}
        className={`inline-grid size-[1.15em] shrink-0 cursor-pointer place-items-center rounded-full border border-current align-[-0.2em] text-[0.75em] leading-none font-bold text-muted transition hover:text-accent ${className}`}
      >
        i
      </button>
      {open && (
        <div
          ref={card}
          id={id}
          role="tooltip"
          onPointerEnter={enter}
          onPointerLeave={leave}
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: "min(20rem, calc(100vw - 1rem))" }}
          className="fixed z-50 max-h-[70vh] overflow-y-auto rounded-xl border border-accent/60 bg-bg p-3 text-left text-xs leading-snug font-normal tracking-normal text-ink normal-case shadow-xl"
        >
          <div className="text-[13px] font-bold">{s.title}</div>
          {s.intro && <p className="mt-1 text-muted">{s.intro}</p>}
          {s.sections.map((sec) => (
            <div key={sec.title} className="mt-2.5">
              <div className="text-[10px] font-bold tracking-wide text-accent uppercase">{sec.title}</div>
              <table className="mt-1 w-full tabular-nums">
                <tbody>
                  {sec.rows.map(([label, value]) => (
                    <tr key={label} className="border-b border-line/60 last:border-0">
                      <td className="py-0.5 pr-2">{label}</td>
                      <td className="py-0.5 text-right font-semibold whitespace-nowrap">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {sec.note && <p className="mt-1 text-[11px] text-muted">{sec.note}</p>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
