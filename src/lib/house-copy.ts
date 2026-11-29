/**
 * The words for a family with more than one house, each with its own FamilyFi: the list of houses a
 * device is paired with, switching between them, and adding one. The apps draw them; which house a
 * device is at comes from `detectHouse` (`./house-detect`), and the list from `./companion-houses`.
 */
export const HOUSES_COPY = {
  title: "Houses",
  sub: "Each house has its own FamilyFi and its own rules. When it can tell, this device shows the house it’s at. Choose another house to keep it shown until this device changes networks.",
  /** The row of the house this device shows now. */
  here: "Showing now",
  /** The first house paired: FamilyFi Me's wherever it can't tell which house it's at. */
  main: "Main house",
  add: "Add a house",
  addSub: "Pair this device with the FamilyFi at another house.",
  /** Setup's first step while a house is being added. */
  addTitle: "Add a house",
  addBody:
    "On a computer at the other house, open FamilyFi → Pair Device → Pair a device, then add its code here.",
  /** What belongs to the device follows the main house, for now. The same on every platform. */
  mainOnly:
    "This device’s own settings follow your main house. Show it to change them.",
  /** The note's one action: shows the main house. */
  showMain: "Show main house",
  /** Closes the notice Add a house ends with. */
  done: "Done",
  /** The Houses row that opens the location note, with two or more houses, while this device may not use its location. */
  location: "Use location",
  locationSub: "Show the house you’re at when the network alone can’t tell.",
} as const;

/**
 * The note before a device first asks for its location, once it is paired with a second house, and
 * from the Houses row. Location is asked only while the app is open; it and the Wi-Fi name never
 * leave the device.
 */
export const HOUSE_LOCATION_COPY = {
  title: "Know which house you’re at",
  body: "FamilyFi can show the house you’re at, using this device’s location and the Wi-Fi you’re on.",
  points: [
    "A house can have a House area, set in that house’s Settings. FamilyFi checks only whether you’re inside one.",
    "Your location and the Wi-Fi you’re on stay on this device. The FamilyFi at each house never sees them.",
    "FamilyFi looks only while the app is open.",
  ],
  /**
   * The note's one action, which goes on to the system's prompt (for while the app is in use). A
   * note before a permission prompt offers no way out and no word that sounds like the answer
   * (App Review 5.1.1(iv)); leaving is the page's Back.
   */
  allow: "Continue",
  /** In place of allow once the system won't ask again: opens the app's page in the system's settings. */
  openSettings: "Open Settings",
  /** Under the buttons: what happens without location. */
  without: "Without location, FamilyFi tells your houses apart by their networks when it can. You can always choose a house in Houses.",
} as const;

/**
 * Whether the Houses card offers Use location: only with two or more houses, while this device
 * may not use its location (`null` until the app has read the permission).
 */
export function showsLocationRow(houseCount: number, locationAllowed: boolean | null): boolean {
  return houseCount >= 2 && locationAllowed === false;
}

/** A house's name on the list, so a household FamilyFi hasn't named yet still reads as something. */
export function houseName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : "Your house";
}

/** The title of the notice Add a house ends with: what happened. */
export function houseAddedTitle(result: "added" | "already_paired"): string {
  return result === "added" ? "House added" : "Already paired";
}

/** What Add a house says when it finishes. */
export function houseAddedNotice(
  result: "added" | "already_paired",
  name: string | null | undefined,
): string {
  return result === "added"
    ? `${houseName(name)} is added. This device shows it now.`
    : "This device is already paired with that house, so nothing changed.";
}
