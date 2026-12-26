import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  houseLocationCopy,
  housesCopy,
  showsLocationRow,
  houseAddedNotice,
  houseAddedTitle,
  houseName,
} from "@/lib/house-copy";

const HOUSE_LOCATION_COPY = houseLocationCopy(ENGLISH);
const HOUSES_COPY = housesCopy(ENGLISH);

describe("the words for more than one house", () => {
  it("names a house its household’s name, or something when it has none", () => {
    expect(houseName("Lake House", ENGLISH)).toBe("Lake House");
    expect(houseName("  ", ENGLISH)).toBe("Your house");
    expect(houseName(null, ENGLISH)).toBe("Your house");
  });

  it("says what Add a house did", () => {
    expect(houseAddedNotice("added", "Lake House", ENGLISH)).toBe(
      "Lake House is added. This device shows it now.",
    );
    expect(houseAddedNotice("already_paired", "Lake House", ENGLISH)).toBe(
      "This device is already paired with that house, so nothing changed.",
    );
    // The title says what happened, and the notice closes with a named button, never "OK".
    expect(houseAddedTitle("added", ENGLISH)).toBe("House added");
    expect(houseAddedTitle("already_paired", ENGLISH)).toBe("Already paired");
    expect(HOUSES_COPY.done).toBe("Done");
  });

  it("says the device follows the house it is at, and how long a choice by hand lasts", () => {
    expect(HOUSES_COPY.sub).toMatch(/the house it’s at/);
    expect(HOUSES_COPY.sub).toMatch(/until this device changes networks/);
    // One note for every platform: no feature only some devices have.
    expect(HOUSES_COPY.mainOnly).not.toMatch(/Watch|Siri|Quick Settings/);
    // Nor a screen only phones have: tablets and Macs keep More's pages in a sidebar.
    expect(HOUSES_COPY.mainOnly).not.toMatch(/\bMore\b/);
    // A Mac can't scan.
    expect(HOUSES_COPY.addBody).not.toMatch(/scan/i);
  });

  it("asks for location only while the app is open, and keeps it on the device", () => {
    expect(HOUSE_LOCATION_COPY.points.join(" ")).toMatch(/only while the app is open/);
    expect(HOUSE_LOCATION_COPY.points.join(" ")).toMatch(/stay on this device/);
    // The Houses card is on More on a phone and System in a tablet's sidebar: name the card.
    expect(HOUSE_LOCATION_COPY.without).toMatch(/\bHouses\b/);
    expect(HOUSE_LOCATION_COPY.without).not.toMatch(/\bMore\b/);
    // One action before the system's prompt, worded so it never sounds like the answer.
    expect(HOUSE_LOCATION_COPY.allow).toBe("Continue");
    expect(HOUSE_LOCATION_COPY).not.toHaveProperty("later");
    // Three or more houses read the same: never "neither" or "both".
    expect(Object.values(HOUSE_LOCATION_COPY).flat().join(" ")).not.toMatch(/\b(neither|both)\b/i);
  });

  it("offers Use location only with two houses, once location is known to be off", () => {
    expect(showsLocationRow(1, false)).toBe(false);
    expect(showsLocationRow(2, false)).toBe(true);
    expect(showsLocationRow(3, true)).toBe(false);
    expect(showsLocationRow(2, null)).toBe(false);
  });

  it("never says child or children", () => {
    const words = [
      ...Object.values(HOUSES_COPY),
      ...Object.values(HOUSE_LOCATION_COPY).flat(),
      houseAddedTitle("added", ENGLISH),
      houseAddedTitle("already_paired", ENGLISH),
      houseAddedNotice("added", "A", ENGLISH),
      houseAddedNotice("already_paired", "A", ENGLISH),
    ].join(" ");
    expect(words).not.toMatch(/\bchild(ren)?\b/i);
  });
});
