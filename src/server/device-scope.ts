import { mayHoldScope, type ClientScope } from "@/lib/client-type";

/**
 * What a paired device may call. Every paired device has a scope, and each scope is one explicit
 * allowlist, never a ladder: an agent's `full` is the agent list, not an app's minus exceptions. Only
 * administrators use FamilyFi, so every device but a child's acts as one, and the scope bounds the
 * device whatever its account may do; a child's phone acts as no account at all. A scope not named here, or one its client type may not hold
 * (`CLIENT_SCOPES` in src/lib/client-type.ts), allows nothing.
 *
 * - `app:full`: the app (`app`) on a phone, tablet or Mac: everything its account may do.
 * - `app:rulesOnly`: the app's Watch (`app-watch`), and its Siri, Shortcuts and system controls
 *   (`app-controls`), which run outside the app and so sign in as their own device, never with the
 *   app's tokens: lists, a rule's and a group's verbs, and `GET /connection` for the manifest
 *   they need away from home. The Watch alone also answers a child's ask, which its parent reads on it.
 * - `agent:full`: household reads and controls; never accounts, UniFi settings, resolvers, household
 *   settings changes or connection management, including `GET /connection`, whose manifest carries
 *   Cloudflare Access tokens.
 * - `agent:rulesOnly`: household reads, and a rule's, a group's and a device's verbs; nothing that makes,
 *   edits or deletes a group or rule, moves a device, or reaches what `agent:full` never does. With
 *   `agent:readOnly`, the one scope an agent may use through remote access (`agentMayUseRemoteAccess`),
 *   so an assistant at the MCP address acts from its own cloud.
 * - `agent:readOnly`: household reads.
 * - `me:askOnly`: FamilyFi Me on a child's phone (`me`), which signs in for its family group and
 *   never as an account: its session, `GET /connection` for the manifest it needs away from home, its
 *   own group and the Things groups shared with children (`GET /groups`, `GET /groups/{id}`) and the
 *   rules that cover them (`GET /rules`), its own group's Screen Time profiles
 *   (`GET /groups/{id}/screen-time`, the phone or tablet only), asking for more time on those (`POST /groups/{id}/asks`),
 *   un-pairing itself, telling its own Screen Time permission (`PATCH /paired/devices/{its id}`), and
 *   setting up its Watch (`POST /paired/invites?claim=true`, which takes only `me-watch` from it).
 *   Its Watch (`me-watch`) holds the same scope for the same person, without the Screen Time report
 *   and without setting up a Watch of its own. It reads nothing else in the household.
 * - `home-assistant:full`: Home Assistant (`home-assistant`): what `agent:full` may do, and also
 *   answering a person's ask as a parent does, reading whether FamilyFi's
 *   installer is set up, and installing a FamilyFi update.
 *
 * The built-in quarantine rule's switch is the household's quarantine setting, so an `app:rulesOnly` device or an
 * agent may pause, extend and resume it, never switch, edit or delete it.
 */

/** Pause, resume, extend and enable on one rule, for every group it covers. */
const RULE_VERBS = /^\/api\/v1\/rules\/[^/]+\/(pause|resume|extend|enable)$/;
/** Block, unblock, resume and extend on one group. */
const GROUP_VERBS = /^\/api\/v1\/groups\/[^/]+\/(block|unblock|resume|extend)$/;
/** One group (the route answers a child's phone for its own group and shared Things only). */
const ONE_GROUP = /^\/api\/v1\/groups\/[^/]+$/;
/** A group's Screen Time profiles and always-allowed apps (the route answers a child's phone for its own group only). */
const GROUP_SCREEN_TIME = /^\/api\/v1\/groups\/[^/]+\/screen-time$/;
/** A child's ask for more time, on a group (`POST /groups/{id}/asks`). */
const GROUP_ASKS = /^\/api\/v1\/groups\/[^/]+\/asks$/;
/** A parent's answer to one (`POST /groups/{id}/asks/{askId}/answer`). */
const ASK_ANSWER = /^\/api\/v1\/groups\/[^/]+\/asks\/[^/]+\/answer$/;
/** The same on one device. Not for a Watch or the app's controls, which have no device screens. */
const DEVICE_VERBS = /^\/api\/v1\/devices\/[^/]+\/(block|unblock|resume|extend)$/;

