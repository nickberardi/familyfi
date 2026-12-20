import { describe, expect, it } from "vitest";
import { profilesVersion, type RoutinePattern } from "@/lib/routine-pattern";
import { needsPush, routinePushOf } from "@/lib/routine-push";

const NOW = new Date("2027-01-04T15:00:00.000Z");
const PAST = "2027-01-04T14:00:00.000Z";
const LATER = "2027-01-04T23:00:00.000Z";

function pattern(overrides: Partial<RoutinePattern> = {}): RoutinePattern {
  return {
    routines: [
      {
        ruleId: "bedtime",
        name: "Bedtime",
        always: false,
        windows: [
          { days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" },
        ],
        effect: { kind: "profile", profileId: "sleep" },
      },
    ],
    overrides: [],
    profiles: {
      sleep: {
        id: "sleep",
        mode: "allowOnly",
        selection: "pick",
        settings: {},
      },
    },
    always: null,
    ...overrides,
  };
}

describe("needsPush", () => {
  it("is true when nothing was ever sent", () => {
    expect(needsPush(null, pattern(), NOW)).toBe(true);
  });

  it("is false for the same pattern, as stored JSON", () => {
    expect(
      needsPush(
        JSON.parse(JSON.stringify(pattern())) as RoutinePattern,
        pattern(),
        NOW,
      ),
    ).toBe(false);
  });

  it("is false when only an expired override dropped out", () => {
    const sent = pattern({
      overrides: [{ kind: "lift", ruleId: "bedtime", until: PAST }],
    });
    expect(needsPush(sent, pattern(), NOW)).toBe(false);
  });

  it("is false when a pause's break has ended and the pause now covers from the start", () => {
    const sent = pattern({
      overrides: [{ kind: "pause", from: PAST, until: LATER }],
    });
    expect(
      needsPush(
        sent,
        pattern({ overrides: [{ kind: "pause", from: null, until: LATER }] }),
        NOW,
      ),
    ).toBe(false);
  });

  it("is true when a lift is added", () => {
    expect(
      needsPush(
        pattern(),
        pattern({
          overrides: [{ kind: "lift", ruleId: "bedtime", until: LATER }],
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("is true when a window is edited", () => {
    const edited = pattern();
    edited.routines[0].windows[0].start = "20:30";
    expect(needsPush(pattern(), edited, NOW)).toBe(true);
  });

  it("is true when a pause on a break is still to cover", () => {
    const sent = pattern({
      overrides: [{ kind: "pause", from: null, until: LATER }],
    });
    expect(
      needsPush(
        sent,
        pattern({
          overrides: [
            { kind: "pause", from: "2027-01-04T16:00:00.000Z", until: LATER },
          ],
        }),
        NOW,
      ),
    ).toBe(true);
  });
});

describe("routinePushOf", () => {
  const lifted = pattern({
    overrides: [{ kind: "lift", ruleId: "bedtime", until: LATER }],
  });

  it("carries the overrides and the routines when they fit, never the picks", () => {
    const push = routinePushOf(lifted, () => true);
    expect(push).toEqual({
      overrides: lifted.overrides,
      profiles: profilesVersion(lifted),
      routines: lifted.routines,
    });
    expect(JSON.stringify(push)).not.toContain("pick");
  });

  it("drops the routines when they would not fit, and keeps the overrides", () => {
    const tried: unknown[] = [];
    const push = routinePushOf(lifted, (candidate) => {
      tried.push(candidate);
      return !("routines" in candidate);
    });
    expect(push).toEqual({
      overrides: lifted.overrides,
      profiles: profilesVersion(lifted),
    });
    expect(tried).toEqual([
      {
        overrides: lifted.overrides,
        profiles: profilesVersion(lifted),
        routines: lifted.routines,
      },
    ]);
  });

  it("gives a different profiles version when only a profile's settings change", () => {
    const strict = pattern();
    strict.profiles.sleep.settings = { denySiri: true };
    const before = routinePushOf(pattern(), () => true);
    const after = routinePushOf(strict, () => true);
    expect(after.overrides).toEqual(before.overrides);
    expect(after.routines).toEqual(before.routines);
    expect(after.profiles).not.toBe(before.profiles);
  });

  it("gives a different profiles version when only the always-allowed pick changes", () => {
    const before = routinePushOf(pattern(), () => true);
    const after = routinePushOf(pattern({ always: "always-pick" }), () => true);
    expect(after.overrides).toEqual(before.overrides);
    expect(after.routines).toEqual(before.routines);
    expect(after.profiles).not.toBe(before.profiles);
  });

  it("gives the same profiles version for equal patterns, whatever their key order", () => {
    const reordered: RoutinePattern = {
      always: null,
      profiles: {
        sleep: {
          settings: {},
          selection: "pick",
          mode: "allowOnly",
          id: "sleep",
        },
      },
      overrides: [],
      routines: pattern().routines,
    };
    expect(profilesVersion(reordered)).toBe(profilesVersion(pattern()));
    expect(routinePushOf(reordered, () => true).profiles).toBe(
      routinePushOf(pattern(), () => true).profiles,
    );
  });
});
