/**
 * Who can call what, as one table. Every route handler under `src/app/api/v1` is found on
 * disk and called once per caller; the table below says which status class each caller
 * must get. A route or method the table does not name fails the suite, so a new route
 * has to declare its access here before it can land.
 *
 * The matrix checks the guard, not the handler: bodies are `{}` and ids do not exist, so
 * an allowed caller reaches validation or a 404 and nothing is written. The route's own
 * test file covers what it does once let in.
 */

import { readdirSync } from "node:fs";
import path from "node:path";
import { AccountKind, GroupKind, SessionKind } from "@prisma/client";
import { beforeAll, describe, expect, it } from "vitest";
import { CSRF_COOKIE, RECOVERY_USERNAME, SESSION_COOKIE } from "@/lib/constants";
import { createSession, hashPassword } from "@/server/auth";
import { prisma } from "@/server/db";
import { tunnelHeaders } from "@/server/tunnel/phone-gateway";
import { resetDatabase } from "../helpers/db";
import { request } from "../helpers/http";

const REPO_ROOT = path.resolve(__dirname, "../..");
const API_ROOT = path.join(REPO_ROOT, "src/app");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

/**
 * - `anonymous`: no session, on the home network.
 * - `member`: a personal adult account without administrator access. Only administrators use FamilyFi,
 *   so its session (made directly; it cannot sign in) is refused wherever one is needed.
 * - `administrator`: a personal adult account with administrator access.
 * - `recovery`: the recovery `admin` account.
 * - `tunnel`: an administrator's browser, signed in, reaching the app through remote
 *   access without a paired phone. Its headers go through the phone gateway's own
 *   `tunnelHeaders`, so the cookie is stripped and `x-familyfi-via: tunnel` is stamped
 *   exactly as they would be in production.
 * - `tunnel-bearer`: the same browser's session token sent as a bearer through the tunnel,
 *   which keeps `Authorization`. A browser's session counts only from its cookie, so it fares
 *   no better than `tunnel`.
 * - `agent:full`, `agent:rulesOnly`, `agent:readOnly`, `app-watch` and `app-controls`: a paired device on the home network,
 *   signed in as the administrator: an agent with that scope, the app's Watch, or its Siri, Shortcuts
 *   and system controls, both `app:rulesOnly`. Its scope bounds it, not the account.
 * - `me`: FamilyFi Me on a child's phone (`me:askOnly`), signed in for a family group and as no account.
 * - `me-watch`: FamilyFi Me's Watch, the same scope for the same group (`me:askOnly`).
 * - `me-tv`: FamilyFi Me on a TV, the same scope (`me:askOnly`), signed in for a Things group.
 * - `home-assistant`: Home Assistant (`home-assistant:full`), signed in as the administrator.
 */
const DEVICE_KINDS = {
  "agent:full": { clientType: "agent", scope: "agent:full" },
  "agent:rulesOnly": { clientType: "agent", scope: "agent:rulesOnly" },
  "agent:readOnly": { clientType: "agent", scope: "agent:readOnly" },
  "app-watch": { clientType: "app-watch", scope: "app:rulesOnly" },
  "app-controls": { clientType: "app-controls", scope: "app:rulesOnly" },
  me: { clientType: "me", scope: "me:askOnly" },
  "me-watch": { clientType: "me-watch", scope: "me:askOnly" },
  "me-tv": { clientType: "me-tv", scope: "me:askOnly" },
  "home-assistant": { clientType: "home-assistant", scope: "home-assistant:full" },
} as const;
const DEVICES = Object.keys(DEVICE_KINDS) as (keyof typeof DEVICE_KINDS)[];
type Device = (typeof DEVICES)[number];
const CALLERS = ["anonymous", "member", "administrator", "recovery", "tunnel", "tunnel-bearer", ...DEVICES] as const;
type Caller = (typeof CALLERS)[number];

type Outcome = "allowed" | "401" | "403";

/**
 * - `public`: anyone, including over the tunnel.
 * - `home-network`: anyone on the home network; refused over the tunnel without a
 *   paired phone (sign-in).
 * - `session`: any signed-in account, which is always an administrator's (only administrators sign in).
 * - `administrator`: a signed-in administrator or the recovery account.
 * - `csrf`: needs the CSRF cookie and header but no session (sign-out).
 * - `pairing-token`: the single-use pairing token is the credential; no session helps
 *   without it.
 * - `refresh-token`: a paired device's refresh token is the credential; no session helps
 *   without it.
 * - `child`: FamilyFi Me on a child's phone alone (asking for more time); an administrator's session
 *   is refused, 403.
 * - `administrator-or-home-assistant`: as `administrator`, and also the devices the entry names, which
 *   pass the administrator's guard on this route alone (Home Assistant, acting for the administrator
 *   who connected it, answers a person's ask and installs an update).
 * - `agent`: a paired agent's bearer alone (the MCP address); every person, a browser included, is
 *   401, which starts an MCP client's OAuth sign-in.
 */
