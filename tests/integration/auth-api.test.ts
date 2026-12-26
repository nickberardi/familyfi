import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccountKind, FamilyRole, GroupKind } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { POST as logout } from "@/app/api/v1/auth/logout/route";
import { GET as session } from "@/app/api/v1/auth/session/route";
import { GET as listAccounts, POST as createAccount } from "@/app/api/v1/accounts/route";
import { DELETE as deleteAccount, PUT as updateAccount } from "@/app/api/v1/accounts/[id]/route";
import { PUT as setPassword } from "@/app/api/v1/accounts/[id]/password/route";
import { GET as getHealth } from "@/app/api/v1/health/route";
import { authenticate, hashPassword, settleRecoveryPassword } from "@/server/auth";
import { prisma } from "@/server/db";
import { publicAccount } from "@/server/accounts";
import { refreshUpdateCheck } from "@/server/update-check";
import { APP_VERSION } from "@/lib/version";
import { CSRF_HEADER, LOGIN_MAX_FAILURES, SESSION_COOKIE } from "@/lib/constants";
import { cookieValue } from "@/lib/cookie";
import { authFromLogin, request } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { bearer, pairPhone } from "../helpers/pairing";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

async function browserLogin(username = "admin", password = PASSWORD) {
  const response = await login(
    request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password, client: "browser" }),
    }),
  );
  return { response, auth: response.ok ? authFromLogin(response) : null };
}

/** A paired phone's bearer: pairing signs it in, as the adult its invite names. */
async function pairedPhoneLogin() {
  const { auth: admin } = await browserLogin();
  const claim = await pairPhone(admin!);
  return { auth: bearer(claim.token) };
}

