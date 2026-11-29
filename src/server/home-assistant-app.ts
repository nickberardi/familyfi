import fs from "node:fs/promises";
import path from "node:path";
import { AccountKind } from "@prisma/client";
import { prisma } from "./db";
import { cancelInvite, inviteAgent } from "./pairing";
import { unrefTimer } from "./unref-timer";

/**
 * FamilyFi as a Home Assistant app (`home-assistant/familyfi`). The app sets
 * `FAMILYFI_HOME_ASSISTANT_APP=1`, and the Supervisor gives every app its `SUPERVISOR_TOKEN`.
 *
 * Home Assistant administers the app's container and its data, so the app pairs Home Assistant
 * without a code: once a personal administrator exists, it makes an agent invite for the first one
 * (an agent acts as an administrator, and none acts as the recovery account) and announces it
 * through Supervisor discovery, which Home Assistant shows as "FamilyFi discovered" and pairs on one
 * confirmation. Invites last fifteen minutes, so the announcement is renewed until one is claimed;
 * the integration reads the current one when the person confirms. Once Home Assistant's device is
 * revoked (the integration removed), the next pass announces again.
 */
const SUPERVISOR = "http://supervisor";
const STATE_FILE = "/var/lib/familyfi/data/home-assistant.json";
const EVERY_MS = 5 * 60_000;
/** An invite with less than this left is replaced, so a person confirming never meets an expired code. */
const RENEW_BEFORE_MS = 6 * 60_000;
export const DISCOVERY_SERVICE = "familyfi";
const HOME_ASSISTANT = "Home Assistant";

type State = { inviteId?: string; discoveryId?: string };

export function runsAsHomeAssistantApp(env: Record<string, string | undefined> = process.env): boolean {
  return env.FAMILYFI_HOME_ASSISTANT_APP === "1" && Boolean(env.SUPERVISOR_TOKEN);
}

async function supervisor<T>(method: string, route: string, body?: unknown): Promise<T> {
  const response = await fetch(`${SUPERVISOR}${route}`, {
    method,
    headers: { authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Supervisor ${method} ${route} answered ${response.status}`);
  const answer = (await response.json().catch(() => ({}))) as { data?: T };
  return answer.data as T;
}

async function readState(file: string): Promise<State> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as State;
  } catch {
    return {};
  }
}

async function writeState(file: string, state: State) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(state), { mode: 0o600 });
}

/**
 * Whether the last announcement still stands: Home Assistant is signed in, or the invite has time
 * left. Signed in means a Home Assistant device (an `agent:full` agent named "Home Assistant", as
 * this app and Connect an agent's Home Assistant choice name it), paired from this announcement or
 * from a pasted code, is not revoked and holds a sign-in it can renew. Restoring an older Home
 * Assistant backup replays a used refresh token, which ends the sign-in; the next pass then
 * announces a code its reauthentication takes with one click.
 */
async function stillStands(state: State, now: Date): Promise<boolean> {
  const signedIn = await prisma().session.count({
    where: {
      revokedAt: null,
      refreshExpiresAt: { gt: now },
      device: { revokedAt: null, clientType: "agent", scope: "agent:full", displayName: HOME_ASSISTANT },
    },
  });
  if (signedIn > 0) return true;
  if (!state.inviteId) return false;
  const invite = await prisma().pairing.findUnique({ where: { id: state.inviteId }, select: { claimedAt: true, expiresAt: true } });
  if (!invite || invite.claimedAt) return false;
  return invite.expiresAt.getTime() - now.getTime() > RENEW_BEFORE_MS;
}

/** The administrator Home Assistant acts as: the first personal administrator. */
function firstAdministrator() {
  return prisma().account.findFirst({ where: { kind: AccountKind.personal, isAdmin: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
}

/** One pass: announce a fresh invite unless Home Assistant is paired or the current one has time left. */
export async function announceToHomeAssistant(options: { now?: Date; stateFile?: string; port?: number } = {}): Promise<"paired-or-waiting" | "no-administrator" | "announced"> {
  const now = options.now ?? new Date();
  const file = options.stateFile ?? STATE_FILE;
  const state = await readState(file);
  if (await stillStands(state, now)) return "paired-or-waiting";
  const administrator = await firstAdministrator();
  if (!administrator) return "no-administrator";
  // The app's address on Home Assistant's own network, which Home Assistant reaches it at.
  const { hostname } = await supervisor<{ hostname: string }>("GET", "/addons/self/info");
  const port = options.port ?? Number(process.env.PORT ?? 7001);
  const { invite, code } = await inviteAgent({ url: `http://${hostname}:${port}`, displayName: HOME_ASSISTANT, scope: "agent:full", createdByAccountId: administrator.id });
  let uuid: string;
  try {
    ({ uuid } = await supervisor<{ uuid: string }>("POST", "/discovery", { service: DISCOVERY_SERVICE, config: { host: hostname, port, code } }));
  } catch (error) {
    // Nothing announced it: never leave a second invite behind.
    await cancelInvite(invite.id);
    throw error;
  }
  if (state.inviteId) await cancelInvite(state.inviteId);
  if (state.discoveryId) await supervisor("DELETE", `/discovery/${state.discoveryId}`).catch(() => undefined);
  await writeState(file, { inviteId: invite.id, discoveryId: uuid });
  return "announced";
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startHomeAssistantDiscovery(): void {
  if (timer || !runsAsHomeAssistantApp()) return;
  const pass = () => announceToHomeAssistant().catch((error) => console.error("FamilyFi could not announce itself to Home Assistant:", error));
  void pass();
  timer = setInterval(pass, EVERY_MS);
  unrefTimer(timer);
}
