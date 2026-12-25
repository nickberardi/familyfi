/**
 * Blocking and unblocking one device: the device's verbs, called through their routes, and what
 * `Device.overrides` then lists. The household is in UTC, with windows placed around the current hour.
 */
import { FamilyRole, GroupKind, RuleLiftKind } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getDeviceRoute } from "@/app/api/v1/devices/[mac]/route";
import { GET as listDevicesRoute } from "@/app/api/v1/devices/route";
import { POST as block } from "@/app/api/v1/devices/[mac]/block/route";
import { POST as extend } from "@/app/api/v1/devices/[mac]/extend/route";
import { POST as resume } from "@/app/api/v1/devices/[mac]/resume/route";
import { POST as blockGroupRoute } from "@/app/api/v1/groups/[id]/block/route";
import { POST as extendGroupRoute } from "@/app/api/v1/groups/[id]/extend/route";
import { POST as resumeGroupRoute } from "@/app/api/v1/groups/[id]/resume/route";
import { answerAsk } from "@/server/ask-answers";
import { blockGroup, extendGroup, resumeGroup, unblockGroup } from "@/server/group-lifts";
import { extendRule, pauseRule, resumeRule, switchRule, updateRule } from "@/server/rule-lifts";
import { POST as unblock } from "@/app/api/v1/devices/[mac]/unblock/route";
import { GET as getGroupRoute } from "@/app/api/v1/groups/[id]/route";
import { POST as unblockGroupRoute } from "@/app/api/v1/groups/[id]/unblock/route";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, QUARANTINE_RULE_ID } from "@/lib/rules";
import type { Device, DeviceOverride } from "@/lib/types";
import { prisma } from "@/server/db";
import { liveOverride } from "@/server/device-overrides";
import { assignDevice } from "@/server/devices";
import { createRule, RuleCreateBody, saveBuiltInRule } from "@/server/rules";
import { configureConnectedHousehold, INTERNAL_NETWORK, resetDatabase, seedDevice } from "../helpers/db";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { bearer, pairingAdmin, pairPhone } from "../helpers/pairing";
import { adminSession } from "../helpers/session";
import { categories } from "../helpers/filter-values";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const IPAD = "02:00:00:00:00:01";
const KINDLE = "02:00:00:00:00:02";
const LOOSE = "02:00:00:00:00:03";
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const HOUR = 60 * 60_000;
const json = { "content-type": "application/json" };

const VERBS = { block, unblock, resume, extend };
type Verb = keyof typeof VERBS;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
/** The hour the test started in, moved by `offset`: read once, so a test that crosses the hour keeps its windows. */
let startedIn = 0;
const hourAt = (offset: number) => new Date(startedIn + offset * HOUR);
const window = (from: number, to: number) => {
  const clock = (offset: number) => `${String(hourAt(offset).getUTCHours()).padStart(2, "0")}:00`;
  return [{ name: "", days: EVERY_DAY, start: clock(from), end: clock(to) }];
};

let auth: SessionAuth;
let admin: Awaited<ReturnType<typeof adminSession>>;
let cassie: { id: string };
let social: string;
let gaming: string;
let video: string;
let bedtime: string;

async function rule(body: object): Promise<string> {
  return (await createRule(RuleCreateBody.parse(body))).rule.id;
}

/** When a block or a lift ends whose test gives it no time of its own. */
let end: string;

/** Sends one of the device's verbs. A block given no body lasts until `end`; a string is sent as it is written. */
async function send(verb: Verb, mac: string, body: object | string | undefined = verb === "block" ? { until: end } : undefined) {
  return VERBS[verb](
    request(`/api/v1/devices/${mac}/${verb}`, { method: "POST", auth, headers: json, body: typeof body === "object" ? JSON.stringify(body) : body }),
    { params: Promise.resolve({ mac }) },
  );
}

/** The device a verb answers with. */
async function changed(response: Response): Promise<Device> {
  const body = (await response.json()) as { device: Device; change: unknown };
  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(Object.keys(body).sort()).toEqual(["change", "device"]);
  return body.device;
}

async function refused(response: Response): Promise<[number, string]> {
  return [response.status, ((await response.json()) as { error?: { code: string } }).error?.code ?? "none"];
}

async function readDevice(mac: string): Promise<Device> {
  const response = await getDeviceRoute(request(`/api/v1/devices/${mac}`, { auth }), { params: Promise.resolve({ mac }) });
  return ((await response.json()) as { device: Device }).device;
}

async function readGroup(id: string): Promise<unknown> {
  return (await getGroupRoute(request(`/api/v1/groups/${id}`, { auth }), { params: Promise.resolve({ id }) })).json();
}

/** `[ruleId, kind, until]` for each of the device's overrides, by rule. */
const brief = (device: Device) => (device.overrides ?? []).map((item: DeviceOverride) => [item.ruleId, item.kind, item.until]).sort((a, b) => a[0]!.localeCompare(b[0]!));
const sorted = (rows: (string | null)[][]) => [...rows].sort((a, b) => a[0]!.localeCompare(b[0]!));
const stored = () => prisma().ruleDevice.findMany({ orderBy: [{ ruleId: "asc" }, { deviceId: "asc" }], include: { rule: true } });

const blockAll = (body: { until?: string | null } = {}) => blockGroup(admin, cassie.id, body);

/** Cassie's two devices, under Social all day, Gaming now, Bedtime later today, and Video, her Block button default. */
beforeEach(async () => {
  startedIn = Math.floor(Date.now() / HOUR) * HOUR;
  end = inMinutes(180).toISOString();
  await resetDatabase();
  await configureConnectedHousehold();
  await prisma().household.update({ where: { id: "default" }, data: { timezone: "UTC" } });
  admin = await adminSession();
  auth = authFromLogin(
    await login(request("/api/v1/auth/login", { method: "POST", headers: json, body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }) })),
  );
  cassie = await prisma().group.create({ data: { kind: GroupKind.family, name: "Cassie", familyRole: FamilyRole.child } });
  await seedDevice({ mac: IPAD, groupId: cassie.id });
  await seedDevice({ mac: KINDLE, groupId: cassie.id });
  await seedDevice({ mac: LOOSE });
  const groupIds = [cassie.id];
  social = await rule({ name: "Social", kind: "filter", groupIds, filterValues: categories(24), mode: "always" });
  video = await rule({ name: "Video", kind: "filter", groupIds, filterValues: categories(4), mode: "always" });
  gaming = await rule({ name: "Gaming", kind: "filter", groupIds, filterValues: categories(8), mode: "scheduled", windows: window(-1, 2) });
  bedtime = await rule({ name: "Bedtime", kind: "internet", groupIds, mode: "scheduled", windows: window(4, 6) });
  await prisma().group.update({ where: { id: cassie.id }, data: { blockButtonRuleId: video } });
  await saveBuiltInRule("dns", { enabled: true, groupIds });
  await saveBuiltInRule("countries", { enabled: true, groupIds, countries: ["KP"] });
});

