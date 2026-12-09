/**
 * The built-in Household protections rule's page, shared by every client: its picks (Safe Search,
 * ads, security and Block workarounds, as the active filter offers them), what it applies to
 * (everyone, chosen groups, or whole networks), and what saving that writes.
 */
import { LOCK_DNS_COPY, lockDnsWrites } from "./lock-dns";
import {
  PROTECTION_PICKS,
  protectionsList,
  unmetRequirements,
  meetRequirements,
  WORKAROUNDS_PICK,
  type FilterCatalogItem,
} from "./filter-rules";
import type { HouseholdStore } from "./household-store";
import { rulePolicyNames } from "./policy-names";
import { appliesToBody, sameAppliesTo, type AppliesTo } from "./rule-editor";
import type { RuleWrite } from "./rule-writes";
import type { Rule } from "./rules";

export const PROTECTIONS_COPY = {
  title: "Household protections",
  save: "Save",
  unsaved: "Unsaved changes",
  sub: "Built in · always on",
  picks: {
    title: "Protections",
    note: (filter: string) => `Set once, instead of in every rule. The choices are what ${filter} offers.`,
    noCatalog: "Your filter’s choices can’t be read right now, so only Block workarounds is shown.",
    turnedOnFor: (name: string) => `Turned on for ${name}`,
  },
  workarounds: {
    caution: LOCK_DNS_COPY.blocks.caution,
    things: LOCK_DNS_COPY.appliesTo.things,
  },
  appliesTo: {
    everyone: "Every person and thing in the household, including ones added later. Pick some to cover only them.",
    some: "Only the people and things picked. Clear them all to cover everyone.",
    networks: "Everything on the networks picked.",
    noNetwork: "Pick at least one network.",
    children: "Children see these as always on, and can’t ask for them to be lifted.",
  },
  writes: {
    title: "What FamilyFi will write",
    note: "Sent to your gateway at the next sync. Rules you made on the gateway are never touched.",
    none: "Nothing until a protection is picked.",
  },
} as const;

/** Its picks, what it applies to, and Block workarounds' Private Relay switch, saved or being picked. */
export type ProtectionsDraft = AppliesTo & {
  picks: string[];
  blockPrivateRelay: boolean;
  /** Picks the page turned on because another needs them, by key: what needed each ("Safe Search"). */
  addedFor: Record<string, string>;
};

export function fromProtectionsRule(rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "picks" | "blockPrivateRelay">): ProtectionsDraft {
  return {
    scope: rule.scope,
    groupIds: [...(rule.groupIds ?? [])],
    networkIds: [...(rule.networkIds ?? [])],
    picks: [...(rule.picks ?? [])],
    blockPrivateRelay: rule.blockPrivateRelay ?? false,
    addedFor: {},
  };
}

/** What the page offers, in its order: each protection the catalog holds, and Block workarounds always. */
export function protectionsOffer(catalog: readonly FilterCatalogItem[] | null): { key: string; name: string; detail: string }[] {
  return PROTECTION_PICKS.filter((item) => item.key === WORKAROUNDS_PICK || (catalog ?? []).some((entry) => entry.key === item.key));
}

/** The picks on the rule that aren't protections: what a protection needed turned on ("Basic filtering"), each with why. */
export function protectionsExtras(draft: Pick<ProtectionsDraft, "picks">, catalog: readonly FilterCatalogItem[] | null): { key: string; name: string; why: string | null }[] {
  const why = new Map((catalog ?? []).flatMap((item) => (item.requires ? [[item.requires.default, item.requires.why] as const] : [])));
  return draft.picks
    .filter((key) => !PROTECTION_PICKS.some((item) => item.key === key))
    .map((key) => ({ key, name: key === "FAMILY" ? "Basic filtering" : ((catalog ?? []).find((item) => item.key === key)?.name ?? key), why: why.get(key) ?? null }));
}

/**
 * Pick or drop a protection. Picking one whose `requires` none of the picks meets also turns its
 * default on, marked as turned on for it; dropping the last pick that needed a default it turned on
 * drops that default again.
 */
export function toggleProtection(draft: ProtectionsDraft, key: string, catalog: readonly FilterCatalogItem[] | null): ProtectionsDraft {
  const items = catalog ?? [];
  if (draft.picks.includes(key)) {
    const picks = draft.picks.filter((item) => item !== key);
    const addedFor = { ...draft.addedFor };
    // A default this page added goes once nothing left needs it.
    for (const [added] of Object.entries(addedFor)) {
      const still = { picks: picks.filter((item) => item !== added), sitesDeny: [], sitesAllow: [] };
      if (!unmetRequirements(still, items).some((entry) => entry.default === added)) {
        delete addedFor[added];
        picks.splice(picks.indexOf(added), 1);
      }
    }
    return { ...draft, picks, addedFor };
  }
  const next = { ...draft, picks: [...draft.picks, key] };
  const unmet = unmetRequirements({ ...next, sitesDeny: [], sitesAllow: [] }, items);
  if (!unmet.length) return next;
  const { picks } = meetRequirements({ ...next, sitesDeny: [], sitesAllow: [] }, items);
  return { ...next, picks, addedFor: { ...next.addedFor, ...Object.fromEntries(unmet.map((item) => [item.default, item.forName])) } };
}

