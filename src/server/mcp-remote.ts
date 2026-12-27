import { createHash } from "node:crypto";
import { ENGLISH } from "@/i18n/english";
import { messageText } from "@/i18n/message";
import { ACCESS_TOKEN_TTL_MS, TUNNEL_HEADER } from "@/lib/constants";
import { agentMayUseRemoteAccess } from "@/lib/client-type";
import { APP_VERSION } from "@/lib/version";
import { LIGHT } from "@/ui/palette";
import { REMOTE_INSTRUCTIONS, createServer, createTools, decodePairingCode, FamilyFiError } from "../../mcp/familyfi-mcp.mjs";
import { refreshSession, requestOrigin, requireSession } from "./auth";
import { decryptSecret, encryptSecret, safeEqual, sha256 } from "./crypto";
import { prisma } from "./db";
import { jsonError, readText } from "./http";
import { callOwnApi } from "./loopback";
import { claimInviteFrom } from "./pairing";
import { noteAssistantReached, refuseAssistantOutside } from "./assistant-access";
import { atAssistantAddress, serveCloudflareAccessMcp } from "./mcp-cloudflare-access";

/**
 * FamilyFi's MCP address, for an AI assistant (one in its maker's cloud, which adds remote MCP
 * servers as custom connectors): the tools the MCP server on a computer offers, over MCP's streamable HTTP at `/api/v1/mcp`.
 *
 * Its sign-in is OAuth 2.1 as MCP's authorization spec asks, laid over pairing rather than beside it.
 * The authorize page takes a pairing code from Connect an agent; the token endpoint claims that invite
 * (`claimInviteFrom`, as `POST /paired/invites/{id}/claim` does) and answers the agent's own bearer and
 * rotating refresh token, and a refresh grant is `refreshSession`. So the assistant is a paired agent
 * like any other: listed on Pair Agent, bounded by its scope, revoked there. Only a rules-only or
 * read-only agent may pair this way, since the assistant comes through remote access.
 *
 * Nothing here is stored: a client registers without a record, since the pairing code, not the
 * client, is what grants access, and the authorization code is the claim itself, sealed with the
 * household's encryption key for five minutes.
 */

const CODE_TTL_MS = 5 * 60_000;

/** Where the caller reached FamilyFi: through remote access, the https address it published. */
export function publicOrigin(request: Request): string {
  const origin = requestOrigin(request);
  if (request.headers.get(TUNNEL_HEADER) !== "tunnel") return origin;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return proto === "https" ? origin.replace(/^http:/, "https:") : origin;
}

export function mcpResource(origin: string) {
  return `${origin}/api/v1/mcp`;
}

function issuer(origin: string) {
  return `${origin}/api/v1/oauth`;
}

/** RFC 9728: where an MCP client learns which authorization server signs it in. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResource(origin),
    authorization_servers: [issuer(origin)],
    bearer_methods_supported: ["header"],
    resource_name: "FamilyFi",
  };
}

/** RFC 8414: the authorization server's endpoints. */
export function authorizationServerMetadata(origin: string) {
  const base = issuer(origin);
  return {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  };
}

/** The 401 that starts an MCP client's sign-in (MCP authorization, RFC 9728 section 5.1). */
function unauthorized(origin: string, message: string) {
  return Response.json(
    { error: { code: "unauthenticated", message } },
    { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/v1/mcp"` } },
  );
}

/**
 * RFC 7591 registration without a record. Any client may register: the pairing code the person
 * pastes is what grants access, and the page names where it sends them.
 */
export async function register(request: Request) {
  const body = (await jsonBody(request).catch(() => null)) as { redirect_uris?: unknown; client_name?: unknown } | null;
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter((uri): uri is string => typeof uri === "string") : [];
  if (!uris.length || !uris.every(redirectAllowed)) return oauthError(400, "invalid_redirect_uri", "Give https redirect URIs, or http ones on this computer.");
  return Response.json(
    {
      client_id: `familyfi-${sha256(uris.join(" ")).slice(0, 24)}`,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: uris,
      ...(typeof body?.client_name === "string" ? { client_name: body.client_name } : {}),
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: { "cache-control": "no-store" } },
  );
}

/** An https address, or http on loopback for an app on this computer (RFC 8252). */
function redirectAllowed(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  } catch {
    return false;
  }
}

type AuthorizeRequest = { clientId: string; redirectUri: string; state: string | null; challenge: string };

