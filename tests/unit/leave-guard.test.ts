import { describe, expect, it } from "vitest";

import { ENGLISH } from "@/i18n/english";
import { leaveUnsavedCopy, leavingHref } from "@/lib/leave-guard";

const here = { origin: "http://familyfi.local:7001", pathname: "/rules/r1", search: "" };
const plain = { button: 0, modified: false };
const link = (href: string, extra: Partial<{ target: string; download: boolean }> = {}) => ({ href, target: "", download: false, ...extra });

describe("leaving an editor with unsaved changes", () => {
  it("asks for a link to another FamilyFi page, keeping its query and hash", () => {
    expect(leavingHref(link("/rules"), plain, here)).toBe("/rules");
    expect(leavingHref(link("http://familyfi.local:7001/groups/kids?tab=rules#today"), plain, here)).toBe("/groups/kids?tab=rules#today");
    expect(leavingHref(link("/rules/r1?from=kids"), plain, here)).toBe("/rules/r1?from=kids");
  });

  it("lets through what doesn't leave the page or the tab", () => {
    expect(leavingHref(link("/rules/r1"), plain, here)).toBeNull();
    expect(leavingHref(link("#websites"), plain, here)).toBeNull();
    expect(leavingHref(link("https://github.com/nickberardi/familyfi"), plain, here)).toBeNull();
    expect(leavingHref(link("/rules", { target: "_blank" }), plain, here)).toBeNull();
    expect(leavingHref(link("/backup.json", { download: true }), plain, here)).toBeNull();
    expect(leavingHref(link("/rules"), { button: 0, modified: true }, here)).toBeNull();
    expect(leavingHref(link("/rules"), { button: 1, modified: false }, here)).toBeNull();
  });

  it("asks with a destructive question whose cancel reads Cancel", () => {
    expect(leaveUnsavedCopy(ENGLISH).cancelLabel).toBe("Cancel");
    expect(leaveUnsavedCopy(ENGLISH).confirmLabel).toBe("Leave without saving");
  });
});
