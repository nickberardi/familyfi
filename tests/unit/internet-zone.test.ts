import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { groupMonogram, internetMarkLook, internetRuleState, personMonogram } from "@/lib/internet-zone";
import type { InternetWindow } from "@/lib/rule-windows";
import type { Rule } from "@/lib/rules";

const TZ = "America/New_York";
// Monday 28 September 2026 is EDT, UTC−4.
const at = (local: string) => new Date(`${local}-04:00`);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const bedtime: InternetWindow = { name: "", days: EVERY_DAY, start: "22:00", end: "06:00", ruleName: "Bedtime" };

const group = (patch: Partial<{ name: string; deviceCount: number; suspension: { active: boolean; until: string | null; by: null }; allowance: { active: boolean; until: string | null; by: null } }> = {}) => ({
  name: "A child group",
  deviceCount: 2,
  suspension: { active: false, until: null, by: null },
  allowance: { active: false, until: null, by: null },
  ...patch,
});

describe("internet mark", () => {
  it("marks a closed card's internet as Blocked, On, Off or No rule, in token names", () => {
    const noon = at("2026-09-28T12:00:00");
    expect(internetMarkLook(group({ suspension: { active: true, until: null, by: null } }), [], TZ, noon, undefined, ENGLISH)).toMatchObject({ word: "Blocked", fill: "paused" });
    // A window on now blocks the internet, as the badge says: Blocked, never Off.
    expect(internetMarkLook(group(), [bedtime], TZ, at("2026-09-28T23:00:00"), undefined, ENGLISH)).toMatchObject({ word: "Blocked", fill: "accent" });
    // Off means the internet rule is switched off; one paused or lifted for now leaves it On.
    expect(internetMarkLook(group(), [], TZ, noon, "off", ENGLISH)).toEqual({ word: "Off", fill: "field-soft", ink: "ink-3", wordInk: "ink-2", border: "none" });
    expect(internetMarkLook(group(), [], TZ, noon, "lifted", ENGLISH)).toMatchObject({ word: "On", fill: "field" });
    expect(internetMarkLook(group(), [bedtime], TZ, noon, undefined, ENGLISH)).toMatchObject({ word: "On", fill: "field" });
    expect(internetMarkLook(group(), [], TZ, noon, undefined, ENGLISH)).toEqual({ word: "No rule", fill: null, ink: "ink-3", wordInk: "ink-2", border: "dashed" });
  });

  it("says whether a group's internet rules are none, all switched off, or on but lifted", () => {
    const internet = (id: string, enabled: boolean, groupIds = ["g1"]): Rule => ({
      id, name: id, kind: "internet", scope: "group", groupIds, enabled,
      pause: { active: false, until: null, kind: "pause", by: null }, groupPauses: [], mode: "always", windows: [],
      useGeneratedName: false, policyNames: [], builtIn: null,
    });
    expect(internetRuleState([], "g1")).toBe("none");
    expect(internetRuleState([internet("r1", true, ["g2"])], "g1")).toBe("none");
    expect(internetRuleState([internet("r1", false)], "g1")).toBe("off");
    expect(internetRuleState([internet("r1", false), internet("r2", true)], "g1")).toBe("lifted");
  });

  it("uses a group's own monogram, else the first two letters of its name, at most four", () => {
    expect(groupMonogram({ monogram: null, name: "Printers" })).toBe("Pr");
    expect(groupMonogram({ monogram: "TVROOM", name: "Living room" })).toBe("TVRO");
    expect(personMonogram({ monogram: null, name: " emma" })).toBe("E");
    expect(personMonogram({ monogram: "EJ", name: "Emma" })).toBe("EJ");
  });
});
