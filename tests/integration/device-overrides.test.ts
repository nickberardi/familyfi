import { FamilyRole, GroupKind, RuleKind, RuleLiftKind, RuleMode } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDatabaseDumpForTests } from "@/server/database-dump";
import { prisma } from "@/server/db";
import { expireDeviceOverrides, liveOverride } from "@/server/device-overrides";
import { assignDevice, forgetDevice, getDevice, publicDevices } from "@/server/devices";
import { chooseFamilyfiComputer } from "@/server/familyfi-computer";
import { deleteGroup } from "@/server/groups";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { runReconcileOnce } from "@/server/reconciliation";
import { deleteRule, updateRule } from "@/server/rule-lifts";
import { stopAutoUpdateForTests } from "@/server/updater";
import { stopUpstreamProbeForTests } from "@/server/upstream/schedule";
import { createInternetRule, resetDatabase, seedDevice } from "../helpers/db";
import { adminSession } from "../helpers/session";

const TABLET = "02:00:00:00:00:01";
const PHONE = "02:00:00:00:00:02";
const LAPTOP = "02:00:00:00:00:03";

function familyGroup(name: string) {
  return prisma().group.create({ data: { kind: GroupKind.family, name, familyRole: FamilyRole.child } });
}

/** The group's hidden pause rule, which a device's own block sits on. */
function pauseRule(groupId: string) {
  return prisma().rule.create({
    data: { name: "Pause", kind: RuleKind.internet, mode: RuleMode.always, enabled: false, systemGroupId: groupId, groups: { create: { groupId } } },
  });
}

function override(ruleId: string, deviceId: string, until: Date = new Date(Date.now() + 60 * 60_000)) {
  return prisma().ruleDevice.create({ data: { ruleId, deviceId, kind: RuleLiftKind.pause, until } });
}

type Tx = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];

const rows = () => prisma().ruleDevice.findMany({ orderBy: [{ ruleId: "asc" }, { deviceId: "asc" }] });

/** A child's tablet with a block of its own and an exception to a rule shared with a second group. */
async function blockedTablet() {
  const group = await familyGroup("Betsy");
  const other = await familyGroup("Ava");
  const shared = await createInternetRule([group.id, other.id]);
  const pause = await pauseRule(group.id);
  const tablet = await seedDevice({ mac: TABLET, groupId: group.id });
  await override(shared.id, tablet.id);
  await override(pause.id, tablet.id);
  return { group, other, shared, pause, tablet };
}

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  // An import re-arms both schedules; a later test's reset must not race them.
  stopUpstreamProbeForTests();
  stopAutoUpdateForTests();
  setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
});

