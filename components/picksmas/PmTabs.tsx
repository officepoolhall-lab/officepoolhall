import Link from "next/link";
import { CheckIcon, chipClass } from "@/components/ui";

// The contest tabs across the top of Picksmas' My Picks and Standings: links (?c=), so each
// tab is its own page and a refresh or shared link keeps it. One row; it scrolls sideways on
// phones rather than wrapping. A check marks a contest the viewer has finished.

export type PmTabLink = { id: string; label: string; done?: boolean; soon?: boolean };

export function PmTabs({ base, tabs, active, param = "c" }: { base: string; tabs: PmTabLink[]; active: string; param?: string }) {
  return (
    <nav aria-label="Contests" className="-mx-4 mb-4 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:px-0">
      <div className="flex w-max gap-1.5">
        {tabs.map((t, i) => (
          <Link
            key={t.id}
            href={i === 0 ? base : `${base}?${param}=${t.id}`}
            aria-current={t.id === active ? "page" : undefined}
            className={`${chipClass(t.id === active, "", "sm")} shrink-0 gap-1 whitespace-nowrap ${t.soon && t.id !== active ? "text-muted" : ""}`}
          >
            {t.done && <CheckIcon className="size-3.5 text-win" />}
            {t.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
