/**
 * Whether a provider can hold an entry's target, by its declaration (issue 618). A target the
 * provider can't hold is refused with a reason, never widened: a group never becomes the networks
 * its devices are on, and a device never becomes its group.
 */

import type { NetworkBlockingDeclaration, Target } from "../plugins/interface";

export type TargetDeclaration = Pick<NetworkBlockingDeclaration, "targets" | "deviceIdentity">;

export type ResolvedTarget = { ok: true; target: Target } | { ok: false; text: string };

export function resolveTarget(target: Target, declaration: TargetDeclaration): ResolvedTarget {
  if (!declaration.targets.includes(target.kind)) {
    const text =
      target.kind === "group"
        ? "This service can't tell one group's devices from another's, so it can't hold a rule for one group."
        : target.kind === "device"
          ? "This service can't hold a rule for one device."
          : target.kind === "network"
            ? "This service can't hold a rule for a whole network."
            : "This service can't hold a rule for the whole household.";
    return { ok: false, text };
  }
  if (target.kind === "device") {
    const { mac, ip } = target.device;
    const known = (mac && declaration.deviceIdentity.includes("mac")) || (ip && declaration.deviceIdentity.includes("ip"));
    if (!known) return { ok: false, text: "This service can't identify this device: it knows devices by an address FamilyFi doesn't have for it." };
  }
  return { ok: true, target };
}
