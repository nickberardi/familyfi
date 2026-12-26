import { ENGLISH, type Words } from "@/i18n/words";
import { formatLogWhen } from "./sync-copy";
import type { Device } from "./types";

export type Presence = Device["presence"];

export function effectivePresence(device: Pick<Device, "presence" | "presenceCheckedAt">, now: Date): Presence {
  if (device.presence === "unknown") return "unknown";
  // A later server's device list carries no check time: its presence is already current.
  if (device.presenceCheckedAt === undefined) return device.presence;
  if (!device.presenceCheckedAt) return "unknown";
  const checked = Date.parse(device.presenceCheckedAt);
  if (Number.isNaN(checked)) return "unknown";
  if (now.getTime() - checked <= 90_000) return device.presence;
  if (device.presence === "online" || device.presence === "stale_online") return "stale_online";
  return "stale_offline";
}

export function presenceLabel(presence: Presence, { t }: Words = ENGLISH): string {
  if (presence === "online") return t("devices.presenceOnline");
  if (presence === "offline") return t("devices.presenceOffline");
  if (presence === "stale_online") return t("devices.presenceStaleOnline");
  if (presence === "stale_offline") return t("devices.presenceStaleOffline");
  return t("devices.presenceUnknown");
}

export function connectionLabel(type: Device["connectionType"], { t }: Words = ENGLISH): string | null {
  if (type === "wired") return t("devices.connectionWired");
  if (type === "wireless") return t("devices.connectionWireless");
  if (type === "vpn") return t("devices.connectionVpn");
  if (type === "teleport") return t("devices.connectionTeleport");
  return null;
}

export function presenceSummary(device: Device, timezone: string, now: Date, words: Words = ENGLISH): string {
  const { t } = words;
  const presence = effectivePresence(device, now);
  const when = (iso: string) => ({ time: formatLogWhen(iso, timezone, words) });
  const where = device.accessPointName ?? connectionLabel(device.connectionType, words);
  const lastSeen = device.lastSeenAt ? t("devices.presenceLastSeen", when(device.lastSeenAt)) : null;
  const checked = device.presenceCheckedAt ? t("devices.presenceChecked", when(device.presenceCheckedAt)) : null;
  const since = device.connectedAt ? t("devices.presenceSince", when(device.connectedAt)) : null;
  const facts: Record<Presence, (string | null)[]> = {
    unknown: [],
    offline: [lastSeen],
    stale_offline: [checked],
    stale_online: [where, checked],
    online: [where, since],
  };
  return [presenceLabel(presence, words), ...facts[presence]].filter(Boolean).join(" · ");
}
