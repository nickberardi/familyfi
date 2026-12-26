"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useWords } from "@/i18n/WordsProvider";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { EDITOR_PAGE } from "@/components/ui/BackLink";
import { saveTimezone, skipSetupStep } from "@/lib/settings-writes";
import { setupCopy, setupRows, setupStepsLeft } from "@/lib/setup-steps";
import { SetupCard, SetupDone } from "@/ui/SetupContent";

/**
 * Setup: the steps that finish setting the household up, first in the navigation and the page
 * FamilyFi opens on while any is left. Once the last is done it says so and leads to Family; the
 * navigation drops it. A household with no Setup is sent to Family.
 */
export default function FinishSetupPage() {
  const router = useRouter();
  const { household, devices, groups, rules, accounts, store, busy } = useAppData();
  const words = useWords();
  const COPY = setupCopy(words);
  const [saving, setSaving] = useState(false);
  const rows = household ? setupRows({ setup: household.setup, household, devices, groups, rules, accounts }, words) : [];
  const left = setupStepsLeft(rows);
  // A household with no Setup (the demo, or a server from before it) has nothing here: Family instead.
  const none = Boolean(household) && rows.length === 0;
  useEffect(() => {
    if (none) router.replace("/family");
  }, [none, router]);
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
