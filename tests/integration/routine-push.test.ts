/**
 * A child's Screen Time routine reaching their FamilyFi Me phone: the sync pass's sweep sends a
 * `routine.changed` push to each phone that registered for it (with its main house only) whenever
 * the child's routine pattern changes, once per change, and the phone tells the house it leaves with
 * `routine: null`.
 */
import { randomBytes } from "node:crypto";
import { GroupKind, RuleKind, RuleMode } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as blockDevice } from "@/app/api/v1/devices/[mac]/block/route";
import { POST as fileAskRoute } from "@/app/api/v1/groups/[id]/asks/route";
import { POST as answerRoute } from "@/app/api/v1/groups/[id]/asks/[askId]/answer/route";
import { POST as blockRoute } from "@/app/api/v1/groups/[id]/block/route";
import { PATCH as patchProfileRoute } from "@/app/api/v1/groups/[id]/screen-time/profiles/[profileId]/route";
import { POST as addProfileRoute } from "@/app/api/v1/groups/[id]/screen-time/profiles/route";
import {
  GET as pairedDevice,
  PATCH as updateDevice,
} from "@/app/api/v1/paired/devices/[id]/route";
import {
  DELETE as deletePush,
  PUT as putPush,
} from "@/app/api/v1/paired/devices/[id]/push/route";
import { profilesVersion, type RoutinePattern } from "@/lib/routine-pattern";
import type { RoutinePush } from "@/lib/routine-push";
import type { GroupAsk, Group } from "@/lib/types";
import { decryptAlert } from "@/server/alerts/payload";
import {
  recordAskAnswered,
  recordRoutineChanges,
} from "@/server/alerts/producers";
import { createAlertSender, GIVE_UP_AFTER_MS } from "@/server/alerts/sender";
import { prisma } from "@/server/db";
import { updateHouseholdSettings } from "@/server/household";
import { setAutoReconcileForTests } from "@/server/reconciliation";
import { resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, pairChildPhone, pairingAdminAuth } from "../helpers/pairing";

const json = { "content-type": "application/json" };
const MINUTE = 60_000;
const KEY = randomBytes(32);
const ME_KINDS = ["ask.answered", "routine.changed"];
const PICK = {
  selection: "QXBwbGUncyBwaWNr",
  counts: { apps: 6, categories: 2, websites: 1 },
};
const OTHER_PICK = {
  selection: "QW5vdGhlciBwaWNr",
  counts: { apps: 3, categories: 0, websites: 0 },
};
const REPORT = {
  appliedAt: "2026-12-19T20:30:00.000Z",
  refused: [],
  unmatched: [],
  authorization: "child",
  notices: "allowed",
};

const hhmm = (date: Date) => date.toISOString().slice(11, 16);
const groupParams = (id: string) => ({ params: Promise.resolve({ id }) });