type Access = "public" | "home-network" | "session" | "administrator" | "csrf" | "pairing-token" | "refresh-token" | "child" | "agent" | "administrator-or-home-assistant";

type Person = Exclude<Caller, Device>;

function isDevice(caller: Caller): caller is Device {
  return (DEVICES as readonly Caller[]).includes(caller);
}

const EXPECTED: Record<Access, Record<Person, Outcome>> = {
  public: { anonymous: "allowed", member: "allowed", administrator: "allowed", recovery: "allowed", tunnel: "allowed", "tunnel-bearer": "allowed" },
  "home-network": { anonymous: "allowed", member: "allowed", administrator: "allowed", recovery: "allowed", tunnel: "403", "tunnel-bearer": "403" },
  session: { anonymous: "401", member: "401", administrator: "allowed", recovery: "allowed", tunnel: "401", "tunnel-bearer": "401" },
  administrator: { anonymous: "401", member: "401", administrator: "allowed", recovery: "allowed", tunnel: "401", "tunnel-bearer": "401" },
  "administrator-or-home-assistant": { anonymous: "401", member: "401", administrator: "allowed", recovery: "allowed", tunnel: "401", "tunnel-bearer": "401" },
  // A bearer needs no CSRF token, so sign-out answers it; it signs out no browser session (auth-api.test.ts).
  csrf: { anonymous: "403", member: "allowed", administrator: "allowed", recovery: "allowed", tunnel: "403", "tunnel-bearer": "allowed" },
  "pairing-token": { anonymous: "403", member: "403", administrator: "403", recovery: "403", tunnel: "403", "tunnel-bearer": "403" },
  "refresh-token": { anonymous: "403", member: "403", administrator: "403", recovery: "403", tunnel: "403", "tunnel-bearer": "403" },
  child: { anonymous: "401", member: "401", administrator: "403", recovery: "403", tunnel: "401", "tunnel-bearer": "401" },
  agent: { anonymous: "401", member: "401", administrator: "401", recovery: "401", tunnel: "401", "tunnel-bearer": "401" },
};

/**
 * A paired device passes where no session is needed, and otherwise only where the route names
 * its scope; even then it is never an administrator. Refused, any device gets 403.
 */
function deviceOutcome(entry: Entry, device: Device): Outcome {
  if (entry.access === "public" || entry.access === "home-network" || entry.access === "csrf") return "allowed";
  if (entry.access === "pairing-token" || entry.access === "refresh-token") return "403";
  if (entry.devices?.includes(device)) return entry.access === "session" || entry.access === "child" || entry.access === "agent" || entry.access === "administrator-or-home-assistant" ? "allowed" : "403";
  return "403";
}

function expected(entry: Entry): Record<Caller, Outcome> {
  return { ...EXPECTED[entry.access], ...Object.fromEntries(DEVICES.map((device) => [device, deviceOutcome(entry, device)])) } as Record<Caller, Outcome>;
}

/**
 * `devices` names the paired-device scopes whose allowlist (`src/server/device-scope.ts`) includes the
 * route; a device whose scope is not named may not call it.
 * `question` marks a cell encoded as it behaves today, where the route looks more open
 * than its neighbours suggest. It is for the maintainer to confirm or tighten; changing
 * the access here is the decision, and the route's guard must change with it.
 */
type Entry = { access: Access; devices?: readonly Device[]; question?: string };

/** Every agent: the MCP address's callers. */
const AGENTS: readonly Device[] = ["agent:full", "agent:rulesOnly", "agent:readOnly"];
const READERS: readonly Device[] = [...AGENTS, "home-assistant"];
const READERS_AND_WATCH: readonly Device[] = [...READERS, "app-watch", "app-controls"];
/** Every paired device, a child's phone included: its own session. */
const EVERY_DEVICE: readonly Device[] = [...READERS_AND_WATCH, "me", "me-watch", "me-tv"];
const CONTROLLERS: readonly Device[] = ["agent:full", "home-assistant"];
/** What a group's card does: the rule verbs and a group's unblock. */
const CONTROLLERS_AND_WATCH: readonly Device[] = ["agent:full", "agent:rulesOnly", "home-assistant", "app-watch", "app-controls"];
/** The same for one device: not a Watch or the app's controls, which have no device screens. */
const DEVICE_BLOCKERS: readonly Device[] = ["agent:full", "agent:rulesOnly", "home-assistant"];

