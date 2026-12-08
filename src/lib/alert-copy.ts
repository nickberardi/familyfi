import type { AskAnsweredData, AskData, CheckupProblemData, GatewayChangedData, MePhoneData, NewDeviceData, SyncDownData, UpdateData } from "./alert-kinds";

/**
 * The words of phone alerts and of the Alerts card. A push carries only codes (src/lib/alert-kinds.ts);
 * the phone writes the sentence from them, so the apps restate `alertText` in Swift and Kotlin and
 * familyfi-mobile checks the copies against this file. Plain words for parents (Unassigned, never
 * quarantined), and for children and teens in FamilyFi Me's one kind, `ask.answered`.
 */

export type AlertText = { title: string; body: string };

/** The line iOS shows when it cannot decrypt an alert (the relay sends only the code `A0` for it). */
export const ALERT_FALLBACK_TEXT = "Something in FamilyFi needs your attention.";

/** FamilyFi Me's line for the same: a child has nothing to look after. */
export const ME_ALERT_FALLBACK_TEXT = "There's news in FamilyFi Me.";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function minutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "";
  const m = rest ? `${rest} ${rest === 1 ? "minute" : "minutes"}` : "";
  return [h, m].filter(Boolean).join(" ");
}

/** "Sam", "Sam and Cassie", "Sam, Cassie and 2 more". */
function listText(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1;
}

/**
 * What a phone shows for an alert of `kind` with data `data`, or null for a kind it does not know
 * (which the server never sends it).
 */
export function alertText(kind: string, data: Record<string, unknown>): AlertText | null {
  switch (kind) {
    case "device.new": {
      const { n, h } = data as Partial<NewDeviceData>;
      const many = count(n);
      if (many > 1) return { title: "New devices", body: `${many} new devices are waiting in Unassigned.` };
      const name = typeof h === "string" && h.trim() ? h.trim() : null;
      return { title: "New device", body: name ? `${name} is waiting in Unassigned.` : "A new device is waiting in Unassigned." };
    }
    case "ask.new": {
      const { n, t, a, r, m } = data as Partial<AskData>;
      const who = text(n) ?? "Your child";
      // On a shared Thing: what the child asked to use.
      const thing = text(t);
      const length = typeof m === "number" && Number.isInteger(m) && m > 0 ? minutesText(m) : null;
      if (a === "pause") {
        const title = thing ? `${who} asked to unblock ${thing}` : `${who} asked to be unpaused`;
        return { title: length ? `${title} for ${length}` : title, body: "Open FamilyFi to answer." };
      }
      const rule = text(r);
      // Time off the rule's block, never "of" it: the child wants out of Bedtime, not more of it.
      const body = length && rule ? `${length} off ${rule}.` : rule ? `Time off ${rule}.` : length ? `${length} more.` : "Open FamilyFi to answer.";
      return { title: thing ? `${who} asked for more time on ${thing}` : `${who} asked for more time`, body };
    }
    case "me.protection": {
      const { p } = data as Partial<MePhoneData>;
      const phone = text(p) ?? "a FamilyFi Me phone";
      return { title: `Screen Time is off on ${phone}`, body: "Allow FamilyFi Me in Screen Time on that phone so it can block apps." };
    }
    case "me.quiet": {
      const { p } = data as Partial<MePhoneData>;
      const phone = text(p) ?? "A FamilyFi Me phone";
      return { title: `${phone} isn't checking in`, body: "It hasn't reached FamilyFi for a day. It may be off or offline." };
    }
    case "gateway.changed": {
      const rule = text((data as GatewayChangedData).r);
      return {
        title: "Rule changed in UniFi",
        body: rule ? `Checkup shows what someone changed in ${rule}.` : "Checkup shows what someone changed in one of your rules.",
      };
    }
    case "checkup.problem": {
      const many = count((data as Partial<CheckupProblemData>).n);
      return many > 1
        ? { title: `Checkup found ${many} problems`, body: "Open Checkup to fix them." }
        : { title: "Checkup found a problem", body: "Open Checkup to fix it." };
    }
    case "update.ready": {
      const version = text((data as UpdateData).v);
      return { title: "FamilyFi update ready", body: version ? `FamilyFi ${version} is ready to install.` : "A FamilyFi update is ready to install." };
    }
    case "update.installed": {
      const version = text((data as UpdateData).v);
      return { title: "FamilyFi updated", body: version ? `FamilyFi is now on ${version}.` : "FamilyFi installed its update." };
    }
    case "ask.answered": {
      // To the child who asked, in FamilyFi Me.
      // Names no rule and no length: a yes may lift one rule of several, for more or less than asked.
      const { a, b } = data as Partial<AskAnsweredData>;
      const by = text(b);
      if (a === "no") return { title: by ? `${by} said not this time` : "Not this time", body: "Open FamilyFi Me to see when you can ask again." };
      return { title: by ? `${by} said yes` : "You got a yes", body: "Open FamilyFi Me to see how long." };
    }
    case "sync.down": {
      // `r` and `g` from a server that names why and the unprotected groups; older ones send neither.
      const { r, g, m } = data as Partial<SyncDownData>;
      const names = Array.isArray(g) ? g.map(text).filter((name): name is string => name !== null) : [];
      const more = typeof m === "number" && Number.isInteger(m) && m > 0 ? m : 0;
      const who = names.length ? listText(more ? [...names, `${more} more`] : names) : null;
      const refused = r === "not_authorised";
      const title = refused ? "Your gateway refused FamilyFi" : "Can't reach your gateway";
      if (!who) return { title, body: refused ? "Sign in to your gateway again in FamilyFi Settings." : "Your rules may not apply until FamilyFi reaches it again." };
      return { title, body: `FamilyFi can't check or change filtering for ${who}.${refused ? " Sign in again in Settings." : ""}` };
    }
    case "sync.up":
      return { title: "Gateway reached", body: "FamilyFi can reach your gateway again." };
    default:
      return null;
  }
}

