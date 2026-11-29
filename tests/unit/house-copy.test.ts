import { describe, expect, it } from "vitest";

import {
  HOUSE_LOCATION_COPY,
  HOUSES_COPY,
  houseAddedNotice,
  houseAddedTitle,
  houseName,
} from "@/lib/house-copy";

describe("the words for more than one house", () => {
  it("names a house its household’s name, or something when it has none", () => {
    expect(houseName("Lake House")).toBe("Lake House");
    expect(houseName("  ")).toBe("Your house");
    expect(houseName(null)).toBe("Your house");
  });

  it("says what Add a house did", () => {
    expect(houseAddedNotice("added", "Lake House")).toBe(
      "Lake House is added. This device shows it now.",
    );
    expect(houseAddedNotice("already_paired", "Lake House")).toBe(
      "This device is already paired with that house, so nothing changed.",
    );
    // The title says what happened, and the notice closes with a named button, never "OK".
    expect(houseAddedTitle("added")).toBe("House added");
    expect(houseAddedTitle("already_paired")).toBe("Already paired");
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
  });

  it("never says child or children", () => {
    const words = [
      ...Object.values(HOUSES_COPY),
      ...Object.values(HOUSE_LOCATION_COPY).flat(),
      houseAddedTitle("added"),
      houseAddedTitle("already_paired"),
      houseAddedNotice("added", "A"),
      houseAddedNotice("already_paired", "A"),
    ].join(" ");
    expect(words).not.toMatch(/\bchild(ren)?\b/i);
  });
});
