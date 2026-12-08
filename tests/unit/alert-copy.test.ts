import { describe, expect, it } from "vitest";
import { ALERT_ACTIONS, ALERT_FALLBACK_TEXT, ALERT_KIND_LABELS, ALERTS_CARD_COPY, alertText, ME_ALERT_FALLBACK_TEXT } from "@/lib/alert-copy";
import { ALERT_KINDS, isAlertKind } from "@/lib/alert-kinds";

describe("alert copy", () => {
  it("names one new device by hostname, and counts several", () => {
    expect(alertText("device.new", { n: 1, h: "Kids-iPad" })?.body).toBe("Kids-iPad is waiting in Unassigned.");
    expect(alertText("device.new", { n: 1 })?.body).toBe("A new device is waiting in Unassigned.");
    expect(alertText("device.new", { n: 1, h: "  " })?.body).toBe("A new device is waiting in Unassigned.");
    expect(alertText("device.new", { n: 3 })).toEqual({ title: "New devices", body: "3 new devices are waiting in Unassigned." });
    // Data a reader cannot use falls back to one device rather than a wrong count.
    expect(alertText("device.new", { n: "lots" })?.body).toBe("A new device is waiting in Unassigned.");
  });

  it("says when sync is in trouble and when it is back", () => {
    expect(alertText("sync.down", {})?.body).toBe("Your rules may not apply until FamilyFi reaches it again.");
    expect(alertText("sync.down", { r: "not_authorised" })).toEqual({ title: "Gateway key refused", body: "Create a new API key in UniFi and paste it in Settings › Gateway." });
    expect(alertText("sync.down", { r: "unreachable", g: ["Sam", "Cassie"] })).toEqual({ title: "Can't reach your gateway", body: "FamilyFi can't check or change filtering for Sam and Cassie." });
    expect(alertText("sync.down", { g: ["Sam", " ", 3], m: 1 })?.body).toBe("FamilyFi can't check or change filtering for Sam and 1 more.");
    // Data a reader cannot use falls back to the plain alert.
    expect(alertText("sync.down", { g: "Sam", m: -1 })?.body).toBe("Your rules may not apply until FamilyFi reaches it again.");
    expect(alertText("sync.up", {})?.body).toBe("FamilyFi can reach your gateway again.");
  });

  it("says who asked for more time, and for what", () => {
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "pause" })).toEqual({ title: "Sam asked to be unpaused", body: "Open FamilyFi to answer." });
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "rule", r: "Bedtime", m: 30 })).toEqual({
      title: "Sam asked for more time",
      body: "30 minutes off Bedtime.",
    });
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "rule", r: "Homework", m: 90 })?.body).toBe("1 hour 30 minutes off Homework.");
    expect(alertText("ask.new", { n: "Sam", a: "rule", r: "Bedtime" })?.body).toBe("Time off Bedtime.");
    // On a shared Thing: the child, and the Thing they asked about.
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "pause" })).toEqual({ title: "Cassie asked to unblock TV", body: "Open FamilyFi to answer." });
    // An ask to unblock for a length says how long.
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "pause", m: 120 })?.title).toBe("Cassie asked to unblock TV for 2 hours");
    expect(alertText("ask.new", { g: "g1", n: "Sam", a: "pause", m: 30 })?.title).toBe("Sam asked to be unpaused for 30 minutes");
    expect(alertText("ask.new", { g: "tv", n: "Cassie", t: "TV", a: "rule", r: "TV downtime", m: 30 })).toEqual({ title: "Cassie asked for more time on TV", body: "30 minutes off TV downtime." });
    // Data a reader cannot use still makes a sentence.
    expect(alertText("ask.new", { a: "rule", m: "lots" })).toEqual({ title: "Your child asked for more time", body: "Open FamilyFi to answer." });
  });

  it("says which child's phone lost Screen Time or went quiet", () => {
    expect(alertText("me.protection", { p: "Cassie's iPad", n: "Cassie" })).toEqual({
      title: "Screen Time is off on Cassie's iPad",
      body: "Allow FamilyFi Me in Screen Time on that phone so it can block apps.",
    });
    expect(alertText("me.protection", {})?.title).toBe("Screen Time is off on a FamilyFi Me phone");
    expect(alertText("me.quiet", { p: "Cassie's iPad" })).toEqual({
      title: "Cassie's iPad isn't checking in",
      body: "It hasn't reached FamilyFi for a day. It may be off or offline.",
    });
    expect(alertText("me.quiet", {})?.title).toBe("A FamilyFi Me phone isn't checking in");
    expect(alertText("ask.answered", { a: "yes", b: "Nick" })).toEqual({ title: "Nick said yes", body: "Open FamilyFi Me to see how long." });
    expect(alertText("ask.answered", { a: "yes" })).toEqual({ title: "You got a yes", body: "Open FamilyFi Me to see how long." });
    expect(alertText("ask.answered", { a: "no", b: "Nick" })).toEqual({ title: "Nick said not this time", body: "Open FamilyFi Me to see when you can ask again." });
    expect(alertText("ask.answered", { a: "no" })?.title).toBe("Not this time");
  });

  it("says what changed in UniFi, what Checkup found and which FamilyFi is ready or installed", () => {
    expect(alertText("gateway.changed", { r: "Bedtime" })).toEqual({
      title: "Rule changed in UniFi",
      body: "Checkup shows what someone changed in Bedtime.",
    });
    expect(alertText("gateway.changed", {})?.body).toBe("Checkup shows what someone changed in one of your rules.");
    expect(alertText("checkup.problem", { n: 1 })).toEqual({ title: "Checkup found a problem", body: "Open Checkup to fix it." });
    expect(alertText("checkup.problem", { n: 2 })).toEqual({ title: "Checkup found 2 problems", body: "Open Checkup to fix them." });
    expect(alertText("update.ready", { v: "2.3.0" })).toEqual({ title: "FamilyFi update ready", body: "FamilyFi 2.3.0 is ready to install." });
    expect(alertText("update.ready", {})?.body).toBe("A FamilyFi update is ready to install.");
    expect(alertText("update.installed", { v: "2.3.0" })).toEqual({ title: "FamilyFi updated", body: "FamilyFi is now on 2.3.0." });
    expect(alertText("update.installed", {})?.body).toBe("FamilyFi installed its update.");
  });

  it("has words for every kind, and none for a kind it does not know", () => {
    for (const kind of ALERT_KINDS) {
      expect(alertText(kind, { n: 1 }), kind).not.toBeNull();
      expect(ALERT_KIND_LABELS[kind], kind).toBeTruthy();
    }
    expect(alertText("pause.ending", {})).toBeNull();
    for (const kind of Object.keys(ALERT_ACTIONS)) expect(ALERT_KINDS, kind).toContain(kind);
    expect(isAlertKind("pause.ending")).toBe(false);
  });

  it("names the asks and FamilyFi Me rows by what they are about, never a child", () => {
    expect(ALERT_KIND_LABELS["ask.new"]).toBe("Asks for more time");
    expect(ALERT_KIND_LABELS["me.protection"]).toBe("Screen Time off on a FamilyFi Me phone");
    expect(ALERT_KIND_LABELS["me.quiet"]).toBe("FamilyFi Me phone not checking in");
  });

  it("says Unassigned to parents, never quarantined", () => {
    const words = JSON.stringify([ALERT_FALLBACK_TEXT, ME_ALERT_FALLBACK_TEXT, ALERT_ACTIONS, ALERT_KIND_LABELS, ALERTS_CARD_COPY, ...ALERT_KINDS.map((kind) => alertText(kind, { n: 2 }))]);
    expect(words.toLowerCase()).not.toContain("quarantin");
  });
});
