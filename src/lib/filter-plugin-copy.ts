/**
 * Words for Settings → Content filtering and its switch page: which filtering service runs the
 * household's filter rules, and what switching to the other one does to each rule.
 */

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
  filters: {
    unifi: "Blocks adult sites, ads, app categories and single apps, and turns on Safe Search.",
    cybersecure: "Does everything UniFi Network does, and blocks 114 more categories, such as Gambling, Phishing and Social networks.",
  },
  needs: {
    unifi: "Needs nothing more.",
    cybersecure: "Needs a CyberSecure subscription on your gateway.",
  },
  detected: {
    yes: "Your gateway shows CyberSecure.",
    no: "Your gateway doesn’t show CyberSecure.",
    unknown: "FamilyFi couldn’t tell whether your gateway has CyberSecure.",
  },
  loadFailed: "FamilyFi couldn’t load your filtering service.",
  retry: "Try again",
} as const;

export const FILTER_SWITCH_COPY = {
  back: "Content filtering",
  title: (name: string) => `Switch to ${name}`,
  sub: "Your gateway keeps the same filters, changed in place",
  alreadyInUse: (name: string) => `${name} already runs your filter rules.`,
  rulesTitle: "Your rules",
  rulesSub: (total: number, changed: number) =>
    total === 0
      ? "You have no filter rules yet."
      : changed === 0
        ? `${total === 1 ? "Your rule carries" : `All ${total} rules carry`} over as they are, and no group goes unfiltered.`
        : `${total - changed} of ${total} rules carry over as they are, and no group goes unfiltered.`,
  notDetectedTitle: "Your gateway doesn’t show CyberSecure",
  notDetected: "If it doesn’t have it, it may refuse CyberSecure’s categories, and Sync shows which rules it refused.",
  unknownTitle: "FamilyFi couldn’t tell whether your gateway has CyberSecure",
  carriesOver: "Carries over.",
  notOffered: (service: string, names: string) => `${names}: not offered by ${service}. Kept on the rule, not filtered.`,
  filtersNothing: (service: string) => `Filters nothing on ${service} until you change it.`,
  changes: (count: number) => `${count} ${count === 1 ? "filter changes" : "filters change"} on your gateway.`,
  switching: "Switching…",
  done: (name: string) => `${name} now runs your filter rules.`,
  loadFailed: "FamilyFi couldn’t check your rules.",
} as const;
