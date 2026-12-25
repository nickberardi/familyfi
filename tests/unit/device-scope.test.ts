import { describe, expect, it } from "vitest";
import { CLIENT_TYPES, CLIENT_SCOPE_VALUES } from "@/lib/client-type";
import { deviceRouteAllowed, isFullApp, isHomeAssistant, isValidScope } from "@/server/device-scope";

function allowed(clientType: string, scope: string, method: string, path: string) {
  return deviceRouteAllowed({ clientType, scope, method, path, deviceId: "device-1" });
}

const HOUSEHOLD_WRITES: [string, string][] = [
  ["POST", "/api/v1/groups"],
  ["PATCH", "/api/v1/rules/r1"],
  ["PUT", "/api/v1/devices/02:00:00:00:00:01/assignment"],
  ["POST", "/api/v1/sync/retry"],
];
const RULE_VERBS: [string, string][] = [
  ["POST", "/api/v1/groups/g1/block"],
  ["POST", "/api/v1/rules/r1/pause"],
  ["POST", "/api/v1/rules/r1/enable"],
];
/** Blocking and unblocking one device: only what has a device screen, or acts on rules for a person. */
const DEVICE_BLOCK_VERBS: [string, string][] = ["block", "unblock", "resume", "extend"].map(
  (verb): [string, string] => ["POST", `/api/v1/devices/02:00:00:00:00:01/${verb}`],
);
const NEVER_FOR_AGENTS: [string, string][] = [
  ["GET", "/api/v1/accounts"],
  ["PUT", "/api/v1/accounts/a1/password"],
  ["GET", "/api/v1/settings/unifi"],
  ["PUT", "/api/v1/settings/household"],
  ["GET", "/api/v1/groups/g1/resolver"],
  ["PUT", "/api/v1/upstream/resolver"],
  ["GET", "/api/v1/connection"],
  ["GET", "/api/v1/paired/devices"],
  ["POST", "/api/v1/paired/invites"],
  ["PATCH", "/api/v1/paired/devices/someone-else"],
  ["PUT", "/api/v1/connection/tunnel"],
  ["DELETE", "/api/v1/paired/devices/someone-else"],
  ["PUT", "/api/v1/paired/devices/device-1/push"],
  ["DELETE", "/api/v1/paired/devices/device-1/push"],
  ["GET", "/api/v1/paired/devices/device-1/alerts"],
  ["PUT", "/api/v1/paired/devices/device-1/alerts"],
  ["PUT", "/api/v1/settings/update/schedule"],
  ["POST", "/api/v1/settings/update/check"],
];
/** A parent's answer to a child's ask: from Home Assistant, acting for the parent who connected it, and from the app's Watch. */
const ANSWER: [string, string] = ["POST", "/api/v1/groups/g1/asks/a1/answer"];
/** A parent's answer, and installing an update: what Home Assistant does for the parent who connected it. */
const PARENT_FOR_HOME_ASSISTANT: [string, string][] = [
  ANSWER,
  ["GET", "/api/v1/settings/update"],
  ["POST", "/api/v1/settings/update/install"],
];