/** The authorize request's own parameters, or why it cannot be answered by a redirect. */
function readAuthorize(params: URLSearchParams): { ok: true; value: AuthorizeRequest } | { ok: false; message: string } {
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  if (!clientId || !redirectUri || !redirectAllowed(redirectUri)) return { ok: false, message: "This sign-in link is incomplete. Start again from your assistant." };
  if (params.get("response_type") !== "code") return { ok: false, message: "This assistant asked for a kind of sign-in FamilyFi does not offer." };
  const challenge = params.get("code_challenge");
  if (!challenge || params.get("code_challenge_method") !== "S256") return { ok: false, message: "This assistant did not secure its sign-in (PKCE with S256), so FamilyFi cannot answer it." };
  return { ok: true, value: { clientId, redirectUri, state: params.get("state"), challenge } };
}

/**
 * A Connect an agent code pasted by an assistant away from home, checked before it is claimed: an
 * agent's, unused and unexpired, with Rules only or Read only. A phone's code, or one with Full
 * access, is refused here, so it is never claimed through remote access.
 */
export async function remoteAgentCode(raw: string): Promise<{ ok: true; inviteId: string; token: string; name: string } | { ok: false; message: string }> {
  let code: { inviteId: string; token: string };
  try {
    code = decodePairingCode(raw);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "That is not a FamilyFi pairing code." };
  }
  const invite = await prisma().pairing.findUnique({ where: { id: code.inviteId }, select: { clientType: true, scope: true, claimedAt: true, expiresAt: true, tokenHash: true, displayName: true } });
  if (!invite || invite.claimedAt || invite.expiresAt <= new Date() || !safeEqual(invite.tokenHash, sha256(code.token))) {
    return { ok: false, message: "That pairing code was used, cancelled or has expired. Make a new one with Connect an agent." };
  }
  if (invite.clientType !== "agent") return { ok: false, message: "That code is not for an agent. Make one with Connect an agent." };
  if (!agentMayUseRemoteAccess(invite.scope)) return { ok: false, message: "A code with Full access works on the home network only. Make a new code with Rules only or Read only." };
  return { ok: true, inviteId: code.inviteId, token: code.token, name: invite.displayName };
}

/** The page where the person pastes a pairing code. */
export function authorizePage(request: Request) {
  const params = new URL(request.url).searchParams;
  const read = readAuthorize(params);
  if (!read.ok) return page(read.message, null, 400);
  return page(null, params, 200);
}

/** The pasted code: checked now, so a mistake shows on the page, and claimed only at the token endpoint. */
export async function authorizeSubmit(request: Request) {
  const params = await formFields(request);
  const read = readAuthorize(params);
  if (!read.ok) return page(read.message, null, 400);
  const code = await remoteAgentCode(params.get("pairing_code") ?? "");
  if (!code.ok) return page(code.message, params, 400);
  const sealed = seal({ inviteId: code.inviteId, token: code.token, name: code.name, clientId: read.value.clientId, redirectUri: read.value.redirectUri, challenge: read.value.challenge, until: Date.now() + CODE_TTL_MS });
  const target = new URL(read.value.redirectUri);
  target.searchParams.set("code", sealed);
  if (read.value.state !== null) target.searchParams.set("state", read.value.state);
  target.searchParams.set("iss", issuer(publicOrigin(request)));
  return new Response(null, { status: 303, headers: { location: target.toString(), "cache-control": "no-store" } });
}

/** A JSON body; one that isn't, or is too large, throws. */
async function jsonBody(request: Request): Promise<unknown> {
  return JSON.parse((await readText(request)) ?? "");
}

/** An `application/x-www-form-urlencoded` body, as OAuth sends it; anything else reads as empty. */
async function formFields(request: Request): Promise<URLSearchParams> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) return new URLSearchParams();
  return new URLSearchParams((await readText(request).catch(() => null)) ?? "");
}

type Sealed = { inviteId: string; token: string; name: string; clientId: string; redirectUri: string; challenge: string; until: number };

function seal(value: Sealed): string {
  const secret = encryptSecret(JSON.stringify(value));
  return [secret.iv, secret.authTag, secret.ciphertext].map((part) => part.toString("base64url")).join(".");
}

function unseal(code: string): Sealed | null {
  const [iv, authTag, ciphertext] = code.split(".");
  if (!iv || !authTag || !ciphertext) return null;
  try {
    return JSON.parse(decryptSecret({ iv: Buffer.from(iv, "base64url"), authTag: Buffer.from(authTag, "base64url"), ciphertext: Buffer.from(ciphertext, "base64url") })) as Sealed;
  } catch {
    return null;
  }
}

function oauthError(status: number, error: string, description: string) {
  return Response.json({ error, error_description: description }, { status, headers: { "cache-control": "no-store" } });
}

