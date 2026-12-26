import type { PlainKey, Words } from "@/i18n/words";

/**
 * The words a watch app shows, for familyfi-mobile's native watch apps: the Apple Watch (Swift) and
 * the Wear OS watch (Kotlin). Neither can run this TypeScript, so each keeps a copy and replays
 * `tests/fixtures/display-vectors.json`, which pins these words for both platforms. FamilyFi Me's
 * watch apps' words (`meWatchAppCopy`) have no vectors: familyfi-mobile-me's tests check its Swift
 * and Kotlin spell them as here.
 */

/** Which watch: an Apple Watch set up from an iPhone, or a Wear OS watch set up from an Android phone. */
export type WatchPlatform = "apple" | "wear";

/** Picks the entry written for the platform: each names its own watch and phone, so none is built from a noun. */
function platformText(platform: WatchPlatform, { t }: Words): (apple: PlainKey, wear: PlainKey) => string {
  return (apple, wear) => t(platform === "apple" ? apple : wear);
}

/** The platform's word for the watch, mid-sentence: Apple's product name, or the plain noun on Wear OS. */
export function watchNoun(platform: WatchPlatform, words: Words): string {
  return platformText(platform, words)("child.watchNounApple", "child.watchNounWear");
}

/** The platform's word for the phone that sets a watch up, mid-sentence. */
export function watchPhoneNoun(platform: WatchPlatform, words: Words): string {
  return platformText(platform, words)("child.watchPhoneNounApple", "child.watchPhoneNounWear");
}

/** What the watch app says, on the given platform. */
export function watchAppCopy(platform: WatchPlatform, words: Words) {
  const { t } = words;
  const on = platformText(platform, words);
  return {
    title: t("child.watchAppTitle"),
    setupTitle: on("child.watchAppSetupApple", "child.watchAppSetupWear"),
    setupBody: on("child.watchAppSetupBodyApple", "child.watchAppSetupBodyWear"),
    signedOutTitle: t("child.watchAppSignedOut"),
    signedOutBody: on("child.watchAppSignedOutBodyApple", "child.watchAppSignedOutBodyWear"),
    loading: t("child.watchAppLoading"),
    offlineTitle: t("child.watchAppOffline"),
    offlineBody: t("child.watchAppOfflineBody"),
    noGroups: on("child.watchAppNoGroupsApple", "child.watchAppNoGroupsWear"),
    notAvailable: t("child.watchAppNotAvailable"),
    applying: t("child.watchAppApplying"),
    stale: t("child.watchAppStale"),
    rules: t("child.watchAppRules"),
    applied: t("child.watchAppApplied"),
    notApplied: t("child.watchAppNotApplied"),
    superseded: t("child.watchAppSuperseded"),
    stillApplying: t("child.watchAppStillApplying"),
    unconfirmed: t("child.watchAppUnconfirmed"),
    unreachable: t("child.watchAppUnreachable"),
    signedOutError: on("child.watchAppSignedOutErrorApple", "child.watchAppSignedOutErrorWear"),
    notAllowed: on("child.watchAppNotAllowedApple", "child.watchAppNotAllowedWear"),
    unexpected: t("child.watchAppUnexpected"),
    refused: t("child.watchAppRefused"),
    // When this watch app and the server can't read each other (`api-compat.ts`); nothing else shows.
    updateAppTitle: on("child.watchAppUpdateAppApple", "child.watchAppUpdateAppWear"),
    updateAppBody: t("child.watchAppUpdateAppBody"),
    updateServerTitle: t("child.watchAppUpdateServer"),
    updateServerBody: on("child.watchAppUpdateServerBodyApple", "child.watchAppUpdateServerBodyWear"),
    // With more than one house: the list that picks which house the watch shows (`watchShownHouse`).
    houses: t("child.housesTitle"),
    samePhone: on("child.watchAppSamePhoneApple", "child.watchAppSamePhoneWear"),
    mainHouse: t("child.housesMain"),
    // When the phone shows a house this watch isn't set up at, the watch shows the first it is set up at.
    notSetUpHere: t("child.watchAppNotSetUpHere"),
    notSetUpHereBody: on("child.watchAppNotSetUpHereBodyApple", "child.watchAppNotSetUpHereBodyWear"),
  };
}

/** A house chosen on a watch, with the house its phone showed at that moment. */
export type WatchHouseChoice = { houseId: string; phoneHouseId: string };

/**
 * Which house a watch set up at more than one shows, from the ids it is set up at (in `WatchHouses.houses`
 * order), the house its phone shows now (`WatchHouses.current`, which may be one the watch isn't set
 * up at), and the house chosen on the watch. The watch's choice holds until the phone shows another
 * house; otherwise the watch shows the phone's house, or, where it isn't set up at the phone's, the
 * first house it is set up at (`first`: the main house when it is set up there). A watch forgets its choice once this answers anything but `watch`, so it never
 * comes back when the phone returns to that house.
 */
export function watchShownHouse(
  houseIds: readonly string[],
  phoneHouseId: string,
  choice: WatchHouseChoice | null,
): { houseId: string; follows: "watch" | "phone" | "first" } | null {
  if (houseIds.length === 0) return null;
  if (choice && choice.phoneHouseId === phoneHouseId && houseIds.includes(choice.houseId)) return { houseId: choice.houseId, follows: "watch" };
  if (houseIds.includes(phoneHouseId)) return { houseId: phoneHouseId, follows: "phone" };
  return { houseId: houseIds[0]!, follows: "first" };
}

/**
 * What FamilyFi Me's watch app says around the day its phone hands over, on the given platform, for
 * familyfi-mobile-me's Apple Watch (Swift) and Wear OS (Kotlin) apps. The day's own lines come with
 * the day; these are the words a watch shows before it has one, or around it. Each app spells them
 * once, and familyfi-mobile-me's tests check that it spells them as here.
 */
export function meWatchAppCopy(platform: WatchPlatform, words: Words) {
  const { t } = words;
  const on = platformText(platform, words);
  return {
    title: t("child.meWatchTitle"),
    /** Before the phone handed a day over, or once it ran out. */
    openTitle: on("child.meWatchOpenApple", "child.meWatchOpenWear"),
    setUpLine: on("child.meWatchSetUpApple", "child.meWatchSetUpWear"),
    updatesLine: on("child.meWatchUpdatesApple", "child.meWatchUpdatesWear"),
    /** An ask the watch can't send yet, because the phone hasn't set it up. */
    notOpen: on("child.meWatchNotOpenApple", "child.meWatchNotOpenWear"),
    /** Over the Things a parent shares, under the person's own day, on Wear OS; Apple Watch gives each a page. */
    things: t("child.meWatchThings"),
    /** The complication's (and on Apple Watch the Smart Stack card's) name in the face's gallery. */
    nextChange: t("child.meWatchNextChange"),
    /** Its line under that name, on Apple Watch; Wear OS's gallery shows a name only. */
    nextChangeAbout: t("child.meWatchNextChangeAbout"),
    /** Apple Watch's complication for the person's own day or one shared Thing: its name and line in the gallery. */
    spot: t("child.meWatchSpot"),
    spotAbout: t("child.meWatchSpotAbout"),
    /** That complication's name for the person's own day, beside the Things' names. */
    spotMe: t("child.meWatchSpotMe"),
    /** On Apple Watch, beside the time to a block, and beside the time left on what a parent changed. */
    startsIn: t("child.meWatchStartsIn"),
    timeLeft: t("child.meWatchTimeLeft"),
  };
}
