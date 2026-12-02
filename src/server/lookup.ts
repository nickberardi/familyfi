import { createHash, sign } from "node:crypto";
import { householdSigningKey, signedEndpointManifest, ensureConnectionIdentity } from "./connection";
import { prisma } from "./db";
import { demoModeEnabled } from "./env";
import { currentHouseholdId } from "./household-context";
import { lookupBaseUrl, lookupPath } from "./lookup-address";
import { unrefTimer } from "./unref-timer";

/**
 * Publishes the household's signed routes to the lookup service (`tunnel.getfamilyfi.com`), where a
 * paired phone finds them when every route it holds has stopped answering: a quick tunnel's new
 * address after a restart, or a new domain. The service is a mailbox, never in the path between a
 * phone and home. It keeps one copy per lookup id, bound to the first key that publishes there, and
 * phones trust a copy only when this household's key signed it and it is newer than what they hold.
 *
 * What leaves home: the lookup id, the household's public key and instance id, and the routes Remote
 * access publishes (the copy leaves out home-network routes and Access tokens), signed. Woken when the
 * published route changes, retried with backoff, and sent again daily so the service keeps the copy.
 * Never runs in demo mode, nor while the household's switch is off.
 */

const REQUEST_TIMEOUT_MS = 10_000;
const FIRST_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
/** The service forgets a copy nobody refreshes for 90 days; a day keeps it well clear of that. */
export const REPUBLISH_AFTER_MS = 24 * 60 * 60_000;
/** A change waits this long, so the switches that make one publish settle first. */
const SETTLE_MS = 2_000;

export type LookupPublisherOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  baseUrl?: () => string;
};

/** The request headers that prove a request comes from the key the lookup id is bound to. */
export function signedLookupRequest(method: "PUT" | "DELETE", path: string, body: string, key: Parameters<typeof sign>[2], at: Date) {
  const timestamp = at.toISOString();
  const bodyHash = createHash("sha256").update(body).digest("base64url");
  const signature = sign(null, Buffer.from(`${method}\n${path}\n${timestamp}\n${bodyHash}`), key).toString("base64url");
  return { "x-familyfi-timestamp": timestamp, "x-familyfi-signature": signature };
}

/** What a published copy says, for deciding whether to send it again: its routes and where it goes. */
function digestOf(lookupId: string, endpoints: unknown): string {
  return createHash("sha256").update(JSON.stringify([lookupId, endpoints])).digest("base64url");
}

export function createLookupPublisher(options: LookupPublisherOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const baseUrl = options.baseUrl ?? (() => lookupBaseUrl());
  let sent: { digest: string; at: number } | null = null;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  /** Nothing leaves home until the publisher is started (at boot), so tests never reach the real service. */
  let started = false;

  async function send(method: "PUT" | "DELETE", lookupId: string, body: string) {
    const household = await ensureConnectionIdentity();
    const path = lookupPath(lookupId);
    const response = await fetchImpl(`${baseUrl()}${path}`, {
      method,
      headers: { "content-type": "application/json", ...signedLookupRequest(method, path, body, householdSigningKey(household), now()) },
      body: method === "PUT" ? body : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // A copy that is already gone is as good as deleted.
    if (method === "DELETE" && response.status === 404) return;
    // It already holds a newer copy (another FamilyFi process published, or the clock stepped back):
    // nothing to retry, and the next change or daily publish signs a later sequence.
    if (method === "PUT" && response.status === 409) {
      console.warn("The lookup service already holds a newer copy of this household's routes.");
      return;
    }
    if (!response.ok) throw new Error(`The lookup service answered ${response.status}.`);
  }

  /** Publishes the routes now if they changed or the last copy is a day old. */
  async function publishOnce(): Promise<void> {
    if (demoModeEnabled()) return;
    const household = await ensureConnectionIdentity();
    if (!household.routeLookupEnabled || !household.lookupId) return;
    const manifest = await signedEndpointManifest({ published: true });
    const digest = digestOf(household.lookupId, manifest.endpoints);
    if (sent?.digest === digest && now().getTime() - sent.at < REPUBLISH_AFTER_MS) return;
    const { sequence } = JSON.parse(Buffer.from(manifest.signedPayload, "base64url").toString("utf8")) as { sequence: number };
    const body = JSON.stringify({
      instanceId: manifest.instanceId,
      publicKey: JSON.parse(household.instancePublicKey!),
      sequence,
      manifest: { signedPayload: manifest.signedPayload, signature: manifest.signature },
    });
    await send("PUT", household.lookupId, body);
    sent = { digest, at: now().getTime() };
  }

  function schedule(delay: number) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, delay);
    unrefTimer(timer);
  }

  /** One publish now; a call while one runs runs another after it. On failure, tries again later. */
  async function flush(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await publishOnce();
          failures = 0;
        } catch (error) {
          failures += 1;
          console.error("Could not publish routes to the lookup service:", error instanceof Error ? error.message : error);
          schedule(Math.min(FIRST_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS));
        }
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    flush,
    /** Publishes soon: the published route changed. */
    wake() {
      if (started) schedule(SETTLE_MS);
    },
    /**
     * Takes the copy for `lookupId` down, best effort: a copy left behind holds only routes, and the
     * service forgets it after 90 days.
     */
    async withdraw(lookupId: string) {
      sent = null;
      if (!started || demoModeEnabled()) return;
      // A publish already under way read the household before it was turned off; let its PUT land
      // first, so this DELETE is the last word and the id is not bound again after it.
      await running?.catch(() => undefined);
      try {
        await send("DELETE", lookupId, "");
      } catch (error) {
        console.error("Could not withdraw routes from the lookup service:", error instanceof Error ? error.message : error);
      }
    },
    /** Publishes now, then checks hourly whether the copy needs sending again. */
    start() {
      if (started) return;
      started = true;
      void flush();
      unrefTimer(setInterval(() => void flush(), 60 * 60_000));
    },
  };
}

export type LookupPublisher = ReturnType<typeof createLookupPublisher>;

// Next.js bundles instrumentation (which starts the publisher at boot) and route handlers (which
// wake it when routes change) separately: one publisher per process, or a change waits for the hourly pass.
const processState = globalThis as typeof globalThis & { familyfiLookupPublisher?: LookupPublisher | null };

/** The process's publisher. */
export function lookupPublisher(): LookupPublisher {
  processState.familyfiLookupPublisher ??= createLookupPublisher();
  return processState.familyfiLookupPublisher;
}

export function setLookupPublisherForTests(next: LookupPublisher | null) {
  processState.familyfiLookupPublisher = next;
}

/**
 * Turns finding this home through FamilyFi on or off. Off takes the copy down and forgets the lookup
 * id; on again makes a new one, so a lookup id that got out is retired by turning it off and on.
 */
export async function setRouteLookup(enabled: boolean): Promise<void> {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  if (enabled === household.routeLookupEnabled) return;
  if (!enabled) {
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { routeLookupEnabled: false, lookupId: null } });
    if (household.lookupId) await lookupPublisher().withdraw(household.lookupId);
    return;
  }
  await prisma().household.update({ where: { id: currentHouseholdId() }, data: { routeLookupEnabled: true } });
  await ensureConnectionIdentity();
  lookupPublisher().wake();
}
