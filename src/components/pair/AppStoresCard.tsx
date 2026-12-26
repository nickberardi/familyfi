"use client";

import { useWords } from "@/i18n/WordsProvider";
import Image from "next/image";
import { useState, type ReactNode } from "react";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { Icon } from "@/components/ui/Icon";
import { APP_STORE_SOON, pairCopy, playBeta, type AppStore } from "@/lib/pair-device";

const BADGE_HEIGHT = 40;

function Badge({ store, soon = false }: { store: AppStore; soon?: boolean }) {
  const { t } = useWords();
  return (
    <Image
      src={store.badge}
      alt={soon ? t("connect.storeSoonAlt", { store: t(store.label) }) : t(store.label)}
      width={store.badgeWidth}
      height={BADGE_HEIGHT}
      unoptimized
      // Nick chose to dim the badge of a store that isn't open yet, an exception to the 0.7 alpha rule.
      className={`block flex-none ${soon ? "opacity-50" : ""}`}
      style={{ width: store.badgeWidth, height: BADGE_HEIGHT }}
    />
  );
}

/**
 * A store's badge that opens its brief steps in the pairing sheets' modal: Google Play's closed beta,
 * or the card's own (`steps`, given the way to close them).
 */
function StepsBadge({ store, steps }: { store: AppStore; steps?: (close: () => void) => ReactNode }) {
  const beta = playBeta(useWords());
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="block rounded-[6px] border-0 bg-transparent p-0">
        <Badge store={store} />
      </button>
      {open && steps ? steps(() => setOpen(false)) : null}
      {open && !steps ? (
        <SheetFrame
          title={beta.title}
          size="confirm"
          sub={beta.sub}
          onClose={() => setOpen(false)}
          footer={
            <>
              {store.url ? (
                <a href={store.url} target="_blank" rel="noreferrer" className={`${SECONDARY_BUTTON} inline-flex items-center gap-1`}>
                  {beta.more}
                  <Icon name="arrow-square-out" size={14} />
                </a>
              ) : null}
              <button type="button" onClick={() => setOpen(false)} className={PRIMARY_BUTTON}>
                {beta.done}
              </button>
            </>
          }
        >
          <ol className="flex flex-col gap-2.5 text-[14px]">
            {beta.steps.map((step, index) => (
              <li key={step.url} className="flex items-baseline gap-2">
                <span className="w-4 flex-none font-semibold text-[var(--ff-muted)]">{index + 1}.</span>
                <a href={step.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[var(--ff-accent)]">
                  {step.text}
                  <Icon name="arrow-square-out" size={14} />
                </a>
              </li>
            ))}
          </ol>
        </SheetFrame>
      ) : null}
    </>
  );
}

/**
 * Where to get an app before pairing it: each store's badge, linked once the store has a link. The
 * FamilyFi app by default; Pair FamilyFi Me passes FamilyFi Me's title and stores.
 */
export function AppStoresCard({
  stores,
  title,
  sub,
  testId = "app-stores",
  steps,
}: {
  stores: readonly AppStore[];
  title?: string;
  sub?: string;
  testId?: string;
  /** The sheet a store with `steps` opens, in place of Google Play's beta steps. */
  steps?: (close: () => void) => ReactNode;
}) {
  const words = useWords();
  const copy = pairCopy(words);
  return (
    <section data-testid={testId} className="rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="flex flex-wrap items-center gap-3 px-[18px] py-[15px]">
        <div className="min-w-[200px] flex-1">
          <div className="text-[14px] font-semibold">{title ?? copy.getApp}</div>
          <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{sub ?? copy.getAppSub}</div>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          {stores.map((store) =>
            store.steps ? (
              <StepsBadge key={store.id} store={store} steps={steps} />
            ) : store.url ? (
              <a key={store.id} href={store.url} target="_blank" rel="noreferrer">
                <Badge store={store} />
              </a>
            ) : (
              // The ribbon lies across the badge, so a store that isn't open yet takes the same space as one that is.
              <div key={store.id} className="relative overflow-hidden rounded-[6px]">
                <Badge store={store} soon />
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-[var(--ff-accent)] text-center text-[14px] leading-5 font-semibold text-[var(--ff-ink-on-fill)]"
                >
                  {words.t(APP_STORE_SOON)}
                </span>
              </div>
            ),
          )}
        </div>
      </div>
    </section>
  );
}
