import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { WordKey } from "@/i18n/words";
import { alertSoundCopy } from "@/lib/alert-copy";
import { connectionHeadline, offlineNotice, waysHeading } from "@/lib/connection-ways";

/** Each entry about the device it is read on, as it reads on an iPhone. */
const ON_AN_IPHONE: Partial<Record<WordKey, string>> = {
  "alerts.meIntro": "Get an alert on this iPhone when a parent answers your ask.",
  "alerts.meSwitch": "Alerts on this iPhone",
  "connect.headlineChecking": "Trying this iPhone’s addresses for FamilyFi.",
  "connect.headlineTrying": "None of the addresses below answered yet. This iPhone tries again every minute.",
  "connect.headlineHome": "This iPhone reaches FamilyFi straight over your home network.",
  "connect.headlineQuick": "Away from home, this iPhone reaches FamilyFi through Cloudflare.",
  "connect.headlineAutomatic": "Away from home, this iPhone reaches FamilyFi through Cloudflare at your own domain.",
  "connect.headlineAdvanced": "Away from home, this iPhone reaches FamilyFi through your own Cloudflare Tunnel.",
  "connect.headlineMyDomain": "This iPhone reaches FamilyFi at the address you publish yourself.",
  "connect.headlineTailscale": "This iPhone reaches FamilyFi through Tailscale.",
  "connect.headlineConnected": "This iPhone reaches FamilyFi.",
  "connect.offlineBody": "This iPhone can’t reach your FamilyFi right now. It tries again by itself every minute.",
  "connect.alertHomeOnly": "This iPhone reaches FamilyFi on home Wi-Fi only. To reach it from anywhere, turn on Remote access on Pair Device in FamilyFi on the web.",
  "connect.alertHomeOnlyMe": "This iPhone reaches FamilyFi on home Wi-Fi only. A parent can turn on Remote access in FamilyFi on the web.",
  "connect.alertNewAddressPair": "If FamilyFi restarted, its Quick tunnel address changed. Pair this iPhone again from Pair Device in FamilyFi on the web.",
  "connect.alertNewAddressPairMe": "Ask a parent to check FamilyFi, or to pair this iPhone again.",
  "connect.waysTriedTitle": "What this iPhone tried",
  "connect.waysTitle": "How this iPhone reaches FamilyFi",
  "connect.wayHomeBody": "Used on your home Wi-Fi. This iPhone talks to FamilyFi without leaving home.",
  "connect.wayTailscaleBody": "Used when Tailscale is on, on this iPhone.",
  "connect.wayAdvancedAccessBody": "Used away from home, through your own Cloudflare Tunnel. Cloudflare Access checks this iPhone’s token before letting it in.",
  "connect.lookupOffHome": "If the address changes, this iPhone picks up the new one on home Wi-Fi.",
  "connect.lookupOffPair": "If the address changes, this iPhone pairs again.",
  "connect.lookupNothing": "This iPhone asked FamilyFi’s lookup service. It has nothing newer yet.",
  "connect.lookupOn": "If no address answers, this iPhone asks FamilyFi’s lookup service for the new one. It only uses an address that comes from your FamilyFi.",
  "connect.keyChecks": "This iPhone checks that each address list comes from your FamilyFi.",
  "connect.certificatePinned": "Pinned when this iPhone paired.",
  "me.todayOnDevice": "Today on this iPhone. It is 4 PM.",
  "me.todayHomeOnly": "These rules work when this iPhone is on your home Wi-Fi.",
  "me.thingsAwayBody": "Your Things show here again when this iPhone can reach FamilyFi at home.",
  "me.unreachableBody": "Your rules show here when this iPhone can reach your family's FamilyFi. Try again at home.",
  "me.screenTimeBody": "With Screen Time, your rules block apps everywhere, not just on your home Wi-Fi. It takes a yes on this iPhone, from you or a parent.",
  "me.screenTimeNoPasscode": "Set a passcode for this iPhone in Settings, then try again.",
  "me.screenTimeRestricted": "Settings on this iPhone don't allow Screen Time apps right now. Check Screen Time in Settings, then try again.",
  "me.screenTimeConflict": "Another app already uses Screen Time on this iPhone. Check Screen Time in Settings, then try again.",
  "me.screenTimeFailed": "Screen Time couldn't be set up on this iPhone. Try again later.",
  "me.aboutAppsBlocked": "When your parents block your apps or Bedtime starts, apps on this iPhone are blocked too, at home and away. Phone, Messages, FaceTime and Maps always work.",
  "me.aboutHomeBlocked": "When your parents block your internet or one of your rules starts, FamilyFi blocks this iPhone on your home Wi-Fi.",
  "me.aboutHousesBlocked": "When your parents block your internet or one of your rules starts, FamilyFi blocks this iPhone on each house's Wi-Fi.",
  "me.aboutPausedIconNote": "The FamilyFi Me icon shows you reading while your parents have you blocked. This iPhone tells you each time it changes.",
  "me.remove": "Remove this iPhone",
  "me.removeTitle": "Remove this iPhone from FamilyFi?",
  "me.removeHouseTitle": "Remove this iPhone from Lake House?",
  "me.removeEveryHouseTitle": "Remove this iPhone from every house?",
  "me.removeNote": "This iPhone stops getting your family's rules here until a parent sets it up again.",
  "me.removeHouseNote": "This iPhone stops showing Lake House until a parent there sets it up again.",
  "me.removeEveryHouseNote": "This iPhone stops showing any house's rules until a parent sets it up again.",
  "me.removeByParent": "To remove this iPhone from FamilyFi, ask a parent. They can remove it in their FamilyFi app.",
  "me.setupWelcomeBody": "A parent sets this up. It connects this iPhone to your family's FamilyFi, so you can see your rules and ask for more time.",
  "me.setupConfirmBody": "A parent checks these details. Nothing is used until you trust it, and trusting it connects this iPhone.",
  "me.housesNote": "Each house has its own FamilyFi and its own rules. When it can tell, this iPhone shows the house you're at.",
  "me.housesAdded": "Lake House is added. This iPhone shows it now.",
  "me.housesAlreadyPaired": "This iPhone is already paired with that house, so nothing changed.",
  "me.locationBody": "With more than one house, this iPhone can use where you are to know which house you're at. Then your apps follow that house's rules, even when FamilyFi Me is closed.",
  "me.locationPrivate": "Where you are stays on this iPhone. FamilyFi Me never sends it to anyone.",
  "me.locationAllowed": "This iPhone follows the house you're at.",
};

