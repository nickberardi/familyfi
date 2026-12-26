/**
 * The shared household store (`src/lib/household-store.ts`) and writes (`src/lib/group-writes.ts`)
 * against a fake server: the mutate flow (optimistic merge, server result, change polling,
 * reload), the web's default refresh handling, and the offline guard a phone uses, under which a
 * stale view never sends or queues a write.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { ApiError, apiErrorOf, TransportError, type ApiRequest } from "@/lib/api-client";
import {
  applyGroupPause,
  applyGroupSheet,
  applyRulePause,
  assignDevice,
  createGroup,
  deleteGroup,
  resumeGroupRules,
  runGroupHeaderAction,
  updateGroup,
} from "@/lib/group-writes";
import { API_VERSION, MIN_APP_API_VERSION } from "@/lib/api-compat";
import { createHouseholdStore, NOTICE_MS, NOTICE_WITH_ACTION_MS, type OfflineGuard } from "@/lib/household-store";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";

/** A child group with a scheduled internet window, online now. */
function childGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: "group-child",
    kind: "family",
    name: "A child",
    monogram: null,
    familyRole: "child",
    deviceCount: 2,
    suspension: { active: false, until: null, by: null },
    allowance: { active: false, until: null, by: null },
    internetRuleIds: ["rule-bedtime"],
    access: "available",
    dohOverrideUrl: null,
    ...overrides,
  };
}

const bedtime = { id: "rule-bedtime", name: "Bedtime", kind: "internet", groupIds: ["group-child"] } as unknown as Rule;

type Reply = { status?: number; json: unknown } | Promise<never>;
type Handler = (body: unknown) => Reply | Promise<Reply>;

/** A fake server: routes by `METHOD path`, records every request, and fails like a transport would. */
function fakeServer(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const request: ApiRequest = async <T,>(path: string, init: { method?: string; body?: unknown } = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body });
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new ApiError("No route", 404, "not_found");
    const { status = 200, json } = await handler(init.body);
    if (status >= 400) throw apiErrorOf(json, status, ENGLISH);
    return json as T;
  };
  return { request, calls };
}

const offline = () => Promise.reject(new TransportError(new TypeError("Network request failed"), ENGLISH)) as never;

function reads(group: () => Group): Record<string, Handler> {
  return {
    "GET /api/v1/auth/session": () => ({ json: { session: { username: "admin", displayName: "An adult", kind: "recovery", expiresAt: "2030-01-01T00:00:00Z" } } }),
    "GET /api/v1/groups": () => ({ json: { groups: [group()] } }),
    "GET /api/v1/devices": () => ({ json: { devices: [] } }),
    "GET /api/v1/rules": () => ({ json: { rules: [bedtime] } }),
    "GET /api/v1/sync": () => ({ json: { revision: 1, connectionStatus: "ok" } }),
    "GET /api/v1/settings/unifi": () => ({ json: { unifi: { configured: true } } }),
    "GET /api/v1/settings/household": () => ({ json: { household: { timezone: "America/New_York", revision: 1, displayName: "A household" } } }),
    "GET /api/v1/accounts": () => ({ json: { accounts: [{ id: "account-1", displayName: "An adult" }] } }),
  };
}

const GUARD: OfflineGuard = { stale: "Out of date.", notSent: "Not sent.", maybeNotSent: "May not have been sent." };

