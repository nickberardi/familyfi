"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useWords } from "@/i18n/WordsProvider";
import { PageHeader } from "@/components/PageHeader";
import { ConnectAgentSheet } from "@/components/agents/ConnectAgentSheet";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/pair/SheetFrame";
import { copyText } from "@/components/ui/copy-text";
import { Icon } from "@/components/ui/Icon";
import { Marked, VALUE } from "@/ui/Marked";

function LoadingReference() {
  return <p className="px-6 py-4 text-[14px] text-[var(--ff-muted)]">{useWords().t("shell.apiLoading")}</p>;
}

const ApiReference = dynamic(() => import("@/components/ApiReference").then((mod) => mod.ApiReference), {
  ssr: false,
  loading: () => <LoadingReference />,
});

function specUrl(): string {
  return `${window.location.origin}/openapi`;
}

/**
 * System → API: the reference, a link to its specification to hand to a tool, and the same agent
 * prompt Pair Device makes. Swagger's own title block is hidden; the header says it once.
 */
export function ApiPage({ demo }: { demo: boolean }) {
  const { t } = useWords();
  // Where nothing can copy (a home server over plain http), the address is shown to select instead.
  const [copy, setCopy] = useState<"idle" | "copied" | "shown">("idle");
  const [connecting, setConnecting] = useState(false);

  return (
    <>
      <PageHeader
        title={t("shell.apiTitle")}
        sub={t("shell.apiSub")}
        secondary={
          <div className="flex basis-full justify-end gap-2 md:basis-auto">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setConnecting(true)}>
              {t("shell.apiAgent")}
            </button>
            <button
              type="button"
              className={`${PRIMARY_BUTTON} inline-flex items-center gap-1.5`}
              title={t("shell.apiSpecTitle")}
              onClick={() => {
                void copyText(specUrl()).then((done) => {
                  if (!done) {
                    setCopy("shown");
                    return;
                  }
                  setCopy("copied");
                  setTimeout(() => setCopy("idle"), 1500);
                });
              }}
            >
              <Icon name="copy" size={16} />
              {copy === "copied" ? t("shell.apiCopied") : t("shell.apiSpec")}
            </button>
          </div>
        }
      />
      {copy === "shown" ? (
        <p data-testid="api-spec-address" className="mx-4 mt-4 text-[14px] md:mx-6">
          <Marked text={t("shell.apiCopyUnavailable", { address: VALUE })} value={<span className="font-mono break-all select-all">{specUrl()}</span>} />
        </p>
      ) : null}
      {demo ? (
        <p data-testid="api-demo-note" lang="en" className="mx-4 mt-4 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px] md:mx-6">
          <Marked text={t("shell.apiDemo", { code: "demo_locked" })} mark={(code) => <code className="font-mono">{code}</code>} />
        </p>
      ) : null}
      <div className="ff-swagger min-w-0 px-2 pb-8 md:px-4">
        <ApiReference />
      </div>
      {connecting ? <ConnectAgentSheet onClose={() => setConnecting(false)} onConnected={() => undefined} /> : null}
    </>
  );
}
