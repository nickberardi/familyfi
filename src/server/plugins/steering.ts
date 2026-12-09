/**
 * DNS steering (issue 618, section 5), from what the providers declare rather than UniFi code paths.
 * A content filter that answers DNS (`dnsSteering: "can_be_steered"`) sees a device only when the
 * device's DNS goes to its endpoint (`dnsEndpoint(target)`); a network blocker that `can_steer` points
 * DNS there (`steer(target, endpoint)`). Per group only when the network blocker declares
 * `perGroupDns`, otherwise per network; a group rule that would need it is refused by the declared
 * limits (`plugins/limits.ts`). UniFi declares `perGroupDns: false`: its DNS settings are per network,
 * and FamilyFi does not run its own DHCP (issue 620, U1).
 *
 * The sync pass steers (`steerDns`) and records what it applied (`recordSteering`); a group reads
 * `steered` only once that pass pointed its DNS at the filter, never from the declarations alone
 * (issue 620, PR16). UniFi's network blocker doesn't steer yet, so on UniFi a group stays `unknown`
 * and Checkup tells the admin what to set.
 */

import type { Reason } from "../filters/plugin";
import type { ContentFilteringProvider, HealthFinding, NetworkBlockingProvider, Target } from "./interface";
import type { SetupDeclarations } from "./limits";

/** How a group's DNS reaches the content filter: FamilyFi steers it, the admin set it (a group's own DoH), or neither is known. */
export type DnsSteering = "steered" | "manual" | "unknown";

/** What the last sync pass pointed at the content filter: the groups it steered, and whether it steered every network. */
export type AppliedSteering = { groups: ReadonlySet<string>; allNetworks: boolean };

let applied: AppliedSteering = { groups: new Set(), allNetworks: false };

/** What the last pass applied; nothing until a pass has steered. */
export function appliedSteering(): AppliedSteering {
  return applied;
}

/**
 * Records what a pass steered, out of the targets it tried: per group, each group steered; per
 * network, whether every network was, since a group's devices can be on any of them.
 */
export function recordSteering(tried: readonly Target[], steered: readonly Target[]): void {
  const networks = tried.filter((target) => target.kind === "network");
  applied = {
    groups: new Set(steered.flatMap((target) => (target.kind === "group" ? [target.group.id] : []))),
    allNetworks: networks.length > 0 && steered.filter((target) => target.kind === "network").length === networks.length,
  };
}

/** Whether the setup's content filter needs devices' DNS sent to it; false when it can't tell. */
export function needsSteering(setup: SetupDeclarations): boolean {
  return setup.content_filtering?.dnsSteering === "can_be_steered";
}

/** How the setup steers DNS: per group, per network, or not at all. */
export function steeringGranularity(setup: SetupDeclarations): "group" | "network" | "none" {
  if (!needsSteering(setup) || setup.network_blocking?.dnsSteering !== "can_steer") return "none";
  return setup.network_blocking.perGroupDns ? "group" : "network";
}

/**
 * A group's DNS steering, or undefined when its content filter doesn't answer DNS (the UniFi
 * gateway's own filter sees every lookup that crosses it). A group's own DoH is a manual endpoint.
 */
export function groupDnsSteering(setup: SetupDeclarations, group: { id: string; dohOverrideUrl: string | null }, steering: AppliedSteering = applied): DnsSteering | undefined {
  if (!needsSteering(setup)) return undefined;
  if (group.dohOverrideUrl) return "manual";
  const granularity = steeringGranularity(setup);
  // Steered only once a pass applied it, never because the setup could.
  const done = granularity === "group" ? steering.groups.has(group.id) : granularity === "network" && steering.allNetworks;
  return done ? "steered" : "unknown";
}

/** A group whose DNS FamilyFi can't steer and no one set can't be called protected. */
export function steeredProtection<P extends string>(protection: P, steering: DnsSteering | undefined): P | "unknown" {
  return steering === "unknown" ? "unknown" : protection;
}

/** What Checkup tells the admin when nothing steers DNS to the content filter, or null when nothing's to set. */
export function steeringFinding(
  setup: SetupDeclarations,
  groups: readonly { id: string; name: string; dohOverrideUrl: string | null }[],
  steering: AppliedSteering = applied,
): HealthFinding | null {
  const unsteeredGroups = groups.filter((group) => groupDnsSteering(setup, group, steering) === "unknown");
  const unsteered = unsteeredGroups.map((group) => group.name);
  if (!unsteered.length) return null;
  return {
    code: "dns_not_steered",
    severity: "warning",
    text: "FamilyFi hasn’t sent these groups’ DNS to your content filter, so it can’t tell whether the filter sees them.",
    fix: "Set your network’s DNS server, or each group’s own DNS-over-HTTPS address, to your content filter’s.",
    details: { groups: unsteered, groupIds: unsteeredGroups.map((group) => group.id) },
  };
}

/**
 * Points each target's DNS at the content filter's endpoint for it. Targets are the groups when the
 * network blocker steers per group, otherwise the networks; anything else is left alone.
 */
export async function steerDns(
  setup: SetupDeclarations,
  providers: { network: Pick<NetworkBlockingProvider, "steer">; content: Pick<ContentFilteringProvider, "dnsEndpoint"> },
  targets: readonly Target[],
  reason: Reason,
): Promise<Target[]> {
  const granularity = steeringGranularity(setup);
  const { steer } = providers.network;
  const { dnsEndpoint } = providers.content;
  if (granularity === "none" || !steer || !dnsEndpoint) return [];
  const steered: Target[] = [];
  for (const target of targets) {
    if (target.kind !== granularity) continue;
    const endpoint = await dnsEndpoint.call(providers.content, target);
    // A target the filter has no endpoint for yet is left as it is, never pointed nowhere.
    if (!endpoint) continue;
    await steer.call(providers.network, target, endpoint, reason);
    steered.push(target);
  }
  return steered;
}
