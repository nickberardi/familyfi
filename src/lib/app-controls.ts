import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import type { ConnectionProfile } from "./companion-pairing";
import { isAppControls } from "./pair-device";
import type { Group, PairedPhone } from "./types";
import { watchProvisioning, type WatchEnrollment, type WatchProvisioning } from "./watch";

/**
 * An app's controls: Siri, Shortcuts and the system's own switches run outside the app, where the
 * app's session cannot be shared safely, because two holders of one rotating refresh token end the
 * sign-in. So the app sets up one paired device for them, as it sets up a Watch: client type
 * `app-controls` with the `app:rulesOnly` scope, its own bearer and refresh token, and the app as its parent,
 * so unpairing or revoking the app ends it too. Each app has at most one.
 */

/** Where the app runs, for the names its system calls these by. */
export type AppControlsPlatform = "apple" | "android";

const CONTROLS_NOUN: Record<AppControlsPlatform, string> = { apple: "Siri and Shortcuts", android: "Quick Settings and shortcuts" }; // not shown: stored as the device's name

/** What the household's Pair Device list calls an app's controls, in its platform's own words, within the server's 80 characters. Stored, so it is English in every language. */
export function appControlsName(platform: AppControlsPlatform, deviceName: string | null | undefined): string {
  const name = deviceName?.trim();
  return (name ? `${CONTROLS_NOUN[platform]} on ${name}` : CONTROLS_NOUN[platform]).slice(0, 80); // not shown: stored as the device's name
}

/**
 * Enrolls this app's controls, in one call: the app invites and claims them. `controlsId` is an id
 * the app makes once and keeps; enrolling it again replaces the earlier record.
 */
export function enrollAppControls(request: ApiRequest, controlsId: string, platform: AppControlsPlatform, deviceName?: string | null): Promise<WatchEnrollment> {
  return request<WatchEnrollment>("/api/v1/paired/invites?claim=true", {
    method: "POST",
    body: { clientType: "app-controls", clientId: controlsId.toLowerCase(), displayName: appControlsName(platform, deviceName) },
  });
}

/**
 * What the app stores for its native code: the same shape a Watch is handed, so one native reader
 * serves both (`watchId` holds the controls' id). The manifest is checked first.
 */
export function appControlsProvisioning(
  controlsId: string,
  enrollment: WatchEnrollment,
  profile: Pick<ConnectionProfile, "instanceId" | "publicKeyX">,
): WatchProvisioning {
  return watchProvisioning(controlsId, enrollment, profile);
}

/** This app's controls that still work, from the devices the app may see, or null. */
export async function findAppControls(request: ApiRequest, appDeviceId: string): Promise<PairedPhone | null> {
  const { devices } = await request<{ devices: PairedPhone[] }>("/api/v1/paired/devices?clientType=app-controls&status=active");
  return devices.find((device) => isAppControls(device) && device.parentDeviceId === appDeviceId) ?? null;
}

/** Where the app's controls stand: they are being set up, or they work. */
export type AppControlsState = "settingUp" | "ready";

/** The app's native side of its controls, as far as setting them up goes. */
export type AppControlsBridge = {
  /** The controls' own id, made once, which their sign-in is claimed under. */
  clientId(): Promise<string>;
  isProvisioned(): Promise<boolean>;
  /** Takes `appControlsProvisioning` as JSON. */
  provision(json: string): Promise<void>;
};

/**
 * Sets the app's controls up when they hold no sign-in: claims the sign-in and hands it to the
 * native side. The app calls this after a household read, so controls the household signed out are
 * set up again. A failure throws, and the controls stay `settingUp` until the next try.
 */
export async function setUpAppControls(input: {
  bridge: AppControlsBridge;
  request: ApiRequest;
  profile: Pick<ConnectionProfile, "instanceId" | "publicKeyX">;
  platform: AppControlsPlatform;
  deviceName?: string | null;
}): Promise<void> {
  const { bridge, request, profile, platform, deviceName } = input;
  if (await bridge.isProvisioned()) return;
  const controlsId = await bridge.clientId();
  const enrollment = await enrollAppControls(request, controlsId, platform, deviceName);
  await bridge.provision(JSON.stringify(appControlsProvisioning(controlsId, enrollment, profile)));
}

/** The app's Siri and Shortcuts screen on iPhone and iPad: what the actions are and how to say them. */
export function siriShortcutsCopy({ t }: Words) {
  return {
    title: t("rules.siriTitle"),
    section: t("rules.siriSection"),
    intro: t("rules.siriIntro"),
    phrasesTitle: t("rules.siriPhrases"),
    /**
     * Each action's example, with a group's name where `name` goes. Block says "internet for": Siri
     * hears "Block <name>" as blocking a contact, since a group is often named for a person.
     */
    phrases: (name: string) => [
      t("rules.siriBlock", { name }),
      t("rules.siriPause", { name }),
      t("rules.siriUnblock", { name }),
      t("rules.siriResume", { name }),
      t("rules.siriMoreTime", { name }),
      t("rules.siriIsBlocked", { name }),
    ],
    /** The name in the examples when the household has no group yet. */
    anyGroup: t("rules.siriAnyGroup"),
    open: t("rules.siriOpen"),
    /** The actions are not signed in yet: the app does that once it has read the household. */
    settingUp: t("rules.siriSettingUp"),
  };
}

/** How many shortcuts Android shows when the app's icon is pressed and held. */
export const GROUP_SHORTCUTS_MAX = 4;

/**
 * One group's shortcut on Android: its words, and the app link it opens (the group's Block sheet).
 * Both labels name the action: a launcher draws the short one under the icon and in its long-press
 * list, where a bare group name would read as opening the group.
 */
export type GroupShortcut = { id: string; shortLabel: string; longLabel: string; url: string };

/** A group's shortcut. `scheme` is the app's own link scheme, which differs between its builds. */
export function groupShortcut(group: Pick<Group, "id" | "name">, scheme: string, { t }: Words): GroupShortcut {
  const label = t("rules.shortcutBlock", { name: group.name });
  return { id: `block-${group.id}`, shortLabel: label, longLabel: label, url: `${scheme}://pause/${group.id}` };
}

/** The shortcuts under the app's icon: the first groups, in the household's order. */
export function groupShortcuts(groups: readonly Pick<Group, "id" | "name">[], scheme: string, words: Words): GroupShortcut[] {
  return groups.slice(0, GROUP_SHORTCUTS_MAX).map((group) => groupShortcut(group, scheme, words));
}

/** The app's Home screen shortcuts screen on Android. */
export function homeShortcutsCopy({ t }: Words) {
  return {
    title: t("rules.shortcutsTitle"),
    section: t("rules.shortcutsSection"),
    /** Names `GROUP_SHORTCUTS_MAX` in words; `tests/unit/app-controls.test.ts` keeps the two equal. */
    intro: t("rules.shortcutsIntro"),
    groups: t("rules.groupsLabel"),
    add: t("rules.shortcutsAdd"),
    addFor: (name: string) => t("rules.shortcutsAddFor", { name }),
    /** Android asks the person to confirm, so this only says it was asked. */
    asked: t("rules.shortcutsAsked"),
    unsupported: t("rules.shortcutsUnsupported"),
    noGroups: t("rules.shortcutsNoGroups"),
  };
}
