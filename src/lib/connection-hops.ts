import type { Words } from "@/i18n/words";
import type { UnifiSettings } from "./types";

/**
 * A paired device's link to FamilyFi, and FamilyFi's to the gateway, as the Connection screen's
 * diagram draws them (its words are in `connection-ways`). The device never talks to the gateway.
 *
 * It also decides when the phone is offline: a flaky connection retries quickly before the phone says
 * so, and once it does, it keeps retrying until FamilyFi answers.
 */

/** How long after each failed refresh in a row the phone tries again: quickly at first, then steadily. */
export const OFFLINE_RETRY_MS = [2_000, 4_000, 8_000, 15_000] as const;

/** Failed refreshes in a row, each unable to reach FamilyFi at all, before the phone says it is offline. */
export const OFFLINE_AFTER_FAILURES = 3;

/** When to try again after `failures` failed refreshes in a row (1 or more). */
export function retryDelay(failures: number): number {
  return OFFLINE_RETRY_MS[Math.min(Math.max(failures, 1), OFFLINE_RETRY_MS.length) - 1]!;
}

/** Whether the phone has lost FamilyFi for long enough to say so, rather than a refresh that missed. */
export function isOffline(failures: number): boolean {
  return failures >= OFFLINE_AFTER_FAILURES;
}

/**
 * What a diagram link draws: a check when it works, a cross when it fails, turning arrows while the
 * device tries, a dash when it is not set up, and a question mark when the device cannot know.
 */
export type HopMark = "ok" | "failed" | "trying" | "off" | "unknown";

export type HopLink = { tone: "on" | "danger" | "muted"; mark: HopMark; label: string };

/** Where the device is with FamilyFi: just opened, answered, or retrying because nothing answered. */
export type ReachState = "checking" | "connected" | "trying";

/**
 * The diagram's two links: the device to FamilyFi, and FamilyFi to the gateway, each with its mark,
 * tone and spoken label. Nothing is drawn alarming while the device tries: both links are grey, and
 * the gateway's is unknown, since the device can't ask.
 */
export function hopLinks(state: ReachState, unifi: Pick<UnifiSettings, "connectionStatus"> | null, { t }: Words): { phone: HopLink; unifi: HopLink } {
  const phone: HopLink =
    state === "connected"
      ? { tone: "on", mark: "ok", label: t("connect.connected") }
      : { tone: "muted", mark: "trying", label: t(state === "checking" ? "connect.hopChecking" : "connect.hopTrying") };
  const status = unifi?.connectionStatus ?? null;
  const gateway: HopLink =
    state !== "connected" || !status
      ? { tone: "muted", mark: "unknown", label: t("connect.gatewayUnknown") }
      : status === "connected"
        ? { tone: "on", mark: "ok", label: t("connect.connected") }
        : status === "error"
          ? { tone: "danger", mark: "failed", label: t("connect.gatewayUnreachable") }
          : { tone: "muted", mark: "off", label: t("connect.gatewayNotSetUp") };
  return { phone, unifi: gateway };
}