function setup(
  routes: Record<string, Handler>,
  { outcome = { status: "applied", error: null as string | null }, offlineGuard }: { outcome?: { status: string; error: string | null }; offlineGuard?: OfflineGuard } = {},
) {
  const server = fakeServer(routes);
  const waitForChange = vi.fn(async () => outcome);
  const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, waitForChange, offlineGuard });
  return { store, server, waitForChange };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe("household store", () => {
  it("reads every household list in parallel after the session", async () => {
    const { store, server } = setup(reads(() => childGroup()));
    await store.reload();
    const state = store.getState();
    expect(state).toMatchObject({ status: "ready", loaded: true, stale: false, error: "" });
    expect(state.groups.map((group) => group.id)).toEqual(["group-child"]);
    expect(state.household?.displayName).toBe("A household");
    expect(state.accounts).toHaveLength(1);
    expect(state.unifi).toEqual({ configured: true });
    expect(server.calls[0]?.path).toBe("/api/v1/auth/session");
    expect(server.calls).toHaveLength(8);
  });

  it("pauses a group: server result, notice with Undo, change polling, then a reload", async () => {
    let current = childGroup();
    const paused = childGroup({ access: "paused", suspension: { active: true, until: null, by: { accountId: null, name: "An adult" } } });
    const { store, server, waitForChange } = setup({
      ...reads(() => current),
      "POST /api/v1/groups/group-child/rules/internet/pause": (body) => {
        expect(body).toEqual({});
        current = paused;
        return { json: { group: paused, change: { changeId: "change-1", revision: 2 } } };
      },
    });
    await store.reload();
    const pending = applyGroupPause(store.mutate, current, { kind: "pauseUntil", until: null }, "America/New_York", undefined, ENGLISH);
    // While the write is in flight the group is busy, so a second tap sends nothing.
    expect(store.getState()).toMatchObject({ busy: true, busyGroupIds: ["group-child"] });
    await expect(runGroupHeaderAction(store.mutate, current, "unblockNow")).resolves.toBeUndefined();
    await pending;
    const state = store.getState();
    expect(state.groups[0]?.access).toBe("paused");
    expect(state.notice).toBe("All internet blocked for A child until you unblock.");
    expect(state.noticeAction?.label).toBe("Undo");
    expect(state).toMatchObject({ busy: false, busyGroupIds: [] });
    await flush();
    expect(waitForChange).toHaveBeenCalledWith(server.request, "change-1");
    await flush();
    expect(server.calls.filter((call) => call.path === "/api/v1/groups")).toHaveLength(2);
    expect(server.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("pauses until a time from now, and Undo resumes", async () => {
    const { store, server } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/group-child/rules/internet/pause": () => ({ json: {} }),
      "POST /api/v1/groups/group-child/rules/internet/resume": () => ({ json: {} }),
    });
    await store.reload();
    await applyGroupPause(store.mutate, childGroup(), { kind: "pauseFor", minutes: 30 }, "America/New_York", new Date("2026-09-28T16:00:00Z"), ENGLISH);
    expect(server.calls.at(-1)?.body).toEqual({ until: "2026-09-28T16:30:00.000Z" });
    expect(store.getState().notice).toMatch(/^All internet blocked for A child until 12:30/);
    await store.runNoticeAction(store.getState().noticeAction!);
    expect(server.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/v1/groups/group-child/rules/internet/resume" });
  });

  it("blocks more, unblocks, ends an unblock and pauses a rule for the group with the requests the API expects", async () => {
    const paused = childGroup({ access: "paused", suspension: { active: true, until: null, by: null } });
    const ok = () => ({ json: { group: paused } });
    const rule = (id: string) => () => ({ json: { rule: { id }, change: { changeId: `c-${id}` } } });
    const { store, server } = setup({
      ...reads(() => paused),
      "POST /api/v1/groups/group-child/rules/internet/extend": ok,
      "POST /api/v1/groups/group-child/unblock": ok,
      "POST /api/v1/groups/group-child/unblock/end": ok,
      "POST /api/v1/groups/group-child/unblock/extend": ok,
      "POST /api/v1/groups/group-child/rules/r1/pause": rule("r1"),
      "POST /api/v1/groups/group-child/rules/r2/pause": rule("r2"),
      "POST /api/v1/groups/group-child/rules/r1/resume": rule("r1"),
      "POST /api/v1/groups/group-child/rules/r1/extend": rule("r1"),
    });
    await store.reload();
    const now = new Date("2026-09-28T16:00:00Z");
    const tz = "America/New_York";
    await applyGroupPause(store.mutate, paused, { kind: "extend", minutes: 30 }, tz, undefined, ENGLISH);
    await applyGroupSheet(store.mutate, paused, { kind: "unblock", mode: "pause" }, { kind: "current" }, tz, now, ENGLISH);
    expect(store.getState().notice).toBe("A child unblocked until the block ends.");
    await applyGroupSheet(store.mutate, paused, { kind: "unblock", mode: "pause" }, { kind: "pauseFor", minutes: 60 }, tz, now, ENGLISH);
    await applyGroupSheet(store.mutate, paused, { kind: "unblock", mode: "extend" }, { kind: "extend", minutes: 30 }, tz, now, ENGLISH);
    await runGroupHeaderAction(store.mutate, paused, "resume");
    await runGroupHeaderAction(store.mutate, paused, "unblockNow");
    const zone = { kind: "rule" as const, ruleIds: ["r1", "r2"], name: "internet rules", mode: "pause" as const };
    await applyGroupSheet(store.mutate, paused, zone, { kind: "pauseUntil", until: null }, tz, now, ENGLISH);
    expect(store.getState().notice).toBe("Internet rules paused for A child until you resume.");
    expect(store.getState().rules.map((item) => item.id)).toEqual(expect.arrayContaining(["r1", "r2"]));
    await applyGroupSheet(store.mutate, paused, { ...zone, ruleIds: ["r1"], mode: "extend" }, { kind: "extend", minutes: 15 }, tz, now, ENGLISH);
    await resumeGroupRules(store.mutate, paused, ["r1"], undefined, ENGLISH);
    expect(server.calls.filter((call) => call.method === "POST").map((call) => [call.path.replace("/api/v1/groups/group-child/", ""), call.body])).toEqual([
      ["rules/internet/extend", { minutes: 30 }],
      ["unblock", {}],
      ["unblock", { until: "2026-09-28T17:00:00.000Z" }],
      ["unblock/extend", { minutes: 30 }],
      ["unblock/end", undefined],
      ["unblock", {}],
      ["rules/r1/pause", {}],
      ["rules/r2/pause", {}],
      ["rules/r1/extend", { minutes: 15 }],
      ["rules/r1/resume", undefined],
    ]);
  });

  it("adds, edits and deletes a group, and assigns a device, with the requests the API expects", async () => {
    const child = childGroup();
    const added = childGroup({ id: "group-new", name: "Consoles", kind: "things", familyRole: null, monogram: "CO" });
    const { store, server } = setup({
      ...reads(() => child),
      "POST /api/v1/groups": () => ({ json: { group: added, change: { changeId: "c1" } } }),
      "PUT /api/v1/groups/group-child": () => ({ json: { group: { ...child, name: "Sam" }, change: { changeId: "c2" } } }),
      "PUT /api/v1/devices/aa%3Abb/assignment": () => ({ json: { device: { mac: "aa:bb", groupId: "group-child" }, change: { changeId: "c3" } } }),
      "DELETE /api/v1/groups/group-child": () => ({ json: { change: { changeId: "c4" } } }),
    });
    await store.reload();
    await createGroup(store.mutate, { kind: "things", name: " Consoles ", familyRole: "child", monogram: "CO" }, ENGLISH);
    expect(store.getState().notice).toBe("Consoles added. Assign devices on the Devices page.");
    expect(store.getState().groups.map((group) => group.id)).toContain("group-new");
    // Nothing to send is not sent: an unchanged edit and an empty name.
    await expect(updateGroup(store.mutate, child, { name: child.name, familyRole: "child", monogram: "" })).resolves.toBeUndefined();
    await expect(createGroup(store.mutate, { kind: "family", name: "  ", familyRole: "child", monogram: "" }, ENGLISH)).resolves.toBeUndefined();
    await updateGroup(store.mutate, child, { name: "Sam", familyRole: "teen", monogram: "" });
    await assignDevice(store.mutate, { mac: "aa:bb" }, "group-child");
    // The page showing the group moves away while the group is still there, never drawing it as missing.
    let presentWhenDeleted: boolean | undefined;
    await deleteGroup(store.mutate, child, () => {
      presentWhenDeleted = store.getState().groups.some((group) => group.id === "group-child");
    });
    expect(presentWhenDeleted).toBe(true);
    expect(store.getState().groups.map((group) => group.id)).not.toContain("group-child");
    expect(server.calls.filter((call) => call.method !== "GET").map((call) => [call.method, call.path, call.body])).toEqual([
      ["POST", "/api/v1/groups", { kind: "things", name: "Consoles", familyRole: undefined, monogram: "CO" }],
      ["PUT", "/api/v1/groups/group-child", { name: "Sam", familyRole: "teen" }],
      ["PUT", "/api/v1/devices/aa%3Abb/assignment", { groupId: "group-child" }],
      ["DELETE", "/api/v1/groups/group-child", undefined],
    ]);
  });

  it("sends one delete for a group however often it is asked while the first is in flight", async () => {
    const child = childGroup();
    let finish: () => void = () => undefined;
    const { store, server } = setup({
      ...reads(() => child),
      "DELETE /api/v1/groups/group-child": () => new Promise((resolve) => (finish = () => resolve({ json: { change: { changeId: "c1" } } }))),
    });
    await store.reload();
    const first = deleteGroup(store.mutate, child);
    await expect(deleteGroup(store.mutate, child)).resolves.toBeUndefined();
    finish();
    await first;
    expect(server.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it("pauses a rule for every group it covers, with its own notice and Undo", async () => {
    const { store, server } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/rules/rule-bedtime/pause": () => ({ json: { rule: { ...bedtime, name: "Bedtime" } } }),
      "POST /api/v1/rules/rule-bedtime/extend": () => ({ json: {} }),
    });
    await store.reload();
    await applyRulePause(store.mutate, bedtime, { kind: "pauseUntil", until: null }, "America/New_York", undefined, ENGLISH);
    expect(store.getState().notice).toBe("Bedtime paused until you resume.");
    await applyRulePause(store.mutate, bedtime, { kind: "extend", minutes: 60 }, "America/New_York", undefined, ENGLISH);
    expect(server.calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body])).toEqual([
      ["/api/v1/rules/rule-bedtime/pause", {}],
      ["/api/v1/rules/rule-bedtime/extend", { minutes: 60 }],
    ]);
  });

  it("keeps the quarantine rule's switch and the household's quarantine setting in step", async () => {
    const quarantine = { ...bedtime, id: "quarantine", name: "Quarantine", groupIds: [], builtIn: "quarantine" as const, enabled: true };
    const pausedQuarantine = { ...quarantine, pause: { active: true, until: null, kind: "pause" as const, by: null } };
    const household = { timezone: "America/New_York", revision: 1, displayName: "A household", quarantineEnforced: true };
    const { store } = setup({
      ...reads(() => childGroup()),
      "GET /api/v1/rules": () => ({ json: { rules: [pausedQuarantine, bedtime] } }),
      "GET /api/v1/settings/household": () => ({ json: { household } }),
      "PATCH /api/v1/rules/quarantine": () => ({ json: { rule: { ...quarantine, enabled: false } } }),
      "PUT /api/v1/settings/household": () => ({ json: { household: { ...household, quarantineEnforced: false } } }),
    });
    await store.reload();
    await store.mutate((send) => send("/api/v1/rules/quarantine", { method: "PATCH", body: { enabled: false } }));
    expect(store.getState().household?.quarantineEnforced).toBe(false);

    await store.reload();
    await store.mutate((send) => send("/api/v1/settings/household", { method: "PUT", body: { quarantineEnforced: false } }));
    const rule = store.getState().rules.find((item) => item.id === "quarantine");
    expect([rule?.enabled, rule?.pause.active]).toEqual([false, false]);
    expect(store.getState().rules.find((item) => item.id === bedtime.id)).toEqual(bedtime);
  });

  it("merges a returned account and UniFi settings", async () => {
    const { store } = setup({
      ...reads(() => childGroup()),
      "PUT /api/v1/accounts/account-2": () => ({ json: { account: { id: "account-2", displayName: "Another adult" }, unifi: { configured: false } } }),
    });
    await store.reload();
    await store.mutate((send) => send("/api/v1/accounts/account-2", { method: "PUT", body: {} }));
    expect(store.getState().accounts.map((account) => account.id)).toEqual(["account-1", "account-2"]);
    expect(store.getState().unifi).toEqual({ configured: false });
  });

  it("ignores a second write for a group while its first is in flight, and sends nothing", async () => {
    let release: () => void = () => {};
    const { store, server } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/group-child/unblock/end": () =>
        new Promise((resolve) => {
          release = () => resolve({ json: {} });
        }),
    });
    await store.reload();
    const first = runGroupHeaderAction(store.mutate, childGroup(), "resume");
    await expect(runGroupHeaderAction(store.mutate, childGroup(), "unblockNow")).resolves.toBeUndefined();
    release();
    await first;
    expect(server.calls.filter((call) => call.method === "POST").map((call) => call.path.split("/").pop())).toEqual(["end"]);
  });

  it("rolls the optimistic change back and shows the server's error", async () => {
    const { store } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/group-child/rules/internet/allow": () => ({ status: 409, json: { error: { code: "not_in_window", message: "No internet window is blocking right now." } } }),
    });
    await store.reload();
    await store.mutate((send) => send("/api/v1/groups/group-child/rules/internet/allow", { method: "POST", body: {} }), {
      optimistic: (lists) => ({ ...lists, groups: lists.groups.map((group) => ({ ...group, access: "allowed" as const })) }),
    });
    expect(store.getState().groups[0]?.access).toBe("available");
    expect(store.getState().error).toBe("No internet window is blocking right now.");
  });

  it("keeps an error's link beside it, and drops it with the error", async () => {
    const link = { label: "Set up your own", url: "https://github.com/nickberardi/familyfi#install" };
    const { store } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/rules/quarantine/on": () => ({ status: 403, json: { error: { code: "demo_locked", message: "This is a shared demo.", link } } }),
      "POST /api/v1/groups/group-child/rules/internet/allow": () => ({ status: 409, json: { error: { code: "not_in_window", message: "No internet window is blocking right now." } } }),
    });
    await store.reload();
    await store.mutate((send) => send("/api/v1/rules/quarantine/on", { method: "POST" }));
    expect(store.getState()).toMatchObject({ error: "This is a shared demo.", errorLink: link });
    // The next error has no link, so none is left over from the last.
    await store.mutate((send) => send("/api/v1/groups/group-child/rules/internet/allow", { method: "POST", body: {} }));
    expect(store.getState()).toMatchObject({ error: "No internet window is blocking right now.", errorLink: null });
    await store.mutate((send) => send("/api/v1/rules/quarantine/on", { method: "POST" }));
    store.dismissFeedback();
    expect(store.getState()).toMatchObject({ error: "", errorLink: null });
  });

  it("reports a failed change from the gateway", async () => {
    const { store } = setup(
      { ...reads(() => childGroup()), "POST /api/v1/groups/group-child/unblock/end": () => ({ json: { change: { changeId: "c" } } }) },
      { outcome: { status: "failed", error: "The gateway refused the policy." } },
    );
    await store.reload();
    await runGroupHeaderAction(store.mutate, childGroup(), "resume");
    await flush();
    expect(store.getState().error).toBe("The gateway refused the policy.");
  });

  it("drops a slower, older write's result in favour of a newer one", async () => {
    let releaseFirst: () => void = () => {};
    const { store } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/a/rules/internet/resume": () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve({ json: { group: childGroup({ access: "paused" }) } });
        }),
      "POST /api/v1/groups/b/rules/internet/resume": () => ({ json: { group: childGroup({ access: "available" }) } }),
    });
    await store.reload();
    const first = store.mutate((send) => send("/api/v1/groups/a/rules/internet/resume", { method: "POST" }));
    await flush();
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/resume", { method: "POST" }));
    releaseFirst();
    await first;
    expect(store.getState().groups[0]?.access).toBe("available");
  });

  it("reports an older write's failure after a newer one took over, and reads the truth once both end", async () => {
    let failFirst: () => void = () => {};
    const { store, server } = setup({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/a/rules/internet/pause": () =>
        new Promise((resolve) => {
          failFirst = () => resolve({ status: 409, json: { error: { message: "The first write was refused." } } });
        }),
      "POST /api/v1/groups/b/rules/internet/pause": () => ({ json: {} }),
    });
    await store.reload();
    const paused = (lists: { groups: Group[]; devices: [] }) => ({ ...lists, groups: lists.groups.map((group) => ({ ...group, access: "paused" as const })) });
    const first = store.mutate((send) => send("/api/v1/groups/a/rules/internet/pause", { method: "POST" }), { optimistic: paused as never });
    await flush();
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/pause", { method: "POST" }));
    const loadsBefore = server.calls.filter((call) => call.path === "/api/v1/auth/session").length;
    failFirst();
    await first;
    expect(store.getState().error).toBe("The first write was refused.");
    await flush();
    await flush();
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(loadsBefore + 1);
    expect(store.getState().groups[0]?.access).toBe("available");
  });

  it("reads the truth once overlapping writes end, so an older write's result is not lost", async () => {
    let current = childGroup();
    let releaseFirst: () => void = () => {};
    const { store, server } = setup({
      ...reads(() => current),
      "POST /api/v1/groups/a/rules/internet/pause": () =>
        new Promise((resolve) => {
          releaseFirst = () => {
            current = childGroup({ access: "paused" });
            resolve({ json: {} });
          };
        }),
      "POST /api/v1/groups/b/rules/internet/resume": () => ({ json: {} }),
    });
    await store.reload();
    const first = store.mutate((send) => send("/api/v1/groups/a/rules/internet/pause", { method: "POST" }));
    await flush();
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/resume", { method: "POST" }));
    const loadsBefore = server.calls.filter((call) => call.path === "/api/v1/auth/session").length;
    releaseFirst();
    await first;
    await flush();
    await flush();
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(loadsBefore + 1);
    expect(store.getState().groups[0]?.access).toBe("paused");
  });

  it("reports a change the gateway refused even after a newer write", async () => {
    let refuse: (outcome: { status: string; error: string | null }) => void = () => {};
    const server = fakeServer({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/a/rules/internet/pause": () => ({ json: { change: { changeId: "change-a" } } }),
      "POST /api/v1/groups/b/rules/internet/pause": () => ({ json: {} }),
    });
    const waitForChange = vi.fn(
      (_send: ApiRequest, id: string) =>
        id === "change-a" ? new Promise<{ status: string; error: string | null }>((resolve) => (refuse = resolve)) : Promise.resolve({ status: "applied", error: null }),
    );
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, waitForChange: waitForChange as never });
    await store.reload();
    await store.mutate((send) => send("/api/v1/groups/a/rules/internet/pause", { method: "POST" }));
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/pause", { method: "POST" }));
    refuse({ status: "failed", error: "The gateway refused the first change." });
    await flush();
    expect(store.getState().error).toBe("The gateway refused the first change.");
  });

  it("follows the change of a write whose answer came after a newer write's, and reports its refusal", async () => {
    // A sync pass settles only the changes up to its revision, so the older change can fail alone.
    let answerA: () => void = () => {};
    const server = fakeServer({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/a/rules/internet/pause": () => new Promise((resolve) => (answerA = () => resolve({ json: { change: { changeId: "change-a" } } }))),
      "POST /api/v1/groups/b/rules/internet/pause": () => ({ json: { change: { changeId: "change-b" } } }),
    });
    const waitForChange = vi.fn(async (_send: ApiRequest, id: string) =>
      id === "change-a" ? { status: "failed", error: "The gateway refused the first change." } : { status: "applied", error: null },
    );
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, waitForChange: waitForChange as never });
    await store.reload();
    const first = store.mutate((send) => send("/api/v1/groups/a/rules/internet/pause", { method: "POST" }), { groupId: "a" });
    await flush();
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/pause", { method: "POST" }), { groupId: "b" });
    await flush();
    answerA();
    await first;
    await flush();
    expect(waitForChange.mock.calls.map((call) => call[1]).sort()).toEqual(["change-a", "change-b"]);
    expect(store.getState().error).toBe("The gateway refused the first change.");
  });

  it.each([
    ["no notice of its own", undefined],
    ["its own notice", { notice: "Paused." }],
  ])("keeps a newer write's refusal when an older write's change applies, with %s", async (_name, feedback) => {
    let applied: (outcome: { status: string; error: string | null }) => void = () => {};
    const server = fakeServer({
      ...reads(() => childGroup()),
      "POST /api/v1/groups/a/rules/internet/pause": () => ({ json: { change: { changeId: "change-a" } } }),
      "POST /api/v1/groups/b/rules/internet/pause": () => ({ status: 409, json: { error: { message: "The second change was refused." } } }),
    });
    const waitForChange = vi.fn(() => new Promise<{ status: string; error: string | null }>((resolve) => (applied = resolve)));
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, waitForChange: waitForChange as never });
    await store.reload();
    await store.mutate((send) => send("/api/v1/groups/a/rules/internet/pause", { method: "POST" }), { feedback });
    await store.mutate((send) => send("/api/v1/groups/b/rules/internet/pause", { method: "POST" }));
    expect(store.getState().error).toBe("The second change was refused.");
    applied({ status: "applied", error: null });
    await flush();
    expect(store.getState().error).toBe("The second change was refused.");
    expect(store.getState().notice).not.toBe("Saved. Your gateway has every change.");
  });

  it("keeps a write's optimistic change when a refresh that started before it comes back", async () => {
    let answerRefresh: () => void = () => {};
    let slow = false;
    const routes = reads(() => childGroup());
    const { store } = setup({
      ...routes,
      "GET /api/v1/groups": (body) =>
        slow
          ? new Promise((resolve) => {
              answerRefresh = () => resolve({ json: { groups: [childGroup()] } });
            })
          : routes["GET /api/v1/groups"]!(body),
      "POST /api/v1/groups/group-child/rules/internet/pause": () => new Promise(() => {}),
    });
    await store.reload();
    slow = true;
    const stop = store.startRefreshing(60_000, 60_000);
    await flush();
    void store.mutate((send) => send("/api/v1/groups/group-child/rules/internet/pause", { method: "POST" }), {
      optimistic: (lists) => ({ ...lists, groups: lists.groups.map((group) => ({ ...group, access: "paused" as const })) }),
    });
    answerRefresh();
    await flush();
    stop();
    expect(store.getState().groups[0]?.access).toBe("paused");
  });

  it("dismisses a notice after 6 s, or 12 s with an Undo, and keeps an error", async () => {
    vi.useFakeTimers();
    const { store } = setup({ ...reads(() => childGroup()), "POST /api/v1/groups/group-child/rules/internet/pause": () => ({ json: {} }) });
    await store.reload();
    await store.mutate(async () => ({}));
    expect(store.getState().notice).toBe("Saved.");
    vi.advanceTimersByTime(NOTICE_MS);
    expect(store.getState().notice).toBe("");

    await applyGroupPause(store.mutate, childGroup(), { kind: "pauseUntil", until: null }, "America/New_York", undefined, ENGLISH);
    vi.advanceTimersByTime(NOTICE_MS);
    expect(store.getState().noticeAction?.label).toBe("Undo");
    vi.advanceTimersByTime(NOTICE_WITH_ACTION_MS - NOTICE_MS);
    expect(store.getState()).toMatchObject({ notice: "", noticeAction: null });

    await store.mutate(async () => Promise.reject(new Error("Nope.")));
    vi.advanceTimersByTime(NOTICE_WITH_ACTION_MS);
    expect(store.getState().error).toBe("Nope.");
  });

  it("refreshes on a timer until stopped", async () => {
    vi.useFakeTimers();
    const { store, server } = setup(reads(() => childGroup()));
    const stop = store.startRefreshing(1000, 2000);
    await vi.advanceTimersByTimeAsync(2500);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    // A full load at 0 and again at 2000 when it falls due; the tick between rereads what changes on its own.
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(2);
    expect(server.calls.filter((call) => call.path === "/api/v1/groups")).toHaveLength(3);
  });

  it("refreshes fully when nothing has loaded or a full load is due, and otherwise only what changes on its own", async () => {
    vi.useFakeTimers();
    const { store, server } = setup(reads(() => childGroup()));
    const sessions = () => server.calls.filter((call) => call.path === "/api/v1/auth/session").length;
    await expect(store.refresh(2000)).resolves.toBe(true);
    expect(sessions()).toBe(1);
    const afterLoad = server.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    await expect(store.refresh(2000)).resolves.toBe(false);
    expect(server.calls.slice(afterLoad).map((call) => call.path).sort()).toEqual([
      "/api/v1/devices",
      "/api/v1/groups",
      "/api/v1/rules",
      "/api/v1/sync",
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(store.refresh(2000)).resolves.toBe(true);
    expect(sessions()).toBe(2);
  });

  it("refreshes fully while the view is stale", async () => {
    let up = false;
    const routes = reads(() => childGroup());
    const { store } = setup(
      Object.fromEntries(Object.entries(routes).map(([path, handler]) => [path, (...args: Parameters<Handler>) => (up ? handler(...args) : offline())])),
    );
    await expect(store.refresh()).resolves.toBe(true);
    expect(store.getState().stale).toBe(true);
    up = true;
    await expect(store.refresh()).resolves.toBe(true);
    expect(store.getState().stale).toBe(false);
  });

  it("rereads only what changes on its own between full loads", async () => {
    vi.useFakeTimers();
    const { store, server } = setup(reads(() => childGroup()));
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    const afterLoad = server.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(server.calls.slice(afterLoad).map((call) => call.path).sort()).toEqual([
      "/api/v1/devices",
      "/api/v1/groups",
      "/api/v1/rules",
      "/api/v1/sync",
    ]);
  });

  it("keeps the same state and references, and tells no one, when a refresh brings nothing new", async () => {
    const { store } = setup(reads(() => childGroup()));
    await store.reload();
    const before = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);
    await store.reload();
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);
    expect(store.getState().groups).toBe(before.groups);
    expect(store.getState().rules).toBe(before.rules);
  });

  it("replaces only what changed, keeping the references of the rest", async () => {
    let paused = false;
    const { store } = setup({
      ...reads(() => childGroup({ access: paused ? "paused" : "available" })),
      "GET /api/v1/devices": () => ({ json: { devices: [{ id: "device-1", name: "A tablet" }] } }),
    });
    await store.reload();
    const before = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);
    paused = true;
    await store.reload();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().groups).not.toBe(before.groups);
    expect(store.getState().groups[0]?.access).toBe("paused");
    expect(store.getState().groups[0]?.suspension).toBe(before.groups[0]?.suspension);
    expect(store.getState().devices).toBe(before.devices);
    expect(store.getState().accounts).toBe(before.accounts);
  });

  it("sends nothing while hidden, and catches up as soon as it is shown", async () => {
    vi.useFakeTimers();
    let hidden = false;
    let onChange = () => {};
    const unsubscribe = vi.fn();
    const server = fakeServer(reads(() => childGroup()));
    const store = createHouseholdStore({
      words: () => ENGLISH,
      request: server.request,
      visibility: { hidden: () => hidden, subscribe: (callback) => ((onChange = callback), unsubscribe) },
    });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    const loaded = server.calls.length;

    hidden = true;
    onChange();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.calls).toHaveLength(loaded);

    hidden = false;
    onChange();
    await vi.advanceTimersByTimeAsync(10);
    // Shown again, it refreshes at once what the timer would have, and no more.
    const caught = server.calls.slice(loaded).map((call) => call.path);
    expect(caught).toContain("/api/v1/groups");
    expect(caught).not.toContain("/api/v1/auth/session");
    stop();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("asks for the session alongside the rest, not before it", async () => {
    const routes = reads(() => childGroup());
    const { store, server } = setup({ ...routes, "GET /api/v1/auth/session": () => new Promise<Reply>(() => {}) });
    void store.reload();
    await Promise.resolve();
    expect(server.calls.map((call) => call.path)).toEqual(expect.arrayContaining(["/api/v1/auth/session", "/api/v1/groups", "/api/v1/accounts"]));
  });

  it("sends nothing when shown again soon after a refresh finished", async () => {
    vi.useFakeTimers();
    let hidden = false;
    let onChange = () => {};
    const server = fakeServer(reads(() => childGroup()));
    const store = createHouseholdStore({
      words: () => ENGLISH,
      request: server.request,
      visibility: { hidden: () => hidden, subscribe: (callback) => ((onChange = callback), () => {}) },
    });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    const loaded = server.calls.length;
    hidden = true;
    onChange();
    await vi.advanceTimersByTimeAsync(300);
    hidden = false;
    onChange();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    expect(server.calls).toHaveLength(loaded);
  });

  it("counts a refresh on showing the tab, so a quick second return sends nothing", async () => {
    vi.useFakeTimers();
    let hidden = false;
    let onChange = () => {};
    const server = fakeServer(reads(() => childGroup()));
    const store = createHouseholdStore({
      words: () => ENGLISH,
      request: server.request,
      visibility: { hidden: () => hidden, subscribe: (callback) => ((onChange = callback), () => {}) },
    });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    const loaded = server.calls.length;
    hidden = true;
    onChange();
    await vi.advanceTimersByTimeAsync(5000);
    hidden = false;
    onChange();
    await vi.advanceTimersByTimeAsync(10);
    const returned = server.calls.length;
    expect(returned).toBeGreaterThan(loaded);
    hidden = true;
    onChange();
    await vi.advanceTimersByTimeAsync(100);
    hidden = false;
    onChange();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    expect(server.calls).toHaveLength(returned);
  });

  it("sends nothing more when shown again while a tick is still waiting on the server", async () => {
    vi.useFakeTimers();
    let hidden = false;
    let onChange = () => {};
    let slow = false;
    const routes = reads(() => childGroup());
    const server = fakeServer({ ...routes, "GET /api/v1/sync": () => (slow ? new Promise<Reply>(() => {}) : routes["GET /api/v1/sync"]!(undefined)) });
    const store = createHouseholdStore({
      words: () => ENGLISH,
      request: server.request,
      visibility: { hidden: () => hidden, subscribe: (callback) => ((onChange = callback), () => {}) },
    });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    slow = true;
    await vi.advanceTimersByTimeAsync(1000);
    hidden = true;
    onChange();
    hidden = false;
    const sent = server.calls.length;
    onChange();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    expect(server.calls).toHaveLength(sent);
  });

  it("reloads in full on the next tick after a refresh failed", async () => {
    vi.useFakeTimers();
    let fail = false;
    const routes = reads(() => childGroup());
    const { store, server } = setup({ ...routes, "GET /api/v1/sync": () => (fail ? { status: 500, json: { error: { message: "Down." } } } : routes["GET /api/v1/sync"]!(undefined)) });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(10);
    fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().stale).toBe(true);
    fail = false;
    const sessions = server.calls.filter((call) => call.path === "/api/v1/auth/session").length;
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(sessions + 1);
    expect(store.getState().stale).toBe(false);
  });

  it("does not stack a refresh behind one still waiting on the server", async () => {
    vi.useFakeTimers();
    let release = () => {};
    const routes = reads(() => childGroup());
    const { store, server } = setup({
      ...routes,
      "GET /api/v1/auth/session": () => new Promise<Reply>((resolve) => (release = () => resolve(routes["GET /api/v1/auth/session"]!(undefined) as Reply))),
    });
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(5000);
    // The first load's reads, all sent at once, and nothing after them while the session waits.
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(1);
    expect(server.calls).toHaveLength(8);
    release();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    expect(store.getState().status).toBe("ready");
  });
});

