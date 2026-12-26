/**
 * A device's detail, as every client shows it: its presence in a sentence and a colour, and its
 * Device and Connection sections row by row.
 */
import { ENGLISH, type Words } from "@/i18n/words";
import { deviceName, knownDeviceName, networkLabel } from "./device-assign";
import { connectionLabel, effectivePresence, presenceLabel, type Presence } from "./device-presence";
import { deviceKindLabel } from "./display";
import { formatLogWhen } from "./sync-copy";
import type { Device, Group } from "./types";

type Network = { id: string; name: string; vlanId: number };

/** The presence pill's colours, by `--ff-*` token name: green online, amber when the check is old. */
export function presenceTone(presence: Presence): { ink: string; fill: string } {
  if (presence === "online") return { ink: "on-ink", fill: "on-tint" };
  if (presence === "stale_online" || presence === "stale_offline") return { ink: "paused", fill: "paused-fill" };
  return { ink: "muted", fill: "field" };
}

export type DeviceDetailRow = {
  label: string;
  value: string;
  /** A MAC or IP address, set in the monospaced face. */
  mono?: boolean;
  /** The row names this group and links to it. */
  group?: Pick<Group, "id" | "kind" | "name">;
};

export type DeviceDetail = {
  name: string;
  presence: Presence;
  status: string;
  /**
   * One line under the name: how it is connected, or when it was last seen or checked; null when it
   * would only repeat the status (the times aren't known yet).
   */
  summary: string | null;
  sections: { title: string; rows: DeviceDetailRow[] }[];
};

export function deviceDetail(device: Device, group: Group | null | undefined, networks: Network[], timezone: string, now: Date, words: Words = ENGLISH): DeviceDetail {
  const presence = effectivePresence(device, now);
  const name = deviceName(device);
  const network = networks.find((item) => item.id === device.networkId)?.name ?? networkLabel(device, networks);
  const connection = connectionLabel(device.connectionType);
  const checked = device.presenceCheckedAt ? formatLogWhen(device.presenceCheckedAt, timezone, words) : "Never checked";
  const lastSeen = device.lastSeenAt ? formatLogWhen(device.lastSeenAt, timezone, words) : "Unknown";
  const summary =
    presence === "online"
      ? [connection, device.accessPointName, device.connectedAt ? `connected since ${formatLogWhen(device.connectedAt, timezone, words)}` : null]
          .filter(Boolean)
          .join(" · ") || "Connected now"
      : presence === "offline"
        ? device.lastSeenAt === undefined
          ? null
          : `Last seen ${lastSeen}`
        : presence === "unknown"
          ? "No successful presence check yet"
          : device.presenceCheckedAt === undefined
            ? null
            : `Presence checked ${checked}`;
  const connectedNow = device.connectedAt && (presence === "online" || presence === "stale_online");

  const rows = (list: (DeviceDetailRow | null)[]) => list.filter((row): row is DeviceDetailRow => row !== null);
  return {
    name,
    presence,
    status: presenceLabel(presence),
    summary,
    sections: [
      {
        title: "Device",
        rows: rows([
          group ? { label: "Group", value: group.name, group } : { label: "Group", value: device.runsFamilyFi ? "FamilyFi" : "Unassigned" },
          { label: "Name in UniFi", value: device.hostname ?? "None" },
          { label: "Device type", value: deviceKindLabel(knownDeviceName(device)) },
          { label: "Manufacturer", value: device.manufacturer ?? "Unknown" },
          { label: "MAC address", value: device.mac.toUpperCase(), mono: true },
        ]),
      },
      {
        title: "Connection",
        rows: rows([
          { label: "Status", value: presenceLabel(presence) },
          // A later server's device list leaves both times out; its device page has them.
          device.presenceCheckedAt === undefined ? null : { label: "Checked", value: checked },
          connectedNow
            ? { label: "Connected since", value: formatLogWhen(device.connectedAt!, timezone, words) }
            : // A device online now has no last seen: its stored one is from before it came back.
              device.lastSeenAt === undefined || presence === "online" || presence === "stale_online"
              ? null
              : { label: "Last seen", value: lastSeen },
          { label: "Connection type", value: connection ?? "Unknown" },
          device.connectionType === "wireless" ? { label: "Access point", value: device.accessPointName ?? "Unknown access point" } : null,
          { label: "Network", value: network },
          { label: "IP address", value: device.ip ?? "Unknown", mono: true },
        ]),
      },
    ],
  };
}

/** Where a group's page lives on the web, and the app's matching route. */
export function groupHref(group: Pick<Group, "id" | "kind">): string {
  return group.kind === "family" ? `/family/${group.id}` : `/things/${group.id}`;
}

/** A device's detail page; from a group's list it carries the group, so the way back returns there. */
export function deviceHref(device: Pick<Device, "mac">, fromGroupId?: string): string {
  const path = `/devices/${encodeURIComponent(device.mac)}`;
  return fromGroupId ? `${path}?from=${encodeURIComponent(fromGroupId)}` : path;
}

/** The search param that opens a device's modal over the current page on a wide screen. */
export const DEVICE_MODAL_PARAM = "device";

/** The current page's query with the device modal opened on `mac`, or closed when `mac` is null. */
export function deviceModalSearch(search: string, mac: string | null): string {
  const params = new URLSearchParams(search);
  if (mac) params.set(DEVICE_MODAL_PARAM, mac);
  else params.delete(DEVICE_MODAL_PARAM);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * A device page's device: the listed device, which `GET /api/v1/devices` serves without its check and
 * last-seen times, with those times from the device's own read (`GET /api/v1/devices/{mac}`) when
 * that read is of the same device. The rest stays the list's, which is refreshed more often.
 */
export function withDeviceTimes(listed: Device | undefined, read: Pick<Device, "mac" | "lastSeenAt" | "presenceCheckedAt"> | null): Device | undefined {
  if (!listed || !read || read.mac.toLowerCase() !== listed.mac.toLowerCase()) return listed;
  return { ...listed, lastSeenAt: read.lastSeenAt, presenceCheckedAt: read.presenceCheckedAt };
}
