import { ENGLISH } from "@/i18n/english";
import { messageText } from "@/i18n/message";
import { ACCESS_TOKEN_TTL_MS, ASSISTANT_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import { APP_VERSION } from "@/lib/version";
import { CLOUDFLARE_ACCESS_INSTRUCTIONS, createServer, createTools, FamilyFiError } from "../../mcp/familyfi-mcp.mjs";
import { CLOUDFLARE_ACCESS_JWT_HEADER, type CloudflareAccessIdentity, verifyCloudflareAccessJwt } from "./cloudflare-access-jwt";
import { refreshSession } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import { prisma } from "./db";
import { isUniqueViolation, revokeDevice } from "./connection";
import { jsonError } from "./http";
import { answerMessage, callAsAgent, publicOrigin, readMessage, remoteAgentCode } from "./mcp-remote";
import { claimInviteFrom } from "./pairing";
import { publishedAssistant } from "./tunnel/remote-access";
import { noteAssistantReached } from "./assistant-access";

/**
 * The MCP address at the assistant address Remote access for AI assistants sets up with Cloudflare
 * Access (Pair Agent, src/server/assistant-access.ts): a hostname on the household's own Cloudflare
 * Tunnel, behind its own Cloudflare Access application with Managed OAuth. Cloudflare signs a cloud
 * assistant in there and forwards each call with a JWT; FamilyFi's own OAuth never runs, and the phone
 * gateway lets nothing but `POST /api/v1/mcp` through to it (src/server/tunnel/phone-gateway.ts).
 *
 * The JWT is the whole sign-in. `Authorization` is ignored, since it is Cloudflare's to use, and this
 * address never answers 401: that would send the assistant back into an OAuth sign-in Cloudflare
 * already did. A missing or bad JWT is 403 `cloudflare_access_invalid`.
 *
 * Each Cloudflare identity (the team and the token's `sub`) is linked once, through the `connect`
 * tool, to the rules-only or read-only agent a Connect an agent code pairs; FamilyFi keeps that
 * agent's refresh token, encrypted, and every tool then calls the API as that agent, through the
 * same guards as any call from outside. Revoking the agent, or `disconnect`, deletes the link.
 */

/** Whether the phone gateway let this request in at the assistant address behind Cloudflare Access. */
export function atAssistantAddress(request: Request): boolean {
  return request.headers.get(TUNNEL_HEADER) === "tunnel" && request.headers.get(ASSISTANT_HEADER) === "1";
}

/** Renew a held bearer this long before it ends, so a tool call never meets an expired one. */
const RENEW_MARGIN_MS = 5 * 60_000;

/** Bearers in memory only, by agent: the refresh token is what is stored. */
const bearers = new Map<string, { token: string; until: number }>();
/** One renewal at a time per identity, so two calls at once never present the same refresh token. */
const renewals = new Map<string, Promise<unknown>>();

/**
 * A rotated refresh token whose save failed, by agent: the stored one is already spent, so this one is
 * used, and saved again, until a save succeeds.
 */
const unsaved = new Map<string, string>();

/** For tests: forget held bearers, as after a restart; `keepUnsaved` keeps unsaved refresh tokens, as within one run. */
export function forgetCloudflareAccessBearersForTests(options: { keepUnsaved?: boolean } = {}) {
  bearers.clear();
  renewals.clear();
  if (!options.keepUnsaved) unsaved.clear();
}

function denied(request: Request, message: string) {
  return jsonError(request, 403, "cloudflare_access_invalid", message);
}

function serialised<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = renewals.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.catch(() => undefined);
  renewals.set(key, settled);
  void settled.then(() => {
    if (renewals.get(key) === settled) renewals.delete(key);
  });
  return next;
}

function sealRefresh(refreshToken: string) {
  const secret = encryptSecret(refreshToken);
  return { refreshTokenCiphertext: new Uint8Array(secret.ciphertext), refreshTokenIv: new Uint8Array(secret.iv), refreshTokenAuthTag: new Uint8Array(secret.authTag) };
}

