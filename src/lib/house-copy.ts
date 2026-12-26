import type { Words } from "@/i18n/words";

/**
 * The words for a family with more than one house, each with its own FamilyFi: the list of houses a
 * device is paired with, switching between them, and adding one. The apps draw them; which house a
 * device is at comes from `detectHouse` (`./house-detect`), and the list from `./companion-houses`.
 */
export function housesCopy({ t }: Words) {
  return {
    title: t("child.housesTitle"),
    sub: t("child.housesSub"),
    /** The row of the house this device shows now. */
    here: t("child.housesHere"),
    /** The first house paired: FamilyFi Me's wherever it can't tell which house it's at. */
    main: t("child.housesMain"),
    add: t("child.housesAdd"),
    addSub: t("child.housesAddSub"),
    /** Setup's first step while a house is being added. */
    addTitle: t("child.housesAddTitle"),
    addBody: t("child.housesAddBody"),
    /** What belongs to the device follows the main house, for now. The same on every platform. */
    mainOnly: t("child.housesMainOnly"),
    /** The note's one action: shows the main house. */
    showMain: t("child.housesShowMain"),
    /** Closes the notice Add a house ends with. */
    done: t("child.housesDone"),
    /** The Houses row that opens the location note, with two or more houses, while this device may not use its location. */
    location: t("child.housesLocation"),
    locationSub: t("child.housesLocationSub"),
  } as const;
}

/**
 * The note before a device first asks for its location, once it is paired with a second house, and
 * from the Houses row. Location is asked only while the app is open; it and the Wi-Fi name never
 * leave the device.
 */
export function houseLocationCopy({ t }: Words) {
  return {
    title: t("child.houseLocationTitle"),
    body: t("child.houseLocationBody"),
    points: [t("child.houseLocationArea"), t("child.houseLocationPrivate"), t("child.houseLocationWhen")],
    /**
     * The note's one action, which goes on to the system's prompt (for while the app is in use). A
     * note before a permission prompt offers no way out and no word that sounds like the answer
     * (App Review 5.1.1(iv)); leaving is the page's Back.
     */
    allow: t("child.houseLocationAllow"),
    /** In place of allow once the system won't ask again: opens the app's page in the system's settings. */
    openSettings: t("child.openSettings"),
    /** Under the buttons: what happens without location. */
    without: t("child.houseLocationWithout"),
  } as const;
}

/**
 * Whether the Houses card offers Use location: only with two or more houses, while this device
 * may not use its location (`null` until the app has read the permission).
 */
export function showsLocationRow(houseCount: number, locationAllowed: boolean | null): boolean {
  return houseCount >= 2 && locationAllowed === false;
}

/** A house's name on the list, so a household FamilyFi hasn't named yet still reads as something. */
export function houseName(name: string | null | undefined, { t }: Words): string {
  return name?.trim() || t("child.housesUnnamed");
}

/** The title of the notice Add a house ends with: what happened. */
export function houseAddedTitle(result: "added" | "already_paired", { t }: Words): string {
  return result === "added" ? t("child.housesAdded") : t("child.housesAlreadyPaired");
}

/** What Add a house says when it finishes. */
export function houseAddedNotice(
  result: "added" | "already_paired",
  name: string | null | undefined,
  { t }: Words,
): string {
  if (result === "already_paired") return t("child.housesAlreadyPairedNotice");
  const house = name?.trim();
  return house ? t("child.housesAddedNotice", { house }) : t("child.housesAddedNoticeUnnamed");
}
