import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  blockButtonChoices,
  rulesNeedDevice,
  deleteGroupConfirm,
  rulesOnlyFor,
  groupEditBody,
  groupDetailSub,
  groupEditDraft,
  groupEditError,
  groupEditSheetDraft,
  groupResolverEdit,
  groupEditCopy,
  monogramPlaceholder,
  newGroupBody,
  newGroupCopy,
  normalizeMonogram,
  roleLocked,
} from "@/lib/group-form";
import { groupCardCopy } from "@/lib/group-page";
import type { Group } from "@/lib/types";
import { categories, websites } from "../helpers/filter-values";

const group = (overrides: Partial<Group> = {}) =>
  ({ id: "g1", name: "Sam", kind: "family", familyRole: "child", monogram: null, ...overrides }) as Group;

describe("adding a group", () => {
  it("asks a family member for a role and a Things group for a monogram", () => {
    expect(newGroupCopy("family", ENGLISH)).toMatchObject({ title: "Add a family member", create: "Add family member" });
    expect(newGroupCopy("things", ENGLISH)).toMatchObject({ title: "New group", create: "Create group" });
    expect(newGroupBody({ kind: "family", name: " Sam ", familyRole: "teen", monogram: "XX" })).toEqual({
      kind: "family",
      name: "Sam",
      familyRole: "teen",
      monogram: undefined,
    });
    expect(newGroupBody({ kind: "things", name: "Consoles", familyRole: "adult", monogram: " " })).toEqual({
      kind: "things",
      name: "Consoles",
      familyRole: undefined,
      monogram: undefined,
    });
  });

  it("sends nothing without a name", () => {
    expect(newGroupBody({ kind: "family", name: "   ", familyRole: "child", monogram: "" })).toBeNull();
  });

  it("keeps a monogram to four capitals and suggests one from the name", () => {
    expect(normalizeMonogram("tvroom")).toBe("TVRO");
    expect(monogramPlaceholder(" consoles", ENGLISH)).toBe("CO");
    expect(monogramPlaceholder("", ENGLISH)).toBe("e.g. TV");
  });
});

describe("editing a group", () => {
  it("sends only a real change", () => {
    const sam = group();
    expect(groupEditBody(sam, groupEditDraft(sam))).toBeNull();
    expect(groupEditBody(sam, { ...groupEditDraft(sam), name: "  " })).toBeNull();
    expect(groupEditBody(sam, { ...groupEditDraft(sam), familyRole: "teen" })).toEqual({ name: "Sam", familyRole: "teen" });
    const tv = group({ kind: "things", familyRole: null, monogram: "TV", name: "TVs" });
    expect(groupEditBody(tv, { ...groupEditDraft(tv), monogram: "" })).toEqual({ name: "TVs", monogram: null });
  });

  it("sends the Block button default only when it changes, and null for all internet", () => {
    const tv = group({ kind: "things", familyRole: null, monogram: "TV", name: "TV", blockButtonRuleId: "r-video" });
    expect(groupEditBody(tv, groupEditDraft(tv))).toBeNull();
    // A client that does not show the setting leaves it out of its draft, and it stays as it is.
    const { blockButtonRuleId: _left, ...without } = groupEditDraft(tv);
    expect(groupEditBody(tv, { ...without, name: "Den TV" })).toEqual({ name: "Den TV", monogram: "TV" });
    expect(groupEditBody(tv, { ...groupEditDraft(tv), blockButtonRuleId: "" })).toEqual({ name: "TV", monogram: "TV", blockButtonRuleId: null });
    expect(groupEditBody(group(), { ...groupEditDraft(group()), blockButtonRuleId: "r-social" })).toEqual({ name: "Sam", familyRole: "child", blockButtonRuleId: "r-social" });
  });

  it("shares a Things group with kids only when the switch changes, and never a family group", () => {
    const tv = group({ kind: "things", familyRole: null, monogram: "TV", name: "TV", kidsCanAsk: false });
    expect(groupEditDraft(tv).kidsCanAsk).toBe(false);
    expect(groupEditBody(tv, groupEditDraft(tv))).toBeNull();
    expect(groupEditBody(tv, { ...groupEditDraft(tv), kidsCanAsk: true })).toEqual({ name: "TV", monogram: "TV", kidsCanAsk: true });
    // A client that does not show the switch leaves it as it is.
    const { kidsCanAsk: _left, ...without } = groupEditDraft(tv);
    expect(groupEditBody(tv, { ...without, name: "Den TV" })).toEqual({ name: "Den TV", monogram: "TV" });
    expect(groupEditDraft(group()).kidsCanAsk).toBeUndefined();
  });

  it("offers all internet, then each of the group's own category, app or website rules by its own name", () => {
    const rule = (id: string, name: string, kind: string, extra: object = {}) =>
      ({ id, name, kind, scope: "group", groupIds: ["g1"], builtIn: null, ...extra }) as never;
    const rules = [
      rule("r-downtime", "Downtime", "internet"),
      rule("r-video", "TV video", "filter", { filterValues: categories(4) }),
      rule("r-screens", "Screens", "filter", { filterValues: categories(4, 9) }),
      rule("r-tiktok", "No TikTok", "filter", { filterValues: websites("tiktok.com") }),
      rule("r-other", "Other", "filter", { groupIds: ["g2"], filterValues: categories(4) }),
      rule("countries", "Block countries", "domain", { builtIn: "countries" }),
    ];
    expect(blockButtonChoices(group(), rules, ENGLISH)).toEqual([
      { value: "", label: ENGLISH.t("groups.editBlockButtonAll") },
      { value: "r-video", label: "TV video" },
      { value: "r-screens", label: "Screens" },
      { value: "r-tiktok", label: "No TikTok" },
    ]);
    expect(groupEditCopy(ENGLISH).blockButton).toBe("Block button default");
  });

  it("locks the role of a member with a personal login, not the recovery account's", () => {
    expect(roleLocked(group(), [{ recovery: false, groupId: "g1" }])).toBe(true);
    expect(roleLocked(group(), [{ recovery: true, groupId: "g1" }, { recovery: false, groupId: "g2" }])).toBe(false);
  });

  it("says what deleting does before it happens", () => {
    expect(deleteGroupConfirm(group(), undefined, ENGLISH)).toMatchObject({
      title: "Delete Sam?",
      body: "Rules only Sam uses are deleted, and the devices become Unassigned until you assign them. A linked login stays.",
      confirm: "Delete group",
      cancel: "Cancel",
    });
    expect(deleteGroupConfirm(group(), 0, ENGLISH).body).toBe("The devices become Unassigned until you assign them. A linked login stays.");
    expect(deleteGroupConfirm(group(), 1, ENGLISH).body).toMatch(/^The 1 rule only Sam uses is deleted, and its devices/);
    expect(deleteGroupConfirm(group(), 3, ENGLISH).body).toMatch(/^The 3 rules only Sam uses are deleted/);
  });

  it("counts only the rules the server deletes with a group: its own, never a shared or built-in one", () => {
    const own = { scope: "group" as const, groupIds: ["g1"] };
    expect(
      rulesOnlyFor({ id: "g1" }, [
        own,
        { scope: "group" as const, groupIds: ["g1", "g2"] },
        { scope: "group" as const, groupIds: ["g1"], builtIn: "dns" as const },
        { scope: "network" as const, groupIds: [] },
        { scope: "group" as const, groupIds: ["g2"] },
      ]),
    ).toBe(1);
  });

  it("tells a group with rules or a pause, and no devices, that its rules cannot apply yet", () => {
    expect(rulesNeedDevice({ internetRuleIds: [], suspension: { active: false, until: null } } as never)).toBe(false);
    expect(rulesNeedDevice({ internetRuleIds: ["r1"], suspension: { active: false, until: null } } as never)).toBe(true);
    expect(rulesNeedDevice({ internetRuleIds: [], suspension: { active: true, until: null } } as never)).toBe(true);
  });

  it("names an open card's Details link for its group", () => {
    expect(groupCardCopy(ENGLISH).detailsLabel("Sam")).toBe("Details for Sam");
  });

  it("heads a group's detail page with its role, or as a device group", () => {
    expect(groupDetailSub(group({ familyRole: "teen" }), ENGLISH)).toBe("Teen");
    expect(groupDetailSub(group({ familyRole: null }), ENGLISH)).toBe("Family member");
    expect(groupDetailSub(group({ kind: "things", familyRole: null }), ENGLISH)).toBe("Device group");
  });
});

