import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";

/** Serialize short upstream writes across processes. Never hold this during DNS I/O. */
export function withUpstreamLock<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = ${currentHouseholdId()} FOR UPDATE`; // not shown: a database query
    return work(tx);
  });
}