/**
 * Only administrators use FamilyFi: an adult without administrator access has no sign-in, session
 * or paired device (auth-api.test.ts), so `session` and `administrator` admit the same people. The
 * split remains for paired devices and the tunnel: `administrator` also refuses every non-phone
 * device. A phone's `?claim=true` invite for its Watch is checked inside `POST /paired/invites`
 * (paired-invites.test.ts, and me-device.test.ts for FamilyFi Me's Watch), not here; so is the refusal of an agent invite, or a phone invite acting as
 * the recovery account (agent-pairing.test.ts, paired-invites.test.ts).
 */

/**
 * One rule narrows these per-route cells by id: the built-in quarantine rule's switch (`PATCH` and
 * `DELETE /rules/quarantine`, `POST /rules/quarantine/on|off`) is the household's quarantine setting,
 * so no Watch or agent may call it (device-scope.test.ts, agent-pairing.test.ts). Its other verbs are as listed.
 */
const ACCESS: Record<string, Entry> = {
  "GET /api/v1/accounts": { access: "session" },
  "POST /api/v1/accounts": { access: "session" },
  "GET /api/v1/accounts/{id}": { access: "session" },
  "PUT /api/v1/accounts/{id}": { access: "session" },
  "DELETE /api/v1/accounts/{id}": { access: "session" },
  "PUT /api/v1/accounts/{id}/password": { access: "session" },
  "POST /api/v1/auth/login": { access: "home-network" },
  "POST /api/v1/auth/logout": { access: "csrf" },
  "POST /api/v1/auth/refresh": { access: "refresh-token" },
  "GET /api/v1/auth/session": { access: "session", devices: EVERY_DEVICE },
  "GET /api/v1/changes/{id}": { access: "session", devices: READERS_AND_WATCH },
  "GET /api/v1/connection": { access: "session", devices: ["app-watch", "app-controls", "me", "me-watch", "me-tv"] },
  "GET /api/v1/connection/endpoints": { access: "administrator" },
  "POST /api/v1/connection/endpoints": { access: "administrator" },
  "PUT /api/v1/connection/endpoints/{id}": { access: "administrator" },
  "DELETE /api/v1/connection/endpoints/{id}": { access: "administrator" },
  "POST /api/v1/connection/endpoints/{id}/check": { access: "administrator" },
  "GET /api/v1/connection/identity": { access: "public" },
  "GET /api/v1/connection/assistant": { access: "administrator" },
  "PUT /api/v1/connection/assistant": { access: "administrator" },
  "GET /api/v1/connection/home": { access: "administrator" },
  "PUT /api/v1/connection/home": { access: "administrator" },
  "POST /api/v1/connection/pins": { access: "administrator" },
  "GET /api/v1/connection/tunnel": { access: "administrator" },
  "PUT /api/v1/connection/tunnel": { access: "administrator" },
  "GET /api/v1/devices": { access: "session", devices: READERS },
  "GET /api/v1/devices/{mac}": { access: "session", devices: READERS },
  "PATCH /api/v1/devices/{mac}": { access: "session", devices: CONTROLLERS },
  "DELETE /api/v1/devices/{mac}": { access: "session", devices: CONTROLLERS },
  "PUT /api/v1/devices/{mac}/assignment": { access: "session", devices: CONTROLLERS },
  "POST /api/v1/devices/{mac}/unblock": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/devices/{mac}/unblock/end": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/devices/{mac}/unblock/extend": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/devices/{mac}/rules/{ruleId}/pause": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/devices/{mac}/rules/{ruleId}/resume": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/devices/{mac}/rules/{ruleId}/extend": { access: "session", devices: DEVICE_BLOCKERS },
  "POST /api/v1/paired/invites": { access: "administrator" },
  "GET /api/v1/paired/codes/{code}": { access: "administrator" },
  "DELETE /api/v1/paired/codes/{code}": { access: "administrator" },
  "GET /api/v1/paired/invites/{id}": { access: "administrator" },
  "DELETE /api/v1/paired/invites/{id}": { access: "administrator" },
  "POST /api/v1/paired/invites/{id}/claim": { access: "pairing-token" },
  "GET /api/v1/paired/devices": { access: "administrator" },
  "DELETE /api/v1/paired/devices": { access: "administrator" },
  "GET /api/v1/paired/devices/{id}": { access: "administrator" },
  // A FamilyFi Me phone may also PATCH (its Screen Time permission and routine report, `protection` and `routine`) and DELETE its own
  // record, never another's: every row here names someone else's id, so the own-id rule is in
  // src/server/device-scope.ts and src/server/paired-devices.ts, and tests/integration/me-device.test.ts.
  "PATCH /api/v1/paired/devices/{id}": { access: "administrator" },
  "DELETE /api/v1/paired/devices/{id}": { access: "administrator", devices: ["app-watch", "app-controls"] },
  // Only the app on that device, the FamilyFi app or FamilyFi Me (its asks' answers alone): the own-id
  // rule is in the route's function and its tests (push-registration-api, asks), since every row here
  // names someone else's id.
  "PUT /api/v1/paired/devices/{id}/push": { access: "session" },
  "DELETE /api/v1/paired/devices/{id}/push": { access: "session" },
  "GET /api/v1/paired/devices/{id}/alerts": { access: "session" },
  "PUT /api/v1/paired/devices/{id}/alerts": { access: "session" },
  "GET /api/v1/checkup": { access: "session", devices: READERS },
  "POST /api/v1/checkup/run": { access: "session", devices: CONTROLLERS },
  "PATCH /api/v1/checkup/findings/{id}": { access: "session", devices: CONTROLLERS },
  "POST /api/v1/checkup/leftover-policies/remove": { access: "administrator" },
  "GET /api/v1/dpi/applications": { access: "session", devices: READERS },
  "GET /api/v1/dpi/categories": { access: "session", devices: READERS },
  "GET /api/v1/groups": { access: "session", devices: [...READERS_AND_WATCH, "me", "me-watch", "me-tv"] },
  "GET /api/v1/groups/{id}/resolver": { access: "session" },
  // Only the app and a child's own phone read Screen Time profiles: no agent, Watch or TV.
  "GET /api/v1/groups/{id}/screen-time": { access: "session", devices: ["me"] },
  "POST /api/v1/groups/{id}/screen-time/profiles": { access: "session" },
  "PATCH /api/v1/groups/{id}/screen-time/profiles/{profileId}": { access: "session" },
  "DELETE /api/v1/groups/{id}/screen-time/profiles/{profileId}": { access: "session" },
  "PUT /api/v1/groups/{id}/screen-time/always-allowed": { access: "session" },
  "DELETE /api/v1/groups/{id}/screen-time/always-allowed": { access: "session" },
  "POST /api/v1/groups": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/groups/{id}": { access: "session", devices: [...READERS, "me", "me-watch", "me-tv"] },
  "PUT /api/v1/groups/{id}": { access: "session", devices: CONTROLLERS },
  "DELETE /api/v1/groups/{id}": { access: "session", devices: CONTROLLERS },
  "PUT /api/v1/groups/{id}/resolver": { access: "session" },
  "DELETE /api/v1/groups/{id}/resolver": { access: "session" },
  "GET /api/v1/health": { access: "public" },
  "POST /api/v1/mcp": { access: "agent", devices: AGENTS },
  "GET /api/v1/mcp": { access: "public" },
  "GET /api/v1/oauth/authorize": { access: "public" },
  "POST /api/v1/oauth/authorize": { access: "public" },
  "POST /api/v1/oauth/token": { access: "public" },
  "POST /api/v1/oauth/register": { access: "public" },
  "GET /api/v1/rules": { access: "session", devices: [...READERS_AND_WATCH, "me", "me-watch", "me-tv"] },
  "POST /api/v1/rules": { access: "session", devices: CONTROLLERS },
  "POST /api/v1/rules/plan": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/rules/{id}": { access: "session", devices: READERS },
  "PATCH /api/v1/rules/{id}": { access: "session", devices: CONTROLLERS },
  "DELETE /api/v1/rules/{id}": { access: "session", devices: CONTROLLERS },
  "POST /api/v1/rules/{id}/allow": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/disallow": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/extend": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/off": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/on": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/pause": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/rules/{id}/resume": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/rules/{ruleId}/allow": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/rules/{ruleId}/disallow": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/rules/{ruleId}/extend": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/rules/{ruleId}/pause": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/rules/{ruleId}/resume": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/unblock": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/unblock/end": { access: "session", devices: CONTROLLERS_AND_WATCH },
  "POST /api/v1/groups/{id}/unblock/extend": { access: "session", devices: CONTROLLERS_AND_WATCH },
  // A child asks for more time on its own group or a shared Thing; a parent's Not now is the web's, the
  // app's, or Home Assistant's acting for that parent, never a Watch's or an agent's.
  "POST /api/v1/groups/{id}/asks": { access: "child", devices: ["me", "me-watch", "me-tv"] },
  "POST /api/v1/groups/{id}/asks/{askId}/decline": { access: "administrator-or-home-assistant", devices: ["home-assistant"] },
  "GET /api/v1/settings/export": { access: "administrator" },
  "GET /api/v1/settings/household": { access: "session", devices: READERS },
  "PUT /api/v1/settings/household": { access: "session" },
  // Settings → Content filtering, on the web: an administrator's session only; no paired device.
  "GET /api/v1/settings/plugins": { access: "session" },
  "PUT /api/v1/settings/plugins": { access: "session" },
  "POST /api/v1/settings/plugins/preview": { access: "session" },
  "POST /api/v1/settings/import": { access: "administrator" },
  "GET /api/v1/settings/unifi": { access: "session" },
  "PUT /api/v1/settings/unifi": { access: "session" },
  "POST /api/v1/settings/unifi/test": { access: "session" },
  // Home Assistant reads whether the installer is set up and installs (its Install); no agent does,
  // and the schedule and Check now stay the administrator's.
  "GET /api/v1/settings/update": { access: "administrator-or-home-assistant", devices: ["home-assistant"] },
  "POST /api/v1/settings/update/check": { access: "administrator" },
  "POST /api/v1/settings/update/install": { access: "administrator-or-home-assistant", devices: ["home-assistant"] },
  "PUT /api/v1/settings/update/schedule": { access: "administrator" },
  "GET /api/v1/sync": { access: "session", devices: READERS },
  "POST /api/v1/sync/retry": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/upstream/categories": { access: "session", devices: READERS },
  "POST /api/v1/upstream/categories": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/upstream/categories/{id}": { access: "session", devices: READERS },
  "PATCH /api/v1/upstream/categories/{id}": { access: "session", devices: CONTROLLERS },
  "DELETE /api/v1/upstream/categories/{id}": { access: "session", devices: CONTROLLERS },
  "POST /api/v1/upstream/categories/{id}/check": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/upstream/checks": { access: "session", devices: READERS },
  "POST /api/v1/upstream/checks/run": { access: "session", devices: CONTROLLERS },
  "GET /api/v1/upstream/resolver": { access: "session" },
  "PUT /api/v1/upstream/resolver": { access: "session" },
  "DELETE /api/v1/upstream/resolver": { access: "session" },
};