describe("the Edit sheet", () => {
  it("starts from the group, with its own endpoint shown in full", () => {
    expect(groupEditSheetDraft(group({ dohOverrideUrl: null }))).toMatchObject({ name: "Sam", familyRole: "child", doh: "default", url: "" });
    expect(groupEditSheetDraft(group({ dohOverrideUrl: "https://dns.nextdns.io/abc123" }))).toMatchObject({ doh: "custom", url: "https://dns.nextdns.io/abc123" });
    expect(groupEditCopy(ENGLISH).title("Sam")).toBe("Edit Sam");
  });

  it("names what stops a save, in the design's words", () => {
    expect(groupEditError({ name: " ", doh: "default", url: "" }, ENGLISH)).toBe("Give it a name.");
    expect(groupEditError({ name: "Sam", doh: "default", url: "anything" }, ENGLISH)).toBeNull();
    expect(groupEditError({ name: "Sam", doh: "custom", url: "  " }, ENGLISH)).toBe("Paste an https:// endpoint, or use the household default.");
    expect(groupEditError({ name: "Sam", doh: "custom", url: "http://dns.example.com" }, ENGLISH)).toBe("The endpoint must start with https://");
    expect(groupEditError({ name: "Sam", doh: "custom", url: "https://" }, ENGLISH)).toBe("The endpoint must start with https://");
    expect(groupEditError({ name: "Sam", doh: "custom", url: " https://dns.example.com/q " }, ENGLISH)).toBeNull();
  });

  it("sends a resolver call only when the DNS choice changed", () => {
    const own = "https://dns.example.com/q";
    expect(groupResolverEdit(null, { doh: "default", url: "" })).toEqual({ kind: "none" });
    expect(groupResolverEdit(own, { doh: "default", url: own })).toEqual({ kind: "clear" });
    expect(groupResolverEdit(null, { doh: "custom", url: ` ${own} ` })).toEqual({ kind: "set", url: own });
    expect(groupResolverEdit(own, { doh: "custom", url: own })).toEqual({ kind: "none" });
    expect(groupResolverEdit(own, { doh: "custom", url: "https://other.example.com/q" })).toEqual({ kind: "set", url: "https://other.example.com/q" });
  });
});
