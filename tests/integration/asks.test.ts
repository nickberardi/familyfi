/**
 * Asking for more time: FamilyFi Me on a child's phone asks on its own group, to be unblocked or for
 * minutes in a rule's window, and a parent answers it by its id. Yes lifts whatever blocks what the
 * ask is about. Any other write that lifts it answers yes too, and an ask nobody answers closes on
 * its own.
 */
import { randomBytes } from "node:crypto";
import { GroupKind, RuleKind, RuleMode } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { POST as fileAskRoute } from "@/app/api/v1/groups/[id]/asks/route";
import { POST as answerRoute } from "@/app/api/v1/groups/[id]/asks/[askId]/answer/route";
import { POST as blockGroupRoute } from "@/app/api/v1/groups/[id]/block/route";
import { POST as extendGroupRoute } from "@/app/api/v1/groups/[id]/extend/route";
import { POST as resumeGroupRoute } from "@/app/api/v1/groups/[id]/resume/route";
import { POST as unblockGroupRoute } from "@/app/api/v1/groups/[id]/unblock/route";
import { POST as blockDeviceRoute } from "@/app/api/v1/devices/[mac]/block/route";
import { POST as extendDeviceRoute } from "@/app/api/v1/devices/[mac]/extend/route";
import { POST as resumeDeviceRoute } from "@/app/api/v1/devices/[mac]/resume/route";
import { POST as unblockDeviceRoute } from "@/app/api/v1/devices/[mac]/unblock/route";
import { POST as pauseRuleRoute } from "@/app/api/v1/rules/[id]/pause/route";
import { POST as resumeRuleRoute } from "@/app/api/v1/rules/[id]/resume/route";
import { GET as oneGroup } from "@/app/api/v1/groups/[id]/route";
import { GET as allGroups } from "@/app/api/v1/groups/route";
import { PUT as putHousehold } from "@/app/api/v1/settings/household/route";
import { DELETE as deletePush, PUT as putPush } from "@/app/api/v1/paired/devices/[id]/push/route";
import { GET as sessionRoute } from "@/app/api/v1/auth/session/route";
import { alertText } from "@/lib/alert-copy";
import { askCard } from "@/lib/ask-alert";
import { askSheetOptions } from "@/lib/group-ask";
import { answerAsk as sendAnswer } from "@/lib/group-writes";
import type { HouseholdStore } from "@/lib/household-store";
import type { Group, GroupAsk } from "@/lib/types";
import { registerPush } from "@/server/alerts/registrations";
import { ASKS_PER_HOUR, closeLapsedAsks, tellAnsweredAsks } from "@/server/asks";
import { answerAsk } from "@/server/ask-answers";
import { prisma } from "@/server/db";
import { assignDevice } from "@/server/devices";
import { runReconcileOnce, setAutoReconcileForTests, setReconcileClientForTests } from "@/server/reconciliation";
import { configureConnectedHousehold, resetDatabase, seedContentRule, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimWatchRequest, pairAgent, pairChildPhone, pairHomeAssistant, pairingAdminAuth, pairPhone } from "../helpers/pairing";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";
import { MockUnifiClient } from "@/server/unifi/mock";
import { categories } from "../helpers/filter-values";

const json = { "content-type": "application/json" };
const MINUTE = 60_000;