describe("auth and accounts API", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(async () => {
    await prisma().loginAttempt.deleteMany();
  });

  it("serves non-secret health", async () => {
    const response = await getHealth(request("/api/v1/health"));
    const body = (await response.json()) as { status: string; db: string; version: string; update: { status: string; available: boolean | null } };
    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.update).toMatchObject({ status: "pending", available: null });
    expect(JSON.stringify(body)).not.toMatch(/password|ciphertext|FAMILYFI_DEFAULT_PASSWORD/i);
  });

  it("exposes successful and failed GitHub update checks without changing readiness", async () => {
    await refreshUpdateCheck({
      fetchImpl: async () => new Response(JSON.stringify([{ tag_name: `v${APP_VERSION}` }])),
    });
    const current = await getHealth(request("/api/v1/health"));
    expect(current.status).toBe(200);
    await expect(current.json()).resolves.toMatchObject({
      status: "ok",
      update: { status: "ok", available: false, latestVersion: APP_VERSION },
    });

    await refreshUpdateCheck({
      fetchImpl: async () => new Response(JSON.stringify([{ tag_name: "v999.0.0", prerelease: false }])),
      now: () => new Date("2026-09-22T12:00:00.000Z"),
    });
    const available = await getHealth(request("/api/v1/health"));
    expect(available.status).toBe(200);
    await expect(available.json()).resolves.toMatchObject({
      status: "ok",
      update: { status: "ok", available: true, latestVersion: "999.0.0" },
    });

    await refreshUpdateCheck({ fetchImpl: async () => new Response("rate limited", { status: 429 }) });
    const failed = await getHealth(request("/api/v1/health"));
    expect(failed.status).toBe(200);
    await expect(failed.json()).resolves.toMatchObject({
      status: "ok",
      update: { status: "error", available: null, error: "GitHub release check returned HTTP 429." },
    });
  });

  it("signs in recovery admin with cookies and CSRF", async () => {
    const { response, auth } = await browserLogin();
    expect(response.status).toBe(200);
    const me = await session(request("/api/v1/auth/session", { auth: auth! }));
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ session: { username: "admin", kind: "recovery" } });
  });

  it("rejects cookie mutations without CSRF and accepts bearer without it", async () => {
    const { auth } = await browserLogin();
    const noCsrf = await logout(
      request("/api/v1/auth/logout", {
        method: "POST",
        headers: { cookie: auth!.cookie, origin: "http://familyfi.test", host: "familyfi.test" },
      }),
    );
    expect(noCsrf.status).toBe(403);

    const { auth: native } = await pairedPhoneLogin();
    const listed = await listAccounts(request("/api/v1/accounts", { auth: native! }));
    expect(listed.status).toBe(200);
    const accounts = (await listed.json()) as { accounts: ReturnType<typeof publicAccount>[] };
    expect(accounts.accounts.some((row) => row.username === "admin" && row.recovery)).toBe(true);
    expect(JSON.stringify(accounts)).not.toContain("passwordHash");
  });

  it("refuses a browser's session token sent as a bearer, which the tunnel would pass", async () => {
    const { auth } = await browserLogin();
    const token = cookieValue(auth!.cookie, SESSION_COOKIE)!;
    const asBearer = await session(request("/api/v1/auth/session", { auth: { cookie: "", csrf: "", token } }));
    expect(asBearer.status).toBe(401);
    // Nor can it sign that browser out.
    expect((await logout(request("/api/v1/auth/logout", { method: "POST", auth: { cookie: "", csrf: "", token } }))).status).toBe(200);
    const asCookie = await session(request("/api/v1/auth/session", { auth: auth! }));
    expect(asCookie.status).toBe(200);
  });

  it("refuses a phone's password sign-in: phones join by pairing", async () => {
    const refused = await login(request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: PASSWORD, client: "native" }) }));
    expect(refused.status).toBe(400);
  });

  it("revokes a paired phone's bearer on logout", async () => {
    const { auth } = await pairedPhoneLogin();
    const out = await logout(request("/api/v1/auth/logout", { method: "POST", auth: auth! }));
    expect(out.status).toBe(200);
    const me = await session(request("/api/v1/auth/session", { auth: auth! }));
    expect(me.status).toBe(401);
  });

  it("refuses to create, edit, or delete the recovery admin", async () => {
    const { auth } = await browserLogin();
    const adult = await prisma().group.create({
      data: { kind: GroupKind.family, name: "Nick", familyRole: FamilyRole.adult },
    });
    const taken = await createAccount(
      request("/api/v1/accounts", {
        method: "POST",
        auth: auth!,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: "admin",
          displayName: "Nope",
          password: "abcdefgh",
          groupId: adult.id,
        }),
      }),
    );
    expect(taken.status).toBe(400);

    const recovery = await prisma().account.findUniqueOrThrow({ where: { username: "admin" } });
    const edit = await updateAccount(
      request(`/api/v1/accounts/${recovery.id}`, {
        method: "PUT",
        auth: auth!,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: "Hack" }),
      }),
      { params: Promise.resolve({ id: recovery.id }) },
    );
    expect(edit.status).toBe(409);
    const removed = await deleteAccount(request(`/api/v1/accounts/${recovery.id}`, { method: "DELETE", auth: auth! }), {
      params: Promise.resolve({ id: recovery.id }),
    });
    expect(removed.status).toBe(409);
  });

  it("creates a personal adult, then revokes sessions when the password changes", async () => {
    const { auth: admin } = await browserLogin();
    const adult = await prisma().group.create({
      data: { kind: GroupKind.family, name: "Nick", familyRole: FamilyRole.adult },
    });
    const created = await createAccount(
      request("/api/v1/accounts", {
        method: "POST",
        auth: admin!,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: "nick",
          displayName: "Nick",
          password: "personal-pass",
          groupId: adult.id,
        }),
      }),
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as { account: { id: string }; change: { changeId: string } };
    expect(body.change.changeId).toBeTruthy();

    const { auth: personal } = await browserLogin("nick", "personal-pass");
    expect(personal).toBeTruthy();

    const rotated = await setPassword(
      request(`/api/v1/accounts/${body.account.id}/password`, {
        method: "PUT",
        auth: admin!,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "personal-pass-2" }),
      }),
      { params: Promise.resolve({ id: body.account.id }) },
    );
    expect(rotated.status).toBe(200);
    const stale = await session(request("/api/v1/auth/session", { auth: personal! }));
    expect(stale.status).toBe(401);

    const child = await prisma().group.create({
      data: { kind: GroupKind.family, name: "Betsy", familyRole: FamilyRole.child },
    });
    const childLogin = await createAccount(
      request("/api/v1/accounts", {
        method: "POST",
        auth: admin!,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: "betsy",
          displayName: "Betsy",
          password: "abcdefgh",
          groupId: child.id,
        }),
      }),
    );
    expect(childLogin.status).toBe(400);
  });

  it("throttles repeated failed logins", async () => {
    for (let i = 0; i < 5; i += 1) {
      await login(
        request("/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ username: "admin", password: "wrong-password-1", client: "browser" }),
        }),
      );
    }
    const blocked = await login(
      request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }),
      }),
    );
    expect(blocked.status).toBe(429);
  });

  it("does not return hashes from a direct password update helper", async () => {
    await prisma().account.update({
      where: { username: "admin" },
      data: { passwordHash: await hashPassword("not-used-for-recovery") },
    });
    const listed = await listAccounts(
      request("/api/v1/accounts", { auth: (await browserLogin()).auth! }),
    );
    expect(JSON.stringify(await listed.json())).not.toContain("$argon");
    expect(listed.headers.get(CSRF_HEADER)).toBeNull();
  });

  it("signs in administrators only, and signs an adult out when they stop being one", async () => {
    const { auth: admin } = await browserLogin();
    const adult = await prisma().account.create({ data: { username: "sam", displayName: "Sam", kind: AccountKind.personal, isAdmin: false, passwordHash: await hashPassword("sam-password-1") } });
    const refused = await browserLogin("sam", "sam-password-1");
    expect(refused.response.status).toBe(403);
    expect(((await refused.response.json()) as { error: { code: string } }).error.code).toBe("administrator_account_required");
    expect(refused.auth).toBeNull();
    // The right password still counts as a failed attempt, so the refusal cannot test passwords past the throttle.
    expect((await prisma().loginAttempt.findFirstOrThrow({ where: { username: "sam" } })).success).toBe(false);

    await prisma().account.update({ where: { id: adult.id }, data: { isAdmin: true } });
    const { auth: sam } = await browserLogin("sam", "sam-password-1");
    expect((await session(request("/api/v1/auth/session", { auth: sam! }))).status).toBe(200);
    const demoted = await updateAccount(
      request(`/api/v1/accounts/${adult.id}`, { method: "PUT", auth: admin!, headers: { "content-type": "application/json" }, body: JSON.stringify({ isAdmin: false }) }),
      { params: Promise.resolve({ id: adult.id }) },
    );
    expect(demoted.status).toBe(200);
    expect((await session(request("/api/v1/auth/session", { auth: sam! }))).status).toBe(401);
  });

  it("refuses a session left over for an adult who is no longer an administrator", async () => {
    await prisma().account.create({ data: { username: "sam", displayName: "Sam", kind: AccountKind.personal, isAdmin: true, passwordHash: await hashPassword("sam-password-1") } });
    const { auth: sam } = await browserLogin("sam", "sam-password-1");
    // Demoted behind the API's back: its session is still on record, but no longer honoured.
    await prisma().account.update({ where: { username: "sam" }, data: { isAdmin: false } });
    expect((await session(request("/api/v1/auth/session", { auth: sam! }))).status).toBe(401);
  });

  it("signs the recovery admin out everywhere when its password changes, and only then", async () => {
    expect(await settleRecoveryPassword()).toBe(false);
    const { auth } = await browserLogin("admin", PASSWORD);
    // A restart with the same password keeps the session.
    expect(await settleRecoveryPassword()).toBe(false);
    expect((await session(request("/api/v1/auth/session", { auth: auth! }))).status).toBe(200);

    process.env.FAMILYFI_DEFAULT_PASSWORD = "a-new-recovery-password";
    try {
      expect(await settleRecoveryPassword()).toBe(true);
      expect((await session(request("/api/v1/auth/session", { auth: auth! }))).status).toBe(401);
      expect((await browserLogin("admin", "a-new-recovery-password")).auth).toBeTruthy();
      expect(await settleRecoveryPassword()).toBe(false);
    } finally {
      process.env.FAMILYFI_DEFAULT_PASSWORD = PASSWORD;
    }
  });
});

