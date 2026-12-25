/**
 * A sign-in or a pairing arriving together with what should end it: a new password, a removed account,
 * a revoked phone or a deleted group. Each test holds two requests on a row lock at once, which only
 * PostgreSQL can do.
 */
import { GroupKind, type Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { POST as invite } from "@/app/api/v1/paired/invites/route";
import { LOGIN_MAX_FAILURES } from "@/lib/constants";
import { deleteAccount, setAccountPassword } from "@/server/accounts";
import { createBrowserSession, readSessionFromRequest } from "@/server/auth";
import { ensureConnectionIdentity, removeAccountDevices, revokeDevice } from "@/server/connection";
import { prisma } from "@/server/db";
import { deleteGroup } from "@/server/groups";
import { revokePairedDevice } from "@/server/paired-devices";
import { claimCompanion, companionHost, inviteDevice } from "@/server/pairing";
import { resetDatabase } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimInvite, homeRoute, invitePhoneRequest, issuedInvite, PAIRING_ADMIN, pairingAdmin, pairingAdminAuth, pairPhone } from "../helpers/pairing";

const WATCH = { clientType: "app-watch" as const, clientId: "f626e8d1-57bc-4c88-9068-7c9ce6d4d0d1" };

const signIn = (password: string) =>
  login(request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: PAIRING_ADMIN.username, password, client: "browser" }) }));

const waitingOnLocks = (count: number) =>
  vi.waitFor(
    async () => {
      const [row] = await prisma().$queryRaw<{ waiting: number }[]>`SELECT count(DISTINCT pid)::int AS waiting FROM pg_locks WHERE NOT granted`;
      expect(row!.waiting).toBe(count);
    },
    { timeout: 10_000, interval: 20 },
  );

/** Runs `during` inside one transaction, for the locks it takes to hold while requests are started. */
const holding = (during: (tx: Prisma.TransactionClient) => Promise<void>) => prisma().$transaction(during, { timeout: 20_000 });

