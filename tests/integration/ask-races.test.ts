/**
 * A child's ask about its own device arriving together with a parent's unblock or move of that device.
 * Each test holds two requests on a row lock at once, which only PostgreSQL can do: `asks.test.ts` also
 * runs on the in-memory database, which serves one transaction at a time.
 */
import { GroupKind, type Prisma, RuleLiftKind } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as devicePauseRoute } from "@/app/api/v1/devices/[mac]/rules/[ruleId]/pause/route";
import { POST as deviceUnblockRoute } from "@/app/api/v1/devices/[mac]/unblock/route";
import { POST as fileAskRoute } from "@/app/api/v1/groups/[id]/asks/route";
import { POST as pauseRoute } from "@/app/api/v1/groups/[id]/rules/[ruleId]/pause/route";
import { POST as resumeRoute } from "@/app/api/v1/groups/[id]/rules/[ruleId]/resume/route";
import type { Group, GroupAsk } from "@/lib/types";
import { prisma } from "@/server/db";
import { assignDevice } from "@/server/devices";
import { resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, pairChildPhone, pairingAdminAuth } from "../helpers/pairing";

const IPAD = "02:00:00:00:00:01";
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

describe("a child's ask about its own device, arriving with something else", () => {
  let admin: SessionAuth;
  let child: SessionAuth;
  let emma: { id: string };

  /** Emma's phone runs on her iPad. */
  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
    emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    child = bearer((await pairChildPhone(admin, emma.id)).token);
    await seedDevice({ mac: IPAD, groupId: emma.id });
    await prisma().pairedDevice.updateMany({ where: { clientType: "me" }, data: { networkMac: IPAD } });
  });

  const post = (path: string, auth: SessionAuth, body: unknown) =>
    request(`/api/v1/${path}`, { method: "POST", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ask = (auth: SessionAuth, groupId: string, body: unknown) => fileAskRoute(post(`groups/${groupId}/asks`, auth, body), { params: Promise.resolve({ id: groupId }) });
  const askOf = async (response: Response): Promise<GroupAsk> => {
    expect(response.status).toBe(200);
    return ((await response.json()) as { group: Group }).group.ask!;
  };
  const errorCode = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code;
  const stored = (id: string) => prisma().ask.findUniqueOrThrow({ where: { id } });
  const block = async (mac: string) => {
    const params = { params: Promise.resolve({ mac, ruleId: "internet" }) };
    expect((await devicePauseRoute(post(`devices/${mac}/rules/internet/pause`, admin, { until: inMinutes(180) }), params)).status).toBe(200);
  };
  const unblockOne = (mac: string) => deviceUnblockRoute(post(`devices/${mac}/unblock`, admin, {}), { params: Promise.resolve({ mac }) });
  const move = (groupId: string | null) => assignDevice(IPAD, groupId, { override: true });

  const waitingOnLocks = (count: number) =>
    vi.waitFor(
      async () => {
        const [row] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(DISTINCT pid)::int AS waiting FROM pg_locks WHERE NOT granted`;
        expect(row!.waiting).toBe(count);
      },
      { timeout: 10_000, interval: 20 },
    );

  it("filed while the device's unblock runs, is refused after it or answered by it, never left waiting", async () => {
    for (const askFirst of [false, true]) {
      await block(IPAD);
      const start = [() => unblockOne(IPAD), () => ask(child, emma.id, { about: "pause" })];
      if (askFirst) start.reverse();
      const sent: Promise<Response>[] = [];
      // Both wait on the group, in the order sent.
      await prisma().$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${emma.id} FOR UPDATE`;
          for (const [index, send] of start.entries()) {
            sent.push(send());
            await waitingOnLocks(index + 1);
          }
        },
        { timeout: 20_000 },
      );
      const answers = await Promise.all(sent);
      if (askFirst) answers.reverse();
      const [unblocked, filed] = answers;
      expect(unblocked!.status).toBe(200);
      if (askFirst) {
        const { id } = await askOf(filed!);
        expect((await stored(id)).state).toBe("yes");
      } else {
        expect(await errorCode(filed!)).toBe("not_blocked");
      }
      expect(await prisma().ask.count({ where: { state: "waiting" } })).toBe(0);
    }
  });

  it.each([
    ["the move first", false],
    ["the ask first", true],
  ])("filed while the move waits, %s, is never left waiting", async (_name, askFirst) => {
    await block(IPAD);
    let moved!: Promise<unknown>;
    let filed!: Promise<Response>;
    const start = [() => (moved = move(null)), () => (filed = ask(child, emma.id, { about: "pause" }))];
    if (askFirst) start.reverse();
    // Both wait on the group, in the order sent.
    await prisma().$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${emma.id} FOR UPDATE`;
        for (const [index, send] of start.entries()) {
          void send();
          await waitingOnLocks(index + 1);
        }
      },
      { timeout: 20_000 },
    );
    await moved;
    if (askFirst) expect((await stored((await askOf(await filed)).id)).state).toBe("ended");
    else expect(await errorCode(await filed)).toBe("not_blocked");
    expect(await prisma().ask.count({ where: { state: "waiting" } })).toBe(0);
  });

  it("again while this move waits, is judged for the group it left last", async () => {
    const { id: denId } = await prisma().group.create({ data: { kind: GroupKind.things, name: "Den" } });
    await pauseRoute(post(`groups/${denId}/rules/internet/pause`, admin, {}), { params: Promise.resolve({ id: denId, ruleId: "internet" }) });
    await resumeRoute(post(`groups/${denId}/rules/internet/resume`, admin, {}), { params: Promise.resolve({ id: denId, ruleId: "internet" }) });
    const hidden = await prisma().rule.findFirstOrThrow({ where: { systemGroupId: denId } });
    const ipad = await prisma().device.findUniqueOrThrow({ where: { mac: IPAD } });
    const phone = await prisma().pairedDevice.findFirstOrThrow({ where: { networkMac: IPAD } });
    let moved!: Promise<unknown>;
    const waiting = await prisma().$transaction(
      async (tx: Prisma.TransactionClient) => {
        await tx.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${emma.id} FOR UPDATE`;
        await tx.device.update({ where: { mac: IPAD }, data: { groupId: denId } });
        await tx.pairedDevice.update({ where: { id: phone.id }, data: { groupId: denId } });
        await tx.ruleDevice.create({ data: { ruleId: hidden.id, deviceId: ipad.id, kind: RuleLiftKind.pause, until: new Date(inMinutes(30)) } });
        const asked = await tx.ask.create({ data: { groupId: denId, fromGroupId: denId, deviceId: phone.id, about: "pause", expiresAt: new Date(inMinutes(30)) } });
        moved = move(null);
        await waitingOnLocks(1);
        return asked;
      },
      { timeout: 20_000 },
    );
    await moved;
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: IPAD } })).groupId).toBeNull();
    expect(await prisma().ruleDevice.count()).toBe(0);
    expect((await stored(waiting.id)).state).toBe("ended");
  });
});
