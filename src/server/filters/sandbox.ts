/**
 * Third-party content filter plugins run in a process of their own (`scripts/runtime/filter-plugin-sandbox.mjs`),
 * held by Node's permission model: they can read only their own file, have no network of their own,
 * start no processes and see an empty environment. FamilyFi hands each one only its own settings and
 * credentials, and makes its requests for it, to the hosts it declared and no others.
 *
 * A plugin that crashes or stops answering is ended and stays ended: FamilyFi carries on, its
 * `status()` reads unreachable and its groups unknown (core case C17), and the next pass starts it again.
 */

import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { capabilitiesOf, checkInterfaceVersion, nameEntriesOf, type HostedPlugin, type PluginManifest, type PluginManifestV2 } from "./adapters";
import type { Capabilities } from "./plugin";
import type { ServiceStatus } from "./plugin";

// Read from disk at runtime (the image copies scripts/runtime), never bundled.
export const SANDBOX_RUNNER = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts/runtime/filter-plugin-sandbox.mjs");
const LOAD_TIMEOUT_MS = 10_000;
const CALL_TIMEOUT_MS = 30_000;

export type SandboxOptions = {
  /** The plugin: one ES module. */
  source: string;
  settings?: Record<string, string | boolean>;
  /** The plugin's own credentials, and only its own. */
  secrets?: Record<string, string>;
  /** How long one call may take before the plugin is ended as hung. */
  callTimeoutMs?: number;
  /** Makes the plugin's requests to its declared hosts; `fetch` unless a test stands in. */
  fetcher?: typeof fetch;
  /** Told each host the plugin asked for and whether it was let through. */
  onRequest?: (host: string, allowed: boolean) => void;
};

/** Whether `url` is on one of the plugin's declared hosts, over HTTPS. */
export function declaredHost(url: string, hosts: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && hosts.some((host) => host.toLowerCase() === parsed.hostname.toLowerCase());
}

/** The plugin written to a new private folder its process may read, and nowhere else. */
function pluginFile(source: string): { file: string; dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "familyfi-plugin-"));
  const file = path.join(dir, "plugin.mjs");
  writeFileSync(file, source, { mode: 0o600 });
  // The permission model checks real paths: the temporary directory is often behind a link.
  return { file: realpathSync(file), dir };
}

