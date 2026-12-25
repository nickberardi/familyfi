import { beforeEach, describe, expect, it } from "vitest";
import { GET as listGroups, POST as createGroupRoute } from "@/app/api/v1/groups/route";
import { GET as getGroupRoute } from "@/app/api/v1/groups/[id]/route";
import { POST as blockRoute } from "@/app/api/v1/groups/[id]/block/route";
import { createRule, RuleCreateBody } from "@/server/rules";
import { resetDatabase } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { pairingAdminAuth } from "../helpers/pairing";
import { categories } from "../helpers/filter-values";

const json = { "content-type": "application/json" };

async function things(admin: SessionAuth) {
  const created = await createGroupRoute(request("/api/v1/groups", { method: "POST", auth: admin, headers: json, body: JSON.stringify({ kind: "things", name: "TV" }) }));
  return ((await created.json()) as { group: { id: string } }).group;
}

describe("GET /groups?include=status", () => {
  let admin: SessionAuth;
  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
  });

  it("adds each group's card status only when asked", async () => {
    const tv = await things(admin);
    const plain = (await (await listGroups(request("/api/v1/groups", { auth: admin }))).json()) as { groups: Record<string, unknown>[] };
    expect(plain.groups[0]).not.toHaveProperty("status");

    const listed = (await (await listGroups(request("/api/v1/groups?include=status", { auth: admin }))).json()) as { groups: { id: string; status: unknown }[] };
    expect(listed.groups.find((group) => group.id === tv.id)?.status).toEqual({ badge: "online", line: "No internet rule", change: "none", blocked: false, block: { run: "block" }, internet: false, rules: [] });
  });

  it("says the internet is off, and no way to block it, while a block alone blocks", async () => {
    const tv = await things(admin);
    const params = { params: Promise.resolve({ id: tv.id }) };
    expect((await blockRoute(request(`/api/v1/groups/${tv.id}/block`, { method: "POST", auth: admin, headers: json, body: "{}" }), params)).status).toBe(200);
    const read = await getGroupRoute(request(`/api/v1/groups/${tv.id}?include=status`, { auth: admin }), { params: Promise.resolve({ id: tv.id }) });
    const { group } = (await read.json()) as { group: { status: Record<string, unknown> } };
    expect(group.status).toMatchObject({ badge: "blocked", blocked: true, internet: true });
    expect(group.status).not.toHaveProperty("block");
  });

  it("lists the group's category, app and website rules by their own names, apart from the internet", async () => {
    const tv = await things(admin);
    const streaming = (await createRule(RuleCreateBody.parse({ name: "Streaming TV", kind: "filter", groupIds: [tv.id], filterValues: categories(4), mode: "always" }))).rule.id;
    const social = (await createRule(RuleCreateBody.parse({ name: "Social", kind: "filter", groupIds: [tv.id], filterValues: categories(24), mode: "always", enabled: false }))).rule.id;
    const listed = (await (await listGroups(request("/api/v1/groups?include=status", { auth: admin }))).json()) as { groups: { id: string; status: Record<string, unknown> }[] };
    expect(listed.groups.find((group) => group.id === tv.id)?.status).toMatchObject({
      internet: false,
      rules: [
        { id: streaming, name: "Streaming TV", blocking: true },
        { id: social, name: "Social", blocking: false },
      ],
    });
  });
});