describe("sign-in throttling on the public demo", () => {
  const mode = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(() => {
    if (mode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = mode;
  });

  async function failFrom(ip: string) {
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await authenticate("admin", "wrong-password", ip);
  }

  it("asks for both fields when one is blank, and counts no failure", async () => {
    for (const [username, password] of [["  ", PASSWORD], ["admin", ""]]) {
      const { response } = await browserLogin(username, password);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "invalid_request", message: "Username and password are required." } });
    }
    expect(await prisma().loginAttempt.count()).toBe(0);
  });

  it("lets other visitors in after one address fails the shared login repeatedly", async () => {
    process.env.FAMILYFI_MODE = "demo";
    await failFrom("203.0.113.1");
    expect(await authenticate("admin", "wrong-password", "203.0.113.1")).toMatchObject({ status: 429 });
    expect(await authenticate("admin", PASSWORD, "203.0.113.2")).toMatchObject({ ok: true });
  });

  it("keeps counting an address that claims a new X-Forwarded-For on every attempt", async () => {
    process.env.FAMILYFI_MODE = "demo";
    // FamilyFi's server appends the address that connected (192.0.2.10); the entry before it is the visitor's claim.
    const attempt = (claimed: string, password: string) =>
      login(
        request("/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": `${claimed}, 192.0.2.10` },
          body: JSON.stringify({ username: "admin", password, client: "browser" }),
        }),
      );
    for (let i = 1; i <= LOGIN_MAX_FAILURES; i++) await attempt(`198.51.100.${i}`, "wrong-password");
    expect((await attempt("198.51.100.99", PASSWORD)).status).toBe(429);
  });

  it("still limits a username across addresses outside the demo", async () => {
    await failFrom("203.0.113.1");
    expect(await authenticate("admin", PASSWORD, "203.0.113.2")).toMatchObject({ status: 429 });
  });
});