/**
 * The button an alert of a kind carries beside a tap, by kind. Each opens the app where the tap does,
 * so nothing changes the household from outside the app: Assign opens Unassigned.
 */
export const ALERT_ACTIONS: Partial<Record<string, string>> = {
  "device.new": "Assign",
};

/** The name of each kind on an Alerts screen or card, where a parent, or a child in FamilyFi Me, turns it on or off. */
export const ALERT_KIND_LABELS: Record<string, string> = {
  "device.new": "New devices",
  "sync.down": "Can't reach your gateway",
  "sync.up": "Gateway back",
  "ask.new": "Asks for more time",
  "me.protection": "Screen Time off on a FamilyFi Me phone",
  "me.quiet": "FamilyFi Me phone not checking in",
  "gateway.changed": "Rules changed in UniFi",
  "checkup.problem": "Checkup problems",
  "update.ready": "FamilyFi update ready",
  "update.installed": "FamilyFi update installed",
  "ask.answered": "When a parent answers",
};

/** The Alerts card in Settings. */
export const ALERTS_CARD_COPY = {
  title: "Alerts",
  switchLabel: "Send alerts to the FamilyFi app",
  description:
    "Tells the FamilyFi app on your devices about asks for more time, FamilyFi Me phones, new devices in Unassigned, your gateway, Checkup and FamilyFi updates.",
  disclosureTitle: "What leaves your home",
  disclosure: [
    "Alerts go through FamilyFi's push relay, which hands them to Apple or Google.",
    "Each alert is locked with a key that only that device and your FamilyFi hold. The relay sees an address for the device, whether it is an Apple or Android device, the locked alert, a random number for your FamilyFi and the time. It can't read the alert, and it keeps nothing.",
    "Apple or Google see that a device got an alert and when, not what it says or what kind it is.",
  ],
  /** Each paired app's own choice, as its tag on Pair Device. */
  accessOn: "Alerts on",
  accessOff: "Alerts off",
} as const;