type Link = { deviceId: string; refreshTokenCiphertext: Uint8Array; refreshTokenIv: Uint8Array; refreshTokenAuthTag: Uint8Array };

function openRefresh(link: Link): string | null {
  try {
    return decryptSecret({ ciphertext: Buffer.from(link.refreshTokenCiphertext), iv: Buffer.from(link.refreshTokenIv), authTag: Buffer.from(link.refreshTokenAuthTag) });
  } catch {
    return null;
  }
}

function key(identity: CloudflareAccessIdentity) {
  return { teamDomain_subject: { teamDomain: identity.teamDomain, subject: identity.subject } };
}

const ENDED = "FamilyFi ended this connection. Ask the person for a new pairing code from Connect an agent, with Rules only or Read only, then call connect.";

/**
 * The refusal for a sign-in that has ended, told apart by its type: a `code` would be written before
 * the message in what the assistant reads.
 */
class ConnectionEnded extends FamilyFiError {}

/** Stores an agent's newest refresh token; on failure it stays in `unsaved` for the next call to save. */
async function saveRefresh(identity: CloudflareAccessIdentity, deviceId: string, refreshToken: string) {
  try {
    await prisma().cloudflareAccessIdentity.update({ where: key(identity), data: sealRefresh(refreshToken) });
    if (unsaved.get(deviceId) === refreshToken) unsaved.delete(deviceId);
  } catch {
    // Kept in memory; the next call tries again.
  }
}

/** Forgets an identity's link, and its bearer, once its agent can no longer sign in. */
async function unlink(identity: CloudflareAccessIdentity, deviceId: string) {
  bearers.delete(deviceId);
  unsaved.delete(deviceId);
  await prisma().cloudflareAccessIdentity.deleteMany({ where: { teamDomain: identity.teamDomain, subject: identity.subject, deviceId } });
}

/**
 * The linked agent's bearer: the one held, or a new one from its refresh token, whose replacement is
 * stored before the new bearer is used. Null when the agent's sign-in has ended, which unlinks it.
 */
function bearerFor(identity: CloudflareAccessIdentity, deviceId: string, renew = false): Promise<string | null> {
  return serialised(`${identity.teamDomain} ${identity.subject}`, async () => {
    const now = Date.now();
    // Bearers that have ended, such as those of agents revoked elsewhere, are of no use to anyone.
    for (const [id, bearer] of bearers) if (bearer.until <= now) bearers.delete(id);
    const held = bearers.get(deviceId);
    if (held && !renew && held.until - now > RENEW_MARGIN_MS) {
      // A refresh token whose save failed is saved again on the next call, not only at the next renewal.
      const pending = unsaved.get(deviceId);
      if (pending) await saveRefresh(identity, deviceId, pending);
      return held.token;
    }
    const link = await prisma().cloudflareAccessIdentity.findUnique({ where: key(identity) });
    if (!link || link.deviceId !== deviceId) return null;
    const refresh = unsaved.get(deviceId) ?? openRefresh(link);
    const result = refresh ? await refreshSession(refresh, { tunnelled: true }) : null;
    if (!result?.ok) {
      await unlink(identity, deviceId);
      return null;
    }
    // The old refresh token is spent now: if saving its replacement fails, keep that in memory rather than lose the sign-in.
    unsaved.set(deviceId, result.refreshToken);
    await saveRefresh(identity, deviceId, result.refreshToken);
    bearers.set(deviceId, { token: result.token, until: result.session.expiresAt.getTime() });
    return result.token;
  });
}

/**
 * One MCP message at the assistant address. Every refusal is 403; see the module comment.
 */