describe("what one device does apart from its group", () => {
  it("deletes rows whose time has passed and keeps the rest", async () => {
    const group = await familyGroup("Betsy");
    const rule = await createInternetRule([group.id]);
    const now = Date.now();
    const ended = await seedDevice({ mac: TABLET, groupId: group.id });
    const running = await seedDevice({ mac: PHONE, groupId: group.id });
    const open = await seedDevice({ mac: LAPTOP, groupId: group.id });
    await override(rule.id, ended.id, new Date(now - 60_000));
    await override(rule.id, running.id, new Date(now + 60_000));
    await override(rule.id, open.id);

    await runReconcileOnce();

    expect((await rows()).map((row) => row.deviceId).sort()).toEqual([running.id, open.id].sort());
  });

  it("ends a row at the very moment it runs until, for readers and the pass that deletes it alike", async () => {
    const group = await familyGroup("Betsy");
    const rule = await createInternetRule([group.id]);
    const now = new Date();
    const later = new Date(now.getTime() + 1);
    const ending = await override(rule.id, (await seedDevice({ mac: TABLET, groupId: group.id })).id, now);
    const running = await override(rule.id, (await seedDevice({ mac: PHONE, groupId: group.id })).id, later);
    const open = await override(rule.id, (await seedDevice({ mac: LAPTOP, groupId: group.id })).id);
    const live = [ending, running, open].filter((row) => liveOverride(row, now)).map((row) => row.deviceId);

    await expireDeviceOverrides(now);

    expect(live).toEqual([running.deviceId, open.deviceId]);
    expect((await rows()).map((row) => row.deviceId).sort()).toEqual([...live].sort());
  });

  it("ends a device's rows when it changes group", async () => {
    const { group, other } = await blockedTablet();

    await assignDevice(TABLET, other.id);
    expect(await rows()).toEqual([]);

    await assignDevice(TABLET, group.id);
    expect(await rows()).toEqual([]);
  });

  it("ends a device's rows when it is taken out of its group", async () => {
    const { group } = await blockedTablet();

    await assignDevice(TABLET, null);
    expect(await rows()).toEqual([]);

    await assignDevice(TABLET, group.id);
    expect(await rows()).toEqual([]);
  });

  it("keeps rows when a device is assigned to the group it is already in", async () => {
    const group = await familyGroup("Betsy");
    const rule = await createInternetRule([group.id]);
    const tablet = await seedDevice({ mac: TABLET, groupId: group.id });
    await override(rule.id, tablet.id);

    await assignDevice(TABLET, group.id);

    expect(await rows()).toHaveLength(1);
  });

  it("ends rows when its group is deleted", async () => {
    const { group } = await blockedTablet();

    await deleteGroup(group.id);

    expect(await rows()).toEqual([]);
  });

  it("ends rows when the device turns out to run FamilyFi", async () => {
    await blockedTablet();

    await chooseFamilyfiComputer(TABLET);

    expect(await rows()).toEqual([]);
  });

  it("ends rows when an import resets devices", async () => {
    await blockedTablet();
    const { archive } = await exportHousehold();
    const { accountId } = await adminSession();

    await importHousehold("apply", archive, { accountId });

    expect(await rows()).toEqual([]);
  });

  it("ends rows when a rule stops covering the group", async () => {
    const { group, other, shared, pause, tablet } = await blockedTablet();
    const phone = await seedDevice({ mac: PHONE, groupId: other.id });
    await override(shared.id, phone.id);

    await updateRule(await adminSession(), shared.id, { groupIds: [other.id] });

    expect((await rows()).map(({ ruleId, deviceId }) => ({ ruleId, deviceId })).sort((a, b) => a.deviceId.localeCompare(b.deviceId))).toEqual(
      [{ ruleId: pause.id, deviceId: tablet.id }, { ruleId: shared.id, deviceId: phone.id }].sort((a, b) => a.deviceId.localeCompare(b.deviceId)),
    );
    expect((await prisma().ruleGroup.findMany({ where: { ruleId: shared.id } })).map((link) => link.groupId)).not.toContain(group.id);
  });

  it("shows no row whose rule does not cover the device's group, as a household that ran an earlier version may have left", async () => {
    const { other, shared, pause } = await blockedTablet();
    const shown = async () => {
      const { overrides } = await getDevice(TABLET);
      expect((await publicDevices()).find((device) => device.mac === TABLET)!.overrides).toEqual(overrides);
      return overrides?.map((item) => [item.ruleId, item.kind]).sort();
    };
    expect(await shown()).toEqual([["internet", "block"], [shared.id, "pause"]].sort());

    // An earlier version moves a device, and takes a group off a rule, without knowing of these rows.
    await prisma().device.update({ where: { mac: TABLET }, data: { groupId: other.id } });
    expect(await shown()).toEqual([[shared.id, "pause"]]);
    await prisma().ruleGroup.delete({ where: { ruleId_groupId: { ruleId: shared.id, groupId: other.id } } });
    expect(await shown()).toBeUndefined();
    await prisma().device.update({ where: { mac: TABLET }, data: { groupId: null } });
    expect(await shown()).toBeUndefined();
    expect((await rows()).map((item) => item.ruleId).sort()).toEqual([pause.id, shared.id].sort());
  });

  it("removes the rows with a deleted rule", async () => {
    const { shared, pause } = await blockedTablet();

    await deleteRule(shared.id);

    expect((await rows()).map((row) => row.ruleId)).toEqual([pause.id]);
  });

  it("removes the rows with a forgotten device", async () => {
    await blockedTablet();

    await forgetDevice(TABLET);

    expect(await rows()).toEqual([]);
  });
});

/**
 * Starts `write` in a transaction of its own, then `move` while it is still open, and lets go only
 * once `move` is waiting on a row it holds: what a request that got there first does. `meanwhile` runs
 * while `move` waits there, and `rest` then in the first transaction, as the locks it takes after that.
 */
