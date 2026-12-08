/**
 * How FamilyFi orders writes to a plugin's service (the standard: every write to a device's
 * policies opens a gap of about 5 to 7 seconds, so writes to one object within about five seconds
 * are batched (a lift is not held for its batch window); writes are queued within the plugin's declared `writes.perMinute`; lifts go first).
 * Pure: it says when each write is sent, and the caller sends it.
 */

/** Writes to one object asked for within this long of the first are sent as one. */
export const BATCH_MS = 5_000;

export type PendingWrite<T> = { objectKey: string; lift: boolean; requestedAt: Date; payload: T };

/** One write to send: the last payload asked for that object in its batch. */
export type QueuedWrite<T> = { objectKey: string; lift: boolean; sendAt: Date; payload: T; merged: number };

export function queueWrites<T>(pending: readonly PendingWrite<T>[], perMinute: number, now: Date): QueuedWrite<T>[] {
  if (!(perMinute >= 1)) throw new Error("A plugin must allow at least one write a minute.");
  const batches: QueuedWrite<T>[] = [];
  const open = new Map<string, { batch: QueuedWrite<T>; firstAt: number }>();
  for (const write of [...pending].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime())) {
    const at = write.requestedAt.getTime();
    const current = open.get(write.objectKey);
    if (current && at - current.firstAt < BATCH_MS) {
      current.batch.payload = write.payload;
      current.batch.lift ||= write.lift;
      current.batch.merged += 1;
      continue;
    }
    const batch: QueuedWrite<T> = { objectKey: write.objectKey, lift: write.lift, sendAt: new Date(Math.max(write.lift ? at : at + BATCH_MS, now.getTime())), payload: write.payload, merged: 1 };
    open.set(write.objectKey, { batch, firstAt: at });
    batches.push(batch);
  }
  // Lifts first, then in the order they were asked for; then no more than `perMinute` in any minute.
  const ordered = batches
    .map((batch, index) => ({ batch, index }))
    .sort((a, b) => Number(b.batch.lift) - Number(a.batch.lift) || a.batch.sendAt.getTime() - b.batch.sendAt.getTime() || a.index - b.index)
    .map(({ batch }) => batch);
  const sent: number[] = [];
  for (const batch of ordered) {
    let at = Math.max(batch.sendAt.getTime(), sent.at(-1) ?? 0);
    const windowStart = sent.length >= perMinute ? sent[sent.length - perMinute]! : null;
    if (windowStart !== null) at = Math.max(at, windowStart + 60_000);
    batch.sendAt = new Date(at);
    sent.push(at);
  }
  return ordered;
}
