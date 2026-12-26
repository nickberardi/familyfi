import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { say, type Message } from "@/i18n/message";
import { env } from "./env";
import { MessageError } from "./message-error";
import { missingClientFields, modelFieldsFromPrismaSchema } from "./prisma-schema";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Sessions run in UTC whatever the server, database or role is set to: the pg adapter sends
 * times without an offset and reads them back as UTC, so another session zone would move them.
 */
export function createPrismaClient(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url, options: "-c TimeZone=UTC" }) }); // not shown: names in the database
}

export class SchemaMismatchError extends MessageError {
  constructor(text: Message) {
    super(text);
    this.name = "SchemaMismatchError";
  }
}

let schemaChecked = false;

export function assertPrismaClientMatchesSchema(
  schema = readSchema(),
  clientFieldNames = householdClientFields(),
): void {
  if (!schema) return;
  const missing = missingClientFields(modelFieldsFromPrismaSchema(schema, "Household"), clientFieldNames); // not shown: names in the database
  if (missing.length) {
    throw new SchemaMismatchError(say("errors.databaseClientMissing", { fields: missing.map((field) => `Household.${field}`).join(", ") })); // not shown: names in the database
  }
}

function readSchema(): string | undefined {
  try {
    return readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
  } catch {
    return undefined;
  }
}

function householdClientFields(): string[] {
  const model = Prisma.dmmf.datamodel.models.find((item) => item.name === "Household"); // not shown: names in the database
  return model?.fields.map((field) => field.name) ?? [];
}

/**
 * One open `withTransaction`: its client while the transaction runs, cleared once it settles, and
 * what waits for its commit. A promise started inside that outlives it finds no client here, and
 * so uses the shared one.
 */
type TransactionScope = { client?: Prisma.TransactionClient; afterCommit: Array<() => unknown> };
const transactionScope = new AsyncLocalStorage<TransactionScope>();

/** The database client: the open `withTransaction`'s while one runs, else the shared one. */
export function prisma(): PrismaClient {
  const tx = transactionScope.getStore()?.client;
  // A transaction client lacks only $connect, $disconnect, $on, $use and $extends, which nothing in a transaction calls.
  if (tx) return tx as PrismaClient;
  return sharedClient();
}

/**
 * Runs `work` in one database transaction: every `prisma()` call inside it, however deep, writes
 * in that transaction, and a throw rolls all of it back. Inside an open one it joins it. What
 * `afterCommit` queued runs once it commits, outside it, so nothing started then holds a closed
 * transaction. No gateway call may run inside: it would hold the transaction open.
 */
export async function withTransaction<T>(work: () => Promise<T>): Promise<T> {
  if (transactionScope.getStore()?.client) return work();
  const scope: TransactionScope = { afterCommit: [] };
  let result: T;
  try {
    result = await transactionScope.run(scope, () =>
      sharedClient().$transaction(async (tx) => {
        scope.client = tx;
        return work();
      }),
    );
  } finally {
    scope.client = undefined;
  }
  await transactionScope.exit(async () => {
    for (const callback of scope.afterCommit) {
      try {
        await callback();
      } catch (error) {
        // The transaction has committed: what follows it never turns that into a failure.
        console.warn("Work after a commit failed:", error instanceof Error ? error.message : error);
      }
    }
  });
  return result;
}

/**
 * Runs `callback` once the open `withTransaction` commits, and never if it rolls back; with none
 * open, now, as part of the caller's work.
 */
export async function afterCommit(callback: () => unknown): Promise<void> {
  const scope = transactionScope.getStore();
  if (scope?.client) scope.afterCommit.push(callback);
  else await callback();
}

function sharedClient(): PrismaClient {
  env();
  if (!schemaChecked) {
    assertPrismaClientMatchesSchema();
    schemaChecked = true;
  }
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createPrismaClient(env().DATABASE_URL);
  }
  return globalForPrisma.prisma;
}

export async function disconnectPrismaForTests() {
  if (globalForPrisma.prisma) {
    await globalForPrisma.prisma.$disconnect();
    globalForPrisma.prisma = undefined;
  }
  schemaChecked = false;
}
