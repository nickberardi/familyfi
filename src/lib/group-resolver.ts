/**
 * A group's own DNS-over-HTTPS endpoint, as every client's group detail shows it.
 *
 * Its purpose is accuracy of reporting, not enforcement: with an override set, this group's
 * category verdicts are measured through *its* resolver, so its cards answer for the devices it
 * actually has rather than for the rest of the house. Pointing those devices at that resolver is a
 * DHCP or client-side job, outside FamilyFi.
 */
import { ENGLISH, type Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";

/** `GET /groups/{id}/resolver`: where this group's checks are measured. */
export type GroupResolver = {
  source: "doh" | "dhcp" | "unknown";
  networks: { id: string; name: string; servers: string[]; reason: string | null }[];
  reason: string | null;
};

export function groupResolverCopy({ t }: Words = ENGLISH) {
  return {
    title: t("groups.resolverTitle"),
    fieldLabel: (groupName: string) => t("groups.resolverField", { name: groupName }),
    placeholder: "https://dns.example.com/dns-query/profile",
    /** Not just "Save" — the group's Edit form already has one on the same screen. */
    save: t("groups.resolverSave"),
    cancel: t("groups.cancel"),
    overrideNote: (groupName: string) => t("groups.resolverOverrideNote", { name: groupName }),
    replace: t("groups.resolverReplace"),
    remove: t("groups.resolverRemove"),
    /** Removing an override asks first, as the household's does. */
    removeConfirm: (groupName: string) => ({
      title: t("groups.resolverRemoveTitle", { name: groupName }),
      message: t("groups.resolverRemoveBody", { name: groupName }),
      confirm: t("groups.resolverRemove"),
    }),
    override: t("groups.resolverOverride"),
    hostNote: t("groups.resolverHostNote"),
    saveFailed: t("groups.resolverSaveFailed"),
    removeFailed: t("groups.resolverRemoveFailed"),
  } as const;
}

/** Where a group without an override is measured, in a sentence. */
export function groupResolverSummary(resolver: GroupResolver | null, { t }: Words = ENGLISH): string {
  if (resolver?.reason) return resolver.reason;
  if (resolver?.source === "dhcp") return t("groups.resolverDhcp");
  if (resolver?.source === "doh") return t("groups.resolverDoh");
  return t("groups.resolverUnknown");
}

/** One line per network: its servers, or why there are none. */
export function groupResolverNetworkLine(network: GroupResolver["networks"][number]): string {
  return `${network.name}: ${network.reason ?? network.servers.join(", ")}`;
}

/** Whether a typed endpoint is worth sending: longer than `https://`. */
export function canSaveGroupResolver(url: string): boolean {
  return url.trim().length > 8;
}

export function loadGroupResolver(request: ApiRequest, groupId: string): Promise<GroupResolver | null> {
  return request<{ resolver: GroupResolver }>(`/api/v1/groups/${groupId}/resolver`)
    .then((res) => res.resolver)
    .catch(() => null);
}

/** Sets this group's override; reporting only, so nothing reaches the gateway. */
export function saveGroupResolver(request: ApiRequest, groupId: string, url: string) {
  return request(`/api/v1/groups/${groupId}/resolver`, { method: "PUT", body: { url: url.trim() } });
}

/** Returns this group to the household resolver. */
export function removeGroupResolver(request: ApiRequest, groupId: string) {
  return request(`/api/v1/groups/${groupId}/resolver`, { method: "DELETE" });
}
