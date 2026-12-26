import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { MeRoutineReport } from "@/lib/me-protection";
import { routinePatternOf, type RoutinePattern } from "@/lib/routine-pattern";
import type { Rule } from "@/lib/rules";
import { refusedRoutines, routineCardView, routinePhoneStatus, routineStillOnLine } from "@/lib/routine-status";

const ZONE = "America/New_York";
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
// Monday 4 January 2027, 9:30 PM in New York: Bedtime (9 PM–7 AM) is on.
const NOW = new Date("2027-01-05T02:30:00.000Z");

const pattern: RoutinePattern = {
  routines: [
    { ruleId: "bedtime", name: "Bedtime", always: false, windows: [{ days: EVERY_DAY, start: "21:00", end: "07:00" }], effect: { kind: "profile", profileId: "night" } },
    { ruleId: "homework", name: "Homework", always: false, windows: [{ days: EVERY_DAY, start: "16:00", end: "23:00" }], effect: { kind: "profile", profileId: "study" } },
  ],
  overrides: [],
  profiles: {},
  always: null,
};

function report(overrides: Partial<MeRoutineReport> = {}): MeRoutineReport {
  return { appliedAt: "2027-01-05T02:02:00.000Z", refused: [], unmatched: [], authorization: "child", notices: "allowed", ...overrides };
}

const phone = { id: "p1", displayName: "Sam’s iPhone" };

function view(device: { routineReport: MeRoutineReport | null; routineSentAt: string | null }, using: RoutinePattern = pattern) {
  return routineCardView({ child: "Sam", phones: [{ ...phone, ...device }], pattern: using, now: NOW, timeZone: ZONE, alertsOff: false, words: ENGLISH });
}

describe("routinePhoneStatus", () => {
  it("shows nothing for a phone that never reported", () => {
    expect(routinePhoneStatus({ routineReport: null, routineSentAt: "2027-01-05T02:00:00.000Z" }, pattern, NOW, ZONE)).toEqual([]);
  });

  it("is applied once the report is as new as the send, in whole seconds", () => {
    const statuses = routinePhoneStatus({ routineReport: report({ appliedAt: "2027-01-05T02:02:00.000Z" }), routineSentAt: "2027-01-05T02:02:00.700Z" }, pattern, NOW, ZONE);
    expect(statuses).toEqual([
      {
        kind: "applied",
        on: [
          { kind: "rule", ruleId: "bedtime", name: "Bedtime", until: "2027-01-05T12:00:00.000Z" },
          { kind: "rule", ruleId: "homework", name: "Homework", until: "2027-01-05T04:00:00.000Z" },
        ],
        since: "2027-01-05T02:02:00.000Z",
      },
    ]);
  });

  it("is applied with no send recorded, since when the latest rule on started", () => {
    const [status] = routinePhoneStatus({ routineReport: report({ appliedAt: "2027-01-04T18:00:00.000Z" }), routineSentAt: null }, pattern, NOW, ZONE);
    // Bedtime started at 9 PM, after the change the phone applied.
    expect(status).toMatchObject({ kind: "applied", since: "2027-01-05T02:00:00.000Z" });
  });

  it("is pending while the report is older than the send", () => {
    expect(routinePhoneStatus({ routineReport: report({ appliedAt: "2027-01-04T21:11:00.000Z" }), routineSentAt: "2027-01-04T21:12:00.000Z" }, pattern, NOW, ZONE)).toEqual([
      { kind: "pending", since: "2027-01-04T21:12:00.000Z" },
    ]);
  });

  it("lists refused rules still in the routine, unmatched profiles, its own device and notifications off", () => {
    const statuses = routinePhoneStatus(
      { routineReport: report({ refused: ["homework", "gone"], unmatched: ["study"], authorization: "individual", notices: "denied" }), routineSentAt: null },
      pattern,
      NOW,
      ZONE,
    );
    expect(statuses.map((status) => status.kind)).toEqual(["ownDevice", "refused", "unmatched", "noNotices"]);
    expect(statuses[1]).toEqual({ kind: "refused", ruleIds: ["homework"] });
    expect(statuses[2]).toEqual({ kind: "unmatched", profileIds: ["study"] });
  });
});

describe("refusedRoutines", () => {
  it("is the card's order: as the phone listed them, once each, only rules still in the routine", () => {
    expect(refusedRoutines(["homework", "gone", "bedtime", "homework"], pattern).map((routine) => routine.name)).toEqual(["Homework", "Bedtime"]);
    expect(refusedRoutines(["gone"], pattern)).toEqual([]);
  });
});

