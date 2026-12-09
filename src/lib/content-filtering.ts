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
