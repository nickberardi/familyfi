import { describe, expect, it } from "vitest";
import { flagEnabled } from "@/server/env";

describe("flags", () => {
  it("a flag is off when FAMILYFI_FLAGS is unset", () => {
    expect(flagEnabled("filter-rules", {})).toBe(false);
  });

  it("a flag is on when it is named, with spaces and other names around it", () => {
    expect(flagEnabled("filter-rules", { FAMILYFI_FLAGS: "other, filter-rules ,more" })).toBe(true);
  });

  it("a name that only contains the flag's name doesn't turn it on", () => {
    expect(flagEnabled("filter-rules", { FAMILYFI_FLAGS: "filter-rules-x" })).toBe(false);
  });
});