describe("routineCardView", () => {
  it("warns of a refused rule that follows a picked profile, read without its pick as the web's card reads it", () => {
    const homework: Rule = {
      id: "homework",
      name: "Homework",
      kind: "filter",
      scope: "group",
      groupIds: ["sam"],
      enabled: true,
      pause: { active: false, until: null, by: null },
      mode: "scheduled",
      windows: [{ id: "w1", name: "", days: EVERY_DAY, start: "16:00", end: "23:00" }],
      useGeneratedName: false,
      policyNames: [],
      builtIn: null,
    };
    const sam = { id: "sam", name: "Sam", suspension: { active: false, until: null, by: null }, allowance: { active: false, until: null, by: null } };
    // No `selection`: the card loads Screen Time without picks. No settings either.
    const screenTime = { profiles: [{ id: "study", name: "Study", mode: "block" as const, counts: { apps: 6, categories: 0, websites: 0 }, ruleIds: ["homework"], settings: {} }], alwaysAllowed: null };
    const read = routinePatternOf({ group: sam, rules: [homework], screenTime, now: NOW });
    expect(view({ routineReport: report({ refused: ["homework"] }), routineSentAt: null }, read).alerts.map((alert) => alert.title)).toEqual(["Homework didn’t start on Sam’s iPhone"]);
  });

  it("applied is quiet: only the muted line, no alert", () => {
    const quiet = view({ routineReport: report(), routineSentAt: "2027-01-05T02:02:00.000Z" }, { ...pattern, routines: [pattern.routines[0]!] });
    expect(quiet.alerts).toEqual([]);
    expect(quiet.lines).toEqual([{ text: "On Sam’s iPhone: Bedtime on since 9:02 PM", testID: "routine-applied-p1" }]);
  });

  it("joins several rules on, and says nothing with none on", () => {
    expect(view({ routineReport: report(), routineSentAt: null }).lines[0]!.text).toBe("On Sam’s iPhone: Bedtime and Homework on since 9:02 PM");
    expect(view({ routineReport: report(), routineSentAt: null }, { ...pattern, routines: [] }).lines).toEqual([]);
  });

  it("pending is a card line and never an alert", () => {
    const pending = view({ routineReport: report({ appliedAt: "2027-01-04T21:00:00.000Z" }), routineSentAt: "2027-01-04T21:12:00.000Z" });
    expect(pending.alerts).toEqual([]);
    expect(pending.lines).toEqual([{ text: "Sent to Sam’s iPhone at 4:12 PM. It confirms when Sam next opens FamilyFi Me.", testID: "routine-pending-p1" }]);
  });

  it("warns of a refused rule, one warning a rule", () => {
    expect(view({ routineReport: report({ refused: ["homework"] }), routineSentAt: null }).alerts).toEqual([
      {
        title: "Homework didn’t start on Sam’s iPhone",
        body: "Screen Time on that phone turned it down. Choose its apps again; if it still doesn’t start, choose fewer.",
        testID: "routine-refused-p1-homework",
      },
    ]);
  });

  it("unmatched profile shows on the card", () => {
    expect(view({ routineReport: report({ unmatched: ["study"] }), routineSentAt: null }).unmatched).toEqual(["study"]);
  });

  it("warns when the phone is the child's own device", () => {
    expect(view({ routineReport: report({ authorization: "individual" }), routineSentAt: null }).alerts).toEqual([
      {
        title: "Sam’s iPhone isn’t in your Family Sharing",
        body: "FamilyFi Me was allowed in Screen Time as Sam’s own device, so the apps you choose don’t reach it. Add Sam to Family Sharing as a child, then allow FamilyFi Me again on that phone.",
        testID: "routine-own-device-p1",
      },
    ]);
  });

  describe("a phone FamilyFi can't tell of a change", () => {
    const seen = (appliedAt: string, notices: MeRoutineReport["notices"] = "denied") => ({ ...phone, routineReport: report({ appliedAt, notices }), routineSentAt: "2027-01-01T00:00:00.000Z" });
    const lines = (device: ReturnType<typeof seen>, alertsOff = false, using = pattern) => routineCardView({ child: "Sam", phones: [device], pattern: using, now: NOW, timeZone: ZONE, alertsOff, words: ENGLISH }).lines;

    it("with its notifications off, says when it last got the rules and never that one is on", () => {
      expect(lines(seen("2027-01-04T21:29:00.000Z"))).toEqual([
        { text: "Notifications from FamilyFi Me are off on Sam’s iPhone. It last got the rules at 4:29 PM, and gets changes when Sam opens the app.", testID: "routine-no-notices-p1" },
      ]);
    });

    it("with the household's Alerts off, says that instead", () => {
      expect(lines(seen("2027-01-04T21:29:00.000Z", "allowed"), true)).toEqual([
        { text: "Alerts are off in Settings. Sam’s iPhone last got the rules at 4:29 PM, and gets changes when Sam opens FamilyFi Me.", testID: "routine-alerts-off-p1" },
      ]);
    });

    it("says one line with both off, and none of a change sent before", () => {
      expect(lines({ ...seen("2027-01-04T21:29:00.000Z"), routineSentAt: "2027-01-05T02:00:00.000Z" }, true).map((line) => line.testID)).toEqual(["routine-no-notices-p1"]);
    });

    it("names the day when it wasn't today, on the household's clock", () => {
      const when = (appliedAt: string) => /last got the rules (.*), and gets/.exec(lines(seen(appliedAt))[0]!.text)?.[1];
      // 12:30 AM on Monday in New York, then 11:30 PM on Sunday.
      expect(when("2027-01-04T05:30:00.000Z")).toBe("at 12:30 AM");
      expect(when("2027-01-04T04:30:00.000Z")).toBe("yesterday at 11:30 PM");
      expect(when("2026-12-30T01:00:00.000Z")).toBe("on Tuesday at 8:00 PM");
      expect(when("2026-12-29T01:00:00.000Z")).toBe("on December 28 at 8:00 PM");
    });

    it("leaves out that a rule is still on, unless another phone has the latest change", () => {
      const lifted: RoutinePattern = { ...pattern, overrides: [{ kind: "lift", ruleId: "homework", until: null }] };
      expect(lines(seen("2027-01-04T21:29:00.000Z"), false, lifted).map((line) => line.testID)).toEqual(["routine-no-notices-p1"]);
      const both = [seen("2027-01-04T21:29:00.000Z"), { id: "p2", displayName: "Sam’s iPad", routineReport: report(), routineSentAt: null }];
      expect(routineCardView({ child: "Sam", phones: both, pattern: lifted, now: NOW, timeZone: ZONE, alertsOff: false, words: ENGLISH }).lines.map((line) => line.testID)).toEqual(["routine-no-notices-p1", "routine-applied-p2", "routine-still-on"]);
      expect(view({ routineReport: null, routineSentAt: null }, lifted).lines).toEqual([]);
    });
  });
});

