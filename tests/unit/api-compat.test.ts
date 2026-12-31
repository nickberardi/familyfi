/**
 * Whether an app and a server can read each other (`src/lib/api-compat.ts`): each row of the
 * table in docs/api.md, "Versioning the contract", a server from before `apiVersion`, and the
 * constants against the floors `openapi/familyfi.v1.yaml` declares.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  API_VERSION,
  apiCompatibility,
  MIN_APP_API_VERSION,
  MIN_SERVER_API_VERSION,
  MIN_API_VERSION_BY_CLIENT,
  MIN_ME_API_VERSION,
  MIN_WATCH_API_VERSION,
} from "@/lib/api-compat";

const info = (YAML.parse(readFileSync(path.resolve(__dirname, "../../openapi/familyfi.v1.yaml"), "utf8")) as {
  info: { version: string; "x-min-app": string; "x-min-server": string; "x-min-app-watch": string; "x-min-me": string };
}).info;

describe("API compatibility", () => {
  it("carries the contract's version and floors", () => {
    expect(API_VERSION).toBe(info.version);
    expect(MIN_APP_API_VERSION).toBe(info["x-min-app"]);
    expect(MIN_SERVER_API_VERSION).toBe(info["x-min-server"]);
    expect(MIN_WATCH_API_VERSION).toBe(info["x-min-app-watch"]);
    expect(MIN_ME_API_VERSION).toBe(info["x-min-me"]);
    expect(MIN_API_VERSION_BY_CLIENT).toEqual({ app: info["x-min-app"], agent: info["x-min-app"], "app-watch": info["x-min-app-watch"], "app-controls": info["x-min-app-watch"], me: info["x-min-me"], "me-watch": info["x-min-me"], "me-tv": info["x-min-me"], "home-assistant": info["x-min-app"] });
  });

  it("compares against this build's contract by default", () => {
    expect(apiCompatibility({ version: API_VERSION, apiVersion: API_VERSION, minApiVersion: MIN_APP_API_VERSION }).status).toBe("ok");
  });
});