/** The built-in quarantine rule's switch: PATCH, DELETE and enable. Its other verbs are rule verbs. */
const QUARANTINE_SWITCH = /^\/api\/v1\/rules\/quarantine(\/enable)?$/;

type ScopedCall = { method: string; path: string; deviceId: string; clientType?: string };

function changesQuarantineSetting({ method, path }: ScopedCall): boolean {
  return method !== "GET" && method !== "HEAD" && QUARANTINE_SWITCH.test(path);
}

/** `app:rulesOnly`: the list a Watch and an app's Siri, Shortcuts and controls share, and the Watch's answer to an ask. */
function rulesOnly({ method, path, clientType }: ScopedCall): boolean {
  if (method === "GET") {
    return path === "/api/v1/auth/session"
      || path === "/api/v1/connection"
      || path === "/api/v1/groups"
      || path === "/api/v1/rules"
      || /^\/api\/v1\/changes\/[^/]+$/.test(path);
  }
  // The route itself lets one of these revoke only itself.
  if (method === "DELETE" && /^\/api\/v1\/paired\/devices\/[^/]+$/.test(path)) return true;
  if (changesQuarantineSetting({ method, path, deviceId: "" })) return false;
  return method === "POST" && (RULE_VERBS.test(path) || GROUP_VERBS.test(path) || (clientType === "app-watch" && ASK_ANSWER.test(path)));
}

const AGENT_READS: RegExp[] = [
  /^\/api\/v1\/auth\/session$/,
  /^\/api\/v1\/checkup$/,
  /^\/api\/v1\/changes\/[^/]+$/,
  /^\/api\/v1\/devices(\/[^/]+)?$/,
  /^\/api\/v1\/dpi\/(applications|categories)$/,
  /^\/api\/v1\/groups(\/[^/]+)?$/,
  /^\/api\/v1\/rules(\/[^/]+)?$/,
  /^\/api\/v1\/settings\/household$/,
  /^\/api\/v1\/sync$/,
  /^\/api\/v1\/upstream\/(categories(\/[^/]+)?|checks)$/,
  /^\/openapi$/,
];

/** Household controls: groups, rules and their verbs, device assignment and names, sync, the network checkup, and DNS reporting categories. */
const AGENT_WRITES: Record<string, RegExp[]> = {
  POST: [
    /^\/api\/v1\/groups$/,
    /^\/api\/v1\/rules$/,
    /^\/api\/v1\/rules\/plan$/,
    RULE_VERBS,
    GROUP_VERBS,
    DEVICE_VERBS,
    /^\/api\/v1\/sync\/retry$/,
    /^\/api\/v1\/checkup\/run$/,
    /^\/api\/v1\/upstream\/categories$/,
    /^\/api\/v1\/upstream\/categories\/[^/]+\/check$/,
    /^\/api\/v1\/upstream\/checks\/run$/,
  ],
  PUT: [/^\/api\/v1\/groups\/[^/]+$/, /^\/api\/v1\/devices\/[^/]+\/assignment$/],
  PATCH: [/^\/api\/v1\/devices\/[^/]+$/, /^\/api\/v1\/checkup\/findings\/[^/]+$/, /^\/api\/v1\/rules\/[^/]+$/, /^\/api\/v1\/upstream\/categories\/[^/]+$/],
  DELETE: [/^\/api\/v1\/groups\/[^/]+$/, /^\/api\/v1\/rules\/[^/]+$/, /^\/api\/v1\/devices\/[^/]+$/, /^\/api\/v1\/upstream\/categories\/[^/]+$/],
};

function agentReadOnly({ method, path, deviceId }: ScopedCall): boolean {
  // Any agent may disconnect itself.
  if (method === "DELETE" && path === `/api/v1/paired/devices/${encodeURIComponent(deviceId)}`) return true;
  // Any agent may speak MCP; each tool's call meets this list again on its own.
  if (method === "POST" && path === "/api/v1/mcp") return true;
  return (method === "GET" || method === "HEAD") && AGENT_READS.some((pattern) => pattern.test(path));
}

function agentRulesOnly(request: ScopedCall): boolean {
  if (changesQuarantineSetting(request)) return false;
  if (agentReadOnly(request)) return true;
  return request.method === "POST" && [RULE_VERBS, GROUP_VERBS, DEVICE_VERBS].some((pattern) => pattern.test(request.path));
}

