"use client";

import { CANCEL_BUTTON, PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { Icon } from "@/components/ui/Icon";
import { HOME_ASSISTANT_DEMO_SETUP, HOME_ASSISTANT_GUIDE_URL, HOME_ASSISTANT_SETUP } from "@/lib/home-assistant";

const LINK_OUT = "inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)]";

/**
 * What Get it for Home Assistant opens: the steps to add FamilyFi to Home Assistant, drawn as Google
 * Play's beta steps are, each a link into the person's own Home Assistant through My Home Assistant.
 * The last step is Connect Home Assistant, which `onConnect` opens in its place. The demo has no
 * FamilyFi to connect, so there it walks through running FamilyFi inside Home Assistant instead.
 */
export function HomeAssistantSetupSheet({ onClose, onConnect, demo = false }: { onClose: () => void; onConnect: () => void; demo?: boolean }) {
  const copy = demo ? HOME_ASSISTANT_DEMO_SETUP : HOME_ASSISTANT_SETUP;
  const guide = demo ? HOME_ASSISTANT_DEMO_SETUP.guide : HOME_ASSISTANT_GUIDE_URL;
  return (
    <SheetFrame
      title={copy.title}
      size="confirm"
      sub={copy.sub}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={CANCEL_BUTTON}>
            Cancel
          </button>
          {demo ? (
            <a href={guide} target="_blank" rel="noreferrer" data-testid="ha-setup-guide" className={`${PRIMARY_BUTTON} inline-flex items-center gap-1`}>
              {copy.more}
              <Icon name="arrow-square-out" size={14} />
            </a>
          ) : (
            <button type="button" data-testid="ha-setup-connect" onClick={onConnect} className={PRIMARY_BUTTON}>
              {HOME_ASSISTANT_SETUP.connect}
            </button>
          )}
        </>
      }
    >
      <ol data-testid="ha-setup-steps" className="flex flex-col gap-2.5 text-[14px]">
        {copy.steps.map((step, index) => (
          <li key={step.url} className="flex items-baseline gap-2">
            <span className="w-4 flex-none font-semibold text-[var(--ff-muted)]">{index + 1}.</span>
            <a href={step.url} target="_blank" rel="noreferrer" className={LINK_OUT}>
              {step.text}
              <Icon name="arrow-square-out" size={14} />
            </a>
          </li>
        ))}
        <li className="flex items-baseline gap-2">
          <span className="w-4 flex-none font-semibold text-[var(--ff-muted)]">{copy.steps.length + 1}.</span>
          <span>{copy.last}</span>
        </li>
      </ol>
      {demo ? null : (
        <>
          <p className="mt-3 text-[14px] text-[var(--ff-ink-2)]">{HOME_ASSISTANT_SETUP.app}</p>
          <p className="mt-3 text-[14px]">
            <a href={guide} target="_blank" rel="noreferrer" className={LINK_OUT}>
              {copy.more}
              <Icon name="arrow-square-out" size={14} />
            </a>
          </p>
        </>
      )}
    </SheetFrame>
  );
}
