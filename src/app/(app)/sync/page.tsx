"use client";

import { useWords } from "@/i18n/WordsProvider";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { syncCopy } from "@/lib/sync-copy";
import { reconcileNow } from "@/lib/sync-writes";
import { SyncContent } from "@/ui/SyncContent";

export default function SyncPage() {
  const COPY = syncCopy(useWords());
  const { sync, household, store, busy } = useAppData();
  return (
    <>
      <PageHeader title={COPY.title} sub={COPY.sub} />
      <div className="p-4 md:p-6">
        <SyncContent
          sync={sync}
          timezone={household?.timezone ?? "America/New_York"}
          busy={busy}
          onReconcile={() => void reconcileNow(store.mutate)}
        />
      </div>
    </>
  );
}
