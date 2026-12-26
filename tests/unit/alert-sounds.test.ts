import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { PlainKey } from "@/i18n/words";
import { alertSoundCopy } from "@/lib/alert-copy";
import { ALERT_KINDS, ME_ALERT_KINDS } from "@/lib/alert-kinds";
import { ALERT_SOUND_FILES, ALERT_SOUND_SETTING, alertSound } from "@/lib/alert-sounds";

const root = path.resolve(__dirname, "../..");
const alerts = path.join(root, "native/familyfi-alerts");
const read = (file: string) => readFileSync(path.join(alerts, file), "utf8");
const names = Object.values(ALERT_SOUND_FILES);

describe("alert sounds", () => {
  it("sounds a child's ask on a parent's phone", () => {
    expect(alertSound("ask.new", {})).toBe("ask");
  });

  it("sounds a yes happily and a no softly, and nothing for an answer it can't read", () => {
    expect(alertSound("ask.answered", { a: "yes" })).toBe("yes");
    expect(alertSound("ask.answered", { a: "no" })).toBe("no");
    expect(alertSound("ask.answered", {})).toBeNull();
    expect(alertSound("ask.answered", { a: "pause" })).toBeNull();
  });

  it("leaves every other kind as it was", () => {
    for (const kind of ALERT_KINDS.filter((k) => k !== "ask.new" && k !== "ask.answered")) expect(alertSound(kind, {})).toBeNull();
    expect(alertSound("not.a.kind", {})).toBeNull();
  });

  it("ships each sound short, as CAF for iOS and WAV for Android", () => {
    for (const name of names) {
      const caf = readFileSync(path.join(alerts, "sounds", `${name}.caf`));
      expect(caf.subarray(0, 4).toString("latin1")).toBe("caff");
      const wav = readFileSync(path.join(alerts, "android/src/main/res/raw", `${name}.wav`));
      expect(wav.subarray(0, 4).toString("latin1")).toBe("RIFF");
      const byteRate = wav.readUInt32LE(28);
      const dataAt = wav.indexOf("data", 12, "latin1");
      expect(wav.readUInt32LE(dataAt + 4) / byteRate).toBeLessThan(2);
    }
  });

  it("words the switches as the mocks do", () => {
    const copy = alertSoundCopy(ENGLISH);
    expect([copy.section, copy.askSwitch, copy.meTitle, copy.answerSwitch, copy.on, copy.off]).toEqual(["Sound", "Play a sound for asks", "Alerts", "Play a sound for answers", "On", "Off"]);
    expect(copy.askNote).toBe("A short sound plays when your child asks for more time. On silent, the alert still shows, without the sound.");
    expect(copy.answerNote).toBe("A happy sound for a yes, and a soft one for a no. On silent, the alert still shows, without the sound.");
    expect(copy.meIntro("this iPhone")).toBe("Get an alert on this iPhone when a parent answers your ask.");
    expect(copy.meSwitch("this iPhone")).toBe("Alerts on this iPhone");
  });

  it("is picked the same way by the iOS extension", () => {
    const swift = read("apple-extension/AlertSound.swift");
    for (const name of [...names, ALERT_SOUND_SETTING]) expect(swift).toContain(`"${name}"`);
    expect(swift).toMatch(/"ask\.new"/);
    expect(swift).toMatch(/"ask\.answered"/);
    expect(swift).not.toMatch(/default:\s*return "/);
    // A no never plays the happy sound.
    expect(swift).toMatch(/case "yes": return "familyfi_me_yes"/);
    expect(swift).toMatch(/case "no": return "familyfi_me_no"/);
    // iOS finds a notification's sound in the App Group's Library/Sounds, not in the extension's own
    // bundle: the extension puts its file there before naming it.
    expect(swift).toContain("containerURL(forSecurityApplicationGroupIdentifier:");
    expect(swift).toContain('"Library/Sounds"');
    const iosModule = read("ios/FamilyfiAlertsModule.swift");
    expect(iosModule).toContain(".providesAppNotificationSettings");
    expect(iosModule).toMatch(/AsyncFunction\("soundOn"\)/);
    expect(iosModule).toMatch(/AsyncFunction\("setSoundOn"\)/);
    // The module is in the app, which doesn't link the extension's files: it names the same setting itself.
    expect(iosModule).toContain(`"${ALERT_SOUND_SETTING}"`);
  });

  it("is picked the same way on Android, on channels of its own, with a way in from Android's settings", () => {
    const dir = "android/src/main/java/expo/modules/familyfialerts";
    const kotlin = ["AlertOpener.kt", "AlertMessagingService.kt", "FamilyfiAlertsModule.kt", "AlertSettingsActivity.kt"].map((f) => read(`${dir}/${f}`)).join("\n");
    for (const name of [...names, ALERT_SOUND_SETTING]) expect(kotlin).toContain(`"${name}"`);
    for (const channel of ["alerts", "asks", "asks-quiet", "answers-yes", "answers-no", "answers-quiet"]) expect(kotlin).toContain(`"${channel}"`);
    // A no never plays the happy sound, on the alert or its channel.
    expect(kotlin).toMatch(/"yes" -> "familyfi_me_yes"/);
    expect(kotlin).toMatch(/"no" -> "familyfi_me_no"/);
    expect(kotlin).toMatch(/"answers-yes" -> "familyfi_me_yes"/);
    expect(kotlin).toMatch(/"answers-no" -> "familyfi_me_no"/);
    expect(kotlin).toMatch(/sound == "familyfi_me_yes" -> "answers-yes"/);
    // The old channel stays as it was: its words, and no sound of FamilyFi's set on it.
    expect(kotlin).toContain('const val CHANNEL = "alerts"');
    expect(kotlin).toContain('else -> if (me) "alerts.meTitle" to "alerts.channelAlertsMeNote" else "alerts.settingsTitle" to "alerts.channelAlertsNote"');
    expect([ENGLISH.t("alerts.meTitle"), ENGLISH.t("alerts.channelAlertsMeNote")]).toEqual(["Alerts", "When a parent answers your ask for more time."]);
    expect([ENGLISH.t("alerts.settingsTitle"), ENGLISH.t("alerts.channelAlertsNote")]).toEqual(["Alerts", "New devices waiting in Unassigned, and when FamilyFi can't reach your gateway."]);
    expect(kotlin).toContain('id.endsWith("-quiet") -> setSound(null, null)');
    // With the switch off, an ask or an answer goes to a quiet channel.
    expect(kotlin).toContain('!soundOn -> if (ask) "asks-quiet" else "answers-quiet"');
    // An answer the phone can't read plays nothing: never the default sound of the old channel.
    expect(kotlin).toContain('if (alert?.kind == "ask.answered") "answers-quiet" else CHANNEL');
    // Android's settings show the channels in the shared words.
    for (const [id, words] of Object.entries(alertSoundCopy(ENGLISH).androidChannels)) {
      const [, name, description] = new RegExp(`"${id}" -> "(alerts\\.\\w+)" to "(alerts\\.\\w+)"`).exec(kotlin)!;
      expect([name, description].map((key) => ENGLISH.t(key as PlainKey))).toEqual([words.name, words.description]);
    }
    expect(kotlin).toContain("more/alerts");
    expect(kotlin).toContain("about/alerts");
    const manifest = read("android/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.intent.category.NOTIFICATION_PREFERENCES");
    expect(manifest).toContain("AlertSettingsActivity");
  });

  it("opens FamilyFi Me's kinds on Android, and drops a routine change without a notification", () => {
    const dir = "android/src/main/java/expo/modules/familyfialerts";
    const opener = read(`${dir}/AlertOpener.kt`);
    const service = read(`${dir}/AlertMessagingService.kt`);
    expect(opener).toContain(`val ME_KINDS = setOf(${ME_ALERT_KINDS.map((kind) => `"${kind}"`).join(", ")})`);
    // Android has no Screen Time: a routine change posts nothing, never the fallback line.
    expect(opener).toContain('val SILENT_KINDS = setOf("routine.changed")');
    expect(opener).toContain('if (kind in SILENT_KINDS) return Opened(id, kind, "", "", "/", silent = true)');
    const received = service.slice(service.indexOf("override fun onMessageReceived"), service.indexOf("override fun onNewToken"));
    expect(received.indexOf("if (alert?.silent == true) return")).toBeGreaterThan(-1);
    expect(received.indexOf("if (alert?.silent == true) return")).toBeLessThan(received.indexOf("post(this, alert)"));
  });
});
