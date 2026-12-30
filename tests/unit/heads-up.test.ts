import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { GroupDay } from "@/lib/child-day";
import { headsUpWords, headsUpBlocks, headsUpNotices, headsUpTimeline } from "@/lib/heads-up";

const HEADS_UP_WORDS = headsUpWords(ENGLISH);

const ZONE = "America/New_York";
// Monday 16 November 2026, 8 PM in New York (UTC-5).
const MONDAY_EVENING = new Date("2026-11-17T01:00:00Z");
const at = (iso: string) => new Date(iso).toISOString();

const me = (patch: Partial<GroupDay> = {}): GroupDay => ({
  group: { id: "g1", name: "Emma" },
  timezone: ZONE,
  pause: null,
  allowance: null,
  windows: [],
  alwaysOn: [],
  askAheadMinutes: 5,
  ...patch,
});
const bedtime = (allowed: { by: string | null; until: string } | null = null) => ({
  ruleId: "r1",
  ruleName: "Nights",
  name: "Bedtime",
  days: [0, 1, 2, 3, 4, 5, 6],
  start: "21:00",
  end: "07:00",
  allowed,
});

describe("the heads-up before a block starts or ends", () => {
  it("plans each night's bedtime on the household's clock", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 2);
    expect(blocks.map((block) => [block.name, at(block.from.toISOString()), block.to?.toISOString()])).toEqual([
      ["Bedtime", "2026-11-17T02:00:00.000Z", "2026-11-17T12:00:00.000Z"],
      ["Bedtime", "2026-11-18T02:00:00.000Z", "2026-11-18T12:00:00.000Z"],
    ]);
  });

  it("says five minutes ahead when bedtime starts and when it ends, in the household's time", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1);
    const notices = headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map(({ at, kind, title, body }) => ({ at: at.toISOString(), kind, title, body }))).toEqual([
      {
        at: "2026-11-17T01:55:00.000Z",
        kind: "start",
        title: "Bedtime starts in 5 minutes",
        body: "Save your game and finish your messages. Your apps are blocked at 9 PM.",
      },
      { at: "2026-11-17T11:55:00.000Z", kind: "end", title: "Bedtime ends in 5 minutes", body: "Your apps are back at 7 AM." },
    ]);
  });

  it("speaks of the internet when the phone's apps are not covered", () => {
    const notices = headsUpNotices(headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1), MONDAY_EVENING, ZONE, "internet", undefined, ENGLISH);
    expect(notices.map((notice) => notice.body)).toEqual([
      "Save your game and finish your messages. Your internet is blocked at 9 PM.",
      "Your internet is back at 7 AM.",
    ]);
  });

  it("tells the end of extra time a parent gave, not the window's own start", () => {
    // Bedtime started at 9 PM; a parent said yes to 30 more minutes at 9:00, so it is back at 9:30.
    const now = new Date("2026-11-17T02:10:00Z");
    const blocks = headsUpBlocks(me({ windows: [bedtime({ by: "Nick", until: "2026-11-17T02:30:00Z" })] }), now, 1);
    expect(blocks[0]).toMatchObject({ name: "Bedtime", afterExtraTime: true });
    expect(blocks[0]!.from.toISOString()).toBe("2026-11-17T02:30:00.000Z");
    const [first] = headsUpNotices(blocks, now, ZONE, "apps", undefined, ENGLISH);
    expect(first).toMatchObject({ kind: "start", title: "Your extra time ends in 5 minutes", body: "Bedtime is back on. Your apps are blocked at 9:30 PM." });
  });

  it("gives every notice a title by the clock, for a phone that posts it late", () => {
    const notices = headsUpNotices(headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1), MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map((notice) => notice.lateTitle)).toEqual(["Bedtime starts at 9 PM", "Bedtime ends at 7 AM"]);
    const now = new Date("2026-11-17T02:10:00Z");
    const extra = headsUpBlocks(me({ windows: [bedtime({ by: "Nick", until: "2026-11-17T02:30:00Z" })] }), now, 1);
    expect(headsUpNotices(extra, now, ZONE, "apps", undefined, ENGLISH)[0]!.lateTitle).toBe("Your extra time ends at 9:30 PM");
    const paused = headsUpBlocks(me({ pause: { by: "Nick", until: "2026-11-17T01:30:00Z" } }), MONDAY_EVENING, 1);
    expect(headsUpNotices(paused, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH)[0]!.lateTitle).toBe("You're unblocked at 8:30 PM");
  });

  it("comes as long before as the household chose, and not at all when it is off", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1);
    const [first] = headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", 10, ENGLISH);
    expect(first).toMatchObject({ title: "Bedtime starts in 10 minutes" });
    expect(first!.at.toISOString()).toBe("2026-11-17T01:50:00.000Z");
    expect(headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", 0, ENGLISH)).toEqual([]);
  });

  it("tells the end of a pause's break, and the pause's own end after it", () => {
    // Paused until 9 PM; a parent said yes to 30 minutes at 8 PM, so the pause is back at 8:30.
    const day = me({ pauseBreak: { by: "Nick", until: "2026-11-17T01:30:00Z", pauseUntil: "2026-11-17T02:00:00Z" } });
    const blocks = headsUpBlocks(day, MONDAY_EVENING, 1);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ name: "Blocked", pause: true, afterExtraTime: true, to: new Date("2026-11-17T02:00:00Z") });
    expect(blocks[0]!.from.toISOString()).toBe("2026-11-17T01:30:00.000Z");
    const notices = headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map(({ kind, title, body }) => [kind, title, body])).toEqual([
      ["start", "Your extra time ends in 5 minutes", "You're blocked again at 8:30 PM."],
      ["end", "You're unblocked in 5 minutes", "Your apps are back at 9 PM."],
    ]);
    // The widget names the block still to come as coming back, never as one on now.
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map(({ blocked, title, line, short }) => [blocked, title, line, short]).slice(0, 2)).toEqual([
      [false, "Blocked again", "Starts at 8:30 PM", "Blocked again in"],
      [true, "Blocked", "Ends at 9 PM", "Unblocked in"],
    ]);
  });

  it("gives nothing for a start already passed, and only the end of a pause", () => {
    const blocks = headsUpBlocks(me({ pause: { by: "Nick", until: "2026-11-17T01:30:00Z" } }), MONDAY_EVENING, 1);
    const notices = headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map(({ kind, title }) => [kind, title])).toEqual([["end", "You're unblocked in 5 minutes"]]);
  });

  it("gives no notice for a change less than five minutes away", () => {
    const now = new Date("2026-11-17T01:57:00Z");
    const notices = headsUpNotices(headsUpBlocks(me({ windows: [bedtime()] }), now, 1), now, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map((notice) => notice.kind)).toEqual(["end"]);
  });

  it("joins a pause that runs into bedtime into one block named for the pause", () => {
    const blocks = headsUpBlocks(me({ pause: { by: "Nick", until: "2026-11-17T02:30:00Z" }, windows: [bedtime()] }), MONDAY_EVENING, 1);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ name: "Blocked", pause: true, endName: "Bedtime", endPause: false });
    expect(blocks[0]!.to?.toISOString()).toBe("2026-11-17T12:00:00.000Z");
    // It ends as Bedtime, not as the pause that was over at 9:30 PM.
    const notices = headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH);
    expect(notices.map((notice) => notice.title)).toEqual(["Bedtime ends in 5 minutes"]);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map(({ from, title, pause }) => [from.toISOString(), title, pause])).toEqual([
      ["2026-11-17T01:00:00.000Z", "Blocked", true],
      ["2026-11-17T02:30:00.000Z", "Bedtime", false],
      ["2026-11-17T12:00:00.000Z", "Not blocked", false],
    ]);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map((entry) => entry.short)).toEqual(["Bedtime ends in", "Bedtime ends in", "Not blocked · Nothing planned"]);
  });

  it("names a chain of blocks by the pause until it ends, then by what ends the chain", () => {
    const homework = { ...bedtime(), ruleId: "r2", ruleName: "School", name: "Homework", start: "21:00", end: "22:30" };
    const day = me({ pause: { by: "Nick", until: "2026-11-17T02:30:00Z" }, windows: [homework, { ...bedtime(), start: "22:00" }] });
    const blocks = headsUpBlocks(day, MONDAY_EVENING, 1);
    expect(blocks).toHaveLength(1);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map(({ from, title }) => [from.toISOString(), title])).toEqual([
      ["2026-11-17T01:00:00.000Z", "Blocked"],
      ["2026-11-17T02:30:00.000Z", "Bedtime"],
      ["2026-11-17T12:00:00.000Z", "Not blocked"],
    ]);
  });

  it("gives the widget what comes next, then what is under way, then open", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map(({ from, blocked, title, line, until, ask }) => [from.toISOString(), blocked, title, line, until?.toISOString() ?? null, ask])).toEqual([
      ["2026-11-17T01:00:00.000Z", false, "Bedtime", "Starts at 9 PM", "2026-11-17T02:00:00.000Z", true],
      ["2026-11-17T02:00:00.000Z", true, "Bedtime", "Ends at 7 AM", "2026-11-17T12:00:00.000Z", false],
      ["2026-11-17T12:00:00.000Z", false, "Not blocked", "Nothing planned", null, false],
    ]);
  });

  it("says the widget is not up to date when the plan runs out and windows go on", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime()] }), MONDAY_EVENING, 1);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, true, ENGLISH).at(-1)).toMatchObject({ title: HEADS_UP_WORDS.unknownTitle, line: HEADS_UP_WORDS.unknownLine, until: null, unknown: true });
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).at(-1)).toMatchObject({ title: "Not blocked", unknown: false });
  });

  it("offers no ask on a countdown to the end of extra time", () => {
    const now = new Date("2026-11-17T02:10:00Z");
    const blocks = headsUpBlocks(me({ windows: [bedtime({ by: "Nick", until: "2026-11-17T02:30:00Z" })] }), now, 1);
    expect(headsUpTimeline(blocks, now, ZONE, undefined, ENGLISH)[0]).toMatchObject({ blocked: false, title: "Bedtime", ask: false });
  });

  it("stops the widget at a block with no end", () => {
    const blocks = headsUpBlocks(me({ pause: { by: "Nick", until: null }, windows: [bedtime()] }), MONDAY_EVENING, 1);
    expect(headsUpTimeline(blocks, MONDAY_EVENING, ZONE, undefined, ENGLISH).map(({ blocked, title, line }) => [blocked, title, line])).toEqual([[true, "Blocked", "No end time"]]);
    expect(headsUpNotices(blocks, MONDAY_EVENING, ZONE, "apps", undefined, ENGLISH)).toEqual([]);
  });
});
