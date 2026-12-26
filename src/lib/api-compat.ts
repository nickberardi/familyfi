import { ENGLISH } from "@/i18n/english";
import type { Words } from "@/i18n/words";
import type { ClientType } from "./client-type";
import { compareSemver, parseSemver } from "./semver";

/**
 * Whether a client and a server can read each other, decided before the client reads the
 * household. The floors are `info.x-min-app`, `info.x-min-server`, `info.x-min-app-watch` and
 * `info.x-min-me` in `openapi/familyfi.v1.yaml`; CI raises the first two from the spec diff, and the
 * watches' and FamilyFi Me's are set by hand (docs/api.md, "Versioning the contract"). `tests/unit/api-compat.test.ts` keeps these
 * constants equal to them. The native watch
 * apps port `apiCompatibility`, which `tests/fixtures/display-vectors.json` pins.
 */

/**
 * This contract's `info.version`, which is always the release version (`tests/unit/version.test.ts`).
 * A literal rather than package.json's, so a client that vendors this module, such as the companion
 * app, never bundles familyfi's package.json; `tests/unit/api-compat.test.ts` fails when it drifts.
 */
export const API_VERSION: string = "2.4.1";
/** The oldest client API version this server still serves (`info.x-min-app`). */
export const MIN_APP_API_VERSION = "2.3.5";
/** The oldest server API version a client built from this contract can read (`info.x-min-server`). */
export const MIN_SERVER_API_VERSION = "2.0.0";
/** The oldest watch app API version this server still serves (`info.x-min-app-watch`), set by hand. */
export const MIN_WATCH_API_VERSION = "0.34.0";
/** The oldest FamilyFi Me API version this server still serves (`info.x-min-me`), set by hand. */
export const MIN_ME_API_VERSION = "2.0.0";

/**
 * The oldest API version this server serves each client type, which `GET /api/v1/health?clientType=`
 * answers as `minApiVersion`. The app, agents and Home Assistant read the whole API; the Watch and the app's Siri,
 * Shortcuts and controls share the Watch's few calls; FamilyFi Me has its own floor.
 */
export const MIN_API_VERSION_BY_CLIENT: Record<ClientType, string> = {
  app: MIN_APP_API_VERSION,
  agent: MIN_APP_API_VERSION,
  "home-assistant": MIN_APP_API_VERSION,
  "app-watch": MIN_WATCH_API_VERSION,
  "app-controls": MIN_WATCH_API_VERSION,
  me: MIN_ME_API_VERSION,
  // FamilyFi Me's Watch app ships inside FamilyFi Me, so it is served from the same floor.
  "me-watch": MIN_ME_API_VERSION,
  // FamilyFi Me on a TV is FamilyFi Me's own TV build, served from the same floor.
  "me-tv": MIN_ME_API_VERSION,
};

/** The versions `GET /api/v1/health` reports. A server from before API 0.41.0 sends only `version`. */
export type HealthVersions = { version?: string; apiVersion?: string; minAppApiVersion?: string; minWatchApiVersion?: string; minApiVersion?: string };

/**
 * Which client asks: its API version, the oldest server it reads, and whether it is a watch app,
 * which the server serves from `minWatchApiVersion` rather than `minAppApiVersion`.
 */
export type ApiClient = { apiVersion: string; minServerApi: string; watch?: boolean };

/** `update_app`: the server no longer serves this client. `update_server`: the server is older than this client can read. */
export type ApiMismatch = "update_app" | "update_server";

export type ApiCompatibility =
  | { status: "ok" }
  | { status: ApiMismatch; appApiVersion: string; serverApiVersion: string };

export function apiCompatibility(
  health: HealthVersions,
  client: ApiClient = { apiVersion: API_VERSION, minServerApi: MIN_SERVER_API_VERSION },
): ApiCompatibility {
  // Before 0.41.0 the release version and the API version were the same number.
  const serverApiVersion = health.apiVersion ?? health.version;
  const server = serverApiVersion ? parseSemver(serverApiVersion) : null;
  const app = parseSemver(client.apiVersion);
  // A version that can't be read decides nothing: the household load reports whatever goes wrong.
  if (!server || !app) return { status: "ok" };
  const mismatch = { appApiVersion: app.version, serverApiVersion: server.version };
  // A client that named its type to `/health?clientType=` gets its own floor; otherwise the app's or the watches'.
  const served = health.minApiVersion ?? (client.watch ? health.minWatchApiVersion : health.minAppApiVersion);
  const minAppApi = served ? parseSemver(served) : null;
  if (minAppApi && compareSemver(app, minAppApi) < 0) return { status: "update_app", ...mismatch };
  const minServerApi = parseSemver(client.minServerApi);
  if (minServerApi && compareSemver(server, minServerApi) < 0) return { status: "update_server", ...mismatch };
  return { status: "ok" };
}

/** What the update screens say. Plain words for a parent; the versions line is for whoever helps them. */
export function apiCompatCopy({ t }: Words) {
  return {
    appTitle: t("shell.updateAppTitle"),
    appBody: t("shell.updateAppBody"),
    appAction: t("shell.updateAppAction"),
    serverTitle: t("shell.updateServerTitle"),
    serverBody: t("shell.updateServerBody"),
    serverReady: (version: string) => t("shell.updateServerReady", { version }),
    serverManual: t("shell.updateServerManual"),
    serverAction: t("shell.updateServerAction"),
    safe: t("shell.updateSafe"),
    versions: (app: string, server: string) => t("shell.updateVersions", { app, server }),
    tryAgain: t("shell.tryAgain"),
    pairApp: t("shell.updatePairApp"),
    pairServer: t("shell.updatePairServer"),
  } as const;
}

/**
 * Pairing stopped before spending the code: this client and the server can't read each other. Its
 * message is English, for a log; `reason` is the entry to show.
 */
export class ApiMismatchError extends Error {
  readonly reason: "shell.updatePairApp" | "shell.updatePairServer";
  constructor(readonly compatibility: Exclude<ApiCompatibility, { status: "ok" }>) {
    const reason = compatibility.status === "update_app" ? "shell.updatePairApp" : "shell.updatePairServer";
    super(ENGLISH.t(reason));
    this.reason = reason;
    this.name = "ApiMismatchError";
  }
}
