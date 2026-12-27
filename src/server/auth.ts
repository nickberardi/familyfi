import { homeNetworkAddress, noteNetworkAddress, type HomeAddress } from "./paired-network";
import { say, type Message } from "@/i18n/message";
import { hash, verify } from "@node-rs/argon2";
import { homeNetworkRefusal, homeNetworkRefused, isGroupDevice, signsInForGroup } from "@/lib/client-type";
import { cookies } from "next/headers";
import { type Account, AccountKind, SessionKind } from "@prisma/client";
import { cookieValue } from "@/lib/cookie";
import { randomToken, safeEqual, sha256 } from "./crypto";
import { prisma } from "./db";
import { deviceTokenAppVersion, newDeviceToken } from "./device-token";
import { demoModeEnabled, recoveryPassword } from "./env";
import { originAllowed } from "./origin";
import { ensureCountriesRule, ensureLockDnsRule, ensureQuarantineRule } from "./rules";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  RECOVERY_USERNAME,
  ACCESS_TOKEN_TTL_MS,
  REFRESH_REUSE_GRACE_MS,
  REFRESH_TOKEN_TTL_MS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  TUNNEL_HEADER,
} from "@/lib/constants";
import { ApiError, jsonCaughtError, jsonError } from "./http";
import { deviceRouteAllowed } from "./device-scope";
import { currentHouseholdId } from "./household-context";

const ARGON2 = {
  memoryCost: 19456,
  timeCost: 2,
  outputLen: 32,
  parallelism: 1,
};

export type PublicSession = {
  username: string;
  displayName: string;
  /** `person`: a child's phone (FamilyFi Me), signed in for a person (their family group) rather than as an account. */
  kind: "recovery" | "personal" | "person";
  expiresAt: string;
  /** A child's phone (`person`) only: the person it signs in for, the id of their family group, which it reads its day from. */
  personId?: string;
};

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password, ARGON2);
}

export async function ensureRecoveryAccount() {
  await prisma().account.upsert({
    where: { username: RECOVERY_USERNAME },
    update: {
      kind: AccountKind.recovery,
      isAdmin: true,
      displayName: "Recovery admin", // not shown: the recovery account's name, English for everyone
    },
    create: {
      username: RECOVERY_USERNAME,
      displayName: "Recovery admin", // not shown: the recovery account's name, English for everyone
      kind: AccountKind.recovery,
      isAdmin: true,
    },
  });
}

/**
 * Run at startup, after `ensureRecoveryAccount`: when the recovery password is no longer the one
 * this install last started with, every session signed in with the old one ends. The account keeps
 * a hash of the password it last saw for this; sign-in still compares with the password itself.
 */
export async function settleRecoveryPassword(): Promise<boolean> {
  const account = await prisma().account.findUniqueOrThrow({ where: { username: RECOVERY_USERNAME } });
  const password = recoveryPassword();
  if (account.passwordHash && (await verifyPassword(account.passwordHash, password))) return false;
  const changed = account.passwordHash !== null;
  await prisma().$transaction([
    prisma().account.update({ where: { id: account.id }, data: { passwordHash: await hashPassword(password) } }),
    ...(changed ? [prisma().session.updateMany({ where: { accountId: account.id, revokedAt: null }, data: { revokedAt: new Date() } })] : []),
  ]);
  return changed;
}

export async function ensureHousehold() {
  await prisma().household.upsert({
    where: { id: currentHouseholdId() },
    update: {},
    create: { id: currentHouseholdId() },
  });
  await ensureQuarantineRule();
  await ensureLockDnsRule();
  await ensureCountriesRule();
}

export function requestIsHttps(request: Request): boolean {
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    // ignore malformed URLs
  }
  const proto = request.headers.get("x-forwarded-proto");
  const forwarded = request.headers.get("x-forwarded-host") || request.headers.get("forwarded");
  if (!proto || !forwarded) return false;
  return proto.split(",")[0]?.trim() === "https";
}

/** The origin the caller reached this server at, as a browser on the home network sees it. */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || url.host;
  return `${requestIsHttps(request) ? "https" : "http"}://${host}`;
}

