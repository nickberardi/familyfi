"use client";

import { useId, useState, type ReactNode } from "react";
import { useWords } from "@/i18n/WordsProvider";
import { Icon } from "@/components/ui/Icon";
import { copyText } from "@/components/ui/copy-text";
import { Logo } from "@/components/ui/Logo";
import { RECOVERY_USERNAME } from "@/lib/constants";
import { SETUP_LEDES, SETUP_STEP_COUNT, setupFoot } from "@/lib/setup";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { Alert } from "@/ui/Alert";
import type { ErrorLink } from "@/lib/api-client";

export const TITLE =
  "m-0 text-[17px] font-semibold tracking-tight text-[var(--ff-ink)]";
export const BODY = "m-0 text-[14px] leading-[20px] text-[var(--ff-muted)]";
export const ROW_RULE = "border-t border-[var(--ff-hairline)] first:border-t-0";
export const CHECKBOX = "h-4 w-4 flex-none accent-[var(--ff-accent)]";

/**
 * What every setup step shares: the wordmark and lede, the progress bar, the step's card with its
 * error and buttons, and the note under it.
 */
export function SetupFrame({
  step,
  error,
  errorLink,
  pending,
  cta,
  disabled = false,
  onBack,
  onNext,
  children,
  progress,
}: {
  step: number;
  /**
   * The step as the bar counts it, where it differs from `step`: a run of setup that leaves a step
   * out counts only the steps it shows.
   */
  progress?: { at: number; of: number };
  error: string;
  /** Where the error points next, such as the user guide's help for a failed gateway test. */
  errorLink?: ErrorLink;
  pending: boolean;
  cta: string;
  disabled?: boolean;
  /** Absent where there is nothing to go back to. */
  onBack?: () => void;
  onNext: () => void;
  children: ReactNode;
}) {
  const words = useWords();
  const { t } = words;
  const { at, of } = progress ?? { at: step, of: SETUP_STEP_COUNT };
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--ff-page)] px-4 py-10 md:px-6">
      <div className="flex w-full max-w-[460px] flex-col gap-4">
        {/* The same centred lockup as sign-in: setup is the household's first sight of FamilyFi. */}
        <div className="flex flex-col gap-3">
          <h1 className="m-0 flex justify-center">
            <Logo variant="stacked" size="md" />
          </h1>
          <p className={`${BODY} text-center`}>{t(SETUP_LEDES[step]!)}</p>
        </div>

        {step < SETUP_STEP_COUNT ? (
          <div className="flex flex-col gap-2">
            <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${of}, minmax(0, 1fr))` }} aria-hidden>
              {Array.from({ length: of }, (_, index) => (
                <div
                  key={index}
                  className="h-1 rounded-sm"
                  style={{
                    background:
                      index <= at
                        ? "var(--ff-accent)"
                        : "var(--ff-hairline-strong)",
                  }}
                />
              ))}
            </div>
            <p className="m-0 text-[14px] font-semibold text-[var(--ff-muted)]">
              {t("setup.stepOf", { step: at + 1, total: of })}
            </p>
          </div>
        ) : null}

        <section
          aria-labelledby="setup-step-title"
          className="flex flex-col gap-3.5 rounded-[14px] border border-[var(--ff-line)] bg-[var(--ff-card)] p-5"
        >
          {children}

          {error ? (
            <Alert tone="danger" role="alert" action={errorLink ? { label: errorLink.label, href: errorLink.url } : undefined}>
              {error}
            </Alert>
          ) : null}

          <div className="flex gap-2.5">
            {onBack ? (
              <button
                type="button"
                disabled={pending}
                onClick={onBack}
                className={`flex-1 ${SECONDARY_BUTTON} py-2.5`}
              >
                {t("setup.back")}
              </button>
            ) : null}
            <button
              type="button"
              disabled={pending || disabled}
              onClick={onNext}
              className={`flex-[2] ${PRIMARY_BUTTON} py-2.5`}
            >
              {pending ? t("setup.saving") : cta}
            </button>
          </div>
        </section>

        <p className={BODY}>{setupFoot(step, words)}</p>
      </div>
    </main>
  );
}

/**
 * The first step: the built-in admin sign-in. A new install shows its password masked, to copy;
 * once the household is set up the page no longer carries it, and only says where it is kept.
 */
export function AdminSignInStep({
  password,
  wrote,
  onWrote,
}: {
  password: string | null;
  wrote: boolean;
  onWrote: () => void;
}) {
  const { t } = useWords();
  return (
    <>
      <h2 id="setup-step-title" className={TITLE}>
        {t("setup.signInTitle")}
      </h2>
      <p className={BODY}>
        {t("setup.signInBody")}
      </p>
      {/* Both values start after the longer label; 104px is a 90px label and its row's padding. */}
      <div className="grid grid-cols-[minmax(104px,max-content)_minmax(0,1fr)] gap-x-3 rounded-[10px] bg-[var(--ff-field)]">
        <div className={`col-span-2 grid grid-cols-subgrid items-center px-3.5 py-2.5 ${ROW_RULE}`}>
          <span className="text-[14px] font-semibold text-[var(--ff-muted)]">
            {t("setup.username")}
          </span>
          <span className="font-mono text-[14px] text-[var(--ff-ink)]">
            {RECOVERY_USERNAME}
          </span>
        </div>
        <div className={`col-span-2 grid grid-cols-subgrid items-center px-3.5 py-2.5 ${ROW_RULE}`}>
          <span className="flex items-center gap-1 text-[14px] font-semibold text-[var(--ff-muted)]">
            {t("setup.password")}
            <WhereInfo text={t("setup.passwordWhereBody")} />
          </span>
          {password ? (
            <PasswordCopy value={password} />
          ) : (
            <span className="text-[14px] text-[var(--ff-ink)]">
              {t("setup.passwordKept")}
            </span>
          )}
        </div>
      </div>
      <label className="flex cursor-pointer items-center gap-2.5 text-[14px] text-[var(--ff-ink)]">
        <input
          type="checkbox"
          className={CHECKBOX}
          checked={wrote}
          onChange={onWrote}
        />
        {t("setup.passwordSaved")}
      </label>
    </>
  );
}

/** The password, masked, with Copy. Where nothing can copy, the password is shown to select instead. */
function PasswordCopy({ value }: { value: string }) {
  const { t } = useWords();
  const [state, setState] = useState<"idle" | "copied" | "shown">("idle");
  if (state === "shown") {
    return (
      <span className="min-w-0 flex-1 select-all break-all font-mono text-[14px] text-[var(--ff-ink)]">{value}</span>
    );
  }
  return (
    <>
      {/* The mask gives way on a narrow screen, so Copy stays inside the row at its right edge. */}
      <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap font-mono text-[14px] tracking-[0.08em] text-[var(--ff-ink)]">
        <span aria-hidden>••••••••••</span>
        <span className="sr-only">{t("setup.passwordHidden")}</span>
      </span>
      <button
        type="button"
        className="ml-auto flex flex-none items-center gap-1.5 rounded-lg px-1.5 py-1 text-[14px] font-semibold text-[var(--ff-accent)]"
        onClick={() => {
          void copyText(value).then((copied) => {
            setState(copied ? "copied" : "shown");
            if (copied) setTimeout(() => setState("idle"), 1500);
          });
        }}
      >
        <Icon name="copy" size={16} />
        <span aria-hidden>{state === "copied" ? t("setup.copied") : t("setup.copy")}</span>
        {/* The button's name, so its change to "Copied password" is what a screen reader hears. */}
        <span aria-live="polite" className="sr-only">
          {state === "copied" ? t("setup.copiedPassword") : t("setup.copyPassword")}
        </span>
      </button>
    </>
  );
}

/** An info mark that explains on hover, focus or tap; the explanation is its accessible description too. */
function WhereInfo({ text }: { text: string }) {
  const { t } = useWords();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={t("setup.passwordWhere")}
        aria-describedby={id}
        aria-expanded={open}
        className="flex rounded-full text-[var(--ff-muted)]"
        onClick={() => setOpen(!open)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <Icon name="info" size={16} />
      </button>
      <span
        id={id}
        role="tooltip"
        className={`absolute left-0 top-6 z-10 w-[260px] rounded-[9px] border border-[var(--ff-line)] bg-[var(--ff-card)] px-3 py-2.5 text-[14px] font-normal leading-[20px] text-[var(--ff-ink)] ${
          open ? "block" : "hidden"
        }`}
        style={{ boxShadow: "var(--ff-shadow-sheet)" }}
      >
        {text}
      </span>
    </span>
  );
}
