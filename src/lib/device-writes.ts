import type { HouseholdStore } from "./household-store";
import { markFamilyfiComputerLocally, removeDeviceLocally, renameDeviceLocally } from "./household-state";
import type { Device } from "./types";

/**
 * The Devices list's writes, as every client sends them. Each resolves to the store's payload, or
 * undefined when the write failed (the store reports a failure). Assigning a device is
 * `assignDevice` in `group-writes.ts`.
 */

type Mutate = HouseholdStore["mutate"];

/** Forget a device; it leaves the list at once and comes back unassigned if it rejoins. */
export function deleteDevice(mutate: Mutate, device: Pick<Device, "mac">) {
  return mutate((send) => send(`/api/v1/devices/${encodeURIComponent(device.mac)}`, { method: "DELETE" }), {
    optimistic: (state) => removeDeviceLocally(state, device.mac),
  });
}

/** Name a device in FamilyFi, or with an empty name go back to the one UniFi reports. FamilyFi keeps it; UniFi never hears it. */
export function renameDevice(mutate: Mutate, device: Pick<Device, "mac">, name: string) {
  const trimmed = name.trim();
  return mutate((send) => send(`/api/v1/devices/${encodeURIComponent(device.mac)}`, { method: "PATCH", body: { name: trimmed || null } }), {
    optimistic: (state) => renameDeviceLocally(state, device.mac, trimmed || null),
  });
}

/** Turn quarantine of unassigned devices on or off. */
export function setQuarantineEnforced(mutate: Mutate, enforced: boolean) {
  return mutate((send) => send("/api/v1/settings/household", { method: "PUT", body: { quarantineEnforced: enforced } }));
}

/** Choose the computer FamilyFi runs on, or null when it isn't a device FamilyFi sees. */
export function chooseFamilyfiComputer(mutate: Mutate, mac: string | null) {
  return mutate((send) => send("/api/v1/settings/household", { method: "PUT", body: { familyfiComputer: { mac } } }), {
    optimistic: (state) => markFamilyfiComputerLocally(state, mac),
  });
}

/** Devices' notice that FamilyFi found its computer was read. */
export function dismissFamilyfiNotice(mutate: Mutate) {
  return mutate((send) => send("/api/v1/settings/household", { method: "PUT", body: { familyfiComputer: { noticeSeen: true } } }));
}
