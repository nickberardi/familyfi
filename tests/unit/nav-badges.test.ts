import { describe, expect, it } from "vitest";

import { ENGLISH } from "@/i18n/english";
import { NAV, navFooterCopy, SOURCE_URL, navBadge, navBadgeTone, navGroupBadge, type NavCounts } from "@/lib/nav";

const none: NavCounts = { unassignedCount: 0, familyNeedsDevices: 0, syncFailed: false, checkupProblems: 0 };

describe("navigation badges", () => {
  it("counts each destination's own notice and nothing for the rest", () => {
    const counts: NavCounts = { unassignedCount: 3, familyNeedsDevices: 2, syncFailed: true, checkupProblems: 4 };
    expect(navBadge("/devices", counts)).toBe(3);
    expect(navBadge("/family", counts)).toBe(2);
    expect(navBadge("/checkup", counts)).toBe(4);
    expect(navBadge("/sync", counts)).toBe(1);
    expect(navBadge("/rules", counts)).toBe(0);
    expect(navBadge("/sync", none)).toBe(0);
  });

  it("never draws a family member without a device or Checkup's problems as urgent", () => {
    expect(navBadgeTone("/family")).toBe("paused");
    expect(navBadgeTone("/checkup")).toBe("paused");
    expect(navBadgeTone("/devices")).toBe("danger");
    expect(navBadgeTone("/sync")).toBe("danger");
  });

  it("totals a group, urgent only when an urgent badge counts", () => {
    expect(navGroupBadge("network", { ...none, checkupProblems: 2 })).toEqual({ total: 2, tone: "paused" });
    expect(navGroupBadge("network", { ...none, checkupProblems: 2, unassignedCount: 1 })).toEqual({ total: 3, tone: "danger" });
    expect(navGroupBadge("household", { ...none, familyNeedsDevices: 1 })).toEqual({ total: 1, tone: "paused" });
    expect(navGroupBadge("system", { ...none, syncFailed: true })).toEqual({ total: 1, tone: "danger" });
    expect(navGroupBadge("system", none)).toEqual({ total: 0, tone: "paused" });
  });

  it("leaves out a destination badged somewhere else", () => {
    // The app's Devices tab carries its own count, so the Network section's does not repeat it.
    expect(navGroupBadge("network", { ...none, checkupProblems: 2, unassignedCount: 5 }, ["/devices"])).toEqual({ total: 2, tone: "paused" });
  });

  it("lists the three pairing pages in a Pairing group between Network and System, Pair Agent on the web only", () => {
    expect(NAV.map((group) => ENGLISH.t(group.title))).toEqual(["Household", "Network", "Pairing", "System"]);
    const hrefs = (title: string) => NAV.find((group) => ENGLISH.t(group.title) === title)?.items.map((item) => item.href);
    expect(hrefs("Pairing")).toEqual(["/pair", "/pair-agent", "/pair-me"]);
    // The app's More leaves out web-only pages: it has no Pair Agent, and its Pair Device lists agents.
    expect(NAV.flatMap((group) => group.items).filter((item) => item.webOnly).map((item) => item.href)).toEqual(["/pair-agent", "/reference"]);
    expect(hrefs("System")).toEqual(["/sync", "/settings", "/diagnostics", "/reference"]);
  });

  it("names the footer's links and sends Report issue to a new issue on FamilyFi's source", () => {
    expect(navFooterCopy(ENGLISH)).toMatchObject({ star: "Star us", report: "Report issue" });
    expect(navFooterCopy(ENGLISH).reportUrl).toBe(`${SOURCE_URL}/issues/new`);
  });
});
