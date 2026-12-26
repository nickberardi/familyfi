/**
 * First-time setup: the six steps a new household walks through, and the writes each one sends. Every write is an existing API call (the gateway, groups, accounts and rules), so
 * setup is a guided path over Settings and Rules, not a separate store.
 */
import type { PlainKey, Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { dpiCategoryItem } from "./filter-items";
import { CURATED_CATEGORY_SLOTS, type FilterValue } from "./rules";
import { daysLabel, windowTimes } from "./display";
import { knownName, type KnownName } from "./known-names";
import { newPasswordOk } from "./settings-copy";
import type { Account, Group, UnifiNetwork, UnifiSettings } from "./types";

export type FamilyRole = NonNullable<Group["familyRole"]>;

export const SETUP_STEP_COUNT = 6;

/** Each step's line beside it. Steps 0–5 are the work; step 6 is the summary. */
export const SETUP_LEDES: readonly PlainKey[] = [
  "setup.ledeSignIn",
  "setup.ledeGateway",
  "setup.ledeNetworks",
  "setup.ledeHousehold",
  "setup.ledeLogin",
  "setup.ledeSchedules",
  "setup.ledeReady",
];

/** A person on the household step. `id` is set once their family group exists, so a retry never adds them twice. */
export type SetupMember = { id?: string; name: string; role: FamilyRole; savedRole?: FamilyRole };

type Window = { days: number[]; start: string; end: string };
type SuggestedRule = {
  /** What code knows the rule by, as `knownName` does. */
  id: Extract<KnownName, "childrensBedtime" | "teensBedtime" | "homework" | "dinner" | "schoolMornings">;
  /** The entry it is named by. The rule is saved under that name, in the language setup is shown in. */
  name: PlainKey;
  roles: FamilyRole[];
  window: Window;
};

export type ScheduleSuggestion = {
  id: string;
  /** Entries in the language files. */
  name: PlainKey;
  what: PlainKey;
  kind: "internet" | "filter";
  /** What it blocks when it isn't all internet, by the filter plugin's item ids. */
  filterValues?: Record<string, FilterValue>;
  rules: SuggestedRule[];
  /** Turned on until the household says otherwise. */
  on: boolean;
};

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const SCHOOL_DAYS = [1, 2, 3, 4, 5];

function categories(...slots: string[]): Record<string, FilterValue> {
  return Object.fromEntries(slots.map((slot) => {
    const found = CURATED_CATEGORY_SLOTS.find((item) => item.slot === slot);
    if (!found) throw new Error(`Unknown category slot ${slot}`);
    return [dpiCategoryItem(found.categoryId), true];
  }));
}

/** Common starting points for teens and children. Each becomes one rule per distinct window. */
export const SCHEDULE_SUGGESTIONS: readonly ScheduleSuggestion[] = [
  {
    id: "bedtime",
    name: "setup.suggestBedtime",
    what: "setup.suggestInternetOff",
    kind: "internet",
    rules: [
      { id: "childrensBedtime", name: "setup.ruleChildrensBedtime", roles: ["child"], window: { days: EVERY_DAY, start: "20:30", end: "07:00" } },
      { id: "teensBedtime", name: "setup.ruleTeensBedtime", roles: ["teen"], window: { days: EVERY_DAY, start: "22:00", end: "06:30" } },
    ],
    on: true,
  },
  {
    id: "homework",
    name: "setup.suggestHomework",
    what: "setup.suggestHomeworkBlocks",
    kind: "filter",
    filterValues: categories("gaming", "video", "social"),
    rules: [{ id: "homework", name: "setup.ruleHomework", roles: ["teen", "child"], window: { days: SCHOOL_DAYS, start: "16:00", end: "18:00" } }],
    on: true,
  },
  {
    id: "dinner",
    name: "setup.suggestDinner",
    what: "setup.suggestInternetOff",
    kind: "internet",
    rules: [{ id: "dinner", name: "setup.ruleDinner", roles: ["teen", "child"], window: { days: EVERY_DAY, start: "18:00", end: "19:00" } }],
    on: false,
  },
  {
    id: "mornings",
    name: "setup.suggestMornings",
    what: "setup.suggestMorningsBlocks",
    kind: "filter",
    filterValues: categories("gaming", "video"),
    rules: [{ id: "schoolMornings", name: "setup.ruleSchoolMornings", roles: ["child"], window: { days: SCHOOL_DAYS, start: "07:00", end: "08:00" } }],
    on: false,
  },
];

const ROLE_TIMES = { adult: "setup.timesAdults", teen: "setup.timesTeens", child: "setup.timesChildren" } as const satisfies Record<FamilyRole, string>;

/** "Every day · Children 8:30 PM–7 AM · Teens 10 PM–6:30 AM", or "Mon–Fri · 4 PM–6 PM" for one window. */
export function suggestionTimes(suggestion: ScheduleSuggestion, words: Words): string {
  const days = daysLabel(suggestion.rules[0]?.window.days ?? [], words);
  if (suggestion.rules.length === 1) {
    const { start, end } = suggestion.rules[0].window;
    return `${days} · ${windowTimes(start, end, words)}`;
  }
  const parts = suggestion.rules.map((rule) => words.t(ROLE_TIMES[rule.roles[0]], { times: windowTimes(rule.window.start, rule.window.end, words) }));
  return [days, ...parts].join(" · ");
}

function membersFor(members: readonly SetupMember[], roles: readonly FamilyRole[]): SetupMember[] {
  return members.filter((member) => roles.includes(member.role));
}

/** Who a suggestion would cover, as the row says it. */
export function suggestionAppliesTo(suggestion: ScheduleSuggestion, members: readonly SetupMember[], { t }: Words): string {
  const roles = suggestion.rules.flatMap((rule) => rule.roles);
  const names = membersFor(members, roles).map((member) => member.name);
  return names.length ? t("setup.appliesTo", { names: names.join(", ") }) : t("setup.appliesToNoOne");
}

export function suggestionApplies(suggestion: ScheduleSuggestion, members: readonly SetupMember[]): boolean {
  return membersFor(members, suggestion.rules.flatMap((rule) => rule.roles)).length > 0;
}

export type RuleCreate = {
  name: string;
  kind: "internet" | "filter";
  scope: "group";
  groupIds: string[];
  /** What it blocks when it isn't all internet, by the filter plugin's item ids. */
  filterValues?: Record<string, FilterValue>;
  mode: "scheduled";
  windows: { name: string; days: number[]; start: string; end: string }[];
};

/**
 * The `POST /api/v1/rules` bodies for one suggestion: one rule per window that has someone to
 * cover, over the family groups of the roles it names. Members must already have their group ids.
 */
export function suggestionRules(suggestion: ScheduleSuggestion, members: readonly SetupMember[], words: Words): RuleCreate[] {
  return suggestion.rules.flatMap((rule) => {
    const groupIds = membersFor(members, rule.roles).flatMap((member) => (member.id ? [member.id] : []));
    if (!groupIds.length) return [];
    return [
      {
        name: words.t(rule.name),
        kind: suggestion.kind,
        scope: "group" as const,
        groupIds,
        ...(suggestion.filterValues ? { filterValues: suggestion.filterValues } : {}),
        mode: "scheduled" as const,
        windows: [{ name: "", ...rule.window }],
      },
    ];
  });
}

/** The networks a new selection starts with: what is saved, else every network on the site. */
export function initialNetworkSelection(unifi: Pick<UnifiSettings, "configured" | "manageAllNetworks" | "managedNetworkIds"> | null, networks: readonly UnifiNetwork[]): string[] {
  if (unifi?.configured && !unifi.manageAllNetworks) return networks.filter((network) => unifi.managedNetworkIds.includes(network.id)).map((network) => network.id);
  return networks.map((network) => network.id);
}

/**
 * The selection as `PUT /api/v1/settings/unifi` takes it. Setup names networks one by one, so a
 * network added on the gateway later is not watched until someone picks it, except where the
 * household already watched every network and still does.
 */
export function networkSelectionBody(
  unifi: Pick<UnifiSettings, "configured" | "manageAllNetworks"> | null,
  networks: readonly UnifiNetwork[],
  selected: readonly string[],
): { manageAllNetworks: boolean; managedNetworkIds: string[] } {
  const everything = networks.length > 0 && networks.every((network) => selected.includes(network.id));
  if (unifi?.configured && unifi.manageAllNetworks && everything) return { manageAllNetworks: true, managedNetworkIds: [] };
  return { manageAllNetworks: false, managedNetworkIds: networks.filter((network) => selected.includes(network.id)).map((network) => network.id) };
}

export type SetupFields = {
  wrote: boolean;
  /** The gateway answered a test. */
  connected: boolean;
  /** A key is saved already, so testing it needs no new one. */
  savedKey: boolean;
  host: string;
  apiKey: string;
  selectedNetworks: readonly string[];
  members: readonly SetupMember[];
  /** The login step's answer; absent before it. */
  login?: SetupLogin;
};

/**
 * The login step: the adult who is setting up FamilyFi (their family group), or null when they set it
 * up for someone else and skip it, and the login they choose.
 */
export type SetupLogin = { groupId: string | null; username: string; password: string; confirm: string };

/** Why a step cannot continue yet, or null when it can. */
export function setupStepError(step: number, fields: SetupFields, { t }: Words): string | null {
  if (step === 0 && !fields.wrote) return t("setup.errorPassword");
  if (step === 1 && !fields.connected && !fields.savedKey) {
    if (!fields.host.trim()) return t("setup.errorHost");
    if (!fields.apiKey.trim()) return t("setup.errorKey");
  }
  if (step === 2 && fields.selectedNetworks.length === 0) return t("setup.errorNetworks");
  if (step === 3 && !fields.members.some((member) => member.role === "adult")) return t("setup.errorAdult");
  if (step === 4 && fields.login?.groupId) {
    const { username, password, confirm } = fields.login;
    if (username.trim().length < 2) return t("setup.errorUsername");
    if (!newPasswordOk(password, confirm)) {
      return password.length < 8 ? t("setup.errorPasswordShort") : t("setup.errorPasswordMatch");
    }
  }
  return null;
}

/**
 * The button that moves a step on. `login` is the login step's state: a login to make, skipped by
 * someone setting FamilyFi up for another family, made but not yet signed in with, or made and signed in.
 */
export function setupCta(step: number, connected: boolean, login: "create" | "skip" | "retry" | "made" | undefined, { t }: Words): string {
  if (step === 1 && !connected) return t("setup.ctaTest");
  if (step === 4 && login === "retry") return t("setup.ctaSignIn");
  if (step === 4 && login !== "made") return login === "skip" ? t("setup.ctaSkip") : t("setup.ctaCreateLogin");
  if (step === 5) return t("setup.ctaFinish");
  if (step === 6) return t("setup.ctaOpen");
  return t("setup.ctaContinue");
}

export function setupFoot(step: number, { t }: Words): string {
  return step === 5
    ? t("setup.footSchedules")
    : t("setup.foot");
}

/**
 * Whether setup asks for the login step: only while no adult has an admin login of their own, so running
 * setup again never asks for a second one.
 */
export function setupNeedsLogin(accounts: readonly Pick<Account, "recovery" | "isAdmin">[]): boolean {
  return !accounts.some((account) => account.isAdmin && !account.recovery);
}

/**
 * Makes the login step's admin login and signs this browser in with it. A login made on an earlier
 * try (`made`, its username) is not made again; only the sign-in is tried again. It returns the
 * username made, and the error that stopped it, if any.
 */
export async function saveSetupLogin(
  request: ApiRequest,
  signIn: (username: string, password: string) => Promise<string | null>,
  login: SetupLogin & { groupId: string },
  displayName: string,
  made: string | null,
  words: Words,
): Promise<{ made: string | null; error: string | null }> {
  let username = made;
  try {
    if (!username) {
      const result = await request<{ account: { username: string } }>("/api/v1/accounts", {
        method: "POST",
        body: { username: login.username.trim(), displayName, password: login.password, groupId: login.groupId, isAdmin: true },
      });
      username = result.account.username;
    }
    return { made: username, error: await signIn(username, login.password) };
  } catch (error) {
    return { made: username, error: failure(error, words) };
  }
}

function failure(error: unknown, { t }: Words): string {
  return error instanceof Error ? error.message : t("setup.somethingWrong");
}

/**
 * Saves the household step: a family group for each new person, and each changed role. It stops at
 * the first failure; everyone saved before it comes back with their id, so trying again never adds
 * them twice.
 */
export async function saveMembers(request: ApiRequest, members: readonly SetupMember[], words: Words): Promise<{ members: SetupMember[]; error: string | null }> {
  const next = [...members];
  try {
    for (const [index, member] of next.entries()) {
      if (!member.id) {
        const result = await request<{ group: { id: string } }>("/api/v1/groups", {
          method: "POST",
          body: { kind: "family", name: member.name, familyRole: member.role },
        });
        next[index] = { ...member, id: result.group.id, savedRole: member.role };
      } else if (member.role !== member.savedRole) {
        await request(`/api/v1/groups/${member.id}`, { method: "PUT", body: { familyRole: member.role } });
        next[index] = { ...member, savedRole: member.role };
      }
    }
    return { members: next, error: null };
  } catch (error) {
    return { members: next, error: failure(error, words) };
  }
}

/** The suggested rule saved under this name, or null when no suggestion has it. */
export function suggestedRuleId(name: string): SuggestedRule["id"] | null {
  const known = knownName(name);
  return SCHEDULE_SUGGESTIONS.flatMap((suggestion) => suggestion.rules).find((rule) => rule.id === known)?.id ?? null;
}

type CreatedRule = { id: string; groupIds: readonly string[] };

/** The rules setup made, by the suggested rule each is, and who each covered. */
export type CreatedRules = Readonly<Partial<Record<SuggestedRule["id"], CreatedRule>>>;

/**
 * Creates the rules for the suggestions that are on. A rule made on an earlier try is not made
 * again; anyone it should now cover is added to it instead, and nobody is taken off it. It stops at the
 * first failure and returns what it made.
 */
export async function saveSchedules(
  request: ApiRequest,
  suggestions: readonly ScheduleSuggestion[],
  members: readonly SetupMember[],
  created: CreatedRules,
  words: Words,
): Promise<{ created: CreatedRules; error: string | null }> {
  const next: Partial<Record<SuggestedRule["id"], CreatedRule>> = { ...created };
  try {
    for (const suggestion of suggestions) {
      for (const rule of suggestion.rules) {
        // None when no one has the roles this rule covers.
        for (const body of suggestionRules({ ...suggestion, rules: [rule] }, members, words)) {
          const made = next[rule.id];
          if (!made) {
            const result = await request<{ rule: { id: string } }>("/api/v1/rules", { method: "POST", body });
            next[rule.id] = { id: result.rule.id, groupIds: body.groupIds };
          } else if (body.groupIds.some((id) => !made.groupIds.includes(id))) {
            // Adds whoever is missing and keeps everyone the rule already covers, such as a group added in Rules.
            const groupIds = [...made.groupIds, ...body.groupIds.filter((id) => !made.groupIds.includes(id))];
            await request(`/api/v1/rules/${made.id}`, { method: "PATCH", body: { groupIds } });
            next[rule.id] = { id: made.id, groupIds };
          }
        }
      }
    }
    return { created: next, error: null };
  } catch (error) {
    return { created: next, error: failure(error, words) };
  }
}

/**
 * The suggested rules the household already has, found by name, so running setup again brings them
 * up to date rather than making a second rule of the same name.
 */
export function existingSuggestedRules(rules: readonly { id: string; name: string; groupIds?: readonly string[] }[]): CreatedRules {
  return Object.fromEntries(
    rules.flatMap((rule) => {
      const suggested = suggestedRuleId(rule.name);
      return suggested ? [[suggested, { id: rule.id, groupIds: rule.groupIds ?? [] }]] : [];
    }),
  );
}

/** Where `/setup` sends a visitor, or null to show setup. */
export function setupRedirect(entry: { demo: boolean; configured: boolean; signedIn: boolean; homeAddress: boolean }): "/family" | "/login" | null {
  // The demo's gateway and networks are locked, so there is nothing to set up.
  if (entry.demo) return "/family";
  // Before the household has a gateway, setup is open: it is how the first admin signs in.
  if (entry.configured && !entry.signedIn) return "/login";
  // It hands over the admin password, so only at an address on the home network: a website that
  // points its own name at FamilyFi (DNS rebinding) gets the sign-in page, which asks for it instead.
  if (!entry.signedIn && !entry.homeAddress) return "/login";
  return null;
}

/** Name endings only a home network resolves. */
const HOME_SUFFIXES = [".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain"];

/**
 * Whether a request's Host names FamilyFi the way a home network does: an IP address, `localhost`,
 * a single-label name such as `nas`, or a home-only name ending such as `.local`. A public DNS name
 * may be anyone's, pointed at FamilyFi from a page in this browser.
 */
export function isHomeAddress(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = (host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.replace(/:\d+$/, "")).toLowerCase().replace(/\.$/, "");
  if (!name) return false;
  if (name.includes(":")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
  if (name === "localhost" || !name.includes(".")) return true;
  return HOME_SUFFIXES.some((suffix) => name.endsWith(suffix));
}