export function cookieOptions(maxAgeSeconds: number, secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export function csrfCookieOptions(maxAgeSeconds: number, secure: boolean) {
  return {
    ...cookieOptions(maxAgeSeconds, secure),
    httpOnly: false as const,
  };
}

/** `except`: an attempt of the caller's own, which doesn't count against it. */
export async function isThrottled(username: string, ip: string, except?: string): Promise<boolean> {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const other = except ? { id: { not: except } } : {};
  const [byUser, byIp] = await Promise.all([
    prisma().loginAttempt.count({
      where: { username: username.toLowerCase(), success: false, createdAt: { gt: since }, ...other },
    }),
    prisma().loginAttempt.count({
      where: { ip, success: false, createdAt: { gt: since }, ...other },
    }),
  ]);
  // The demo shows its one login to every visitor, so a per-username limit would only let one visitor
  // lock everyone else out; there the limit is per address alone.
  return (!demoModeEnabled() && byUser >= LOGIN_MAX_FAILURES) || byIp >= LOGIN_MAX_FAILURES;
}

/**
 * Counts this attempt as a failure before the password is checked, then looks at the limit again: sign-ins
 * sent together each see the others, so together they never test more passwords than the limit allows.
 * Null when that makes too many; an attempt refused here tested nothing, so it leaves no record.
 */
async function startAttempt(username: string, ip: string): Promise<string | null> {
  const { id } = await prisma().loginAttempt.create({ data: { username, ip, success: false }, select: { id: true } });
  if (!(await isThrottled(username, ip, id))) return id;
  await prisma().loginAttempt.deleteMany({ where: { id } });
  return null;
}

/**
 * Only administrators use FamilyFi: an adult without administrator access is like a child, with no
 * sign-in, session or paired device. The recovery account always is one.
 */
export function isAdministratorAccount(account: Pick<Account, "kind" | "isAdmin"> | null | undefined): boolean {
  return account?.kind === AccountKind.recovery || account?.isAdmin === true;
}

/**
 * Whether a paired device may act as this account: a personal administrator. The recovery account is
 * for getting back in from a browser at home, so no phone, Watch or agent ever acts as it.
 */
export function mayPairAs<T extends Pick<Account, "kind" | "isAdmin">>(account: T | null | undefined): account is T {
  return account?.kind === AccountKind.personal && account.isAdmin;
}

/**
 * Whether a paired device's session may still sign in: one acting as a personal administrator, or a
 * child's phone (`me`) signed in for its family group, which acts as no account. A child's phone whose
 * group is gone has nothing to sign in for.
 */
export function deviceMaySignIn(session: {
  account: Pick<Account, "kind" | "isAdmin"> | null;
  device: { clientType: string; accountId: string | null; groupId: string | null } | null;
}): boolean {
  if (isGroupDevice(session.device)) return !session.account && !session.device.accountId && Boolean(session.device.groupId);
  return mayPairAs(session.account);
}

/** The username a child's phone's session carries: it has no account, so the device names it. */
export function meSessionUsername(deviceId: string): string {
  return `device:${deviceId}`;
}

export async function authenticate(usernameRaw: string, password: string, ip: string) {
  const username = usernameRaw.trim().toLowerCase();
  if (!username || !password) {
    return { ok: false as const, status: 400 as const, code: "invalid_request", message: say("errors.signInFields") };
  }
  const attempt = (await isThrottled(username, ip)) ? null : await startAttempt(username, ip);
  if (!attempt) {
    return {
      ok: false as const,
      status: 429 as const,
      code: "throttled",
      message: say("errors.signInThrottled"),
    };
  }

  await ensureRecoveryAccount();
  const account = await prisma().account.findUnique({ where: { username } });

  let valid = false;
  if (username === RECOVERY_USERNAME) {
    const expected = recoveryPassword();
    valid = expected.length === password.length && safeEqual(password, expected);
  } else if (account?.passwordHash && account.kind === AccountKind.personal) {
    valid = await verifyPassword(account.passwordHash, password);
  }

  // A non-administrator's right password still counts as a failure, so the refusal below cannot be
  // used to test passwords past the throttle.
  await prisma().loginAttempt.updateMany({ where: { id: attempt }, data: { success: valid && isAdministratorAccount(account), accountId: account?.id } });
  if (!valid || !account) {
    return { ok: false as const, status: 401 as const, code: "invalid_credentials", message: say("errors.signInWrong") };
  }

  if (!isAdministratorAccount(account)) {
    return { ok: false as const, status: 403 as const, code: "administrator_account_required", message: say("errors.signInAdministratorsOnly") };
  }
  return { ok: true as const, account };
}

export async function createSession(input: {
  /** Null only for a child's phone (`me`), which signs in for its group. */
  accountId: string | null;
  username: string;
  kind: SessionKind;
  userAgent?: string | null;
  deviceId?: string | null;
}, db: Pick<ReturnType<typeof prisma>, "session"> = prisma()) {
  if (input.kind === SessionKind.bearer) {
    const bearer = bearerSessionData();
    await db.session.create({
      data: { ...bearer.data, kind: input.kind, accountId: input.accountId, username: input.username, userAgent: input.userAgent ?? undefined, deviceId: input.deviceId ?? undefined },
    });
    return { raw: bearer.token, expiresAt: bearer.expiresAt, refresh: bearer.refreshToken, refreshExpiresAt: bearer.refreshExpiresAt, csrf: randomToken(24) };
  }
  const raw = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({
    data: {
      tokenHash: sha256(raw),
      kind: input.kind,
      accountId: input.accountId,
      username: input.username,
      expiresAt,
      userAgent: input.userAgent ?? undefined,
      deviceId: input.deviceId ?? undefined,
    },
  });
  return { raw, expiresAt, refresh: null, refreshExpiresAt: null, csrf: randomToken(24) };
}

/**
 * Signs a browser in as an account whose password was just checked. Holding the account's row makes a new
 * password, or the account's removal, wait and then end this session too. Null when one of those came
 * first, or the account stopped being an administrator.
 */
export async function createBrowserSession(account: Account, userAgent: string | null) {
  return prisma().$transaction(async (db) => {
    const [held] = await db.$queryRaw<{ passwordHash: string | null }[]>`SELECT "passwordHash" FROM "Account" WHERE "id" = ${account.id} AND "isAdmin" FOR SHARE`; // not shown: a database query
    if (!held || held.passwordHash !== account.passwordHash) return null;
    return createSession({ accountId: account.id, username: account.username, kind: SessionKind.cookie, userAgent }, db);
  });
}

/**
 * A paired device's token pair: an access token that lives an hour and the refresh token that
 * renews it. Only their hashes are stored; the raw values are returned to the device once. A device
 * that names its app version gets tokens that carry it (src/server/device-token.ts).
 */
export function bearerSessionData(now = new Date(), appVersion?: string | null) {
  const token = newDeviceToken(appVersion);
  const refreshToken = newDeviceToken(appVersion);
  const expiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
  return {
    token,
    refreshToken,
    expiresAt,
    refreshExpiresAt,
    data: { tokenHash: sha256(token), expiresAt, refreshTokenHash: sha256(refreshToken), refreshExpiresAt },
  };
}

export type RefreshResult =
  | { ok: true; session: SessionView; token: string; refreshToken: string; refreshExpiresAt: Date }
  | { ok: false; code: "invalid_refresh" | "refresh_reused" | "agent_remote" | "home_assistant_remote"; message: Message };

/** The code and message remote access refuses a device that connects from the home network only with. */
export function remoteRefusal(clientType: string) {
  const { code } = homeNetworkRefusal(clientType);
  return { code, message: code === "agent_remote" ? say("errors.agentRemote") : say("errors.homeAssistantRemote") };
}

const INVALID_REFRESH = { ok: false as const, code: "invalid_refresh" as const, message: say("errors.refreshTokenInvalid") };

/**
 * A replaced refresh token is honoured until its successor pair is used: the deadline starts at the
 * end of the refresh window and is cut to a few seconds the first time the new bearer or refresh
 * token is presented. A deadline still beyond that grace means the new pair was never used.
 */
function awaitingUse(previousRefreshUntil: Date | null, now: Date) {
  return Boolean(previousRefreshUntil && previousRefreshUntil.getTime() > now.getTime() + REFRESH_REUSE_GRACE_MS);
}

/**
 * Trades a refresh token for a new token pair. The old bearer stops working at once; the refresh
 * token just replaced keeps working until the device uses the pair that replaced it, and for a few seconds
 * after: a device that lost the response (a timeout over a slow tunnel, or iOS suspending the app
 * mid-request) refreshes with it again and gets another pair, however much later it does. Once the
 * new bearer has been used, a retry within seconds is honoured once and any later use of the
 * replaced token means a copy exists, so the whole sign-in is revoked. Once the new refresh token
 * has been used, the replaced one is simply invalid.
 */
export async function refreshSession(
  refreshToken: string,
  options: { tunnelled?: boolean; now?: Date; reread?: boolean; appVersion?: string | null; address?: HomeAddress | null } = {},
): Promise<RefreshResult> {
  const now = options.now ?? new Date();
  const presented = sha256(refreshToken);
  const include = { account: true, device: { include: { group: { select: { name: true } } } } } as const;
  let session = await prisma().session.findUnique({ where: { refreshTokenHash: presented }, include });
  let current = presented;
  // Whether the replaced token's pair was never used, so the device may simply have lost it.
  let unconfirmed = false;
  let grace = false;
  if (!session) {
    const replaced = await prisma().session.findUnique({ where: { previousRefreshHash: presented }, include });
    if (!replaced) return INVALID_REFRESH;
    if (!replaced.previousRefreshUntil || replaced.previousRefreshUntil <= now) {
      await prisma().session.updateMany({ where: { id: replaced.id, revokedAt: null }, data: { revokedAt: now } });
      return { ok: false, code: "refresh_reused", message: say("errors.refreshTokenReused") };
    }
    session = replaced;
    current = replaced.refreshTokenHash!;
    grace = true;
    unconfirmed = awaitingUse(replaced.previousRefreshUntil, now);
  }
  if (session.revokedAt || session.kind !== SessionKind.bearer || !session.refreshExpiresAt || session.refreshExpiresAt <= now || !session.device || session.device.revokedAt) return INVALID_REFRESH;
  // A device acting as an adult who is no longer an administrator, or as the recovery account, or a
  // child's phone whose group is gone, has no sign-in to renew.
  if (!deviceMaySignIn(session)) return INVALID_REFRESH;
  // Remote access is for the household's phones and for rules-only and read-only agents; Home
  // Assistant and an agent with full access renew from the home network or not at all.
  if (homeNetworkRefused(session.device, { tunnelled: options.tunnelled ?? false })) return { ok: false, ...remoteRefusal(session.device.clientType) };

  // An app that names no version is one before 2.0, and gets bare tokens. A Watch or the app's Siri
  // sign-in (or FamilyFi Me's Watch) built before 2.3.0 names none when it refreshes: it keeps the
  // version of the app that set it up.
  const companion = session.device.clientType === "app-watch" || session.device.clientType === "app-controls" || session.device.clientType === "me-watch";
  const appVersion = options.appVersion ?? (companion ? deviceTokenAppVersion(refreshToken) : null);
  const next = bearerSessionData(now, appVersion);
  const rotated = await prisma().session.updateMany({
    // A retry of the replaced token rotates only if its window is still the one read here.
    where: { id: session.id, refreshTokenHash: current, revokedAt: null, ...(grace ? { previousRefreshUntil: session.previousRefreshUntil } : {}) },
    data: {
      ...next.data,
      // The token presented stays good until the device uses the pair it gets now. A retry in the
      // seconds after that pair was used closes the window, so then it is honoured only once.
      previousRefreshHash: presented,
      previousRefreshUntil: !grace || unconfirmed ? next.refreshExpiresAt : now,
    },
  });
  if (rotated.count !== 1) {
    // A retry that lost only to the new bearer's first use cutting the window is read again, once,
    // under the cut window: the tokens did not rotate, so it is not refused as invalid.
    if (grace && !options.reread) {
      const after = await prisma().session.findUnique({ where: { id: session.id }, select: { refreshTokenHash: true, previousRefreshUntil: true } });
      if (after?.refreshTokenHash === current && after.previousRefreshUntil?.getTime() !== session.previousRefreshUntil?.getTime()) {
        return refreshSession(refreshToken, { ...options, reread: true });
      }
    }
    return INVALID_REFRESH;
  }
  // An app that names its version records it; one that does not (before 2.0, or a Watch built before 2.3.0) leaves it as it was.
  await prisma().pairedDevice.update({
    where: { id: session.device.id },
    data: { lastSeenAt: now, quietAlertedAt: null, ...(options.appVersion ? { appVersion: options.appVersion } : {}) },
  });
  // An app opened after an hour away refreshes first: note where it called from here too.
  await noteNetworkAddress(session.device, options.address ?? null);
  return { ok: true, session: { username: session.username, expiresAt: next.expiresAt, account: session.account, device: session.device }, token: next.token, refreshToken: next.refreshToken, refreshExpiresAt: next.refreshExpiresAt };
}

/** The session token a request carries, and whether it came as a bearer: its bearer, or else its session cookie. */
async function presentedToken(request: Request): Promise<{ raw: string; bearer: boolean } | undefined> {
  const header = request.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) return { raw: header.slice(7).trim(), bearer: true }; // not shown: an HTTP header
  let raw = cookieValue(request.headers.get("cookie"), SESSION_COOKIE);
  if (!raw) {
    try {
      raw = (await cookies()).get(SESSION_COOKIE)?.value;
    } catch {
      raw = undefined;
    }
  }
  return raw ? { raw, bearer: false } : undefined;
}