function send(auth: SessionAuth, method: string, path: string, body?: unknown) {
  return request(path, {
    method,
    auth,
    headers: json,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

/** A stand-in relay that answers each send with the next queued status, else takes it. */
function fakeRelay() {
  const sent: Record<string, unknown>[] = [];
  const statuses: number[] = [];
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    if (String(input).endsWith("/v1/installs"))
      return Response.json({ installId: "install-1", secret: "secret-1" });
    sent.push(
      JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    );
    const status = statuses.shift() ?? 202;
    return new Response(status === 202 ? null : "{}", { status });
  }) as typeof fetch;
  return { fetchImpl, sent, statuses };
}

/** A scheduled internet rule on `groupId`, every day from an hour ago for three hours. */
async function windowRule(groupId: string, name = "Homework") {
  const now = Date.now();
  return prisma().rule.create({
    data: {
      name,
      kind: RuleKind.internet,
      mode: RuleMode.scheduled,
      groups: { create: { groupId } },
      windows: {
        create: [
          {
            position: 0,
            name: "",
            days: [0, 1, 2, 3, 4, 5, 6],
            start: hhmm(new Date(now - 60 * MINUTE)),
            end: hhmm(new Date(now + 2 * 60 * MINUTE)),
          },
        ],
      },
    },
  });
}

describe("routine pushes to a child's phone", () => {
  let admin: SessionAuth;
  let emma: { id: string };
  let ava: { id: string };
  let phone: { id: string; auth: SessionAuth };

  const routineEvents = (deviceId?: string) =>
    prisma().alertEvent.findMany({
      where: { kind: "routine.changed", ...(deviceId ? { deviceId } : {}) },
      // Sends are timed to the whole second, so two in one second go by id, as the sender takes them.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

  async function register(
    deviceId: string,
    auth: SessionAuth,
    kinds: string[],
  ) {
    const response = await putPush(
      send(auth, "PUT", `/api/v1/paired/devices/${deviceId}/push`, {
        platform: "ios",
        channel: "release",
        token: `token-${deviceId}`,
        key: KEY.toString("base64"),
        format: 1,
        kinds,
      }),
      groupParams(deviceId),
    );
    expect(response.status).toBe(200);
  }

  async function childPhone(groupId: string, kinds: string[] = ME_KINDS) {
    const claim = await pairChildPhone(admin, groupId);
    const auth = bearer(claim.token);
    await register(claim.device.id, auth, kinds);
    return { id: claim.device.id, auth };
  }

  function patchDevice(
    auth: SessionAuth,
    id: string,
    body: Record<string, unknown>,
  ) {
    return updateDevice(
      send(auth, "PATCH", `/api/v1/paired/devices/${id}`, body),
      groupParams(id),
    );
  }

  beforeEach(async () => {
    setAutoReconcileForTests(false);
    await resetDatabase();
    await prisma().household.update({
      where: { id: "default" },
      data: { timezone: "UTC", alertsRelayEnabled: true },
    });
    admin = await pairingAdminAuth();
    emma = await prisma().group.create({
      data: { kind: GroupKind.family, name: "Emma" },
    });
    ava = await prisma().group.create({
      data: { kind: GroupKind.family, name: "Ava" },
    });
    phone = await childPhone(emma.id);
  });

  afterEach(() => {
    setAutoReconcileForTests(true);
  });

  it("sends the first routine once, and nothing more while it stays the same", async () => {
    await windowRule(emma.id);
    // A sweep part-way through a second still records the whole second, as the phone's appliedAt is.
    await recordRoutineChanges(
      new Date(Math.floor(Date.now() / 1000) * 1000 + 123),
    );
    const [first, ...rest] = await routineEvents(phone.id);
    expect(rest).toEqual([]);
    const push = first.detail as unknown as RoutinePush;
    expect(push.routines).toHaveLength(1);
    expect(push.overrides).toEqual([]);
    const device = await prisma().pairedDevice.findUniqueOrThrow({
      where: { id: phone.id },
    });
    expect((device.routineSent as unknown as RoutinePattern).routines).toEqual(
      push.routines,
    );
    expect(push.profiles).toBe(
      profilesVersion(device.routineSent as unknown as RoutinePattern),
    );
    expect(device.routineSentAt?.getTime()).toBe(first.createdAt.getTime());
    expect(device.routineSentAt!.getTime() % 1000).toBe(0);

    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);
  });

  it("sends one push for a rule window edit", async () => {
    const homework = await windowRule(emma.id);
    await recordRoutineChanges();
    await prisma().ruleWindow.updateMany({
      where: { ruleId: homework.id },
      data: {
        start: hhmm(new Date(Date.now() + 3 * 60 * MINUTE)),
        end: hhmm(new Date(Date.now() + 4 * 60 * MINUTE)),
      },
    });
    await recordRoutineChanges();
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    expect(
      (events[1].detail as unknown as RoutinePush).routines?.[0].windows[0]
        .start,
    ).toBe(hhmm(new Date(Date.now() + 3 * 60 * MINUTE)));
  });

  it("sends one push for a group pause", async () => {
    await windowRule(emma.id);
    await recordRoutineChanges();
    const until = new Date(Date.now() + 3 * 60 * MINUTE).toISOString();
    expect(
      (
        await blockRoute(
          send(
            admin,
            "POST",
            `/api/v1/groups/${emma.id}/block`,
            { until },
          ),
          groupParams(emma.id),
        )
      ).status,
    ).toBe(200);
    await recordRoutineChanges();
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    expect((events[1].detail as unknown as RoutinePush).overrides).toEqual([
      { kind: "pause", from: null, until: expect.any(String) },
    ]);
  });

  it("sends what the phone's own device does apart from its group to that phone alone", async () => {
    const homework = await windowRule(emma.id);
    const mac = "02:00:00:00:00:71";
    const device = await seedDevice({ mac, groupId: emma.id, assignment: "assigned" });
    const other = await childPhone(emma.id);
    await prisma().pairedDevice.update({ where: { id: phone.id }, data: { networkMac: mac } });
    await recordRoutineChanges();
    const until = new Date(Date.now() + 60 * MINUTE);
    await prisma().ruleDevice.create({ data: { ruleId: homework.id, deviceId: device.id, kind: "pause", until } });
    await recordRoutineChanges();
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    expect((events[1].detail as unknown as RoutinePush).overrides).toEqual([{ kind: "lift", ruleId: homework.id, until: until.toISOString() }]);
    expect(await routineEvents(other.id)).toHaveLength(1);

    // Its own block, on the group's hidden pause rule, covers every app on it.
    await prisma().ruleDevice.deleteMany();
    expect((await blockDevice(send(admin, "POST", `/api/v1/devices/${mac}/block`, { until }), { params: Promise.resolve({ mac }) })).status).toBe(200);
    await recordRoutineChanges();
    const blocked = await routineEvents(phone.id);
    expect((blocked.at(-1)!.detail as unknown as RoutinePush).overrides).toEqual([{ kind: "pause", from: null, until: until.toISOString() }]);
    expect(await routineEvents(other.id)).toHaveLength(1);

    // Unblocked alone from its group's pause: told when that pause is back, so it needs no push then.
    await prisma().ruleDevice.updateMany({ data: { kind: "allow" } });
    await prisma().rule.updateMany({ where: { systemGroupId: emma.id }, data: { enabled: true } });
    await recordRoutineChanges();
    const lifted = await routineEvents(phone.id);
    expect((lifted.at(-1)!.detail as unknown as RoutinePush).overrides).toEqual([{ kind: "pause", from: until.toISOString(), until: null }]);
  });

  it("sends one push for an answered ask", async () => {
    const homework = await windowRule(emma.id);
    await recordRoutineChanges();
    const asked = await fileAskRoute(
      send(phone.auth, "POST", `/api/v1/groups/${emma.id}/asks`, {
        about: "rule",
        ruleId: homework.id,
        minutes: 30,
      }),
      groupParams(emma.id),
    );
    expect(asked.status).toBe(200);
    const waiting = ((await asked.json()) as { group: Group }).group
      .ask as GroupAsk;
    // Asking changes nothing the phone does.
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);
    expect(
      (
        await answerRoute(
          send(
            admin,
            "POST",
            `/api/v1/groups/${emma.id}/asks/${waiting.id}/answer`,
            { answer: "yes" },
          ),
          { params: Promise.resolve({ id: emma.id, askId: waiting.id }) },
        )
      ).status,
    ).toBe(200);
    await recordRoutineChanges();
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    expect((events[1].detail as unknown as RoutinePush).overrides).toEqual([
      { kind: "lift", ruleId: homework.id, until: expect.any(String) },
    ]);
  });

  it("sends one push for a profile pick change, with no pick in it", async () => {
    const homework = await windowRule(emma.id);
    const made = await addProfileRoute(
      send(admin, "POST", `/api/v1/groups/${emma.id}/screen-time/profiles`, {
        name: "Homework",
        mode: "block",
        ruleIds: [homework.id],
        ...PICK,
      }),
      groupParams(emma.id),
    );
    expect(made.status).toBe(201);
    const profileId = ((await made.json()) as { id: string }).id;
    await recordRoutineChanges();
    const patched = await patchProfileRoute(
      send(
        admin,
        "PATCH",
        `/api/v1/groups/${emma.id}/screen-time/profiles/${profileId}`,
        OTHER_PICK,
      ),
      {
        params: Promise.resolve({ id: emma.id, profileId }),
      },
    );
    expect(patched.status).toBe(204);
    await recordRoutineChanges();
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    for (const event of events)
      expect(JSON.stringify(event.detail)).not.toContain(
        PICK.selection.slice(0, 8),
      );
    expect(JSON.stringify(events[1].detail)).not.toContain(
      OTHER_PICK.selection.slice(0, 8),
    );
    const sent = (
      await prisma().pairedDevice.findUniqueOrThrow({ where: { id: phone.id } })
    ).routineSent as unknown as RoutinePattern;
    expect(sent.profiles[profileId].selection).toBe(OTHER_PICK.selection);
    // Only the pick changed: the push says so with its profiles version, so the phone re-reads.
    const [before, after] = events.map(
      (event) => event.detail as unknown as RoutinePush,
    );
    expect(after.overrides).toEqual(before.overrides);
    expect(after.routines).toEqual(before.routines);
    expect(after.profiles).toBe(profilesVersion(sent));
    expect(after.profiles).not.toBe(before.profiles);
  });

  it("sends nothing to a sibling's phone, or to a phone registered without the kind", async () => {
    const sibling = await childPhone(ava.id);
    const unregistered = await childPhone(emma.id, ["ask.answered"]);
    await recordRoutineChanges();
    await windowRule(emma.id);
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(2);
    expect(await routineEvents(sibling.id)).toHaveLength(1);
    expect(await routineEvents(unregistered.id)).toHaveLength(0);
  });

  it("stops when the phone registers again without the kind", async () => {
    await windowRule(emma.id);
    await recordRoutineChanges();
    await register(phone.id, phone.auth, ["ask.answered"]);
    await windowRule(emma.id, "Bedtime");
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);
  });

  it("sends nothing while the relay is off, and the routine as it is once it is on", async () => {
    await prisma().household.update({
      where: { id: "default" },
      data: { alertsRelayEnabled: false },
    });
    await windowRule(emma.id);
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(0);
    expect(
      (
        await prisma().pairedDevice.findUniqueOrThrow({
          where: { id: phone.id },
        })
      ).routineSentAt,
    ).toBeNull();
    await prisma().household.update({
      where: { id: "default" },
      data: { alertsRelayEnabled: true },
    });
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);
  });

  it("sends a change again that was still waiting when Alerts went off", async () => {
    await windowRule(emma.id);
    await recordRoutineChanges();
    const [waiting] = await routineEvents(phone.id);
    await updateHouseholdSettings({ alertsRelay: false });
    expect(await routineEvents(phone.id)).toHaveLength(0);
    const off = await prisma().pairedDevice.findUniqueOrThrow({ where: { id: phone.id } });
    expect([off.routineSent, off.routineSentAt]).toEqual([null, waiting!.createdAt]);
    await updateHouseholdSettings({ alertsRelay: true });
    await recordRoutineChanges();
    const again = await routineEvents(phone.id);
    expect(again).toHaveLength(1);
    expect(again[0]!.dedupeKey).not.toBe(waiting!.dedupeKey);
    // Sent once, then nothing more while it stays the same.
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);
  });

  it("sends the routine again after Alerts were off, though it is back to what was last sent: the phone may have read another meanwhile", async () => {
    const homework = await windowRule(emma.id);
    await recordRoutineChanges();
    await prisma().alertEvent.updateMany({ data: { sentAt: new Date() } });
    await updateHouseholdSettings({ alertsRelay: false });
    const bedtime = await windowRule(emma.id, "Bedtime");
    await recordRoutineChanges();
    await prisma().rule.delete({ where: { id: bedtime.id } });
    await updateHouseholdSettings({ alertsRelay: true });
    await recordRoutineChanges();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    const push = events.at(-1)!.detail as unknown as RoutinePush;
    expect(push.routines?.map((routine) => routine.ruleId)).toEqual([homework.id]);
  });

  it("sends a changed routine passive and collapsed as routine, each with its own id; an answer neither", async () => {
    const relay = fakeRelay();
    const sender = createAlertSender({
      fetchImpl: relay.fetchImpl,
      relayUrl: () => "https://relay.test",
    });
    const homework = await windowRule(emma.id);
    await recordRoutineChanges();
    await prisma().ruleWindow.updateMany({
      where: { ruleId: homework.id },
      data: { end: hhmm(new Date(Date.now() + 2.5 * 60 * MINUTE)) },
    });
    await recordRoutineChanges();
    await sender.flush();
    const events = await routineEvents(phone.id);
    expect(events).toHaveLength(2);
    expect(relay.sent).toHaveLength(2);
    for (const body of relay.sent) {
      expect(body).toMatchObject({
        app: "me",
        passive: true,
        collapse: "routine",
      });
      expect(JSON.stringify({ ...body, ciphertext: undefined })).not.toContain(
        "routine.changed",
      );
    }
    const envelopes = relay.sent.map((body) =>
      decryptAlert(KEY, String(body.ciphertext)),
    );
    expect(envelopes.map((envelope) => envelope.k)).toEqual([
      "routine.changed",
      "routine.changed",
    ]);
    // Both events can share a whole second, so neither their order nor the sends' is fixed.
    expect(envelopes.map((envelope) => envelope.i).sort()).toEqual(
      events.map((event) => event.dedupeKey).sort(),
    );
    expect(envelopes[0].i).not.toBe(envelopes[1].i);
    for (const envelope of envelopes) {
      const event = events.find((candidate) => candidate.dedupeKey === envelope.i)!;
      expect(envelope.t).toBe(Math.floor(event.createdAt.getTime() / 1000));
    }

    await recordAskAnswered(phone.id, { a: "yes", b: "Nick" });
    await sender.flush();
    expect(relay.sent).toHaveLength(3);
    const answer = relay.sent[2];
    expect(answer).not.toHaveProperty("passive");
    expect(answer.collapse).not.toBe("routine");
    expect(answer.collapse).toBe(
      decryptAlert(KEY, String(answer.ciphertext)).i,
    );
  });

  describe("routine: null", () => {
    it("from the phone itself clears its report and what was last sent it", async () => {
      await windowRule(emma.id);
      await recordRoutineChanges();
      expect(
        (await patchDevice(phone.auth, phone.id, { routine: REPORT })).status,
      ).toBe(200);
      const cleared = await patchDevice(phone.auth, phone.id, {
        routine: null,
      });
      expect(cleared.status).toBe(200);
      const device = await prisma().pairedDevice.findUniqueOrThrow({
        where: { id: phone.id },
      });
      expect([
        device.routineReport,
        device.routineSent,
        device.routineSentAt,
      ]).toEqual([null, null, null]);
      const read = (await (
        await pairedDevice(
          request(`/api/v1/paired/devices/${phone.id}`, { auth: admin }),
          groupParams(phone.id),
        )
      ).json()) as { device: Record<string, unknown> };
      expect(read.device).toMatchObject({
        routineReport: null,
        routineSentAt: null,
      });
    });

    it("from an administrator or another device is refused", async () => {
      await patchDevice(phone.auth, phone.id, { routine: REPORT });
      const other = await childPhone(emma.id);
      const byAdmin = await patchDevice(admin, phone.id, { routine: null });
      expect([byAdmin.status, await errorCode(byAdmin)]).toEqual([
        403,
        "own_device_required",
      ]);
      const byOther = await patchDevice(other.auth, phone.id, {
        routine: null,
      });
      // Another phone is turned away by its scope before the route reads anything.
      expect([byOther.status, await errorCode(byOther)]).toEqual([
        403,
        "me_scope",
      ]);
      expect(
        (
          await prisma().pairedDevice.findUniqueOrThrow({
            where: { id: phone.id },
          })
        ).routineReport,
      ).toEqual(REPORT);
    });

    it("leaves a phone still signed up for the kind to be sent the routine again", async () => {
      await windowRule(emma.id);
      await recordRoutineChanges();
      expect(
        (await patchDevice(phone.auth, phone.id, { routine: null })).status,
      ).toBe(200);
      await recordRoutineChanges();
      expect(await routineEvents(phone.id)).toHaveLength(2);
    });
  });

  it("keeps the report when the phone deletes its push sign-up", async () => {
    await patchDevice(phone.auth, phone.id, { routine: REPORT });
    expect(
      (
        await deletePush(
          send(phone.auth, "DELETE", `/api/v1/paired/devices/${phone.id}/push`),
          groupParams(phone.id),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await prisma().pairedDevice.findUniqueOrThrow({
          where: { id: phone.id },
        })
      ).routineReport,
    ).toEqual(REPORT);
  });

  it("sends the routine again after giving up on a push, and not after a relay refusal", async () => {
    let now = new Date();
    const relay = fakeRelay();
    const sender = createAlertSender({
      fetchImpl: relay.fetchImpl,
      now: () => now,
      relayUrl: () => "https://relay.test",
    });
    await windowRule(emma.id);
    await recordRoutineChanges();
    const [lost] = await routineEvents(phone.id);
    const sentAt = (
      await prisma().pairedDevice.findUniqueOrThrow({ where: { id: phone.id } })
    ).routineSentAt;

    // Never delivered within a day: given up, and what was sent forgotten, keeping when.
    now = new Date(lost.createdAt.getTime() + GIVE_UP_AFTER_MS + 1);
    await sender.flush();
    expect(relay.sent).toHaveLength(0);
    expect(await routineEvents(phone.id)).toHaveLength(0);
    const forgotten = await prisma().pairedDevice.findUniqueOrThrow({
      where: { id: phone.id },
    });
    expect([forgotten.routineSent, forgotten.routineSentAt]).toEqual([
      null,
      sentAt,
    ]);
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(1);

    // Refused by the relay (4xx): dropped, and what was sent is kept, so nothing is sent again.
    now = new Date();
    relay.statuses.push(400);
    await sender.flush();
    expect(relay.sent).toHaveLength(1);
    expect(await routineEvents(phone.id)).toHaveLength(0);
    expect(
      (
        await prisma().pairedDevice.findUniqueOrThrow({
          where: { id: phone.id },
        })
      ).routineSent,
    ).not.toBeNull();
    await recordRoutineChanges();
    expect(await routineEvents(phone.id)).toHaveLength(0);
  });

  it("leaves a phone sent a newer routine as it is when an older push is given up", async () => {
    await windowRule(emma.id);
    await recordRoutineChanges();
    const [old] = await routineEvents(phone.id);
    // A newer change was sent since (as by a later sweep).
    const newer = new Date(old.createdAt.getTime() + 1000);
    await prisma().pairedDevice.update({
      where: { id: phone.id },
      data: { routineSentAt: newer },
    });
    const sender = createAlertSender({
      fetchImpl: fakeRelay().fetchImpl,
      now: () => new Date(old.createdAt.getTime() + GIVE_UP_AFTER_MS + 1),
      relayUrl: () => "https://relay.test",
    });
    await sender.flush();
    const device = await prisma().pairedDevice.findUniqueOrThrow({
      where: { id: phone.id },
    });
    expect(device.routineSent).not.toBeNull();
    expect(device.routineSentAt).toEqual(newer);
  });
});
