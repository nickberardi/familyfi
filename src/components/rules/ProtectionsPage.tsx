"use client";

import { useRouter } from "next/navigation";
import { BackLink, EDITOR_PAGE } from "@/components/ui/BackLink";
import { useLeaveGuard } from "@/components/ui/use-leave-guard";
import { request } from "@/lib/api";
import { PROTECTIONS_COPY as COPY, protectionsDirty, protectionsSummary } from "@/lib/protections";
import { managedNetworks, ruleEditorBack } from "@/lib/rule-editor";
import type { Rule } from "@/lib/rules";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { ProtectionsForm } from "@/ui/ProtectionsForm";
import { useFilterOffer } from "@/ui/RuleEditorForm";
import { useProtectionsEditor } from "@/ui/use-rule-editor";

/** The built-in Household protections page on the web: the shared form under the page header and its Save. */
export function ProtectionsPage({ rule, returnGroup }: { rule: Rule; returnGroup: string | null }) {
  const router = useRouter();
  const { groups, unifi, store, busy } = useAppData();
  const { href: back, label: backLabel } = ruleEditorBack(returnGroup, groups);
  const editor = useProtectionsEditor({ rule, mutate: store.mutate, off: busy });
  const offer = useFilterOffer(request);
  const { draft } = editor;
  const dirty = protectionsDirty(rule, draft);
  useLeaveGuard(dirty);

  async function save() {
    if (await editor.save()) router.push(back);
  }

  return (
    <>
      <PageHeader title={COPY.title} sub={protectionsSummary(draft)} onAction={() => void save()} actionLabel={COPY.save} />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={backLabel} />
          {dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{COPY.unsaved}</span> : null}
        </div>
        <ProtectionsForm
          rule={rule}
          groups={groups}
          networks={managedNetworks(unifi)}
          catalog={offer === undefined ? undefined : (offer?.catalog ?? null)}
          filterName="UniFi Network"
          draft={draft}
          error={editor.error}
          edit={editor.edit}
          disabled={busy}
        />
      </form>
    </>
  );
}