/** "Built in · always on" and what it holds: the page's subtitle. */
export function protectionsSummary(draft: Pick<ProtectionsDraft, "picks">): string {
  return draft.picks.length ? `${PROTECTIONS_COPY.sub} · ${protectionsList(draft.picks)}` : PROTECTIONS_COPY.sub;
}

/** The "Applies to" note: everyone while no group is picked, otherwise who is. */
export function protectionsAppliesNote(draft: AppliesTo): string {
  if (draft.scope === "network") return PROTECTIONS_COPY.appliesTo.networks;
  return draft.groupIds.length ? PROTECTIONS_COPY.appliesTo.some : PROTECTIONS_COPY.appliesTo.everyone;
}

const contentPicks = (draft: Pick<ProtectionsDraft, "picks">) => draft.picks.filter((pick) => pick !== WORKAROUNDS_PICK);

/**
 * What saving writes, policy by policy: one content-filter policy for its filter picks, then Block
 * workarounds' parts as Lock DNS had them. Everyone (no group) is something to apply to.
 */
export function protectionsWrites(saved: ProtectionsDraft, picked: ProtectionsDraft): RuleWrite[] {
  const draft = validateProtectionsDraft(picked) ? saved : picked;
  const name = rulePolicyNames({ name: PROTECTIONS_COPY.title, useGeneratedName: false, id: "protections", mode: "always", windows: [] })[0]!;
  const content = (state: ProtectionsDraft) => contentPicks(state).length > 0;
  const writes: RuleWrite[] = [];
  const detail = `Filters ${protectionsList(contentPicks(draft))}`;
  if (!content(saved)) {
    if (content(draft)) writes.push({ verb: "NEW", name, detail });
  } else if (!content(draft)) writes.push({ verb: "DELETE", name, detail: "Nothing to filter" });
  else if (!sameAppliesTo(saved, draft) || [...contentPicks(saved)].sort().join() !== [...contentPicks(draft)].sort().join()) writes.push({ verb: "CHANGE", name, detail });
  else writes.push({ verb: "KEEP", name, detail });
  // Block workarounds is Lock DNS's policies: covering everyone is covering something.
  const asLockDns = (state: ProtectionsDraft) => ({
    enabled: true,
    scope: state.scope,
    groupIds: state.scope === "group" && state.groupIds.length === 0 && state.picks.includes(WORKAROUNDS_PICK) ? ["everyone"] : state.picks.includes(WORKAROUNDS_PICK) ? state.groupIds : [],
    networkIds: state.picks.includes(WORKAROUNDS_PICK) ? state.networkIds : [],
    blockPrivateRelay: state.blockPrivateRelay,
  });
  const parts = lockDnsWrites(asLockDns(saved), asLockDns(draft)).map((write) => ({ ...write, name: write.name.replace("Lock DNS", "Block workarounds") }));
  return [...writes, ...parts];
}

/** Why the pick cannot be saved, or null. Everyone is allowed; whole networks need one. */
export function validateProtectionsDraft(draft: ProtectionsDraft): string | null {
  return draft.scope === "network" && draft.networkIds.length === 0 ? PROTECTIONS_COPY.appliesTo.noNetwork : null;
}

/** Whether the pick differs from the saved rule. */
export function protectionsDirty(rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "picks" | "blockPrivateRelay">, draft: ProtectionsDraft): boolean {
  const saved = fromProtectionsRule(rule);
  return !sameAppliesTo(saved, draft) || saved.blockPrivateRelay !== draft.blockPrivateRelay || [...saved.picks].sort().join() !== [...draft.picks].sort().join();
}

/** Saves its picks, what it applies to and the Private Relay switch; resolves to the store's payload, or undefined when it failed. */
export function saveProtections(mutate: HouseholdStore["mutate"], rule: Pick<Rule, "id">, draft: ProtectionsDraft) {
  return mutate(
    (send) =>
      send<{ rule: Rule }>(`/api/v1/rules/${rule.id}`, {
        method: "PATCH",
        body: { picks: [...draft.picks].sort(), ...appliesToBody(draft), blockPrivateRelay: draft.blockPrivateRelay },
      }),
    { feedback: { notice: "Household protections saved. FamilyFi writes them to the gateway next." } },
  );
}
