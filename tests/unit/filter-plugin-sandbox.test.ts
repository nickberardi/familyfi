/**
 * Third-party plugin isolation: a plugin in its own process reaches only the hosts it declares,
 * over FamilyFi's client, and sees only its own credentials. The plugin in
 * tests/fixtures/filter-plugins/escape.mjs tries every way out it can and reports what it got.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HostedPlugin } from "@/server/filters/adapters";
import { declaredHost, inspectPlugin, startSandboxedPlugin } from "@/server/filters/sandbox";

const fixture = (name: string) => readFileSync(path.join(process.cwd(), "tests/fixtures/filter-plugins", name), "utf8");
let running: HostedPlugin | null = null;
afterEach(() => running?.close());

describe("third-party plugin sandbox", () => {
  it("lets a plugin reach only its declared hosts and see only its own credentials", async () => {
    process.env.FAMILYFI_ENCRYPTION_KEY ??= "a-secret-the-plugin-must-not-see";
    const requests: [string, boolean][] = [];
    const fetched: string[] = [];
    running = await startSandboxedPlugin({
      source: fixture("escape.mjs"),
      secrets: { token: "its-own-token" },
      fetcher: async (url) => {
        fetched.push(String(url));
        return new Response("ok", { status: 200 });
      },
      onRequest: (host, allowed) => requests.push([host, allowed]),
    });
    const status = await running.status();
    expect(status.kind).toBe("ok");
    const report = JSON.parse((status as { limits: { text: string }[] }).limits[0]!.text);
    expect(report.ownSecret).toBe("its-own-token");
    expect(report.declared).toEqual({ ok: true, value: 200 });
    expect(report.undeclaredThroughFamilyFi.ok).toBe(false);
    expect(report.plainHttp.ok).toBe(false);
    expect(report.directFetch.ok).toBe(false);
    expect(report.directSocket).toEqual({ ok: false, error: "ERR_ACCESS_DENIED" });
    // Empty, but for the variable macOS itself adds to every process.
    expect(report.environment.filter((name: string) => name !== "__CF_USER_TEXT_ENCODING")).toEqual([]);
    expect(report.encryptionKey).toBeNull();
    expect(report.envFile).toEqual({ ok: false, error: "ERR_ACCESS_DENIED" });
    expect(report.passwd).toEqual({ ok: false, error: "ERR_ACCESS_DENIED" });
    expect(report.childProcess.ok).toBe(false);
    // Only the declared host's request left FamilyFi.
    expect(fetched).toEqual(["https://filter.example/status"]);
    expect(requests).toEqual([
      ["filter.example", true],
      ["undeclared.example", false],
      ["filter.example", false],
    ]);
  });

  it("reads a plugin's manifest with no credentials", async () => {
    const manifest = await inspectPlugin(fixture("escape.mjs"));
    expect(manifest).toMatchObject({ id: "example.escape", interfaceVersion: 1, capabilities: { hosts: ["filter.example"] }, settings: { fields: [{ key: "token", kind: "secret" }] } });
  });

  it("refuses a plugin that can't start, by saying why", async () => {
    await expect(startSandboxedPlugin({ source: "export const nothing = 1;" })).rejects.toThrow(/failed to start: The plugin has no default export/);
    await expect(startSandboxedPlugin({ source: "process.exit(1);" })).rejects.toThrow(/stopped while starting/);
  });

  it("checks hosts exactly, over HTTPS only", () => {
    expect(declaredHost("https://Filter.Example/x", ["filter.example"])).toBe(true);
    expect(declaredHost("https://filter.example.evil/x", ["filter.example"])).toBe(false);
    expect(declaredHost("http://filter.example/x", ["filter.example"])).toBe(false);
    expect(declaredHost("not a url", ["filter.example"])).toBe(false);
  });
});
