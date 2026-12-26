import type { Words } from "@/i18n/words";
import type { AskAnsweredData, AskData, CheckupProblemData, GatewayChangedData, MePhoneData, NewDeviceData, UpdateData } from "./alert-kinds";
import { minutesText } from "./lengths";

/**
 * The words of phone alerts and of the Alerts card. A push carries only codes (src/lib/alert-kinds.ts);
 * the phone writes the sentence from them, so the apps restate `alertText` in Swift and Kotlin and
 * familyfi-mobile checks the copies against this file. Plain words for parents (Unassigned, never
 * quarantined), and for children and teens in FamilyFi Me's one kind, `ask.answered`.
 */

export type AlertText = { title: string; body: string };

export { minutesText };

/** The line iOS shows when it cannot decrypt an alert (the relay sends only the code `A0` for it). */
export function alertFallbackText({ t }: Words): string {
  return t("alerts.fallback");
}

/** FamilyFi Me's line for the same: a child has nothing to look after. */
export function meAlertFallbackText({ t }: Words): string {
  return t("alerts.fallbackMe");
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1;
}

/** "Emma asked to unblock TV for 2 hours", "Emma asked to be unpaused": `thing` is a shared Thing's name, null for the child's own internet. */
export function askedToUnblock(name: string | null, thing: string | null, length: string | null, { t }: Words): string {
  if (thing) {
    if (name) return length ? t("alerts.askUnblockFor", { name, thing, length }) : t("alerts.askUnblock", { name, thing });
    return length ? t("alerts.askUnblockUnnamedFor", { thing, length }) : t("alerts.askUnblockUnnamed", { thing });
  }
  if (name) return length ? t("alerts.askUnpauseFor", { name, length }) : t("alerts.askUnpause", { name });
  return length ? t("alerts.askUnpauseUnnamedFor", { length }) : t("alerts.askUnpauseUnnamed");
}

/** "Emma asked for more time on TV". */
export function askedForMoreOn(name: string | null, thing: string, { t }: Words): string {
  return name ? t("alerts.askMoreOn", { name, thing }) : t("alerts.askMoreUnnamedOn", { thing });
}

/**
 * What a phone shows for an alert of `kind` with data `data`, or null for a kind it does not know
 * (which the server never sends it).
 */
export function alertText(kind: string, data: Record<string, unknown>, words: Words): AlertText | null {
  const { t } = words;
  switch (kind) {
    case "device.new": {
      const { n, h } = data as Partial<NewDeviceData>;
      const many = count(n);
      if (many > 1) return { title: t("alerts.newDevices"), body: t("alerts.newDevicesBody", { count: many }) };
      const name = text(h);
      return { title: t("alerts.newDevice"), body: name ? t("alerts.newDeviceNamed", { name }) : t("alerts.newDeviceUnnamed") };
    }
    case "ask.new": {
      const { n, t: on, a, r, m } = data as Partial<AskData>;
      const name = text(n);
      // On a shared Thing: what the child asked to use.
      const thing = text(on);
      const length = typeof m === "number" && Number.isInteger(m) && m > 0 ? minutesText(m, words) : null;
      if (a === "pause") return { title: askedToUnblock(name, thing, length, words), body: t("alerts.openToAnswer") };
      const rule = text(r);
      // Time off the rule's block, never "of" it: the child wants out of Bedtime, not more of it.
      const body =
        length && rule
          ? t("alerts.askLengthOffRule", { length, rule })
          : rule
            ? t("alerts.askTimeOffRule", { rule })
            : length
              ? t("alerts.askLengthMore", { length })
              : t("alerts.openToAnswer");
      const title = thing ? askedForMoreOn(name, thing, words) : name ? t("alerts.askMore", { name }) : t("alerts.askMoreUnnamed");
      return { title, body };
    }
    case "me.protection": {
      const phone = text((data as Partial<MePhoneData>).p);
      return { title: phone ? t("alerts.screenTimeOff", { phone }) : t("alerts.screenTimeOffUnnamed"), body: t("alerts.screenTimeOffBody") };
    }
    case "me.quiet": {
      const phone = text((data as Partial<MePhoneData>).p);
      return { title: phone ? t("alerts.phoneQuiet", { phone }) : t("alerts.phoneQuietUnnamed"), body: t("alerts.phoneQuietBody") };
    }
    case "gateway.changed": {
      const rule = text((data as GatewayChangedData).r);
      return { title: t("alerts.ruleChanged"), body: rule ? t("alerts.ruleChangedBody", { rule }) : t("alerts.ruleChangedUnnamedBody") };
    }
    case "checkup.problem": {
      const many = count((data as Partial<CheckupProblemData>).n);
      return many > 1
        ? { title: t("alerts.checkupProblems", { count: many }), body: t("alerts.checkupProblemsBody") }
        : { title: t("alerts.checkupProblem"), body: t("alerts.checkupProblemBody") };
    }
    case "update.ready": {
      const version = text((data as UpdateData).v);
      return { title: t("alerts.updateReady"), body: version ? t("alerts.updateReadyBody", { version }) : t("alerts.updateReadyUnnamedBody") };
    }
    case "update.installed": {
      const version = text((data as UpdateData).v);
      return { title: t("alerts.updateInstalled"), body: version ? t("alerts.updateInstalledBody", { version }) : t("alerts.updateInstalledUnnamedBody") };
    }
    case "ask.answered": {
      // To the child who asked, in FamilyFi Me.
      // Names no rule and no length: a yes may lift one rule of several, for more or less than asked.
      const { a, b } = data as Partial<AskAnsweredData>;
      const name = text(b);
      if (a === "no") return { title: name ? t("alerts.answeredNo", { name }) : t("alerts.answeredNoUnnamed"), body: t("alerts.answeredNoBody") };
      return { title: name ? t("alerts.answeredYes", { name }) : t("alerts.answeredYesUnnamed"), body: t("alerts.answeredYesBody") };
    }
    case "sync.down":
      return { title: t("alerts.gatewayDown"), body: t("alerts.gatewayDownBody") };
    case "sync.up":
      return { title: t("alerts.gatewayBack"), body: t("alerts.gatewayBackBody") };
    default:
      return null;
  }
}

