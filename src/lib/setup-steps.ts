import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { privateAddressDevices, protectionTitle, recommendedRules } from "./checkup";
import { pairConnectLink } from "./pair-device";
import { unassignedBadgeCount } from "./device-list";
import type { Rule } from "./rules";
import type { Account, Device, Group } from "./types";

import { SETUP_STEP_IDS, type HouseholdSetup, type SetupStepId, type SetupStepState } from "./setup-step-ids";

export { SETUP_STEP_IDS, type HouseholdSetup, type SetupStep, type SetupStepId, type SetupStepState } from "./setup-step-ids";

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
export function setupCopy({ t }: Words) {
  return {
    title: t("setup.stepsTitle"),
    sub: t("setup.stepsSub"),
    card: t("setup.stepsCard"),
    count: (done: number, total: number) => t("setup.stepsCount", { done, total }),
    intro: t("setup.stepsIntro"),
    skip: t("setup.stepsSkip"),
    /** The skip button's name to a screen reader: which step it skips. */
    skipNamed: (step: string) => t("setup.stepsSkipNamed", { step }),
    skipped: t("setup.stepsSkipped"),
    /** The fold's line: the steps done, then any skipped. */
    doneCount: (done: number, skipped: number) =>
      [done ? t("setup.stepsDoneCount", { count: done }) : "", skipped ? t("setup.stepsSkippedCount", { count: skipped }) : ""].filter(Boolean).join(", "),
    allDone: { title: t("setup.stepsAllDone"), body: t("setup.stepsAllDoneBody"), action: t("setup.stepsOpenFamily") },
  } as const;
}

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
  words: Words,
): SetupStepView {
  const { t } = words;
  if (id === "timezone") {
    const zone = input.household.consoleTimezone ?? input.household.timezone;
    return {
      icon: "globe-simple",
      title: t("setup.timezoneTitle"),
      body: t("setup.timezoneBody", { console: zone, household: input.household.timezone }),
      done: t("setup.timezoneDone"),
      action: { label: t("setup.timezoneAction", { zone }), save: { timezone: zone } },
    };
  }
  if (id === "devices") {
    const count = unassignedBadgeCount(input.devices);
    return {
      icon: "device-mobile",
      title: t("setup.devicesTitle"),
      body: count > 0 ? t("setup.devicesBody", { count }) : t("setup.devicesBodyNone"),
      done: t("setup.devicesDone"),
      action: { label: t("setup.devicesAction"), href: "/devices?filter=loose" },
    };
  }
  if (id === "privateAddresses") {
    const count = familyPrivateDevices(input.devices, input.groups).length;
    return {
      icon: "wifi-high",
      title: t("setup.privateTitle"),
      body: count > 0 ? t("setup.privateBody", { count }) : t("setup.privateBodyNone"),
      done: t("setup.privateDone"),
      action: { label: t("setup.privateAction"), href: "/devices?private=1" },
    };
  }
  if (id === "protection") {
    // Built-in rules' ids are their kinds (src/lib/rules.ts), so each is named as Checkup names it.
    const off = recommendedRules(input.rules as Rule[])
      .filter((rule) => !rule.enabled)
      .map((rule) => protectionTitle({ builtIn: rule.id as Rule["builtIn"] }, words));
    return {
      icon: "shield-check",
      title: t("setup.protectionTitle"),
      body: off.length ? t("setup.protectionBody", { count: off.length, rules: listText(off, words) }) : t("setup.protectionBodyNone"),
      done: t("setup.protectionDone"),
      action: { label: t("setup.protectionAction"), href: "/checkup" },
    };
  }
  if (id === "logins") {
    return {
      icon: "user-plus",
      title: t("setup.loginsTitle"),
      body: t("setup.loginsBody"),
      done: t("setup.loginsDone"),
      action: { label: t("setup.loginsAction"), href: "/settings" },
    };
  }
  return {
    icon: "qr-code",
    title: t("setup.phoneTitle"),
    body: t("setup.phoneBody"),
    done: t("setup.phoneDone"),
    action: { label: t("setup.phoneAction"), href: pairConnectLink("device") },
  };
}

/**
 * Setup as a client shows it, from its household store: each step the server listed, done at once
 * where the client's own data says so, with its words. Empty while there is nothing to set up.
 */
export function setupRows(input: Omit<SetupInputs, "appPaired"> & { setup: HouseholdSetup | undefined }, words: Words): { id: SetupStepId; state: SetupStepState; view: SetupStepView }[] {
  return setupStepsNow(input.setup, liveSetupDone(input)).map((step) => ({ ...step, view: setupStepView(step.id, input, words) }));
}
