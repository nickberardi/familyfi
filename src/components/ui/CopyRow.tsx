"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Fragment, useState } from "react";
import { Icon } from "./Icon";
import { SECONDARY_BUTTON } from "./buttons";

/**
 * A labelled value in the machine column, with a button that copies it; `copyLabel` is that button's
 * name, "Copy pairing code". `lang` is for a value that is a sentence, in that language whatever the
 * page is in: its words stay whole, and an address in it breaks after a slash.
 */
export function CopyRow({ label, copyLabel, value, testId, hideLabel = false, lang }: { label: string; copyLabel: string; value: string; testId: string; hideLabel?: boolean; lang?: string }) {
  const { t } = useWords();
  const [copied, setCopied] = useState(false);
  return (
    <div>
      {hideLabel ? null : <div className="text-[14px] font-semibold text-[var(--ff-muted)]">{label}</div>}
      <div className={`${hideLabel ? "" : "mt-1 "}flex items-center gap-2`}>
        <code data-testid={testId} lang={lang} className={`min-w-0 flex-1 rounded-lg bg-[var(--ff-field)] px-3 py-2 font-mono text-[14px] ${lang ? "[overflow-wrap:anywhere]" : "break-all"}`}>
          {lang ? value.split(/(?<=[^/]\/)(?=[^/])/).map((part, index) => <Fragment key={index}>{index ? <wbr /> : null}{part}</Fragment>) : value}
        </code>
        <button
          type="button"
          aria-label={copyLabel}
          className={`flex-none ${SECONDARY_BUTTON}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Icon name="copy" size={16} />
          {copied ? t("connect.copied") : t("connect.copy")}
        </button>
      </div>
    </div>
  );
}
