import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { alertActions, alertFallbackText, alertKindLabels, alertsCardCopy, alertText, meAlertFallbackText } from "@/lib/alert-copy";
import { ALERT_KINDS, isAlertKind } from "@/lib/alert-kinds";

describe("alert copy", () => {
  it("names one new device by hostname, and counts several", () => {
    expect(alertText("device.new", { n: 1, h: "Kids-iPad" }, null, ENGLISH)?.body).toBe("Kids-iPad is waiting in Unassigned.");
    expect(alertText("device.new", { n: 1 }, null, ENGLISH)?.body).toBe("A new device is waiting in Unassigned.");
    expect(alertText("device.new", { n: 1, h: "  " }, null, ENGLISH)?.body).toBe("A new device is waiting in Unassigned.");
    expect(alertText("device.new", { n: 3 }, null, ENGLISH)).toEqual({ title: "New devices", body: "3 new devices are waiting in Unassigned." });
    // Data a reader cannot use falls back to one device rather than a wrong count.
    expect(alertText("device.new", { n: "lots" }, null, ENGLISH)?.body).toBe("A new device is waiting in Unassigned.");
  });

  it("says when sync is in trouble and when it is back", () => {
    expect(alertText("sync.down", {}, null, ENGLISH)?.body).toBe("Your rules may not apply until FamilyFi reaches it again.");
    expect(alertText("sync.up", {}, null, ENGLISH)?.body).toBe("FamilyFi can reach your gateway again.");
  });

  it("says what a yes gives only while the length asked fits before the block ends", () => {
    const now = new Date("2026-11-22T02:00:00Z");
    const clock = { timeZone: "UTC", now };
    const at = (minutes: number) => now.getTime() / 1000 + minutes * 60;
    const body = (data: Record<string, unknown>) => alertText("ask.new", { n: "Sam", m: 30, ...data }, clock, ENGLISH)?.body;
    const answer = "Open FamilyFi to answer.";
    const bedtime = "Yes lifts all of Bedtime for Sam for 30 minutes.";
    expect(body({ a: "rule", r: "Bedtime", e: at(30) })).toBe(bedtime);
    expect(body({ a: "rule", r: "Bedtime", e: at(29) })).toBe(answer);
    // Counted from the window's start for one still to come.
    expect(body({ a: "rule", r: "Bedtime", w: at(5), e: at(34) })).toBe(answer);
    expect(body({ a: "rule", r: "Bedtime", w: at(5), e: at(35) })).toBe(bedtime);
    // A pause that ends with the length is only ended.
    expect(body({ a: "pause", e: at(31) })).toBe("Yes unblocks Sam for 30 minutes.");
    expect(body({ a: "pause", e: at(30) })).toBe(answer);
    expect(alertText("ask.new", { a: "rule", r: "Bedtime", m: 30 }, null, ENGLISH)?.body).toBe("Yes lifts all of Bedtime for your child for 30 minutes.");
  });

  it("says who asked for more time, and for what", () => {
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "pause" }, null, ENGLISH)).toEqual({ title: "Sam asked to be unblocked", body: "Open FamilyFi to answer." });
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "rule", r: "Bedtime", m: 30 }, null, ENGLISH)).toEqual({
      title: "Sam asked for 30 more minutes",
      body: "Yes lifts all of Bedtime for Sam for 30 minutes.",
    });
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "rule", r: "Homework", m: 90 }, null, ENGLISH)).toEqual({ title: "Sam asked for 1 hour 30 minutes more", body: "Yes lifts all of Homework for Sam for 1 hour 30 minutes." });
    expect(alertText("ask.new", { n: "Sam", a: "rule", r: "Bedtime" }, null, ENGLISH)?.body).toBe("Open FamilyFi to answer.");
    // On a shared Thing: the child, and the Thing they asked about.
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "pause" }, null, ENGLISH)).toEqual({ title: "Cassie asked to unblock TV", body: "Open FamilyFi to answer." });
    // An ask to unblock for a length says how long.
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "pause", m: 120 }, null, ENGLISH)).toEqual({ title: "Cassie asked to unblock TV for 2 hours", body: "Yes unblocks TV for 2 hours." });
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "pause", m: 30 }, null, ENGLISH)).toEqual({ title: "Sam asked to be unblocked for 30 minutes", body: "Yes unblocks Sam for 30 minutes." });
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "rule", r: "TV downtime", m: 30 }, null, ENGLISH)).toEqual({ title: "Cassie asked for 30 more minutes on TV", body: "Yes lifts all of TV downtime on TV for 30 minutes." });
    // Data a reader cannot use still makes a sentence.
    expect(alertText("ask.new", { a: "rule", m: "lots" }, null, ENGLISH)).toEqual({ title: "Your child asked for more time", body: "Open FamilyFi to answer." });
  });

  it("says which child's phone lost Screen Time or went quiet", () => {
    expect(alertText("me.protection", { p: "Cassie's iPad", n: "Cassie" }, null, ENGLISH)).toEqual({
      title: "Screen Time is off on Cassie's iPad",
      body: "Allow FamilyFi Me in Screen Time on that phone so it can block apps.",
    });
    expect(alertText("me.protection", {}, null, ENGLISH)?.title).toBe("Screen Time is off on a FamilyFi Me phone");
    expect(alertText("me.quiet", { p: "Cassie's iPad" }, null, ENGLISH)).toEqual({
      title: "Cassie's iPad isn't checking in",
      body: "It hasn't reached FamilyFi for a day. It may be off or offline.",
    });
    expect(alertText("me.quiet", {}, null, ENGLISH)?.title).toBe("A FamilyFi Me phone isn't checking in");
    expect(alertText("ask.answered", { a: "yes", b: "Nick" }, null, ENGLISH)).toEqual({ title: "Nick said yes", body: "Open FamilyFi Me to see how long." });
    expect(alertText("ask.answered", { a: "yes" }, null, ENGLISH)).toEqual({ title: "You got a yes", body: "Open FamilyFi Me to see how long." });
    expect(alertText("ask.answered", { a: "no", b: "Nick" }, null, ENGLISH)).toEqual({ title: "Nick said not this time", body: "Open FamilyFi Me to see when you can ask again." });
    expect(alertText("ask.answered", { a: "no" }, null, ENGLISH)?.title).toBe("Not this time");
    expect(alertText("routine.changed", { overrides: [] }, null, ENGLISH)).toEqual({ title: "Your routine changed", body: "Open FamilyFi Me to see what changed." });
  });

  it("names a routine change it can tell for sure, on the phone's clock", () => {
    // The phone held no override before this push.
    const clock = { timeZone: "America/New_York", now: new Date("2027-01-04T20:00:00.000Z"), previous: [] };
    const homework = { ruleId: "homework", name: "Homework", always: false, windows: [{ days: [1], start: "15:00", end: "18:00" }], effect: { kind: "covered" } };
    const lift = { kind: "lift", ruleId: "homework", until: "2027-01-04T22:00:00.000Z" };
    expect(alertText("routine.changed", { overrides: [lift], routines: [homework] }, clock, ENGLISH)).toEqual({ title: "Your routine changed", body: "Homework is paused until 5:00 PM." });
    // Tomorrow, and later in the week by its weekday.
    expect(alertText("routine.changed", { overrides: [{ ...lift, until: "2027-01-05T12:00:00.000Z" }], routines: [homework] }, clock, ENGLISH)?.body).toBe("Homework is paused until tomorrow at 7:00 AM.");
    const wednesday = { ...clock, now: new Date("2027-01-06T20:00:00.000Z") };
    expect(alertText("routine.changed", { overrides: [{ ...lift, until: "2027-01-11T22:00:00.000Z" }], routines: [homework] }, wednesday, ENGLISH)?.body).toBe("Homework is paused until Monday at 5:00 PM.");
    const fallback = "Open FamilyFi Me to see what changed.";
    // A week or more away, where "Monday" could be today's or next week's.
    expect(alertText("routine.changed", { overrides: [{ ...lift, until: "2027-01-11T22:00:00.000Z" }], routines: [homework] }, clock, ENGLISH)?.body).toBe(fallback);
    // No clock, routines left out, two changes, a pause, no end, an end past.
    expect(alertText("routine.changed", { overrides: [lift], routines: [homework] }, null, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [lift] }, clock, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [lift, { ...lift, ruleId: "bedtime" }], routines: [homework] }, clock, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [{ kind: "pause", from: null, until: lift.until }], routines: [homework] }, clock, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [{ ...lift, until: null }], routines: [homework] }, clock, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [{ ...lift, until: "2027-01-04T19:00:00.000Z" }], routines: [homework] }, clock, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", { overrides: [lift], routines: [{ ...homework, ruleId: "other" }] }, clock, ENGLISH)?.body).toBe(fallback);
  });

  it("names a routine change only from what the phone held before the push", () => {
    const now = new Date("2027-01-04T20:00:00.000Z");
    const homework = { ruleId: "homework", name: "Homework", always: false, windows: [{ days: [1], start: "15:00", end: "18:00" }], effect: { kind: "covered" } };
    const lift = { kind: "lift" as const, ruleId: "homework", until: "2027-01-04T22:00:00.000Z" };
    const data = { overrides: [lift], routines: [homework] };
    const fallback = "Open FamilyFi Me to see what changed.";
    // Nothing held to compare with (the web, or a phone that kept nothing): never named.
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now }, ENGLISH)?.body).toBe(fallback);
    // A lift the phone already held, sent again with a pick edit: no override is new.
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now, previous: [lift] }, ENGLISH)?.body).toBe(fallback);
    // One new lift beside one the phone held: named.
    const bedtime = { kind: "lift" as const, ruleId: "bedtime", until: null };
    expect(alertText("routine.changed", { ...data, overrides: [bedtime, lift] }, { timeZone: "America/New_York", now, previous: [bedtime] }, ENGLISH)?.body).toBe("Homework is paused until 5:00 PM.");
    // The same rule's lift moved later: named with its new end.
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now, previous: [{ ...lift, until: "2027-01-04T21:00:00.000Z" }] }, ENGLISH)?.body).toBe("Homework is paused until 5:00 PM.");
    // One the phone held that has ended since is no change.
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now, previous: [{ ...bedtime, until: "2027-01-04T19:00:00.000Z" }] }, ENGLISH)?.body).toBe("Homework is paused until 5:00 PM.");
    // Another override gone before its end (a pause lifted early): two changes.
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now, previous: [{ kind: "pause" as const, from: null, until: null }] }, ENGLISH)?.body).toBe(fallback);
    expect(alertText("routine.changed", data, { timeZone: "America/New_York", now, previous: [bedtime] }, ENGLISH)?.body).toBe(fallback);
  });

  it("tells parents a rule didn't start on a child's phone, and where to see which", () => {
    expect(alertText("me.routine", { p: "Sam’s iPhone", g: "sam", n: "Sam" }, null, ENGLISH)).toEqual({ title: "A rule didn’t start on Sam’s iPhone", body: "Open Sam’s page to see why." });
    expect(alertText("me.routine", {}, null, ENGLISH)).toEqual({ title: "A rule didn’t start on a FamilyFi Me phone", body: "Open FamilyFi to see why." });
    // `r`, the refused rule's name, leads the body when the server could name it.
    expect(alertText("me.routine", { p: "Sam’s iPhone", g: "sam", n: "Sam", r: "Homework" }, null, ENGLISH)).toEqual({
      title: "A rule didn’t start on Sam’s iPhone",
      body: "Screen Time didn’t start Homework. Open Sam’s page to see why.",
    });
    expect(alertText("me.routine", { p: "Sam’s iPhone", r: "Homework" }, null, ENGLISH)).toEqual({ title: "A rule didn’t start on Sam’s iPhone", body: "Screen Time didn’t start Homework. Open FamilyFi to see why." });
    expect(alertText("me.routine", { r: " " }, null, ENGLISH)).toEqual({ title: "A rule didn’t start on a FamilyFi Me phone", body: "Open FamilyFi to see why." });
  });

  it("says what changed in UniFi, what Checkup found and which FamilyFi is ready or installed", () => {
    expect(alertText("gateway.changed", { r: "Bedtime" }, null, ENGLISH)).toEqual({
      title: "Rule changed in UniFi",
      body: "Checkup shows what someone changed in Bedtime.",
    });
    expect(alertText("gateway.changed", {}, null, ENGLISH)?.body).toBe("Checkup shows what someone changed in one of your rules.");
    expect(alertText("checkup.problem", { n: 1 }, null, ENGLISH)).toEqual({ title: "Checkup found a problem", body: "Open Checkup to fix it." });
    expect(alertText("checkup.problem", { n: 2 }, null, ENGLISH)).toEqual({ title: "Checkup found 2 problems", body: "Open Checkup to fix them." });
    expect(alertText("update.ready", { v: "2.3.0" }, null, ENGLISH)).toEqual({ title: "FamilyFi update ready", body: "FamilyFi 2.3.0 is ready to install." });
    expect(alertText("update.ready", {}, null, ENGLISH)?.body).toBe("A FamilyFi update is ready to install.");
    expect(alertText("update.installed", { v: "2.3.0" }, null, ENGLISH)).toEqual({ title: "FamilyFi updated", body: "FamilyFi is now on 2.3.0." });
    expect(alertText("update.installed", {}, null, ENGLISH)?.body).toBe("FamilyFi installed its update.");
  });

  it("has words for every kind, and none for a kind it does not know", () => {
    for (const kind of ALERT_KINDS) {
      expect(alertText(kind, { n: 1 }, null, ENGLISH), kind).not.toBeNull();
      expect(alertKindLabels(ENGLISH)[kind], kind).toBeTruthy();
    }
    expect(alertText("pause.ending", {}, null, ENGLISH)).toBeNull();
    for (const kind of Object.keys(alertActions(ENGLISH))) expect(ALERT_KINDS, kind).toContain(kind);
    expect(isAlertKind("pause.ending")).toBe(false);
  });

  it("names the asks and FamilyFi Me rows by what they are about, never a child", () => {
    expect(alertKindLabels(ENGLISH)["ask.new"]).toBe("Asks for more time");
    expect(alertKindLabels(ENGLISH)["me.protection"]).toBe("Screen Time off on a FamilyFi Me phone");
    expect(alertKindLabels(ENGLISH)["me.quiet"]).toBe("FamilyFi Me phone not checking in");
    expect(alertKindLabels(ENGLISH)["me.routine"]).toBe("A rule didn’t start on a FamilyFi Me phone");
    expect(alertKindLabels(ENGLISH)["routine.changed"]).toBe("When your routine changes");
  });

  it("says Unassigned to parents, never quarantined", () => {
    const words = JSON.stringify([alertFallbackText(ENGLISH), meAlertFallbackText(ENGLISH), alertActions(ENGLISH), alertKindLabels(ENGLISH), alertsCardCopy(ENGLISH), ...ALERT_KINDS.map((kind) => alertText(kind, { n: 2 }, null, ENGLISH))]);
    expect(words.toLowerCase()).not.toContain("quarantin");
  });
});
