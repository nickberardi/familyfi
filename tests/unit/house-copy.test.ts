import { describe, expect, it } from "vitest";

import { HOUSES_COPY, houseAddedNotice, houseName } from "@/lib/house-copy";

describe("the words for more than one house", () => {
  it("names a house its household’s name, or something when it has none", () => {
    expect(houseName("Lake House")).toBe("Lake House");
    expect(houseName("  ")).toBe("Your house");
    expect(houseName(null)).toBe("Your house");
  });

  it("says what Add a house did", () => {
    expect(houseAddedNotice("added", "Lake House")).toBe("Lake House is added. This device shows it now.");
    expect(houseAddedNotice("already_paired", "Lake House")).toBe("This device is already paired with that house, so nothing changed.");
  });

  it("never says child or children", () => {
    const words = [...Object.values(HOUSES_COPY), houseAddedNotice("added", "A"), houseAddedNotice("already_paired", "A")].join(" ");
    expect(words).not.toMatch(/\bchild(ren)?\b/i);
  });
});