/** Bodies that get a caller past validation to the check under test. Everything else sends `{}`. */
const BODIES: Record<string, unknown> = {
  "POST /api/v1/auth/login": { username: RECOVERY_USERNAME, password: PASSWORD, client: "browser" },
  "POST /api/v1/paired/invites/{id}/claim": { token: "not-a-pairing-token", deviceName: "Matrix phone" },
  "POST /api/v1/auth/refresh": { refreshToken: "not-a-refresh-token" },
};

const PARAMS: Record<string, string> = { id: "matrix-missing-id", ruleId: "matrix-missing-rule", askId: "matrix-missing-ask", profileId: "matrix-missing-profile", sessionId: "matrix-missing-session", mac: "02:00:00:00:0a:99", code: "K0M2XP" };

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Route = { key: string; method: (typeof METHODS)[number]; template: string; handler: Handler };

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

/** The OpenAPI template for a route file, derived the way `scripts/ci/check-openapi.mjs` does. */
function templateFor(file: string): string {
  return `/${path.relative(API_ROOT, path.dirname(file)).split(path.sep).join("/").replace(/\[([^\]]+)\]/g, "{$1}")}`;
}

async function discoverRoutes(): Promise<Route[]> {
  const routes: Route[] = [];
  for (const file of routeFiles(path.join(API_ROOT, "api/v1")).sort()) {
    const template = templateFor(file);
    const loaded = (await import(file)) as Record<string, unknown>;
    for (const method of METHODS) {
      if (typeof loaded[method] === "function") routes.push({ key: `${method} ${template}`, method, template, handler: loaded[method] as Handler });
    }
  }
  return routes;
}