describe("household store on the web (no offline guard)", () => {
  it("says why the first load failed, and keeps the page when a later refresh fails", async () => {
    let fail = true;
    const routes = reads(() => childGroup());
    const { store } = setup({ ...routes, "GET /api/v1/groups": () => (fail ? { status: 500, json: { error: { message: "Database unavailable." } } } : routes["GET /api/v1/groups"]!(undefined)) });
    await store.reload();
    expect(store.getState()).toMatchObject({ loaded: true, status: "loading", error: "Database unavailable." });

    fail = false;
    store.dismissFeedback();
    await store.reload();
    fail = true;
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "ready", error: "" });
    expect(store.getState().groups).toHaveLength(1);
    // A stale web page still sends writes; the server decides.
    expect(store.canControl()).toBe(true);
  });

  it("takes back the first load's error once a load works", async () => {
    let down = true;
    const routes = reads(() => childGroup());
    const { store } = setup({ ...routes, "GET /api/v1/groups": () => (down ? offline() : routes["GET /api/v1/groups"]!(undefined)) });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "loading", stale: true, unreachable: true, error: "Can't reach FamilyFi." });

    down = false;
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "ready", stale: false, unreachable: false, error: "" });
  });

  it("reports a refused session as signed out, without an error to show", async () => {
    const { store } = setup({ ...reads(() => childGroup()), "GET /api/v1/auth/session": () => ({ status: 401, json: { error: { message: "Sign in." } } }) });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "signedOut", error: "" });
  });
});

