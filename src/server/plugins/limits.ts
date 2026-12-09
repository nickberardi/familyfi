/**
 * Declared limits (issue 618, section 4): core combines what the household's providers declare into
 * what its setup can and can't enforce, per entry kind and target, each a refusal with its reason or
 * none. The rule editor and the rule routes refuse what the setup can't do before saving; a saved rule
 * the setup can no longer enforce is flagged on the rule and in Checkup, never dropped.
 */

import type { Household } from "@prisma/client";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";
import type { LimitCapability, LimitRefusal, LimitSubject, SetupLimit } from "@/lib/rule-limits";
import { declarationOf } from "../filters/adapters";
import { MOCK_CAPABILITIES, MOCK_PLUGIN_ID } from "../filters/plugins/mock/plugin";
import { UNIFI_CAPABILITIES, UNIFI_PLUGIN_ID } from "../filters/plugins/unifi/plugin";
import { NEXTDNS_DECLARATION, NEXTDNS_PLUGIN_ID } from "../filters/plugins/nextdns/plugin";
import { activeMockProfile, profileSetup } from "../filters/plugins/mock/profiles";
import { activePlugin, mockProvidersEnabled } from "../filters/registry";
import type { ContentFilteringDeclaration, NetworkBlockingDeclaration } from "./interface";
import { needsSteering } from "./steering";
import { UNIFI_NETWORK_BLOCKING } from "./unifi/network-blocking";

/**
 * The declarations of the household's setup, per capability: a declaration, null when nothing in the
 * setup offers the capability, or undefined when FamilyFi can't tell without starting the provider
 * (an installed plugin), so nothing about it is refused.
 */
export type SetupDeclarations = {
  network_blocking: NetworkBlockingDeclaration | null | undefined;
  content_filtering: ContentFilteringDeclaration | null | undefined;
};

let testSetup: SetupDeclarations | undefined;

/** Tests stand another setup in for the household's, as another provider would declare it. */
export function setSetupDeclarationsForTests(setup?: SetupDeclarations) {
  testSetup = setup;
}

/** The household's setup: UniFi blocks connections, and its content filter is the active plugin. */
export function householdDeclarations(household: Parameters<typeof activePlugin>[0]): SetupDeclarations {
  if (testSetup) return testSetup;
  // In dev and test the mock may fill every capability, as its profile declares (issue 618, step 2).
  const profile = mockProvidersEnabled() ? activeMockProfile() : null;
  if (profile) return profileSetup(profile);
  const active = activePlugin(household);
  // An installed plugin says what it can do only once started, so nothing is refused for it here.
  const content =
    !active.reviewed
      ? undefined
      : active.id === UNIFI_PLUGIN_ID
        ? declarationOf({ ...UNIFI_CAPABILITIES, hosts: [] })
        : active.id === MOCK_PLUGIN_ID
          ? declarationOf(MOCK_CAPABILITIES)
          : active.id === NEXTDNS_PLUGIN_ID
            ? NEXTDNS_DECLARATION
            : undefined;
  return { network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: content };
}

/** The household's limits, read from its stored settings. */
export function householdLimits(household: Household): SetupLimit[] {
  return setupLimits(householdDeclarations(household));
}

/** This household's limits, as the rule editor's catalog read carries them. */
export async function currentLimits(): Promise<SetupLimit[]> {
  return householdLimits(await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } }));
}

const LABEL: Record<LimitCapability, string> = { network_blocking: "network blocker", content_filtering: "content filter" };

/** What each entry subject does, as "Nothing in your setup can …" says it. */
const DOES: Record<string, string> = {
  "entry:everything": "block all internet",
  "entry:address": "block addresses",
  "entry:country": "block countries",
  "entry:port": "block other DNS servers",
  "entry:catalog:block": "block categories",
  "entry:domain:block": "block websites",
  "entry:domain:allow": "always allow websites",
};

const NETWORK_ENTRIES = ["entry:everything", "entry:address", "entry:country", "entry:port"] as const;
const NAME_ENTRIES = ["entry:catalog:block", "entry:domain:block", "entry:domain:allow"] as const;