/** The token endpoint: a code is the invite's claim, and a refresh is the agent's own refresh. */
export async function token(request: Request) {
  const form = await formFields(request);
  const field = (name: string) => form.get(name);
  const tunnelled = request.headers.get(TUNNEL_HEADER) === "tunnel";
  const grant = field("grant_type");
  if (grant === "authorization_code") {
    const sealed = unseal(field("code") ?? "");
    const verifier = field("code_verifier") ?? "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError(400, "invalid_grant", "The code verifier is missing or malformed (RFC 7636).");
    const clientId = field("client_id") ?? basicClientId(request);
    if (!sealed || sealed.until <= Date.now() || sealed.redirectUri !== field("redirect_uri") || (clientId !== null && clientId !== sealed.clientId)) {
      return oauthError(400, "invalid_grant", "This sign-in has expired or does not match. Start again.");
    }
    if (createHash("sha256").update(verifier).digest("base64url") !== sealed.challenge) return oauthError(400, "invalid_grant", "The code verifier does not match.");
    const claimed = await claimInviteFrom({ id: sealed.inviteId, token: sealed.token, displayName: sealed.name, userAgent: request.headers.get("user-agent"), tunnelled });
    if (!claimed.ok) return oauthError(400, "invalid_grant", messageText(claimed.message, ENGLISH));
    return tokens(claimed.claim.token, claimed.claim.refreshToken);
  }
  if (grant === "refresh_token") {
    const result = await refreshSession(field("refresh_token") ?? "", { tunnelled });
    if (!result.ok) return oauthError(400, "invalid_grant", messageText(result.message, ENGLISH));
    return tokens(result.token, result.refreshToken);
  }
  return oauthError(400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** The client id from HTTP Basic client authentication; FamilyFi takes any secret with it. */
function basicClientId(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  try {
    return decodeURIComponent(colon < 0 ? decoded : decoded.slice(0, colon));
  } catch {
    return "";
  }
}

function tokens(accessToken: string, refreshToken: string) {
  return Response.json(
    { access_token: accessToken, token_type: "Bearer", expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000), refresh_token: refreshToken },
    { headers: { "cache-control": "no-store", pragma: "no-cache" } },
  );
}

/**
 * One MCP message over streamable HTTP, answered as JSON: the caller's bearer is an agent's, and every
 * tool calls the API as that agent, through the same guards a call from outside meets.
 */
export async function serveMcp(request: Request) {
  // At the assistant address behind Cloudflare Access, Cloudflare Access is the sign-in; see src/server/mcp-cloudflare-access.ts.
  if (atAssistantAddress(request)) return serveCloudflareAccessMcp(request);
  // From outside, only where Remote access for AI assistants says they come in.
  const refused = await refuseAssistantOutside(request);
  if (refused) return refused;
  const origin = publicOrigin(request);
  if (!request.headers.get("authorization")?.toLowerCase().startsWith("bearer ")) return unauthorized(origin, "Sign in to FamilyFi with a pairing code from Connect an agent.");
  const { session, error } = await requireSession(request);
  if (!session) return error.status === 401 ? unauthorized(origin, "This sign-in has ended. Sign in again.") : error;
  const device = session.device;
  if (!device || device.clientType !== "agent") return jsonError(request, 403, "agent_required", "The MCP address is for agents. Connect one with Connect an agent.");

  const message = await readMessage(request);
  if (message instanceof Response) return message;

  const authorization = request.headers.get("authorization")!;
  const tunnelled = request.headers.get(TUNNEL_HEADER) === "tunnel";
  // What Pair Agent shows: an assistant reached FamilyFi from outside, on whichever address.
  if (tunnelled) void noteAssistantReached().catch(() => undefined);
  const connection = {
    describe: async () => ({ url: origin, deviceId: device.id, deviceName: device.displayName, scope: device.scope }),
    request: (method: string, path: string, json?: unknown) => callAsAgent(authorization, tunnelled, method, path, json),
  };
  const server = createServer({ connection, tools: createTools(connection, { remote: true, settleMs: 5_000 }), version: APP_VERSION, instructions: REMOTE_INSTRUCTIONS });
  return answerMessage(server, message);
}

/** One JSON-RPC message from the body, or the error answer for a body that is none. */
export async function readMessage(request: Request): Promise<unknown> {
  const message = await jsonBody(request).catch(() => undefined);
  if (message === undefined) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  if (Array.isArray(message)) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } }, { status: 400 });
  return message;
}

