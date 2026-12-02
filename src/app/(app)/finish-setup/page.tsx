"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { EDITOR_PAGE } from "@/components/ui/BackLink";
import { saveTimezone, skipSetupStep } from "@/lib/settings-writes";
import { SETUP_COPY as COPY, setupRows, setupStepsLeft } from "@/lib/setup-steps";
import { SetupCard, SetupDone } from "@/ui/SetupContent";

/**
 * Setup: the steps that finish setting the household up, first in the navigation and the page
 * FamilyFi opens on while any is left. Once the last is done it says so and leads to Family; the
 * navigation drops it.
 */
export default function FinishSetupPage() {
  const router = useRouter();
  const { household, devices, groups, rules, accounts, store, busy } = useAppData();
  const [saving, setSaving] = useState(false);
  const rows = household ? setupRows({ setup: household.setup, household, devices, groups, rules, accounts }) : [];
  const left = setupStepsLeft(rows);
  return (
    <>
      <PageHeader title={COPY.title} sub={COPY.sub} />
      <div className={EDITOR_PAGE}>
        {rows.length && left === 0 ? <SetupDone onOpenFamily={() => router.push("/family")} /> : null}
        {rows.length ? (
          <SetupCard
            rows={rows}
            disabled={busy}
            saving={saving}
            onSave={async ({ timezone }) => {
              setSaving(true);
              try {
                await saveTimezone(store.mutate, timezone);
              } finally {
                setSaving(false);
              }
            }}
            onSkip={(id) => void skipSetupStep(store.mutate, id)}
          />
        ) : null}
      </div>
    </>
  );
}