describe("device scopes", () => {
  it("lets each client type hold only its own scopes", () => {
    const valid = CLIENT_TYPES.flatMap((clientType) => CLIENT_SCOPE_VALUES.filter((scope) => isValidScope(clientType, scope)).map((scope) => `${clientType} ${scope}`));
    expect(valid.sort()).toEqual(["agent agent:full", "agent agent:readOnly", "agent agent:rulesOnly", "app app:full", "app-controls app:rulesOnly", "app-watch app:rulesOnly", "home-assistant home-assistant:full", "me me:askOnly", "me-tv me:askOnly", "me-watch me:askOnly"]);
  });

  it("refuses everything for a scope its client type may not hold, or one it does not know", () => {
    for (const [clientType, scope] of [["app-watch", "app:full"], ["agent", "app:rulesOnly"], ["app", "agent:readOnly"], ["app-controls", "app:full"], ["app", "full"], ["watch", "app:rulesOnly"], ["me", "app:full"], ["app-watch", "app:full"], ["agent", "me:askOnly"], ["agent", "home-assistant:full"], ["home-assistant", "agent:full"]] as const) {
      expect(allowed(clientType, scope, "GET", "/api/v1/groups"), `${clientType} ${scope}`).toBe(false);
    }
  });

  it("me:askOnly reads its session, connection, own group, shared Things and their rules, asks for more time, and un-pairs, reports or registers alerts only for itself", () => {
    // The group routes answer it only for its own group and the Things shared with children.
    for (const [method, path] of [["GET", "/api/v1/auth/session"], ["GET", "/api/v1/connection"], ["GET", "/api/v1/groups"], ["GET", "/api/v1/groups/g1"], ["GET", "/api/v1/rules"], ["GET", "/api/v1/groups/g1/screen-time"], ["POST", "/api/v1/groups/g1/asks"], ["DELETE", "/api/v1/paired/devices/device-1"], ["PATCH", "/api/v1/paired/devices/device-1"], ["PUT", "/api/v1/paired/devices/device-1/push"], ["DELETE", "/api/v1/paired/devices/device-1/push"]]) {
      expect(allowed("me", "me:askOnly", method, path), `${method} ${path}`).toBe(true);
    }
    // Only the phone applies Screen Time profiles: its Watch and a TV never read them.
    expect(allowed("me-watch", "me:askOnly", "GET", "/api/v1/groups/g1/screen-time")).toBe(false);
    expect(allowed("me-tv", "me:askOnly", "GET", "/api/v1/groups/g1/screen-time")).toBe(false);
    const household: [string, string][] = [["GET", "/api/v1/rules/r1"], ["GET", "/api/v1/changes/c1"], ["GET", "/api/v1/paired/devices"], ["DELETE", "/api/v1/paired/devices/someone-else"], ["PATCH", "/api/v1/paired/devices/someone-else"], ["PUT", "/api/v1/groups/g1"], ["DELETE", "/api/v1/groups/g1"], ["GET", "/api/v1/groups/g1/devices"], ["POST", "/api/v1/groups/g1/asks/a1/answer"], ["GET", "/api/v1/groups/g1/asks"], ["PUT", "/api/v1/paired/devices/someone-else/push"], ["DELETE", "/api/v1/paired/devices/someone-else/push"]];
    // `GET /connection` is the one call it shares with the agents' never-list: it needs the manifest away from home.
    // It also sets up its Watch (`POST /paired/invites`, which takes only `?claim=true` and `me-watch` from it),
    // and registers its own alerts (`/push`, which takes only `ask.answered` from it).
    expect(allowed("me", "me:askOnly", "POST", "/api/v1/paired/invites")).toBe(true);
    const mine = ["GET /api/v1/connection", "POST /api/v1/paired/invites", "PUT /api/v1/paired/devices/device-1/push", "DELETE /api/v1/paired/devices/device-1/push"];
    const never = NEVER_FOR_AGENTS.filter(([method, path]) => !mine.includes(`${method} ${path}`));
    for (const [method, path] of [...household, ...RULE_VERBS, ...HOUSEHOLD_WRITES, ...never]) expect(allowed("me", "me:askOnly", method, path), `${method} ${path}`).toBe(false);
  });

  it("me:askOnly on FamilyFi Me's Watch is the phone's list without setting up a Watch or reporting Screen Time", () => {
    for (const [method, path] of [["GET", "/api/v1/auth/session"], ["GET", "/api/v1/connection"], ["GET", "/api/v1/groups"], ["GET", "/api/v1/groups/g1"], ["GET", "/api/v1/rules"], ["POST", "/api/v1/groups/g1/asks"], ["DELETE", "/api/v1/paired/devices/device-1"]]) {
      expect(allowed("me-watch", "me:askOnly", method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [["POST", "/api/v1/paired/invites"], ["PATCH", "/api/v1/paired/devices/device-1"], ["PUT", "/api/v1/paired/devices/device-1/push"], ["DELETE", "/api/v1/paired/devices/someone-else"], ["GET", "/api/v1/paired/devices"], ...RULE_VERBS, ...HOUSEHOLD_WRITES]) {
      expect(allowed("me-watch", "me:askOnly", method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("me:askOnly on a TV reads and asks for its group, un-pairs itself, and sets up, reports and registers nothing", () => {
    for (const [method, path] of [["GET", "/api/v1/auth/session"], ["GET", "/api/v1/connection"], ["GET", "/api/v1/groups"], ["GET", "/api/v1/groups/g1"], ["GET", "/api/v1/rules"], ["POST", "/api/v1/groups/g1/asks"], ["DELETE", "/api/v1/paired/devices/device-1"]]) {
      expect(allowed("me-tv", "me:askOnly", method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [["POST", "/api/v1/paired/invites"], ["PATCH", "/api/v1/paired/devices/device-1"], ["PUT", "/api/v1/paired/devices/device-1/push"], ["DELETE", "/api/v1/paired/devices/someone-else"], ["GET", "/api/v1/paired/devices"], ...RULE_VERBS, ...HOUSEHOLD_WRITES]) {
      expect(allowed("me-tv", "me:askOnly", method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("app:full allows whatever the account may", () => {
    for (const [method, path] of [...HOUSEHOLD_WRITES, ...NEVER_FOR_AGENTS]) expect(allowed("app", "app:full", method, path)).toBe(true);
  });

  it("app:rulesOnly on a Watch is lists, the rule verbs, its manifest and a parent's answer to an ask, nothing else", () => {
    for (const path of ["/api/v1/auth/session", "/api/v1/connection", "/api/v1/groups", "/api/v1/rules", "/api/v1/changes/c1"]) {
      expect(allowed("app-watch", "app:rulesOnly", "GET", path), path).toBe(true);
    }
    for (const [method, path] of [...RULE_VERBS, ANSWER]) expect(allowed("app-watch", "app:rulesOnly", method, path), path).toBe(true);
    // It answers an ask; it never files one.
    expect(allowed("app-watch", "app:rulesOnly", "POST", "/api/v1/groups/g1/asks")).toBe(false);
    expect(allowed("app-watch", "app:rulesOnly", "DELETE", "/api/v1/paired/devices/device-1")).toBe(true);
    for (const path of ["/api/v1/groups/g1", "/api/v1/rules/r1", "/api/v1/devices", "/api/v1/settings/household", "/api/v1/sync", "/openapi"]) {
      expect(allowed("app-watch", "app:rulesOnly", "GET", path), path).toBe(false);
    }
    for (const [method, path] of HOUSEHOLD_WRITES) expect(allowed("app-watch", "app:rulesOnly", method, path), `${method} ${path}`).toBe(false);
  });

  it("app:rulesOnly on the app's controls is the Watch's list, call for call, without answering an ask", () => {
    const calls: [string, string][] = [
      ...["/api/v1/auth/session", "/api/v1/connection", "/api/v1/groups", "/api/v1/rules", "/api/v1/changes/c1", "/api/v1/groups/g1", "/api/v1/devices", "/api/v1/paired/devices"].map((path): [string, string] => ["GET", path]),
      ...RULE_VERBS,
      ...HOUSEHOLD_WRITES,
      ...NEVER_FOR_AGENTS,
      ["DELETE", "/api/v1/paired/devices/device-1"],
      ["POST", "/api/v1/rules/quarantine/enable"],
    ];
    for (const [method, path] of calls) {
      expect(allowed("app-controls", "app:rulesOnly", method, path), `${method} ${path}`).toBe(allowed("app-watch", "app:rulesOnly", method, path));
    }
    expect(allowed("app-controls", "app:rulesOnly", ...ANSWER)).toBe(false);
    expect(allowed("app-controls", "app:rulesOnly", "POST", "/api/v1/groups/g1/unblock")).toBe(true);
    expect(allowed("app-controls", "app:rulesOnly", "POST", "/api/v1/paired/invites")).toBe(false);
  });

  it("counts only app:full as the app itself, never the client alone", () => {
    expect(isFullApp({ clientType: "app", scope: "app:full" })).toBe(true);
    expect(isFullApp({ clientType: "app-controls", scope: "app:rulesOnly" })).toBe(false);
    expect(isFullApp({ clientType: "app-watch", scope: "app:rulesOnly" })).toBe(false);
    expect(isFullApp({ clientType: "agent", scope: "agent:full" })).toBe(false);
    expect(isFullApp(null)).toBe(false);
  });

  it("agent:readOnly reads the household and the contract, and changes nothing", () => {
    for (const path of ["/api/v1/groups", "/api/v1/groups/g1", "/api/v1/rules/r1", "/api/v1/devices/02:00:00:00:00:01", "/api/v1/changes/c1", "/api/v1/settings/household", "/openapi"]) {
      expect(allowed("agent", "agent:readOnly", "GET", path), path).toBe(true);
    }
    for (const [method, path] of [...HOUSEHOLD_WRITES, ...RULE_VERBS, ...PARENT_FOR_HOME_ASSISTANT]) expect(allowed("agent", "agent:readOnly", method, path), `${method} ${path}`).toBe(false);
  });

  it("agent:rulesOnly reads the household and acts on rules and a group's unblock, and makes or edits nothing", () => {
    for (const path of ["/api/v1/groups", "/api/v1/rules/r1", "/api/v1/devices/02:00:00:00:00:01", "/api/v1/settings/household"]) {
      expect(allowed("agent", "agent:rulesOnly", "GET", path), path).toBe(true);
    }
    for (const [method, path] of [...RULE_VERBS, ["POST", "/api/v1/groups/g1/unblock"], ["POST", "/api/v1/rules/quarantine/pause"]]) {
      expect(allowed("agent", "agent:rulesOnly", method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [...HOUSEHOLD_WRITES, ["DELETE", "/api/v1/rules/r1"], ["DELETE", "/api/v1/devices/02:00:00:00:00:01"], ["POST", "/api/v1/rules/quarantine/enable"]]) {
      expect(allowed("agent", "agent:rulesOnly", method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("lets the app, an agent that acts on rules and Home Assistant block one device, never a Watch, the app's controls or a child's device", () => {
    const holders = [["app", "app:full"], ["agent", "agent:full"], ["agent", "agent:rulesOnly"], ["home-assistant", "home-assistant:full"]];
    const others = [["agent", "agent:readOnly"], ["app-watch", "app:rulesOnly"], ["app-controls", "app:rulesOnly"], ["me", "me:askOnly"], ["me-watch", "me:askOnly"], ["me-tv", "me:askOnly"]];
    for (const [method, path] of DEVICE_BLOCK_VERBS) {
      for (const [client, scope] of holders) expect(allowed(client!, scope!, method, path), `${client} ${scope} ${path}`).toBe(true);
      for (const [client, scope] of others) expect(allowed(client!, scope!, method, path), `${client} ${scope} ${path}`).toBe(false);
      expect(allowed("agent", "agent:rulesOnly", "GET", path), `GET ${path}`).toBe(false);
    }
    for (const path of ["rules/internet/pause", "rules/r1/resume", "unblock/end", "unblock/extend", "unblock/now", "rules/r1"]) {
      expect(allowed("agent", "agent:full", "POST", `/api/v1/devices/02:00:00:00:00:01/${path}`), path).toBe(false);
    }
  });

  it("lets every agent speak MCP, and no other device", () => {
    for (const scope of ["agent:full", "agent:rulesOnly", "agent:readOnly"]) expect(allowed("agent", scope, "POST", "/api/v1/mcp"), scope).toBe(true);
    expect(allowed("app-watch", "app:rulesOnly", "POST", "/api/v1/mcp")).toBe(false);
    expect(allowed("me", "me:askOnly", "POST", "/api/v1/mcp")).toBe(false);
  });

  it("agent:full also changes household controls", () => {
    for (const [method, path] of [...HOUSEHOLD_WRITES, ...RULE_VERBS]) expect(allowed("agent", "agent:full", method, path), `${method} ${path}`).toBe(true);
  });

  it("leaves answering asks and installing updates to Home Assistant, never an agent", () => {
    for (const scope of ["agent:full", "agent:rulesOnly", "agent:readOnly"]) {
      for (const [method, path] of PARENT_FOR_HOME_ASSISTANT) expect(allowed("agent", scope, method, path), `${scope} ${method} ${path}`).toBe(false);
    }
  });

  it("home-assistant:full does what agent:full does, answers asks and installs updates, and never speaks MCP", () => {
    for (const [method, path] of [...HOUSEHOLD_WRITES, ...RULE_VERBS, ...PARENT_FOR_HOME_ASSISTANT]) {
      expect(allowed("home-assistant", "home-assistant:full", method, path), `${method} ${path}`).toBe(true);
    }
    expect(allowed("home-assistant", "home-assistant:full", "GET", "/api/v1/groups")).toBe(true);
    expect(allowed("home-assistant", "home-assistant:full", "POST", "/api/v1/mcp")).toBe(false);
    expect(allowed("home-assistant", "home-assistant:full", "POST", "/api/v1/rules/quarantine/enable")).toBe(false);
    expect(allowed("home-assistant", "home-assistant:full", "GET", "/api/v1/accounts")).toBe(false);
    // Only Home Assistant holds it.
    expect(allowed("agent", "home-assistant:full", "GET", "/api/v1/groups")).toBe(false);
    expect(allowed("home-assistant", "agent:full", "GET", "/api/v1/groups")).toBe(false);
  });

  it("counts only Home Assistant with its own scope as Home Assistant", () => {
    expect(isHomeAssistant({ clientType: "home-assistant", scope: "home-assistant:full" })).toBe(true);
    expect(isHomeAssistant({ clientType: "agent", scope: "agent:full" })).toBe(false);
    expect(isHomeAssistant({ clientType: "home-assistant", scope: "agent:full" })).toBe(false);
    expect(isHomeAssistant(null)).toBe(false);
  });

  it("no agent scope reaches accounts, settings, resolvers or connection management", () => {
    for (const scope of ["agent:full", "agent:rulesOnly", "agent:readOnly"]) {
      for (const [method, path] of NEVER_FOR_AGENTS) expect(allowed("agent", scope, method, path), `${scope} ${method} ${path}`).toBe(false);
    }
  });

  it("lets a Watch or an agent pause quarantine, never switch, edit or delete it", () => {
    const lifts: [string, string][] = [["POST", "/api/v1/rules/quarantine/pause"], ["POST", "/api/v1/rules/quarantine/extend"], ["POST", "/api/v1/rules/quarantine/resume"]];
    const switches: [string, string][] = [
      ["POST", "/api/v1/rules/quarantine/enable"],
      ["PATCH", "/api/v1/rules/quarantine"],
      ["DELETE", "/api/v1/rules/quarantine"],
    ];
    for (const [client, scope] of [["app-watch", "app:rulesOnly"], ["agent", "agent:full"]] as const) {
      for (const [method, path] of lifts) expect(allowed(client, scope, method, path), `${client} ${method} ${path}`).toBe(true);
      for (const [method, path] of switches) expect(allowed(client, scope, method, path), `${client} ${method} ${path}`).toBe(false);
    }
    expect(allowed("agent", "agent:readOnly", "GET", "/api/v1/rules/quarantine")).toBe(true);
    for (const [method, path] of switches) expect(allowed("app", "app:full", method, path), `app ${method} ${path}`).toBe(true);
  });

  it("lets an agent disconnect only itself", () => {
    expect(allowed("agent", "agent:readOnly", "DELETE", "/api/v1/paired/devices/device-1")).toBe(true);
    expect(allowed("agent", "agent:full", "DELETE", "/api/v1/paired/devices/device-2")).toBe(false);
  });

  it("does not match a longer path that starts like an allowed one", () => {
    expect(allowed("agent", "agent:full", "GET", "/api/v1/groups/g1/extra")).toBe(false);
    expect(allowed("app-watch", "app:rulesOnly", "POST", "/api/v1/rules/r1/pause/now")).toBe(false);
  });
});