describe("blocking one device", () => {
  it("blocks it alone, and leaves its group as it was", async () => {
    const before = await readGroup(cassie.id);
    const until = inMinutes(60).toISOString();

    const device = await changed(await send("block", IPAD, { until }));

    expect(device.overrides).toEqual([{ ruleId: "internet", kind: "block", until, by: { accountId: admin.accountId, name: "Recovery admin" } }]);
    expect((await readDevice(IPAD)).overrides).toEqual(device.overrides);
    expect(await readDevice(KINDLE)).not.toHaveProperty("overrides");
    const listed = (await (await listDevicesRoute(request("/api/v1/devices", { auth }))).json()) as { devices: Device[] };
    expect(listed.devices.map((item) => [item.mac, item.overrides])).toEqual([[IPAD, device.overrides], [KINDLE, undefined], [LOOSE, undefined]]);
    expect(await readGroup(cassie.id)).toEqual(before);
    const hidden = await prisma().rule.findUniqueOrThrow({ where: { systemGroupId: cassie.id }, include: { groups: true } });
    expect(hidden).toMatchObject({ name: "Cassie's Internet Pause", kind: "internet", mode: "always", scope: "group", enabled: false });
    expect(hidden.groups.map((link) => link.groupId)).toEqual([cassie.id]);
  });

  it("names the device in its change", async () => {
    const response = await send("block", IPAD);
    const body = (await response.clone().json()) as { change: { changeId: string; revision: number } };
    expect(brief(await changed(response))).toEqual([["internet", "block", end]]);
    const change = await prisma().changeResult.findUniqueOrThrow({ where: { id: body.change.changeId } });
    expect(change).toMatchObject({ deviceMac: IPAD, scope: "block", requestedRevision: body.change.revision });
  });

  it("replaces an unblock and the rules lifted for it, leaving one row", async () => {
    await changed(await send("unblock", IPAD, { ruleId: social, until: end }));
    await changed(await send("unblock", IPAD, { until: inMinutes(30).toISOString() }));

    expect(brief(await changed(await send("block", IPAD)))).toEqual([["internet", "block", end]]);
    expect(await stored()).toHaveLength(1);
  });

  it("uses the hidden rule a group's pause made, and leaves that pause on", async () => {
    const until = inMinutes(90).toISOString();
    await blockAll({ until });
    await changed(await send("block", IPAD));

    const hidden = await prisma().rule.findUniqueOrThrow({ where: { systemGroupId: cassie.id } });
    expect([hidden.enabled, hidden.expiresAt?.toISOString()]).toEqual([true, until]);
  });

  it("ends, and ending one that is not there changes nothing", async () => {
    await changed(await send("block", IPAD));
    await changed(await send("block", KINDLE));
    expect(await changed(await send("resume", IPAD, { of: "block" }))).not.toHaveProperty("overrides");
    expect(await changed(await send("resume", IPAD, { of: "block" }))).not.toHaveProperty("overrides");
    expect(brief(await readDevice(KINDLE))).toEqual([["internet", "block", end]]);
  });

  it("does not end a device's unblock from its group's pause", async () => {
    await blockAll();
    await changed(await send("unblock", IPAD, { until: end }));
    const lifted = brief(await readDevice(IPAD));
    expect(brief(await changed(await send("resume", IPAD, { of: "block" })))).toEqual(lifted);
  });

  it("takes more time from its own end", async () => {
    const until = inMinutes(20);
    await changed(await send("block", IPAD, { until: until.toISOString() }));
    expect(brief(await changed(await send("extend", IPAD, { of: "block", minutes: 30 })))).toEqual([["internet", "block", new Date(until.getTime() + 30 * 60_000).toISOString()]]);
  });

  it("is left out of reads once its time has passed, before sync removes it", async () => {
    await changed(await send("block", IPAD, { until: inMinutes(30).toISOString() }));
    await prisma().ruleDevice.updateMany({ data: { until: inMinutes(-1) } });
    expect(await readDevice(IPAD)).not.toHaveProperty("overrides");
    expect(await refused(await send("extend", IPAD, { of: "block", minutes: 15 }))).toEqual([409, "not_paused"]);
    // The ended row is replaced, not met.
    expect(brief(await changed(await send("block", IPAD)))).toEqual([["internet", "block", end]]);
  });
});

