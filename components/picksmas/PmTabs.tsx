import Link from "next/link";
import { CheckIcon, chipClass } from "@/components/ui";
import { FitText } from "@/components/FitText";

// The contest tabs across the top of Picksmas' My Picks and Standings: links (?c=), so each
// tab is its own page and a refresh or shared link keeps it. Nothing scrolls. On phones the tabs
// stay on one line: each takes an equal share, shows its short name, and its text shrinks to fit.
// A check marks a contest the viewer has finished.

export type PmTabLink = { id: string; label: string; short?: string; done?: boolean; soon?: boolean };

export function PmTabs({ base, tabs, active, param = "c" }: { base: string; tabs: PmTabLink[]; active: string; param?: string }) {
  return (
    <nav aria-label="Contests" className="mb-4">
      <div className="flex gap-1 sm:flex-wrap sm:gap-1.5">
        {tabs.map((t, i) => (
          <Link
            key={t.id}
            href={i === 0 ? base : `${base}${base.includes("?") ? "&" : "?"}${param}=${t.id}`}
            aria-current={t.id === active ? "page" : undefined}
            className={`${chipClass(t.id === active, "", "sm")} min-w-0 flex-1 basis-0 justify-center !gap-0.5 !px-1.5 whitespace-nowrap sm:flex-none sm:basis-auto sm:!gap-1 sm:!px-2.5 ${t.soon && t.id !== active ? "text-muted" : ""}`}
          >
            {t.done && <CheckIcon className="size-3.5 shrink-0 text-win" />}
            <FitText min={9} className="min-w-0">
              <span className="sm:hidden">{t.short ?? t.label}</span>
              <span className="hidden sm:inline">{t.label}</span>
            </FitText>
          </Link>
        ))}
      </div>
    </nav>
  );
}