export async function readSessionFromRequest(request: Request) {
  const presented = await presentedToken(request);
  if (!presented) return null;
  const { raw } = presented;
  const session = await prisma().session.findUnique({
    where: { tokenHash: sha256(raw) },
    include: { account: true, device: { include: { group: { select: { name: true } } } } },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || (session.kind === SessionKind.bearer && (!session.device || session.device.revokedAt))) return null;
  // A browser's session lives in its cookie. Sent as a bearer it would pass the tunnel, which strips cookies only.
  if (presented.bearer && session.kind !== SessionKind.bearer) return null;
  // Only administrators use FamilyFi; demotion ends their sessions, and this refuses any left over.
  if (session.account && !isAdministratorAccount(session.account)) return null;
  // No paired device acts as the recovery account; one left over from before that rule is refused. A
  // child's phone acts as no account, and is refused once its group is gone.
  if (session.device && !deviceMaySignIn(session)) return null;
  if (session.kind === SessionKind.bearer && awaitingUse(session.previousRefreshUntil, new Date())) {
    // The device received the pair its last refresh issued, so the token that refresh replaced is spent.
    // Only while the row still holds this bearer: a refresh committed meanwhile has a pair not yet used.
    const until = new Date(Date.now() + REFRESH_REUSE_GRACE_MS);
    await prisma().session.updateMany({ where: { id: session.id, tokenHash: session.tokenHash, previousRefreshUntil: { gt: until } }, data: { previousRefreshUntil: until } });
  }
  if (session.device && (!session.device.lastSeenAt || session.device.lastSeenAt < new Date(Date.now() - 15 * 60 * 1000))) {
    // Heard from again: a child's phone told as quiet can be told again next time.
    await prisma().pairedDevice.update({ where: { id: session.device.id }, data: { lastSeenAt: new Date(), quietAlertedAt: null } });
    // And, from the home network, which device on it this is now.
    await noteNetworkAddress(session.device, homeNetworkAddress(request));
  }
  // The app version the bearer carries, read from the token itself; null for a bare one.
  return Object.assign(session, { appVersion: presented.bearer ? deviceTokenAppVersion(raw) : null });
}

/** What `toPublicSession` reads: the session, its account, and for a child's phone its group. */
export type SessionView = {
  username: string;
  expiresAt: Date;
  account: { displayName: string; kind: AccountKind } | null;
  device?: { clientType: string; groupId?: string | null; group?: { id?: string; name: string } | null } | null;
};

export function toPublicSession(session: SessionView): PublicSession {
  // A child's phone has no account: it is named for the person (family group) it signs in for.
  if (isGroupDevice(session.device) && !session.account) {
    const personId = session.device.groupId ?? session.device.group?.id;
    return {
      username: session.username,
      displayName: session.device.group?.name ?? "",
      kind: "person",
      expiresAt: session.expiresAt.toISOString(),
      ...(personId ? { personId } : {}),
    };
  }
  return {
    username: session.username,
    displayName: session.account?.displayName ?? "Recovery admin", // not shown: the recovery account's name, English for everyone
    kind: session.account?.kind === AccountKind.personal ? "personal" : "recovery",
    expiresAt: session.expiresAt.toISOString(),
  };
}

export async function requireSession(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) return { session: null, error: jsonError(request, 401, "unauthenticated", say("errors.signInRequired")) };
  const device = session.device;
  if (device) {
    if (homeNetworkRefused(device, { tunnelled: request.headers.get(TUNNEL_HEADER) === "tunnel" })) {
      const refusal = remoteRefusal(device.clientType);
      return { session: null, error: jsonError(request, 403, refusal.code, refusal.message) };
    }
    const refused = deviceScopeRefusal(device, request.method, new URL(request.url).pathname);
    if (refused) return { session: null, error: jsonCaughtError(request, refused) };
  }
  return { session, error: null };
}