describe("household store with an offline guard (a phone)", () => {
  it("goes stale when a refresh fails, and then never sends or queues a write", async () => {
    let reachable = true;
    const routes = reads(() => childGroup());
    const { store, server } = setup(
      {
        ...routes,
        "GET /api/v1/groups": () => (reachable ? routes["GET /api/v1/groups"]!(undefined) : offline()),
        "POST /api/v1/groups/group-child/rules/internet/resume": () => ({ json: {} }),
      },
      { offlineGuard: GUARD },
    );
    await store.reload();
    reachable = false;
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: true, unreachable: true, error: GUARD.stale, errorKind: "stale" });
    expect(store.getState().groups).toHaveLength(1);
    expect(store.canControl()).toBe(false);

    await expect(runGroupHeaderAction(store.mutate, childGroup(), "resume")).resolves.toBeUndefined();
    expect(store.getState().error).toBe(GUARD.notSent);
    expect(server.calls.some((call) => call.method === "POST")).toBe(false);

    // Coming back does not replay the refused tap, and answers the "not sent" message.
    reachable = true;
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: false, unreachable: false, error: "" });
    expect(store.canControl()).toBe(true);
    expect(server.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("takes back the stale message on the next good read", async () => {
    let reachable = true;
    const routes = reads(() => childGroup());
    const { store } = setup({ ...routes, "GET /api/v1/groups": () => (reachable ? routes["GET /api/v1/groups"]!(undefined) : offline()) }, { offlineGuard: GUARD });
    await store.reload();
    reachable = false;
    await store.reload();
    expect(store.getState().error).toBe(GUARD.stale);

    reachable = true;
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: false, error: "", errorKind: null });
  });

  it("keeps a write's error and its link when a refresh then fails", async () => {
    const link = { label: "Set up your own", url: "https://github.com/nickberardi/familyfi#install" };
    let reachable = true;
    const routes = reads(() => childGroup());
    const { store } = setup(
      {
        ...routes,
        "GET /api/v1/groups": () => (reachable ? routes["GET /api/v1/groups"]!(undefined) : offline()),
        "POST /api/v1/rules/quarantine/on": () => ({ status: 403, json: { error: { code: "demo_locked", message: "This is a shared demo.", link } } }),
      },
      { offlineGuard: GUARD },
    );
    await store.reload();
    await store.mutate((send) => send("/api/v1/rules/quarantine/on", { method: "POST" }));
    await flush();
    reachable = false;
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: true, error: "This is a shared demo.", errorLink: link });
  });

  it("tells a refused refresh from one that reached nothing", async () => {
    const routes = reads(() => childGroup());
    const { store } = setup(
      { ...routes, "GET /api/v1/groups": () => Promise.reject(new ApiError("Server error.", 500, "internal")) as never },
      { offlineGuard: GUARD },
    );
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: true, unreachable: false });
  });

  it("says a write that lost its connection may not have been sent, and reads the truth", async () => {
    let reachable = true;
    const routes = reads(() => childGroup());
    const { store } = setup(
      {
        ...routes,
        "GET /api/v1/auth/session": () => (reachable ? routes["GET /api/v1/auth/session"]!(undefined) : offline()),
        "POST /api/v1/groups/group-child/unblock/end": offline,
      },
      { offlineGuard: GUARD },
    );
    await store.reload();
    reachable = false;
    await runGroupHeaderAction(store.mutate, childGroup(), "resume");
    await flush();
    expect(store.getState()).toMatchObject({ stale: true, error: GUARD.maybeNotSent, errorKind: "maybeNotSent" });

    // The next good read answers it.
    reachable = true;
    await store.reload();
    expect(store.getState()).toMatchObject({ stale: false, error: "", errorKind: null });
  });

  it("turns controls off once signed out", async () => {
    const { store } = setup(
      { ...reads(() => childGroup()), "GET /api/v1/auth/session": () => ({ status: 401, json: { error: { message: "Sign in." } } }) },
      { offlineGuard: GUARD },
    );
    await store.reload();
    expect(store.getState().status).toBe("signedOut");
    expect(store.canControl()).toBe(false);
  });
});

