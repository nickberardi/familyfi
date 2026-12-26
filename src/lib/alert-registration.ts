import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { ALERT_FORMAT, APP_ALERT_KINDS, isAlertKind, type AlertKind } from "./alert-kinds";
import { compareSemver, parseSemver } from "./semver";

/**
 * How the FamilyFi app signs up for alerts on its own server, and what its Alerts screen says. The
 * app makes a random 32-byte key and keeps it where only it and its notification extension can read
 * it; it sends the key, with the push token Apple or Google gave it, only to its own server, which
 * locks each alert with it (src/server/alerts/payload.ts). Only an app's own paired device (an
 * `app:full` sign-in, its own id) may call these.
 */

/** The first contract with alerts. An older server has none of these routes. */
export const ALERTS_MIN_API = "1.4.0";

/** Whether a server, by the `apiVersion` its `/health` reports, can send alerts. */
export function supportsAlerts(apiVersion: string | null | undefined): boolean {
  const server = parseSemver(apiVersion ?? "");
  return Boolean(server) && compareSemver(server!, parseSemver(ALERTS_MIN_API)!) >= 0;
}

export type AlertPlatform = "ios" | "android";
/** `development` for a build that gets its push token from Apple's sandbox. */
export type AlertChannel = "release" | "development";

/** Each kind on or off for this device. */
export type AlertChoices = { kinds: Record<string, boolean> };
/** How the push and alerts routes answer: the device's choices under `alerts`. */
export type AlertChoicesResponse = { alerts: AlertChoices };

export type AlertRegistration = {
  platform: AlertPlatform;
  channel: AlertChannel;
  /** Apple's device token, in hex, or the Firebase registration token. */
  token: string;
  /** The device's key, 32 bytes in base64. */
  key: string;
};

const path = (deviceId: string, leaf: "push" | "alerts") => `/api/v1/paired/devices/${encodeURIComponent(deviceId)}/${leaf}`;

/**
 * Signs this app up, or replaces its token or key; the kinds it can show are the ones this build
 * knows, the FamilyFi app's unless FamilyFi Me names its own (`ME_ALERT_KINDS`). Choices it made
 * before are kept.
 */
export async function registerAlerts(
  request: ApiRequest,
  deviceId: string,
  registration: AlertRegistration,
  kinds: readonly AlertKind[] = APP_ALERT_KINDS,
): Promise<AlertChoices> {
  const answer = await request<AlertChoicesResponse>(path(deviceId, "push"), {
    method: "PUT",
    body: { ...registration, format: ALERT_FORMAT, kinds: [...kinds] },
  });
  return answer.alerts;
}

/** Forgets this app's token and key: its server sends it nothing more. */
export function unregisterAlerts(request: ApiRequest, deviceId: string): Promise<void> {
  return request<void>(path(deviceId, "push"), { method: "DELETE" });
}

export async function readAlertChoices(request: ApiRequest, deviceId: string): Promise<AlertChoices> {
  return (await request<AlertChoicesResponse>(path(deviceId, "alerts"))).alerts;
}

/** Turns one kind on or off for this app, leaving the rest. */
export async function setAlertChoice(request: ApiRequest, deviceId: string, kind: AlertKind, on: boolean): Promise<AlertChoices> {
  return (await request<AlertChoicesResponse>(path(deviceId, "alerts"), { method: "PUT", body: { kinds: { [kind]: on } } })).alerts;
}

/**
 * The kinds an Alerts screen lists, in this build's order, each with whether it is on. A kind the
 * server does not answer for reads as on, as the server starts every kind.
 */
export function alertChoiceRows(choices: AlertChoices | null): { kind: AlertKind; on: boolean }[] {
  return APP_ALERT_KINDS.map((kind) => ({ kind, on: choices?.kinds[kind] !== false }));
}

/**
 * Where a tapped alert opens in the app: new devices in Unassigned, gateway trouble on Sync, a
 * child's ask on that child's group or on the shared Thing it is about, where the parent answers it,
 * a changed rule or a Checkup problem on Checkup, and FamilyFi's updates on Update.
 */
export function alertDestination(kind: string, data: Record<string, unknown> = {}): string {
  if (!isAlertKind(kind)) return "/";
  // A child's ask on a shared Thing opens that Thing, where the parent answers it.
  if (kind === "ask.new" && typeof data.t === "string" && data.t) return typeof data.g === "string" && data.g ? `/things/${encodeURIComponent(data.g)}` : "/things";
  // A child's ask, or news of a child's phone, opens that family member, whose page lists their phones.
  if (kind === "ask.new" || kind === "me.protection" || kind === "me.quiet" || kind === "me.routine") return typeof data.g === "string" && data.g ? `/family/${encodeURIComponent(data.g)}` : "/family";
  // An answer opens FamilyFi Me on its day, where the child sees until when, as does a changed routine.
  if (kind === "ask.answered" || kind === "routine.changed") return "/";
  if (kind === "gateway.changed" || kind === "checkup.problem") return "/checkup";
  if (kind === "update.ready" || kind === "update.installed") return "/update";
  return kind === "device.new" ? "/devices?filter=loose" : "/sync";
}

/** The app's Alerts screen. */
export function alertsScreenCopy({ t }: Words) {
  return {
    title: t("connect.alerts"),
    intro: t("connect.alertsIntro"),
    /** The one switch for this device's alerts; turning it on asks to send notifications. */
    deviceSwitch: t("connect.alertsSwitch"),
    /** The system's notification permission was refused. */
    blocked: t("connect.alertsBlocked"),
    openSettings: t("connect.openSettings"),
    /** The household's switch (the Alerts card in FamilyFi's Settings, Household tab) is off. */
    householdOff: t("connect.alertsHouseholdOff"),
    /** Names its place, beside the system settings action ("Open Settings") the blocked notice may show. */
    householdSettings: t("connect.alertsHouseholdSettings"),
    /** The server is older than 1.4.0. */
    unsupported: t("connect.alertsUnsupported"),
    kindsTitle: t("connect.alertsKinds"),
    failed: t("connect.alertsFailed"),
    /** This device's alerts could not be read from the server. */
    unreadable: t("connect.alertsUnreadable"),
    tryAgain: t("connect.tryAgain"),
  } as const;
}
