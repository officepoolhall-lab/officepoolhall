"use client";

import { ActionForm, SubmitButton } from "@/components/ActionForm";
import type { ActionState } from "@/components/ActionForm";

/**
 * Commissioner → Roster: rename an entry for this pool only. Blank goes back to the person's
 * account name. Opens under the name, like Add email.
 */
export function EntryRename({
  current,
  accountName,
  action,
}: {
  /** The pool's name for the entry, or "" when it uses the account name. */
  current: string;
  accountName: string;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
}) {
  return (
    <details className="group/rename">
      <summary className="inline-flex cursor-pointer list-none text-xs font-semibold text-accent transition hover:underline [&::-webkit-details-marker]:hidden">
        Rename
      </summary>
      <ActionForm action={action} className="mt-2 grid gap-2 pb-1">
        <input
          name="entry_name"
          defaultValue={current}
          maxLength={40}
          placeholder={accountName}
          aria-label="Entry name in this pool"
          className="h-10 rounded-[10px] bg-bg px-3 text-sm outline-none ring-1 ring-line focus:ring-2 focus:ring-accent"
        />
        <span className="text-xs text-muted">This pool only. Leave blank to use their account name.</span>
        <SubmitButton pending="Saving…" className="!h-10">Save name</SubmitButton>
      </ActionForm>
    </details>
  );
}
