/**
 * Words for Settings → Content filtering and its switch page: which filtering service runs the
 * household's filter rules, and what switching to the other one does to each rule.
 */

export type FilterPluginName = "unifi" | "cybersecure";

export const FILTER_PLUGIN_NAMES: Record<FilterPluginName, string> = { unifi: "UniFi Network", cybersecure: "CyberSecure" };

export const FILTER_PLUGIN_COPY = {
  title: "Content filtering",
  sub: "FamilyFi sends your filter rules to one filtering service at a time.",
  back: "← Settings",
  open: "Open",
  inUse: "Filtering service",
  inUseNote: (name: string) => `Filter rules use what ${name} offers.`,
  internetNote: "All internet rules, pauses and bedtime run on your gateway, whichever filtering service you use.",
  servicesTitle: "Filtering services",
  servicesNote: "Switching shows you what happens to each rule before anything changes.",
  usingNow: "Using now",
  switchTo: "Switch…",
  rows: {
    categories: "What it filters",
    need: "You need",
    gateway: "Your gateway",
  },
  cells: {
    unifi: {
      categories: "Basic filtering, ads, Safe Search, app categories and single apps",
      need: "Nothing more",
    },
    cybersecure: {
      categories: "Everything UniFi Network does, and 114 more categories, such as Gambling, Phishing and Social networks",
      need: "A CyberSecure subscription on your gateway",
    },
  },
  detected: { yes: "Shows CyberSecure", no: "Doesn’t show CyberSecure", unknown: "FamilyFi couldn’t tell" },
  loadFailed: "FamilyFi couldn’t load your filtering service.",
} as const;

export const FILTER_SWITCH_COPY = {
  back: "← Content filtering",
  title: (name: string) => `Switch to ${name}`,
  rulesTitle: "Your rules",
  rulesNote: (total: number, changed: number) =>
    total === 0
      ? "You have no filter rules yet."
      : changed === 0
        ? `${total === 1 ? "Your rule carries" : `All ${total} rules carry`} over as they are.`
        : `${total - changed} of ${total} rules carry over as they are.`,
  samePolicies: "Your gateway keeps the same filters. FamilyFi changes them in place, so no group is left unfiltered.",
  notDetected:
    "Your gateway doesn’t show CyberSecure. If it doesn’t have it, it may refuse CyberSecure’s categories, and Sync shows which rules it refused.",
  carriesOver: "Carries over.",
  notOffered: (service: string, names: string) => `Not offered by ${service}: ${names}. Kept on the rule, not filtered.`,
  filtersNothing: (service: string) => `Filters nothing on ${service} until you change it.`,
  problem: "Needs a change:",
  changes: (count: number) => `${count} ${count === 1 ? "filter changes" : "filters change"} on your gateway.`,
  confirm: (name: string) => `Switch to ${name}`,
  cancel: "Back",
  switching: "Switching…",
  done: (name: string) => `${name} now runs your filter rules.`,
  loadFailed: "FamilyFi couldn’t check your rules.",
} as const;