describe("unblocking one device", () => {
  it("with no time, lifts what blocks it now until each window ends", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    const until = inMinutes(90).toISOString();
    await blockAll({ until });
    const before = await readGroup(cassie.id);
    const device = await changed(await send("unblock", IPAD));
    expect(brief(device)).toEqual(sorted([[gaming, "allow", hourAt(2).toISOString()], ["internet", "allow", until]]));
    expect(await readDevice(KINDLE)).not.toHaveProperty("overrides");
    expect(await readGroup(cassie.id)).toEqual(before);
  });

  it("with a time, lifts every rule but the all-day and built-in ones until then", async () => {
    const until = inMinutes(45).toISOString();
    const device = await changed(await send("unblock", IPAD, { until }));
    expect(brief(device)).toEqual(sorted([[bedtime, "allow", until], [gaming, "allow", until], [video, "allow", until]]));
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a rule that is always on", async () => undefined],
    ["its group's pause", async () => {
      await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
      await blockAll();
    }],
    ["its group's pause on a break, while a rule blocks it", async () => {
      await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
      await blockAll();
      await prisma().rule.update({ where: { systemGroupId: cassie.id }, data: { pauseActive: true, pauseUntil: inMinutes(30) } });
    }],
  ])("with no time, is refused while %s has no end, and changes nothing", async (_name, blocked) => {
    await blocked();
    // Its own block has an end, and stays with the rest.
    await changed(await send("block", IPAD));
    await changed(await send("unblock", IPAD, { ruleId: social, until: end }));
    const state = async () => [await stored(), await readGroup(cassie.id), await prisma().changeResult.count()];
    const before = await state();
    const response = await send("unblock", IPAD);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "indefinite", message: "This block has no end. Choose how long to unblock for." } });
    expect(await state()).toEqual(before);
    // Given a time, it goes.
    expect((await changed(await send("unblock", IPAD, { until: end }))).overrides!.map((item) => item.until)).toEqual(expect.arrayContaining([end]));
  });

  it("with no time, keeps the end of whatever it is already unblocked from, which then needs none", async () => {
    await prisma().rule.updateMany({ where: { id: { in: [gaming, bedtime] } }, data: { enabled: false } });
    await blockAll();
    const until = inMinutes(30).toISOString();
    await changed(await send("unblock", IPAD, { until }));
    // Everything that blocks it is lifted already, none of it with an end of its own.
    expect(await refused(await send("unblock", IPAD))).toEqual([409, "not_blocked"]);
    // Gaming starts since.
    await prisma().rule.update({ where: { id: gaming }, data: { enabled: true } });
    expect(brief(await changed(await send("unblock", IPAD)))).toEqual(sorted([["internet", "allow", until], [video, "allow", until], [gaming, "allow", hourAt(2).toISOString()]]));
    // A time of its own replaces them all.
    expect(new Set(brief(await changed(await send("unblock", IPAD, { until: end }))).map((item) => item[2]))).toEqual(new Set([end]));
  });

  it("keeps a rule already lifted for it as it is", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    const until = inMinutes(90).toISOString();
    await blockAll({ until });
    await changed(await send("unblock", IPAD, { ruleId: gaming, until: end }));
    expect(brief(await changed(await send("unblock", IPAD)))).toEqual(sorted([[gaming, "pause", end], ["internet", "allow", until]]));
  });

  it("leaves it out of its group's pause with no end until its own time", async () => {
    await blockAll();
    const device = await changed(await send("unblock", IPAD, { until: end }));
    expect(device.overrides).toContainEqual(expect.objectContaining({ ruleId: "internet", kind: "allow", until: end }));
    const row = (await stored()).find((item) => item.rule.systemGroupId)!;
    expect(liveOverride(row, new Date(Date.now() + HOUR))).toBe(true);
    expect(await readGroup(cassie.id)).toMatchObject({ group: { suspension: { active: true, until: null } } });
  });

  it("is over once the group's pause it was left out of is given more time", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    const until = inMinutes(90).toISOString();
    await blockAll({ until });
    expect((await changed(await send("unblock", IPAD))).overrides).toContainEqual(expect.objectContaining({ ruleId: "internet", kind: "allow", until }));
    await extendGroup(admin, cassie.id, { of: "block", minutes: 60 });
    expect(await readDevice(IPAD)).not.toHaveProperty("overrides");
  });

  it("outlasts a break in the group's pause", async () => {
    await blockAll();
    // A parent's yes to a child's ask, which gives the pause its break.
    await prisma().rule.update({ where: { systemGroupId: cassie.id }, data: { pauseActive: true, pauseUntil: inMinutes(30) } });
    const until = inMinutes(150).toISOString();
    const device = await changed(await send("unblock", IPAD, { until }));
    expect(device.overrides).toContainEqual(expect.objectContaining({ ruleId: "internet", kind: "allow", until }));
  });

  it("ends the device's own block and lifts the rest", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    await changed(await send("block", IPAD));
    expect(brief(await changed(await send("unblock", IPAD)))).toEqual([[gaming, "allow", hourAt(2).toISOString()]]);
  });

  it("only ends the device's own block when nothing else blocks it", async () => {
    await prisma().rule.updateMany({ where: { id: { in: [gaming, video] } }, data: { enabled: false } });
    await changed(await send("block", IPAD));
    expect(await changed(await send("unblock", IPAD))).not.toHaveProperty("overrides");
    expect(await stored()).toEqual([]);
  });

  it("only ends the device's own block while its group is unblocked", async () => {
    await unblockGroup(admin, cassie.id, { until: inMinutes(30).toISOString() });
    await changed(await send("block", IPAD));
    expect(await changed(await send("unblock", IPAD))).not.toHaveProperty("overrides");
  });

  it("only ends the device's own block while the group's pause is on a break", async () => {
    await prisma().rule.updateMany({ where: { id: { in: [gaming, video] } }, data: { enabled: false } });
    await blockAll();
    await prisma().rule.update({ where: { systemGroupId: cassie.id }, data: { pauseActive: true, pauseUntil: inMinutes(30) } });
    await changed(await send("block", IPAD));
    expect(await changed(await send("unblock", IPAD))).not.toHaveProperty("overrides");
    expect(await refused(await send("unblock", IPAD))).toEqual([409, "not_blocked"]);
  });

  it("ends at once, keeping a rule lifted on its own and the device's own block", async () => {
    await changed(await send("unblock", IPAD, { ruleId: social, until: end }));
    await changed(await send("unblock", IPAD, { until: end }));
    expect(brief(await changed(await send("resume", IPAD, { of: "unblock" })))).toEqual([[social, "pause", end]]);
    await changed(await send("block", KINDLE));
    expect(brief(await changed(await send("resume", KINDLE, { of: "unblock" })))).toEqual([["internet", "block", end]]);
  });

  it("ends its way out of its group's pause, which then blocks it again", async () => {
    await blockAll();
    await changed(await send("unblock", IPAD, { until: end }));
    expect((await readDevice(IPAD)).overrides).toContainEqual(expect.objectContaining({ ruleId: "internet", kind: "allow" }));
    expect(await changed(await send("resume", IPAD, { of: "unblock" }))).not.toHaveProperty("overrides");
    expect(await readGroup(cassie.id)).toMatchObject({ group: { suspension: { active: true, until: null } } });
  });

  it("trades its own block for a way out of its group's pause while both block it", async () => {
    await blockAll();
    await changed(await send("block", IPAD));
    const device = await changed(await send("unblock", IPAD, { until: end }));
    expect(brief(device)).toEqual(sorted([["internet", "allow", end], [bedtime, "allow", end], [gaming, "allow", end], [video, "allow", end]]));
    expect(await readGroup(cassie.id)).toMatchObject({ group: { suspension: { active: true, until: null } } });
  });

  it("gives every lift one new end, the latest and the minutes", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    await blockAll({ until: inMinutes(20).toISOString() });
    await changed(await send("unblock", IPAD));
    const until = new Date(hourAt(2).getTime() + 15 * 60_000).toISOString();
    const hidden = "internet";
    expect(brief(await changed(await send("extend", IPAD, { of: "unblock", minutes: 15 })))).toEqual(sorted([[gaming, "allow", until], [hidden, "allow", until]]));
  });
});

