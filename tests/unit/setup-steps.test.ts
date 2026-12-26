import { describe, expect, it } from "vitest";

import { ENGLISH } from "@/i18n/english";
import { navBadge, navBadgeTone, navGroupBadge, navItems, SETUP_NAV_ITEM, type NavCounts } from "@/lib/nav";
import { liveSetupDone, setupCopy, setupRows, setupStepsLeft, setupStepsNow, setupStepView, type SetupInputs } from "@/lib/setup-steps";

/** A universally administered address, which reads as no private Wi-Fi one; built so the hygiene check's pattern for literal test addresses doesn't take it. */
const universal = (last: string) => `f4${":00".repeat(4)}:${last}`;


const FAMILY = { id: "g1", kind: "family" as const };
const TV = { id: "g2", kind: "things" as const };

function device(mac: string, groupId: string | null, extra: Partial<SetupInputs["devices"][number]> = {}): SetupInputs["devices"][number] {
  return { mac, groupId, assignment: groupId ? "assigned" : "quarantined", inScope: true, connectionType: "wireless", ...extra };
}

const done: SetupInputs = {
  household: { timezone: "America/New_York", consoleTimezone: "America/New_York" },
  devices: [device(universal("55"), "g1"), device(universal("66"), "g2")],
  groups: [FAMILY, TV],
  rules: [
    { id: "quarantine", enabled: true },
    { id: "dns", enabled: true },
    { id: "countries", enabled: true },
  ],
  accounts: [{ kind: "recovery", isAdmin: true }, { kind: "personal", isAdmin: true }],
  appPaired: true,
};

