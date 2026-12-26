"use client";

import { useWords } from "@/i18n/WordsProvider";
import Image from "next/image";
import { CANCEL_BUTTON, PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { Icon } from "@/components/ui/Icon";
import { HOME_ASSISTANT_GUIDES, homeAssistantGuideCopy, type HomeAssistantSetupKind } from "@/lib/home-assistant";

/** Home Assistant's own buttons are drawn 32 points tall, under the step they open. */
const BUTTON_HEIGHT = 32;

/**
 * What Get it for Home Assistant opens: the steps that bring FamilyFi into Home Assistant where this
 * FamilyFi runs (`HOME_ASSISTANT_GUIDES`), each with Home Assistant's own My Home Assistant button. On
 * its own computer the last step is Connect Home Assistant, which `onConnect` opens in its place; the
 * FamilyFi app and the demo end at Home Assistant finding FamilyFi, with the full instructions instead.
 */
export function HomeAssistantSetupSheet({ kind, onClose, onConnect }: { kind: HomeAssistantSetupKind; onClose: () => void; onConnect: () => void }) {
  const words = useWords();
  const { t } = words;
  const copy = homeAssistantGuideCopy(words);
  const guide = HOME_ASSISTANT_GUIDES[kind];
  const more = (className: string) => (
    <a href={guide.guide} target="_blank" rel="noreferrer" data-testid="ha-setup-guide" className={className}>
      {copy.more}
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
  return (
    <SheetFrame
      title={t(guide.title)}
      size="confirm"
      sub={t(guide.sub)}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={CANCEL_BUTTON}>
            {t("connect.cancel")}
          </button>
          {guide.connects ? (
            <button type="button" data-testid="ha-setup-connect" onClick={onConnect} className={PRIMARY_BUTTON}>
              {copy.connect}
            </button>
          ) : (
            more(`${PRIMARY_BUTTON} inline-flex items-center gap-1`)
          )}
        </>
      }
    >
      <ol data-testid="ha-setup-steps" className="flex flex-col gap-3 text-[14px]">
        {guide.steps.map((step, index) => (
          <li key={step.text} className="flex gap-2">
            <span className="w-4 flex-none font-semibold text-[var(--ff-muted)]">{index + 1}.</span>
            <div className="flex min-w-0 flex-col items-start gap-2">
              <span>{t(step.text)}</span>
              {step.button ? (
                <a href={step.button.url} target="_blank" rel="noreferrer" className="block rounded-[6px]">
                  <Image
                    src={step.button.src}
                    alt={t(step.button.label)}
                    width={step.button.width}
                    height={BUTTON_HEIGHT}
                    unoptimized
                    className="block max-w-full"
                    style={{ width: step.button.width, height: "auto" }}
                  />
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {guide.connects ? <p className="mt-3 text-[14px]">{more("inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)]")}</p> : null}
    </SheetFrame>
  );
}
