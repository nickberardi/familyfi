import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { CHECKUP_CHECKS } from "@/lib/checkup";
import { ALERT_KINDS } from "@/lib/alert-kinds";

describe("openapi contract", () => {
  const spec = YAML.parse(
    readFileSync(path.join(process.cwd(), "openapi/familyfi.v1.yaml"), "utf8"),
  ) as { paths: Record<string, unknown>; components: Record<string, Record<string, unknown>> };

  it("uses a change summary for mutations and a full change for polling", () => {
    const paths = spec.paths as Record<string, Record<string, {
      responses?: Record<string, {
        content?: { "application/json"?: { schema?: { properties?: { change?: { $ref?: string } } } } };
      }>;
    }>>;
    const changeResponses = Object.entries(paths).flatMap(([route, operations]) =>
      Object.entries(operations).flatMap(([method, operation]) =>
        Object.values(operation.responses ?? {}).flatMap((response) => {
          const reference = response.content?.["application/json"]?.schema?.properties?.change?.$ref;
          return reference ? [{ route, method, reference }] : [];
        }),
      ),
    );

    // Polling a change returns the full Change; every mutation returns a ChangeSummary.
    // No counts: a new mutation route follows the rule without editing this test.
    const polling = { route: "/api/v1/changes/{id}", method: "get", reference: "#/components/schemas/Change" };
    expect(changeResponses).toContainEqual(polling);
    const mutations = changeResponses.filter(({ route, method }) => !(route === polling.route && method === polling.method));
    expect(mutations.length).toBeGreaterThan(0);
    expect(mutations.filter(({ reference }) => reference !== "#/components/schemas/ChangeSummary")).toEqual([]);
  });

  it("lets every operation be asked for a language, but the ones assistants call", () => {
    const paths = spec.paths as Record<string, { parameters?: { $ref?: string }[] }>;
    const without = Object.keys(paths).filter((route) => !paths[route].parameters?.some((parameter) => parameter.$ref === "#/components/parameters/AcceptLanguage"));
    expect(without.sort()).toEqual(["/api/v1/mcp", "/api/v1/oauth/authorize", "/api/v1/oauth/register", "/api/v1/oauth/token"]);
  });

  it("marks every response field required unless the server sometimes leaves it out", () => {
    // Clients are generated from this document (familyfi#124): a field missing from `required`
    // is typed as possibly absent. A field that applies to only some objects of a type is left
    // out of the others (docs/api.md); one that applies but is empty is `null`. Only fields the
    // server really omits belong here. Integration tests check every response against these schemas.
    const sometimesOmitted = [
      "Rule.filterValues", // only on a filter rule
      "FilterItem.description", // only on an item that has one
      "RulePlan.notOffered", // only when the rule keeps a selection its plugin doesn't offer
      "RulePolicyProblem.needs", // only on a problem one item fixes
      "Health.apiVersion", // always sent, but servers before 0.41.0 leave it out: required would raise x-min-server
      "Health.minApiVersion", // only with ?clientType= naming a client type this server knows
      "Health.revision", // only when the database answered
      "Health.error", // only when degraded by configuration
      "Health.gateway", // only with ?gateway=true, for a session, while ready
      "Household.alertsRelay", // always sent, but servers before 1.4.0 leave it out: required would raise x-min-server
      "Household.askTimeoutMinutes", // likewise, servers before 2.0.0
      "Household.askWaitMinutes", // likewise
      "Household.askAheadMinutes", // servers before 2.1.0
      "SessionResponse.askAheadMinutes", // servers before 2.1.0
      "Household.area", // never to an agent; older servers leave it out
      "Household.wifiNames", // likewise
      "Household.consoleArea", // only where the console's map could be read, never to an agent
      "Household.consoleTimezone", // only where the console's time zone could be read
      "Household.setup", // a browser and the full app only, never in the demo
      "Household.routeLookup", // always sent, but 2.2.2 pre-release servers built before it leave it out: required would raise x-min-server
      "RemoteAccess.homeEndpointId", // likewise
      "Household.familyfiComputer", // only once FamilyFi knows anything about the computer it runs on
      "FamilyfiComputer.notice", // only until Devices' note is read
      "FamilyfiComputer.notice.movedFromGroup", // only when it was in a group
      "Device.runsFamilyFi", // only on the computer FamilyFi runs on
      "Device.name", // only once a name is given in FamilyFi; older servers leave it out
      "Device.firstSeenAt", // always sent, but 2.2.2 pre-release servers built before it leave it out: required would raise x-min-server
      "Device.overrides", // only on a device that is blocked, unblocked or has a rule lifted apart from its group
      "Device.pairedApp", // only on a device a paired app runs on
      "ConnectionUnifiStatus.lastReachedAt", // servers before 2.3.6 leave it out
      "Device.lastSeenAt", // only from GET /devices/{mac}; the list leaves it out
      "Device.presenceCheckedAt", // only from GET /devices/{mac}; the list leaves it out
      "Device.pairedApp.groupId", // only when the app is paired for a family member
      "Device.pairedApp.person", // with groupId
      "PairedDevice.networkMac", // only for apps FamilyFi ties to a device on the network
      "PairedDevice.networkMacSource", // with networkMac
      "ConnectionStatus.house", // older servers leave it out
      "ConnectionHouse.subnets", // always sent, but 2.2.0 pre-release servers built before it leave it out: required would raise x-min-server
      "PairedDevice.appVersion", // always sent, but 2.0.0 pre-release servers built before it leave it out: required would raise x-min-server
      "PairedDevice.alerts", // only for app:full devices, the only ones that register for alerts
      "PairedDevice.person", // only for a child's phone (me), which signs in for a person
      "PairedDevice.protection", // only for a child's iPhone or iPad (me) once it has told its Screen Time permission
      "PairedDevice.protectionAt", // with protection
      "PairedDevice.routineReport", // only for a child's phone (me), and only to an administrator
      "PairedDevice.routineSentAt", // with routineReport
      "Session.personId", // only for a child's phone (kind person), which signs in for a person
      "SyncStatus.lastRun.failure", // only for a failure whose cause FamilyFi knows; servers before 2.4.2 leave it out
      "Change.actor", // never to an agent, nor once the adult's account is removed; servers before 1.5.0 leave it out
      "Change.actor.device", // only through a paired device that is still on record, never for a web sign-in
      "Error.error.link", // only where there is somewhere to go next, such as demo_locked
      "Error.error.sites", // only on a UniFi connection test or save that needs a site chosen
      "UnifiSettings.siteName", // always sent, but servers before 2.2.2 leave it out: required would raise x-min-server
      "UpstreamDomain.block", // only on a category a rule can block
      "PATCH /api/v1/upstream/categories/{id} 200.change", // only when the save changed the websites to block too
      "POST /api/v1/settings/unifi/test 200.sites", // only when the console has more than one site
      "PairedClaim.connection", // never for agents
      "PairedClaim.connection.endpoint", // only when the invite named a route
      "PairedInviteIssued.invite.url", // only for an agent
      "CheckupFinding.details.devices", // only for a check about devices
      "CheckupFinding.details.devices.wired", // only for Sonos wired and on Wi-Fi
      "CheckupFinding.details.networks", // only for a check about networks
      "CheckupFinding.details.rules", // only for a rule covering the computer FamilyFi runs on
      "CheckupFinding.details.phone", // only for me_phone_network
      "CheckupFinding.details.phone.group", // only for other_group
      "CheckupFinding.details.networks.clientCount", // only for networks FamilyFi doesn't manage
      "CheckupFinding.details.networks.dnsServers", // only for a network's own DNS
      "CheckupFinding.details.wifis", // only for a check about Wi-Fi
      "CheckupFinding.details.policies", // only for leftover policies
      "CheckupFinding.details.policies.copyOf", // only for an old copy of one of FamilyFi's own
      "CheckupFinding.details.updateTag", // only for an update tag FamilyFi does not know
      "CheckupFinding.details.currentVersion", // only for a newer release on offer
      "CheckupFinding.details.latestVersion", // only for a newer release on offer
      "CheckupFinding.details.homePort", // only for a home port that refused FamilyFi
      "CheckupFinding.details.drift", // only for a rule changed in UniFi
      "CheckupFinding.details.drift.group", // only for a group's pause
      "CheckupFinding.details.drift.changes.familyfi", // every change but `other`
      "CheckupFinding.details.drift.changes.gateway", // every change but `other`
      "Group.blockButtonRuleId", // only when the group's Block button blocks one of its rules, not all internet
      "Group.kidsCanAsk", // only on a Things group
      "Group.ask", // only when a child's phone asked in the last day
      "Group.status", // only with ?include=status
      "GroupCardStatus.line", // only when the badge does not say it all
      "GroupCardStatus.block", // only while `blocked` is false
      "GroupCardStatus.block.ruleId", // only when turning the switch on puts the Block button rule back
      "GroupCardStatus.block.name", // with ruleId
      "GroupCardStatus.internet", // always sent, but 2.2.1 pre-release servers built before it leave it out: required would raise x-min-server
      "GroupCardStatus.rules", // likewise
      "GroupRuleStatus.until", // only while the rule blocks and its windows end
      "GroupAsk.from", // only for an ask on a shared Thing
      "GroupAsk.ruleId", // only for an ask about a rule
      "GroupAsk.minutes", // for an ask about a rule, and an ask to unblock with a length
      "Suspension.resumesAt", // only during a pause's break
      "GroupAsk.expiresAt", // only while waiting
      "GroupAsk.answeredAt", // only for yes and no
      "GroupAsk.by", // only for yes and no
      "GroupAsk.askAgainAt", // only for no
      "GroupAsk.deviceMac", // only for parents, while the ask is about one device
      "Rule.groupIds", // only when scope is group, never on quarantine
      "Rule.groupPauses", // only when scope is group, never on quarantine
      "Rule.networkIds", // only when scope is network
      "Rule.windows", // only when mode is scheduled
      "Rule.countries", // only on Block countries
      "Rule.blockPrivateRelay", // only on Lock DNS
      "Rule.openDns", // only on Lock DNS
      "ScreenTimeProfile.selection", // only with ?include=selection
      "ScreenTimeProfile.settings", // always sent, but servers before it leave it out: required would raise x-min-server
      "RoutineSettings.denyAppInstallation", // a setting is true or absent
      "RoutineSettings.denyMultiplayerGaming", // likewise
      "RoutineSettings.denyAddingFriends", // likewise
      "RoutineSettings.denySiri", // likewise
      "RoutineSettings.webFilter", // absent when the profile filters no websites
      "ScreenTime.alwaysAllowed.selection", // only with ?include=selection
    ];
    type Schema = Record<string, unknown> & {
      $ref?: string;
      properties?: Record<string, Schema>;
      required?: string[];
      items?: Schema;
      allOf?: Schema[];
      oneOf?: Schema[];
      anyOf?: Schema[];
    };
    const resolve = (ref: string) =>
      ref.replace(/^#\//, "").split("/").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], spec) as Schema;

    const optional = new Set<string>();
    const seen = new Set<string>();
    const walk = (schema: Schema | undefined, at: string) => {
      if (!schema || typeof schema !== "object") return;
      if (schema.$ref) {
        if (seen.has(schema.$ref)) return;
        seen.add(schema.$ref);
        const name = schema.$ref.replace(/^#\/components\/schemas\//, "").replace(/\/properties\//g, ".");
        return walk(resolve(schema.$ref), name);
      }
      for (const [key, property] of Object.entries(schema.properties ?? {})) {
        if (!schema.required?.includes(key)) optional.add(`${at}.${key}`);
        walk(property, `${at}.${key}`);
      }
      walk(schema.items, at);
      for (const branch of [...(schema.allOf ?? []), ...(schema.oneOf ?? []), ...(schema.anyOf ?? [])]) walk(branch, at);
    };

    const paths = spec.paths as Record<string, Record<string, { responses?: Record<string, Schema> }>>;
    for (const [route, operations] of Object.entries(paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        for (const [status, response] of Object.entries(operation.responses ?? {})) {
          const resolved = (response.$ref ? resolve(response.$ref) : response) as {
            content?: Record<string, { schema?: Schema }>;
          };
          for (const content of Object.values(resolved.content ?? {})) {
            walk(content.schema, `${method.toUpperCase()} ${route} ${status}`);
          }
        }
      }
    }

    expect([...optional].sort()).toEqual([...sometimesOmitted].sort());
  });

  it("lists every Checkup check the server runs, as a list that may grow", () => {
    const schema = spec.components.schemas.CheckupCheck as { enum?: string[]; "x-extensible-enum"?: string[] };
    expect(schema.enum).toBeUndefined();
    expect(schema["x-extensible-enum"]).toEqual([...CHECKUP_CHECKS]);
  });

  it("lists every alert kind the server sends, as a list that may grow", () => {
    const schema = spec.components.schemas.AlertKind as { description: string; "x-extensible-enum"?: string[] };
    expect(schema["x-extensible-enum"]).toEqual([...ALERT_KINDS]);
    for (const kind of ALERT_KINDS) expect(schema.description, kind).toContain(`\`${kind}\``);
  });
});
