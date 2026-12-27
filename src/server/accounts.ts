import { AccountKind, FamilyRole, GroupKind } from "@prisma/client";
import { say } from "@/i18n/message";
import { RECOVERY_USERNAME } from "@/lib/constants";
import { hashPassword, revokeAccountSessions } from "./auth";
import { enqueueChange } from "./changes";
import { removeAccountDevices } from "./connection";
import { prisma } from "./db";
import { ApiError } from "./http";
import { MessageError, errorText } from "./message-error";

export function publicAccount(account: {
  id: string;
  username: string;
  displayName: string;
  kind: AccountKind;
  isAdmin: boolean;
  groupId: string | null;
}) {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    kind: account.kind === AccountKind.recovery ? "recovery" : "personal",
    isAdmin: account.isAdmin,
    groupId: account.groupId,
    recovery: account.kind === AccountKind.recovery,
  };
}

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function assertPersonalUsername(username: string) {
  if (!username || username.length < 2) {
    throw new MessageError(say("errors.usernameTooShort"));
  }
  if (!/^[a-z0-9._-]+$/.test(username)) {
    throw new MessageError(say("errors.usernameCharacters"));
  }
  if (username === RECOVERY_USERNAME) {
    throw new MessageError(say("errors.usernameReserved"));
  }
}

export function assertAdultFamilyGroup(group: { kind: GroupKind; familyRole: FamilyRole | null } | null) {
  if (!group) throw new MessageError(say("errors.accountNeedsFamilyGroup"));
  if (group.kind !== GroupKind.family || group.familyRole !== FamilyRole.adult) {
    throw new MessageError(say("errors.accountAdultsOnly"));
  }
}

function accountNotFound() {
  return new ApiError(404, "not_found", say("errors.accountNotFound"));
}

/** Refuses a group no account can belong to. */
function requireAdultFamilyGroup(group: Parameters<typeof assertAdultFamilyGroup>[0]) {
  try {
    assertAdultFamilyGroup(group);
  } catch (error) {
    throw new ApiError(400, "invalid_group", errorText(error));
  }
}

export async function listAccounts() {
  const accounts = await prisma().account.findMany({ orderBy: { createdAt: "asc" } });
  return accounts.map(publicAccount);
}

export async function getAccount(id: string) {
  const account = await prisma().account.findUnique({ where: { id } });
  if (!account) throw accountNotFound();
  return publicAccount(account);
}

export async function createAccount(input: { username: string; displayName: string; password: string; groupId: string; isAdmin?: boolean }) {
  const username = normalizeUsername(input.username);
  try {
    assertPersonalUsername(username);
  } catch (error) {
    throw new ApiError(400, "invalid_username", errorText(error));
  }
  requireAdultFamilyGroup(await prisma().group.findUnique({ where: { id: input.groupId } }));
  const existing = await prisma().account.findUnique({ where: { username } });
  if (existing) throw new ApiError(409, "username_taken", say("errors.usernameTaken"));
  const account = await prisma().account.create({
    data: {
      username,
      displayName: input.displayName,
      kind: AccountKind.personal,
      isAdmin: input.isAdmin ?? true,
      groupId: input.groupId,
      passwordHash: await hashPassword(input.password),
    },
  });
  const change = await enqueueChange("account");
  return { account: publicAccount(account), change };
}

export async function updateAccount(id: string, input: { displayName?: string; groupId?: string; isAdmin?: boolean }) {
  const existing = await prisma().account.findUnique({ where: { id } });
  if (!existing) throw accountNotFound();
  if (existing.kind === AccountKind.recovery) {
    throw new ApiError(409, "recovery_account", say("errors.recoveryNotEdited"));
  }
  if (input.groupId) {
    requireAdultFamilyGroup(await prisma().group.findUnique({ where: { id: input.groupId } }));
  }
  // Only administrators use FamilyFi: losing it signs them out and unpairs and removes their devices, in one step.
  const demoted = existing.isAdmin && input.isAdmin === false;
  const account = await prisma().$transaction(async (db) => {
    const updated = await db.account.update({
      where: { id },
      data: { displayName: input.displayName, groupId: input.groupId, isAdmin: input.isAdmin },
    });
    if (demoted) {
      await removeAccountDevices(id, db as never);
      // Nor do they sign in: their browser sessions end too.
      await db.session.updateMany({ where: { accountId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    return updated;
  });
  const change = await enqueueChange("account");
  return { account: publicAccount(account), change };
}

export async function deleteAccount(id: string) {
  const existing = await prisma().account.findUnique({ where: { id } });
  if (!existing) throw accountNotFound();
  if (existing.kind === AccountKind.recovery) {
    throw new ApiError(409, "recovery_account", say("errors.recoveryNotRemoved"));
  }
  await prisma().$transaction(async (db) => {
    // Held first, so a sign-in or a pairing in flight is either finished, and goes with the rest, or finds no account.
    await db.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${id} FOR UPDATE`; // not shown: a database query
    // Their phones, and everything those paired, go before the account, and invites they made are cancelled: the
    // account's delete would only cascade the phones, leaving what they paired and their codes behind. Before
    // its sessions too, as revoking one of the phones takes them.
    await removeAccountDevices(id, db as never);
    await revokeAccountSessions(id, db as never);
    await db.account.deleteMany({ where: { id } });
  });
  return { change: await enqueueChange("account") };
}

/** A new password ends every session the account has. */
export async function setAccountPassword(id: string, password: string) {
  const existing = await prisma().account.findUnique({ where: { id } });
  if (!existing) throw accountNotFound();
  if (existing.kind === AccountKind.recovery) {
    throw new ApiError(409, "recovery_account", say("errors.recoveryPassword"));
  }
  const passwordHash = await hashPassword(password);
  // In one step, so the old password's sessions never outlive it.
  const account = await prisma().$transaction(async (db) => {
    const updated = await db.account.update({ where: { id }, data: { passwordHash } });
    await revokeAccountSessions(id, db as never);
    return updated;
  });
  const change = await enqueueChange("account");
  return { account: publicAccount(account), change };
}
