"use client";

import { useState } from "react";
import { useWords } from "@/i18n/WordsProvider";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { Segmented } from "@/components/ui/Segmented";
import { PRIMARY_BUTTON } from "@/components/pair/SheetFrame";
import { SOURCE_URL } from "@/lib/nav";
import { appVersionLabel } from "@/lib/version";
import { Marked, VALUE } from "@/ui/Marked";

type AboutTab = "about" | "start";

/**
 * What FamilyFi is, its licence and who made it, opened from the lockup or the "About
 * FamilyFi" row in the navigation. The hosted demo adds a "Get started" tab, because a
 * visitor there has no household of their own yet and needs to know how to install one.
 */
export function AboutSheet({ demo, onClose }: { demo: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<AboutTab>("about");
  const { t } = useWords();
  const tabs = [
    { value: "about", label: t("shell.about") },
    { value: "start", label: t("shell.aboutStart") },
  ] as const;
  const shown = demo ? tab : "about";

  return (
    <Modal labelledBy="about-title" size="form" raised onClose={onClose}>
      <div className="grid gap-3.5 p-[18px]">
        <div>
          <h2 id="about-title" className="m-0 text-[17px] font-semibold tracking-tight text-[var(--ff-ink)]">
            {t("shell.aboutFamilyFi")}
          </h2>
          <p className="mt-1 mb-0 text-[14px] leading-5 text-pretty text-[var(--ff-muted)]">
            {t("shell.aboutSub")}
          </p>
        </div>

        {demo ? <Segmented name={t("shell.aboutSections")} value={tab} segments={tabs} onChange={setTab} grow /> : null}

        {shown === "about" ? (
          <div className={`flex flex-col gap-3.5 ${demo ? "min-h-[236px]" : ""}`}>
            <p className="m-0 text-[14px] leading-[20px] text-pretty text-[var(--ff-ink)]">
              {t("shell.aboutBody")}
            </p>
            <div className="flex flex-col gap-0.5 rounded-[10px] border border-[var(--ff-hairline-card)] px-3.5 py-3">
              <span className="text-[14px] font-semibold text-[var(--ff-ink)]">
                Business Source License 1.1{/* not shown: the license's name */}
              </span>
              <span className="text-[14px] leading-[20px] text-pretty text-[var(--ff-muted)]">
                {t("shell.aboutLicense")}
              </span>
            </div>
            <p className="m-0 text-[14px] leading-[20px] text-pretty text-[var(--ff-muted)]">
              {t("shell.aboutTrademark")}
            </p>
          </div>
        ) : (
          <div className="flex min-h-[236px] flex-col gap-3">
            <p className="m-0 text-[14px] leading-[20px] text-pretty text-[var(--ff-ink)]">
              {t("shell.aboutDemo")}
            </p>
            <pre
              className="m-0 overflow-x-auto rounded-[10px] px-3.5 py-3 font-mono text-[14px] leading-[20px] whitespace-pre-wrap text-[var(--ff-ink)]"
              style={{ background: "var(--ff-field)" }}
            >
              {"cp .env.example .env\n# Set POSTGRES_PASSWORD.\nmake docker-up     # pulls ghcr.io/nickberardi/familyfi"}{/* not shown: commands to copy */}
            </pre>
            <p className="m-0 text-[14px] leading-[20px] text-pretty text-[var(--ff-muted)]">
              <Marked
                text={t("shell.aboutDemoOpen", { address: "http://localhost:7001", command: "make docker-logs" })} // not shown: an address and a command
                mark={(code) => <code className="font-mono">{code}</code>}
              />
            </p>
          </div>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-3">
          <span className="font-mono text-[14px] text-[var(--ff-muted)]">{appVersionLabel()}</span>
          <span className="text-[14px] text-[var(--ff-muted)]">
            <Marked
              text={t("shell.aboutMadeBy", { name: VALUE })}
              value={<span className="font-semibold text-[var(--ff-ink)]">Nick Berardi</span>} // not shown: a name
            />
          </span>
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-[14px] font-semibold whitespace-nowrap text-[var(--ff-accent)]"
          >
            <Icon name="github-logo" size={15} />
            {t("shell.aboutSource")}
          </a>
          <div className="flex-1" />
          <button type="button" autoFocus onClick={onClose} className={PRIMARY_BUTTON}>
            {t("shell.done")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