async function whileOpen(
  write: (tx: Tx) => Promise<unknown>,
  move: () => Promise<unknown>,
  { meanwhile, rest }: { meanwhile?: () => Promise<unknown>; rest?: (tx: Tx) => Promise<unknown> } = {},
) {
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  let holding!: () => void;
  const written = new Promise<void>((resolve) => (holding = resolve));
  const first = prisma().$transaction(
    async (tx) => {
      await write(tx);
      holding();
      await held;
      await rest?.(tx);
    },
    { timeout: 20_000 },
  );
  await written;
  const moving = move();
  await vi.waitFor(
    async () => {
      const [{ waiting }] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`;
      expect(waiting).toBeGreaterThan(0);
    },
    { timeout: 10_000, interval: 20 },
  );
  await meanwhile?.();
  letGo();
  await Promise.all([first, moving]);
}

/** The first locks a device's verb takes: its group, then the device. */
function verbHolds(groupId: string, deviceId: string) {
  return async (tx: Tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id" = ${deviceId} FOR UPDATE`;
  };
}

/** The rest of it, for one rule: the rule and its cover of the group, then the row unless either is gone. */
function verbWritesRow(groupId: string, ruleId: string, deviceId: string) {
  return async (tx: Tx) => {
    const rule = await tx.$queryRaw<unknown[]>`SELECT "id" FROM "Rule" WHERE "id" = ${ruleId} FOR KEY SHARE`;
    const cover = await tx.$queryRaw<unknown[]>`SELECT "ruleId" FROM "RuleGroup" WHERE "ruleId" = ${ruleId} AND "groupId" = ${groupId} FOR SHARE`;
    if (rule.length && cover.length) await tx.ruleDevice.create({ data: { ruleId, deviceId, kind: RuleLiftKind.pause, until: new Date(Date.now() + 60 * 60_000) } });
  };
}

/** All of a verb's write for one rule. */
function verbWrites(groupId: string, ruleId: string, deviceId: string) {
  return async (tx: Tx) => {
    await verbHolds(groupId, deviceId)(tx);
    await verbWritesRow(groupId, ruleId, deviceId)(tx);
  };
}

/** A move's hold and clear of one device, as `assignDevice` takes them once it has the groups. */
function moveHolds(deviceId: string) {
  return (tx: Tx) => tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id" = ${deviceId} FOR UPDATE`;
}

function moveClears(deviceId: string) {
  return (tx: Tx) => tx.ruleDevice.deleteMany({ where: { deviceId } });
}

describe("a device moved while another request writes a row for it", () => {
  /** A child's tablet, and a rule its group shares with a second one. */
  async function tabletUnderSharedRule() {
    const group = await familyGroup("Betsy");
    const other = await familyGroup("Ava");
    const shared = await createInternetRule([group.id, other.id]);
    const tablet = await seedDevice({ mac: TABLET, groupId: group.id });
    return { group, other, shared, tablet, write: verbWrites(group.id, shared.id, tablet.id) };
  }

  it("ends the row when the device is assigned elsewhere", async () => {
    const { other, write } = await tabletUnderSharedRule();

    await whileOpen(write, () => assignDevice(TABLET, other.id));

    expect(await rows()).toEqual([]);
  });

  it("ends the row when the device turns out to run FamilyFi", async () => {
    const { write } = await tabletUnderSharedRule();

    await whileOpen(write, () => chooseFamilyfiComputer(TABLET));

    expect(await rows()).toEqual([]);
  });

  it("waits for a verb that has the household before it takes the device that turns out to run FamilyFi", async () => {
    const { group, shared, tablet, write } = await tabletUnderSharedRule();
    const holdsHousehold = (tx: Tx) => tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = 'default' FOR UPDATE`;

    await whileOpen(holdsHousehold, () => chooseFamilyfiComputer(TABLET), { rest: write });

    expect(await rows()).toEqual([]);
    expect(await prisma().device.findUniqueOrThrow({ where: { id: tablet.id } })).toMatchObject({ groupId: null });
    expect(await prisma().ruleGroup.count({ where: { ruleId: shared.id, groupId: group.id } })).toBe(1);
  });

  it("ends the row when its group is deleted", async () => {
    const { group, write } = await tabletUnderSharedRule();

    await whileOpen(write, () => deleteGroup(group.id));

    expect(await rows()).toEqual([]);
  });

  it("ends the row when the rule stops covering the group, whose Block button stood for it", async () => {
    const { group, other, shared, write } = await tabletUnderSharedRule();
    await prisma().group.update({ where: { id: group.id }, data: { blockButtonRuleId: shared.id } });
    const session = await adminSession();

    await whileOpen(write, () => updateRule(session, shared.id, { groupIds: [other.id] }));

    expect(await rows()).toEqual([]);
  });

  it("ends the row of a device that joins a group while the group is being deleted", async () => {
    const { group, other, shared } = await tabletUnderSharedRule();
    // A rule of the group's own goes with it, after its devices have left: holding its row stops the delete there.
    const own = await createInternetRule([group.id], undefined, "Homework");
    const phone = await seedDevice({ mac: PHONE, groupId: other.id });

    await whileOpen(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${own.id} FOR UPDATE`,
      () => deleteGroup(group.id),
      {
        meanwhile: async () => {
          await assignDevice(PHONE, group.id);
          await override(shared.id, phone.id);
        },
      },
    );

    expect(await rows()).toEqual([]);
  });

  it("deletes the rule a group's Block button stands for while a verb writes a row for it", async () => {
    const { group, shared, tablet } = await tabletUnderSharedRule();
    await prisma().group.update({ where: { id: group.id }, data: { blockButtonRuleId: shared.id } });

    await whileOpen(verbHolds(group.id, tablet.id), () => deleteRule(shared.id), { rest: verbWritesRow(group.id, shared.id, tablet.id) });

    expect(await rows()).toEqual([]);
    expect(await prisma().rule.findUnique({ where: { id: shared.id } })).toBeNull();
  });

  it("deletes a group while one of its devices is moved away", async () => {
    const { group, shared, tablet } = await tabletUnderSharedRule();
    await override(shared.id, tablet.id);

    await whileOpen(moveHolds(tablet.id), () => deleteGroup(group.id), { rest: moveClears(tablet.id) });

    expect(await rows()).toEqual([]);
    expect(await prisma().group.findUnique({ where: { id: group.id } })).toBeNull();
  });

  it("deletes a group while a device that joined it meanwhile is moved away", async () => {
    const { group, other, shared } = await tabletUnderSharedRule();
    const own = await createInternetRule([group.id], undefined, "Homework");
    const phone = await seedDevice({ mac: PHONE, groupId: other.id });
    let deleting!: Promise<unknown>;
    let moving!: Promise<unknown>;
    let finish!: () => void;
    const joined = new Promise<void>((resolve) => (finish = resolve));

    // Holding the group's own rule stops the delete between its two transactions, for the phone to join.
    await whileOpen(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${own.id} FOR UPDATE`,
      async () => {
        deleting = deleteGroup(group.id);
        await joined;
      },
      {
        meanwhile: async () => {
          await assignDevice(PHONE, group.id);
          await override(shared.id, phone.id);
          // Another move takes the phone's row before the delete reaches it.
          let locked!: () => void;
          const holding = new Promise<void>((resolve) => (locked = resolve));
          moving = prisma().$transaction(
            async (tx) => {
              await moveHolds(phone.id)(tx);
              locked();
              await vi.waitFor(
                async () => {
                  const [{ waiting }] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query NOT ILIKE '%"Rule"%'`;
                  expect(waiting).toBeGreaterThan(0);
                },
                { timeout: 10_000, interval: 20 },
              );
              await moveClears(phone.id)(tx);
            },
            { timeout: 20_000 },
          );
          await holding;
          finish();
        },
      },
    );
    await Promise.all([deleting, moving]);

    expect(await rows()).toEqual([]);
    expect(await prisma().group.findUnique({ where: { id: group.id } })).toBeNull();
  });

  it("deletes a group's own rules while a verb locks them in id order", async () => {
    const { group, other } = await tabletUnderSharedRule();
    const own = (id: string) => prisma().rule.create({ data: { id, name: id, kind: RuleKind.internet, groups: { create: { groupId: group.id } } } });
    // Stored the other way round from their ids, so a delete that takes them as it finds them takes "b" first.
    await own("own-b");
    await own("own-a");
    const connection = { connectionIdentity: "test", siteId: "test", zoneId: "test", desiredFingerprint: "test", desiredRevision: 1 };
    const policy = await prisma().rulePolicy.create({ data: { ruleId: "own-b", windowKey: "", ...connection } });
    const phone = await seedDevice({ mac: PHONE, groupId: other.id });
    let verb!: Promise<unknown>;

    // Holding a rule's policy stops the delete before it reaches the rules, for a verb to start.
    await whileOpen(
      (tx) => tx.$queryRaw`SELECT "id" FROM "RulePolicy" WHERE "id" = ${policy.id} FOR UPDATE`,
      () => deleteGroup(group.id),
      {
        meanwhile: async () => {
          await assignDevice(PHONE, group.id);
          let locked!: () => void;
          const holding = new Promise<void>((resolve) => (locked = resolve));
          verb = prisma().$transaction(
            async (tx) => {
              await verbWrites(group.id, "own-a", phone.id)(tx);
              locked();
              await vi.waitFor(
                async () => {
                  const [{ waiting }] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query NOT ILIKE '%"RulePolicy"%'`;
                  expect(waiting).toBeGreaterThan(0);
                },
                { timeout: 10_000, interval: 20 },
              );
              await verbWritesRow(group.id, "own-b", phone.id)(tx);
            },
            { timeout: 20_000 },
          );
          await holding;
        },
      },
    );
    await verb;

    expect(await rows()).toEqual([]);
    expect(await prisma().group.findUnique({ where: { id: group.id } })).toBeNull();
  });
});
