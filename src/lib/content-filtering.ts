/**
 * Switching content filter plugins (core case C12): what the administrator is told first, and which
 * rules survive. Filter rules hold the old service's catalog picks, so none carries over; Household
 * protections stays with only Block workarounds, which is the gateway's firewall, not the service's.
 * Every other rule is the gateway's and is unchanged.
 */

import { WORKAROUNDS_PICK } from "./filter-rules";
import { PROTECTIONS_RULE_ID } from "./rules";

export const SWITCH_WARNING =
  "Switching removes everything FamilyFi set up in the current service, and your filter rules with it. Household protections keeps only Block workarounds. You'll set up your filter rules again in the new service.";

type SwitchedRule = { id: string; kind: string; picks: string[]; sitesDeny: string[]; sitesAllow: string[]; askable: string[] };

/** A rule as it is after a switch, or null when the switch deletes it. */
export function ruleAfterSwitch<T extends SwitchedRule>(rule: T): T | null {
  if (rule.kind !== "filter") return rule;
  if (rule.id !== PROTECTIONS_RULE_ID) return null;
  return { ...rule, picks: rule.picks.filter((pick) => pick === WORKAROUNDS_PICK), sitesDeny: [], sitesAllow: [], askable: rule.askable.filter((pick) => pick === WORKAROUNDS_PICK) };
}

export type FilterSettingsField = { key: string; label: string; kind: string; help?: string };

export type ContentFiltering = {
  active: {
    id: string;
    name: string;
    version: string;
    description: string;
    interfaceVersion: number;
    reviewed: boolean;
    hosts: string[];
    settings: { fields: FilterSettingsField[] };
    values: Record<string, string | boolean>;
    secretsSet: string[];
  };
  plugins: { id: string; name: string; version: string; description: string; interfaceVersion: number }[];
  switchWarning: string;
};

export type InspectedPlugin = { id: string; interfaceVersion: number; reviewed: boolean; hosts: string[]; settings: { fields: FilterSettingsField[] } };

export const CONTENT_FILTERING_COPY = {
  title: "Content filtering",
  sub: "The service that enforces filter rules. FamilyFi uses one at a time.",
  reviewed: "Reviewed by FamilyFi",
  notReviewed: "Not reviewed by FamilyFi",
  notReviewedNote: "FamilyFi hasn't checked this service's plugin. It runs on its own, sees only its own settings, and can reach only the hosts below.",
  save: "Save settings",
  saving: "Saving…",
  saved: "Saved.",
  secretKept: "One is saved; leave this empty to keep it.",
  gapTitle: "Category websites",
  gapNote: "UniFi's categories miss some sites. FamilyFi blocks those too, using the websites switched on in Categories.",
  gapLink: "Open Categories",
  changeTitle: "Change service",
  switchTitle: "Switch content filtering?",
  switchLabel: "Switch service",
  pluginLabel: "Plugin",
  switching: "Switching…",
  advancedTitle: "Add a service FamilyFi hasn't reviewed",
  advancedNote: "Paste its plugin's code: one JavaScript module. FamilyFi checks what it declares before anything is installed.",
  codeLabel: "Plugin code",
  check: "Check it",
  checking: "Checking…",
  install: "Install and switch",
  error: "Couldn't save content filtering. Try again.",
} as const;

/** Settings › Providers (issue 620, PR14): one entry per capability, as `GET /settings/providers` answers. */
export type ProviderCapability = "discovery" | "network_blocking" | "content_filtering" | "health";

export type CapabilityProvider = {
  capability: ProviderCapability;
  provider: { id: string; name: string; version: string; reviewed: boolean } | null;
  candidates: { id: string; name: string; version: string; reviewed: boolean }[];
  choosable: boolean;
  cannotDo: { subject: string; code: string; text: string }[];
  rulesDropped: { id: string; name: string }[];
  /** The mock's profile, in development and tests only. */
  profile?: string | null;
};

export type Providers = { providers: CapabilityProvider[]; switchWarning: string; mockProfiles?: { name: string; description: string }[] };

export const MOCK_PROVIDER_ID = "familyfi.mock";

export const PROVIDER_COPY = {
  titles: { discovery: "Discovery", network_blocking: "Network blocking", content_filtering: "Content filtering", health: "Health" },
  subs: {
    discovery: "Finds the devices and networks in your home.",
    network_blocking: "Takes devices offline and blocks addresses, countries and other DNS servers.",
    content_filtering: CONTENT_FILTERING_COPY.sub,
    health: "Reports problems with your setup to Checkup.",
  },
  later: "Other providers are coming later.",
  none: "Set up your gateway first.",
  cannotDoTitle: "What this setup can't do",
  dropsTitle: "Switching removes these rules",
  profileTitle: "Mock profile",
  profileNote: "One profile covers every card.",
  changeTitle: "Change provider",
  switchTitle: "Switch provider?",
  switchLabel: "Switch provider",
  switching: "Switching…",
  error: "Couldn't load providers. Try again.",
  switchError: "Couldn't switch the provider. Try again.",
} as const;

/** The switch warning with the rules a switch removes, by name. */
export function switchMessage(warning: string, dropped: readonly { name: string }[]): string {
  return dropped.length ? `${warning} Rules removed: ${dropped.map((rule) => rule.name).join(", ")}.` : warning;
}

/** The line naming the hosts a plugin reaches. */
export function hostsLine(hosts: readonly string[]): string {
  return hosts.length ? `Reaches ${hosts.join(", ")}` : "Reaches no hosts";
}

/** What a settings form sends: every field's value as typed, secrets left empty keep their stored value. */
export function formValues(fields: readonly FilterSettingsField[], typed: Record<string, string | boolean>): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {};
  for (const field of fields) {
    const value = typed[field.key];
    if (field.kind === "boolean") values[field.key] = value === true;
    else values[field.key] = typeof value === "string" ? value : "";
  }
  return values;
}
