"use client";

import { useWords } from "@/i18n/WordsProvider";
import { TRANSLATION_ISSUE } from "@/lib/translation-help";
import { CopyRow } from "@/components/ui/CopyRow";
import { Icon } from "@/components/ui/Icon";
import { Marked } from "@/ui/Marked";

/**
 * Help improve translations: a prompt for the person's own agent, which corrects FamilyFi's text by the
 * guide in its repository, and a GitHub form for someone without one. Web only, since the agent runs on
 * a computer.
 */
export function TranslationHelpCard({ prompt }: { prompt: string }) {
  const { t } = useWords();
  const steps = [t("settings.translationsStepCopy"), t("settings.translationsStepTell"), t("settings.translationsStepSend")];
  return (
    <section data-testid="translation-help" className="overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <div className="text-[14px] font-semibold">{t("settings.translationsTitle")}</div>
        <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{t("settings.translationsIntro")}</div>
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-3 text-[14px] leading-5">
        <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
          {steps.map((step, index) => (
            <li key={step} className="flex items-baseline gap-2">
              <span className="w-4 flex-none font-semibold text-[var(--ff-muted)]">{index + 1}.</span>
              <span className="min-w-0 flex-1">{step}</span>
            </li>
          ))}
        </ol>
        <CopyRow label={t("connect.agentPrompt")} copyLabel={t("connect.copyPrompt")} value={prompt} testId="translation-prompt" lang="en" hideLabel />
        <p>
          <Marked
            text={t("settings.translationsReport")}
            mark={(text) => (
              <a href={TRANSLATION_ISSUE} target="_blank" rel="noreferrer" data-testid="translation-issue" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
                {text}
                <Icon name="arrow-square-out" size={14} />
              </a>
            )}
          />
        </p>
      </div>
    </section>
  );
}