const NOUNS = ["iPhone", "iPad", "phone", "device"];

describe("sentences about the device they are read on", () => {
  // Called with a key chosen while running, so its values can't be checked by type.
  const t = ENGLISH.t as (key: string, values: Record<string, string>) => string;

  it.each(NOUNS)("say \"this %s\", given the noun alone", (device) => {
    const said = Object.keys(ON_AN_IPHONE).map((key) => [key, t(key, { device, every: "every minute", house: "Lake House", time: "4 PM" })]);
    const expected = Object.entries(ON_AN_IPHONE).map(([key, text]) => [key, text.replaceAll("his iPhone", `his ${device}`)]);
    expect(Object.fromEntries(said)).toEqual(Object.fromEntries(expected));
  });

  it("are written with the noun by what draws them", () => {
    const reader = { device: "iPad", app: "me", retrySeconds: 60 } as const;
    expect(connectionHeadline("trying", null, false, reader, ENGLISH).body).toBe("None of the addresses below answered yet. This iPad tries again every minute.");
    expect(offlineNotice(false, reader, ENGLISH).body).toBe("This iPad can’t reach your FamilyFi right now. It tries again by itself every minute.");
    expect(waysHeading("connected", reader, ENGLISH).title).toBe("How this iPad reaches FamilyFi");
    expect(alertSoundCopy(ENGLISH).meSwitch("iPad")).toBe("Alerts on this iPad");
  });

  it("have the nouns the apps give them", () => {
    const nouns = ["me.deviceIphone", "me.deviceIpad", "me.devicePhone", "phone.connectionDevice"] as const;
    expect(nouns.map((key) => ENGLISH.t(key))).toEqual(NOUNS);
  });
});

describe("a group's name as Siri hears it", () => {
  it("has an entry for a thing and one for a person", () => {
    expect([ENGLISH.t("intents.groupSpokenThing", { name: "TV" }), ENGLISH.t("intents.groupSpokenPerson", { name: "Emma" })]).toEqual(["the TV", "Emma"]);
  });
});
