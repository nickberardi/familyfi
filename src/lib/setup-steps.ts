import { privateAddressDevices, protectionTitle, recommendedRules } from "./checkup";
import { pairConnectLink } from "./pair-device";
import { unassignedBadgeCount } from "./device-list";
import type { Rule } from "./rules";
import type { Account, Device, Group } from "./types";

/**
 * The steps that finish setting a household up, in the order Setup lists them. Each has a lasting
 * id: a step once done or skipped is recorded by it and stays so, and a step a later release adds
 * brings Setup back with only that step.
 */
export const SETUP_STEP_IDS = ["timezone", "devices", "privateAddresses", "protection", "logins", "phone"] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** A step as the household records it: still to do, done, or skipped. */
export type SetupStepState = "todo" | "done" | "skipped";
export type SetupStep = { id: string; state: SetupStepState };
/** The household's Setup, as `GET /settings/household` serves it to a browser and the full app. */
export type HouseholdSetup = { steps: SetupStep[] };

/** The steps a household may skip. Without the time zone and devices in groups, rules don't work as set. */
export const SKIPPABLE_SETUP_STEPS: readonly SetupStepId[] = ["privateAddresses", "protection", "logins", "phone"];

export function isSetupStepId(id: string): id is SetupStepId {
  return (SETUP_STEP_IDS as readonly string[]).includes(id);
}

export type SetupInputs = {
  household: { timezone: string; consoleTimezone?: string | null };
  devices: (Pick<Device, "mac" | "groupId" | "assignment" | "inScope" | "runsFamilyFi"> & { connectionType: string | null })[];
  groups: Pick<Group, "id" | "kind">[];
  rules: Pick<Rule, "id" | "enabled">[];
  accounts: { kind: Account["kind"] | (string & {}); isAdmin: boolean }[];
  /** Whether a FamilyFi app is paired; only the server knows, so a client leaves it out. */
  appPaired?: boolean;
};

/** The devices in a family member's group whose Wi-Fi address is a private one. */
export function familyPrivateDevices<T extends Pick<Device, "mac" | "groupId" | "runsFamilyFi"> & { connectionType: string | null }>(
  devices: T[],
  groups: Pick<Group, "id" | "kind">[],
): T[] {
  const family = new Set(groups.filter((group) => group.kind === "family").map((group) => group.id));
  return privateAddressDevices(devices.filter((device) => device.groupId !== null && family.has(device.groupId) && !device.runsFamilyFi));
}

/** Whether any device is in a family member's group. */
function inFamily(devices: Pick<Device, "groupId">[], groups: Pick<Group, "id" | "kind">[]): boolean {
  const family = new Set(groups.filter((group) => group.kind === "family").map((group) => group.id));
  return devices.some((device) => device.groupId !== null && family.has(device.groupId));
}

/**
 * Whether each step is done now, from what FamilyFi knows: true, false, or null where it can't tell
 * yet (the console's time zone unread, or a paired app on a client, which can't see them). A step
 * that can't be told yet is left off the list until it can.
 */
export function liveSetupDone(input: SetupInputs): Record<SetupStepId, boolean | null> {
  const consoleZone = input.household.consoleTimezone;
  const inScope = input.devices.filter((device) => device.inScope && !device.runsFamilyFi);
  // A household no device is in a group yet hasn't put its devices anywhere, even before sync finds one.
  const anyAssigned = inScope.some((device) => device.assignment === "assigned");
  const devices = anyAssigned && unassignedBadgeCount(input.devices) === 0;
  const protection = recommendedRules(input.rules as Rule[]);
  return {
    timezone: consoleZone ? input.household.timezone === consoleZone : null,
    devices,
    // Only once a family member has a device in their group: before then there is none to check. A
    // guest's phone waiting in Unassigned doesn't hold it back.
    privateAddresses: inFamily(inScope, input.groups) && familyPrivateDevices(input.devices, input.groups).length === 0,
    protection: protection.length > 0 && protection.every((rule) => rule.enabled),
    logins: input.accounts.some((account) => account.kind === "personal" && account.isAdmin),
    phone: input.appPaired ?? null,
  };
}

/**
 * The household's steps as a client shows them: the recorded ones, with a step done now on the
 * client's own data shown done at once, before the server next records it. Steps this client doesn't
 * know (from a newer server) are left out.
 */
export function setupStepsNow(setup: HouseholdSetup | undefined, live: Record<SetupStepId, boolean | null>): { id: SetupStepId; state: SetupStepState }[] {
  return (setup?.steps ?? [])
    .filter((step): step is { id: SetupStepId; state: SetupStepState } => isSetupStepId(step.id))
    .map((step) => ({ id: step.id, state: step.state === "todo" && live[step.id] === true ? "done" : step.state }));
}

/** How many steps are left; Setup shows while any is. */
export function setupStepsLeft(steps: { state: SetupStepState }[]): number {
  return steps.filter((step) => step.state === "todo").length;
}