const routes = await discoverRoutes();

const accounts: Partial<Record<Person, string>> = {};
const devices: Partial<Record<Device, string>> = {};

async function signedIn(accountId: string, username: string) {
  const issued = await createSession({ accountId, username, kind: SessionKind.cookie });
  return { cookie: `${SESSION_COOKIE}=${issued.raw}; ${CSRF_COOKIE}=${issued.csrf}`, csrf: issued.csrf, token: issued.raw };
}

/** A fresh request per cell: sign-out revokes the session it is sent with. */
async function requestAs(caller: Caller, route: Route): Promise<Request> {
  const url = route.template.replace(/\{(\w+)\}/g, (_match, name: string) => encodeURIComponent(PARAMS[name]));
  const hasBody = route.method !== "GET" && route.method !== "DELETE";
  const init = {
    method: route.method,
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(BODIES[route.key] ?? {}) : undefined,
  };
  if (caller === "anonymous") return request(url, init);
  if (isDevice(caller)) {
    // A child's phone signs in for its group, as no account.
    const issued =
      caller === "me" || caller === "me-watch" || caller === "me-tv"
        ? await createSession({ accountId: null, username: `device:${devices[caller]}`, kind: SessionKind.bearer, deviceId: devices[caller] })
        : await createSession({ accountId: accounts.administrator!, username: "matrix-admin", kind: SessionKind.bearer, deviceId: devices[caller] });
    return request(url, { ...init, auth: { cookie: "", csrf: "", token: issued.raw } });
  }
  const viaTunnel = caller === "tunnel" || caller === "tunnel-bearer";
  const account = viaTunnel ? accounts.administrator! : accounts[caller]!;
  const username = (await prisma().account.findUniqueOrThrow({ where: { id: account } })).username;
  const browser = await signedIn(account, username);
  const lan = request(url, { ...init, auth: { cookie: browser.cookie, csrf: browser.csrf } });
  if (!viaTunnel) return lan;
  const incoming = Object.fromEntries(lan.headers.entries());
  if (caller === "tunnel-bearer") incoming.authorization = `Bearer ${browser.token}`;
  return new Request(lan.url, { ...init, headers: tunnelHeaders(incoming) as Record<string, string> });
}