type Waiting = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Starts a plugin in its own process; rejects with a plain message when it can't be run. */
export async function startSandboxedPlugin(options: SandboxOptions): Promise<HostedPlugin> {
  const { file, dir } = pluginFile(options.source);
  const child: ChildProcess = fork(SANDBOX_RUNNER, [], {
    execArgv: ["--permission", `--allow-fs-read=${SANDBOX_RUNNER}`, `--allow-fs-read=${file}`],
    env: {} as NodeJS.ProcessEnv,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let ended: string | null = null;
  let nextCall = 0;
  const calls = new Map<number, Waiting>();
  const fetcher = options.fetcher ?? fetch;
  const end = (why: string) => {
    if (ended) return;
    ended = why;
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
    for (const waiting of calls.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(why));
    }
    calls.clear();
  };
  child.on("exit", () => end("The plugin stopped."));
  child.on("error", () => end("The plugin stopped."));

  const manifest = await new Promise<PluginManifest | PluginManifestV2>((resolve, reject) => {
    const timer = setTimeout(() => {
      end("The plugin didn't start in time.");
      reject(new Error("The plugin didn't start in time."));
    }, LOAD_TIMEOUT_MS);
    child.on("exit", () => {
      clearTimeout(timer);
      reject(new Error("The plugin stopped while starting."));
    });
    child.on("message", function loaded(message: { type?: string; manifest?: PluginManifest | PluginManifestV2; error?: string }) {
      if (message.type !== "loaded" && message.type !== "failed") return;
      clearTimeout(timer);
      child.off("message", loaded);
      if (message.type === "failed") {
        end("The plugin failed to start.");
        reject(new Error(`The plugin failed to start: ${message.error}`));
      } else resolve(message.manifest!);
    });
    child.send({ type: "load", path: file, settings: options.settings ?? {}, secrets: options.secrets ?? {} });
  });
  let capabilities: Capabilities;
  try {
    checkInterfaceVersion(manifest.interfaceVersion);
    // Version 2 says what it can do in its content filtering declaration (issue 618).
    if (manifest.interfaceVersion === 2) {
      const declaration = (manifest as PluginManifestV2).declarations?.content_filtering;
      if (!declaration) throw new Error("This plugin offers no content filtering.");
      capabilities = capabilitiesOf(declaration);
    } else capabilities = (manifest as PluginManifest).capabilities;
  } catch (error) {
    end("The plugin was refused.");
    throw error;
  }
  const v2 = manifest.interfaceVersion === 2;
  const hosts = capabilities?.hosts ?? [];

  child.on("message", async (message: { type?: string; id?: number; ok?: boolean; value?: unknown; error?: string; url?: string; init?: RequestInit }) => {
    if (message.type === "result") {
      const waiting = calls.get(message.id!);
      if (!waiting) return;
      calls.delete(message.id!);
      clearTimeout(waiting.timer);
      if (message.ok) waiting.resolve(message.value);
      else waiting.reject(new Error(message.error));
      return;
    }
    if (message.type === "fetch") {
      const url = message.url ?? "";
      const allowed = declaredHost(url, hosts);
      options.onRequest?.(URL.canParse(url) ? new URL(url).hostname : url, allowed);
      if (!allowed) {
        if (!ended) child.send({ type: "fetched", id: message.id, ok: false, error: "FamilyFi lets a plugin reach only the hosts it declares, over HTTPS." });
        return;
      }
      try {
        const response = await fetcher(url, { ...message.init, redirect: "manual" });
        const body = await response.text();
        if (!ended) child.send({ type: "fetched", id: message.id, ok: true, status: response.status, headers: Object.fromEntries(response.headers.entries()), body });
      } catch (error) {
        if (!ended) child.send({ type: "fetched", id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
  });

  const call = <T>(method: string, ...args: unknown[]): Promise<T> => {
    if (ended) return Promise.reject(new Error(ended));
    const id = ++nextCall;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => end("The plugin stopped answering."), options.callTimeoutMs ?? CALL_TIMEOUT_MS);
      calls.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      child.send({ type: "call", id, method, args });
    });
  };

  return {
    id: manifest.id,
    interfaceVersion: manifest.interfaceVersion,
    capabilities,
    ...(manifest.settings ? { settings: manifest.settings } : {}),
    // A version 2 provider plans name entries: each translated entry as one set.
    plan: (entries) => call("plan", v2 ? entries.flatMap(nameEntriesOf) : entries),
    // A plugin that crashed or hung can't say anything about the service: FamilyFi reads it as unreachable.
    status: () => call<ServiceStatus>("status").catch((error: Error): ServiceStatus => ({ kind: "unreachable", text: error.message })),
    observe: (group) => call<"observed" | "not_observed" | "unknown">("observe", group).catch(() => "unknown" as const),
    catalog: () => call("catalog"),
    manage: (place) => call("manage", place),
    list: () => call("list"),
    create: (policy) => call("create", policy),
    update: (id, policy) => call("update", id, policy),
    remove: (id, reason) => call("remove", id, reason),
    deregister: (reason) => call("deregister", reason),
    explain: (device, target) => call("explain", device, target),
    close: () => end("The plugin was closed."),
  };
}

/** What a plugin says about itself, read in its own process with no credentials, then ended. */
export async function inspectPlugin(source: string): Promise<PluginManifest> {
  const plugin = await startSandboxedPlugin({ source });
  plugin.close();
  return { id: plugin.id, interfaceVersion: plugin.interfaceVersion, capabilities: plugin.capabilities, ...(plugin.settings ? { settings: plugin.settings } : {}) };
}