describe("lifting one rule for a device", () => {
  it("lifts it, adds time to it and puts it back, for that device alone", async () => {
    const until = inMinutes(30);
    const later = new Date(until.getTime() + 15 * 60_000).toISOString();
    expect(brief(await changed(await send("unblock", IPAD, { ruleId: social, until: until.toISOString() })))).toEqual([[social, "pause", until.toISOString()]]);
    expect(brief(await changed(await send("extend", IPAD, { ruleId: social, minutes: 15 })))).toEqual([[social, "pause", later]]);
    expect(await readDevice(KINDLE)).not.toHaveProperty("overrides");
    expect((await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: social, groupId: cassie.id } } })).pauseActive).toBe(false);
    expect(await changed(await send("resume", IPAD, { ruleId: social }))).not.toHaveProperty("overrides");
  });

  it("replaces the unblock's lift of that rule, and puts it back whichever lifted it", async () => {
    await changed(await send("unblock", IPAD, { until: end }));
    const until = inMinutes(30).toISOString();
    expect(brief(await changed(await send("unblock", IPAD, { ruleId: video, until })))).toContainEqual([video, "pause", until]);
    const rest = sorted([[bedtime, "allow", end], [gaming, "allow", end]]);
    expect(brief(await changed(await send("resume", IPAD, { ruleId: video })))).toEqual(rest);
    // One the unblock itself lifted goes back the same way, and leaves the others.
    expect(brief(await changed(await send("resume", IPAD, { ruleId: gaming })))).toEqual([[bedtime, "allow", end]]);
  });

  it("adds time to one rule the unblock lifted, and leaves the others their end", async () => {
    const until = inMinutes(30);
    await changed(await send("unblock", IPAD, { until: until.toISOString() }));
    const later = new Date(until.getTime() + 15 * 60_000).toISOString();
    expect(brief(await changed(await send("extend", IPAD, { ruleId: gaming, minutes: 15 })))).toEqual(sorted([[bedtime, "allow", until.toISOString()], [gaming, "allow", later], [video, "allow", until.toISOString()]]));
  });

  it("with no time, lasts until the rule's window ends, and is refused when the rule has no end or blocks nothing now", async () => {
    expect(brief(await changed(await send("unblock", IPAD, { ruleId: gaming })))).toEqual([[gaming, "pause", hourAt(2).toISOString()]]);
    const before = await stored();
    expect(await refused(await send("unblock", IPAD, { ruleId: social }))).toEqual([409, "indefinite"]);
    expect(await refused(await send("unblock", IPAD, { ruleId: bedtime }))).toEqual([409, "not_in_window"]);
    expect(await stored()).toEqual(before);
  });
});