/** The Setup page's words. */
export const SETUP_COPY = {
  title: "Setup",
  sub: "What’s left to set up",
  card: "Next steps",
  count: (done: number, of: number) => `${done} of ${of} done`,
  intro: "Setup goes away once each step is done or skipped.",
  skip: "Skip",
  skipped: "Skipped",
  /** The fold's line: the steps done, then any skipped. */
  doneCount: (done: number, skipped: number) => [done ? `${done} done` : "", skipped ? `${skipped} skipped` : ""].filter(Boolean).join(", "),
  allDone: { title: "Setup is done", body: "FamilyFi opens on Family from now on.", action: "Open Family" },
} as const;

/** What a step reads and where its action goes, from the client's own data. */
export type SetupStepView = {
  icon: "globe-simple" | "device-mobile" | "wifi-high" | "shield-check" | "user-plus" | "qr-code";
  title: string;
  body: string;
  /** The line it reads once done. */
  done: string;
  /** Where its action goes; the time zone saves in place instead. */
  action: { label: string; href: string } | { label: string; save: { timezone: string } };
};

export function setupStepView(
  id: SetupStepId,
  input: Pick<SetupInputs, "household" | "devices" | "groups" | "rules">,
): SetupStepView {
  if (id === "timezone") {
    const zone = input.household.consoleTimezone ?? input.household.timezone;
    return {
      icon: "globe-simple",
      title: "Use your gateway’s time zone",
      body: `Your UniFi console is on ${zone} and FamilyFi is on ${input.household.timezone}, so rules start at the wrong time.`,
      done: "Time zone matches your gateway",
      action: { label: `Use ${zone}`, save: { timezone: zone } },
    };
  }
  if (id === "devices") {
    const count = unassignedBadgeCount(input.devices);
    return {
      icon: "device-mobile",
      title: "Put devices in groups",
      body:
        count > 0
          ? `${count === 1 ? "1 device isn’t" : `${count} devices aren’t`} in a group yet. Your family’s rules don’t reach ${count === 1 ? "it" : "them"} until ${count === 1 ? "it is" : "they are"}.`
          : "Your family’s rules reach a device once it’s in a group.",
      done: "Every device is in a group",
      action: { label: "Assign devices", href: "/devices?filter=loose" },
    };
  }
  if (id === "privateAddresses") {
    const count = familyPrivateDevices(input.devices, input.groups).length;
    return {
      icon: "wifi-high",
      title: "Turn off private Wi-Fi addresses",
      body:
        count > 0
          ? `${count === 1 ? "1 device in your family’s groups uses one" : `${count} devices in your family’s groups use one`}. When the address changes, the device loses its rules.`
          : "A phone with a private address can lose its rules when the address changes.",
      done: "No private Wi-Fi addresses in your family’s groups",
      action: { label: "Show on Devices", href: "/devices?private=1" },
    };
  }
  if (id === "protection") {
    // Built-in rules' ids are their kinds (src/lib/rules.ts), so each is named as Checkup names it.
    const off = recommendedRules(input.rules as Rule[])
      .filter((rule) => !rule.enabled)
      .map((rule) => protectionTitle({ builtIn: rule.id as Rule["builtIn"] }));
    const list = off.length > 1 ? `${off.slice(0, -1).join(", ")} and ${off[off.length - 1]}` : (off[0] ?? "");
    return {
      icon: "shield-check",
      title: "Turn on recommended protection",
      body: off.length
        ? `${list} ${off.length === 1 ? "is" : "are"} off. Checkup turns ${off.length === 1 ? "it" : "them"} on.`
        : "Checkup turns on the protection FamilyFi recommends.",
      done: "Recommended protection is on",
      action: { label: "Open Checkup", href: "/checkup" },
    };
  }
  if (id === "logins") {
    return {
      icon: "user-plus",
      title: "Add your own login",
      body: "Sign in as yourself instead of with the recovery admin.",
      done: "You have your own login",
      action: { label: "Open Settings", href: "/settings" },
    };
  }
  return {
    icon: "qr-code",
    title: "Pair the FamilyFi app",
    body: "Block and unblock from your phone, tablet or Mac, and get alerts when you want them.",
    done: "The FamilyFi app is paired",
    action: { label: "Pair a device", href: pairConnectLink("device") },
  };
}

/**
 * Setup as a client shows it, from its household store: each step the server listed, done at once
 * where the client's own data says so, with its words. Empty while there is nothing to set up.
 */
export function setupRows(input: Omit<SetupInputs, "appPaired"> & { setup: HouseholdSetup | undefined }): { id: SetupStepId; state: SetupStepState; view: SetupStepView }[] {
  return setupStepsNow(input.setup, liveSetupDone(input)).map((step) => ({ ...step, view: setupStepView(step.id, input) }));
}
