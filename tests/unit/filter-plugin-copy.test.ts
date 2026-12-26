/**
 * The content filtering switch page's summary (#571 Stage 5): it counts rules that change and
 * rules that then filter nothing, and never says no group goes unfiltered when one does.
 */
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { filterSwitchCopy } from "@/lib/filter-plugin-copy";

const SWITCH = filterSwitchCopy(ENGLISH);

describe("the switch page's summary", () => {
  it("says every rule carries over when none changes", () => {
    expect(SWITCH.rulesSub(0, 0, 0, "UniFi Network")).toBe("You have no filter rules yet.");
    expect(SWITCH.rulesSub(1, 0, 0, "UniFi Network")).toBe("Your rule carries over as it is, and no group goes unfiltered.");
    expect(SWITCH.rulesSub(6, 0, 0, "UniFi Network")).toBe("All 6 rules carry over as they are, and no group goes unfiltered.");
  });

  it("counts the rules that change", () => {
    expect(SWITCH.rulesSub(6, 1, 0, "UniFi Network")).toBe("5 of 6 rules carry over as they are, and no group goes unfiltered.");
    expect(SWITCH.rulesSub(3, 3, 0, "UniFi Network")).toBe("All 3 rules change, and no group goes unfiltered.");
  });

  it("names the rules that filter nothing instead of saying no group goes unfiltered", () => {
    expect(SWITCH.rulesSub(7, 2, 1, "UniFi Network")).toBe("5 of 7 rules carry over as they are. 1 rule filters nothing on UniFi Network until you change it.");
    expect(SWITCH.rulesSub(7, 2, 2, "UniFi Network")).toBe("5 of 7 rules carry over as they are. 2 rules filter nothing on UniFi Network until you change them.");
    expect(SWITCH.rulesSub(1, 1, 1, "UniFi Network")).toBe("Your rule changes. It filters nothing on UniFi Network until you change it.");
  });
});