function post(path: string, auth: SessionAuth, body?: unknown) {
  return request(path, { method: "POST", auth, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

const groupParams = (id: string) => ({ params: Promise.resolve({ id }) });

function ask(auth: SessionAuth, groupId: string, body: unknown) {
  return fileAskRoute(post(`/api/v1/groups/${groupId}/asks`, auth, body), groupParams(groupId));
}

function answer(auth: SessionAuth, groupId: string, askId: string, body: unknown) {
  return answerRoute(post(`/api/v1/groups/${groupId}/asks/${askId}/answer`, auth, body), { params: Promise.resolve({ id: groupId, askId }) });
}

const decline = (auth: SessionAuth, groupId: string, askId: string) => answer(auth, groupId, askId, { answer: "no" });

const groupRoutes = { block: blockGroupRoute, unblock: unblockGroupRoute, resume: resumeGroupRoute, extend: extendGroupRoute };
const deviceRoutes = { block: blockDeviceRoute, unblock: unblockDeviceRoute, resume: resumeDeviceRoute, extend: extendDeviceRoute };
const ruleRoutes = { pause: pauseRuleRoute, resume: resumeRuleRoute };

function onGroup(verb: keyof typeof groupRoutes, auth: SessionAuth, groupId: string, body: unknown = {}) {
  return groupRoutes[verb](post(`/api/v1/groups/${groupId}/${verb}`, auth, body), groupParams(groupId));
}

function onDevice(verb: keyof typeof deviceRoutes, auth: SessionAuth, mac: string, body: unknown = {}) {
  return deviceRoutes[verb](post(`/api/v1/devices/${mac}/${verb}`, auth, body), { params: Promise.resolve({ mac }) });
}

function onRule(verb: keyof typeof ruleRoutes, auth: SessionAuth, ruleId: string, body: unknown = {}) {
  return ruleRoutes[verb](post(`/api/v1/rules/${ruleId}/${verb}`, auth, body), groupParams(ruleId));
}

async function readGroup(auth: SessionAuth, groupId: string): Promise<Group> {
  const response = await oneGroup(request(`/api/v1/groups/${groupId}`, { auth }), groupParams(groupId));
  expect(response.status).toBe(200);
  return ((await response.json()) as { group: Group }).group;
}

async function askOf(response: Response): Promise<GroupAsk> {
  expect(response.status).toBe(200);
  return ((await response.json()) as { group: Group }).group.ask!;
}

const hhmm = (date: Date) => date.toISOString().slice(11, 16);

/** A scheduled internet rule on `groupId` whose window, every day, ran from an hour ago until `endsIn` from now. */
async function windowRule(groupId: string, endsIn = 2 * 60 * MINUTE, name = "Homework") {
  const now = Date.now();
  return prisma().rule.create({
    data: {
      name,
      kind: RuleKind.internet,
      mode: RuleMode.scheduled,
      groups: { create: { groupId } },
      windows: { create: [{ position: 0, name: "", days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(new Date(now - 60 * MINUTE)), end: hhmm(new Date(now + endsIn)) }] },
    },
  });
}

/** A scheduled internet rule on `groupId` whose window, every day, starts `startsIn` from now (to the minute) and runs an hour. */
async function upcomingRule(groupId: string, startsIn: number, name = "Bedtime") {
  const start = new Date(Math.ceil((Date.now() + startsIn) / MINUTE) * MINUTE);
  const rule = await prisma().rule.create({
    data: {
      name,
      kind: RuleKind.internet,
      mode: RuleMode.scheduled,
      groups: { create: { groupId } },
      windows: { create: [{ position: 0, name: "", days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(start), end: hhmm(new Date(start.getTime() + 60 * MINUTE)) }] },
    },
  });
  return { rule, start };
}

describe("asking for more time", () => {
  let admin: SessionAuth;
  let child: SessionAuth;
  let emma: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    await prisma().household.update({ where: { id: "default" }, data: { timezone: "UTC" } });
    admin = await pairingAdminAuth();
    emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    child = bearer((await pairChildPhone(admin, emma.id)).token);
  });

  it("asks to be unblocked, alerts the parents, and a parent's yes by its id ends the block once", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    const phone = (await pairPhone(admin)).device.id;
    await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.new"] });
    expect((await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 3 * 60 * MINUTE).toISOString() })).status).toBe(200);

    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect(waiting).toMatchObject({ about: "pause", state: "waiting" });
    expect(waiting.minutes).toBeUndefined();
    // The household's timeout, an hour, comes before the pause's end.
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.at)).toBe(60 * MINUTE);
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: waiting.id, state: "waiting" });
    const alerts = await prisma().alertEvent.findMany({ where: { kind: "ask.new" } });
    expect(alerts.map((alert) => [alert.deviceId, alert.detail])).toEqual([[phone, { g: emma.id, n: "Emma", a: "pause", e: expect.any(Number), i: waiting.id }]]);

    const yes = await answer(admin, emma.id, waiting.id, { answer: "yes", until: null });
    expect(yes.status).toBe(200);
    const group = ((await yes.json()) as { group: Group }).group;
    expect(group.suspension.active).toBe(false);
    expect(group.ask).toMatchObject({ id: waiting.id, state: "yes", by: { name: "Household admin" } });
    // A second parent answering the same ask is told it has closed.
    const again = await answer(admin, emma.id, waiting.id, { answer: "yes", until: null });
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe("ask_closed");
    // The child reads the answer on its own group.
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ state: "yes", by: { name: "Household admin" } });
  });

  it("asks to be unblocked for a length, and a parent's yes gives the pause a break that long", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    const phone = (await pairPhone(admin)).device.id;
    await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.new"] });
    const pauseEnd = new Date(Date.now() + 3 * 60 * MINUTE);
    expect((await onGroup("block", admin, emma.id, { until: pauseEnd.toISOString() })).status).toBe(200);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause", minutes: 30 }));
    expect(waiting).toMatchObject({ about: "pause", state: "waiting", minutes: 30 });
    const alerts = await prisma().alertEvent.findMany({ where: { kind: "ask.new" } });
    expect(alerts.map((alert) => alert.detail)).toEqual([{ g: emma.id, n: "Emma", a: "pause", m: 30, e: Math.floor(pauseEnd.getTime() / 1000), i: waiting.id }]);
    // Outside the limits a window's ask has.
    expect(await errorCode(await ask(child, emma.id, { about: "pause", minutes: 1 }))).toBe("invalid_request");

    // A parent's own resume never takes a time: only a yes to an ask does.
    const breakEnd = new Date(Date.now() + 30 * MINUTE).toISOString();
    expect(await errorCode(await onGroup("resume", admin, emma.id, { of: "block", until: breakEnd }))).toBe("invalid_request");
    const yes = await answer(admin, emma.id, waiting.id, { answer: "yes", until: breakEnd });
    expect(yes.status).toBe(200);
    const group = ((await yes.json()) as { group: Group }).group;
    // On a break: not paused, allowed until then, and the pause blocks again after until its own end.
    expect(group.suspension).toMatchObject({ active: false, until: pauseEnd.toISOString(), resumesAt: breakEnd, by: { name: "Household admin" } });
    expect(group.allowance).toMatchObject({ active: true, until: breakEnd });
    expect(group.access).toBe("allowed");
    expect(group.ask).toMatchObject({ id: waiting.id, state: "yes" });
    const block = await prisma().rule.findUniqueOrThrow({ where: { systemGroupId: emma.id } });
    expect(block).toMatchObject({ enabled: true, pauseActive: true, pauseUntil: new Date(breakEnd), expiresAt: pauseEnd });
    // The child reads the break too.
    expect((await readGroup(child, emma.id)).suspension).toMatchObject({ active: false, resumesAt: breakEnd });

    // The card's Resume (ending the unblock) puts the pause back at once.
    expect((await onGroup("resume", admin, emma.id, { of: "unblock" })).status).toBe(200);
    const back = await readGroup(admin, emma.id);
    expect(back.suspension).toMatchObject({ active: true, until: pauseEnd.toISOString() });
    expect(back.suspension.resumesAt).toBeUndefined();
  });

  it("ends the pause when the time asked runs past it, and keeps a break when the pause has no end", async () => {
    const pauseEnd = new Date(Date.now() + 20 * MINUTE);
    expect((await onGroup("block", admin, emma.id, { until: pauseEnd.toISOString() })).status).toBe(200);
    const first = await askOf(await ask(child, emma.id, { about: "pause", minutes: 60 }));
    const past = await answer(admin, emma.id, first.id, { answer: "yes", until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    expect(past.status).toBe(200);
    expect(((await past.json()) as { group: Group }).group.suspension).toEqual({ active: false, until: null, by: null });

    // A pause with no end: the break ends and the pause blocks again, until a parent ends it.
    await prisma().ask.deleteMany();
    expect((await onGroup("block", admin, emma.id)).status).toBe(200);
    const second = await askOf(await ask(child, emma.id, { about: "pause", minutes: 30 }));
    const breakEnd = new Date(Date.now() + 30 * MINUTE);
    expect((await answer(admin, emma.id, second.id, { answer: "yes", until: breakEnd.toISOString() })).status).toBe(200);
    expect((await readGroup(admin, emma.id)).suspension).toMatchObject({ active: false, until: null, resumesAt: breakEnd.toISOString() });
    // Past the break, the pause reads as blocking again.
    await prisma().rule.update({ where: { systemGroupId: emma.id }, data: { pauseUntil: new Date(Date.now() - MINUTE) } });
    expect((await readGroup(admin, emma.id)).suspension).toMatchObject({ active: true, until: null });
    // A new pause leaves no break behind.
    await prisma().rule.update({ where: { systemGroupId: emma.id }, data: { pauseUntil: breakEnd } });
    expect((await onGroup("block", admin, emma.id)).status).toBe(200);
    expect(await prisma().rule.findUniqueOrThrow({ where: { systemGroupId: emma.id } })).toMatchObject({ enabled: true, pauseActive: false, pauseUntil: null });
  });

  it("takes only a whole answer: yes with a time, null or nothing, or no alone", async () => {
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    const until = new Date(Date.now() + 30 * MINUTE).toISOString();
    for (const body of [{}, { answer: "maybe" }, { answer: true }, { answer: "no", until }, { answer: "yes", minutes: 30 }, { answer: "yes", ruleId: "a-rule" }, { answer: "yes", until: "later" }]) {
      const refused = await answer(admin, emma.id, waiting.id, body);
      expect([refused.status, await errorCode(refused)], JSON.stringify(body)).toEqual([400, "invalid_request"]);
    }
    const unread = await answerRoute(
      request(`/api/v1/groups/${emma.id}/asks/${waiting.id}/answer`, { method: "POST", auth: admin, headers: json, body: '{"answer":"yes"' }),
      { params: Promise.resolve({ id: emma.id, askId: waiting.id }) },
    );
    expect([unread.status, await errorCode(unread)]).toEqual([400, "invalid_json"]);
    // It named no length, so a yes has to say one, or that there is none.
    expect(await errorCode(await answer(admin, emma.id, waiting.id, { answer: "yes" }))).toBe("invalid_request");
    expect(await errorCode(await answer(admin, emma.id, waiting.id, { answer: "yes", until: new Date(Date.now() - MINUTE).toISOString() }))).toBe("invalid_request");
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
    expect((await readGroup(admin, emma.id)).suspension.active).toBe(true);
  });

  describe("what a yes to unblock lifts", () => {
    /** Always on, so it is how the group is set up and never what blocks it, unless it is the Block button default. */
    const contentRule = (groupId: string) => seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId } } });
    const linkOf = (ruleId: string, groupId: string) => prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId, groupId } } });
    const thing = async () => {
      const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
      const video = await contentRule(tv.id);
      await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });
      return { tv, video };
    };

    it("only the pause: a break for the minutes asked, and nothing of its rules", async () => {
      const video = await contentRule(emma.id);
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause", minutes: 30 }));
      const response = await answer(admin, emma.id, waiting.id, { answer: "yes" });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { group: Group; rules: unknown[]; change: unknown };
      expect(Object.keys(body).sort()).toEqual(["change", "group", "rules"]);
      expect(body.rules).toEqual([]);
      expect(Math.abs(Date.parse(body.group.suspension.resumesAt!) - (Date.now() + 30 * MINUTE))).toBeLessThan(5_000);
      expect((await linkOf(video.id, emma.id)).pauseActive).toBe(false);
    });

    it.each([
      ["for the minutes asked", undefined],
      ["until resumed", null],
    ])("only the Block button default: that rule, %s, as a parent's own lift", async (_name, until) => {
      const { tv, video } = await thing();
      const waiting = await askOf(await ask(child, tv.id, { about: "pause", minutes: 30 }));
      const response = await answer(admin, tv.id, waiting.id, { answer: "yes", until });
      expect(response.status).toBe(200);
      const { group, rules } = (await response.json()) as { group: Group; rules: { id: string }[] };
      expect(rules.map((rule) => rule.id)).toEqual([video.id]);
      expect(group.ask).toMatchObject({ id: waiting.id, state: "yes" });
      const link = await linkOf(video.id, tv.id);
      expect(link).toMatchObject({ pauseActive: true, pauseKind: "pause" });
      if (until === null) expect(link.pauseUntil).toBeNull();
      else expect(Math.abs(link.pauseUntil!.getTime() - (Date.now() + 30 * MINUTE))).toBeLessThan(5_000);
    });

    it("more than one thing: the group's unblock, which ends the pause and lifts them all until then", async () => {
      const { tv, video } = await thing();
      const homework = await windowRule(tv.id);
      await onGroup("block", admin, tv.id);
      const waiting = await askOf(await ask(child, tv.id, { about: "pause", minutes: 30 }));
      const until = new Date(Date.now() + 45 * MINUTE);
      const response = await answer(admin, tv.id, waiting.id, { answer: "yes", until: until.toISOString() });
      expect(response.status).toBe(200);
      const { group, rules } = (await response.json()) as { group: Group; rules: { id: string }[] };
      expect(group.suspension).toEqual({ active: false, until: null, by: null });
      expect(rules.map((rule) => rule.id).sort()).toEqual([homework.id, video.id].sort());
      for (const { id } of rules) expect(await linkOf(id, tv.id)).toMatchObject({ pauseActive: true, pauseKind: "allow", pauseUntil: until });
    });
  });

  it("asks to unblock a Thing for a length, which the Thing's Unblock gives", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });
    const waiting = await askOf(await ask(child, tv.id, { about: "pause", minutes: 120 }));
    expect(waiting).toMatchObject({ about: "pause", minutes: 120, from: { name: "Emma" } });
    const yes = await onGroup("unblock", admin, tv.id, { ruleId: video.id, until: new Date(Date.now() + 120 * MINUTE).toISOString() });
    expect(yes.status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: waiting.id, state: "yes", minutes: 120 });
  });

  it("lifts nothing for a yes to unblock once nothing blocks any more, and the ask keeps waiting", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });
    const waiting = await askOf(await ask(child, tv.id, { about: "pause", minutes: 120 }));
    await prisma().rule.update({ where: { id: video.id }, data: { enabled: false } });
    const { rule: later } = await upcomingRule(tv.id, 30 * MINUTE);
    await expect(answerAsk(await adminSession(), tv.id, waiting.id, { answer: "yes" })).rejects.toMatchObject({ status: 409, code: "not_blocked" });
    expect((await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: later.id, groupId: tv.id } } })).pauseActive).toBe(false);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
  });

  it("asks for minutes in a window, and a yes lifts the rule for the group that long, never past the window's end", async () => {
    const homework = await windowRule(emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
    expect(waiting).toMatchObject({ about: "rule", ruleId: homework.id, minutes: 30, state: "waiting" });
    const before = Date.now();
    const yes = await answer(admin, emma.id, waiting.id, { answer: "yes" });
    expect(yes.status).toBe(200);
    const link = await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: homework.id, groupId: emma.id } } });
    expect(link).toMatchObject({ pauseActive: true, pauseKind: "allow" });
    expect(Math.abs(link.pauseUntil!.getTime() - (before + 30 * MINUTE))).toBeLessThan(5_000);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("yes");

    // A window ending in 20 minutes: an hour's yes ends with it, and so does the ask unanswered.
    const reading = await windowRule(emma.id, 20 * MINUTE, "Reading");
    const short = await askOf(await ask(child, emma.id, { about: "rule", ruleId: reading.id, minutes: 60 }));
    const windowEnd = Date.parse(short.expiresAt!);
    expect(windowEnd - Date.now()).toBeLessThanOrEqual(20 * MINUTE);
    expect((await answer(admin, emma.id, short.id, { answer: "yes" })).status).toBe(200);
    const capped = await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: reading.id, groupId: emma.id } } });
    expect(capped.pauseUntil!.getTime()).toBe(windowEnd);
  });

  /** Every change record the database is asked to write fails, as on a restart, until the returned function is called. */
  async function failChangeRecords() {
    await prisma().$executeRawUnsafe(`CREATE FUNCTION fail_change_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'database restarting'; END $$`);
    await prisma().$executeRawUnsafe(`CREATE TRIGGER fail_change_record BEFORE INSERT ON "ChangeResult" FOR EACH ROW EXECUTE FUNCTION fail_change_record()`);
    return async () => {
      await prisma().$executeRawUnsafe(`DROP TRIGGER IF EXISTS fail_change_record ON "ChangeResult"`);
      await prisma().$executeRawUnsafe(`DROP FUNCTION IF EXISTS fail_change_record()`);
    };
  }

  // Audit 2026-12-14 #2: the yes takes the ask, lifts, and records its change in one transaction.
  it.each([
    {
      name: "minutes in a window",
      setUp: async () => {
        const homework = await windowRule(emma.id);
        const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
        const lifted = async () => (await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: homework.id, groupId: emma.id } } })).pauseActive;
        return { waiting, yes: async () => answerAsk(await adminSession(), emma.id, waiting.id, { answer: "yes" }), lifted };
      },
    },
    {
      name: "being unpaused",
      setUp: async () => {
        expect((await onGroup("block", admin, emma.id)).status).toBe(200);
        const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
        const lifted = async () => !(await prisma().rule.findFirst({ where: { systemGroupId: emma.id, enabled: true } }));
        return { waiting, yes: async () => answerAsk(await adminSession(), emma.id, waiting.id, { answer: "yes", until: null }), lifted };
      },
    },
  ])("keeps an ask about $name and what its yes lifts in step when the change record fails", async ({ setUp }) => {
    const { waiting, yes, lifted } = await setUp();
    const state = async () => [(await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state, await lifted()];
    const restore = await failChangeRecords();
    try {
      await expect(yes()).rejects.toThrow(/database restarting/);
    } finally {
      await restore();
    }
    // Neither happened: the ask waits, with nothing lifted.
    expect(await state()).toEqual(["waiting", false]);
    // A second parent's Not now then leaves nothing lifted behind it.
    expect((await decline(admin, emma.id, waiting.id)).status).toBe(200);
    expect(await state()).toEqual(["no", false]);
  });

  it("calls the gateway only outside a yes's transaction, and its sync pass applies its change", async () => {
    // Every gateway call notes whether it runs inside a transaction that has written: the yes's,
    // which has from its first statement, holds the Household row and must not wait on the network.
    const inside: string[] = [];
    const methods = Object.getOwnPropertyNames(MockUnifiClient.prototype).filter(
      (name) => (MockUnifiClient.prototype as unknown as Record<string, unknown>)[name]?.constructor?.name === "AsyncFunction",
    );
    expect(methods.length).toBeGreaterThan(0);
    const prototype = MockUnifiClient.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of methods) {
      const real = prototype[name]!;
      vi.spyOn(prototype, name).mockImplementation(async function (this: unknown, ...args: unknown[]) {
        const [row] = await prisma().$queryRaw<{ tx: string | null }[]>`SELECT txid_current_if_assigned()::text AS tx`;
        if (row?.tx) inside.push(name);
        return real.apply(this, args);
      });
    }
    try {
      await configureConnectedHousehold();
      setReconcileClientForTests(fixtureUnifiClient());
      const homework = await windowRule(emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
      setAutoReconcileForTests(true);
      const yes = await answer(admin, emma.id, waiting.id, { answer: "yes" });
      expect(yes.status).toBe(200);
      const { change } = (await yes.json()) as { change: { changeId: string } };
      await vi.waitFor(async () => expect((await prisma().changeResult.findUniqueOrThrow({ where: { id: change.changeId } })).status).toBe("applied"), { timeout: 10_000 });
      expect(inside).toEqual([]);
    } finally {
      setAutoReconcileForTests(false);
      vi.restoreAllMocks();
    }
  });

  // familyfi#457: the heads-up's countdown asks before the window starts; a yes pushes its start back.
  it("asks in the five minutes before a window starts, and a yes counts from the start", async () => {
    const later = await upcomingRule(emma.id, 10 * MINUTE, "Late");
    const early = await ask(child, emma.id, { about: "rule", ruleId: later.rule.id, minutes: 30 });
    expect(early.status).toBe(409);
    expect(await errorCode(early)).toBe("not_blocked");

    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    const phone = (await pairPhone(admin)).device.id;
    await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.new"] });
    const { rule: bedtime, start } = await upcomingRule(emma.id, 2 * MINUTE);
    const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: bedtime.id, minutes: 30 }));
    expect(waiting).toMatchObject({ about: "rule", ruleId: bedtime.id, minutes: 30, state: "waiting" });
    // The parent's alert says until when a yes gives: from the window's start.
    const alerts = await prisma().alertEvent.findMany({ where: { kind: "ask.new" } });
    expect(alerts.map((alert) => alert.detail)).toEqual([{ g: emma.id, n: "Emma", a: "rule", r: bedtime.name, m: 30, w: Math.floor(start.getTime() / 1000), e: Math.floor(start.getTime() / 1000) + 3600, i: waiting.id }]);
    expect((await answer(admin, emma.id, waiting.id, { answer: "yes" })).status).toBe(200);
    const link = await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: bedtime.id, groupId: emma.id } } });
    expect(link).toMatchObject({ pauseActive: true, pauseKind: "allow" });
    expect(link.pauseUntil!.getTime()).toBe(start.getTime() + 30 * MINUTE);

    // A window already on: a yes counts from the answer (askableWindows), so the alert carries no start.
    const reading = await windowRule(emma.id, 60 * MINUTE, "Reading");
    const during = await askOf(await ask(child, emma.id, { about: "rule", ruleId: reading.id, minutes: 30 }));
    const latest = await prisma().alertEvent.findFirstOrThrow({ where: { kind: "ask.new" }, orderBy: { createdAt: "desc" } });
    expect(latest.detail).toMatchObject({ r: "Reading", m: 30, i: during.id });
    expect(latest.detail).not.toHaveProperty("w");
    expect(latest.detail).toHaveProperty("e");
  });

  it("asks as early as the household's heads-up says, and not at all with it off", async () => {
    // The child's phone reads how early it can ask with its sign-in.
    expect(await (await sessionRoute(request("/api/v1/auth/session", { auth: child }))).json()).toMatchObject({ askAheadMinutes: 5 });
    const put = (askAheadMinutes: number) =>
      putHousehold(request("/api/v1/settings/household", { method: "PUT", auth: admin, headers: json, body: JSON.stringify({ askAheadMinutes }) }));
    expect((await put(31)).status).toBe(400);
    expect((await put(10)).status).toBe(200);
    expect(await (await sessionRoute(request("/api/v1/auth/session", { auth: child }))).json()).toMatchObject({ askAheadMinutes: 10 });
    const { rule: bedtime } = await upcomingRule(emma.id, 8 * MINUTE);
    expect((await ask(child, emma.id, { about: "rule", ruleId: bedtime.id, minutes: 30 })).status).toBe(200);
    await prisma().ask.deleteMany({});

    expect((await put(0)).status).toBe(200);
    const off = await ask(child, emma.id, { about: "rule", ruleId: bedtime.id, minutes: 30 });
    expect(off.status).toBe(409);
    expect(await errorCode(off)).toBe("not_blocked");
  });

  it("takes a parent's Not now, and the child asks again only after the household's wait", async () => {
    expect((await putHousehold(request("/api/v1/settings/household", { method: "PUT", auth: admin, headers: json, body: JSON.stringify({ askWaitMinutes: 10 }) }))).status).toBe(200);
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    const no = await askOf(await decline(admin, emma.id, waiting.id));
    expect(no).toMatchObject({ state: "no", by: { name: "Household admin" } });
    expect(Date.parse(no.askAgainAt!) - Date.parse(no.answeredAt!)).toBe(10 * MINUTE);
    const soon = await ask(child, emma.id, { about: "pause" });
    expect(soon.status).toBe(409);
    expect(await errorCode(soon)).toBe("ask_too_soon");
    const twice = await decline(admin, emma.id, waiting.id);
    expect(twice.status).toBe(409);
    expect(await errorCode(twice)).toBe("ask_closed");
    // A yes by its id after a no is too late as well.
    expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(409);
    expect((await readGroup(admin, emma.id)).suspension.active).toBe(true);

    await prisma().ask.update({ where: { id: waiting.id }, data: { askAgainAt: new Date(Date.now() - MINUTE) } });
    expect((await ask(child, emma.id, { about: "pause" })).status).toBe(200);
  });

  it("takes a parent's answer through Home Assistant, which acts for the parent who connected it", async () => {
    const agent = bearer((await pairHomeAssistant(admin)).token);
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    // Yes by the ask's id, with the break a parent's yes gives: the pause is still there after it.
    const breakUntil = new Date(Date.now() + 30 * MINUTE).toISOString();
    const yes = await answer(agent, emma.id, waiting.id, { answer: "yes", until: breakUntil });
    expect(yes.status).toBe(200);
    const group = await readGroup(admin, emma.id);
    expect(group.ask).toMatchObject({ id: waiting.id, state: "yes", by: { name: "Household admin" } });
    expect(group.suspension).toMatchObject({ active: false, resumesAt: expect.any(String) });

    // Not now, on the next ask.
    const homework = await windowRule(emma.id);
    const next = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
    expect(await askOf(await decline(agent, emma.id, next.id))).toMatchObject({ state: "no", by: { name: "Household admin" } });
  });

  it("takes a parent's answer from their Watch, which acts for the parent whose phone set it up", async () => {
    const phone = bearer((await pairPhone(admin)).token);
    const watch = bearer(((await (await claimWatchRequest(phone)).json()) as { token: string }).token);
    // Yes to time off a rule, for what the child asked.
    const homework = await windowRule(emma.id);
    const first = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
    expect(await askOf(await answer(watch, emma.id, first.id, { answer: "yes" }))).toMatchObject({ id: first.id, state: "yes", by: { name: "Household admin" } });
    // Answered once: the second answer finds it closed.
    const again = await answer(watch, emma.id, first.id, { answer: "yes" });
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe("ask_closed");

    // Not now, on the next ask.
    await onGroup("block", admin, emma.id);
    const next = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect(await askOf(await decline(watch, emma.id, next.id))).toMatchObject({ state: "no", by: { name: "Household admin" } });
  });

  it("takes a yes about one device from a parent's Watch, though the Watch has no other device route", async () => {
    const den = await prisma().group.create({ data: { kind: GroupKind.things, name: "Den" } });
    const mac = "02:00:00:00:00:04";
    await seedDevice({ mac, groupId: den.id });
    const tv = await pairChildPhone(admin, emma.id);
    await prisma().pairedDevice.update({ where: { id: tv.device.id }, data: { clientType: "me-tv", groupId: den.id, networkMac: mac } });
    const watch = bearer(((await (await claimWatchRequest(bearer((await pairPhone(admin)).token))).json()) as { token: string }).token);
    await onDevice("block", admin, mac, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(bearer(tv.token), den.id, { about: "pause" }));
    // The Watch reads the list, which names the device to a parent.
    const list = ((await (await allGroups(request("/api/v1/groups", { auth: watch }))).json()) as { groups: Group[] }).groups;
    expect(list.find((group) => group.id === den.id)?.ask).toMatchObject({ id: waiting.id, deviceMac: mac });
    expect((await answer(watch, den.id, waiting.id, { answer: "yes" })).status).toBe(200);
    expect((await readGroup(admin, den.id)).ask).toMatchObject({ id: waiting.id, state: "yes" });
  });

  it("refuses an answer from the app's controls and from FamilyFi Me's Watch", async () => {
    const phone = bearer((await pairPhone(admin)).token);
    const controls = bearer(((await (await claimWatchRequest(phone, { clientType: "app-controls", clientId: "3b0e8f3e-0a52-4a5f-9a8e-2f4f7a6e1c11" })).json()) as { token: string }).token);
    const childWatch = bearer(((await (await claimWatchRequest(child, { clientType: "me-watch", clientId: "0c3f7a52-8a4e-4c1b-9d55-7f1e2b6a9c10" })).json()) as { token: string }).token);
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    for (const [auth, code] of [[controls, "app_scope"], [childWatch, "me_scope"]] as const) {
      const refused = await answer(auth, emma.id, waiting.id, { answer: "yes", until: null });
      expect(refused.status).toBe(403);
      expect(await errorCode(refused)).toBe(code);
    }
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: waiting.id, state: "waiting" });
  });

  it("refuses a yes by the ask's id from an agent, even one with full access", async () => {
    const agent = bearer((await pairAgent(admin)).token);
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    const yes = await answer(agent, emma.id, waiting.id, { answer: "yes", until: null });
    expect(yes.status).toBe(403);
    expect(await errorCode(yes)).toBe("agent_scope");
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
  });

  it("refuses a parent's Not now from any agent, even one with full access", async () => {
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    const full = await decline(bearer((await pairAgent(admin)).token), emma.id, waiting.id);
    expect(full.status).toBe(403);
    expect(await errorCode(full)).toBe("agent_scope");
    const readOnly = await decline(bearer((await pairAgent(admin, "agent:readOnly")).token), emma.id, waiting.id);
    expect(readOnly.status).toBe(403);
    expect(await errorCode(readOnly)).toBe("agent_scope");
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
  });

  it("refuses what a child cannot ask", async () => {
    const sam = await prisma().group.create({ data: { kind: GroupKind.family, name: "Sam" } });
    const parent = await ask(admin, emma.id, { about: "pause" });
    expect(parent.status).toBe(403);
    expect(await errorCode(parent)).toBe("child_only");
    expect((await ask(child, sam.id, { about: "pause" })).status).toBe(404);
    const unpaused = await ask(child, emma.id, { about: "pause" });
    expect(unpaused.status).toBe(409);
    expect(await errorCode(unpaused)).toBe("not_blocked");
    const always = await prisma().rule.create({ data: { name: "No internet", kind: RuleKind.internet, mode: RuleMode.always, groups: { create: { groupId: emma.id } } } });
    const allDay = await ask(child, emma.id, { about: "rule", ruleId: always.id, minutes: 30 });
    expect(allDay.status).toBe(409);
    expect(await errorCode(allDay)).toBe("always_on");
    const samsRule = await windowRule(sam.id);
    expect((await ask(child, emma.id, { about: "rule", ruleId: samsRule.id, minutes: 30 })).status).toBe(404);
    const homework = await windowRule(emma.id);
    for (const minutes of [0, 4, 241, 1.5]) expect((await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes })).status, String(minutes)).toBe(400);
    expect((await ask(child, emma.id, { about: "rule", ruleId: homework.id })).status).toBe(400);

    expect((await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 })).status).toBe(200);
    const second = await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 15 });
    expect(second.status).toBe(409);
    expect(await errorCode(second)).toBe("ask_waiting");
    // An ask is answered by its id on its own group alone: no other verb takes the id.
    const waiting = (await readGroup(admin, emma.id)).ask!;
    for (const refused of [await onGroup("unblock", admin, emma.id, { askId: waiting.id }), await onRule("pause", admin, homework.id, { askId: waiting.id })]) {
      expect([refused.status, await errorCode(refused)]).toEqual([400, "invalid_request"]);
    }
    expect((await answer(admin, sam.id, waiting.id, { answer: "yes" })).status).toBe(404);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
  });

  it("limits asks to a few an hour", async () => {
    await onGroup("block", admin, emma.id);
    await prisma().ask.createMany({
      data: Array.from({ length: ASKS_PER_HOUR }, () => ({ groupId: emma.id, fromGroupId: emma.id, about: "pause", state: "timedOut" as const, expiresAt: new Date() })),
    });
    const many = await ask(child, emma.id, { about: "pause" });
    expect(many.status).toBe(429);
    expect(await errorCode(many)).toBe("too_many_asks");
  });

  it("is answered yes by any write that lifts what it asks about", async () => {
    await onGroup("block", admin, emma.id);
    const paused = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect((await onGroup("unblock", admin, emma.id)).status).toBe(200);
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: paused.id, state: "yes" });

    const homework = await windowRule(emma.id);
    const windowAsk = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
    // Pausing the rule for everyone lifts it for Emma as well.
    expect((await onRule("pause", admin, homework.id)).status).toBe(200);
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: windowAsk.id, state: "yes" });
  });

  it("asks to unblock a Thing its Block button rule blocks, and what the card's Unblock sends says yes", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    // Nothing blocks TV yet that its Unblock is for: always-on Video is how TV is set up.
    expect(await errorCode(await ask(child, tv.id, { about: "pause" }))).toBe("not_blocked");
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });

    const waiting = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect(waiting).toMatchObject({ about: "pause", state: "waiting", from: { groupId: emma.id, name: "Emma" } });
    // Video has no end, so the ask waits for the household's timeout.
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.at)).toBe(60 * MINUTE);
    // Resume ends a pause alone, so it never answers this ask while Video blocks TV.
    expect((await onGroup("resume", admin, tv.id, { of: "block" })).status).toBe(200);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
    // The yes is what the card's Unblock sends here ("Unblock Video for TV?"): Video lifted for TV.
    const yes = await onGroup("unblock", admin, tv.id, { ruleId: video.id, until: new Date(Date.now() + 30 * MINUTE).toISOString() });
    expect(yes.status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: waiting.id, state: "yes", by: { name: "Household admin" } });
  });

  it("asks a family group to be unblocked only while it is paused, whatever its Block button default", async () => {
    const gaming = await seedContentRule({ name: "Gaming", mode: RuleMode.always, filterValues: categories(5), groups: { create: { groupId: emma.id } } });
    await prisma().group.update({ where: { id: emma.id }, data: { blockButtonRuleId: gaming.id } });
    expect(await errorCode(await ask(child, emma.id, { about: "pause" }))).toBe("not_blocked");
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 10 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    // It ends with the pause, not with Gaming, which never ends.
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.at)).toBeLessThanOrEqual(10 * MINUTE);
    expect((await onGroup("resume", admin, emma.id, { of: "block" })).status).toBe(200);
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: waiting.id, state: "yes" });
  });

  it("keeps an ask to unblock a Thing waiting while its Block button rule blocks, and answers it when that rule is lifted any way", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });
    const waiting = await askOf(await ask(child, tv.id, { about: "pause" }));

    // A ten-minute pause ends before Video does, which never does: the ask still waits for the timeout.
    await onGroup("block", admin, tv.id, { until: new Date(Date.now() + 10 * MINUTE).toISOString() });
    expect(await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ state: "waiting", endsWithBlock: false });
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).expiresAt.getTime() - Date.parse(waiting.at)).toBe(60 * MINUTE);
    // Resuming the pause leaves Video blocking TV, so the ask is not answered.
    expect((await onGroup("resume", admin, tv.id, { of: "block" })).status).toBe(200);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");

    // Video allowed for TV alone answers it.
    expect((await onGroup("unblock", admin, tv.id, { ruleId: video.id, until: new Date(Date.now() + 30 * MINUTE).toISOString() })).status).toBe(200);
    expect(await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ state: "yes", answeredByName: "Household admin" });

    // So does Video paused for everyone.
    expect((await onGroup("resume", admin, tv.id, { ruleId: video.id })).status).toBe(200);
    const again = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect((await onRule("pause", admin, video.id)).status).toBe(200);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: again.id } })).state).toBe("yes");
  });

  it("re-times an ask to unblock a Thing when a resume leaves only its Block button rule, which ends sooner", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const now = Date.now();
    const video = await seedContentRule({
        name: "Video",
        mode: RuleMode.scheduled,
        filterValues: categories(4),
        groups: { create: { groupId: tv.id } },
        windows: { create: [{ position: 0, name: "", days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(new Date(now - 60 * MINUTE)), end: hhmm(new Date(now + 5 * MINUTE)) }] },
      });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });
    await onGroup("block", admin, tv.id);
    const waiting = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.at)).toBe(60 * MINUTE);
    expect((await onGroup("resume", admin, tv.id, { of: "block" })).status).toBe(200);
    const after = await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(after).toMatchObject({ state: "waiting", endsWithBlock: true });
    expect(after.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(5 * MINUTE);
  });

  it("tells a window that comes on during a pause's break as blocking, never as allowed", async () => {
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause", minutes: 30 }));
    const breakEnd = new Date(Date.now() + 30 * MINUTE).toISOString();
    expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: breakEnd })).status).toBe(200);
    await windowRule(emma.id);
    const group = await readGroup(admin, emma.id);
    expect(group.suspension).toMatchObject({ active: false, resumesAt: breakEnd });
    expect(group.allowance.active).toBe(false);
    expect(group.access).not.toBe("allowed");
  });

  it("answers an ask to be unblocked with the group's unblock, the card's Unblock while a window blocks it too", async () => {
    const homework = await windowRule(emma.id);
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    const yes = await onGroup("unblock", admin, emma.id);
    expect(yes.status).toBe(200);
    const group = ((await yes.json()) as { group: Group }).group;
    expect(group.suspension.active).toBe(false);
    expect(group.ask).toMatchObject({ id: waiting.id, state: "yes" });
    expect(await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: homework.id, groupId: emma.id } } })).toMatchObject({ pauseActive: true, pauseKind: "allow" });
  });

  it("closes an ask nobody answered: with its block when that ends first, else when the household's timeout passes", async () => {
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 10 * MINUTE).toISOString() });
    const short = await askOf(await ask(child, emma.id, { about: "pause" }));
    const pauseEnd = await prisma().rule.findFirstOrThrow({ where: { systemGroupId: emma.id } });
    expect(short.expiresAt).toBe(pauseEnd.expiresAt!.toISOString());
    // Read past its end, before any sweep, it is already closed.
    await prisma().ask.update({ where: { id: short.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ id: short.id, state: "ended" });
    expect((await readGroup(child, emma.id)).ask!.expiresAt).toBeUndefined();

    await onGroup("block", admin, emma.id);
    const open = await askOf(await ask(child, emma.id, { about: "pause" }));
    await prisma().ask.update({ where: { id: open.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: open.id, state: "timedOut" });
    await closeLapsedAsks(new Date());
    expect((await prisma().ask.findMany({ orderBy: { createdAt: "asc" } })).map((row) => row.state)).toEqual(["ended", "timedOut"]);
    // A week on, both are gone.
    await closeLapsedAsks(new Date(Date.now() + 8 * 24 * 60 * MINUTE));
    expect(await prisma().ask.count()).toBe(0);
  });

  it("names no one to the child when the recovery account answers", async () => {
    await onGroup("block", admin, emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    await answerAsk(await adminSession(), emma.id, waiting.id, { answer: "yes", until: null });
    expect((await readGroup(admin, emma.id)).ask).toMatchObject({ state: "yes", by: { name: "Recovery admin" } });
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ state: "yes", by: null });
  });

  describe("telling the child's phone the answer", () => {
    let phone: string;
    const key = () => randomBytes(32).toString("base64");
    const told = async () => (await prisma().alertEvent.findMany({ where: { kind: "ask.answered" }, orderBy: { createdAt: "asc" } })).map((event) => [event.deviceId, event.detail]);

    beforeEach(async () => {
      await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
      phone = (await prisma().pairedDevice.findFirstOrThrow({ where: { clientType: "me" } })).id;
      // FamilyFi Me registers its own alerts, and keeps only its own kind.
      const registered = await putPush(
        request(`/api/v1/paired/devices/${phone}/push`, { method: "PUT", auth: child, headers: json, body: JSON.stringify({ platform: "ios", channel: "release", token: "t", key: key(), format: 1, kinds: ["ask.answered", "ask.new"] }) }),
        groupParams(phone),
      );
      expect(registered.status).toBe(200);
      expect(((await registered.json()) as { alerts: { kinds: Record<string, boolean> } }).alerts.kinds).toEqual({ "ask.answered": true });
    });

    it("keeps the parent's app from registering for it", async () => {
      const parent = (await pairPhone(admin)).device.id;
      const choices = await registerPush({ deviceId: parent }, parent, { platform: "ios", channel: "release", token: "p", key: key(), format: 1, kinds: ["ask.answered", "ask.new"] });
      expect(choices.kinds).toEqual({ "ask.new": true });
    });

    it("tells a yes by the ask's id once, naming the parent", async () => {
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(200);
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin", u: null }]]);
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(409);
      expect(await told()).toHaveLength(1);
    });

    it("tells a Not now, and a yes any write gives, even on a shared Thing", async () => {
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
      await decline(admin, emma.id, waiting.id);
      expect(await told()).toEqual([[phone, { a: "no", b: "Household admin" }]]);

      const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
      await onGroup("block", admin, tv.id);
      await ask(child, tv.id, { about: "pause" });
      expect((await onGroup("unblock", admin, tv.id)).status).toBe(200);
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin", t: "TV", u: null }]);
    });

    it("says which rule a yes lifted, on which Thing, and until when", async () => {
      const rule = await windowRule(emma.id, undefined, "Homework");
      const until = new Date(Date.now() + 45 * 60_000);
      const seconds = Math.floor(until.getTime() / 1000);
      const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }));
      // A yes may give more than was asked: the alert tells what was given.
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: until.toISOString() })).status).toBe(200);
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin", r: "Homework", u: seconds }]]);

      // The same rule on a shared Thing, lifted without the ask's id.
      const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
      const tvRule = await windowRule(tv.id, undefined, "TV downtime");
      await ask(child, tv.id, { about: "rule", ruleId: tvRule.id, minutes: 30 });
      expect((await onGroup("unblock", admin, tv.id, { ruleId: tvRule.id, until: until.toISOString() })).status).toBe(200);
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin", r: "TV downtime", t: "TV", u: seconds }]);
    });

    it("says until when an unblock lasts, and nothing of it while something else still blocks", async () => {
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause", minutes: 30 }));
      const until = new Date(Date.now() + 30 * 60_000);
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: until.toISOString() })).status).toBe(200);
      expect((await told())[0]).toEqual([phone, { a: "yes", b: "Household admin", u: Math.floor(until.getTime() / 1000) }]);

      await onGroup("block", admin, emma.id);
      await windowRule(emma.id, undefined, "Homework");
      // A yes would lift Homework too; a parent's resume ends the block alone.
      await ask(child, emma.id, { about: "pause" });
      expect((await onGroup("resume", admin, emma.id, { of: "block" })).status).toBe(200);
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin" }]);
    });

    it("says when an unblock ends though it ended the pause outright, while a rule comes back then", async () => {
      await onGroup("block", admin, emma.id);
      const rule = await windowRule(emma.id, undefined, "Homework");
      await ask(child, emma.id, { about: "pause", minutes: 30 });
      const until = new Date(Date.now() + 30 * 60_000);
      expect((await onGroup("unblock", admin, emma.id, { until: until.toISOString() })).status).toBe(200);
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin", u: Math.floor(until.getTime() / 1000) }]]);

      // With no time given, each rule is lifted to its window's own end: nothing comes back.
      await onGroup("block", admin, emma.id);
      await prisma().ruleGroup.update({ where: { ruleId_groupId: { ruleId: rule.id, groupId: emma.id } }, data: { pauseActive: false, pauseUntil: null } });
      await ask(child, emma.id, { about: "pause" });
      expect((await onGroup("unblock", admin, emma.id)).status).toBe(200);
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin", u: null }]);
    });

    it("doesn't call a child unblocked while its group's Block button rule still blocks", async () => {
      const gaming = await seedContentRule({ name: "Gaming", mode: RuleMode.always, filterValues: categories(5), groups: { create: { groupId: emma.id } } });
      await prisma().group.update({ where: { id: emma.id }, data: { blockButtonRuleId: gaming.id } });
      await onGroup("block", admin, emma.id);
      await ask(child, emma.id, { about: "pause" });
      expect((await onGroup("resume", admin, emma.id, { of: "block" })).status).toBe(200);
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin" }]]);

      // The card's Unblock lifts Gaming too, and Gaming is back when it ends.
      await onGroup("block", admin, emma.id);
      await ask(child, emma.id, { about: "pause", minutes: 30 });
      const until = new Date(Date.now() + 30 * 60_000);
      expect((await onGroup("unblock", admin, emma.id, { until: until.toISOString() })).status).toBe(200);
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin", u: Math.floor(until.getTime() / 1000) }]);

      // Time off another rule is still told by that rule's name: Gaming stays as it was.
      await prisma().ruleGroup.update({ where: { ruleId_groupId: { ruleId: gaming.id, groupId: emma.id } }, data: { pauseActive: false, pauseUntil: null } });
      const homework = await windowRule(emma.id, undefined, "Homework");
      const off = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
      expect((await answer(admin, emma.id, off.id, { answer: "yes", until: until.toISOString() })).status).toBe(200);
      expect((await told())[2]).toEqual([phone, { a: "yes", b: "Household admin", r: "Homework", u: Math.floor(until.getTime() / 1000) }]);
    });

    it("says nothing of what a yes about a rule gave while a pause still blocks the child", async () => {
      const rule = await windowRule(emma.id, undefined, "Homework");
      const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }));
      await onGroup("block", admin, emma.id);
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes" })).status).toBe(200);
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin" }]]);
    });

    it("leaves out what a yes gave when it is over before the answer is told, or its names are too long to send", async () => {
      const rule = await windowRule(emma.id, undefined, "Homework");
      const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }));
      expect((await answer(admin, emma.id, waiting.id, { answer: "yes" })).status).toBe(200);
      await prisma().alertEvent.deleteMany({ where: { kind: "ask.answered" } });
      const again = () => prisma().ask.update({ where: { id: waiting.id }, data: { answerToldAt: null } });

      await prisma().rule.update({ where: { id: rule.id }, data: { name: "x".repeat(900) } });
      await again();
      await tellAnsweredAsks();
      expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin" }]]);

      await prisma().rule.update({ where: { id: rule.id }, data: { name: "Homework" } });
      await prisma().ruleGroup.update({ where: { ruleId_groupId: { ruleId: rule.id, groupId: emma.id } }, data: { pauseActive: false, pauseUntil: null } });
      await again();
      await tellAnsweredAsks();
      expect((await told())[1]).toEqual([phone, { a: "yes", b: "Household admin" }]);
    });

    it("names no one for the recovery account, and tells nothing for a yes whose write failed", async () => {
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
      // The yes is taken, then its write is refused: the ask waits again, and the child hears nothing.
      await expect(answerAsk(await adminSession(), emma.id, waiting.id, { answer: "yes", until: "not a time" })).rejects.toThrow();
      expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
      expect(await told()).toEqual([]);
      await answerAsk(await adminSession(), emma.id, waiting.id, { answer: "yes", until: null });
      expect(await told()).toEqual([[phone, { a: "yes", u: null }]]);
    });

    it("leaves an answer untold when its alert cannot be recorded, so the next sweep tells it", async () => {
      // The told mark and the alert are one transaction: an alert write that fails takes the mark with it.
      const failingAlerts = () => {
        const db = prisma();
        const real = db.$transaction.bind(db) as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
        return vi.spyOn(db, "$transaction").mockImplementation(((fn: (tx: unknown) => Promise<unknown>) =>
          real((tx) =>
            fn(new Proxy(tx as object, {
              get: (target, key) => {
                const value = Reflect.get(target, key);
                if (key !== "alertEvent") return value;
                return new Proxy(value as object, { get: (events, name) => (name === "createMany" ? () => Promise.reject(new Error("database restarting")) : Reflect.get(events, name)) });
              },
            })),
          )) as never);
      };
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        // A yes by its id, marked told when it was taken, is unmarked.
        await onGroup("block", admin, emma.id);
        const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
        let failing = failingAlerts();
        expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(200);
        failing.mockRestore();
        expect(await told()).toEqual([]);
        expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).answerToldAt).toBeNull();
        await tellAnsweredAsks();
        expect(await told()).toEqual([[phone, { a: "yes", b: "Household admin", u: null }]]);

        // A Not now the sweep marks is left unmarked.
        await onGroup("block", admin, emma.id);
        const declined = await askOf(await ask(child, emma.id, { about: "pause" }));
        failing = failingAlerts();
        await decline(admin, emma.id, declined.id);
        failing.mockRestore();
        expect(await told()).toHaveLength(1);
        expect((await prisma().ask.findUniqueOrThrow({ where: { id: declined.id } })).answerToldAt).toBeNull();
        await tellAnsweredAsks();
        expect((await told())[1]).toEqual([phone, { a: "no", b: "Household admin" }]);
      } finally {
        vi.restoreAllMocks();
        warn.mockRestore();
      }
    });

    it("tells an ask from FamilyFi Me's Watch on its phone, and the Watch never registers", async () => {
      const created = await claimWatchRequest(child, { clientType: "me-watch", clientId: "0c3f7a52-8a4e-4c1b-9d55-7f1e2b6a9c10" });
      expect(created.status).toBe(201);
      const watch = (await created.json()) as { device: { id: string }; token: string };
      const watchAuth = bearer(watch.token);
      const refused = await putPush(
        request(`/api/v1/paired/devices/${watch.device.id}/push`, { method: "PUT", auth: watchAuth, headers: json, body: JSON.stringify({ platform: "ios", channel: "release", token: "w", key: key(), format: 1, kinds: ["ask.answered"] }) }),
        groupParams(watch.device.id),
      );
      expect(refused.status).toBe(403);
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(watchAuth, emma.id, { about: "pause" }));
      await decline(admin, emma.id, waiting.id);
      expect(await told()).toEqual([[phone, { a: "no", b: "Household admin" }]]);
    });

    it("stops telling once the phone turns its alerts off", async () => {
      expect((await deletePush(request(`/api/v1/paired/devices/${phone}/push`, { method: "DELETE", auth: child }), groupParams(phone))).status).toBe(200);
      await onGroup("block", admin, emma.id);
      const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
      await decline(admin, emma.id, waiting.id);
      expect(await told()).toEqual([]);
    });

    it("refuses another device's registration", async () => {
      const parent = (await pairPhone(admin)).device.id;
      const other = await putPush(
        request(`/api/v1/paired/devices/${parent}/push`, { method: "PUT", auth: child, headers: json, body: JSON.stringify({ platform: "ios", channel: "release", token: "t", key: key(), format: 1, kinds: ["ask.answered"] }) }),
        groupParams(parent),
      );
      expect(other.status).toBe(403);
    });
  });

  it("is answered yes only while the window it asks about is on", async () => {
    const homework = await windowRule(emma.id);
    const waiting = await askOf(await ask(child, emma.id, { about: "rule", ruleId: homework.id, minutes: 30 }));
    const parent = await adminSession();
    // The window was moved to later since the child asked: a yes would have no end, so it is refused and the ask left waiting.
    await prisma().ruleWindow.updateMany({ where: { ruleId: homework.id }, data: { start: hhmm(new Date(Date.now() + 3 * 60 * MINUTE)), end: hhmm(new Date(Date.now() + 4 * 60 * MINUTE)) } });
    await expect(answerAsk(parent, emma.id, waiting.id, { answer: "yes", until: null })).rejects.toMatchObject({ status: 409 });
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).state).toBe("waiting");
  });

  it("follows a pause set again or extended, so a waiting ask is not closed while the child is still paused", async () => {
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 10 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.at)).toBeLessThanOrEqual(10 * MINUTE);
    expect((await onGroup("extend", admin, emma.id, { of: "block", minutes: 120 })).status).toBe(200);
    const moved = (await readGroup(child, emma.id)).ask!;
    // Now the household's hour comes first.
    expect(Date.parse(moved.expiresAt!) - Date.parse(moved.at)).toBe(60 * MINUTE);
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: waiting.id } })).endsWithBlock).toBe(false);
  });

  it("ends a yes to unpause once the group is paused again, so the child's day never tells it after that pause (issue 436)", async () => {
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(200);
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ id: waiting.id, state: "yes" });

    // Paused again later the same day: the earlier yes is over, before and after this pause.
    expect((await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() })).status).toBe(200);
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ id: waiting.id, state: "ended" });
    // Another parent ends the pause without an ask: nothing names the parent from before.
    expect((await onGroup("resume", admin, emma.id, { of: "block" })).status).toBe(200);
    const after = (await readGroup(child, emma.id)).ask!;
    expect(after).toMatchObject({ id: waiting.id, state: "ended" });
    expect(after.by).toBeUndefined();
  });

  it("ends a yes to unblock a Thing once its Block button rule is put back, by the card's Block or the rule's resume", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });

    // Yes through the card's Unblock, ended by the card's Block (the unblock's end).
    const first = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect((await onGroup("unblock", admin, tv.id)).status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: first.id, state: "yes" });
    expect((await onGroup("resume", admin, tv.id, { of: "unblock" })).status).toBe(200);
    expect((await readGroup(child, tv.id)).ask).toMatchObject({ id: first.id, state: "ended" });

    // Yes through Video paused for TV, ended by Video's resume for TV.
    const second = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect((await onGroup("unblock", admin, tv.id, { ruleId: video.id, until: new Date(Date.now() + 30 * MINUTE).toISOString() })).status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: second.id, state: "yes" });
    expect((await onGroup("resume", admin, tv.id, { ruleId: video.id })).status).toBe(200);
    expect((await readGroup(child, tv.id)).ask).toMatchObject({ id: second.id, state: "ended" });
  });

  it("ends a Thing's earlier yes when a parent unblocks it again without an ask, or resumes its Block button rule for everyone", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV", kidsCanAsk: true } });
    const video = await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId: tv.id } } });
    await prisma().group.update({ where: { id: tv.id }, data: { blockButtonRuleId: video.id } });

    // Mom's yes unblocks TV for a while; Video blocks it again on its own when that ends.
    const first = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect((await onGroup("unblock", admin, tv.id, { until: new Date(Date.now() + 30 * MINUTE).toISOString() })).status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: first.id, state: "yes" });
    await prisma().ruleGroup.update({ where: { ruleId_groupId: { ruleId: video.id, groupId: tv.id } }, data: { pauseUntil: new Date(Date.now() - MINUTE) } });
    // Dad unblocks it again with no ask: Mom's yes is not told any more.
    expect((await onGroup("unblock", admin, tv.id)).status).toBe(200);
    expect((await readGroup(child, tv.id)).ask).toMatchObject({ id: first.id, state: "ended" });

    // A yes through Video paused for everyone, ended by Video's resume for everyone.
    await prisma().ruleGroup.update({ where: { ruleId_groupId: { ruleId: video.id, groupId: tv.id } }, data: { pauseActive: false, pauseUntil: null, pauseKind: "pause" } });
    const second = await askOf(await ask(child, tv.id, { about: "pause" }));
    expect((await onRule("pause", admin, video.id, { until: new Date(Date.now() + 30 * MINUTE).toISOString() })).status).toBe(200);
    expect((await readGroup(admin, tv.id)).ask).toMatchObject({ id: second.id, state: "yes" });
    expect((await onRule("resume", admin, video.id)).status).toBe(200);
    expect((await readGroup(child, tv.id)).ask).toMatchObject({ id: second.id, state: "ended" });
  });

  it("keeps the yes a parent gives by the ask's id", async () => {
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const first = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect((await answer(admin, emma.id, first.id, { answer: "yes", until: null })).status).toBe(200);
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const second = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect((await answer(admin, emma.id, second.id, { answer: "yes", until: null })).status).toBe(200);
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ id: second.id, state: "yes" });
    expect((await prisma().ask.findUniqueOrThrow({ where: { id: first.id } })).state).toBe("ended");
  });

  it("keeps a yes to unpause when another rule is resumed for the group", async () => {
    const homework = await windowRule(emma.id);
    await onGroup("block", admin, emma.id, { until: new Date(Date.now() + 60 * MINUTE).toISOString() });
    const waiting = await askOf(await ask(child, emma.id, { about: "pause" }));
    expect((await answer(admin, emma.id, waiting.id, { answer: "yes", until: null })).status).toBe(200);
    expect((await onGroup("unblock", admin, emma.id, { ruleId: homework.id, until: new Date(Date.now() + 30 * MINUTE).toISOString() })).status).toBe(200);
    expect((await onGroup("resume", admin, emma.id, { ruleId: homework.id })).status).toBe(200);
    expect((await readGroup(child, emma.id)).ask).toMatchObject({ id: waiting.id, state: "yes" });
  });

  it("keeps the household's timeout and wait in its settings, within bounds", async () => {
    const put = (body: unknown) => putHousehold(request("/api/v1/settings/household", { method: "PUT", auth: admin, headers: json, body: JSON.stringify(body) }));
    const saved = await put({ askTimeoutMinutes: 15, askWaitMinutes: 0 });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { household: Record<string, unknown> }).household).toMatchObject({ askTimeoutMinutes: 15, askWaitMinutes: 0 });
    for (const body of [{ askTimeoutMinutes: 4 }, { askTimeoutMinutes: 1441 }, { askWaitMinutes: -1 }]) expect((await put(body)).status, JSON.stringify(body)).toBe(400);
  });

  describe("about the child's own device", () => {
    const IPAD = "02:00:00:00:00:01";
    const KINDLE = "02:00:00:00:00:02";
    const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString();

    /** Emma's phone runs on her iPad; her Kindle is beside it. */
    beforeEach(async () => {
      await seedDevice({ mac: IPAD, groupId: emma.id });
      await prisma().device.update({ where: { mac: IPAD }, data: { name: "Emma's iPad" } });
      await seedDevice({ mac: KINDLE, groupId: emma.id });
      await prisma().pairedDevice.updateMany({ where: { clientType: "me" }, data: { networkMac: IPAD } });
    });

    const block = async (mac: string, body: unknown = { until: inMinutes(180) }) => expect((await onDevice("block", admin, mac, body)).status).toBe(200);
    const unblockOne = (mac: string, body: unknown = {}) => onDevice("unblock", admin, mac, body);
    const stored = (id: string) => prisma().ask.findUniqueOrThrow({ where: { id } });
    const askUnblock = async (body: object = {}) => askOf(await ask(child, emma.id, { about: "pause", ...body }));
    /** The group and its rules as stored, but for the ask. */
    const groupRows = async () => ({
      rules: await prisma().rule.findMany({ orderBy: { id: "asc" } }),
      links: await prisma().ruleGroup.findMany({ orderBy: { ruleId: "asc" } }),
    });

    it("is taken while only that device is blocked, closes with its block, and names it to parents alone", async () => {
      await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
      const phone = (await pairPhone(admin)).device.id;
      await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.new"] });
      // Another device's block is not the child's.
      await block(KINDLE);
      expect(await errorCode(await ask(child, emma.id, { about: "pause" }))).toBe("not_blocked");
      const until = inMinutes(20);
      await block(IPAD, { until });

      const filed = await ask(child, emma.id, { about: "pause", minutes: 10 });
      expect(filed.status).toBe(200);
      const answer = ((await filed.json()) as { group: Group }).group;
      expect(answer.suspension).toMatchObject({ active: true, until });
      expect(answer.ask).toMatchObject({ about: "pause", state: "waiting", expiresAt: until });
      expect(await stored(answer.ask!.id)).toMatchObject({ endsWithBlock: true });

      expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: answer.ask!.id, deviceMac: IPAD });
      const all = (auth: SessionAuth) => allGroups(request("/api/v1/groups", { auth })).then(async (response) => ((await response.json()) as { groups: Group[] }).groups[0]!.ask);
      expect(await all(admin)).toMatchObject({ deviceMac: IPAD });
      for (const read of [answer.ask, (await readGroup(child, emma.id)).ask, await all(child)]) {
        expect(read).toMatchObject({ id: answer.ask!.id });
        expect(read).not.toHaveProperty("deviceMac");
      }

      // The alert names the device, and carries no length: a yes ends the block for good.
      const [event] = await prisma().alertEvent.findMany({ where: { kind: "ask.new" } });
      const detail = event!.detail as { g: string };
      expect(detail).toEqual({ g: emma.id, n: "Emma", t: "Emma's iPad", a: "pause", e: expect.any(Number), i: answer.ask!.id });
      expect(alertText("ask.new", detail, null, ENGLISH)).toEqual({ title: "Emma asked to unblock Emma's iPad", body: "Open FamilyFi to answer." });
      expect(askCard(detail as never, "UTC", new Date(), ENGLISH)).toMatchObject({ line: "Emma's iPad is blocked", title: "Emma asked to unblock Emma's iPad", asked: null, allow: null });
    });

    it("is not filed for a device a parent unblocked while its group is paused", async () => {
      await onGroup("block", admin, emma.id);
      expect((await unblockOne(IPAD, { until: inMinutes(60) })).status).toBe(200);
      expect(await errorCode(await ask(child, emma.id, { about: "pause" }))).toBe("not_blocked");
      const rule = await windowRule(emma.id);
      expect((await onDevice("unblock", admin, IPAD, { ruleId: rule.id })).status).toBe(200);
      expect(await errorCode(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }))).toBe("not_blocked");
    });

    it("is answered yes by that device's Unblock, which leaves its group and rules as they were", async () => {
      await windowRule(emma.id, undefined, "Dinner");
      await block(IPAD);
      await block(KINDLE);
      const before = await groupRows();
      const waiting = await askUnblock();
      // Another device's Unblock is no answer to it.
      expect((await unblockOne(KINDLE)).status).toBe(200);
      expect((await stored(waiting.id)).state).toBe("waiting");

      expect((await unblockOne(IPAD)).status).toBe(200);
      expect((await readGroup(admin, emma.id)).ask).toMatchObject({ id: waiting.id, state: "yes", by: { name: "Household admin" } });
      expect((await readGroup(admin, emma.id)).ask).not.toHaveProperty("deviceMac");
      expect(await groupRows()).toEqual(before);
      const read = await readGroup(child, emma.id);
      expect(read.suspension.active).toBe(false);
      expect(read.ask).toMatchObject({ state: "yes" });
    });

    it.each<[string, () => Promise<Response>]>([
      ["the device's Resume", () => onDevice("resume", admin, IPAD, { of: "block" })],
      ["the group's Unblock", () => onGroup("unblock", admin, emma.id)],
      ["the end of the group's unblock", () => onGroup("resume", admin, emma.id, { of: "unblock" })],
      ["the group's resume", () => onGroup("resume", admin, emma.id, { of: "block" })],
    ])("is answered yes by %s, which ends the device's block too", async (_name, act) => {
      await block(IPAD);
      const waiting = await askUnblock();
      expect((await act()).status).toBe(200);
      expect(await stored(waiting.id)).toMatchObject({ state: "yes", answeredByName: "Household admin" });
      expect(await prisma().ruleDevice.count()).toBe(0);
    });

    describe("when more time for the group, or a change to one of its rules, overrides the device", () => {
      const group = { groupId: "", ruleId: "" };
      const minutes = { minutes: 15 };
      beforeEach(async () => {
        const { id } = await seedContentRule({ name: "Social", filterValues: categories(24), groups: { create: { groupId: emma.id } } });
        Object.assign(group, { groupId: emma.id, ruleId: id });
      });
      /** The rule lifted for the group: a parent's own lift, or time off given by a yes to an ask. */
      const liftSocial = (body: object = {}) => onGroup("unblock", admin, emma.id, { ruleId: group.ruleId, ...body });
      const allowSocial = () => prisma().ruleGroup.updateMany({ where: { ruleId: group.ruleId, groupId: emma.id }, data: { pauseActive: true, pauseKind: "allow", pauseUntil: new Date(inMinutes(20)) } });

      it.each<[string, () => Promise<Response>, () => Promise<unknown>]>([
        ["More time on the group's unblock", () => onGroup("extend", admin, emma.id, { of: "unblock", ...minutes }), allowSocial],
        ["More time on the group's pause during its break", () => onGroup("extend", admin, emma.id, { of: "block", ...minutes }), async () => {
          await onGroup("block", admin, emma.id, { until: inMinutes(60) });
          await prisma().rule.updateMany({ where: { systemGroupId: emma.id }, data: { pauseActive: true, pauseUntil: new Date(inMinutes(30)) } });
        }],
        ["a rule lifted", () => liftSocial(), async () => undefined],
        ["a rule's lift ended", () => onGroup("resume", admin, emma.id, { ruleId: group.ruleId }), async () => undefined],
        ["More time on a rule's lift", () => onGroup("extend", admin, emma.id, { ruleId: group.ruleId, ...minutes }), () => liftSocial({ until: inMinutes(20) })],
      ])("is answered yes by %s", async (_name, act, first) => {
        await first();
        await block(IPAD);
        const waiting = await askUnblock();
        expect((await act()).status).toBe(200);
        expect(await stored(waiting.id)).toMatchObject({ state: "yes", answeredByName: "Household admin" });
        expect(await prisma().ruleDevice.count()).toBe(0);
        expect((await readGroup(child, emma.id)).suspension.active).toBe(false);
      });

      it.each<[string, () => Promise<Response>, number]>([
        ["More time on the pause", () => onGroup("extend", admin, emma.id, { of: "block", ...minutes }), 25],
        ["one of its rules lifted", () => liftSocial(), 10],
      ])("keeps waiting while the group is still paused, and follows that pause, after %s", async (_name, act, closesAfter) => {
        await onGroup("block", admin, emma.id, { until: inMinutes(10) });
        await block(IPAD, { until: inMinutes(40) });
        const waiting = await askUnblock();
        expect((await act()).status).toBe(200);
        const now = await stored(waiting.id);
        expect(now.state).toBe("waiting");
        expect(Math.round((now.expiresAt.getTime() - Date.parse(waiting.at)) / MINUTE)).toBe(closesAfter);
        expect(await prisma().ruleDevice.count()).toBe(0);
      });

      it("is left as it was by a request that is refused", async () => {
        await block(IPAD);
        const waiting = await askUnblock();
        const before = await stored(waiting.id);
        for (const refused of [
          await onGroup("extend", admin, emma.id, { of: "block", ...minutes }),
          await onGroup("extend", admin, emma.id, { of: "unblock", ...minutes }),
          await onGroup("extend", admin, emma.id, { ruleId: group.ruleId, ...minutes }),
          await liftSocial({ until: inMinutes(-5) }),
        ]) expect(refused.status).toBeGreaterThanOrEqual(400);
        expect(await stored(waiting.id)).toEqual(before);
        expect(await prisma().ruleDevice.count()).toBe(1);
      });

      it.each<[string, () => Promise<Response>]>([
        ["More time on the pause", () => onGroup("extend", admin, emma.id, { of: "block", ...minutes })],
        ["one of its rules lifted", () => liftSocial()],
      ])("ends an earlier yes whose unblock that overrides, after %s", async (_name, act) => {
        await onGroup("block", admin, emma.id, { until: inMinutes(60) });
        const answered = await askUnblock();
        expect((await unblockOne(IPAD, { until: inMinutes(30) })).status).toBe(200);
        expect((await stored(answered.id)).state).toBe("yes");
        expect((await act()).status).toBe(200);
        expect((await readGroup(child, emma.id)).suspension.active).toBe(true);
        expect((await stored(answered.id)).state).toBe("ended");
      });
    });

    it("is answered yes from its sheet by ending the device's own block alone, so a rule that is on still blocks it", async () => {
      const client = fixtureUnifiClient();
      setReconcileClientForTests(client);
      try {
        await configureConnectedHousehold();
        await runReconcileOnce();
        const bedtime = await windowRule(emma.id, undefined, "Bedtime");
        await block(IPAD);
        const waiting = await askUnblock();
        const group = await readGroup(admin, emma.id);
        const [option] = askSheetOptions(group.ask!, [], "UTC", new Date(), group, undefined, ENGLISH);
        expect(option).toMatchObject({ label: "Unblock", note: "ends its block now" });

        // The sheet's own request, to the ask's own answer route.
        const send = async (path: string, init?: { method?: string; body?: unknown }) => {
          expect(path).toBe(`/api/v1/groups/${emma.id}/asks/${waiting.id}/answer`);
          const response = await answer(admin, emma.id, waiting.id, init?.body);
          expect(response.status).toBe(200);
          return response.json();
        };
        const mutate = ((run: (request: typeof send) => Promise<unknown>) => run(send)) as unknown as HouseholdStore["mutate"];
        await sendAnswer(mutate, group, group.ask!, option!, undefined, undefined, undefined, undefined, ENGLISH);

        expect(await stored(waiting.id)).toMatchObject({ state: "yes", answeredByName: "Household admin" });
        // Its own block is gone, and nothing lifts the rule for it.
        expect(await prisma().ruleDevice.findMany()).toEqual([]);
        await runReconcileOnce();
        const { unifiPolicyId } = await prisma().rulePolicy.findFirstOrThrow({ where: { ruleId: bedtime.id } });
        const policy = client.state.policies.find((item) => item.id === unifiPolicyId)!;
        expect(policy.enabled).toBe(true);
        expect(policyMacs(policy)).toContain(IPAD);
      } finally {
        setReconcileClientForTests(undefined);
      }
    });

    it("ends that device's block with a yes, which takes no time and answers with the device", async () => {
      await block(IPAD);
      await block(KINDLE);
      const waiting = await askUnblock({ minutes: 30 });
      const before = [await groupRows(), await prisma().ruleDevice.findMany(), await stored(waiting.id), await prisma().changeResult.count()];
      const refused = await answer(admin, emma.id, waiting.id, { answer: "yes", until: inMinutes(30) });
      expect([refused.status, await errorCode(refused)]).toEqual([400, "invalid_request"]);
      expect([await groupRows(), await prisma().ruleDevice.findMany(), await stored(waiting.id), await prisma().changeResult.count()]).toEqual(before);

      const response = await answer(admin, emma.id, waiting.id, { answer: "yes" });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { group: Group; device: { mac: string } };
      expect(Object.keys(body).sort()).toEqual(["change", "device", "group"]);
      expect(body.device.mac).toBe(IPAD);
      expect(body.group.ask).toMatchObject({ id: waiting.id, state: "yes", by: { name: "Household admin" } });
      expect(await groupRows()).toEqual(before[0]);
      const { id: kindle } = await prisma().device.findUniqueOrThrow({ where: { mac: KINDLE } });
      expect((await prisma().ruleDevice.findMany()).map((row) => row.deviceId)).toEqual([kindle]);
    });

    it("is about the group while the group is paused too, whose Unblock answers it and clears its devices' rows", async () => {
      await onGroup("block", admin, emma.id, { until: inMinutes(10) });
      await block(IPAD, { until: inMinutes(20) });
      const waiting = await askUnblock();
      // The child is blocked until the later of the two.
      expect(Date.parse(waiting.expiresAt!) - Date.now()).toBeGreaterThan(15 * MINUTE);
      expect((await readGroup(admin, emma.id)).ask).not.toHaveProperty("deviceMac");
      expect((await onGroup("unblock", admin, emma.id)).status).toBe(200);
      expect((await stored(waiting.id)).state).toBe("yes");
      expect(await prisma().ruleDevice.count()).toBe(0);
    });

    it("is answered by the device's Unblock from its group's pause, and time off a rule by that rule lifted for it", async () => {
      await onGroup("block", admin, emma.id);
      const first = await askUnblock();
      expect((await unblockOne(IPAD, { until: inMinutes(60) })).status).toBe(200);
      expect((await stored(first.id)).state).toBe("yes");
      expect((await readGroup(admin, emma.id)).suspension.active).toBe(true);

      const rule = await windowRule(emma.id);
      const second = await askOf(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }));
      expect((await onDevice("unblock", admin, KINDLE, { ruleId: rule.id })).status).toBe(200);
      expect((await stored(second.id)).state).toBe("waiting");
      expect((await onDevice("unblock", admin, IPAD, { ruleId: rule.id })).status).toBe(200);
      expect((await stored(second.id)).state).toBe("yes");
    });

    it("follows the device's block set again or extended, and a pause of the group", async () => {
      await block(IPAD, { until: inMinutes(10) });
      const waiting = await askUnblock();
      const closes = async () => Math.round(((await stored(waiting.id)).expiresAt.getTime() - Date.parse(waiting.at)) / MINUTE);
      expect(await closes()).toBe(10);
      expect((await onDevice("extend", admin, IPAD, { of: "block", minutes: 15 })).status).toBe(200);
      expect(await closes()).toBe(25);
      await block(IPAD, { until: inMinutes(5) });
      expect(await closes()).toBe(5);
      await onGroup("block", admin, emma.id, { until: inMinutes(40) });
      expect(await closes()).toBe(40);
      expect((await readGroup(admin, emma.id)).ask).toMatchObject({ state: "waiting" });
      expect((await readGroup(admin, emma.id)).ask).not.toHaveProperty("deviceMac");
    });

    it.each<[string, () => Promise<Response>]>([
      ["Resume", () => onGroup("resume", admin, emma.id, { of: "block" })],
      ["Unblock", () => onGroup("unblock", admin, emma.id, { until: inMinutes(20) })],
    ])("ends an earlier yes when %s on the group ends only the device's own unblock", async (_name, act) => {
      await windowRule(emma.id);
      await block(IPAD);
      const answered = await askUnblock();
      expect((await unblockOne(IPAD, { until: inMinutes(60) })).status).toBe(200);
      expect((await stored(answered.id)).state).toBe("yes");
      expect((await act()).status).toBe(200);
      expect(await prisma().ruleDevice.count()).toBe(0);
      expect((await stored(answered.id)).state).toBe("ended");
    });

    it("ends an earlier yes once the device is blocked again", async () => {
      await block(IPAD);
      const waiting = await askUnblock();
      await unblockOne(IPAD);
      await block(KINDLE);
      expect((await stored(waiting.id)).state).toBe("yes");
      await block(IPAD);
      expect((await stored(waiting.id)).state).toBe("ended");
    });

    it("is not told to the child's other phone, which is not blocked", async () => {
      const kindle = await pairChildPhone(admin, emma.id);
      await prisma().pairedDevice.update({ where: { id: kindle.device.id }, data: { networkMac: KINDLE } });
      await block(IPAD);
      await askUnblock();
      const read = await readGroup(bearer(kindle.token), emma.id);
      expect(read).not.toHaveProperty("ask");
      expect(read.suspension.active).toBe(false);
      expect(await errorCode(await ask(bearer(kindle.token), emma.id, { about: "pause" }))).toBe("not_blocked");
    });

    it("tells the child what a yes for that device gave, and until when, and nothing of it while the device is still blocked", async () => {
      await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
      const { id: phone } = await prisma().pairedDevice.findFirstOrThrow({ where: { clientType: "me" } });
      await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.answered"] });
      const lastTold = async () => (await prisma().alertEvent.findFirstOrThrow({ where: { kind: "ask.answered" }, orderBy: { createdAt: "desc" } })).detail;
      const yes = { a: "yes", b: "Household admin" };
      const until = inMinutes(45);
      const seconds = Math.floor(Date.parse(until) / 1000);

      // Its own block ended: nothing comes back.
      await block(IPAD);
      await askUnblock();
      expect((await onDevice("resume", admin, IPAD, { of: "block" })).status).toBe(200);
      expect(await lastTold()).toEqual({ ...yes, u: null });

      // Unblocked alone from its group's pause, which is back when that ends.
      await onGroup("block", admin, emma.id);
      await askUnblock();
      expect((await unblockOne(IPAD, { until })).status).toBe(200);
      expect(await lastTold()).toEqual({ ...yes, u: seconds });

      // The pause ends first, so nothing comes back.
      await onGroup("block", admin, emma.id, { until: inMinutes(10) });
      await askUnblock();
      expect((await unblockOne(IPAD, { until })).status).toBe(200);
      expect(await lastTold()).toEqual({ ...yes, u: null });
      await onGroup("resume", admin, emma.id, { of: "block" });

      // A rule lifted for it alone, then again while its own block is on.
      const rule = await windowRule(emma.id);
      const liftRule = async () => {
        await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 });
        expect((await onDevice("unblock", admin, IPAD, { ruleId: rule.id, until })).status).toBe(200);
      };
      await liftRule();
      expect(await lastTold()).toEqual({ ...yes, r: "Homework", u: seconds });
      expect((await onDevice("resume", admin, IPAD, { ruleId: rule.id })).status).toBe(200);
      await block(IPAD);
      await liftRule();
      expect(await prisma().alertEvent.count({ where: { kind: "ask.answered" } })).toBe(5);
      expect(await lastTold()).toEqual(yes);
    });

    describe("once a parent moves that device", () => {
      const move = (groupId: string | null, mac = IPAD) => assignDevice(mac, groupId, { override: true });
      const den = () => prisma().group.create({ data: { kind: GroupKind.things, name: "Den" } });

      it.each<[string, () => Promise<string | null>]>([
        ["an open group", async () => (await den()).id],
        [
          "a paused group",
          async () => {
            const { id } = await den();
            await onGroup("block", admin, id);
            return id;
          },
        ],
        ["no group", async () => null],
      ])("to %s, closes unanswered, and the child can ask again at once", async (_name, to) => {
        const target = await to();
        await block(IPAD);
        const waiting = await askUnblock();
        await move(target);
        expect(await stored(waiting.id)).toMatchObject({ state: "ended", answeredAt: null, answeredByName: null, askAgainAt: null });
        for (const auth of [admin, child]) {
          const { ask: read } = await readGroup(auth, emma.id);
          expect(read).toMatchObject({ id: waiting.id, state: "ended" });
          expect(read).not.toHaveProperty("by");
          expect(read).not.toHaveProperty("deviceMac");
        }
        await onGroup("block", admin, emma.id);
        expect((await ask(child, emma.id, { about: "pause" })).status).toBe(200);
      });

      it("keeps waiting while the group it asked about is still paused, and closes with that pause", async () => {
        const pausedUntil = inMinutes(10);
        await onGroup("block", admin, emma.id, { until: pausedUntil });
        await block(IPAD, { until: inMinutes(20) });
        const waiting = await askUnblock();
        await move(null);
        expect(await stored(waiting.id)).toMatchObject({ state: "waiting", expiresAt: new Date(pausedUntil), endsWithBlock: true });
      });

      it("stays as it was when the move ends no block of the device's, is another device's, or it asks about a rule", async () => {
        await onGroup("block", admin, emma.id, { until: inMinutes(10) });
        await block(KINDLE);
        const paused = await askUnblock();
        const before = await stored(paused.id);
        await move(null, KINDLE);
        await move(null);
        expect(await stored(paused.id)).toEqual(before);

        await move(emma.id);
        await onGroup("resume", admin, emma.id, { of: "block" });
        const rule = await windowRule(emma.id);
        const timeOff = await askOf(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }));
        await block(IPAD);
        const asked = await stored(timeOff.id);
        await move(null);
        expect(await stored(timeOff.id)).toEqual(asked);
      });
    });
  });

  it("asks to unblock a TV that alone is blocked, by the TV's device, and its Unblock says yes", async () => {
    const den = await prisma().group.create({ data: { kind: GroupKind.things, name: "Den" } });
    await seedDevice({ mac: "02:00:00:00:00:04", groupId: den.id });
    const tv = await pairChildPhone(admin, emma.id);
    await prisma().pairedDevice.update({ where: { id: tv.device.id }, data: { clientType: "me-tv", groupId: den.id, networkMac: "02:00:00:00:00:04" } });
    expect((await onDevice("block", admin, "02:00:00:00:00:04", { until: new Date(Date.now() + 60 * MINUTE).toISOString() })).status).toBe(200);
    const waiting = await askOf(await ask(bearer(tv.token), den.id, { about: "pause" }));
    expect((await readGroup(admin, den.id)).ask).toMatchObject({ id: waiting.id, deviceMac: "02:00:00:00:00:04" });
    expect((await readGroup(bearer(tv.token), den.id)).ask).not.toHaveProperty("deviceMac");
    expect((await onDevice("unblock", admin, "02:00:00:00:00:04")).status).toBe(200);
    expect((await readGroup(admin, den.id)).ask).toMatchObject({ id: waiting.id, state: "yes" });
  });
});
