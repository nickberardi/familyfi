/**
 * Words for Settings → Content filtering and its switch page: which filtering service runs the
 * household's filter rules, and what switching to the other one does to each rule.
 */
import { ENGLISH } from "@/i18n/words";
import { ruleEditorCopy } from "@/lib/rule-editor";

export type FilterPluginName = "unifi" | "cybersecure";

export const FILTER_PLUGIN_NAMES: Record<FilterPluginName, string> = { unifi: "UniFi Network", cybersecure: "CyberSecure" };

export const FILTER_PLUGIN_COPY = {
  title: "Content filtering",
  sub: "FamilyFi sends your filter rules to one filtering service at a time",
  back: "Settings",
  /** The Gateway tab's card. */
  cardSub: "Which service runs your filter rules.",
  cardInUse: (name: string) => `${name} runs your filter rules.`,
  open: "Choose filtering service",
  servicesTitle: "Filtering services",
  servicesSub: "Switching shows you what happens to each rule before anything changes. All internet rules, pauses and windows stay on your gateway either way.",
  inUse: "In use",
  switchTo: (name: string) => `Switch to ${name}`,
  rows: { filters: "What it filters", needs: "You need", gateway: "Your gateway" },
  filters: {
    unifi: "Adult sites, ads, app categories, single apps and Safe Search",
    cybersecure: "Everything UniFi Network does, and 114 more categories, such as Gambling, Phishing and Social networks",
  },
  needs: {
    unifi: "Nothing else",
    cybersecure: "A CyberSecure subscription on your gateway",
  },
  detected: {
    always: "Built in",
    yes: "Shows CyberSecure",
    no: "Doesn’t show CyberSecure",
    unknown: "FamilyFi couldn’t check",
  },
  loadFailed: "FamilyFi couldn’t load your filtering service.",
  retry: "Try again",
} as const;

export const FILTER_SWITCH_COPY = {
  back: "Content filtering",
  title: (name: string) => `Switch to ${name}`,
  sub: "Your rules stay as they are, and their gateway filters change in place",
  alreadyInUse: (name: string) => `${name} already runs your filter rules.`,
  rulesTitle: "Your rules",
  /** How many rules carry over, and whether any then filters nothing: never "no group goes unfiltered" when one does. */
  rulesSub: (total: number, changed: number, filteringNothing: number, service: string) => {
    if (total === 0) return "You have no filter rules yet.";
    const carry =
      changed === 0
        ? total === 1
          ? "Your rule carries over as it is"
          : `All ${total} rules carry over as they are`
        : total === 1
          ? "Your rule changes"
          : changed === total
            ? `All ${total} rules change`
            : `${total - changed} of ${total} rules carry over as they are`;
    if (filteringNothing === 0) return `${carry}, and no group goes unfiltered.`;
    const who = total === 1 ? "It filters" : filteringNothing === 1 ? "1 rule filters" : `${filteringNothing} rules filter`;
    return `${carry}. ${who} nothing on ${service} until you change ${filteringNothing === 1 ? "it" : "them"}.`;
  },
  notDetectedTitle: "Your gateway doesn’t show CyberSecure",
  notDetected: "If it doesn’t have it, it may refuse CyberSecure’s categories, and Sync shows which rules it refused.",
  unknownTitle: "FamilyFi couldn’t tell whether your gateway has CyberSecure",
  carriesOver: "Carries over.",
  notOffered: (service: string, names: string) => `${names}: not offered by ${service}. Kept on the rule, not filtered.`,
  filtersNothing: (service: string) => `Filters nothing on ${service} until you change it.`,
  changes: `${ruleEditorCopy(ENGLISH).writes.title}:`,
  switching: "Switching…",
  done: (name: string) => `${name} now runs your filter rules.`,
  loadFailed: "FamilyFi couldn’t check your rules.",
} as const;