/** The server's reply as JSON, or 202 for a notification. */
export async function answerMessage(server: { handle(message: unknown): Promise<unknown> }, message: unknown) {
  const answer = await server.handle(message);
  if (!answer) return new Response(null, { status: 202 });
  return Response.json(answer);
}

/**
 * Calls the API as an agent with its bearer, through loopback and the same guards a call from outside
 * meets, marked as tunnelled when the caller was. An error answer throws `FamilyFiError`.
 */
export async function callAsAgent(bearer: string, tunnelled: boolean, method: string, path: string, json?: unknown) {
  const headers: Record<string, string> = { authorization: bearer };
  if (tunnelled) headers[TUNNEL_HEADER] = "tunnel";
  if (json !== undefined) headers["content-type"] = "application/json";
  const response = await callOwnApi(path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const text = await response.text();
  const payload = text ? (JSON.parse(text) as { error?: { code?: string; message?: string } }) : null;
  if (!response.ok) throw new FamilyFiError(payload?.error?.message ?? `FamilyFi answered ${response.status}.`, { status: response.status, code: payload?.error?.code });
  return payload;
}

/**
 * The page's look, from the web app's own tokens (`src/ui/palette.ts` is `globals.css` value for
 * value): remote access serves no stylesheet, so the page carries the few it uses inline.
 */
const TOKENS = ["page", "card", "ink", "ink-2", "muted", "hairline-card", "input-line", "accent", "accent-hover", "accent-line", "focus-ring", "danger", "danger-tint", "ink-on-fill"] as const;
const STYLE = `
:root { ${TOKENS.map((token) => `--ff-${token}: ${LIGHT[token]};`).join(" ")} }
* { box-sizing: border-box; }
body { margin: 0; background: var(--ff-page); color: var(--ff-ink); font: 14px/1.5 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
main { max-width: 480px; margin: 48px auto; padding: 0 16px; }
.card { background: var(--ff-card); border: 1px solid var(--ff-hairline-card); border-radius: 16px; padding: 18px; }
h1 { font-size: 17px; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 12px; color: var(--ff-muted); }
label { display: block; font-weight: 600; color: var(--ff-muted); margin: 16px 0 6px; }
textarea { width: 100%; min-height: 96px; padding: 8px 10px; border: 1px solid var(--ff-input-line); border-radius: 7px; background: var(--ff-card); color: inherit; font: 16px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
textarea:focus { outline: none; border-color: var(--ff-accent); box-shadow: 0 0 0 3px var(--ff-focus-ring); }
button { margin-top: 16px; width: 100%; min-height: 44px; border: 0; border-radius: 9px; background: var(--ff-accent); color: var(--ff-ink-on-fill); font: inherit; font-weight: 600; cursor: pointer; }
button:hover { background: var(--ff-accent-hover); }
button:active { opacity: 0.72; }
code { font: 14px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ff-ink); }
button:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--ff-focus-ring); }
.alert { background: var(--ff-danger-tint); border-radius: 9px; padding: 10px 12px; margin: 0 0 12px; }
.alert strong { display: block; color: var(--ff-danger); font-weight: 600; }
.alert span { color: var(--ff-ink-2); }
`;

function escape(value: string) {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function page(error: string | null, params: URLSearchParams | null, status: number) {
  const target = params?.get("redirect_uri");
  let host = "";
  try {
    host = target ? new URL(target).host : "";
  } catch {
    host = "";
  }
  const hidden = params
    ? ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "resource"]
        .filter((name) => params.get(name) !== null)
        .map((name) => `<input type="hidden" name="${name}" value="${escape(params.get(name)!)}">`)
        .join("")
    : "";
  const form = params
    ? `<p>On your home network, open FamilyFi, go to Pair Agent and choose Connect an agent. Pick Rules only or Read only, then paste the pairing code or the whole prompt here.</p>
<form method="post">${hidden}
<label for="pairing_code">Pairing code</label>
<textarea id="pairing_code" name="pairing_code" required autocomplete="off" spellcheck="false"></textarea>
<p style="margin-top:12px">This lets <code>${escape(host)}</code> use FamilyFi as an agent. You can remove it on Pair Agent at any time.</p>
<button type="submit">Connect assistant</button>
</form>`
    : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Connect to FamilyFi</title><style>${STYLE}</style></head>
<body><main><div class="card"><h1>Connect your assistant to FamilyFi</h1>${error ? `<div class="alert" role="alert"><strong>Couldn&rsquo;t connect</strong><span>${escape(error)}</span></div>` : ""}${form}</div></main></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "referrer-policy": "no-referrer" },
  });
}
