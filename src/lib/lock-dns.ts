/**
 * The built-in Lock DNS rule's page, shared by every client: what it blocks, what it applies to
 * (people and things, or whole networks, as any rule), and what saving that writes to UniFi.
 */
import type { Words } from "@/i18n/words";
import { ENCRYPTED_DNS_SERVICES, encryptedDnsHosts, encryptedDnsSummary } from "./encrypted-dns";
import type { HouseholdStore } from "./household-store";
import { lockDnsParts, lockDnsPolicyName, type LockDnsPart } from "./policy-names";
import { appliesToAny, appliesToBody, sameAppliesTo, type AppliesTo } from "./rule-editor";
import type { RuleWrite } from "./rule-writes";
import type { LockDnsOpen, Rule } from "./rules";

export function lockDnsCopy(words: Words) {
  const { t } = words;
  return {
    title: t("rules.nameLockDns"),
    save: t("rules.save"),
    unsaved: t("rules.unsaved"),
    status: { title: t("rules.statusTitle"), note: t("rules.dnsStatusNote"), label: t("rules.nameLockDns") },
    blocks: {
      title: t("rules.blocksTitle"),
      note: t("rules.dnsBlocksNote"),
      items: [
        { title: t("rules.dnsOtherTitle"), body: t("rules.dnsOtherBody") },
        { title: t("rules.dnsServicesTitle"), body: t("rules.dnsServicesBody", { services: encryptedDnsSummary(undefined, words) }) },
      ],
      caution: t("rules.dnsCaution"),
    },
    appliesTo: { title: t("rules.appliesTo"), note: t("rules.dnsAppliesToNote"), things: t("rules.dnsThings") },
    privateRelay: {
      title: t("rules.relayTitle"),
      badge: t("rules.relayBadge"),
      note: t("rules.relayNote"),
      label: t("rules.relayLabel"),
      body: t("rules.relayBody"),
    },
    open: { title: t("rules.dnsOpenTitle"), note: t("rules.dnsOpenNote"), none: t("rules.dnsOpenNone"), notLookedUp: t("rules.dnsOpenNotLookedUp") },
    writes: { title: t("rules.writesTitle"), note: t("rules.writesNote"), none: t("rules.writesNone") },
  };
}

function partDetail(part: LockDnsPart, { t }: Words): string {
  if (part === "ports") return t("rules.writeDnsPorts");
  if (part === "addresses") return t("rules.writeDnsV4", { count: ENCRYPTED_DNS_SERVICES.length });
  if (part === "addresses-v6") return t("rules.writeDnsV6", { count: ENCRYPTED_DNS_SERVICES.length });
  return part === "names" ? t("rules.writeDnsNames", { count: encryptedDnsHosts().length }) : t("rules.writePrivateRelay");
}

/** "On · other DNS servers and encrypted DNS": its switch and what it blocks, the shape Block countries' subtitle takes. */
export function lockDnsSummary(draft: Pick<LockDnsDraft, "enabled">, { t }: Words): string {
  return `${t(draft.enabled ? "rules.on" : "rules.off")} · ${t("rules.dnsSummary")}`;
}

/** Who an entry of the "Left open" list belongs to: "Household resolver", "Emma’s resolver", "Handed out by IoT". */
export function lockDnsOpenLabel(entry: Pick<LockDnsOpen, "source" | "name">, { t }: Words): string {
  if (entry.source === "household") return t("rules.dnsOpenHousehold");
  return t(entry.source === "group" ? "rules.dnsOpenGroup" : "rules.dnsOpenNetwork", { name: entry.name ?? "" });
}

/** Lock DNS's switch, what it applies to, and whether it turns off iCloud Private Relay, saved or being picked. */
export type LockDnsDraft = AppliesTo & { enabled: boolean; blockPrivateRelay: boolean };

export function fromLockDnsRule(rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "blockPrivateRelay"> & Partial<Pick<Rule, "enabled">>): LockDnsDraft {
  return {
    enabled: rule.enabled ?? true,
    scope: rule.scope,
    groupIds: [...(rule.groupIds ?? [])],
    networkIds: [...(rule.networkIds ?? [])],
    blockPrivateRelay: rule.blockPrivateRelay ?? false,
  };
}

/**
 * What saving the pick writes, policy by policy: Lock DNS has its policies while it applies to
 * something, and a change of what it applies to, or its switch, changes each of them.
 */
export function lockDnsWrites(saved: LockDnsDraft, picked: LockDnsDraft, words: Words): RuleWrite[] {
  const { t } = words;
  // Whole networks with none picked can't be saved, so it previews nothing changing, never a delete.
  const draft = validateLockDnsDraft(picked, words) ? saved : picked;
  const has = (state: LockDnsDraft, part: LockDnsPart) => appliesToAny(state) && (part !== "private-relay" || state.blockPrivateRelay);
  return lockDnsParts(saved.blockPrivateRelay || draft.blockPrivateRelay).flatMap((part): RuleWrite[] => {
    const name = lockDnsPolicyName(part);
    if (!has(saved, part)) return has(draft, part) ? [{ verb: "NEW", name, detail: partDetail(part, words) }] : []; // not shown: a code
    if (!has(draft, part)) return [{ verb: "DELETE", name, detail: t(appliesToAny(draft) ? "rules.writePrivateRelayKept" : "rules.writeAppliesToNothing") }];
    if (!sameAppliesTo(saved, draft)) return [{ verb: "CHANGE", name, detail: t("rules.writeAppliesChanged") }]; // not shown: a code
    // Its switch keeps the policies on the gateway, turned off or back on.
    if (saved.enabled !== draft.enabled) return [{ verb: "CHANGE", name, detail: t(draft.enabled ? "rules.writeTurnedOn" : "rules.writeTurnedOff") }]; // not shown: a code
    return [{ verb: "KEEP", name, detail: partDetail(part, words) }]; // not shown: a code
  });
}

/** Why the pick cannot be saved, or null. Covering no group is allowed; whole networks need one. */
export function validateLockDnsDraft(draft: LockDnsDraft, { t }: Words): string | null {
  return draft.scope === "network" && draft.networkIds.length === 0 ? t("rules.needNetwork") : null;
}

/** Whether the pick differs from the saved rule. */
export function lockDnsDirty(rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "blockPrivateRelay"> & Partial<Pick<Rule, "enabled">>, draft: LockDnsDraft): boolean {
  const saved = fromLockDnsRule(rule);
  return !sameAppliesTo(saved, draft) || saved.blockPrivateRelay !== draft.blockPrivateRelay || saved.enabled !== draft.enabled;
}

/** Saves Lock DNS's switch, what it applies to and its Private Relay switch; resolves to the store's payload, or undefined when it failed. */
export function saveLockDns(mutate: HouseholdStore["mutate"], rule: Pick<Rule, "id">, draft: LockDnsDraft, { t }: Words) {
  return mutate((send) => send<{ rule: Rule }>(`/api/v1/rules/${rule.id}`, {
      method: "PATCH",
      body: { enabled: draft.enabled, ...appliesToBody(draft), blockPrivateRelay: draft.blockPrivateRelay },
    }), {
    feedback: { notice: t("rules.noticeSaved", { rule: t("rules.nameLockDns") }) },
  });
}
