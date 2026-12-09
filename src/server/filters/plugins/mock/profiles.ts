/**
 * The mock plugin's setup profiles (issue 618, step 2): plain JSON that says which of the four
 * capabilities `familyfi.mock` offers and what each declares, plus the refusals the rule editor must
 * show for that setup. Tests and plugin authors name a profile; only `dev` and `test` ever use one.
 *
 * A profile without a capability leaves it to `rest` when it names one (`dns-filter-only` pairs with
 * `unifi-like`), and otherwise to nothing, so the setup lacks it.
 */

import type { LimitCapability, LimitSubject } from "@/lib/rule-limits";
import type { Capabilities } from "../../plugin";
import { declarationOf } from "../../adapters";
import type { ContentFilteringDeclaration, Declaration, HealthFinding, NetworkBlockingDeclaration } from "../../../plugins/interface";
import dnsFilterOnly from "./profiles/dns-filter-only.json";
import networkOnly from "./profiles/network-only.json";
import noSchedules from "./profiles/no-schedules.json";
import perGroupDns from "./profiles/per-group-dns.json";
import unifiLike from "./profiles/unifi-like.json";

type Schedules = "held" | "edges";

export type MockProfile = {
  name: string;
  description: string;
  /** The profile that fills the capabilities this one leaves out. */
  rest?: string;
  discovery: { granularity: "mac+ip" | "ip" } | null;
  networkBlocking: { entryKinds: NetworkBlockingDeclaration["entryKinds"]; targets: ("device" | "network")[]; dnsSteering: boolean; schedules: Schedules } | null;
  contentFiltering: { entryKinds: ("domain" | "catalog" | "allow")[]; targets: ("device" | "group" | "network")[]; dnsEndpoint: boolean; schedules: Schedules } | null;
  perGroupDns: boolean;
  health: { findings: HealthFinding[]; outage: boolean } | null;
  writes: { perMinute: number; applySeconds: number };
  expectedRefusals: { capability: LimitCapability; subject: LimitSubject; code: string }[];
};

export const MOCK_PROFILES: Readonly<Record<string, MockProfile>> = Object.fromEntries(
  ([unifiLike, dnsFilterOnly, networkOnly, noSchedules, perGroupDns] as MockProfile[]).map((profile) => [profile.name, profile]),
);

export const DEFAULT_MOCK_PROFILE = "unifi-like";

export function mockProfile(name: string): MockProfile {
  const profile = MOCK_PROFILES[name];
  if (!profile) throw new Error(`The mock has no profile named ${name}.`);
  return profile;
}

/** The mock's content filter, as version 1 capabilities: what `MockContentFilterPlugin` declares. */
export function mockContentCapabilities(profile: MockProfile): Capabilities | null {
  const content = profile.contentFiltering;
  if (!content) return null;
  const kinds = content.entryKinds;
  return {
    identity: content.targets.includes("device") ? "device" : content.targets.includes("group") ? "profile" : "network",
    scope: { group: content.targets.includes("group"), network: content.targets.includes("network") },
    policy: { schedule: content.schedules === "held", state: true },
    unsupported: [...(kinds.includes("domain") ? [] : (["sites.deny"] as const)), ...(kinds.includes("domain") && kinds.includes("allow") ? [] : (["sites.allow"] as const))],
    failure: "open",
    resists: ["other_dns"],
    typicalApplySeconds: profile.writes.applySeconds,
    writes: { perMinute: profile.writes.perMinute },
    hosts: ["127.0.0.1"],
  };
}

function contentDeclaration(profile: MockProfile): ContentFilteringDeclaration | null {
  const capabilities = mockContentCapabilities(profile);
  if (!capabilities) return null;
  // `declarationOf` assumes a version 1 filter tells devices apart; the profile says exactly what it targets.
  return { ...declarationOf(capabilities), targets: profile.contentFiltering!.targets, dnsSteering: profile.contentFiltering!.dnsEndpoint ? "can_be_steered" : "none" };
}

function common(profile: MockProfile, schedules: Schedules) {
  return {
    deviceIdentity: profile.discovery?.granularity === "ip" ? (["ip"] as const) : (["mac", "ip"] as const),
    schedules: schedules === "held",
    state: true,
    writes: { perMinute: profile.writes.perMinute },
    typicalApplySeconds: profile.writes.applySeconds,
  };
}

/** What the mock declares under this profile, per capability it offers itself. */
export function mockDeclarations(profile: MockProfile): Partial<Declaration> {
  const declarations: Partial<Declaration> = {};
  if (profile.discovery) declarations.discovery = { ...common(profile, "held"), targets: ["device", "network"], granularity: profile.discovery.granularity === "ip" ? "network" : "device" };
  const blocking = profile.networkBlocking;
  if (blocking) {
    declarations.network_blocking = {
      ...common(profile, blocking.schedules),
      targets: blocking.targets,
      entryKinds: blocking.entryKinds,
      dnsSteering: blocking.dnsSteering ? "can_steer" : "none",
      perGroupDns: profile.perGroupDns,
    };
  }
  const content = contentDeclaration(profile);
  if (content) declarations.content_filtering = content;
  if (profile.health) declarations.health = { ...common(profile, "held"), targets: ["household"] };
  return declarations;
}

/**
 * The setup a profile stands for: each capability the mock offers, or the `rest` profile's, or null
 * when nothing in the setup offers it.
 */
export function profileSetup(profile: MockProfile): { network_blocking: NetworkBlockingDeclaration | null; content_filtering: ContentFilteringDeclaration | null } {
  const own = mockDeclarations(profile);
  const rest = profile.rest ? mockDeclarations(mockProfile(profile.rest)) : {};
  return {
    network_blocking: own.network_blocking ?? rest.network_blocking ?? null,
    content_filtering: own.content_filtering ?? rest.content_filtering ?? null,
  };
}

const processState = globalThis as typeof globalThis & { familyfiMockProfile?: string | null };

/** The profile this process runs the mock with, or null when the mock fills no capability but a content filter chosen in Settings. */
export function activeMockProfile(): MockProfile | null {
  const name = processState.familyfiMockProfile;
  return name ? mockProfile(name) : null;
}

/**
 * Sets the process's profile, without touching rules: tests call it before a household has any,
 * and `switchMockProfile` (`src/server/plugins/mock-profile.ts`) wraps it for a household that does.
 */
export function setActiveMockProfile(name: string | null): void {
  if (name) mockProfile(name);
  processState.familyfiMockProfile = name;
}

/** Test helper: run the mock with this profile (null for none) until the next call. */
export function useMockProfile(name: string | null): void {
  setActiveMockProfile(name);
}
