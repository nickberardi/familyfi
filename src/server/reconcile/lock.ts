/** The lock that lets one sync pass, or one save that changes the gateway, run at a time. */
import { say } from "@/i18n/message";
import { randomToken } from "../crypto";
import { prisma } from "../db";
import { MessageError } from "../message-error";
import { unrefTimer } from "../unref-timer";

// The lock outlives a stalled process by this much, and a running pass renews it well before then:
// one pass of many gateway writes, each allowed 15 seconds, can last minutes.
let lockMs = 25_000;
let lockRenewMs = 8_000;

export function setReconcileLockForTests(timing?: { lockMs: number; renewMs: number }) {
  lockMs = timing?.lockMs ?? 25_000;
  lockRenewMs = timing?.renewMs ?? 8_000;
}

export async function acquireLock(owner: string): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + lockMs);
  const existing = await prisma().reconciliationLock.findUnique({ where: { id: "global" } });
  if (!existing) {
    try {
      await prisma().reconciliationLock.create({ data: { id: "global", owner, expiresAt } });
      return true;
    } catch {
      return false;
    }
  }
  if (existing.owner !== owner && existing.expiresAt > now) return false;
  const updated = await prisma().reconciliationLock.updateMany({
    where: { id: "global", OR: [{ owner }, { expiresAt: { lte: now } }] },
    data: { owner, expiresAt },
  });
  return updated.count === 1;
}

/**
 * Extends the lock this owner still holds. Never takes one that lapsed: another pass may have
 * taken and released it meanwhile, and that pass's writes overlapped this one's.
 */
async function renewLock(owner: string): Promise<boolean> {
  const now = new Date();
  const renewed = await prisma().reconciliationLock.updateMany({
    where: { id: "global", owner, expiresAt: { gt: now } },
    data: { expiresAt: new Date(now.getTime() + lockMs) },
  });
  return renewed.count === 1;
}

async function releaseLock(owner: string) {
  await prisma().reconciliationLock.updateMany({
    where: { id: "global", owner },
    data: { expiresAt: new Date(0) },
  });
}

/** Another owner took the lock while this pass ran: it stops before its next gateway write. */
export class LockLostError extends MessageError {}

/**
 * Keeps a lock just taken for as long as its work runs, however long the gateway takes. A renewal
 * that fails to reach the database is retried on the next beat; one that finds the lock no longer
 * this owner's marks it lost. `release` stops renewing and lets the lock go.
 */
export function holdLock(owner: string) {
  let lost = false;
  let renewing: Promise<void> | null = null;
  const renewal = setInterval(() => {
    // One renewal at a time, so the one awaited on release is the only one left to land.
    if (renewing) return;
    renewing = renewLock(owner)
      .then((held) => {
        if (!held) lost = true;
      })
      .catch((error) => console.warn("Reconcile lock renewal failed:", error))
      .finally(() => {
        renewing = null;
      });
  }, lockRenewMs);
  unrefTimer(renewal);
  return {
    lost: () => lost,
    async release() {
      clearInterval(renewal);
      // A renewal still in flight would otherwise take the lock back after it is released.
      await renewing;
      await releaseLock(owner);
    },
  };
}

/**
 * Runs `work` holding the reconcile lock, so no pass writes to the gateway or its policy records
 * meanwhile. Waits up to `waitMs` for a running pass to finish, then gives up with `busy`.
 * `stillHeld` throws once the lock has lapsed, so the work stops before its next write.
 */
export async function withReconcileLock<T>(
  work: (stillHeld: () => void) => Promise<T>,
  options: { waitMs?: number; busy: () => Error },
): Promise<T> {
  const owner = `save:${randomToken(9)}`;
  const deadline = Date.now() + (options.waitMs ?? 60_000);
  while (!(await acquireLock(owner))) {
    if (Date.now() >= deadline) throw options.busy();
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const lock = holdLock(owner);
  try {
    return await work(() => {
      if (lock.lost()) throw new LockLostError(say("errors.syncTookOver"));
    });
  } finally {
    await lock.release();
  }
}
