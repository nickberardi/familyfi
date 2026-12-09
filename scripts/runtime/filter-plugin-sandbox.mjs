// The process a third-party content filter plugin runs in (src/server/filters/sandbox.ts starts it).
// Node's permission model holds it: it may read only this file and the plugin's, and has no
// network, child processes or workers of its own. Its environment is empty. The plugin reaches its
// service only through the `fetch` handed to it here, which asks FamilyFi over IPC; FamilyFi sends
// a request on only to a host the plugin declared. The plugin gets its own settings and credentials,
// and nothing else.
//
// The plugin is one ES module whose default export is `create({ settings, secrets, fetch })`, which
// returns the plugin object (src/server/filters/plugin.ts). Messages:
//   in:  { type: "load", path, settings, secrets }  { type: "call", id, method, args }
//   out: { type: "loaded", manifest } | { type: "failed", error }  { type: "result", id, ok, value | error }
//        { type: "fetch", id, url, init }  (answered by { type: "fetched", id, ok, status, headers, body | error })

import { pathToFileURL } from "node:url";

const METHODS = new Set(["plan", "status", "observe", "catalog", "manage", "list", "create", "update", "remove", "deregister", "explain"]);
let plugin = null;
let nextFetch = 0;
const fetches = new Map();

function send(message) {
  process.send?.(message);
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/** The plugin's only way out: FamilyFi checks the host and makes the request. */
function hostFetch(input, init = {}) {
  const id = ++nextFetch;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input?.url ?? input);
  const headers = Object.fromEntries(new Headers(init.headers ?? {}).entries());
  const body = typeof init.body === "string" ? init.body : undefined;
  return new Promise((resolve, reject) => {
    fetches.set(id, { resolve, reject });
    send({ type: "fetch", id, url, init: { method: init.method ?? "GET", headers, ...(body === undefined ? {} : { body }) } });
  });
}

process.on("message", async (message) => {
  if (message?.type === "fetched") {
    const waiting = fetches.get(message.id);
    if (!waiting) return;
    fetches.delete(message.id);
    if (message.ok) waiting.resolve(new Response(message.body, { status: message.status, headers: message.headers }));
    else waiting.reject(new Error(message.error));
    return;
  }
  if (message?.type === "load") {
    try {
      const loaded = await import(pathToFileURL(message.path).href);
      const create = loaded.default;
      if (typeof create !== "function") throw new Error("The plugin has no default export that creates it.");
      plugin = await create({ settings: message.settings ?? {}, secrets: message.secrets ?? {}, fetch: hostFetch });
      const manifest = { id: plugin.id, interfaceVersion: plugin.interfaceVersion, capabilities: plugin.capabilities, ...(plugin.settings ? { settings: plugin.settings } : {}) };
      send({ type: "loaded", manifest: JSON.parse(JSON.stringify(manifest)) });
    } catch (error) {
      send({ type: "failed", error: errorText(error) });
    }
    return;
  }
  if (message?.type === "call") {
    try {
      if (!plugin || !METHODS.has(message.method)) throw new Error(`The plugin can't be asked for ${message.method}.`);
      const method = plugin[message.method];
      const value = typeof method === "function" ? await method.apply(plugin, message.args ?? []) : null;
      send({ type: "result", id: message.id, ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
    } catch (error) {
      send({ type: "result", id: message.id, ok: false, error: errorText(error) });
    }
  }
});
