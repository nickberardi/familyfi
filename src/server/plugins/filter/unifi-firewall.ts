/**
 * The firewall half of the UniFi plugin. A rule's categories, apps and websites become firewall
 * policies, one per window in each zone its devices are in, planned by the same planner the core
 * uses. The plugin records each policy it made in its `PluginStore` under "policy:" plus the
 * policy's key, and changes and removes only those.
 */

import { isDeepStrictEqual } from "node:util";
import { BLOCKED_WEBSITES, dpiItemId, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { appsPolicyName, websitesPolicyName } from "@/lib/policy-names";
import type { CategoryWebsites } from "@/lib/rules";
import type { UnifiClient } from "../../unifi/client";
import { gatewayDrift } from "../../unifi/drift";
import { saveMessage, type Message } from "@/i18n/message";
import { randomToken } from "../../crypto";
import { errorText } from "../../message-error";
import { UnifiHttpError } from "../../unifi/errors";
import { policyFingerprint } from "../../unifi/fingerprint";
import { LOST_CREATE_GRACE_MS, reclaims } from "../../unifi/lost-creates";
import { toPolicyUpdate } from "../../unifi/payloads";
import {
  planRulePolicies,
  plannedRuleKey,
  rulePolicyWrite,
  WEBSITES_WINDOW_SUFFIX,
  type PlannedRulePolicy,
  type PlanRule,
  type PlanRuleNetwork,
} from "../../unifi/plan-rules";
import type { NetworkScope } from "../../unifi/scope";
import type { FirewallPolicy, FirewallPolicyWrite } from "../../unifi/types";
import { collapseSchedule, type PluginStore, type Rule } from "./plugin";

/** The gateway facts firewall policies are planned from. The core reads them each pass. */
export type UnifiSite = {
  destinationZoneId: string;
  zoneNames: Record<string, string>;
  /** Every assigned device a policy may name. Never the computer FamilyFi runs on. */
  devices: { mac: string; groupId: string; zoneId: string | null; inScope: boolean }[];
  networks: PlanRuleNetwork[];
  networkScope: NetworkScope;
  /** Websites each curated category blocks too, from the Categories page. */
  categoryWebsites: CategoryWebsites;
  /** The computer FamilyFi runs on, which no policy may name. */
  familyfiMac: string | null;
};

/** What the plugin keeps about one firewall policy, under "policy:" + the policy's key. */
export type UnifiPolicyObject = {
  ruleId: string;
  externalId: string | null;
  /** The fingerprint of the write FamilyFi wants. */
  fingerprint: string;
  /** The fingerprint the gateway last held. */
  observed: string | null;
  error: string | null;
  /** A create whose answer hasn't come: the gateway's ids before it, and what was sent. */
  pending?: { before: string[]; write: FirewallPolicyWrite };
  /** What someone last changed on this policy in the UniFi console (`GatewayDriftChange[]`). */
  drift: unknown | null;
  driftSeenAt: string | null;
};

export type UnifiFirewallClient = Pick<UnifiClient, "listPolicies" | "getPolicy" | "createPolicy" | "updatePolicy" | "deletePolicy">;

/** A category and app policy sit side by side when a rule blocks both, keyed by the window with this. */
export const APPS_WINDOW_SUFFIX = "+apps";
export const POLICY_PREFIX = "policy:";
/** In the key of a record kept only for a create still unanswered, once its policy is replaced or no longer wanted. */
const LATE_SUFFIX = "|late-";

/** How soon the same console change seen again counts as the gateway's own doing, not a person's. */
const DRIFT_REPEAT_MS = 10 * 60_000;

/** The categories, apps and websites a rule blocks through the firewall. */
export function firewallPicks(rule: Rule): { categories: number[]; apps: number[]; websites: string[] } {
  const picks = { categories: [] as number[], apps: [] as number[], websites: [] as string[] };
  for (const [id, item] of Object.entries(rule.values)) {
    if (id === BLOCKED_WEBSITES) {
      // Websites the rule puts in the content filter make no firewall policy.
      if (Array.isArray(item.value) && rule.values[WEBSITES_CONTENT_FILTER]?.value !== true) picks.websites = [...new Set(item.value)].sort();
      continue;
    }
    const dpi = dpiItemId(id);
    if (dpi && item.value === true) (dpi.kind === "category" ? picks.categories : picks.apps).push(dpi.id);
  }
  picks.categories.sort((a, b) => a - b);
  picks.apps.sort((a, b) => a - b);
  return picks;
}

export function hasFirewallPicks(rule: Rule): boolean {
  const picks = firewallPicks(rule);
  return picks.categories.length + picks.apps.length + picks.websites.length > 0;
}

const LIVE = "live";
const LIFTED = "lifted";

/** The firewall policies these filters need, and the rules whose policies stay while devices are out of view. */
export async function firewallPolicies(
  rules: Rule[],
  site: UnifiSite,
): Promise<{ policies: PlannedRulePolicy[]; retainRuleIds: Set<string>; ruleOf: Map<string, Rule> }> {
  const policies: PlannedRulePolicy[] = [];
  const retainRuleIds = new Set<string>();
  const ruleOf = new Map<string, Rule>();
  for (const rule of rules) {
    const picks = firewallPicks(rule);
    if (picks.categories.length + picks.apps.length + picks.websites.length === 0) continue;
    const prefix = `rule:${rule.ruleId}:`;
    const windowKey = rule.key.startsWith(prefix) ? rule.key.slice(prefix.length) : rule.key;
    const entry = collapseSchedule(rule.schedule)[0];
    const impacted = new Set((await rule.devicesImpacted()).map((mac) => mac.toLowerCase()));
    const covered = new Set(rule.impact.mode === "groups" ? rule.impact.groupIds : []);
    // The planner puts every covered device in a policy and leaves lifted groups out of it. The
    // devices the rule impacts now are one group to it, and the covered devices it doesn't are a
    // lifted one.
    const devices = site.devices
      .filter((device) => covered.has(device.groupId))
      .map((device) => ({
        mac: device.mac,
        assignment: "assigned" as const,
        groupId: impacted.has(device.mac.toLowerCase()) ? LIVE : LIFTED,
        zoneId: device.zoneId,
        inScope: device.inScope,
      }));
    const base: PlanRule = {
      id: rule.ruleId,
      name: rule.name,
      useGeneratedName: false,
      kind: "domain",
      scope: rule.impact.mode === "networks" ? "network" : "group",
      groupIds: [LIVE, LIFTED],
      networkIds: rule.impact.mode === "networks" ? rule.impact.networkIds : [],
      targetIds: [],
      domains: [],
      enabled: rule.enabled,
      paused: false,
      system: false,
      liftedGroupIds: [LIFTED],
      liftedMacs: [],
      blockedMacs: [],
      mode: entry.mode === "weekly" ? "scheduled" : "always",
      windows:
        entry.mode === "weekly"
          ? [{ id: "window", position: 0, name: "", days: entry.days, start: entry.time?.start ?? "00:00", end: entry.time?.end ?? "23:59" }]
          : [],
    };
    const plan = (kind: "category" | "app" | "domain", suffix = "", rename = (name: string) => name) => {
      const planned = planRulePolicies({
        destinationZoneId: site.destinationZoneId,
        zoneNames: site.zoneNames,
        groups: [
          { id: LIVE, kind: "family" },
          { id: LIFTED, kind: "family" },
        ],
        devices,
        networks: site.networks,
        networkScope: site.networkScope,
        familyfiMac: site.familyfiMac,
        categoryWebsites: site.categoryWebsites,
        rules: [{ ...base, kind, targetIds: kind === "category" ? picks.categories : kind === "app" ? picks.apps : [], domains: kind === "domain" ? picks.websites : [] }],
      });
      for (const id of planned.retainRuleIds) retainRuleIds.add(id);
      // The planner keys by its own window. The plugin's key is the filter's.
      const first = planned.policies[0]?.windowKey ?? "";
      return planned.policies.map((policy) => {
        const key = `${windowKey}${policy.windowKey.slice(first.length)}${suffix}`;
        return { ...policy, windowKey: key, key: plannedRuleKey(rule.ruleId, key, policy.zoneId), name: rename(policy.name) };
      });
    };
    const main = picks.categories.length > 0 ? "category" : picks.apps.length > 0 ? "app" : "domain";
    const own = plan(main);
    if (main !== "domain" && picks.websites.length > 0) {
      // Entered websites join the websites policy a category brings, or get one of their own.
      for (const policy of own.filter((each) => each.kind === main)) {
        const key = `${policy.windowKey}${WEBSITES_WINDOW_SUFFIX}`;
        const beside = own.find((each) => each.windowKey === key && each.zoneId === policy.zoneId);
        if (beside) beside.domains = [...new Set([...beside.domains, ...picks.websites])].sort();
        else own.push({ ...policy, key: plannedRuleKey(rule.ruleId, key, policy.zoneId), windowKey: key, kind: "domain", targetIds: [], domains: picks.websites, name: websitesPolicyName(policy.name) });
      }
    }
    if (main === "category" && picks.apps.length > 0) own.push(...plan("app", APPS_WINDOW_SUFFIX, appsPolicyName));
    for (const policy of own) ruleOf.set(policy.key, rule);
    policies.push(...own);
  }
  return { policies, retainRuleIds, ruleOf };
}

const isNotFound = (error: unknown) => error instanceof UnifiHttpError && error.status === 404;

function namesMac(policy: FirewallPolicy | undefined, mac: string | null): boolean {
  if (!policy || !mac) return false;
  const macs = policy.source?.trafficFilter?.type === "MAC_ADDRESS" ? (policy.source.trafficFilter.macAddressFilter?.macAddresses ?? []) : [];
  return macs.some((item) => item.toLowerCase() === mac.toLowerCase());
}

/**
 * Makes the gateway's firewall policies match these filters, or with `write` false only says what
 * that would change. A policy that fails is reported and the others still apply.
 */
export async function keepFirewallPolicies(input: {
  client: UnifiFirewallClient;
  siteId: string;
  store: PluginStore;
  site: UnifiSite;
  rules: Rule[];
  /** Rules that were refused: what the plugin made for them earlier stays as it was. */
  refusedRuleIds: Set<string>;
  write: boolean;
  /** How a failure reads in what is returned. The record keeps the error's own message. */
  explain?: (error: unknown) => Message | string;
  /** Throws once another pass holds the reconcile lock: asked before each write. */
  stillHeld?: () => void;
}): Promise<{
  failures: { key: string; ruleId: string; error: Message | string }[];
  changes: { key: string; ruleId: string; name: string; change: "new" | "changed" | "removed" }[];
}> {
  const { client, siteId, store, site, write } = input;
  const explain = input.explain ?? errorText;
  const stillHeld = input.stillHeld ?? (() => {});
  const failures: { key: string; ruleId: string; error: Message | string }[] = [];
  const changes: { key: string; ruleId: string; name: string; change: "new" | "changed" | "removed" }[] = [];
  const { policies, retainRuleIds } = await firewallPolicies(input.rules, site);
  const stored = await store.list<UnifiPolicyObject>(POLICY_PREFIX);
  if (policies.length === 0 && stored.length === 0) return { failures, changes };

  const gateway = await client.listPolicies(siteId);
  const onGateway = new Set(gateway.map((policy) => policy.id));
  const copies = new Map(gateway.map((policy) => [policy.id, policy]));
  const records = new Map(stored.map((row) => [row.key.slice(POLICY_PREFIX.length), row.value]));
  const claimed = new Set(stored.map((row) => row.value.externalId).filter((id): id is string => id !== null));
  const save = (key: string, object: UnifiPolicyObject) => store.set(POLICY_PREFIX + key, object);
  /** Keeps an unanswered create under a key of its own, so its policy is found if it turns up yet. */
  const keepLate = (key: string, object: UnifiPolicyObject) => save(`${key}${LATE_SUFFIX}${randomToken(4)}`, { ...object, error: null, drift: null, driftSeenAt: null });

  /** The policy a create with no answer made: nobody's, not there before it, and carrying what was sent. */
  const lostCreate = (object: UnifiPolicyObject): FirewallPolicy | undefined => {
    const pending = object.pending;
    if (!pending) return undefined;
    const found = gateway.find((policy) => !claimed.has(policy.id) && !pending.before.includes(policy.id) && reclaims(policy, pending.write));
    if (found) claimed.add(found.id);
    return found;
  };

  const taken = new Set<string>();
  /** A pass that stopped while taking a policy back leaves its id on the late record too: the other record is the one that counts. */
  const heldElsewhere = (rowKey: string, id: string) => stored.some((other) => other.key !== rowKey && other.value.externalId === id);
  /** The first of a policy's late records whose create did make a policy. */
  const takeLate = (key: string): { rowKey: string; object: UnifiPolicyObject; id: string } | undefined => {
    for (const row of stored) {
      if (!row.key.startsWith(`${POLICY_PREFIX}${key}${LATE_SUFFIX}`) || !row.value.pending) continue;
      const id = row.value.externalId ?? lostCreate(row.value)?.id;
      if (!id || !onGateway.has(id) || heldElsewhere(row.key, id)) continue;
      taken.add(row.key);
      return { rowKey: row.key, object: row.value, id };
    }
    return undefined;
  };

  const apply = async (planned: PlannedRulePolicy): Promise<void> => {
    stillHeld();
    const body = rulePolicyWrite(planned);
    const fingerprint = policyFingerprint(body);
    let existing = records.get(planned.key);
    const change = (kind: "new" | "changed") => changes.push({ key: planned.key, ruleId: planned.ruleId, name: planned.name, change: kind });
    if (existing && !existing.externalId) {
      const found = lostCreate(existing);
      if (found) {
        const sent = policyFingerprint(existing.pending!.write);
        existing = { ruleId: existing.ruleId, externalId: found.id, fingerprint: sent, observed: sent, error: null, drift: existing.drift, driftSeenAt: existing.driftSeenAt };
        if (write) await save(planned.key, existing);
      }
    }
    if (!existing?.externalId || !onGateway.has(existing.externalId)) {
      // An earlier create that another one replaced may have made its policy since: it is taken back
      // rather than deleted, since the gateway may refuse the create that would replace it.
      const late = takeLate(planned.key);
      if (late) {
        if (write && existing?.pending) await keepLate(planned.key, existing);
        const sent = policyFingerprint(late.object.pending!.write);
        existing = { ruleId: planned.ruleId, externalId: late.id, fingerprint: sent, observed: sent, error: null, drift: null, driftSeenAt: null };
        if (write) {
          await save(planned.key, existing);
          await store.remove(late.rowKey);
        }
      }
    }
    const id = existing?.externalId ?? null;
    // FamilyFi changed the policy itself: what the console changed before no longer compares.
    const drift = existing && existing.fingerprint === fingerprint ? { drift: existing.drift, driftSeenAt: existing.driftSeenAt } : { drift: null, driftSeenAt: null };
    const base: UnifiPolicyObject = { ruleId: planned.ruleId, externalId: id, fingerprint, observed: existing?.observed ?? null, error: null, ...drift };
    try {
      // Unchanged and still on the gateway: nothing to write. A policy removed on the console
      // falls through and is created again below.
      if (existing && id && onGateway.has(id) && existing.fingerprint === fingerprint && !existing.error) {
        const changed = consoleDrift(existing, copies.get(id), body, fingerprint);
        // A pass may have stopped before this write reached the gateway: only the gateway's copy says.
        const unconfirmed = existing.observed !== fingerprint;
        const copy = copies.get(id);
        if (!changed && !(unconfirmed && copy && gatewayDrift(copy, body).length > 0)) {
          if (unconfirmed && write) await save(planned.key, { ...existing, observed: fingerprint });
          return;
        }
        if (changed) {
          // Changed on the console: say what changed, then put FamilyFi's version back below.
          base.drift = changed.drift;
          base.driftSeenAt = changed.driftSeenAt;
          if (write) await save(planned.key, { ...existing, ...changed });
        }
      }
      if (id && onGateway.has(id)) {
        change("changed");
        if (!write) return;
        try {
          // Only the recorded id is updated. A policy is never found by its name.
          const current = await client.getPolicy(siteId, id);
          // What the gateway holds is unknown until the answer comes, so a pass that stops in
          // between never takes FamilyFi's own write for the console's.
          await save(planned.key, { ...base, observed: null });
          const updated = await client.updatePolicy(siteId, id, toPolicyUpdate(current, { ...body, schedule: body.schedule ?? null }));
          await save(planned.key, { ...base, externalId: updated.id, observed: fingerprint });
          return;
        } catch (error) {
          if (!isNotFound(error)) throw error;
          changes.pop();
        }
      }
      change("new");
      if (!write) return;
      // Written first, so a create whose answer is lost can still be found, and only among
      // policies that were not there before it.
      // An earlier create still unanswered may yet make a policy: it keeps a record of its own.
      if (existing?.pending && !existing.externalId) {
        // Still on this record until the other is saved, so a failure there loses neither.
        base.pending = existing.pending;
        await keepLate(planned.key, existing);
      }
      base.pending = { before: [...onGateway], write: body };
      base.externalId = null;
      await save(planned.key, base);
      let created: FirewallPolicy;
      try {
        created = await client.createPolicy(siteId, body);
      } catch (error) {
        // Only a refusal is known to have made nothing.
        if (error instanceof UnifiHttpError && error.status >= 400 && error.status < 500) delete base.pending;
        throw error;
      }
      onGateway.add(created.id);
      claimed.add(created.id);
      await save(planned.key, { ...base, pending: undefined, externalId: created.id, observed: fingerprint });
    } catch (error) {
      failures.push({ key: planned.key, ruleId: planned.ruleId, error: explain(error) });
      if (write) await save(planned.key, { ...base, error: saveMessage(errorText(error)) });
    }
  };

  const wanted = new Set(policies.map((policy) => policy.key));
  for (const planned of policies) await apply(planned);

  for (const row of stored) {
    if (write) stillHeld();
    const key = row.key.slice(POLICY_PREFIX.length);
    if (wanted.has(key) || taken.has(row.key)) continue;
    let object = row.value;
    const id = object.externalId ?? lostCreate(object)?.id ?? null;
    const late = key.includes(LATE_SUFFIX);
    // Waited for long enough, whatever its rule's state: that create made nothing. Or its policy is
    // on another record, so only this one goes.
    if (late && (id ? heldElsewhere(row.key, id) : Date.now() - row.updatedAt.getTime() >= LOST_CREATE_GRACE_MS)) {
      if (write) await store.remove(row.key);
      continue;
    }
    const kept = retainRuleIds.has(object.ruleId) || input.refusedRuleIds.has(object.ruleId);
    // Kept while its devices are out of view or its rule is refused, unless the console already
    // removed it. Never one that still names the computer FamilyFi runs on.
    if (kept && !(id && !onGateway.has(id)) && !namesMac(copies.get(id ?? ""), site.familyfiMac)) continue;
    if (!id) {
      // Nothing on the gateway is its policy, not even one a create with no answer made. That one
      // may still turn up for a while.
      if (late) continue;
      if (write && object.pending) await keepLate(key, object);
      if (write) await store.remove(row.key);
      continue;
    }
    if (onGateway.has(id)) changes.push({ key, ruleId: object.ruleId, name: copies.get(id)?.name ?? key, change: "removed" });
    if (!write) continue;
    try {
      if (onGateway.has(id)) {
        // A lost create found by what was sent is recorded first: the guarded client deletes only a policy on record.
        if (object.externalId !== id) {
          object = { ...object, externalId: id };
          await save(key, object);
        }
        await client.deletePolicy(siteId, id).catch((error: unknown) => {
          if (!isNotFound(error)) throw error;
        });
        onGateway.delete(id);
      }
      await store.remove(row.key);
    } catch (error) {
      failures.push({ key, ruleId: object.ruleId, error: explain(error) });
      await save(key, { ...object, externalId: id, error: saveMessage(errorText(error)) });
    }
  }
  return { failures, changes };
}

/**
 * What someone changed on a policy FamilyFi last confirmed as `fingerprint`, or null when the
 * gateway's copy still carries FamilyFi's write.
 */
function consoleDrift(
  existing: UnifiPolicyObject,
  copy: FirewallPolicy | undefined,
  write: FirewallPolicyWrite,
  fingerprint: string,
  now = new Date(),
): { drift: unknown; driftSeenAt: string } | null {
  if (!copy || existing.observed !== fingerprint) return null;
  const changes = JSON.parse(JSON.stringify(gatewayDrift(copy, write))) as unknown[];
  if (!changes.length) return null;
  // The same change back again soon after FamilyFi wrote it back looks like the gateway itself
  // rewriting it: still write it back, but keep the note's time, so a dismissal holds.
  const repeat =
    existing.driftSeenAt !== null && now.getTime() - new Date(existing.driftSeenAt).getTime() < DRIFT_REPEAT_MS && isDeepStrictEqual(existing.drift, changes);
  if (repeat) console.warn("A FamilyFi policy changed back the same way again soon after FamilyFi wrote it back:", changes);
  return { drift: changes, driftSeenAt: repeat ? existing.driftSeenAt! : now.toISOString() };
}
