"use client";

import { useState, useTransition } from "react";
import { savePicksmasPick } from "@/app/p/[slug]/picksmas/actions";

// One game's two picks on My Picks: against the spread (a team) and over/under. Each tap saves at
// once; the choice shows straight away and rolls back with a message if the save is refused.

type Opt = { value: string; label: string; sub: string };

function Choice({ slug, gameId, kind, options, initial, locked, label }: { slug: string; gameId: string; kind: "ats" | "ou"; options: Opt[]; initial: string | null; locked: boolean; label: string }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pick = (v: string) => {
    if (locked || pending || v === value) return;
    const before = value;
    setValue(v);
    setError(null);
    start(async () => {
      const r = await savePicksmasPick(slug, gameId, kind, v);
      if (r.error) {
        setValue(before);
        setError(r.error);
      }
    });
  };
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</p>
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label={label}>
        {options.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={locked}
              onClick={() => pick(o.value)}
              className={`flex min-w-0 cursor-pointer items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-left text-sm transition disabled:cursor-default ${
                on ? "border-accent bg-accent/10 font-semibold text-accent" : "border-line hover:bg-hover"
              } ${locked && !on ? "opacity-50" : ""}`}
            >
              <span className="truncate whitespace-nowrap">{o.label}</span>
              <span className="shrink-0 tabular-nums text-xs">{o.sub}</span>
            </button>
          );
        })}
      </div>
      {error && <p className="mt-1 text-xs text-loss">{error}</p>}
    </div>
  );
}

export function PmPickButtons(props: {
  slug: string;
  gameId: string;
  locked: boolean;
  ats: { options: Opt[]; initial: string | null; ready: boolean };
  ou: { options: Opt[]; initial: string | null; ready: boolean };
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Choice slug={props.slug} gameId={props.gameId} kind="ats" label="Against the spread" options={props.ats.options} initial={props.ats.initial} locked={props.locked || !props.ats.ready} />
      <Choice slug={props.slug} gameId={props.gameId} kind="ou" label="Over/under" options={props.ou.options} initial={props.ou.initial} locked={props.locked || !props.ou.ready} />
    </div>
  );
}
