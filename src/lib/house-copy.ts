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
} as const;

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