/** The session a guard hands its handler: the row with its account and paired device. */
export type SignedInSession = NonNullable<Awaited<ReturnType<typeof requireSession>>["session"]>;

/** The 403 a paired device gets for a call its scope does not cover, or null when it may make it. */
export function deviceScopeRefusal(
  device: { id: string; clientType: string; scope: string },
  method: string,
  path: string,
): ApiError | null {
  if (deviceRouteAllowed({ clientType: device.clientType, scope: device.scope, deviceId: device.id, method, path })) return null;
  // Signed in but not allowed: 403, never 401, which clients read as "renew or sign in again".
  if (device.clientType === "home-assistant") {
    return new ApiError(403, "home_assistant_scope", say("errors.homeAssistantScope"));
  }
  if (device.clientType === "agent") {
    return new ApiError(403, "agent_scope", say("errors.agentScope"));
  }
  if (signsInForGroup(device.clientType)) {
    return new ApiError(403, "me_scope", say("errors.meScope"));
  }
  if (device.clientType === "app-controls") {
    return new ApiError(403, "app_scope", say("errors.controlsScope"));
  }
  return new ApiError(403, "watch_scope", say("errors.watchScope"));
}

export { originAllowed };

export async function requireCsrf(request: Request) {
  if (!originAllowed(request)) {
    return jsonError(request, 403, "forbidden_origin", say("errors.originNotAllowed"));
  }
  if (request.headers.get("authorization")?.toLowerCase().startsWith("bearer ")) { // not shown: an HTTP header
    return null;
  }
  let cookie = cookieValue(request.headers.get("cookie"), CSRF_COOKIE);
  if (!cookie) {
    try {
      cookie = (await cookies()).get(CSRF_COOKIE)?.value;
    } catch {
      cookie = undefined;
    }
  }
  const header = request.headers.get(CSRF_HEADER);
  if (!cookie || !header || !safeEqual(cookie, header)) {
    return jsonError(request, 403, "csrf", say("errors.csrf"));
  }
  return null;
}

/**
 * Signs out the session the request carries, even when its bearer has expired: a paired device's
 * refresh token lives on the same row and must end with it.
 */
export async function revokeSession(request: Request) {
  const presented = await presentedToken(request);
  if (!presented) return;
  // As for reading one: a browser's session is signed out only through its cookie.
  const kind = presented.bearer ? { kind: SessionKind.bearer } : {};
  await prisma().session.updateMany({ where: { tokenHash: sha256(presented.raw), revokedAt: null, ...kind }, data: { revokedAt: new Date() } });
}

export async function revokeAccountSessions(accountId: string, db: Pick<ReturnType<typeof prisma>, "session"> = prisma()) {
  await db.session.updateMany({
    where: { accountId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export { CSRF_COOKIE, SESSION_COOKIE, cookieOptions as sessionCookieOptions };
