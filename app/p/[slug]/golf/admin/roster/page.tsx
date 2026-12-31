import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { AdminRoster } from "@/components/AdminRoster";
import { SettingsSection } from "@/components/SettingsUI";
import { getGolfContext } from "@/lib/golf";
import { isSiteOwner } from "@/lib/siteOwner";
import { addGolfTestEntries, removeGolfTestEntries } from "../actions";

export const metadata: Metadata = { title: "Roster" };

/** The same roster as football and basketball (the admin layout has already checked the commissioner). */
export default async function GolfRosterPage({ params }: PageProps<"/p/[slug]/golf/admin/roster">) {
  const { slug } = await params;
  const ctx = await getGolfContext(slug);
  return (
    <div className="space-y-6">
      <AdminRoster ctx={ctx} slug={slug} timezone={ctx.displayTz} />
      {/* Site owner only: made-up entries, to rehearse the pool before real players join. */}
      {isSiteOwner(ctx.user.email) && (
        <SettingsSection title="Test entries" description="Site owner only. Adds 12 made-up entries with picks (One-and-Done: every tournament whose field is posted; Majors: every tournament whose field is built), so standings and scoring can be checked. Remove them before real players join.">
          <div className="flex flex-wrap gap-3 py-3">
            <ActionButton action={addGolfTestEntries.bind(null, slug)} kind="secondary" pendingLabel="Adding…">Add test entries</ActionButton>
            <ActionButton action={removeGolfTestEntries.bind(null, slug)} kind="secondary" pendingLabel="Removing…">Remove test entries</ActionButton>
          </div>
        </SettingsSection>
      )}
    </div>
  );
}
