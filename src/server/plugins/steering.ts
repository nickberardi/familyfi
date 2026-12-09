/**
 * DNS steering (issue 618, section 5), from what the providers declare rather than UniFi code paths.
 * A content filter that answers DNS (`dnsSteering: "can_be_steered"`) sees a device only when the
 * device's DNS goes to its endpoint (`dnsEndpoint(target)`); a network blocker that `can_steer` points
 * DNS there (`steer(target, endpoint)`). Per group only when the network blocker declares
 * `perGroupDns`, otherwise per network; a group rule that would need it is refused by the declared
 * limits (`plugins/limits.ts`). UniFi declares `perGroupDns: false`: its DNS settings are per network,
 * and FamilyFi does not run its own DHCP (issue 620, U1). Nothing implements steering yet.
 */

import type { Reason } from "../filters/plugin";
import type { ContentFilteringProvider, HealthFinding, NetworkBlockingProvider, Target } from "./interface";
import type { SetupDeclarations } from "./limits";

/** How a group's DNS reaches the content filter: FamilyFi steers it, the admin set it (a group's own DoH), or neither is known. */
export type DnsSteering = "steered" | "manual" | "unknown";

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
export function groupDnsSteering(setup: SetupDeclarations, group: { dohOverrideUrl: string | null }): DnsSteering | undefined {
  if (!needsSteering(setup)) return undefined;
  if (group.dohOverrideUrl) return "manual";
  return steeringGranularity(setup) === "none" ? "unknown" : "steered";
}

/** A group whose DNS FamilyFi can't steer and no one set can't be called protected. */
export function steeredProtection<P extends string>(protection: P, steering: DnsSteering | undefined): P | "unknown" {
  return steering === "unknown" ? "unknown" : protection;
}

/** What Checkup tells the admin when nothing steers DNS to the content filter, or null when nothing's to set. */
export function steeringFinding(setup: SetupDeclarations, groups: readonly { name: string; dohOverrideUrl: string | null }[]): HealthFinding | null {
  const unsteered = groups.filter((group) => groupDnsSteering(setup, group) === "unknown").map((group) => group.name);
  if (!unsteered.length) return null;
  return {
    code: "dns_not_steered",
    severity: "warning",
    text: "Nothing in your setup can send devices’ DNS to your content filter, so FamilyFi can’t tell whether it sees them.",
    fix: "Set your network’s DNS server, or each group’s own DNS-over-HTTPS address, to your content filter’s.",
    details: { groups: unsteered },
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
    await steer.call(providers.network, target, await dnsEndpoint.call(providers.content, target), reason);
    steered.push(target);
  }
  return steered;
}