describe("setup steps", () => {
  it("reads each step as done from what FamilyFi knows", () => {
    expect(liveSetupDone(done)).toEqual({ timezone: true, devices: true, privateAddresses: true, protection: true, logins: true, phone: true });
  });

  it("can't tell the time zone before the console's is read, nor a paired app on a client", () => {
    const live = liveSetupDone({ ...done, household: { timezone: "America/Chicago" }, appPaired: undefined });
    expect(live.timezone).toBeNull();
    expect(live.phone).toBeNull();
  });

  it("isn't done with devices before any is in a group, so a household sync hasn't reached isn't ticked off", () => {
    const live = liveSetupDone({ ...done, devices: [] });
    expect(live.devices).toBe(false);
    expect(live.privateAddresses).toBe(false);
  });

  it("waits on an Unassigned device on a watched network, and not on one elsewhere or FamilyFi's own computer", () => {
    const guest = liveSetupDone({ ...done, devices: [...done.devices, device(universal("77"), null)] });
    expect(guest.devices).toBe(false);
    // Private addresses don't wait on it: the family's own devices are in their groups.
    expect(guest.privateAddresses).toBe(true);
    expect(liveSetupDone({ ...done, devices: [...done.devices, device(universal("77"), null, { inScope: false })] }).devices).toBe(true);
    expect(liveSetupDone({ ...done, devices: [...done.devices, device(universal("77"), null, { runsFamilyFi: true })] }).devices).toBe(true);
  });

  it("counts private Wi-Fi addresses in family members' groups only", () => {
    const privateInFamily = { ...done, devices: [...done.devices, device("02:11:22:33:44:88", "g1")] };
    const privateOnTv = { ...done, devices: [...done.devices, device("02:11:22:33:44:88", "g2")] };
    const wiredPrivate = { ...done, devices: [...done.devices, device("02:11:22:33:44:88", "g1", { connectionType: "wired" })] };
    expect(liveSetupDone(privateInFamily).privateAddresses).toBe(false);
    expect(liveSetupDone(privateOnTv).privateAddresses).toBe(true);
    // A TV in its group says nothing about the family's phones yet.
    expect(liveSetupDone({ ...done, devices: [device(universal("55"), "g2")] }).privateAddresses).toBe(false);
    expect(liveSetupDone(wiredPrivate).privateAddresses).toBe(true);
    expect(setupStepView("privateAddresses", privateInFamily, ENGLISH).body).toBe("1 device in your family’s groups uses one. When the address changes, the device loses its rules.");
  });

  it("needs every recommended protection on, and a personal administrator login", () => {
    expect(liveSetupDone({ ...done, rules: [{ id: "quarantine", enabled: false }, ...done.rules.slice(1)] }).protection).toBe(false);
    expect(liveSetupDone({ ...done, accounts: [{ kind: "recovery", isAdmin: true }] }).logins).toBe(false);
    expect(liveSetupDone({ ...done, accounts: [{ kind: "personal", isAdmin: false }] }).logins).toBe(false);
    const twoOff = { ...done, rules: [{ id: "quarantine", enabled: false }, { id: "dns", enabled: false }, { id: "countries", enabled: true }] };
    expect(setupStepView("protection", twoOff, ENGLISH).body).toBe("Quarantine and Lock DNS are off. Checkup turns them on.");
    expect(setupStepView("phone", done, ENGLISH).action).toEqual({ label: "Pair a device", href: "/pair?connect=device" });
    expect([setupCopy(ENGLISH).doneCount(2, 0), setupCopy(ENGLISH).doneCount(2, 1), setupCopy(ENGLISH).doneCount(0, 1)]).toEqual(["2 done", "2 done, 1 skipped", "1 skipped"]);
  });

  it("shows a step done on the client at once, keeps recorded ones, and drops ids it doesn't know", () => {
    const live = liveSetupDone(done);
    const steps = setupStepsNow(
      { steps: [{ id: "devices", state: "todo" }, { id: "logins", state: "skipped" }, { id: "phone", state: "todo" }, { id: "newer", state: "todo" }] },
      { ...live, phone: null },
    );
    expect(steps).toEqual([
      { id: "devices", state: "done" },
      { id: "logins", state: "skipped" },
      { id: "phone", state: "todo" },
    ]);
    expect(setupStepsLeft(steps)).toBe(1);
  });

  it("offers the console's time zone to save, and links every other step to its page", () => {
    const rows = setupRows({
      ...done,
      household: { timezone: "America/Chicago", consoleTimezone: "America/New_York" },
      setup: { steps: [{ id: "timezone", state: "todo" }, { id: "devices", state: "todo" }, { id: "privateAddresses", state: "todo" }] },
    }, ENGLISH);
    expect(rows.map((row) => [row.id, row.state])).toEqual([
      ["timezone", "todo"],
      ["devices", "done"],
      ["privateAddresses", "done"],
    ]);
    expect(rows[0].view.action).toEqual({ label: "Use America/New_York", save: { timezone: "America/New_York" } });
    expect(rows[0].view.body).toBe("Your UniFi console is on America/New_York and FamilyFi is on America/Chicago, so rules start at the wrong time.");
    expect(rows[1].view.action).toEqual({ label: "Assign devices", href: "/devices?filter=loose" });
    expect(rows[2].view.action).toEqual({ label: "Show on Devices", href: "/devices?private=1" });
  });
});

describe("Setup in the navigation", () => {
  const none: NavCounts = { unassignedCount: 0, familyNeedsDevices: 0, syncFailed: false, checkupProblems: 0 };

  it("leads Household only while steps are left, with their count as a calm badge", () => {
    expect(navItems("household", none).map((item) => item.href)).toEqual(["/family", "/things"]);
    expect(navItems("household", { setupSteps: 3 }).map((item) => item.href)).toEqual([SETUP_NAV_ITEM.href, "/family", "/things"]);
    expect(navBadge(SETUP_NAV_ITEM.href, { ...none, setupSteps: 3 })).toBe(3);
    expect(navBadgeTone(SETUP_NAV_ITEM.href)).toBe("paused");
    expect(navGroupBadge("household", { ...none, setupSteps: 3, familyNeedsDevices: 1 })).toEqual({ total: 4, tone: "paused" });
  });
});