/**
 * The button an alert of a kind carries beside a tap, by kind. Each opens the app where the tap does,
 * so nothing changes the household from outside the app: Assign opens Unassigned.
 */
export function alertActions({ t }: Words): Partial<Record<string, string>> {
  return { "device.new": t("alerts.actionAssign") };
}

/** The name of each kind on an Alerts screen or card, where a parent, or a child in FamilyFi Me, turns it on or off. */
export function alertKindLabels({ t }: Words): Record<string, string> {
  return {
    "device.new": t("alerts.kindNewDevices"),
    "sync.down": t("alerts.kindGatewayDown"),
    "sync.up": t("alerts.kindGatewayBack"),
    "ask.new": t("alerts.kindAsks"),
    "me.protection": t("alerts.kindScreenTimeOff"),
    "me.quiet": t("alerts.kindPhoneQuiet"),
    "gateway.changed": t("alerts.kindRulesChanged"),
    "checkup.problem": t("alerts.kindCheckup"),
    "update.ready": t("alerts.kindUpdateReady"),
    "update.installed": t("alerts.kindUpdateInstalled"),
    "ask.answered": t("alerts.kindAnswered"),
  };
}

/** The Alerts card in Settings. */
export function alertsCardCopy({ t }: Words) {
  return {
    title: t("alerts.settingsTitle"),
    switchLabel: t("alerts.settingsSwitch"),
    description: t("alerts.settingsDescription"),
    disclosureTitle: t("alerts.settingsDisclosure"),
    disclosure: [t("alerts.settingsDisclosureRelay"), t("alerts.settingsDisclosureLocked"), t("alerts.settingsDisclosureApple")],
    /** Each paired app's own choice, as its tag on Pair Device. */
    accessOn: t("alerts.accessOn"),
    accessOff: t("alerts.accessOff"),
  } as const;
}

/** The sound switches: the FamilyFi app's Alerts screen, and FamilyFi Me's (`device` is FamilyFi Me's `THIS_DEVICE`: "this iPhone", "this iPad" or "this phone"). */
export function alertSoundCopy({ t }: Words) {
  return {
    section: t("alerts.sound"),
    askSwitch: t("alerts.soundAsks"),
    askNote: t("alerts.soundAsksNote"),
    meTitle: t("alerts.meTitle"),
    meIntro: (device: string) => t("alerts.meIntro", { device }),
    meSwitch: (device: string) => t("alerts.meSwitch", { device }),
    answerSwitch: t("alerts.soundAnswers"),
    answerNote: t("alerts.soundAnswersNote"),
    on: t("alerts.on"),
    off: t("alerts.off"),
    /**
     * Android's notification settings list each channel an alert with a sound posts to (familyfi-alerts'
     * AlertMessagingService, which restates these): asks in the FamilyFi app, answers in FamilyFi Me.
     */
    androidChannels: {
      asks: { name: t("alerts.channelAsks"), description: t("alerts.channelAsksNote") },
      "asks-quiet": { name: t("alerts.channelAsksQuiet"), description: t("alerts.channelAsksQuietNote") },
      "answers-yes": { name: t("alerts.channelYes"), description: t("alerts.channelYesNote") },
      "answers-no": { name: t("alerts.channelNo"), description: t("alerts.channelNoNote") },
      "answers-quiet": { name: t("alerts.channelAnswersQuiet"), description: t("alerts.channelAnswersQuietNote") },
    },
  };
}