describe("household store device read", () => {
  it("reads one device for its page, by its encoded MAC address, without keeping it", async () => {
    const one = { mac: "02:00:00:00:00:0a", lastSeenAt: null, presenceCheckedAt: "2026-03-04T14:59:30Z" };
    const { store, server } = setup({ ...reads(() => childGroup()), "GET /api/v1/devices/02%3A00%3A00%3A00%3A00%3A0a": () => ({ json: { device: one } }) });
    await expect(store.readDevice("02:00:00:00:00:0a")).resolves.toEqual(one);
    expect(server.calls.map((call) => call.path)).toEqual(["/api/v1/devices/02%3A00%3A00%3A00%3A00%3A0a"]);
    expect(store.getState().devices).toEqual([]);
  });
});

describe("household store gateway reach", () => {
  it("reads when FamilyFi last reached the gateway, and null from a server before it", async () => {
    let unifi: Record<string, unknown> = { status: "connected", error: null, lastSyncAt: null, lastReachedAt: "2026-09-14T20:14:00.000Z" };
    const { store } = setup({ ...reads(() => childGroup()), "GET /api/v1/connection": () => ({ json: { unifi } }) });
    await expect(store.readGatewayReachedAt()).resolves.toBe("2026-09-14T20:14:00.000Z");
    unifi = { status: "connected", error: null, lastSyncAt: null };
    await expect(store.readGatewayReachedAt()).resolves.toBeNull();
  });
});