function agentFull(request: ScopedCall): boolean {
  if (changesQuarantineSetting(request)) return false;
  return agentReadOnly(request) || (AGENT_WRITES[request.method] ?? []).some((pattern) => pattern.test(request.path));
}

/**
 * What Home Assistant may do beyond `agent:full`: a parent's answer to an ask, whether FamilyFi's
 * installer is set up (read with the install it is for), and installing a FamilyFi update.
 */
const HOME_ASSISTANT_EXTRA: Record<string, RegExp[]> = {
  GET: [/^\/api\/v1\/settings\/update$/],
  POST: [ASK_ANSWER, /^\/api\/v1\/settings\/update\/install$/],
};

function homeAssistantFull(request: ScopedCall): boolean {
  // The MCP address is for AI assistants, never Home Assistant.
  if (request.path === "/api/v1/mcp") return false;
  if (agentFull(request)) return true;
  return (HOME_ASSISTANT_EXTRA[request.method] ?? []).some((pattern) => pattern.test(request.path));
}

/** `me:askOnly`: the child's own day and shared Things, and the calls every paired device needs to stay signed in. */
function meAskOnly({ method, path, deviceId, clientType }: ScopedCall): boolean {
  const phone = clientType === "me";
  if (method === "GET") {
    return path === "/api/v1/auth/session" || path === "/api/v1/connection" || path === "/api/v1/groups" || ONE_GROUP.test(path) || path === "/api/v1/rules"
      // Only the phone or tablet turns apps off with Screen Time, never its Watch or a TV.
      || (phone && GROUP_SCREEN_TIME.test(path));
  }
  // Asking for more time; the route answers only for the device's own group and shared Things. The
  // phone also sets up its Watch: the invite route takes only `?claim=true` and `me-watch` from it.
  if (method === "POST") return GROUP_ASKS.test(path) || (phone && path === "/api/v1/paired/invites");
  const own = path === `/api/v1/paired/devices/${encodeURIComponent(deviceId)}`;
  // The phone turns on, or off, its own alerts (the route takes only FamilyFi Me's kinds from it).
  if (phone && path === `/api/v1/paired/devices/${encodeURIComponent(deviceId)}/push`) return method === "PUT" || method === "DELETE";
  // Un-pairing itself; the phone also tells its Screen Time permission and what its routine applied
  // (the route takes only `protection` and `routine` from it).
  return own && (method === "DELETE" || (phone && method === "PATCH"));
}

const ALLOWLISTS: Record<ClientScope, (request: ScopedCall) => boolean> = {
  "app:full": () => true,
  "app:rulesOnly": rulesOnly,
  "agent:full": agentFull,
  "agent:rulesOnly": agentRulesOnly,
  "agent:readOnly": agentReadOnly,
  "me:askOnly": meAskOnly,
  "home-assistant:full": homeAssistantFull,
};

type Held = { clientType: string; scope: string };

/** Whether a device of this client type may hold this scope (`CLIENT_SCOPES`). */
export function isValidScope(clientType: string, scope: string | null | undefined): scope is ClientScope {
  return mayHoldScope(clientType, scope);
}

/**
 * Whether a device is the app itself, with everything its account may do: the only device that may
 * administer, set up a Watch or its own Siri and shortcuts, or be re-paired.
 */
export function isFullApp<T extends Held>(device: T | null | undefined): device is T {
  return device?.clientType === "app" && device.scope === "app:full";
}

/**
 * Whether a device is Home Assistant, which beside a person in a browser and their app answers a
 * person's ask, and installs a FamilyFi update. It is never an administrator otherwise.
 */
export function isHomeAssistant<T extends Held>(device: T | null | undefined): device is T {
  return device?.clientType === "home-assistant" && device.scope === "home-assistant:full";
}

/** Whether a device is the app's Watch, on which a parent answers a child's ask. It is never an administrator otherwise. */
export function isAppWatch<T extends Held>(device: T | null | undefined): device is T {
  return device?.clientType === "app-watch" && device.scope === "app:rulesOnly";
}

export function deviceRouteAllowed(input: Held & ScopedCall): boolean {
  if (!isValidScope(input.clientType, input.scope)) return false;
  return ALLOWLISTS[input.scope](input);
}
