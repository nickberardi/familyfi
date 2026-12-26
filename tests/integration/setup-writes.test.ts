import { beforeEach, describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { POST as createAccount } from "@/app/api/v1/accounts/route";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { POST as createGroup } from "@/app/api/v1/groups/route";
import { PUT as updateGroup } from "@/app/api/v1/groups/[id]/route";
import { POST as createRule } from "@/app/api/v1/rules/route";
import { PATCH as patchRule } from "@/app/api/v1/rules/[id]/route";
import type { ApiRequest } from "@/lib/api-client";
import { SCHEDULE_SUGGESTIONS, saveMembers, saveSchedules, saveSetupLogin, type SetupMember } from "@/lib/setup";
import { prisma } from "@/server/db";
import { presentRules, ruleInclude } from "@/server/rules";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { categories } from "../helpers/filter-values";

/**
 * First-time setup's writes, sent through the real group and rule routes: the methods and bodies
 * setup sends are the ones those routes take, and a retry after someone joins updates the rule.
 */
const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const ROUTES: { pattern: RegExp; method: string; handler: Handler }[] = [
  { pattern: /^\/api\/v1\/accounts$/, method: "POST", handler: createAccount as Handler },
  { pattern: /^\/api\/v1\/groups$/, method: "POST", handler: createGroup as Handler },
  { pattern: /^\/api\/v1\/groups\/([^/]+)$/, method: "PUT", handler: updateGroup },
  { pattern: /^\/api\/v1\/rules$/, method: "POST", handler: createRule as Handler },
  { pattern: /^\/api\/v1\/rules\/([^/]+)$/, method: "PATCH", handler: patchRule },
];

/** `ApiRequest` over the route handlers, as the browser's `request` sends it. */
function routeRequest(auth: SessionAuth): ApiRequest {
  return (async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const method = init.method ?? "GET";
    const route = ROUTES.find((entry) => entry.method === method && entry.pattern.test(path));
    if (!route) throw new Error(`No ${method} route for ${path}.`);
    const id = route.pattern.exec(path)?.[1] ?? "";
    const response = await route.handler(
      request(path, { method, auth, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }),
      { params: Promise.resolve({ id }) },
    );
    const json = (await response.json()) as { error?: { message?: string } };
    if (!response.ok) throw new Error(json.error?.message ?? `${method} ${path} answered ${response.status}.`);
    return json;
  }) as ApiRequest;
}

const bedtime = SCHEDULE_SUGGESTIONS.find((item) => item.id === "bedtime")!;
const homework = SCHEDULE_SUGGESTIONS.find((item) => item.id === "homework")!;

describe("setup writes", () => {
  let api: ApiRequest;

  beforeEach(async () => {
    await resetDatabase();
    const response = await login(
      request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }),
      }),
    );
    api = routeRequest(authFromLogin(response));
  });

  it("makes the parent's admin login for the adult the household step just added", async () => {
    const saved = await saveMembers(api, [{ name: "Sam", role: "adult" }], ENGLISH);
    const sam = saved.members[0]!;
    const signIns: string[] = [];
    const result = await saveSetupLogin(
      api,
      async (username) => (signIns.push(username), null),
      { groupId: sam.id!, username: "Sam", password: "long-enough", confirm: "long-enough" },
      sam.name,
      null,
      ENGLISH,
    );
    expect(result).toEqual({ made: "sam", error: null });
    expect(signIns).toEqual(["sam"]);
    const account = await prisma().account.findUnique({ where: { username: "sam" } });
    expect(account).toMatchObject({ groupId: sam.id, displayName: "Sam", isAdmin: true, kind: "personal" });
  });

  it("adds the household and its suggested schedules", async () => {
    const saved = await saveMembers(api, [
      { name: "Sam", role: "adult" },
      { name: "Ava", role: "teen" },
      { name: "Leo", role: "child" },
    ], ENGLISH);
    expect(saved.error).toBeNull();
    const groups = await prisma().group.findMany({ orderBy: { createdAt: "asc" } });
    expect(groups.map((group) => [group.name, group.kind, group.familyRole])).toEqual([
      ["Sam", "family", "adult"],
      ["Ava", "family", "teen"],
      ["Leo", "family", "child"],
    ]);

    const result = await saveSchedules(api, [bedtime, homework], saved.members, {}, ENGLISH);
    expect(result.error).toBeNull();
    const rules = await prisma().rule.findMany({ where: { id: { notIn: ["quarantine", "dns", "countries"] } }, include: ruleInclude, orderBy: { name: "asc" } });
    const shown = new Map((await presentRules(rules)).map((rule) => [rule.id, rule]));
    const byId = new Map(groups.map((group) => [group.id, group.name]));
    expect(
      rules.map((rule) => ({
        name: rule.name,
        kind: rule.kind,
        mode: rule.mode,
        ...(rule.kind === "filter" ? { filterValues: shown.get(rule.id)!.filterValues } : {}),
        groups: rule.groups.map((link) => byId.get(link.groupId)).sort(),
        windows: rule.windows.map(({ days, start, end }) => ({ days, start, end })),
      })),
    ).toEqual([
      { name: "Children’s bedtime", kind: "internet", mode: "scheduled", groups: ["Leo"], windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "20:30", end: "07:00" }] },
      { name: "Homework", kind: "filter", mode: "scheduled", filterValues: categories(4, 8, 24), groups: ["Ava", "Leo"], windows: [{ days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00" }] },
      { name: "Teens’ bedtime", kind: "internet", mode: "scheduled", groups: ["Ava"], windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "22:00", end: "06:30" }] },
    ]);
  });

  it("changes a saved role, and adds someone who joins before a retry to the rule already made", async () => {
    const first = await saveMembers(api, [{ name: "Leo", role: "child" }], ENGLISH);
    const made = await saveSchedules(api, [bedtime], first.members, {}, ENGLISH);
    expect(Object.keys(made.created)).toEqual(["childrensBedtime"]);

    const joined: SetupMember[] = [...first.members, { name: "Mia", role: "teen" }];
    const second = await saveMembers(api, joined.map((member) => (member.name === "Mia" ? { ...member, role: "child" } : member)), ENGLISH);
    expect(second.error).toBeNull();
    const retried = await saveSchedules(api, [bedtime], second.members, made.created, ENGLISH);
    expect(retried.error).toBeNull();

    const rules = await prisma().rule.findMany({ where: { id: { notIn: ["quarantine", "dns", "countries"] } }, include: { groups: { include: { group: true } } } });
    expect(rules.map((rule) => [rule.name, rule.groups.map((link) => link.group.name).sort()])).toEqual([["Children’s bedtime", ["Leo", "Mia"]]]);

    const leo = second.members.find((member) => member.name === "Leo")!;
    const roleChange = await saveMembers(api, [{ ...leo, role: "teen" }], ENGLISH);
    expect(roleChange.error).toBeNull();
    expect((await prisma().group.findUniqueOrThrow({ where: { id: leo.id } })).familyRole).toBe("teen");
  });
});
