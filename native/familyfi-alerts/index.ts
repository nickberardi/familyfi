/**
 * Alerts from the household's server (familyfi issue 263): this device's push token and the key each
 * alert is locked with. The key is made here and sent only to the household's own server; the iOS
 * alerts extension of each app (its notification service target, which links
 * apple-extension/AlertEnvelope.swift, AlertText.swift and AlertSound.swift) and the Android messaging service open each alert
 * with it and write its words. Each app signs the device up through familyfi's
 * `registerAlerts`.
 */
import { requireOptionalNativeModule } from "expo";

export type AlertPermission = "granted" | "denied" | "undetermined";

type NativeAlerts = {
  /** Whether this build can get alerts: always on Apple devices; on Android, only with Firebase. */
  available: boolean;
  /** `development` for the development app, which Apple's sandbox serves. */
  channel: "release" | "development";
  /** Whether the app may show notifications, without asking. */
  permission(): Promise<AlertPermission>;
  /**
   * The push token Apple or Google gave this app, or null when notifications are off. On iOS it asks
   * for the permission the first time; on Android the app asks first.
   */
  token(): Promise<string | null>;
  /** This device's alert key, 32 bytes in base64, made the first time. */
  key(): Promise<string>;
  /** Whether this device has a key: it turned alerts on and has not turned them off. */
  hasKey(): Promise<boolean>;
  /** Forgets the key, so nothing still on its way can be opened. */
  forget(): Promise<void>;
  /** Whether an ask (FamilyFi) or an answer (FamilyFi Me) plays its sound here: on until turned off. */
  soundOn(): Promise<boolean>;
  /** Turns that sound on or off on this device; the next alert follows it. */
  setSoundOn(on: boolean): Promise<void>;
};

export const alerts = requireOptionalNativeModule<NativeAlerts>("FamilyfiAlerts");
