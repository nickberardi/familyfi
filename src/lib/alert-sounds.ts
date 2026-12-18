import type { AlertKind } from "./alert-kinds";

/**
 * The sounds of the two alerts a person waits on: a child's ask on a parent's phone, urgent without
 * grating, and on the child's phone a parent's answer, happy for a yes and soft for a no. The phone
 * picks the sound after it opens the alert (the iOS extension, apple-extension/AlertSound.swift, and
 * the Android service, AlertOpener.kt), so the push relay, Apple and Google never learn the kind.
 * Every other kind keeps the phone's default. The files are native/familyfi-alerts/sounds/<name>.caf
 * for iOS and android/src/main/res/raw/<name>.wav, made by scripts/alert-sounds.py.
 */
export type AlertSound = "ask" | "yes" | "no";

/** Each sound's file name, without its extension (Android resource names: lowercase and underscores). */
export const ALERT_SOUND_FILES: Record<AlertSound, string> = { ask: "familyfi_ask", yes: "familyfi_me_yes", no: "familyfi_me_no" };

/** Where each phone keeps its sound switch: App Group UserDefaults on iOS, SharedPreferences `familyfi-alerts` on Android. Missing means on. */
export const ALERT_SOUND_SETTING = "alertSound";

/** The sound an alert plays, or null for the phone's default: never the happy sound for an answer it can't read. */
export function alertSound(kind: AlertKind | string, data: Record<string, unknown>): AlertSound | null {
  if (kind === "ask.new") return "ask";
  if (kind === "ask.answered") return data.a === "yes" ? "yes" : data.a === "no" ? "no" : null;
  return null;
}
