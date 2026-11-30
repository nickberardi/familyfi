"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { countdown, homeAddress, type HomeAccess } from "@/lib/connection-routes";
import { PAIR_AGENT_PATH } from "@/lib/pair-device";
import { HOME_ASSISTANT_ADD_URL, HOME_ASSISTANT_MARKETPLACE_URL } from "@/lib/home-assistant";
import { CopyRow } from "@/components/ui/CopyRow";
import { Icon } from "@/components/ui/Icon";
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
  // Home Assistant acts as whoever connects it, and nothing acts as the built-in admin.
  const recovery = useAppData().session?.kind === "recovery";
  const { issued, state, expired, claimed, remaining, error, busy, generate } = usePairingCode({
    body: () => ({ clientType: "home-assistant" }),
    onClaimed: onConnected,
  });

  // Home access says whether there is an address Home Assistant can reach without a sign-in page.
  const [home, setHome] = useState<HomeAccess | null>(null);
  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch(() => setHome(null));
  }, []);
  const unsafe = home !== null && homeAddress(home) === null;
  // Home access is on Pair Agent, where agents pair at the same address.
  const homeLink = (
    <>
      <Link href={PAIR_AGENT_PATH} className="font-semibold text-[var(--ff-accent)] underline">
        Home access
      </Link>{" "}
      on Pair Agent
    </>
  );
  const warning = unsafe ? (
    <p data-testid="ha-home-warning" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <span className="font-semibold">Set your home network address.</span> This page isn&rsquo;t on your home network, so Home Assistant may not
      get through it, for example behind a sign-in such as Cloudflare Access. Close this, set the address under {homeLink}, then connect Home
      Assistant again.
    </p>
  ) : null;

  const recoveryNote = recovery ? (
    <p data-testid="ha-recovery-note" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <span className="font-semibold">Sign in as yourself to connect Home Assistant.</span> It acts as the adult who connects it, and nothing
      acts as the built-in admin. Sign out, then sign in with your own administrator account.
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
        title="Connect Home Assistant"
        size="form"
        sub="Makes a code for Home Assistant on your home network. It can block and unblock, answer asks and install updates, and you can revoke it here. It never sees your password."
        onClose={onClose}
        footer={
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy || recovery} onClick={() => void generate()}>
              Show code
            </button>
          </>
        }
      >
        <p className="text-[14px] text-[var(--ff-muted)]">Install the FamilyFi integration in Home Assistant first.</p>
        {outLink(HOME_ASSISTANT_MARKETPLACE_URL, "FamilyFi in the Marketplace", "ha-marketplace")}
        <p className="text-[14px] text-[var(--ff-muted)]">Home Assistant can&rsquo;t change accounts, gateway settings, remote access or paired devices.</p>
        {recoveryNote ?? warning}
        {errorLine}
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      size="form"
      title={claimed ? "Home Assistant connected" : "Paste this code into Home Assistant"}
      sub={
        claimed
          ? `${state?.device?.displayName ?? "Home Assistant"} is connected. It acts as you.`
          : "Open Home Assistant, add FamilyFi and paste the code. This sheet updates when it connects."
      }
      onClose={onClose}
      footer={
        claimed ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void generate()}>
              New code
            </button>
          </>
        )
      }
    >
      {claimed ? (
        <p data-testid="ha-connected" className="rounded-[9px] bg-[var(--ff-on-tint)] px-3 py-2.5 text-[14px] font-semibold text-[var(--ff-on-ink)]">
          Connected {state?.device?.displayName ?? ""} ✓
        </p>
      ) : (
        <>
          <CopyRow label="Pairing code" value={issued.code} testId="ha-code" />
          {outLink(HOME_ASSISTANT_ADD_URL, "Open Home Assistant", "ha-open")}
          <p data-testid="ha-address" className="text-[14px] text-[var(--ff-muted)]">
            Home Assistant connects at <span className="font-mono break-all">{issued.url ?? window.location.origin}</span>. Change it under {homeLink}.
          </p>
          {warning}
          <p data-testid="ha-countdown" className="text-[14px] text-[var(--ff-muted)]">
            {expired ? "This code expired. Make a new one." : `The code works once and expires in ${countdown(remaining)}.`}
          </p>
        </>
      )}
      {errorLine}
    </SheetFrame>
  );
}