export async function serveCloudflareAccessMcp(request: Request) {
  const assistant = await publishedAssistant();
  if (!assistant) return denied(request, "This address is not set up for assistants. On Pair Agent, choose Cloudflare Access under Remote access for AI assistants.");
  const verified = await verifyCloudflareAccessJwt(request.headers.get(CLOUDFLARE_ACCESS_JWT_HEADER), assistant);
  if (!verified.ok) return denied(request, verified.reason);
  void noteAssistantReached().catch(() => undefined);
  const identity = verified.identity;

  const message = await readMessage(request);
  if (message instanceof Response) return message;

  const origin = publicOrigin(request);
  const found = await prisma().cloudflareAccessIdentity.findUnique({ where: key(identity), select: { device: { select: { id: true, displayName: true, scope: true, revokedAt: true } } } });
  let device = found?.device && !found.device.revokedAt ? found.device : null;
  if (found && !device) await unlink(identity, found.device.id);

  const connection = {
    describe: async () => (device ? { url: origin, deviceId: device.id, deviceName: device.displayName, scope: device.scope } : null),

    async request(method: string, path: string, json?: unknown) {
      const linked = device;
      if (!linked) throw new FamilyFiError("Not connected to FamilyFi yet. Ask the person for a pairing code from Connect an agent, with Rules only or Read only, then call connect.");
      for (let attempt = 0; ; attempt += 1) {
        const bearer = await bearerFor(identity, linked.id, attempt > 0);
        if (!bearer) {
          device = null;
          throw new ConnectionEnded(ENDED);
        }
        try {
          return await callAsAgent(`Bearer ${bearer}`, true, method, path, json);
        } catch (error) {
          // A bearer ended early (a password change, say): renew once, and if that fails the sign-in has ended.
          if (attempt === 0 && error instanceof FamilyFiError && error.status === 401) continue;
          throw error;
        }
      }
    },

    async connect(pairingCode: string) {
      if (device) throw new FamilyFiError("Already connected to FamilyFi. Call disconnect first to connect with another code.");
      const code = await remoteAgentCode(pairingCode);
      if (!code.ok) throw new FamilyFiError(code.message);
      const claimed = await claimInviteFrom({ id: code.inviteId, token: code.token, displayName: code.name, userAgent: request.headers.get("user-agent"), tunnelled: true });
      if (!claimed.ok) throw new FamilyFiError(messageText(claimed.message, ENGLISH), { status: claimed.status, code: claimed.code });
      const joined = claimed.claim.device;
      try {
        await prisma().cloudflareAccessIdentity.create({ data: { teamDomain: identity.teamDomain, subject: identity.subject, deviceId: joined.id, ...sealRefresh(claimed.claim.refreshToken) } });
      } catch (error) {
        // Another call for the same identity connected first: this agent is not needed.
        await revokeDevice(joined.id);
        if (isUniqueViolation(error)) throw new FamilyFiError("Already connected to FamilyFi. Call disconnect first to connect with another code.");
        throw error;
      }
      bearers.set(joined.id, { token: claimed.claim.token, until: Date.now() + ACCESS_TOKEN_TTL_MS });
      device = { id: joined.id, displayName: joined.displayName, scope: joined.scope, revokedAt: null };
      return { url: origin, deviceId: joined.id, deviceName: joined.displayName, scope: joined.scope, next: "Connected. List the tools again if yours are out of date, then call household." };
    },

    async disconnect() {
      const linked = device;
      if (!linked) return false;
      try {
        await this.request("DELETE", `/api/v1/paired/devices/${encodeURIComponent(linked.id)}`);
      } catch (error) {
        // Already ended on the server: only the link is left to forget.
        if (!(error instanceof ConnectionEnded || (error instanceof FamilyFiError && error.status === 404))) throw error;
      }
      // Revoking deleted the link already (src/server/connection.ts); this covers a sign-in that had ended.
      await unlink(identity, linked.id);
      device = null;
      return true;
    },
  };

  const all = createTools(connection, { remote: "cloudflare-access", settleMs: 5_000 });
  // Until it connects, an assistant is shown every tool it could use from here, since a JSON answer
  // cannot tell it the list changed; each says to connect first. Once connected, connect is gone.
  const tools = device ? all.filter((tool) => tool.name !== "connect") : all.filter((tool) => tool.name !== "disconnect" && tool.write !== "full").map((tool) => ({ ...tool, connected: false }));
  const server = createServer({ connection, tools, version: APP_VERSION, instructions: CLOUDFLARE_ACCESS_INSTRUCTIONS });
  return answerMessage(server, message);
}