describe("household store compatibility check", () => {
  const health = (json: Record<string, unknown>): Handler => () => ({ json });
  const current = { version: API_VERSION, apiVersion: API_VERSION, minAppApiVersion: MIN_APP_API_VERSION };

  function checking(routes: Record<string, Handler>) {
    const server = fakeServer(routes);
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, offlineGuard: GUARD, checkCompatibility: true });
    return { store, server };
  }

  it("asks /health beside the household and loads when the server is compatible", async () => {
    const { store, server } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": health(current) });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "ready", compatibility: null });
    expect(server.calls.map((call) => call.path)).toContain("/api/v1/health?clientType=app");
    expect(server.calls).toHaveLength(9);
  });

  it("decides nothing from a health answer with no body", async () => {
    const { store } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": () => ({ json: null }) });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "ready", compatibility: null });
  });

  it("keeps the household unread from a server older than this client can read", async () => {
    // A server from before API 0.41.0 sends only its release version: 0.34 left out Checkup's message.
    const { store } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": health({ version: "0.34.0" }) });
    await store.reload();
    const state = store.getState();
    expect(state).toMatchObject({
      status: "incompatible",
      loaded: true,
      compatibility: { status: "update_server", appApiVersion: API_VERSION, serverApiVersion: "0.34.0" },
    });
    expect(state.groups).toEqual([]);
    expect(state.rules).toEqual([]);
    expect(store.canControl()).toBe(false);
  });

  it("asks for an app update when the server no longer serves this client", async () => {
    const { store } = checking({
      ...reads(() => childGroup()),
      "GET /api/v1/health?clientType=app": health({ version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" }),
    });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_app", serverApiVersion: "99.0.0" } });
    expect(store.getState().groups).toEqual([]);
  });

  it("loads once the server is updated, and a refresh while incompatible checks again", async () => {
    let answer: Record<string, unknown> = { version: "0.34.0" };
    const { store, server } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": () => ({ json: answer }) });
    await store.reload();
    expect(store.getState().status).toBe("incompatible");
    answer = current;
    vi.useFakeTimers();
    const stop = store.startRefreshing(1000, 60_000);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(store.getState()).toMatchObject({ status: "ready", compatibility: null });
    expect(store.getState().groups.map((group) => group.id)).toEqual(["group-child"]);
    expect(server.calls.filter((call) => call.path === "/api/v1/health?clientType=app")).toHaveLength(2);
  });

  it("drops the household it had once the server can't be read, and sends no write", async () => {
    let answer: Record<string, unknown> = current;
    const routes = reads(() => childGroup());
    const server = fakeServer({ ...routes, "GET /api/v1/health?clientType=app": () => ({ json: answer }) });
    // No offline guard: the check alone keeps writes from going out.
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, checkCompatibility: true });
    await store.reload();
    expect(store.getState().groups).toHaveLength(1);
    answer = { version: "0.34.0" };
    store.checkServer();
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "incompatible", session: null, groups: [], rules: [], household: null, accounts: [] });
    const sent = server.calls.length;
    await expect(store.mutate((request) => request("/api/v1/groups/group-child", { method: "PATCH", body: {} }))).resolves.toBeUndefined();
    expect(server.calls).toHaveLength(sent);
  });

  it("asks /health only beside the first read, not on every refresh", async () => {
    const { store, server } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": health(current) });
    vi.useFakeTimers();
    const stop = store.startRefreshing(1000, 3000);
    await vi.advanceTimersByTimeAsync(5000);
    stop();
    // Live refreshes and the full reload at 3 s all read without asking again.
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session").length).toBeGreaterThan(1);
    expect(server.calls.filter((call) => call.path === "/api/v1/health?clientType=app")).toHaveLength(1);
  });

  it("checks again after checkServer, so a server updated in the background is never read unchecked", async () => {
    let answer: Record<string, unknown> = current;
    const { store, server } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": () => ({ json: answer }) });
    await store.reload();
    expect(store.getState().status).toBe("ready");
    // The server updates past this app while it is in the background; it comes back and checks.
    answer = { version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" };
    await store.refresh();
    expect(store.getState().status).toBe("ready");
    store.checkServer();
    await store.refresh();
    // A live refresh, not a full reload, and it checked.
    expect(server.calls.filter((call) => call.path === "/api/v1/auth/session")).toHaveLength(1);
    expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_app" }, groups: [] });
  });

  it("checks again after a read that couldn't reach the server, which may have restarted on a new release", async () => {
    let answer: Record<string, unknown> = current;
    let down = false;
    const routes = reads(() => childGroup());
    const rules = routes["GET /api/v1/rules"]!;
    const { store } = checking({
      ...routes,
      "GET /api/v1/rules": (body) => (down ? offline() : rules(body)),
      "GET /api/v1/health?clientType=app": () => ({ json: answer }),
    });
    await store.reload();
    down = true;
    await store.refresh();
    down = false;
    answer = { version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" };
    await store.refresh();
    expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_app" } });
  });

  it("checks again after a write that couldn't reach the server", async () => {
    let answer: Record<string, unknown> = current;
    const { store } = checking({
      ...reads(() => childGroup()),
      "PATCH /api/v1/groups/group-child": offline,
      "GET /api/v1/health?clientType=app": () => ({ json: answer }),
    });
    await store.reload();
    await store.mutate((request) => request("/api/v1/groups/group-child", { method: "PATCH", body: {} }));
    answer = { version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" };
    await store.refresh();
    expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_app" } });
  });

  it("lets an older check not answer for a newer checkServer", async () => {
    let release!: () => void;
    let first = true;
    const { store, server } = checking({
      ...reads(() => childGroup()),
      "GET /api/v1/health?clientType=app": () => {
        if (!first) return { json: current };
        first = false;
        return new Promise<Reply>((resolve) => (release = () => resolve({ json: current })));
      },
    });
    const loading = store.reload();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    // The Connection page opens while the launch check is still under way.
    store.checkServer();
    release();
    await loading;
    await store.refresh();
    expect(server.calls.filter((call) => call.path === "/api/v1/health?clientType=app")).toHaveLength(2);
  });

  it.each([
    ["the check answers before the write ends", true],
    ["the write ends before the check answers", false],
  ])("keeps a check due until a read acts on it, when a write sets the read aside and %s", async (_name, checkFirst) => {
    // The app comes back to the foreground after the server updated past it, and the person taps
    // a control while the check is still under way.
    let held = false;
    const checks: (() => void)[] = [];
    const answerHealth = () => checks.splice(0).forEach((answer) => answer());
    let answerWrite: () => void = () => {};
    const server = fakeServer({
      ...reads(() => childGroup()),
      "GET /api/v1/health?clientType=app": () =>
        held ? new Promise<Reply>((resolve) => checks.push(() => resolve({ json: { version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" } }))) : { json: current },
      "POST /api/v1/groups/group-child/rules/internet/pause": () => new Promise<Reply>((resolve) => (answerWrite = () => resolve({ json: {} }))),
    });
    const store = createHouseholdStore({ words: () => ENGLISH, request: server.request, offlineGuard: GUARD, checkCompatibility: true });
    await store.reload();
    expect(store.getState().status).toBe("ready");
    held = true;
    store.checkServer();
    const reloading = store.reload();
    await flush();
    const writing = store.mutate((send) => send("/api/v1/groups/group-child/rules/internet/pause", { method: "POST" }));
    await flush();
    if (checkFirst) {
      answerHealth();
      await reloading;
      answerWrite();
    } else {
      answerWrite();
      await writing;
      await flush();
      answerHealth();
    }
    await Promise.all([reloading, writing]);
    // A read that asks again is answered the same way.
    await vi.waitFor(() => {
      answerHealth();
      expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_app" }, groups: [] });
    });
  });

  it("asks again beside the next read when a check could not be made", async () => {
    let healthy = false;
    const { store, server } = checking({
      ...reads(() => childGroup()),
      "GET /api/v1/health?clientType=app": () => (healthy ? { json: current } : { status: 503, json: { error: { message: "Degraded." } } }),
    });
    await store.reload();
    healthy = true;
    await store.refresh();
    await store.refresh();
    expect(server.calls.filter((call) => call.path === "/api/v1/health?clientType=app")).toHaveLength(2);
  });

  it("keeps a known mismatch when a later check can't be made", async () => {
    let health: Handler = () => ({ json: { version: "0.34.0" } });
    const { store } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": (body) => health(body) });
    await store.reload();
    expect(store.getState().status).toBe("incompatible");
    health = () => ({ status: 503, json: { error: { message: "Degraded." } } });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "incompatible", compatibility: { status: "update_server" }, groups: [] });
  });

  it("lets a check that fails decide nothing", async () => {
    const { store } = checking({ ...reads(() => childGroup()), "GET /api/v1/health?clientType=app": () => ({ status: 503, json: { error: { message: "Degraded." } } }) });
    await store.reload();
    expect(store.getState()).toMatchObject({ status: "ready", compatibility: null });
  });

  it("reports a 401 when the household load fails on a compatible server", async () => {
    const { store } = checking({
      ...reads(() => childGroup()),
      "GET /api/v1/health?clientType=app": health(current),
      "GET /api/v1/auth/session": () => ({ status: 401, json: { error: { message: "Sign in." } } }),
    });
    await store.reload();
    expect(store.getState().status).toBe("signedOut");
  });

  it("never asks /health when the client doesn't check (the web)", async () => {
    const { store, server } = setup(reads(() => childGroup()));
    await store.reload();
    expect(server.calls.filter((call) => call.path.startsWith("/api/v1/health"))).toEqual([]);
  });
});
