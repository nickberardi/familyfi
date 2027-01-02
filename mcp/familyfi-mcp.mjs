#!/usr/bin/env node
/**
 * FamilyFi's MCP server: lets an AI app that runs MCP servers on a computer (Claude Desktop, Claude
 * Code, Codex, Grok Build) read and control a FamilyFi household.
 *
 * It is an agent like any other: it joins with the single-use code from **Connect an agent** on
 * Pair Agent, through the same claim (`POST /api/v1/paired/invites/{id}/claim`), and stays signed
 * in with the same rotating refresh token (`POST /api/v1/auth/refresh`). Its scope (`agent:full`,
 * `agent:rulesOnly` or `agent:readOnly`) bounds it, and with full access it works only on the home
 * network. The bearer and refresh token live in a file only this user can read, never in the
 * conversation. FamilyFi serves the same tools at its MCP address (`/api/v1/mcp`) for assistants that
 * connect from their own cloud (`createTools` with `remote`).
 *
 *   node familyfi-mcp.mjs              serve MCP over stdio (what an AI app runs)
 *   node familyfi-mcp.mjs pair <code>  claim a pairing code now, before the app is set up
 *   node familyfi-mcp.mjs status       say which household it is connected to
 *
 * One file and Node's own modules only: FamilyFi serves it at `/mcp/familyfi-mcp.mjs` and, for
 * Claude Desktop, inside the extension at `/mcp/familyfi.mcpb`. `FAMILYFI_MCP_STATE` names another
 * state file, for a second household.
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** MCP revisions this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** Renew the bearer this long before it lapses. */
const RENEW_MARGIN_MS = 60_000;
/**
 * A lock is taken from its holder only once that process has gone, or (a holder that stopped
 * without exiting) after this long. Never sooner: a copy whose refresh is still on its way, on a
 * laptop that slept mid-request, would come back to a pairing the other copy's refresh had replaced.
 */
const ABANDONED_LOCK_MS = 10 * 60_000;
/** A lock with no owner written yet is its taker's for this long. */
const UNOWNED_LOCK_MS = 5_000;
/** Every call to FamilyFi gives up after this. */
const REQUEST_TIMEOUT_MS = 15_000;
/** How long a copy waits for another's refresh. */
const LOCK_WAIT_MS = 30_000;

export class FamilyFiError extends Error {
  /** @param {string} message @param {{ status?: number, code?: string }} [details] */
  constructor(message, details = {}) {
    super(message);
    this.status = details.status;
    this.code = details.code;
  }
}

export function defaultStatePath() {
  return process.env.FAMILYFI_MCP_STATE || path.join(homedir(), ".familyfi", "mcp.json");
}

/**
 * Finds the agent pairing code in what the person pasted: the code itself, or the whole prompt
 * Connect an agent shows. The code is base64url JSON naming `url` and `code` (`<inviteId>.<token>`).
 * @param {string} text
 */
export function decodePairingCode(text) {
  const candidates = String(text).match(/[A-Za-z0-9_-]{40,}/g) ?? [];
  for (const candidate of candidates) {
    let payload;
    try {
      payload = JSON.parse(Buffer.from(candidate, "base64url").toString("utf8"));
    } catch {
      continue;
    }
    if (!payload || typeof payload.url !== "string" || typeof payload.code !== "string") continue;
    const dot = payload.code.indexOf(".");
    if (dot <= 0) continue;
    if (payload.clientType !== undefined && payload.clientType !== "agent") {
      throw new FamilyFiError("That code is for a phone, not an agent. Make one with Connect an agent on the Pair Agent page of the FamilyFi web app.");
    }
    return { url: payload.url.replace(/\/+$/, ""), inviteId: payload.code.slice(0, dot), token: payload.code.slice(dot + 1) };
  }
  throw new FamilyFiError("That is not a FamilyFi agent pairing code. Make one with Connect an agent on the Pair Agent page of the FamilyFi web app.");
}

/** Addresses only a home network reaches: private and link-local IPv4 and IPv6, and local names. */
export function isLocalAddress(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const ipv4 = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (host.includes(":")) return /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  if (host === "localhost") return false;
  return host.endsWith(".local") || host.endsWith(".home.arpa") || host.endsWith(".lan") || !host.includes(".");
}

/**
 * Says why a call never reached FamilyFi. Node's fetch says only "fetch failed" and keeps the
 * system's reason (EHOSTUNREACH, ECONNREFUSED…) in `cause`, so name that. On a Mac, an app the
 * person has not allowed on the local network (System Settings, Privacy & Security, Local Network)
 * cannot reach a home address even while a terminal on the same Mac can, so say where to allow it.
 * @param {string} url @param {unknown} error @param {string} platform
 */
export function unreachable(url, error, platform) {
  const { origin, hostname } = new URL(url);
  const cause = error instanceof Error && error.cause && typeof error.cause === "object" ? /** @type {{ code?: unknown, message?: unknown }} */ (error.cause) : null;
  const code = cause && typeof cause.code === "string" ? cause.code : undefined;
  const timedOut = error instanceof Error && error.name === "TimeoutError";
  const reason = timedOut
    ? `no answer in ${REQUEST_TIMEOUT_MS / 1000} seconds`
    : [error instanceof Error ? error.message : String(error), code ?? (cause && typeof cause.message === "string" ? cause.message : undefined)].filter(Boolean).join(": ");
  const refused = code === "ECONNREFUSED";
  const hint = refused
    ? "Something answered at that address but FamilyFi is not listening there: check FamilyFi is running."
    : platform === "darwin" && isLocalAddress(hostname)
      ? "If this Mac is on the home network, macOS may be keeping the app that runs this server off the local network, even while a terminal can reach it: the person allows that app in System Settings, Privacy & Security, Local Network (macOS may be asking now), then you try again."
      : "Check this computer is on the home network and FamilyFi is running.";
  return new FamilyFiError(`Could not reach FamilyFi at ${origin} (${reason}). ${hint}`, { code: code ?? (timedOut ? "timeout" : undefined) });
}

/** System reasons a request fails for before any connection to FamilyFi is made, so nothing reached it. */
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "EADDRNOTAVAIL", "UND_ERR_CONNECT_TIMEOUT"]);

