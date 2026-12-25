// A small made-up household for previews and mocks: one child, four rules, two Screen Time profiles.
// The moment is fixed (Thursday 4:30 PM in New York, Homework blocking) so a preview never changes.
import type { Group } from "@/lib/types";
import type { Rule } from "@/lib/rules";
import type { ScreenTime } from "@/lib/screen-time-profiles";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

function rule(overrides: Partial<Rule>): Rule {
  return {
    id: "r",
    name: "Rule",
    kind: "category",
    scope: "group",
    groupIds: ["g-sam"],
    networkIds: [],
    targetIds: [],
    domains: [],
    countries: [],
    blockPrivateRelay: false,
    openDns: [],
    enabled: true,
    pause: { active: false, until: null, kind: "pause", by: null },
    groupPauses: [],
    mode: "scheduled",
    windows: [],
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...overrides,
  };
}

const group: Group = {
  id: "g-sam",
  kind: "family",
  name: "Sam",
  monogram: "S",
  familyRole: "teen",
  deviceCount: 2,
  suspension: { active: false, until: null, by: null },
  allowance: { active: false, until: null, by: null },
  internetRuleIds: ["r-night"],
  dohOverrideUrl: null,
  access: "available",
};

const rules: Rule[] = [
  rule({ id: "r-homework", name: "Homework time", targetIds: [4, 24], windows: [{ id: "h1", name: "After school", days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00" }] }),
  rule({ id: "r-video", name: "Streaming TV", targetIds: [4], windows: [{ id: "v1", name: "", days: EVERY_DAY, start: "20:00", end: "22:00" }] }),
  rule({ id: "r-night", name: "Bedtime", kind: "internet", windows: [{ id: "n1", name: "Overnight", days: EVERY_DAY, start: "22:00", end: "07:00" }] }),
  rule({ id: "r-games", name: "Games", kind: "app", mode: "always", targetIds: [] }),
];

const screenTime: ScreenTime = {
  profiles: [
    { id: "p-homework", name: "Homework", mode: "allowOnly", counts: { apps: 4, categories: 0, websites: 0 }, ruleIds: ["r-homework"] },
    { id: "p-bedtime", name: "Bedtime", mode: "block", counts: { apps: 6, categories: 2, websites: 1 }, ruleIds: ["r-night"] },
    { id: "p-dinner", name: "Dinner", mode: "block", counts: { apps: 0, categories: 0, websites: 0 }, ruleIds: [] },
  ],
  alwaysAllowed: { counts: { apps: 3, categories: 0, websites: 0 } },
};

export const demo = {
  timezone: "America/New_York",
  now: new Date("2026-10-15T20:30:00Z"),
  group,
  rules,
  screenTime,
  catalogNames: new Map([["category:4", "Video Streaming"], ["category:24", "Social Networks"]]),
};
