/**
 * Invariant: a filter rule (v2) on a content filter that can't hold windows (`policy.schedule:
 * false`) is switched by FamilyFi at each window edge: a pass is asked for at the next edge, the
 * first pass after FamilyFi was down applies what the window calls for now, and an edge that went
 * by with no pass is reported. Against the mock gateway only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { edgePassAt, missedEdgesText, requestReconcileAt, runReconcileOnce, setPluginCapabilitiesForTests, setReconcileClientForTests } from "@/server/reconciliation";
import { createRule, RuleCreateBody } from "@/server/rules";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const at = (hour: number) => new Date(Date.UTC(2027, 0, 12, hour));

describe("edge syncs for a filter that can't hold windows", () => {
  let client: ReturnType<typeof fixtureUnifiClient>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(at(17));
    await resetDatabase();
    await configureConnectedHousehold();
    await prisma().household.update({ where: { id: "default" }, data: { timezone: "UTC" } });
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    setPluginCapabilitiesForTests({ policy: { schedule: false, state: false } });
  });

  afterEach(() => {
    setPluginCapabilitiesForTests(undefined);
    setReconcileClientForTests(undefined);
    vi.useRealTimers();
  });

  const content = () => client.state.contentPolicies.filter((policy) => policy.name.startsWith("Evenings"));

  it("asks for a pass at each edge, applies the window on return, and reports the missed edge", async () => {
    const group = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma", familyRole: FamilyRole.child } });
    await seedDevice({ mac: "02:00:00:00:00:01", groupId: group.id, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
    await createRule(RuleCreateBody.parse({ name: "Evenings", kind: "filter", groupIds: [group.id], picks: ["FAMILY"], mode: "scheduled", windows: [{ name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" }] }));

    await runReconcileOnce();
    expect(content().filter((policy) => policy.enabled)).toEqual([]);
    expect(edgePassAt()).toEqual(at(18));

    vi.setSystemTime(at(18));
    await runReconcileOnce();
    expect(content().map((policy) => [policy.enabled, policy.schedule])).toEqual([[true, { mode: "ALWAYS" }]]);
    expect(edgePassAt()).toEqual(at(20));

    // FamilyFi is down through the 20:00 edge.
    vi.setSystemTime(at(21));
    await runReconcileOnce();
    expect(content().filter((policy) => policy.enabled)).toEqual([]);
    const run = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } });
    expect(run?.error).toContain(missedEdgesText(1));
    // A note on the run only: a change the pass applied carries no error for it.
    expect(await prisma().changeResult.count({ where: { syncRunId: run!.id, error: { contains: "schedule start" } } })).toBe(0);
    expect(missedEdgesText(2)).toContain("2 schedule starts and ends");
    expect(edgePassAt()).toEqual(new Date(Date.UTC(2027, 0, 13, 18)));
  });

  it("runs the pass it asked for once the edge comes, and keeps only the soonest edge", async () => {
    vi.useRealTimers();
    const now = new Date();
    requestReconcileAt(new Date(now.getTime() + 60_000), now);
    requestReconcileAt(new Date(now.getTime() + 120_000), now);
    expect(edgePassAt()).toEqual(new Date(now.getTime() + 60_000));
    requestReconcileAt(new Date(now.getTime() + 5), now);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(edgePassAt()).toBeNull();
  });
});