describe("what a device's verbs refuse", () => {
  const all = Object.keys(VERBS) as Verb[];
  const bodyFor = (verb: Verb) => ({ block: { until: end }, unblock: {}, resume: { of: "block" }, extend: { of: "block", minutes: 15 } })[verb];

  it("404 for a device FamilyFi does not know, and 400 for no MAC address", async () => {
    for (const verb of all) {
      expect(await refused(await send(verb, "02:00:00:00:00:99", bodyFor(verb))), verb).toEqual([404, "not_found"]);
      expect(await refused(await send(verb, "nonsense", bodyFor(verb))), verb).toEqual([400, "invalid_mac"]);
    }
  });

  it("409 no_group for a device in no group", async () => {
    for (const verb of all) expect(await refused(await send(verb, LOOSE, bodyFor(verb))), verb).toEqual([409, "no_group"]);
  });

  it("409 familyfi_computer for the computer FamilyFi runs on, in a group or not", async () => {
    for (const mac of [LOOSE, IPAD]) {
      await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: mac, familyfiMacSource: "chosen" } });
      for (const verb of all) expect(await refused(await send(verb, mac, bodyFor(verb))), `${verb} ${mac}`).toEqual([409, "familyfi_computer"]);
    }
    expect(await stored()).toEqual([]);
  });

  it("404 for a rule that does not cover its group, or that no device can be left out of", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    const elsewhere = await rule({ name: "TV video", kind: "filter", groupIds: [other.id], filterValues: categories(4), mode: "always" });
    const network = await prisma().rule.create({ data: { name: "Guests", kind: "internet", scope: "network", networkIds: [INTERNAL_NETWORK] } });
    await changed(await send("block", KINDLE));
    const hidden = (await prisma().rule.findUniqueOrThrow({ where: { systemGroupId: cassie.id } })).id;
    for (const ruleId of ["missing", "internet", elsewhere, network.id, hidden, LOCK_DNS_RULE_ID, COUNTRIES_RULE_ID, QUARANTINE_RULE_ID]) {
      for (const [verb, body] of [["unblock", { until: end }], ["resume", {}], ["extend", { minutes: 15 }]] as const) {
        expect(await refused(await send(verb, IPAD, { ...body, ruleId })), `${verb} ${ruleId}`).toEqual([404, "not_found"]);
      }
    }
    expect(await stored()).toHaveLength(1);
  });

  it("409 for a state the verb does not act on", async () => {
    expect(await refused(await send("extend", IPAD, { of: "block", minutes: 15 }))).toEqual([409, "not_paused"]);
    expect(await refused(await send("extend", IPAD, { ruleId: social, minutes: 15 }))).toEqual([409, "not_unblocked"]);
    expect(await refused(await send("extend", IPAD, { of: "unblock", minutes: 15 }))).toEqual([409, "not_unblocked"]);

    await prisma().rule.updateMany({ where: { systemGroupId: null }, data: { enabled: false } });
    expect(await refused(await send("unblock", IPAD, { ruleId: social, until: end }))).toEqual([409, "rule_off"]);
    expect(await refused(await send("extend", IPAD, { ruleId: social, minutes: 15 }))).toEqual([409, "rule_off"]);
    expect(await refused(await send("unblock", KINDLE))).toEqual([409, "not_blocked"]);
    expect(await refused(await send("unblock", KINDLE, { until: inMinutes(30).toISOString() }))).toEqual([409, "not_blocked"]);
  });

  it("409 not_blocked while the group's own unblock already lifts everything", async () => {
    await unblockGroup(admin, cassie.id, {});
    expect(await refused(await send("unblock", IPAD))).toEqual([409, "not_blocked"]);
  });

  it("leaves a rule lifted for everyone out of an unblock", async () => {
    await prisma().rule.update({ where: { id: video }, data: { enabled: false } });
    const until = inMinutes(90).toISOString();
    await blockAll({ until });
    await pauseRule(admin, gaming, {});
    expect(brief(await changed(await send("unblock", IPAD)))).toEqual([["internet", "allow", until]]);
  });

  it("400 for a block or a lift with no time, a null one or one in the past, changing nothing", async () => {
    await changed(await send("block", IPAD));
    await changed(await send("unblock", IPAD, { ruleId: social, until: end }));
    const before = await stored();
    const past = { until: inMinutes(-1).toISOString() };
    for (const body of [{}, { until: null }, past]) expect(await refused(await send("block", IPAD, body)), JSON.stringify(body)).toEqual([400, "invalid_request"]);
    expect((await send("block", IPAD, "")).status).toBe(400);
    for (const body of [{ until: null }, past]) {
      expect(await refused(await send("unblock", IPAD, body)), JSON.stringify(body)).toEqual([400, "invalid_request"]);
      for (const ruleId of [social, gaming]) expect(await refused(await send("unblock", IPAD, { ...body, ruleId })), JSON.stringify(body)).toEqual([400, "invalid_request"]);
    }
    expect(await stored()).toEqual(before);
  });

  it("400 for an unknown field, both or neither target, or a body that is not JSON, writing nothing", async () => {
    await changed(await send("block", KINDLE));
    for (const verb of all) {
      expect(await refused(await send(verb, IPAD, { ...bodyFor(verb), askId: "ask" })), verb).toEqual([400, "invalid_request"]);
      expect(await refused(await send(verb, IPAD, { ...bodyFor(verb), device: KINDLE })), verb).toEqual([400, "invalid_request"]);
      expect(await refused(await send(verb, IPAD, '{"until":')), verb).toEqual([400, "invalid_json"]);
    }
    for (const target of [{}, { of: "block", ruleId: social }, { of: "internet" }, { of: "block", until: end }]) {
      expect(await refused(await send("resume", IPAD, target)), JSON.stringify(target)).toEqual([400, "invalid_request"]);
      expect(await refused(await send("extend", IPAD, { ...target, minutes: 15 })), JSON.stringify(target)).toEqual([400, "invalid_request"]);
    }
    for (const minutes of [0, -5, 1.5, "15", undefined]) expect(await refused(await send("extend", IPAD, { of: "unblock", minutes }))).toEqual([400, "invalid_request"]);
    expect(await stored()).toHaveLength(1);
  });
});

