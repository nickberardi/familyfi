/**
 * What a phone's setup says, step by step, in the web's own names for where a code comes from
 * (Pair Device → Pair a device), and the household details a person checks before trusting it. Each client lays the steps out natively.
 */
import type { Words } from "@/i18n/words";
import type { PendingEnrollment } from "./companion-pairing";

/** The three steps the setup header's progress shows, in order. Trusting the household signs the phone in. */
export const SETUP_PROGRESS = ["welcome", "code", "confirm"] as const;
export type SetupProgressStep = (typeof SETUP_PROGRESS)[number];

export function setupSteps({ t }: Words) {
  return {
    welcome: { title: t("child.setupWelcome"), body: t("child.setupWelcomeBody") },
    scan: { title: t("child.setupScan"), body: t("child.setupScanBody") },
    paste: { title: t("child.setupPaste"), body: t("child.setupPasteBody") },
    confirm: { title: t("child.setupConfirm"), body: t("child.setupConfirmBody") },
  } as const;
}

/** The setup steps' actions. */
export function setupActions({ t }: Words) {
  return {
    scan: t("child.setupActionScan"),
    paste: t("child.setupActionPaste"),
    pasteInstead: t("child.setupActionPasteInstead"),
    pair: t("child.setupActionPair"),
    pasteFromClipboard: t("child.setupActionPasteFromClipboard"),
    back: t("child.setupActionBack"),
    scanAgain: t("child.setupActionScanAgain"),
    openSettings: t("child.openSettings"),
    trust: t("child.setupActionTrust"),
    reject: t("child.setupActionReject"),
    reveal: t("child.setupActionReveal"),
    hide: t("child.setupActionHide"),
  } as const;
}

export function scanNote({ t }: Words): string {
  return t("child.setupScanNote");
}
export function pairingCodeLabel({ t }: Words): string {
  return t("child.setupCodeLabel");
}
export function scanVerifying({ t }: Words): string {
  return t("child.setupVerifying");
}
export function cameraOff({ t }: Words): string {
  return t("child.setupCameraOff");
}
export function scanUnavailable({ t }: Words): string {
  return t("child.setupScanUnavailable");
}

export type PendingRow = { id: string; label: string; value: string; mono: boolean; secret?: boolean };

/**
 * The details of a verified household, to check before trusting it, in two groups:
 * what the pairing code said (the one-time key hidden until revealed) and what the household proved.
 */
export function pendingHouseholdSections({ code, identity }: PendingEnrollment, { t }: Words): { title: string; rows: PendingRow[] }[] {
  const { endpoint } = code;
  return [
    {
      title: t("child.householdFromCode"),
      rows: [
        { id: "server-address", label: t("child.householdAddress"), value: endpoint.url, mono: true },
        { id: "one-time-pairing-key", label: t("child.householdKey"), value: `${code.pairingId}.${code.token}`, mono: true, secret: true },
      ],
    },
    {
      title: t("child.householdVerified"),
      rows: [
        { id: "household", label: t("child.householdName"), value: identity.householdName, mono: false },
        { id: "instance", label: t("child.householdInstance"), value: identity.instanceId, mono: true },
        { id: "key-fingerprint", label: t("child.householdFingerprint"), value: identity.keyFingerprint, mono: true },
        ...(endpoint.trustMode === "pinned" && endpoint.spkiSha256 ? [{ id: "certificate", label: t("child.householdCertificate"), value: endpoint.spkiSha256, mono: true }] : []),
      ],
    },
  ];
}

/** A hidden one-time key, until the person reveals it. */
export const HIDDEN_KEY = "••••••••••••";

/** What trusting the household means: pinning its own certificate, or ordinary HTTPS. */
export function trustExplanation({ code }: PendingEnrollment, { t }: Words): string {
  return code.endpoint.trustMode === "pinned"
    ? t("child.householdTrustPinned")
    : t("child.householdTrustSystem");
}

/** What matched: the identity and the pinned certificate, or the identity and the system's HTTPS check. */
export function pendingHouseholdNote({ code }: PendingEnrollment, { t }: Words): string {
  return code.endpoint.trustMode === "pinned"
    ? t("child.householdMatchedPinned")
    : t("child.householdMatchedSystem");
}

/**
 * Unpairing a paired phone, from its Connection screen (whose words are in `connection-ways`). Pairing
 * is the sign-in, so unpairing replaces signing out and forgetting.
 */
export function connectionCopy({ t }: Words) {
  return {
    title: t("child.unpairPage"),
    unpair: t("child.unpair"),
    /** The Connection page's button, which asks first. */
    unpairAction: t("child.unpairAction"),
    unpairTitle: t("child.unpairTitle"),
    unpairBody: t("child.unpairBody"),
    unpairConfirm: t("child.unpairConfirm"),
    cancel: t("child.cancel"),
  } as const;
}
