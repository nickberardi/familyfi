"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { countdown, homeAddress, type HomeAccess } from "@/lib/connection-routes";
import { HOME_ASSISTANT_ADD_URL, HOME_ASSISTANT_MARKETPLACE_URL } from "@/lib/home-assistant";
import { CopyRow } from "@/components/ui/CopyRow";
import { Icon } from "@/components/ui/Icon";
import { bold } from "@/components/ui/Bold";
import { Marked, VALUE } from "@/ui/Marked";
import { useAppData } from "@/components/AppDataProvider";
import { usePairingCode } from "@/components/pair/pairing-code-session";
import { CANCEL_BUTTON, PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";

/**
 * Connect Home Assistant: a single-use pairing code to paste into the FamilyFi integration, with links
 * to install it and to open Home Assistant's Add FamilyFi screen. Home Assistant is its own kind of
 * paired device, always named "Home Assistant" with its one scope, so there is nothing to choose.
 * Closing the sheet or making a new code cancels a code nobody claimed.
 */
export function ConnectHomeAssistantSheet({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const { t } = useWords();
  // Home Assistant acts as whoever connects it, and nothing acts as the built-in admin.
  const recovery = useAppData().session?.kind === "recovery";
  const { issued, state, expired, claimed, remaining, error, busy, generate } = usePairingCode({
    body: () => ({ clientType: "home-assistant" }),
    onClaimed: onConnected,
  });

  // In-home access says whether there is an address Home Assistant can reach without a sign-in page.
  const [home, setHome] = useState<HomeAccess | null>(null);
  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch(() => setHome(null));
  }, []);
  const unsafe = home !== null && homeAddress(home) === null;
  const warning = unsafe ? (
    <p data-testid="ha-home-warning" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <Marked text={t("connect.haHomeWarning")} mark={bold} />
    </p>
  ) : null;

  const recoveryNote = recovery ? (
    <p data-testid="ha-recovery-note" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <Marked text={t("connect.haRecovery")} mark={bold} />
    </p>
  ) : null;

  const errorLine = error ? (
    <p role="alert" className="text-[14px] font-semibold text-[var(--ff-danger)]">
      {error}
    </p>
  ) : null;

  // A link out to Home Assistant opens another site in a new tab: accent text with the out-arrow, on its
  // own line, drawn as Pair Device's other links out are (RemoteAccessCard's guide). Not the shared
  // ExternalLink: the unit tests render this sheet without react-native-web's .web files, where it fails.
  const outLink = (href: string, label: string, testId: string) => (
    <p className="text-[14px]">
      <a href={href} target="_blank" rel="noreferrer" data-testid={testId} className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)]">
        {label}
        <Icon name="arrow-square-out" size={14} />
      </a>
    </p>
  );

  if (!issued) {
    return (
      <SheetFrame
        title={t("connect.connectHomeAssistant")}
        size="form"
        sub={t("connect.haSub")}
        onClose={onClose}
        footer={
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              {t("connect.cancel")}
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy || recovery} onClick={() => void generate()}>
              {t("connect.haShowCode")}
            </button>
          </>
        }
      >
        <p className="text-[14px] text-[var(--ff-muted)]">{t("connect.haInstallFirst")}</p>
        {outLink(HOME_ASSISTANT_MARKETPLACE_URL, t("connect.haMarketplace"), "ha-marketplace")}
        <p className="text-[14px] text-[var(--ff-muted)]">{t("connect.haCantChange")}</p>
        {recoveryNote ?? warning}
        {errorLine}
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      size="form"
      title={claimed ? t("connect.haConnectedTitle") : t("connect.haPasteTitle")}
      sub={
        claimed
          ? t("connect.haConnectedSub", { name: state?.device?.displayName ?? t("connect.appHomeAssistant") })
          : t("connect.haPasteSub")
      }
      onClose={onClose}
      footer={
        claimed ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            {t("connect.done")}
          </button>
        ) : (
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              {t("connect.cancel")}
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void generate()}>
              {t("connect.newCode")}
            </button>
          </>
        )
      }
    >
      {claimed ? (
        <p data-testid="ha-connected" className="rounded-[9px] bg-[var(--ff-on-tint)] px-3 py-2.5 text-[14px] font-semibold text-[var(--ff-on-ink)]">
          {t("connect.connectedName", { name: state?.device?.displayName ?? "" })}
        </p>
      ) : (
        <>
          <CopyRow label={t("connect.pairingCode")} copyLabel={t("connect.copyPairingCode")} value={issued.code} testId="ha-code" />
          {outLink(HOME_ASSISTANT_ADD_URL, t("connect.haOpen"), "ha-open")}
          <p data-testid="ha-address" className="text-[14px] text-[var(--ff-muted)]">
            <Marked
              text={t("connect.haConnectsAt", { address: VALUE })}
              mark={bold}
              value={<span className="font-mono break-all">{issued.url ?? window.location.origin}</span>}
            />
          </p>
          {warning}
          <p data-testid="ha-countdown" className="text-[14px] text-[var(--ff-muted)]">
            {expired ? t("connect.codeExpired") : t("connect.codeWorksOnce", { time: countdown(remaining) })}
          </p>
        </>
      )}
      {errorLine}
    </SheetFrame>
  );
}