/** Waits until `count` requests wait on a lock. */
async function untilWaiting(count: number): Promise<void> {
  await vi.waitFor(
    async () => {
      const [{ waiting }] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(DISTINCT pid)::int AS waiting FROM pg_locks WHERE NOT granted`;
      expect(waiting).toBe(count);
    },
    { timeout: 10_000, interval: 20 },
  );
}

/** Holds what `lock` takes until every request `start` sends waits on a lock, then runs `rest` and lets go. */
async function whileHeld<T>(lock: (tx: Tx) => Promise<unknown>, start: () => Promise<T>[], rest?: (tx: Tx) => Promise<unknown>): Promise<T[]> {
  let sent: Promise<T>[] = [];
  await prisma().$transaction(
    async (tx) => {
      await lock(tx);
      sent = start();
      await untilWaiting(sent.length);
      await rest?.(tx);
    },
    { timeout: 20_000 },
  );
  return Promise.all(sent);
}
type Tx = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];
const holdHousehold = (tx: Tx) => tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = 'default' FOR UPDATE`;

describe("a device's verbs arriving together with something else", () => {
  it("a block and an unblock leave the state of whichever came last", async () => {
    await blockAll();
    for (let round = 0; round < 5; round += 1) {
      const [blocked, unblocked] = await whileHeld(holdHousehold, () => [send("block", IPAD), send("unblock", IPAD, { until: end })]);
      const revision = async (response: Response) => {
        expect(response.status).toBe(200);
        return ((await response.json()) as { change: { revision: number } }).change.revision;
      };
      const blockedLast = (await revision(blocked!)) > (await revision(unblocked!));
      const kinds = (await readDevice(IPAD)).overrides!.map((item) => item.kind);
      if (blockedLast) expect(kinds).toEqual(["block"]);
      else expect([...new Set(kinds)]).toEqual(["allow"]);
    }
  });

  it("two first blocks in a group make one hidden rule", async () => {
    const answers = await whileHeld(holdHousehold, () => [send("block", IPAD), send("block", KINDLE)]);
    expect(answers.map((response) => response.status)).toEqual([200, 200]);
    expect(await prisma().rule.count({ where: { systemGroupId: cassie.id } })).toBe(1);
    expect(await stored()).toHaveLength(2);
  });

  it("two parents' More time adds it once, and the second is told", async () => {
    const until = inMinutes(20);
    const later = new Date(until.getTime() + 15 * 60_000).toISOString();
    await changed(await send("unblock", IPAD, { until: until.toISOString() }));
    await changed(await send("block", KINDLE, { until: until.toISOString() }));
    for (const [of, mac] of [["unblock", IPAD], ["block", KINDLE]] as const) {
      const answers = await whileHeld(holdHousehold, () => [send("extend", mac, { of, minutes: 15 }), send("extend", mac, { of, minutes: 15 })]);
      expect(answers.map((response) => response.status).sort(), of).toEqual([200, 409]);
      expect(await refused(answers.find((response) => response.status === 409)!), of).toEqual([409, "pause_changed"]);
      expect(new Set((await readDevice(mac)).overrides!.map((item) => item.until)), of).toEqual(new Set([later]));
    }
  });

  it("a block waiting on the device's move blocks it in its new group, never the old", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    const [response] = await whileHeld(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Device" WHERE "mac" = ${IPAD} FOR UPDATE`,
      () => [send("block", IPAD)],
      (tx) => tx.device.update({ where: { mac: IPAD }, data: { groupId: other.id } }),
    );
    expect(brief(await changed(response!))).toEqual([["internet", "block", end]]);
    expect((await stored()).map((row) => row.rule.systemGroupId)).toEqual([other.id]);
    expect(await prisma().rule.count({ where: { systemGroupId: cassie.id } })).toBe(0);
  });

  it("a verb waiting while the device leaves every group writes nothing", async () => {
    const [response] = await whileHeld(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Device" WHERE "mac" = ${IPAD} FOR UPDATE`,
      () => [send("unblock", IPAD, { ruleId: social, until: end })],
      (tx) => tx.device.update({ where: { mac: IPAD }, data: { groupId: null } }),
    );
    expect(await refused(response!)).toEqual([409, "no_group"]);
    expect(await stored()).toEqual([]);
  });

  it("a verb and a move sent together keep a row only for the group the device is in", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    for (let round = 0; round < 10; round += 1) {
      const to = round % 2 ? cassie.id : other.id;
      const [response] = await Promise.all([send("block", IPAD), assignDevice(IPAD, to)]);
      expect(response.status).toBe(200);
      for (const row of await stored()) expect(row.rule.systemGroupId).toBe(to);
    }
  });

  it("a verb skips a rule deleted while it waited", async () => {
    const [response] = await whileHeld(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${gaming} FOR UPDATE`,
      () => [send("unblock", IPAD, { until: end })],
      (tx) => tx.rule.delete({ where: { id: gaming } }),
    );
    expect(brief(await changed(response!))).toEqual(sorted([[bedtime, "allow", end], [video, "allow", end]]));
    expect((await stored()).every((row) => row.kind === RuleLiftKind.allow)).toBe(true);
  });
});

describe("a group's action over its devices' own", () => {
  type Target = Parameters<typeof resumeGroup>[2];
  const unblockAll = (body: { ruleId?: string; until?: string | null } = {}) => unblockGroup(admin, cassie.id, body);
  const resumeAll = (target: Target) => resumeGroup(admin, cassie.id, target);
  const extendAll = (target: Target) => extendGroup(admin, cassie.id, { ...target, minutes: 15 });
  const later = () => ({ until: inMinutes(45).toISOString() });
  const past = () => ({ until: inMinutes(-5).toISOString() });
  /** Each stored row as `[mac, rule, kind]`, `internet` for the group's hidden pause rule. */
  const rows = async () =>
    (await prisma().ruleDevice.findMany({ include: { rule: true, device: true } }))
      .map((row) => [row.device.mac, row.rule.systemGroupId ? "internet" : row.ruleId, row.kind])
      .sort((a, b) => a.join().localeCompare(b.join()));
  const code = (error: unknown) => (error as { code?: string }).code;

  /** The iPad blocked on its own; Social and Gaming lifted for the Kindle alone. */
  async function apart() {
    await changed(await send("block", IPAD));
    await changed(await send("unblock", KINDLE, { ruleId: social, until: end }));
    await changed(await send("unblock", KINDLE, { ruleId: gaming, until: end }));
    expect(await rows()).toHaveLength(3);
  }

  it.each<[string, () => Promise<unknown>]>([
    ["block", () => blockAll()],
    ["resume of its block", () => resumeAll({ of: "block" })],
    ["unblock", () => unblockAll()],
    ["unblock until a time", () => unblockAll(later())],
    ["resume of its unblock", () => resumeAll({ of: "unblock" })],
  ])("%s on the whole group clears them all, whatever the group's own state", async (_name, act) => {
    await apart();
    await act();
    expect(await rows()).toEqual([]);
    expect(await readDevice(IPAD)).not.toHaveProperty("overrides");
    expect(await readDevice(KINDLE)).not.toHaveProperty("overrides");
  });

  it.each<[string, () => Promise<unknown>]>([
    ["unblock", () => unblockAll({ ruleId: social })],
    ["resume", () => resumeAll({ ruleId: social })],
  ])("%s on one of its rules clears them all, that rule's or not", async (_name, act) => {
    await apart();
    await act();
    expect(await rows()).toEqual([]);
  });

  describe("sent by any client that may change a group", () => {
    /** Signs in each client as its kind and scope, with a bearer token of its own. */
    const clients: Record<string, () => Promise<SessionAuth>> = {
      "an administrator's browser": async () => auth,
      "the FamilyFi app": () => pairedAs("app", "app:full"),
      "its Watch": () => pairedAs("app-watch", "app:rulesOnly"),
      "its Siri and controls": () => pairedAs("app-controls", "app:rulesOnly"),
      "Home Assistant": () => pairedAs("home-assistant", "home-assistant:full"),
      "an agent": () => pairedAs("agent", "agent:full"),
      "an agent for rules only": () => pairedAs("agent", "agent:rulesOnly"),
    };
    async function pairedAs(clientType: string, scope: string): Promise<SessionAuth> {
      const claim = await pairPhone(auth, { accountId: (await pairingAdmin()).id });
      await prisma().pairedDevice.update({ where: { id: claim.device.id }, data: { clientType, scope } });
      return bearer(claim.token);
    }
    type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
    const requests: [string, Route, () => object][] = [
      ["block", blockGroupRoute, later],
      ["extend", extendGroupRoute, () => ({ of: "block", minutes: 15 })],
      ["resume", resumeGroupRoute, () => ({ of: "block" })],
      ["unblock", unblockGroupRoute, later],
      ["extend", extendGroupRoute, () => ({ of: "unblock", minutes: 15 })],
      ["resume", resumeGroupRoute, () => ({ of: "unblock" })],
      ["unblock", unblockGroupRoute, () => ({ ruleId: social, ...later() })],
      ["extend", extendGroupRoute, () => ({ ruleId: social, minutes: 15 })],
      ["resume", resumeGroupRoute, () => ({ ruleId: social })],
    ];

    it.each(Object.keys(clients))("%s clears them with every request", async (name) => {
      const by = await clients[name]!();
      for (const [verb, route, body] of requests) {
        await apart();
        const sent = JSON.stringify(body());
        const response = await route(request(`/api/v1/groups/${cassie.id}/${verb}`, { method: "POST", auth: by, headers: json, body: sent }), { params: Promise.resolve({ id: cassie.id }) });
        expect(response.status, `${verb} ${sent}`).toBe(200);
        expect(await rows(), `${verb} ${sent}`).toEqual([]);
      }
    });
  });

  it("leaves another group's devices as they are", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    await prisma().ruleGroup.create({ data: { ruleId: social, groupId: tv.id } });
    await assignDevice(LOOSE, tv.id);
    await apart();
    await changed(await send("unblock", LOOSE, { ruleId: social, until: end }));
    await unblockAll({ ruleId: social });
    await unblockAll();
    expect(await rows()).toEqual([[LOOSE, social, "pause"]]);
  });

  it("more time for the group, or on one of its rules, clears them all", async () => {
    // The unblock first: a block would end with it.
    await unblockAll(later());
    await blockAll(later());
    await unblockAll({ ruleId: social, ...later() });
    for (const act of [() => extendAll({ of: "block" }), () => extendAll({ ruleId: social }), () => extendAll({ of: "unblock" })]) {
      await apart();
      await act();
      expect(await rows(), act.toString()).toEqual([]);
    }
  });

  it("more time refused, for a state with no end or one changed since it was asked, clears nothing", async () => {
    await unblockAll({ until: null });
    await blockAll();
    await unblockAll({ ruleId: social });
    await apart();
    const before = await rows();
    const extend = { block: () => extendAll({ of: "block" }), rule: () => extendAll({ ruleId: social }), unblock: () => extendAll({ of: "unblock" }) };
    for (const [name, act] of Object.entries(extend)) await expect(act(), name).rejects.toMatchObject({ code: "indefinite" });
    expect(await rows()).toEqual(before);

    await prisma().rule.updateMany({ where: { systemGroupId: cassie.id }, data: { expiresAt: inMinutes(30) } });
    await prisma().ruleGroup.updateMany({ where: { groupId: cassie.id, pauseActive: true }, data: { pauseUntil: inMinutes(30) } });
    for (const [name, act] of Object.entries(extend)) {
      const [answer] = await whileHeld(
        holdHousehold,
        () => [act().then(() => "accepted", code)],
        async (tx) => {
          await tx.rule.updateMany({ where: { systemGroupId: cassie.id }, data: { expiresAt: inMinutes(50) } });
          await tx.ruleGroup.updateMany({ where: { groupId: cassie.id, pauseActive: true }, data: { pauseUntil: inMinutes(50) } });
        },
      );
      expect(answer, name).toBe("pause_changed");
    }
    expect(await rows()).toEqual(before);
  });

  it("a rule paused, given more time, resumed or switched off for everyone clears nothing", async () => {
    await apart();
    const before = await rows();
    await pauseRule(admin, social, {});
    await resumeRule(social);
    await pauseRule(admin, social, later());
    await extendRule(social, 15);
    await switchRule({ ...admin, device: null }, social, false);
    expect(await rows()).toEqual(before);
  });

  it("an unblock ends a block that only a device has, and is refused once nothing in the group is blocked", async () => {
    await prisma().rule.updateMany({ where: { id: { in: [gaming, video] } }, data: { enabled: false } });
    await changed(await send("block", IPAD));
    await changed(await send("unblock", KINDLE, { ruleId: social, until: end }));

    expect(Object.keys(await unblockAll()).sort()).toEqual(["change", "group", "rules"]);
    expect(await rows()).toEqual([]);

    // A device that is only left out of a rule is not blocked, and nor is one whose block has ended.
    await changed(await send("unblock", KINDLE, { ruleId: social, until: end }));
    await changed(await send("block", IPAD, later()));
    await prisma().ruleDevice.updateMany({ where: { device: { mac: IPAD } }, data: { until: inMinutes(-1) } });
    await expect(unblockAll()).rejects.toMatchObject({ status: 409, code: "not_blocked" });
    expect(await rows()).toHaveLength(2);
  });

  it("a refused action clears nothing", async () => {
    await apart();
    const before = await rows();
    const refusals: [string, () => Promise<unknown>][] = [
      ["invalid_request", () => blockAll(past())],
      ["not_paused", () => extendAll({ of: "block" })],
      ["invalid_request", () => unblockAll(past())],
      ["not_unblocked", () => extendAll({ of: "unblock" })],
      ["invalid_request", () => unblockAll({ ruleId: social, ...past() })],
      ["not_unblocked", () => extendAll({ ruleId: social })],
      ["not_in_window", () => unblockAll({ ruleId: bedtime })],
      ["not_found", () => unblockAll({ ruleId: "missing" })],
      ["not_found", () => resumeAll({ ruleId: "internet" })],
    ];
    for (const [expected, act] of refusals) expect(await act().then(() => "accepted", code), act.toString()).toBe(expected);
    await prisma().rule.update({ where: { id: social }, data: { enabled: false } });
    await expect(unblockAll({ ruleId: social })).rejects.toMatchObject({ code: "rule_off" });
    expect(await rows()).toEqual(before);
  });

  describe("given as a yes to a child's ask", () => {
    const asked = (about: "pause" | "rule", ruleId?: string) =>
      prisma().ask.create({ data: { groupId: cassie.id, fromGroupId: cassie.id, about, ruleId, minutes: 30, expiresAt: inMinutes(60) } });

    it("clears them all when it ends the group's pause or gives it a break", async () => {
      for (const body of [{ until: null }, later()]) {
        await blockAll();
        await prisma().rule.updateMany({ where: { id: { in: [gaming, video] } }, data: { enabled: true } });
        await apart();
        // Only its own block holds it: with a rule blocking too, a yes unblocks the group instead.
        await prisma().rule.updateMany({ where: { id: { in: [gaming, video] } }, data: { enabled: false } });
        await answerAsk(admin, cassie.id, (await asked("pause")).id, { answer: "yes", ...body });
        expect(await rows()).toEqual([]);
      }
    });

    it("clears them all when it lifts one rule, and none when it is refused", async () => {
      await apart();
      const ask = await asked("rule", gaming);
      await answerAsk(admin, cassie.id, ask.id, { answer: "yes" });
      expect(await rows()).toEqual([]);
      await apart();
      const left = await rows();
      await expect(answerAsk(admin, cassie.id, ask.id, { answer: "yes" })).rejects.toMatchObject({ code: "ask_closed" });
      expect(await rows()).toEqual(left);
    });

    it("holds the group before it takes the ask, as deleting the group does", async () => {
      await blockAll();
      const ask = await asked("pause");
      let free: unknown[] = [];
      await whileHeld(
        (tx) => tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${cassie.id} FOR UPDATE`,
        () => [answerAsk(admin, cassie.id, ask.id, { answer: "yes" })],
        async (tx) => (free = await tx.$queryRaw<unknown[]>`SELECT "id" FROM "Ask" WHERE "id" = ${ask.id} FOR UPDATE SKIP LOCKED`),
      );
      expect(free).toHaveLength(1);
    });

    it("holds every rule of the group before it takes the ask", async () => {
      const ask = await asked("rule", gaming);
      let free: unknown[] = [];
      await whileHeld(
        (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${social} FOR UPDATE`,
        () => [answerAsk(admin, cassie.id, ask.id, { answer: "yes" })],
        async (tx) => (free = await tx.$queryRaw<unknown[]>`SELECT "id" FROM "Ask" WHERE "id" = ${ask.id} FOR UPDATE SKIP LOCKED`),
      );
      expect(free).toHaveLength(1);
    });
  });

  it("on one rule, holds every rule of the group before it clears a device's own on any of them", async () => {
    await apart();
    let free: unknown[] = [];
    await whileHeld(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${gaming} FOR UPDATE`,
      () => [unblockAll({ ruleId: social })],
      async (tx) => (free = await tx.$queryRaw<unknown[]>`SELECT "ruleId" FROM "RuleDevice" FOR UPDATE SKIP LOCKED`),
    );
    expect(free).toHaveLength(3);
    expect(await rows()).toEqual([]);
  });

  it("sent together with a device's block, leaves the state of whichever came last", async () => {
    for (let round = 0; round < 10; round += 1) {
      const [response, blocked] = await Promise.all([send("block", IPAD), blockAll()]);
      expect(response.status).toBe(200);
      const { change } = (await response.json()) as { change: { revision: number } };
      expect(await rows()).toEqual(change.revision > blocked.change.revision ? [[IPAD, "internet", "pause"]] : []);
    }
  });

  /** Sends a device's verb, then once it waits on `lock` the group's, and lets both go on. */
  async function crossing(lock: (tx: Tx) => Promise<unknown>, device: () => Promise<Response>, act: () => Promise<unknown>) {
    let acted!: Promise<PromiseSettledResult<unknown>[]>;
    const [response] = await whileHeld(lock, () => [device()], async () => {
      acted = Promise.allSettled([act()]);
      await untilWaiting(2);
    });
    const [outcome] = await acted;
    expect(outcome!.status === "rejected" ? outcome!.reason : undefined).toBeUndefined();
    expect(response!.status).toBe(200);
    expect(await rows()).toEqual([]);
  }

  it("a group's first pause and a device's first block never deadlock", async () => {
    await crossing(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Device" WHERE "mac" = ${IPAD} FOR UPDATE`,
      () => send("block", IPAD),
      () => blockAll(),
    );
  });

  it("a group's unblock and a device's never deadlock, whatever order its rules are read in", async () => {
    const [first, second] = [gaming, video].sort();
    // Stored anew, so the group's rules read with the later id first.
    await prisma().ruleGroup.deleteMany({ where: { ruleId: { in: [gaming, video] }, groupId: cassie.id } });
    for (const ruleId of [second!, first!]) await prisma().ruleGroup.create({ data: { ruleId, groupId: cassie.id } });
    await crossing(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${second} FOR UPDATE`,
      () => send("unblock", IPAD, { until: end }),
      () => unblockAll(),
    );
  });

  it("saving a filter rule takes the household before the rule", async () => {
    let free: unknown[] = [];
    const [saved] = await whileHeld(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Household" FOR UPDATE`,
      () => [updateRule(admin, gaming, { name: "Games" })],
      async () => {
        await untilWaiting(1);
        free = await prisma().$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${gaming} FOR UPDATE SKIP LOCKED`;
      },
    );
    expect(free).toHaveLength(1);
    expect(saved!.rule.name).toBe("Games");
  });

  it("every action takes the household before the group, more time included", async () => {
    await unblockAll(later());
    await blockAll(later());
    await unblockAll({ ruleId: social, ...later() });
    const actions = {
      "extend block": () => extendAll({ of: "block" }),
      "extend rule": () => extendAll({ ruleId: social }),
      "extend unblock": () => extendAll({ of: "unblock" }),
      "unblock rule": () => unblockAll({ ruleId: social }),
      "resume unblock": () => resumeAll({ of: "unblock" }),
      "resume block": () => resumeAll({ of: "block" }),
    };
    for (const [name, act] of Object.entries(actions)) {
      let free: unknown[] = [];
      await whileHeld(
        (tx) => tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${cassie.id} FOR UPDATE`,
        () => [act()],
        async (tx) => (free = await tx.$queryRaw<unknown[]>`SELECT "id" FROM "Household" WHERE "id" = 'default' FOR UPDATE SKIP LOCKED`),
      );
      expect(free, name).toEqual([]);
    }
  });
});
