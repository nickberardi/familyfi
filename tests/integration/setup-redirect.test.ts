import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { resetDatabase } from "../helpers/db";

/**
 * Home is where a browser lands: a household with no gateway yet starts with first-time setup,
 * signed in or not, and every other household opens on Setup while it has steps left, else on
 * Family, or sign-in without a session.
 * Setup is open before sign-in only until the household has a gateway.
 */
let sessionCookie: string | undefined;
let host = "192.168.1.10:7001";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (sessionCookie ? { value: sessionCookie } : undefined) }),
  headers: async () => new Headers({ host }),
}));
// The pages' client components draw with React Native primitives; only what the pages hand them matters here.
vi.mock("@/components/setup/SetupFlow", () => ({ SetupFlow: () => null }));
vi.mock("@/components/SignInForm", () => ({ SignInForm: () => null }));
vi.mock("@/components/ui/Logo", () => ({ Logo: () => null }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

const { default: Home } = await import("@/app/page");
const { default: SetupPage } = await import("@/app/setup/page");
const { default: LoginPage } = await import("@/app/login/page");
const { recoveryPassword } = await import("@/server/env");
const { SignInForm } = await import("@/components/SignInForm");

/** Where a page redirects, or what it rendered when it did not. */
async function visit(page: (props: { searchParams: Promise<{ draft?: string }> }) => Promise<unknown>, query: { draft?: string } = {}): Promise<string | { props: Record<string, unknown> }> {
  try {
    return (await page({ searchParams: Promise.resolve(query) })) as { props: Record<string, unknown> };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("redirect:")) return error.message.slice("redirect:".length);
    throw error;
  }
}

async function landing(): Promise<string> {
  const result = await visit(Home);
  if (typeof result !== "string") throw new Error("Home did not redirect.");
  return result;
}

const saveGateway = () => prisma().household.update({ where: { id: "default" }, data: { unifiKeyLastFour: "abcd" } });

describe("home", () => {
  beforeEach(async () => {
    await resetDatabase();
    sessionCookie = "signed-in";
  });

  it("sends a household with no gateway key to setup", async () => {
    expect(await landing()).toBe("/setup");
  });

  it("opens Setup once a gateway key is saved, while the household has steps left", async () => {
    await saveGateway();
    expect(await landing()).toBe("/finish-setup");
  });

  it("opens Family once every Setup step is done or skipped", async () => {
    await saveGateway();
    await prisma().household.update({
      where: { id: "default" },
      data: { setupSteps: { timezone: "done", devices: "done", privateAddresses: "done", protection: "skipped", logins: "skipped", phone: "skipped" } },
    });
    expect(await landing()).toBe("/family");
  });

  it("sends a new install to setup before anyone has signed in", async () => {
    sessionCookie = undefined;
    expect(await landing()).toBe("/setup");
  });

  it("sends a browser with no session to sign in once a gateway key is saved", async () => {
    await saveGateway();
    sessionCookie = undefined;
    expect(await landing()).toBe("/login");
  });
});

describe("setup before sign-in", () => {
  beforeEach(async () => {
    await resetDatabase();
    sessionCookie = undefined;
    host = "192.168.1.10:7001";
  });

  it("hands a new install the admin password, and sign-in sends it to setup", async () => {
    expect(await visit(SetupPage)).toMatchObject({ props: { signedIn: false, password: recoveryPassword() } });
    expect(await visit(LoginPage)).toBe("/setup");
  });

  it("hands the password over only at a home network address, and sign-in asks for it elsewhere", async () => {
    // A website that points its own name at FamilyFi, so a page in this browser could read setup.
    host = "familyfi.attacker.example";
    expect(await visit(SetupPage)).toBe("/login");
    expect(typeof (await visit(LoginPage))).toBe("object");
    host = "familyfi.local";
    expect(await visit(SetupPage)).toMatchObject({ props: { password: recoveryPassword() } });
  });

  it("closes once a gateway key is saved, and never carries the password again", async () => {
    await saveGateway();
    expect(await visit(SetupPage)).toBe("/login");
    // A cookie that names no session is not signed in.
    sessionCookie = "not-a-session";
    expect(await visit(SetupPage)).toBe("/login");
    expect(typeof (await visit(LoginPage))).toBe("object");
  });
});

/** The props the sign-in page hands its form. */
function signInFormProps(node: unknown): Record<string, unknown> | undefined {
  if (!node || typeof node !== "object") return undefined;
  const element = node as { type?: unknown; props?: { children?: unknown } & Record<string, unknown> };
  if (element.type === SignInForm) return element.props;
  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = signInFormProps(child);
    if (found) return found;
  }
  return undefined;
}

describe("sign-in on the public demo", () => {
  const mode = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    await resetDatabase();
    sessionCookie = undefined;
  });

  afterEach(() => {
    if (mode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = mode;
  });

  it("fills in the shared demo login for every visitor", async () => {
    process.env.FAMILYFI_MODE = "demo";
    // The seed administrator, not the recovery admin: no phone pairs as the recovery admin.
    expect(signInFormProps(await visit(LoginPage))).toEqual({ demoLogin: { username: "nick", password: recoveryPassword() } });
  });

  it.each(["prod", "dev", "test"])("never carries the password in %s mode", async (value) => {
    process.env.FAMILYFI_MODE = value;
    await saveGateway();
    const page = await visit(LoginPage);
    expect(signInFormProps(page)).toEqual({ demoLogin: undefined });
    expect(JSON.stringify(page)).not.toContain(recoveryPassword());
  });

  it("keeps the shared draft rule a link was for, to open once signed in", async () => {
    await saveGateway();
    expect(signInFormProps(await visit(LoginPage, { draft: "abc" }))).toMatchObject({ draft: "abc" });
  });
});
