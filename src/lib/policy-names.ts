/*
 * Names of the UniFi policies FamilyFi writes for a rule. Client-safe so the rule editor
 * can show the names before saving; the server uses the same functions. A name is only a
 * label for the household: ownership is always the recorded policy id, never the name.
 */

/** Every policy FamilyFi writes starts with this, so administrators can tell them apart. */
export const FAMILYFI_POLICY_PREFIX = "FamilyFi "; // not shown: a policy's name on the gateway

/** UniFi's limit on a firewall policy name. */
export const MAX_POLICY_NAME = 100;

export type NamedRule = {
  id: string;
  name: string;
  useGeneratedName: boolean;
  mode: "always" | "scheduled";
  windows: { name: string }[];
};

/** The rule's part of every policy name: its name, or "Rule <id tail>" when generated. */
export function ruleBaseName(rule: Pick<NamedRule, "id" | "name" | "useGeneratedName">): string {
  if (rule.useGeneratedName) return `Rule ${rule.id.slice(-4).toUpperCase()}`; // not shown: a policy's name on the gateway
  return rule.name.trim() || "Untitled rule"; // not shown: as FamilyFi's words; the editor shows it as a policy's name on the gateway, English for everyone
}

/** "Window 2" when a window has no name of its own. */
export function windowLabel(window: { name: string }, index: number): string {
  return window.name.trim() || `Window ${index + 1}`; // not shown: a policy's name on the gateway
}

/**
 * One name per UniFi policy the rule owns in a zone: one for an always-on rule, one per
 * window when scheduled. A second window adds the window's name after the rule's.
 */
export function rulePolicyNames(rule: NamedRule, zoneName = "Internal"): string[] { // not shown: a policy's name on the gateway
  return rulePolicyTails(rule).map((tail) => withZone(`${FAMILYFI_POLICY_PREFIX}${tail}`, zoneName));
}

/** The rule's policy names before the FamilyFi prefix and the zone are added. */
export function rulePolicyTails(rule: NamedRule): string[] {
  const base = ruleBaseName(rule);
  if (rule.mode === "always") return [base];
  if (rule.windows.length > 1) return rule.windows.map((window, index) => `${base} – ${windowLabel(window, index)}`);
  return rule.windows.map(() => base);
}

/** The policy for one zone of a multi-zone household names its zone, unless it is Internal. */
export function withZone(name: string, zoneName: string): string {
  if (isInternalZone(zoneName)) return clipName(name);
  return clipName(`${name} (${zoneLabel(zoneName)})`);
}

export function isInternalZone(zoneName: string): boolean {
  return zoneLabel(zoneName).toLowerCase() === "internal";
}

export function zoneLabel(zoneName: string): string {
  return zoneName.trim() || "Unknown"; // not shown: a policy's name on the gateway
}

export function clipName(name: string): string {
  if (name.length <= MAX_POLICY_NAME) return name;
  return name.slice(0, MAX_POLICY_NAME - 1).trimEnd() + "…";
}

/**
 * The parts of the built-in Lock DNS rule, each its own UniFi policy in a zone: DNS ports to the
 * internet, the encrypted DNS services' addresses (one policy per IP version, as UniFi matches
 * addresses of one version at a time), their host names, and, while it turns off iCloud Private
 * Relay (experimental), Apple's relay names.
 */
export const LOCK_DNS_PARTS = ["ports", "addresses", "addresses-v6", "names", "private-relay"] as const;
export type LockDnsPart = (typeof LOCK_DNS_PARTS)[number];

const LOCK_DNS_TAILS: Record<LockDnsPart, string> = {
  ports: "Lock DNS", // not shown: a policy's name on the gateway
  addresses: "Lock DNS services", // not shown: a policy's name on the gateway
  "addresses-v6": "Lock DNS services IPv6", // not shown: a policy's name on the gateway
  names: "Lock DNS names", // not shown: a policy's name on the gateway
  "private-relay": "Lock DNS Private Relay", // not shown: a policy's name on the gateway
};

/** The parts Lock DNS has: every part, and Private Relay's only while it turns that off. */
export function lockDnsParts(blockPrivateRelay: boolean): LockDnsPart[] {
  return LOCK_DNS_PARTS.filter((part) => blockPrivateRelay || part !== "private-relay");
}

/** A Lock DNS policy's name, e.g. "FamilyFi Lock DNS services". */
export function lockDnsPolicyName(part: LockDnsPart, zoneName = "Internal"): string { // not shown: a policy's name on the gateway
  return withZone(`${FAMILYFI_POLICY_PREFIX}${LOCK_DNS_TAILS[part]}`, zoneName);
}

/**
 * A category rule whose categories have websites to block too (the Categories page's lists) has one
 * more policy beside each of its category policies, named like it with this on the end.
 */
export function websitesPolicyName(name: string): string {
  return markedPolicyName(name, " (websites)"); // not shown: a policy's name on the gateway
}

/** A rule that blocks categories and apps has one more policy for the apps, named like this. */
export function appsPolicyName(name: string): string {
  return markedPolicyName(name, " (apps)"); // not shown: a policy's name on the gateway
}

function markedPolicyName(name: string, mark: string): string {
  // Clip the name, never the mark, so the two entries never share a name.
  const base = name.length + mark.length <= MAX_POLICY_NAME ? name : `${name.slice(0, MAX_POLICY_NAME - mark.length - 1).trimEnd()}…`;
  return `${base}${mark}`;
}

/** The rule's names with its websites policies' after them, when it has any. */
export function withWebsitesPolicyNames(names: string[], websites: boolean): string[] {
  return websites ? [...names, ...names.map(websitesPolicyName)] : names;
}