/** -1, 0 or 1 as release `a` is older than, the same as or newer than `b`; a pre-release tag is ignored. */
export function compareVersions(a, b) {
  const parts = (version) => String(version).split(/[-+]/)[0].split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index += 1) {
    if ((x[index] ?? 0) !== (y[index] ?? 0)) return (x[index] ?? 0) < (y[index] ?? 0) ? -1 : 1;
  }
  return 0;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * This file's version, the FamilyFi release it came with. It is sent as `appVersion` when it pairs and
 * renews, so Pair Agent names the version each agent runs (`tests/unit/version.test.ts` keeps it equal
 * to the release's).
 */
export const MCP_VERSION = "3.0.0";

/**
 * The signed-in connection to one household, kept in a state file. Several copies of this server
 * may share the file (one per AI app), so a refresh happens under a lock and re-reads the file
 * first: a spent refresh token sent again ends the pairing.
 * @param {{ statePath?: string, fetch?: typeof fetch, now?: () => number, deviceName?: string, platform?: string }} [options]
 */
export function createConnection(options = {}) {
  const statePath = options.statePath ?? defaultStatePath();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const deviceName = (options.deviceName ?? `FamilyFi MCP on ${hostname()}`).slice(0, 80);
  const lockPath = `${statePath}.lock`;
  const platform = options.platform ?? process.platform;

  async function load() {
    try {
      return JSON.parse(await readFile(/*turbopackIgnore: true*/ statePath, "utf8"));
    } catch (error) {
      if (error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  async function save(state) {
    await mkdir(/*turbopackIgnore: true*/ path.dirname(statePath), { recursive: true, mode: 0o700 });
    const temporary = `${statePath}.${process.pid}.tmp`;
    await writeFile(/*turbopackIgnore: true*/ temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await rename(/*turbopackIgnore: true*/ temporary, statePath);
  }

  const ownerPath = path.join(lockPath, "owner");

  /** Whether the lock is still the one `owner` took. */
  async function holds(owner) {
    return (await readFile(/*turbopackIgnore: true*/ ownerPath, "utf8").catch(() => null)) === owner;
  }

  /** Whether the lock's holder has gone: its process exited, or it has held the lock far too long. */
  async function abandoned() {
    const held = await stat(/*turbopackIgnore: true*/ lockPath).catch(() => null);
    if (!held) return false;
    const age = now() - held.mtimeMs;
    const holder = await readFile(/*turbopackIgnore: true*/ ownerPath, "utf8").catch(() => null);
    if (holder === null) return age > UNOWNED_LOCK_MS;
    if (age > ABANDONED_LOCK_MS) return true;
    const pid = Number(holder.split(":")[0]);
    if (!Number.isInteger(pid) || pid <= 0) return true;
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return !(error && error.code === "EPERM");
    }
  }

  const takeoverPath = `${lockPath}.takeover`;

  /**
   * Removes an abandoned lock, one copy at a time: copies that all saw it abandoned must not each
   * remove it, or a later one would remove the lock an earlier one has since taken.
   */
  async function takeOver() {
    try {
      await mkdir(/*turbopackIgnore: true*/ takeoverPath);
    } catch (error) {
      if (!error || error.code !== "EEXIST") throw error;
      // A copy that died taking over leaves this behind; it is only ever held for a moment.
      const held = await stat(/*turbopackIgnore: true*/ takeoverPath).catch(() => null);
      if (held && now() - held.mtimeMs > UNOWNED_LOCK_MS) await rm(/*turbopackIgnore: true*/ takeoverPath, { recursive: true, force: true });
      return;
    }
    try {
      if (await abandoned()) await rm(/*turbopackIgnore: true*/ lockPath, { recursive: true, force: true });
    } finally {
      await rm(/*turbopackIgnore: true*/ takeoverPath, { recursive: true, force: true });
    }
  }

  /**
   * Runs `work(stillHeld)` holding the lock. `stillHeld()` answers whether the lock is still this
   * copy's, so `work` saves nothing another copy may have replaced since.
   * @template T @param {(stillHeld: () => Promise<boolean>) => Promise<T>} work @returns {Promise<T>}
   */
  async function withLock(work) {
    await mkdir(/*turbopackIgnore: true*/ path.dirname(statePath), { recursive: true, mode: 0o700 });
    const owner = `${process.pid}:${randomUUID()}`;
    const started = Date.now();
    for (;;) {
      try {
        await mkdir(/*turbopackIgnore: true*/ lockPath);
        await writeFile(/*turbopackIgnore: true*/ ownerPath, owner);
        break;
      } catch (error) {
        if (!error || error.code !== "EEXIST") throw error;
        if (await abandoned()) await takeOver();
        else if (Date.now() - started > LOCK_WAIT_MS) throw new FamilyFiError("Another FamilyFi MCP server is still renewing its sign-in. Try again in a minute.");
        else await delay(50);
      }
    }
    try {
      return await work(() => holds(owner));
    } finally {
      if (await holds(owner)) await rm(/*turbopackIgnore: true*/ lockPath, { recursive: true, force: true });
    }
  }

  // Each read's last tagged answer, by URL: sent back as If-None-Match, and answered again on a 304.
  const kept = new Map();

  async function send(url, init) {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw unreachable(url, error, platform);
    }
  }

  async function body(response) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  function failure(response, payload) {
    const code = payload && typeof payload === "object" && payload.error ? payload.error.code : undefined;
    const message = payload && typeof payload === "object" && payload.error ? payload.error.message : `FamilyFi answered ${response.status}.`;
    if (code === "agent_remote") return new FamilyFiError(`${message} FamilyFi refuses agents through remote access; run this on a computer on the home network.`, { status: response.status, code });
    return new FamilyFiError(message, { status: response.status, code });
  }

  function signedIn(state, claimed) {
    return {
      ...state,
      token: claimed.token,
      expiresAt: claimed.session?.expiresAt ?? null,
      refreshToken: claimed.refreshToken,
      refreshExpiresAt: claimed.refreshExpiresAt ?? null,
    };
  }

  /** Renews the bearer unless another copy already did since `stale` was read. */
  async function renew(stale) {
    return withLock(async (stillHeld) => {
      const state = await load();
      if (!state || !state.refreshToken) throw new FamilyFiError("Not connected to FamilyFi. Ask the person for a pairing code from Connect an agent.");
      const fresh = state.token !== stale && state.expiresAt && Date.parse(state.expiresAt) - now() > RENEW_MARGIN_MS;
      if (fresh) return state;
      const response = await send(`${state.url}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken: state.refreshToken, appVersion: MCP_VERSION }),
      });
      const payload = await body(response);
      if (!response.ok) {
        const error = failure(response, payload);
        if (error.code === "invalid_refresh" || error.code === "refresh_reused") {
          await save({ url: state.url, ended: error.code });
          throw new FamilyFiError("FamilyFi ended this connection: it was disconnected, unused for 90 days, or its sign-in was reused. Ask the person for a new pairing code.", {
            status: error.status,
            code: error.code,
          });
        }
        throw error;
      }
      // Only after ten minutes holding it could another copy have taken the lock; whichever pair
      // the server issued last is the good one, and that cannot be told from here, so keep the one
      // already saved rather than overwrite it.
      if (!(await stillHeld())) {
        const current = await load();
        if (current && current.token && current.token !== state.token) return current;
        throw new FamilyFiError("Another FamilyFi MCP server renewed the sign-in at the same time. Try again.");
      }
      const next = signedIn(state, payload);
      await save(next);
      return next;
    });
  }

  return {
    statePath,

    /** The saved connection without its secrets, or null. */
    async describe() {
      const state = await load();
      if (!state || !state.refreshToken) return null;
      return { url: state.url, deviceId: state.deviceId, deviceName: state.deviceName, scope: state.scope };
    },

    /** Claims a pairing code, replacing any connection this file held. */
    async connect(pairingCode) {
      const { url, inviteId, token } = decodePairingCode(pairingCode);
      let response;
      try {
        response = await send(`${url}/api/v1/paired/invites/${encodeURIComponent(inviteId)}/claim`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, deviceName, appVersion: MCP_VERSION }),
        });
      } catch (error) {
        // Claiming the code some other way would leave this server unconnected, so say whether it is still good.
        const code = error instanceof FamilyFiError ? error.code : undefined;
        const unspent = code !== undefined && NEVER_CONNECTED.has(code);
        const next = unspent
          ? "The pairing code was not used: call connect again with the same code once FamilyFi can be reached."
          : "The pairing code may have been used: call connect with it once more, and if FamilyFi says it was used, ask the person for a new one.";
        throw new FamilyFiError(`${error instanceof Error ? error.message : String(error)} ${next}`, { code });
      }
      const payload = await body(response);
      if (!response.ok) {
        const error = failure(response, payload);
        if (error.code === "invalid_pairing") throw new FamilyFiError("That pairing code was used, cancelled or has expired. Ask the person for a new one from Connect an agent.", error);
        throw error;
      }
      // The pairing this replaces would stay listed on Pair Agent, so revoke it, renewing first if need be.
      const previous = await load();
      if (previous && previous.refreshToken && previous.deviceId) {
        await this.request("DELETE", `/api/v1/paired/devices/${encodeURIComponent(previous.deviceId)}`).catch(() => undefined);
      }
      const state = signedIn({ url, deviceId: payload.device.id, deviceName: payload.device.displayName, scope: payload.device.scope }, payload);
      await withLock(() => save(state));
      return { url: state.url, deviceId: state.deviceId, deviceName: state.deviceName, scope: state.scope };
    },

    /** Revokes this pairing on the server and forgets it. */
    async disconnect() {
      const state = await load();
      if (!state || !state.refreshToken) return false;
      try {
        await this.request("DELETE", `/api/v1/paired/devices/${encodeURIComponent(state.deviceId)}`);
      } catch (error) {
        // Already revoked or ended on the server: only this copy's file is left to forget.
        const gone = error instanceof FamilyFiError && (error.code === "invalid_refresh" || error.code === "refresh_reused" || error.status === 404);
        if (!gone) {
          throw new FamilyFiError(
            `Could not revoke this connection (${error instanceof Error ? error.message : String(error)}), so it is kept. Try again on the home network, or revoke it on the Pair Agent page.`,
          );
        }
      }
      await withLock(() => rm(/*turbopackIgnore: true*/ statePath, { force: true }));
      return true;
    },

    /**
     * Calls the FamilyFi API as this agent, renewing the bearer first when it is nearly spent, and
     * once more on a 401. Answers the parsed body; an error answer throws {@link FamilyFiError}.
     * A read FamilyFi says is unchanged (304) answers the body it last sent for that read.
     * @param {string} method @param {string} apiPath @param {unknown} [json]
     */
    async request(method, apiPath, json) {
      let state = await load();
      if (!state || !state.refreshToken) {
        throw new FamilyFiError(
          state?.ended
            ? "FamilyFi ended this connection. Ask the person for a new pairing code from Connect an agent."
            : "Not connected to FamilyFi yet. Ask the person for a pairing code from Connect an agent on the Pair Agent page, then call connect.",
        );
      }
      if (!state.token || !state.expiresAt || Date.parse(state.expiresAt) - now() <= RENEW_MARGIN_MS) state = await renew(state.token);
      for (let attempt = 0; ; attempt += 1) {
        const url = `${state.url}${apiPath}`;
        const held = method === "GET" ? kept.get(url) : undefined;
        const headers = { authorization: `Bearer ${state.token}` };
        if (json !== undefined) headers["content-type"] = "application/json";
        if (held) headers["if-none-match"] = held.etag;
        const response = await send(url, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
        if (response.status === 304 && held) return held.body;
        const payload = await body(response);
        if (response.status === 401 && attempt === 0) {
          state = await renew(state.token);
          continue;
        }
        if (!response.ok) throw failure(response, payload);
        if (method === "GET") {
          const etag = response.headers.get("etag");
          if (etag) kept.set(url, { etag, body: payload });
          else kept.delete(url);
        }
        return payload;
      }
    },
  };
}

/** What to tell the person when this copy is older than the FamilyFi it talks to. */
function outdated(url, version) {
  return `This FamilyFi MCP server is ${MCP_VERSION}, older than FamilyFi ${version}, so its tools and wording may be out of date. Tell the person to update it: in Claude Desktop, install ${url}/mcp/familyfi.mcpb again; anywhere else, download ${url}/mcp/familyfi-mcp.mjs over the copy the app runs. The connection is kept.`;
}

const ID = { type: "string", minLength: 1 };
const UNTIL = { type: "string", format: "date-time", description: "When it ends: an ISO 8601 time with its offset, in the household time zone." };
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

/** `apiPath` as the server will see it, once dot segments (also `%2e%2e`) are resolved: under /api/v1/ or /openapi only. */
export function checkedApiPath(apiPath) {
  const resolved = new URL(String(apiPath), "http://familyfi.invalid");
  const normalized = `${resolved.pathname}${resolved.search}`;
  if (resolved.origin !== "http://familyfi.invalid" || !(resolved.pathname.startsWith("/api/v1/") || resolved.pathname === "/openapi")) {
    throw new FamilyFiError("path must be under /api/v1/ or be /openapi.");
  }
  return normalized;
}

const GROUP_ACTIONS = ["block", "unblock", "resume", "extend"];
const RULE_ACTIONS = ["pause", "resume", "extend", "enable"];

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What the rule editor takes (`src/lib/rules.ts`); `tests/unit/shared-rule.test.ts` keeps the two equal. */
export const DRAFT_LIMITS = { name: 60, windowName: 30, windows: 12, picks: 100, websites: 100 };
/** The most names offered for one that wasn't found. */
const MAX_CHOICES = 50;
/** Where a draft opens for a parent who may be away from home: the page hands it to the FamilyFi app, and what follows the # never reaches the website. */
const DRAFT_PAGE = "https://getfamilyfi.com/rule/";

/** As FamilyFi reads a typed website (`normalizeDomain`), or null when it isn't one. */
export function websiteDomain(raw) {
  const value = String(raw).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "").replace(/^\*\./, "");
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(value) ? value : null;
}

/**
 * The items `asked` names, by name or id, and for each name that isn't exactly one item, what to ask
 * the person. Never a guess: an app called nearly the same is a different app.
 * @param {"groups" | "categories" | "apps"} field @param {unknown[]} asked @param {{ id: string | number, name: string, also?: string }[]} items
 */
function pick(field, asked, items) {
  const found = new Map();
  const ask = [];
  for (const value of asked) {
    const wanted = String(value).trim().toLowerCase();
    const named = items.filter((item) => item.name.toLowerCase() === wanted || item.also?.toLowerCase() === wanted);
    const matches = named.length > 0 ? named : items.filter((item) => String(item.id).toLowerCase() === wanted);
    if (matches.length === 1) {
      found.set(matches[0].id, matches[0]);
      continue;
    }
    const near = matches.length > 0 ? matches : items.filter((item) => wanted && `${item.name} ${item.also ?? ""}`.toLowerCase().includes(wanted));
    // Apps run to thousands, so only names near it help; a household's groups and the categories are few.
    const choices = near.length > 0 || field === "apps" ? near : items;
    ask.push({
      field,
      asked: value,
      problem: matches.length > 1 ? "More than one has this name." : "Nothing has exactly this name.",
      choices: choices.slice(0, MAX_CHOICES).map(({ id, name, also }) => ({ id, name: also ?? name })),
      ...(choices.length > MAX_CHOICES ? { more: choices.length - MAX_CHOICES } : {}),
    });
  }
  return { found: [...found.values()], ask };
}

/** One window of a drafted rule, checked: its days as FamilyFi numbers them, Sunday first. */
function draftWindow(window) {
  const { name = "", days, start, end, ...rest } = window ?? {};
  if (Object.keys(rest).length) throw new FamilyFiError(`A window takes no ${Object.keys(rest).join(" or ")}.`);
  const numbers = Array.isArray(days) ? days.map((day) => DAYS.findIndex((known) => known.toLowerCase() === String(day).trim().toLowerCase())) : [];
  if (numbers.length === 0 || numbers.includes(-1)) throw new FamilyFiError(`A window's days must be one or more of ${DAYS.join(", ")}.`);
  if (!TIME.test(String(start)) || !TIME.test(String(end))) throw new FamilyFiError("A window's start and end must be HH:MM in 24-hour form.");
  if (start === end) throw new FamilyFiError("A window can't start and end at the same time.");
  const label = String(name).trim();
  if (label.length > DRAFT_LIMITS.windowName) throw new FamilyFiError(`A window's name has at most ${DRAFT_LIMITS.windowName} characters.`);
  return { name: label, days: [...new Set(numbers)].sort(), start, end };
}

/** The oldest FamilyFi whose block and rule actions these tools send. An older one ignores `ruleId` and would unblock the whole group. */
const MIN_ACTIONS_API = "3.0.0";

function segment(value) {
  return encodeURIComponent(String(value));
}

/**
 * The tools. Each wraps routes the agent guide already documents; `write` tools are listed only to
 * the scopes that allow them, and FamilyFi checks the scope on every call regardless. `remote` is the
 * MCP address, where the connection is the caller's own sign-in: it has no connect or disconnect.
 * `remote: "cloudflare-access"` is the MCP address at the assistant address behind Cloudflare Access, where Cloudflare Access signs
 * the assistant in and FamilyFi links it to an agent once, so it keeps connect and disconnect.
 * @param {Pick<ReturnType<typeof createConnection>, "describe" | "request"> & Partial<ReturnType<typeof createConnection>>} connection
 * @param {{ settleMs?: number, pollMs?: number, remote?: boolean | "cloudflare-access" }} [options]
 */
export function createTools(connection, options = {}) {
  const settleMs = options.settleMs ?? 15_000;
  const pollMs = options.pollMs ?? 1_000;

  /** Saving is not enforcement: wait a little for the gateway, and say where it got to. */
  async function settled(result) {
    const changeId = result && typeof result === "object" && result.change ? result.change.changeId : undefined;
    if (!changeId) return result;
    const started = Date.now();
    let change = null;
    try {
      for (;;) {
        change = (await connection.request("GET", `/api/v1/changes/${segment(changeId)}`)).change;
        if (change.status !== "pending" || Date.now() - started >= settleMs) break;
        await delay(pollMs);
      }
    } catch {
      // The write was saved; only checking on it failed. Never let that read as a failed write to retry.
      return { ...result, enforcement: "Saved; could not check whether the gateway applied it. Check with get_change, and do not repeat the change." };
    }
    const note =
      change.status === "pending"
        ? "Saved; the gateway has not applied it yet. Check again with get_change."
        : change.status === "failed" || change.status === "partial"
          ? `The gateway did not fully apply it (${change.status}): ${change.error ?? "no detail"}. Tell the person.`
          : change.status === "superseded"
            ? "A newer change replaced this one before the gateway applied it."
            : "Applied on the gateway.";
    return { ...result, change, enforcement: note };
  }

  /** Refuses an action on a FamilyFi too old for it. FamilyFi serves the tools at its MCP addresses itself, so only a copy on a computer can meet one. */
  async function requireActions() {
    if (options.remote) return;
    const health = await connection.request("GET", "/api/v1/health");
    const version = health?.apiVersion ?? health?.version;
    if (!version || compareVersions(version, MIN_ACTIONS_API) < 0) {
      throw new FamilyFiError(`This FamilyFi is ${version ?? "too old"}, and this server's actions need ${MIN_ACTIONS_API} or later. Nothing was changed. Tell the person to update FamilyFi in its Settings.`);
    }
  }

  /**
   * `write` names the scopes beyond reading that may use a tool: `rules` for rules-only and full
   * access, `full` for full access alone.
   * @type {{ name: string, title: string, description: string, inputSchema: object, annotations: object, write?: "rules" | "full", connected?: boolean, run: (args: any) => Promise<unknown> }[]}
   */
  const tools = [
    {
      name: "connect",
      title: "Connect to FamilyFi",
      description:
        "Connect to the person's FamilyFi with a pairing code they made with Connect an agent on the Pair Agent page of the FamilyFi web app. Pass the code, or the whole prompt they pasted. A code works once and expires after 15 minutes. Connecting again replaces the current connection.",
      inputSchema: { type: "object", properties: { pairingCode: ID }, required: ["pairingCode"], additionalProperties: false },
      annotations: { ...WRITE, title: "Connect to FamilyFi" },
      connected: false,
      run: async ({ pairingCode }) => ({ connected: await connection.connect(pairingCode) }),
    },
    {
      name: "household",
      title: "Household and connection",
      description:
        "Start here. Says whether this server is connected, which adult it acts for, its scope, FamilyFi's version and the household time zone. Read and write every time in that time zone. If it gives an update, tell the person.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { ...READ, title: "Household and connection" },
      connected: false,
      run: async () => {
        const connected = await connection.describe();
        if (!connected) return { connected: false, next: "Ask the person for a pairing code from Connect an agent on the Pair Agent page, then call connect." };
        const [session, settings, health] = await Promise.all([
          connection.request("GET", "/api/v1/auth/session"),
          connection.request("GET", "/api/v1/settings/household"),
          connection.request("GET", "/api/v1/health"),
        ]);
        const version = health?.version ?? null;
        const answer = { connected, session, household: settings?.household?.displayName ?? null, timezone: settings?.household?.timezone ?? null, version, apiVersion: health?.apiVersion ?? null };
        // FamilyFi serves the tools at its MCP addresses itself, so only a copy on a computer can fall behind.
        const behind = !options.remote && version && compareVersions(MCP_VERSION, version) < 0;
        return behind ? { ...answer, mcpServer: MCP_VERSION, update: outdated(connected.url, version) } : { ...answer, mcpServer: MCP_VERSION };
      },
    },
    {
      name: "list_groups",
      title: "List groups",
      description: "Every group: a person (kind family) or a collection of things (kind things), with whether each is blocked or unblocked now and why.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { ...READ, title: "List groups" },
      run: () => connection.request("GET", "/api/v1/groups"),
    },
    {
      name: "get_group",
      title: "Get a group",
      description: "One group by id, with its devices and state.",
      inputSchema: { type: "object", properties: { groupId: ID }, required: ["groupId"], additionalProperties: false },
      annotations: { ...READ, title: "Get a group" },
      run: ({ groupId }) => connection.request("GET", `/api/v1/groups/${segment(groupId)}`),
    },
    {
      name: "list_rules",
      title: "List rules",
      description:
        "Household rules: each blocks all internet, a category, apps or websites, or is a filter, for its groups, always or in named windows. Built-in quarantine, dns (Lock DNS) and countries rules never block a group's internet. Give groupId for one group's rules.",
      inputSchema: { type: "object", properties: { groupId: ID }, additionalProperties: false },
      annotations: { ...READ, title: "List rules" },
      run: ({ groupId }) => connection.request("GET", groupId ? `/api/v1/rules?groupId=${segment(groupId)}` : "/api/v1/rules"),
    },
    {
      name: "list_devices",
      title: "List devices",
      description: "Network devices and the group each is in. A device in no group is quarantined (shown as Unassigned in the web app).",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { ...READ, title: "List devices" },
      run: () => connection.request("GET", "/api/v1/devices"),
    },
    {
      name: "get_change",
      title: "Check a change",
      description: "Whether a change has been applied on the gateway: pending, applied, partial, failed or superseded.",
      inputSchema: { type: "object", properties: { changeId: ID }, required: ["changeId"], additionalProperties: false },
      annotations: { ...READ, title: "Check a change" },
      run: ({ changeId }) => connection.request("GET", `/api/v1/changes/${segment(changeId)}`),
    },
    {
      name: "group_action",
      title: "Block or unblock a group",
      description:
        "Act on one group, as its card does.\n" +
        "- block turns off all its internet now, until `until` or, without it, until resumed.\n" +
        "- unblock lifts whatever blocks it now, for it alone, each rule until its windows end; with `until`, every rule it has until then. An always-on category, app or website rule stays on. With ruleId, unblock lifts only that rule for the group.\n" +
        "- resume ends, and extend adds minutes to, one thing: its block (of block), its unblock (of unblock), or one rule's lift (ruleId).\n" +
        "Confirm with the person first: say who it affects and until when.",
      inputSchema: {
        type: "object",
        properties: {
          groupId: ID,
          action: { type: "string", enum: GROUP_ACTIONS },
          of: { type: "string", enum: ["block", "unblock"], description: "For resume and extend, unless ruleId is given: the group's block or its unblock." },
          ruleId: { ...ID, description: "For unblock, resume and extend: act on this one rule for the group." },
          until: { ...UNTIL, description: `${UNTIL.description} For block and unblock.` },
          minutes: { type: "integer", minimum: 1, description: "For extend: how many minutes to add." },
        },
        required: ["groupId", "action"],
        additionalProperties: false,
      },
      annotations: { ...WRITE, title: "Block or unblock a group" },
      write: "rules",
      run: async ({ groupId, action, of, ruleId, until, minutes }) => {
        if (!GROUP_ACTIONS.includes(action)) throw new FamilyFiError(`action must be one of ${GROUP_ACTIONS.join(", ")}.`);
        const ends = action === "resume" || action === "extend";
        if (ends && Boolean(of) === Boolean(ruleId)) throw new FamilyFiError(`${action} needs of (block or unblock) or ruleId, and not both.`);
        if (action === "block" && ruleId) throw new FamilyFiError("block turns off all the group's internet and takes no ruleId. To put one rule back, use resume with ruleId.");
        if (action === "extend" && !minutes) throw new FamilyFiError("extend needs minutes.");
        if (!ends && of) throw new FamilyFiError(`${action} takes no of; it is for resume and extend.`);
        if (ends && until) throw new FamilyFiError(`${action} takes no until; it is for block and unblock.`);
        if (action !== "extend" && minutes) throw new FamilyFiError(`${action} takes no minutes; it is for extend.`);
        await requireActions();
        const target = ruleId ? { ruleId } : ends ? { of } : {};
        const payload = { ...target, ...(action === "extend" ? { minutes } : {}), ...(!ends && until ? { until } : {}) };
        return settled(await connection.request("POST", `/api/v1/groups/${segment(groupId)}/${action}`, payload));
      },
    },
    {
      name: "rule_action",
      title: "Pause or switch a rule",
      description:
        "Act on a rule for every group it covers. For one group alone, use group_action with ruleId.\n" +
        "- pause LIFTS the rule (stops it blocking) until `until` or, without it, until resumed. resume ends the pause; extend adds minutes to a timed one.\n" +
        "- enable switches the rule on or off, by `enabled`. The built-in quarantine rule can't be switched; pausing it lets every unassigned device online.\n" +
        "Confirm with the person first: say who it affects, that it lifts the rule, and until when.",
      inputSchema: {
        type: "object",
        properties: {
          ruleId: { ...ID, description: "The rule's id." },
          action: { type: "string", enum: RULE_ACTIONS },
          until: { ...UNTIL, description: `${UNTIL.description} For pause.` },
          minutes: { type: "integer", minimum: 1, description: "For extend: how many minutes to add." },
          enabled: { type: "boolean", description: "For enable: true for on, false for off." },
        },
        required: ["ruleId", "action"],
        additionalProperties: false,
      },
      annotations: { ...WRITE, title: "Pause or switch a rule" },
      write: "rules",
      run: async ({ ruleId, action, until, minutes, enabled }) => {
        if (!RULE_ACTIONS.includes(action)) throw new FamilyFiError(`action must be one of ${RULE_ACTIONS.join(", ")}.`);
        if (action === "extend" && !minutes) throw new FamilyFiError("extend needs minutes.");
        if (action === "enable" && typeof enabled !== "boolean") throw new FamilyFiError("enable needs enabled, true or false.");
        if (action !== "enable" && enabled !== undefined) throw new FamilyFiError(`${action} takes no enabled; it is for enable.`);
        if (action !== "pause" && until) throw new FamilyFiError(`${action} takes no until; it is for pause.`);
        if (action !== "extend" && minutes) throw new FamilyFiError(`${action} takes no minutes; it is for extend.`);
        await requireActions();
        const payload = action === "extend" ? { minutes } : action === "enable" ? { enabled } : action === "pause" && until ? { until } : {};
        return settled(await connection.request("POST", `/api/v1/rules/${segment(ruleId)}/${action}`, payload));
      },
    },
    {
      name: "draft_rule",
      title: "Draft a rule",
      description:
        "Draft a new rule for the person to check, change and save in FamilyFi. It saves nothing: it answers what the rule would do and a link that opens it filled in.\n" +
        "Give what it blocks: allInternet, or any of categories, apps and websites. Give windows for when it blocks, or leave them out for a rule that is always on. Use the names the person used: a name that isn't exactly one group, category or app comes back with choices, so ask the person, never guess.\n" +
        "It can't draft Safe Search, ad blocking or a content filter's own switches: the person adds those in the editor.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: DRAFT_LIMITS.name, description: "What the household calls the rule, such as what it is for." },
          groups: { type: "array", minItems: 1, items: ID, description: "Who it is for: names or ids of groups, as list_groups gives them." },
          allInternet: { type: "boolean", description: "true to block all internet; then give no categories, apps or websites." },
          categories: { type: "array", items: ID, maxItems: DRAFT_LIMITS.picks, description: "Names of the gateway's categories, or FamilyFi's own: Video, Social, Gaming, VPN, Messaging." },
          apps: { type: "array", items: ID, maxItems: DRAFT_LIMITS.picks, description: "Names of apps, as the gateway knows them." },
          websites: { type: "array", items: ID, maxItems: DRAFT_LIMITS.websites, description: "Website domains. Each blocks its subdomains too." },
          windows: {
            type: "array",
            maxItems: DRAFT_LIMITS.windows,
            description: "When it blocks, in the household time zone. Leave out for always.",
            items: {
              type: "object",
              properties: {
                name: { type: "string", maxLength: DRAFT_LIMITS.windowName },
                days: { type: "array", minItems: 1, items: { type: "string", enum: DAYS }, description: "The days it starts on." },
                start: { type: "string", pattern: TIME.source, description: "HH:MM, 24-hour." },
                end: { type: "string", pattern: TIME.source, description: "HH:MM, 24-hour. Before the start means the next day." },
              },
              required: ["days", "start", "end"],
              additionalProperties: false,
            },
          },
        },
        required: ["name", "groups"],
        additionalProperties: false,
      },
      annotations: { ...READ, title: "Draft a rule" },
      run: async ({ name, groups, allInternet = false, categories = [], apps = [], websites = [], windows = [] }) => {
        const title = String(name ?? "").trim();
        if (!title || title.length > DRAFT_LIMITS.name) throw new FamilyFiError(`name must have 1 to ${DRAFT_LIMITS.name} characters.`);
        for (const [field, value, most] of [["groups", groups, Infinity], ["categories", categories, DRAFT_LIMITS.picks], ["apps", apps, DRAFT_LIMITS.picks], ["websites", websites, DRAFT_LIMITS.websites], ["windows", windows, DRAFT_LIMITS.windows]]) {
          if (!Array.isArray(value)) throw new FamilyFiError(`${field} must be a list.`);
          if (value.length > most) throw new FamilyFiError(`A rule takes at most ${most} ${field}.`);
        }
        if (groups.length === 0) throw new FamilyFiError("groups must name who the rule is for.");
        const picks = categories.length + apps.length + websites.length;
        if (allInternet && picks > 0) throw new FamilyFiError("allInternet already blocks everything: give it alone, or give categories, apps and websites without it.");
        if (!allInternet && picks === 0) throw new FamilyFiError("Say what the rule blocks: allInternet, or any of categories, apps and websites.");
        const when = windows.map(draftWindow);
        const domains = websites.map((site) => {
          const domain = websiteDomain(site);
          if (!domain) throw new FamilyFiError(`"${site}" is not a website domain.`);
          return domain;
        });

        const [household, byGroup, byCategory, byApp, connected] = await Promise.all([
          connection.request("GET", "/api/v1/settings/household"),
          connection.request("GET", "/api/v1/groups"),
          categories.length > 0 ? connection.request("GET", "/api/v1/dpi/categories") : null,
          apps.length > 0 ? connection.request("GET", "/api/v1/dpi/applications") : null,
          connection.describe(),
        ]);
        const ours = new Map((byCategory?.curated?.candidates ?? []).map((slot) => [slot.categoryId, slot.label]));
        const who = pick("groups", groups, byGroup.groups);
        const kinds = pick("categories", categories, (byCategory?.categories ?? []).map(({ id, name: named }) => ({ id, name: named, also: ours.get(id) })));
        const programs = pick("apps", apps, byApp?.applications ?? []);
        const ask = [...who.ask, ...kinds.ask, ...programs.ask];
        if (ask.length > 0) return { drafted: false, ask, next: "Nothing was drafted. Ask the person which they mean, then call draft_rule again with the name or id they choose." };

        const groupIds = who.found.map((group) => group.id);
        const sites = [...new Set(domains)];
        const kind = allInternet ? "internet" : "filter";
        const draft = {
          version: 1,
          from: options.remote ? "assistant" : "agent",
          name: title,
          kind,
          groups: groupIds,
          categories: kinds.found.map((item) => item.id),
          apps: programs.found.map((item) => item.id),
          websites: sites,
          windows: when,
        };
        const code = Buffer.from(JSON.stringify(draft)).toString("base64url");
        const answer = {
          drafted: true,
          saved: false,
          rule: {
            name: title,
            blocks: allInternet ? ["All internet"] : [...kinds.found.map((item) => item.also ?? item.name), ...programs.found.map((item) => item.name), ...sites],
            for: who.found.map((group) => group.name),
            when: when.length === 0 ? "Always" : when.map(({ days, start, end }) => `${days.map((day) => DAYS[day]).join(", ")}, ${start} to ${end}${end < start ? " the next day" : ""}`),
            timezone: household?.household?.timezone ?? null,
          },
          link: options.remote ? `${DRAFT_PAGE}#draft=${code}` : `${connected.url}/rules/new?draft=${code}`,
        };
        const share = "Tell the person what the rule does and give them the link, whole and unchanged. Nothing is blocked until they open it, check it and save it.";
        if (options.remote || connected.scope !== "agent:full") return { ...answer, next: share };
        const filterValues = {
          ...Object.fromEntries([...draft.categories.map((id) => [`DPI_CATEGORY_${id}`, true]), ...draft.apps.map((id) => [`DPI_APP_${id}`, true])]),
          ...(sites.length > 0 ? { BLOCKED_WEBSITES: sites } : {}),
        };
        const body = { name: title, kind, scope: "group", groupIds, mode: when.length > 0 ? "scheduled" : "always", windows: when, ...(kind === "filter" ? { filterValues } : {}) };
        return {
          ...answer,
          request: { method: "POST", path: "/api/v1/rules", body },
          next: `${share} Or, once they say yes to exactly this rule, make it for them by sending request with api_request.`,
        };
      },
    },
    {
      name: "assign_device",
      title: "Assign a device",
      description: "Put a device in a group, or give groupId null to return it to quarantine. Confirm with the person first.",
      inputSchema: {
        type: "object",
        properties: { mac: { ...ID, description: "The device's MAC address." }, groupId: { type: ["string", "null"] } },
        required: ["mac", "groupId"],
        additionalProperties: false,
      },
      annotations: { ...WRITE, title: "Assign a device" },
      write: "full",
      run: async ({ mac, groupId }) => settled(await connection.request("PUT", `/api/v1/devices/${segment(mac)}/assignment`, { groupId })),
    },
    {
      name: "api_get",
      title: "Read from the FamilyFi API",
      description:
        "Any other FamilyFi read this agent's scope allows, such as sync status, the network checkup or DNS categories. GET /openapi returns the OpenAPI contract, which is the authority on paths and responses: read it before calling a route not covered by another tool.",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string", pattern: "^/(api/v1/|openapi$)", description: "A path under /api/v1/, with any query, or /openapi." } },
        required: ["path"],
        additionalProperties: false,
      },
      annotations: { ...READ, title: "Read from the FamilyFi API" },
      run: ({ path: apiPath }) => connection.request("GET", checkedApiPath(apiPath)),
    },
    {
      name: "api_request",
      title: "Change something through the FamilyFi API",
      description:
        "Any other FamilyFi change this agent's scope allows, such as editing a rule, or making one draft_rule drafted. Read GET /openapi with api_get first: it is the authority on paths and bodies. Confirm with the person first.",
      inputSchema: {
        type: "object",
        properties: {
          method: { type: "string", enum: ["POST", "PUT", "PATCH", "DELETE"] },
          path: { type: "string", pattern: "^/api/v1/", description: "A path under /api/v1/, with any query." },
          body: { type: "object", description: "The JSON body, for POST, PUT and PATCH." },
        },
        required: ["method", "path"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false, title: "Change something through the FamilyFi API" },
      write: "full",
      run: async ({ method, path: apiPath, body: payload }) => {
        if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new FamilyFiError("method must be POST, PUT, PATCH or DELETE; read with api_get.");
        const checked = checkedApiPath(apiPath);
        if (!checked.startsWith("/api/v1/")) throw new FamilyFiError("path must be under /api/v1/.");
        return settled(await connection.request(method, checked, method === "DELETE" ? undefined : (payload ?? {})));
      },
    },
    {
      name: "disconnect",
      title: "Disconnect from FamilyFi",
      description: "Revoke this connection and forget it. Only when the person asks.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false, title: "Disconnect from FamilyFi" },
      run: async () => ({ disconnected: await connection.disconnect() }),
    },
  ];
  return options.remote === true ? tools.filter((tool) => tool.name !== "connect" && tool.name !== "disconnect") : tools;
}

const INSTRUCTIONS = `FamilyFi manages a household's internet through its UniFi gateway: it blocks or allows internet, categories, apps and websites for the household's people and things.
Call household first: it says whether you are connected and gives the household time zone; use it for every time you read or write.
If you are not connected, ask the person for a pairing code from Connect an agent on the Pair Agent page of the FamilyFi web app, then call connect with it.
Confirm with the person before you block or unblock someone, pause a rule, assign a device, delete anything or change a rule: say who it affects and until when. Prefer the smallest change and offer to undo it.
To make a new rule, call draft_rule first: give the person its link to check and save, or with full access make the rule yourself once they say yes to it.
A change answers with its enforcement: if the gateway did not apply it, tell the person.
DNS categories only report what a resolver filters; a verdict of unknown means FamilyFi could not look, never that it is open.
Errors: agent_scope means this connection may not do that, so the person does it in the web app; agent_remote means this computer is not on the home network.`;

/** What an assistant at FamilyFi's MCP address is told: it is signed in already, by the person's pairing code. */
export const REMOTE_INSTRUCTIONS = `FamilyFi manages a household's internet through its UniFi gateway: it blocks or allows internet, categories, apps and websites for the household's people and things.
Call household first: it says which adult you act for, your scope, and the household time zone; use it for every time you read or write.
Confirm with the person before you block or unblock someone, or pause or switch a rule: say who it affects and until when. Prefer the smallest change and offer to undo it.
To make a new rule, call draft_rule and give the person its link, whole and unchanged: nothing is blocked until they check it in FamilyFi and save it.
A change answers with its enforcement: if the gateway did not apply it, tell the person.
DNS categories only report what a resolver filters; a verdict of unknown means FamilyFi could not look, never that it is open.
Errors: agent_scope means this connection may not do that, so the person does it in the FamilyFi app.`;

/**
 * What an assistant at the assistant address behind Cloudflare Access is told: Cloudflare Access signed it in, and it
 * connects to FamilyFi once with a Rules only or Read only pairing code.
 */
export const CLOUDFLARE_ACCESS_INSTRUCTIONS = `FamilyFi manages a household's internet through its UniFi gateway: it blocks or allows internet, categories, apps and websites for the household's people and things.
Call household first: it says whether you are connected, which adult you act for, your scope, and the household time zone; use it for every time you read or write.
If you are not connected, ask the person for a pairing code from Connect an agent in the FamilyFi web app, with Rules only or Read only, then call connect with it. You connect once; it lasts until the person disconnects or revokes it.
Confirm with the person before you block or unblock someone, or pause or switch a rule: say who it affects and until when. Prefer the smallest change and offer to undo it.
To make a new rule, call draft_rule and give the person its link, whole and unchanged: nothing is blocked until they check it in FamilyFi and save it.
A change answers with its enforcement: if the gateway did not apply it, tell the person.
DNS categories only report what a resolver filters; a verdict of unknown means FamilyFi could not look, never that it is open.
Errors: agent_scope means this connection may not do that, so the person does it in the FamilyFi app.`;

/**
 * One MCP session over JSON-RPC: `handle` takes a parsed message and answers the reply to send, or
 * null for a notification. `notify` sends a notification of its own.
 * @param {{ connection: Pick<ReturnType<typeof createConnection>, "describe">, tools?: ReturnType<typeof createTools>, version?: string, instructions?: string, notify?: (message: object) => void }} options
 */
export function createServer({ connection, tools = createTools(/** @type {any} */ (connection)), version = "1.0.0", instructions = INSTRUCTIONS, notify = () => undefined }) {
  async function visibleTools() {
    const connected = await connection.describe().catch(() => null);
    return tools.filter((tool) => {
      if (tool.connected === false) return true;
      if (!connected) return false;
      if (!tool.write || connected.scope === "agent:full") return true;
      return tool.write === "rules" && connected.scope === "agent:rulesOnly";
    });
  }

  function reply(id, result) {
    return { jsonrpc: "2.0", id, result };
  }

  function error(id, code, message) {
    return { jsonrpc: "2.0", id, error: { code, message } };
  }

  async function call(name, args) {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) return null;
    try {
      // An argument the tool doesn't take is refused, never dropped: a client may still hold an older
      // version's tools, and a rule_action meant for one group would reach every group without it.
      const unknown = Object.keys(args ?? {}).filter((key) => !Object.hasOwn(tool.inputSchema.properties ?? {}, key));
      if (unknown.length) throw new FamilyFiError(`${name} takes no ${unknown.join(" or ")}. Read the tools again, then retry.`);
      const result = await tool.run(args ?? {});
      if (name === "connect" || name === "disconnect") notify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (failure) {
      const detail = failure instanceof FamilyFiError ? [failure.status, failure.code].filter(Boolean).join(" ") : "";
      const message = failure instanceof Error ? failure.message : String(failure);
      return { content: [{ type: "text", text: detail ? `${detail}: ${message}` : message }], isError: true };
    }
  }

  return {
    /** @param {any} message */
    async handle(message) {
      if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
        return error(message && message.id !== undefined ? message.id : null, -32600, "Invalid request");
      }
      const notification = message.id === undefined || message.id === null;
      if (notification) return null;
      const { id, method, params } = message;
      switch (method) {
        case "initialize": {
          const asked = params?.protocolVersion;
          return reply(id, {
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "familyfi", title: "FamilyFi", version },
            instructions,
          });
        }
        case "ping":
          return reply(id, {});
        case "tools/list":
          return reply(id, {
            tools: (await visibleTools()).map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
          });
        case "tools/call": {
          const result = await call(params?.name, params?.arguments);
          return result ? reply(id, result) : error(id, -32602, `Unknown tool: ${params?.name}`);
        }
        default:
          return error(id, -32601, `Method not found: ${method}`);
      }
    },
  };
}

/**
 * Serves MCP on stdin and stdout, one JSON-RPC message per line. Logs go to stderr only.
 * @param {ReturnType<typeof createServer>} server
 * @param {NodeJS.ReadableStream} [input]
 * @param {NodeJS.WritableStream} [output]
 */
export function serveStdio(server, input = process.stdin, output = process.stdout) {
  const write = (message) => output.write(`${JSON.stringify(message)}\n`);
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    // MCP dropped JSON-RPC batches in 2025-06-18, and no client this serves sends them.
    if (Array.isArray(parsed)) {
      write({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } });
      return;
    }
    server.handle(parsed).then(
      (answer) => answer && write(answer),
      (failure) => process.stderr.write(`familyfi-mcp: ${failure instanceof Error ? failure.stack : String(failure)}\n`),
    );
  });
  return lines;
}

async function main(argv) {
  const connection = createConnection();
  const [command, ...rest] = argv;
  if (command === "pair") {
    const connected = await connection.connect(rest.join(" "));
    process.stdout.write(`Connected to FamilyFi at ${connected.url} as ${connected.deviceName} (${connected.scope}).\n`);
    return;
  }
  if (command === "status") {
    const connected = await connection.describe();
    process.stdout.write(connected ? `Connected to FamilyFi at ${connected.url} as ${connected.deviceName} (${connected.scope}).\n` : "Not connected to FamilyFi.\n");
    return;
  }
  if (command) throw new FamilyFiError(`Unknown command ${command}. Use pair <code>, status, or nothing to serve MCP.`);
  let output = null;
  const server = createServer({ connection, version: MCP_VERSION, notify: (message) => output?.(message) });
  output = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  serveStdio(server);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((failure) => {
    process.stderr.write(`${failure instanceof Error ? failure.message : String(failure)}\n`);
    process.exitCode = 1;
  });
}