function outcome(status: number): Outcome | `unexpected ${number}` {
  if (status === 401) return "401";
  if (status === 403) return "403";
  return status < 500 ? "allowed" : `unexpected ${status}`;
}

describe("authorization matrix", () => {
  beforeAll(async () => {
    await resetDatabase();
    const recovery = await prisma().account.findUniqueOrThrow({ where: { username: RECOVERY_USERNAME } });
    const passwordHash = await hashPassword("matrix-password-1");
    const member = await prisma().account.create({ data: { username: "matrix-member", displayName: "Member", kind: AccountKind.personal, isAdmin: false, passwordHash } });
    const administrator = await prisma().account.create({ data: { username: "matrix-admin", displayName: "Administrator", kind: AccountKind.personal, isAdmin: true, passwordHash } });
    Object.assign(accounts, { member: member.id, administrator: administrator.id, recovery: recovery.id });
    const child = await prisma().group.create({ data: { kind: GroupKind.family, name: "Matrix child" } });
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "Matrix TV" } });
    for (const device of DEVICES) {
      const { clientType, scope } = DEVICE_KINDS[device];
      const created = await prisma().pairedDevice.create({
        data: { displayName: device, clientType, scope, accountId: clientType === "agent" || clientType === "home-assistant" ? administrator.id : null, groupId: clientType === "me" || clientType === "me-watch" ? child.id : clientType === "me-tv" ? tv.id : null },
      });
      devices[device] = created.id;
    }
  });

  it("covers every route and method, and names none that do not exist", () => {
    const found = routes.map((route) => route.key);
    expect(found.filter((key) => !(key in ACCESS)), "routes with no access declared in ACCESS").toEqual([]);
    expect(Object.keys(ACCESS).filter((key) => !found.includes(key)), "ACCESS entries with no route").toEqual([]);
    expect(Object.keys(BODIES).filter((key) => !found.includes(key)), "BODIES entries with no route").toEqual([]);
  });

  it.each(routes.map((route) => [route.key, route] as const))("%s", async (key, route) => {
    const entry = ACCESS[key];
    if (!entry) throw new Error(`${key} has no access declared in ACCESS.`);
    const actual: Record<string, string> = {};
    for (const caller of CALLERS) {
      const response = await route.handler(await requestAs(caller, route), { params: Promise.resolve(PARAMS) });
      actual[caller] = outcome(response.status);
    }
    expect(actual).toEqual(expected(entry));
  });
});