describe("a phone apart from its group", () => {
  it("is judged by its own routine, the others by the group's", () => {
    const own: RoutinePattern = { ...pattern, overrides: pattern.routines.map((routine) => ({ kind: "lift", ruleId: routine.ruleId, until: null })) };
    const phones = [
      { id: "p1", displayName: "Sam’s iPhone", routineReport: report(), routineSentAt: null, pattern: own },
      { id: "p2", displayName: "Sam’s iPad", routineReport: report(), routineSentAt: null },
    ];
    const { lines } = routineCardView({ child: "Sam", phones, pattern, now: NOW, timeZone: ZONE, alertsOff: false, words: ENGLISH });
    expect(lines.map((line) => line.testID)).toEqual(["routine-applied-p2"]);
  });
});

describe("routineStillOnLine", () => {
  it('"Homework paused. Bedtime is still on." for a lift plus an on routine', () => {
    const lifted: RoutinePattern = { ...pattern, overrides: [{ kind: "lift", ruleId: "homework", until: "2027-01-05T04:00:00.000Z" }] };
    expect(routineStillOnLine(lifted, NOW, ZONE, ENGLISH)).toBe("Homework paused. Bedtime is still on.");
    expect(view({ routineReport: report(), routineSentAt: null }, lifted).lines.at(-1)).toEqual({ text: "Homework paused. Bedtime is still on.", testID: "routine-still-on" });
  });

  it("says nothing with no lift, a lift that ended, or nothing else on", () => {
    expect(routineStillOnLine(pattern, NOW, ZONE, ENGLISH)).toBeNull();
    expect(routineStillOnLine({ ...pattern, overrides: [{ kind: "lift", ruleId: "homework", until: "2027-01-05T02:00:00.000Z" }] }, NOW, ZONE, ENGLISH)).toBeNull();
    expect(
      routineStillOnLine(
        {
          ...pattern,
          overrides: [
            { kind: "lift", ruleId: "homework", until: null },
            { kind: "lift", ruleId: "bedtime", until: null },
          ],
        },
        NOW,
        ZONE,
        ENGLISH,
      ),
    ).toBeNull();
  });
});
