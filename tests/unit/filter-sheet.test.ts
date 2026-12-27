import { describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { CategorySheetState } from "@/lib/category-marks";
import { applyFilterAction, filterChoiceHref, filterSheetCopy } from "@/lib/filter-sheet";
import type { Rule } from "@/lib/rules";
import { apps, categories } from "../helpers/filter-values";

const group = { id: "g1", name: "A child" };
const category = (over: Partial<Extract<CategorySheetState, { kind: "category" }>> = {}): CategorySheetState => ({
  kind: "category",
  name: "Video",
  categoryId: 7,
  domains: [],
  rule: undefined,
  upstream: null,
  activelyBlocking: false,
  ...over,
});
const rule = (over: Partial<Rule> = {}) => ({ id: "r1", name: "Video for A child", enabled: true, groupIds: ["g1"], mode: "always", windows: [], ...over }) as Rule;

describe("filter sheet", () => {
  it("offers a policy when nothing blocks a category", () => {
    expect(filterSheetCopy(group, category(), undefined, ENGLISH)).toMatchObject({
      heading: "Block Video for A child?",
      action: "create",
      choices: [
        { id: "action", label: "All day, every day", note: "starts now" },
        { id: "edit", label: "On a schedule…", note: "choose the times" },
      ],
      body: "Video apps and sites stop working on A child's devices. Everything else stays on.",
    });
  });

  it("offers only to turn a rule that is off back on", () => {
    expect(filterSheetCopy(group, category({ rule: rule({ enabled: false }) }), undefined, ENGLISH)).toMatchObject({
      action: "enable",
      heading: "Turn on Video for A child?",
      choices: [{ id: "action", label: "Turn on", note: "its own schedule" }],
      body: "Turns “Video for A child” back on with its own schedule.",
    });
  });

  it("turns off a blocking rule by its own name, and warns when it covers other groups", () => {
    const copy = filterSheetCopy(group, category({ rule: rule({ name: "Streaming TV", groupIds: ["g1", "g2"] }), activelyBlocking: true }), undefined, ENGLISH);
    expect(copy).toMatchObject({ heading: "Turn off Streaming TV?", action: "turnOff",
      choices: [
        { id: "action", label: "Turn off Streaming TV", note: "unblocks now" },
        { id: "edit", label: "Edit rule and schedule", note: "change the times" },
      ],
    });
    expect(copy.body).toBe("The “Streaming TV” rule blocks Video. Turning it off turns it off for every group it covers.");
  });

  it("says everything a rule over several categories blocks, since turning it off unblocks them all", () => {
    const copy = filterSheetCopy(group, category({ name: "Social", rule: rule({ name: "Streaming TV", kind: "filter", filterValues: categories(4, 24) } as Partial<Rule>), activelyBlocking: true }), undefined, ENGLISH);
    expect(copy).toMatchObject({ choices: [{ label: "Turn off Streaming TV", note: "unblocks now" }, { id: "edit" }], body: "The “Streaming TV” rule blocks Video and Social." });
  });

  it("says a scheduled rule is idle outside its windows, and lists them", () => {
    const windows = [{ id: "w1", name: "School", start: "08:00", end: "15:00", days: [1, 2, 3, 4, 5] }];
    const copy = filterSheetCopy(group, category({ rule: rule({ name: "Streaming TV", mode: "scheduled", windows } as Partial<Rule>) }), undefined, ENGLISH);
    expect(copy.heading).toBe("Turn off Streaming TV?");
    expect(copy.body).toBe("The “Streaming TV” rule blocks Video on a schedule, and this is not one of its hours.");
    expect(copy.action).toBe("turnOff");
    expect(copy.windows).toHaveLength(1);
    expect(copy.windows[0]).toMatch(/^School · /);
  });

  it("says a rule paused for everyone, or unblocked for this group, is not blocking, never 'blocked'", () => {
    const now = Date.parse("2026-10-15T20:30:00Z");
    const until = "2026-10-15T22:00:00Z";
    const app = (over: Partial<Rule>) => ({ kind: "app", name: "TikTok", rule: rule({ name: "Block TikTok", kind: "filter", ...over } as Partial<Rule>) }) as CategorySheetState;
    const paused = filterSheetCopy(group, app({ pause: { active: true, until, by: null } } as Partial<Rule>), now, ENGLISH);
    expect(paused).toMatchObject({ heading: "Turn off Block TikTok?", body: "The “Block TikTok” rule is paused for everyone, so it isn't blocking TikTok now.", choices: [{ label: "Turn off Block TikTok", note: "turns it off" }, { id: "edit" }] });
    const lifted = filterSheetCopy(group, app({ groupPauses: [{ groupId: "g1", pause: { active: true, until, kind: "allow", by: null } }] } as Partial<Rule>), now, ENGLISH);
    expect(lifted).toMatchObject({ heading: "Turn off Block TikTok?", body: "The “Block TikTok” rule is lifted for A child, so it isn't blocking TikTok now." });
    const scheduled = filterSheetCopy(group, { ...app({ mode: "scheduled" } as Partial<Rule>), activelyBlocking: false } as CategorySheetState, now, ENGLISH);
    expect(scheduled.heading).toBe("Turn off Block TikTok?");
  });

  it("reports the resolver's verdict when FamilyFi is not blocking", () => {
    const upstream = { verdict: "partial", blockedCount: 2, totalCount: 5, checkedAt: new Date(0).toISOString() };
    const copy = filterSheetCopy(group, category({ upstream } as Partial<CategorySheetState> as never), 60 * 60_000, ENGLISH);
    expect(copy.heading).toBe("Block Video for A child?");
    expect(copy.body).toContain("blocks 2 of 5 Video domains FamilyFi tests. Checked 1h ago.");
  });

  it("links to a Websites rule for a category UniFi cannot block", () => {
    const copy = filterSheetCopy(group, category({ categoryId: null, domains: ["a.example", "b.example"] }), undefined, ENGLISH);
    expect(copy).toMatchObject({ heading: "Block Video's websites for A child?", action: "websites", choices: [{ id: "action", label: "Block its websites", note: "with a Websites rule" }] });
    expect(copy.body).toContain("the 2 websites this category checks");
  });

  it("sends each action's request", async () => {
    const send = vi.fn(async () => ({}));
    const mutate = (run: (request: typeof send) => Promise<unknown>) => run(send);
    await applyFilterAction(mutate as never, group, category(), "create", ENGLISH);
    expect(send).toHaveBeenLastCalledWith("/api/v1/rules", {
      method: "POST",
      body: { name: "Video for A child", kind: "filter", scope: "group", groupIds: ["g1"], filterValues: categories(7), mode: "always" },
    });
    await applyFilterAction(mutate as never, group, category({ rule: rule() }), "turnOff", ENGLISH);
    expect(send).toHaveBeenLastCalledWith("/api/v1/rules/r1/enable", { method: "POST", body: { enabled: false } });
    await applyFilterAction(mutate as never, group, category({ rule: rule({ enabled: false }) }), "enable", ENGLISH);
    expect(send).toHaveBeenLastCalledWith("/api/v1/rules/r1/enable", { method: "POST", body: { enabled: true } });
    await expect(applyFilterAction(mutate as never, group, category({ categoryId: null }), "create", ENGLISH)).rejects.toThrow("Nothing to create.");
  });
});

describe("filter sheet links and the Add app filter", () => {
  it("links to a Websites rule filled from the category, and to the rule or a new category rule", async () => {
    const { filterEditHref, filterWebsitesHref } = await import("@/lib/filter-sheet");
    expect(filterWebsitesHref(group, category({ domains: ["a.com", "b.com"] }), ENGLISH)).toBe(
      "/rules/new?kind=filter&group=g1&name=Video%20for%20A%20child&domains=a.com%2Cb.com",
    );
    expect(filterWebsitesHref(group, category(), ENGLISH)).toBe("/rules/new?kind=filter&group=g1&name=Video%20for%20A%20child");
    expect(filterWebsitesHref(group, { kind: "app", name: "Chat", rule: rule() }, ENGLISH)).toBe("");
    expect(filterEditHref(group, category({ rule: rule({ id: "r7" }) }))).toBe("/rules/r7");
    expect(filterEditHref(group, category())).toBe("/rules/new?kind=filter&target=7&group=g1");
  });

  it("creates an app rule always on, or scheduled overnight", async () => {
    const { addAppCopy, createAppRule } = await import("@/lib/filter-sheet");
    const bodies: unknown[] = [];
    const mutate = (run: (request: never) => Promise<unknown>) =>
      run(((path: string, init: { body: unknown }) => {
        bodies.push({ path, ...init });
        return Promise.resolve({});
      }) as never);
    await createAppRule(mutate, group, { id: 3, name: "Chat" }, 3, "always", ENGLISH);
    await createAppRule(mutate, group, undefined, 4, "scheduled", ENGLISH);
    expect(bodies).toEqual([
      { path: "/api/v1/rules", method: "POST", body: { name: "Chat for A child", kind: "filter", scope: "group", groupIds: ["g1"], filterValues: apps(3), mode: "always" } },
      {
        path: "/api/v1/rules",
        method: "POST",
        body: {
          name: "App for A child",
          kind: "filter",
          scope: "group",
          groupIds: ["g1"],
          filterValues: apps(4),
          mode: "scheduled",
          windows: [{ name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" }],
        },
      },
    ]);
    expect(addAppCopy(group, ENGLISH).body).toBe("Blocks an app for A child.");
    expect(addAppCopy(group, ENGLISH)).toMatchObject({ title: "Block an app", search: "Search apps", create: "Block" });
    // The line under Scheduled says the window a Scheduled rule gets.
    expect(addAppCopy(group, ENGLISH).scheduledNote).toBe("Blocks 9 PM–7 AM every day. Change it on the rule’s page.");
  });

  it("sends each row where it goes: the editor, a Websites rule, or nowhere when it writes", () => {
    const state = category();
    expect(filterChoiceHref(group, state, "create", { id: "action" }, ENGLISH)).toBe("");
    expect(filterChoiceHref(group, state, "create", { id: "edit" }, ENGLISH)).toBe("/rules/new?kind=filter&target=7&group=g1");
    expect(filterChoiceHref(group, category({ rule: rule() }), "turnOff", { id: "edit" }, ENGLISH)).toBe("/rules/r1");
    expect(filterChoiceHref(group, category({ categoryId: null }), "websites", { id: "action" }, ENGLISH)).toMatch(/^\/rules\/new\?kind=filter&group=g1/);
  });
});