function entryHeld(declaration: NetworkBlockingDeclaration | ContentFilteringDeclaration, subject: LimitSubject): boolean {
  const [, kind, effect] = subject.split(":");
  if (!(declaration.entryKinds as readonly string[]).includes(kind!)) return false;
  return !effect || !("effects" in declaration) || (declaration.effects as readonly string[]).includes(effect);
}

function targetRefusal(capability: LimitCapability, declaration: NetworkBlockingDeclaration | ContentFilteringDeclaration, subject: "target:group" | "target:network"): LimitRefusal | null {
  const targets: readonly string[] = declaration.targets;
  const label = LABEL[capability];
  if (subject === "target:group") {
    // A provider that tells devices apart gets the group's devices; one that maps groups gets the group.
    if (targets.includes("device") || targets.includes("group") || targets.includes("profile")) return null;
    // Never widened to the network: the parent picks the network on purpose, or the rule is refused.
    return {
      code: "group_not_supported",
      text: targets.includes("network")
        ? `Your ${label} can’t tell one group’s devices from another’s, so this rule must cover a whole network.`
        : `Your ${label} can’t tell one group’s devices from another’s.`,
    };
  }
  if (targets.includes("network")) return null;
  return {
    code: "network_not_supported",
    text:
      !targets.includes("device") && (targets.includes("group") || targets.includes("profile"))
        ? `Your ${label} can’t tell devices apart, so this rule must cover a whole group.`
        : `Your ${label} can’t hold a rule for a whole network, so this rule must cover people or things.`,
  };
}

const PER_GROUP_DNS: LimitRefusal = { code: "per_group_dns", text: "Nothing in your setup can send one group’s DNS somewhere else, so DNS settings must cover a whole network." };

/**
 * A content filter that answers DNS sees a group only when the group's DNS goes to it, so a group
 * rule for it needs per-group DNS steering (issue 618, section 5), which the network blocker declares.
 */
function steeringRefusal(setup: SetupDeclarations, capability: LimitCapability, subject: "target:group" | "target:network"): LimitRefusal | null {
  if (capability !== "content_filtering" || subject !== "target:group" || setup.network_blocking === undefined) return null;
  return needsSteering(setup) && !setup.network_blocking?.perGroupDns ? PER_GROUP_DNS : null;
}

/**
 * What the setup can and can't do, for every subject a declared capability is asked about. A
 * capability FamilyFi can't read (undefined) is left out, so nothing is refused for it; one the setup
 * lacks (null) refuses every entry kind with "Nothing in your setup can …".
 */
export function setupLimits(setup: SetupDeclarations): SetupLimit[] {
  const limits: SetupLimit[] = [];
  const add = (capability: LimitCapability, subject: LimitSubject, refusal: LimitRefusal | null) => limits.push({ capability, subject, refusal });
  const nothing = (subject: LimitSubject): LimitRefusal => ({ code: "not_in_setup", text: `Nothing in your setup can ${DOES[subject]}.` });
  const sides = [
    ["network_blocking", setup.network_blocking, NETWORK_ENTRIES],
    ["content_filtering", setup.content_filtering, NAME_ENTRIES],
  ] as const;
  for (const [capability, declaration, entries] of sides) {
    if (declaration === undefined) continue;
    for (const subject of entries) add(capability, subject, declaration && entryHeld(declaration, subject) ? null : nothing(subject));
    for (const subject of ["target:group", "target:network"] as const) {
      // Without the capability, its entries already say why; a target has nothing to add.
      add(capability, subject, declaration ? targetRefusal(capability, declaration, subject) ?? steeringRefusal(setup, capability, subject) : null);
    }
  }
  // DNS per group is a declared capability of network blocking (issue 618, section 5); without it DNS is per network.
  if (setup.network_blocking !== undefined) {
    add(
      "network_blocking",
      "dns:group",
      setup.network_blocking?.perGroupDns ? null : PER_GROUP_DNS,
    );
  }
  return limits;
}