describe("signing in and pairing, arriving with what ends it", () => {
  let admin: SessionAuth;

  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
  });

  /** A phone's session, as its request's guard read it before the phone was revoked. */
  async function pairedPhone() {
    const phone = await pairPhone(admin);
    const session = (await readSessionFromRequest(request("/api/v1/paired/invites", { auth: bearer(phone.token) })))!;
    return { id: phone.device.id, session };
  }

  const claimable = () => prisma().pairing.count({ where: { claimedAt: null, expiresAt: { gt: new Date() } } });

  it("starts no session with a password that was changed while it was checked", async () => {
    const account = await pairingAdmin();
    let answer!: Promise<Response>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${account.id} FOR UPDATE`;
      answer = signIn(PAIRING_ADMIN.password);
      await waitingOnLocks(1);
      await tx.account.update({ where: { id: account.id }, data: { passwordHash: "changed" } });
      await tx.session.updateMany({ where: { accountId: account.id }, data: { revokedAt: new Date() } });
    });
    expect((await answer).status).toBe(401);
    expect(await prisma().session.count({ where: { accountId: account.id, revokedAt: null } })).toBe(0);
  });

  it("starts no session for an adult who stopped being an administrator since the password was checked", async () => {
    const account = await pairingAdmin();
    await prisma().account.update({ where: { id: account.id }, data: { isAdmin: false } });
    expect(await createBrowserSession(account, null)).toBeNull();
  });

  it("changes a password and ends its sessions together, or neither", async () => {
    const account = await pairingAdmin();
    await prisma().$executeRawUnsafe(`CREATE FUNCTION refuse_revoke() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`);
    await prisma().$executeRawUnsafe(`CREATE TRIGGER refuse_revoke BEFORE UPDATE OF "revokedAt" ON "Session" FOR EACH ROW EXECUTE FUNCTION refuse_revoke()`);
    try {
      await expect(setAccountPassword(account.id, "another-password-2")).rejects.toThrow();
    } finally {
      await prisma().$executeRawUnsafe(`DROP FUNCTION refuse_revoke() CASCADE`);
    }
    expect((await prisma().account.findUniqueOrThrow({ where: { id: account.id } })).passwordHash).toBe(account.passwordHash);
  });

  it("checks no more passwords than the limit when sign-ins arrive together", async () => {
    const answers = await Promise.all(Array.from({ length: LOGIN_MAX_FAILURES * 3 }, () => signIn("wrong-password-1")));
    const statuses = answers.map((answer) => answer.status);
    expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(LOGIN_MAX_FAILURES);
    expect(statuses.every((status) => status === 401 || status === 429)).toBe(true);
    // A refused attempt leaves no record, so it can't hold the limit up by itself.
    expect(await prisma().loginAttempt.count({ where: { success: false } })).toBeLessThanOrEqual(LOGIN_MAX_FAILURES);
  });

  it("sets up no Watch or Siri for a phone revoked after its request was signed in", async () => {
    const phone = await pairedPhone();
    const host = companionHost(phone.session);
    await revokeDevice(phone.id);
    await expect(claimCompanion(host, WATCH, null)).rejects.toMatchObject({ status: 403, code: "paired_phone_required" });
    expect(await prisma().pairedDevice.count({ where: { clientType: "app-watch" } })).toBe(0);
  });

  it("sets up no Watch for an adult who stopped being an administrator meanwhile", async () => {
    const phone = await pairedPhone();
    const host = companionHost(phone.session);
    const account = await pairingAdmin();
    await prisma().account.update({ where: { id: account.id }, data: { isAdmin: false } });
    await expect(claimCompanion(host, WATCH, null)).rejects.toMatchObject({ status: 403, code: "paired_phone_required" });
  });

  it("makes no invite for a phone revoked after its request was signed in", async () => {
    const phone = await pairedPhone();
    const child = await prisma().group.create({ data: { kind: GroupKind.family, name: "Child" } });
    const endpointId = (await homeRoute()).id;
    await revokeDevice(phone.id);
    const from = { tunnelled: false, origin: "http://192.0.2.10:3000" };
    for (const input of [
      { clientType: "app" as const, displayName: "Phone", endpointId },
      { clientType: "me" as const, displayName: "Phone", endpointId, personId: child.id },
      { clientType: "agent" as const, displayName: "Agent", scope: "agent:full" as const },
    ]) {
      await expect(inviteDevice(phone.session, input, from)).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
    }
    expect(await claimable()).toBe(0);
  });

  it("cancels an invite its phone was making as the phone's record was removed", async () => {
    const phone = await pairedPhone();
    const browser = (await readSessionFromRequest(request("/api/v1/paired/devices", { auth: admin })))!;
    const endpointId = (await homeRoute()).id;
    let removed!: Promise<void>;
    await holding(async (tx) => {
      // The invite's own transaction, stopped just before it commits.
      await tx.$queryRaw`SELECT "id" FROM "PairedDevice" WHERE "id" = ${phone.id} FOR SHARE`;
      await tx.pairing.create({ data: { displayName: "Phone", tokenHash: "hash", endpointId, accountId: phone.session.accountId, createdByAccountId: phone.session.accountId!, parentDeviceId: phone.id, expiresAt: new Date(Date.now() + 60_000) } });
      removed = revokePairedDevice(browser, phone.id, true);
      await waitingOnLocks(1);
    });
    await removed;
    expect(await claimable()).toBe(0);
  });

  it("finishes a child's phone's claim, then signs it out, when its group is deleted meanwhile", async () => {
    const child = await prisma().group.create({ data: { kind: GroupKind.family, name: "Child" } });
    const issued = await issuedInvite(
      await invite(request("/api/v1/paired/invites", { method: "POST", auth: admin, headers: { "content-type": "application/json" }, body: JSON.stringify({ clientType: "me", displayName: "Phone", endpointId: (await homeRoute()).id, personId: child.id }) })),
    );
    let both!: Promise<unknown>;
    let claimed!: Promise<Response>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Pairing" WHERE "id" = ${issued.inviteId} FOR UPDATE`;
      claimed = claimInvite(issued);
      await waitingOnLocks(1);
      both = Promise.all([claimed, deleteGroup(child.id)]);
      both.catch(() => undefined);
      await waitingOnLocks(2);
    });
    await both;
    expect((await claimed).status).toBe(200);
    expect(await prisma().pairedDevice.count({ where: { clientType: "me", revokedAt: null } })).toBe(0);
    expect(await prisma().session.count({ where: { device: { clientType: "me" }, revokedAt: null } })).toBe(0);
  });

  it("finishes a re-paired phone's claim beside its old record's removal", async () => {
    const old = await pairedPhone();
    const browser = (await readSessionFromRequest(request("/api/v1/paired/devices", { auth: admin })))!;
    const issued = await issuedInvite(await invitePhoneRequest(admin, { endpointId: (await homeRoute()).id, replacesDeviceId: old.id }));
    let both!: Promise<unknown>;
    let claimed!: Promise<Response>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Pairing" WHERE "id" = ${issued.inviteId} FOR UPDATE`;
      claimed = claimInvite(issued);
      await waitingOnLocks(1);
      both = Promise.allSettled([claimed, revokePairedDevice(browser, old.id, true)]);
      await waitingOnLocks(2);
    });
    await both;
    expect((await claimed).status).toBe(200);
    expect(await prisma().pairedDevice.count({ where: { clientType: "app" } })).toBe(1);
  });

  it("leaves nothing signed in when an account is deleted while a phone pairs as it", async () => {
    const account = await pairingAdmin();
    const other = await prisma().account.create({ data: { username: "other-admin", displayName: "Other", isAdmin: true, kind: "personal" } });
    const issued = await issuedInvite(await invitePhoneRequest(admin, { endpointId: (await homeRoute()).id, accountId: other.id }));
    let both!: Promise<unknown>;
    let claimed!: Promise<Response>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Pairing" WHERE "id" = ${issued.inviteId} FOR UPDATE`;
      claimed = claimInvite(issued);
      await waitingOnLocks(1);
      both = Promise.all([claimed, deleteAccount(other.id)]);
      both.catch(() => undefined);
      await waitingOnLocks(2);
    });
    await both;
    expect((await claimed).status).toBe(200);
    expect(await prisma().account.count({ where: { id: other.id } })).toBe(0);
    expect(await prisma().pairedDevice.count({ where: { revokedAt: null } })).toBe(0);
    expect(await removeAccountDevices(account.id)).toBe(0);
  });

  it("deletes an account while one of its phones is revoked", async () => {
    const phone = await pairedPhone();
    const account = await pairingAdmin();
    const other = await prisma().account.create({ data: { username: "other-admin", displayName: "Other", isAdmin: true, kind: "personal" } });
    const browser = { ...phone.session, accountId: other.id, deviceId: null, device: null, account: other } as unknown as Parameters<typeof revokePairedDevice>[0];
    let both!: Promise<PromiseSettledResult<unknown>[]>;
    await holding(async (tx) => {
      // The phone's own session: revoking the phone gets to it after the phone, so deleting the account must too.
      await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "deviceId" = ${phone.id} FOR UPDATE`;
      const deleted = deleteAccount(account.id);
      await waitingOnLocks(1);
      both = Promise.allSettled([deleted, revokePairedDevice(browser, phone.id, false)]);
      await waitingOnLocks(2);
    });
    // The phone went with the account, so there is none left to revoke.
    expect(await both).toMatchObject([{ status: "fulfilled" }, { status: "rejected", reason: { status: 404 } }]);
    expect(await prisma().account.count({ where: { id: account.id } })).toBe(0);
    expect(await prisma().pairedDevice.count()).toBe(0);
  });

  it("deletes an account while its phone makes an invite, leaving none to claim", async () => {
    const phone = await pairedPhone();
    const account = await pairingAdmin();
    const endpointId = (await homeRoute()).id;
    let both!: Promise<PromiseSettledResult<unknown>[]>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PairedDevice" WHERE "id" = ${phone.id} FOR UPDATE`;
      const made = inviteDevice(phone.session, { clientType: "app", displayName: "Phone", endpointId }, { tunnelled: false, origin: "http://192.0.2.10:3000" });
      made.catch(() => undefined);
      await waitingOnLocks(1);
      both = Promise.allSettled([made, deleteAccount(account.id)]);
      await waitingOnLocks(2);
    });
    expect((await both).map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await claimable()).toBe(0);
    // Once it is gone, a request still in hand makes nothing either.
    await expect(inviteDevice(phone.session, { clientType: "agent", displayName: "Agent", scope: "agent:full" }, { tunnelled: false, origin: "http://192.0.2.10:3000" })).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
  });

  it("makes an invite and a Watch while an import holds the household and goes on to the account", async () => {
    const phone = await pairedPhone();
    const account = await pairingAdmin();
    const endpointId = (await homeRoute()).id;
    let made!: Promise<unknown>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = 'default' FOR UPDATE`;
      made = Promise.all([
        inviteDevice(phone.session, { clientType: "app", displayName: "Phone", endpointId }, { tunnelled: false, origin: "http://192.0.2.10:3000" }),
        claimCompanion(companionHost(phone.session), WATCH, null),
      ]);
      made.catch(() => undefined);
      await waitingOnLocks(2);
      await tx.account.update({ where: { id: account.id }, data: { displayName: "Imported" } });
    });
    await made;
    expect(await claimable()).toBe(1);
    expect(await prisma().pairedDevice.count({ where: { clientType: "app-watch", revokedAt: null } })).toBe(1);
  });

  it("makes no invite for an adult removed since the request was signed in", async () => {
    const browser = (await readSessionFromRequest(request("/api/v1/paired/devices", { auth: admin })))!;
    const child = await prisma().group.create({ data: { kind: GroupKind.family, name: "Child" } });
    const endpointId = (await homeRoute()).id;
    await deleteAccount((await pairingAdmin()).id);
    await expect(inviteDevice(browser, { clientType: "me", displayName: "Phone", endpointId, personId: child.id }, { tunnelled: false, origin: "http://192.0.2.10:3000" })).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
    expect(await claimable()).toBe(0);
  });

  it("gives a household one identity when two first requests make it together", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { instanceId: null, instancePublicKey: null, instancePrivateKeyCiphertext: null, instancePrivateKeyIv: null, instancePrivateKeyAuthTag: null } });
    let made!: Promise<Awaited<ReturnType<typeof ensureConnectionIdentity>>[]>;
    await holding(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = 'default' FOR UPDATE`;
      made = Promise.all([ensureConnectionIdentity(), ensureConnectionIdentity()]);
      await waitingOnLocks(2);
    });
    const [first, second] = await made;
    expect(first!.instancePublicKey).toBeTruthy();
    expect(second!.instancePublicKey).toBe(first!.instancePublicKey);
    expect(second!.instanceId).toBe(first!.instanceId);
  });
});
