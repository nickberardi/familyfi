/**
 * The content filtering engine the UniFi gateway's plugins share: UniFi Network and CyberSecure.
 * It makes one content filtering policy per schedule entry of each rule, through the private
 * Network API, and keeps what it made in its `PluginStore`. It changes and removes only the
 * policies it recorded, never one found by name. Each plugin brings its own name, offer and the
 * categories its policies may send; the records are the same, so a household can hand its
 * policies from one plugin to the other (`active.ts`).
 */

import { createHash } from "node:crypto";
import { BLOCKED_WEBSITES, dpiCategoryItem, dpiAppItem, dpiItemId, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { ADULT_CATALOG_NAME } from "@/lib/rules";
import { say, saveMessage, type Message } from "@/i18n/message";
import { randomToken } from "../../crypto";
import { errorText, MessageError } from "../../message-error";
import type { UnifiClient } from "../../unifi/client";
import { UnifiHttpError } from "../../unifi/errors";
import { LOST_CREATE_GRACE_MS } from "../../unifi/lost-creates";
import type { ContentFilterPolicy, ContentFilterWrite, DpiCatalogItem } from "../../unifi/types";
import {
  checkAgainstOffer,
  collapseSchedule,
  type FilterItem,
  type FilterPlugin,
  type FilterPluginOffer,
  type PluginStore,
  type Rule,
  type RuleOutcome,
  type RulePolicyChange,
  type RulePolicyProblem,
} from "./plugin";
import { hasFirewallPicks, keepFirewallPolicies, type UnifiFirewallClient, type UnifiSite } from "./unifi-firewall";

/** One gateway plugin: its name, its fixed items, and the switch and pick ids its policies send as `categories`. */
export type GatewaySpec = {
  name: string;
  offer: FilterPluginOffer;
  categoryIds: readonly string[];
};

/** One of the spec's fixed items, or the item a gateway category or app id stands for. Null for any other id. */
export function gatewayItem(spec: GatewaySpec, id: string, name?: Message | string): FilterItem | null {
  const fixed = spec.offer.items.find((item) => item.id === id);
  if (fixed) return fixed;
  const dpi = dpiItemId(id);
  if (!dpi) return null;
  const category = dpi.kind === "category";
  return { id, name: name ?? say(category ? "errors.filterUnknownCategory" : "errors.filterUnknownApp", { id: dpi.id }), section: category ? "more" : "apps", type: "pick", defaultValue: false, value: false, pluginValue: null };
}

/** The offer a rule is checked against: the fixed items, and an item for each gateway id the rule names. */
function offerFor(spec: GatewaySpec, rule: Rule): FilterPluginOffer {
  const more = Object.keys(rule.values).flatMap((id) => (spec.offer.items.some((item) => item.id === id) ? [] : (gatewayItem(spec, id) ?? [])));
  return { ...spec.offer, items: [...spec.offer.items, ...more] };
}

/** The problems the offer and the gateway have with a rule. */
export function gatewayProblems(spec: GatewaySpec, rule: Rule): RulePolicyProblem[] {
  return [...checkAgainstOffer(offerFor(spec, rule), rule), ...gatewayFilterCheck(spec, rule)];
}

/** What the plugin keeps about one policy it made, under the key "object:" + rule.key + ":" + index. */
export type UnifiFilterObject = {
  ruleId: string;
  externalId: string | null;
  fingerprint: string;
  /** Why it failed, as `saveMessage` keeps it. */
  error: string | null;
  /** The gateway's policy ids before a create whose answer never came. Only a policy that is not
   *  among them can be the one that create made. Absent when no create is unanswered. */
  before?: string[];
};

/** In the key of a record kept only for a create still unanswered, once another has replaced it. */
const LATE_SUFFIX = ":late-";

export const FAMILY = "FAMILY"; // not shown: an id of the gateway
export const ADVERTISEMENT = "ADVERTISEMENT"; // not shown: an id of the gateway
const SAFE_SEARCH = "SAFE_SEARCH";
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function isOn(rule: Rule, id: string): boolean {
  return rule.values[id]?.value === true;
}

/** The rule's content filtering categories: those of the spec's that are on. */
function categories(spec: GatewaySpec, rule: Rule): string[] {
  return spec.categoryIds.filter((id) => isOn(rule, id));
}

/** The websites the rule puts in the content filter: its websites, when its switch says so. */
function contentWebsites(rule: Rule): string[] {
  const websites = rule.values[BLOCKED_WEBSITES]?.value;
  return isOn(rule, WEBSITES_CONTENT_FILTER) && Array.isArray(websites) ? [...new Set(websites)].sort() : [];
}

/** Whether the rule asks for a content filtering policy. */
function hasContent(spec: GatewaySpec, rule: Rule): boolean {
  return categories(spec, rule).length > 0 || isOn(rule, SAFE_SEARCH) || contentWebsites(rule).length > 0;
}

/** The gateway's own objections to a rule. */
export function gatewayFilterCheck(spec: GatewaySpec, rule: Rule): RulePolicyProblem[] {
  const name = spec.offer.name;
  const firewall = hasFirewallPicks(rule);
  // First, so a network rule is never given an item that can't work there either.
  if (hasContent(spec, rule) && rule.impact.mode === "networks") {
    return [{ field: "impact", message: say("errors.filterNotOnNetwork", { service: name }) }];
  }
  // The gateway takes Safe Search or websites only beside a category: basic filtering, ads or another.
  const categorized = categories(spec, rule).length > 0;
  if (isOn(rule, SAFE_SEARCH) && !categorized) {
    return [{ field: SAFE_SEARCH, message: say("errors.filterSafeSearchNeeds", { service: name }), needs: [FAMILY, ADVERTISEMENT] }];
  }
  if (contentWebsites(rule).length > 0 && !categorized) {
    return [{ field: BLOCKED_WEBSITES, message: say("errors.filterWebsitesNeeds", { service: name }), needs: [FAMILY, ADVERTISEMENT] }];
  }
  if (!hasContent(spec, rule) && !firewall) {
    return [{ field: FAMILY, message: say("errors.filterNeedsPick", { service: name }), needs: [FAMILY] }];
  }
  if (firewall && collapseSchedule(rule.schedule).length > 1) {
    return [{ field: "schedule", message: say("errors.filterOneSchedule", { service: name }) }];
  }
  return [];
}

/** The policy the gateway gets for one schedule entry of a rule. `index` is the entry's place in `rule.schedule`. */
export function gatewayFilterBody(spec: GatewaySpec, rule: Rule, index: number, devices: string[]): ContentFilterWrite {
  const entries = collapseSchedule(rule.schedule);
  const entry = entries[index];
  const name = `FamilyFi ${rule.name}${entries.length > 1 ? ` – ${index + 1}` : ""}`.slice(0, 64); // not shown: a policy's name on the gateway, which FamilyFi finds it by
  let schedule: ContentFilterWrite["schedule"] = { mode: "ALWAYS" }; // not shown: a code or name to match
  if (entry.mode === "weekly") {
    schedule = {
      mode: "EVERY_WEEK",
      repeat_on_days: entry.days.map((day) => DAYS[day]),
      time_all_day: entry.time === null,
      time_range_start: entry.time?.start ?? "00:00",
      time_range_end: entry.time?.end ?? "23:59",
    };
  }
  return {
    name,
    enabled: rule.enabled,
    client_macs: devices.map((mac) => mac.toLowerCase()).sort(),
    network_ids: [],
    categories: categories(spec, rule).sort(),
    allow_list: [],
    block_list: contentWebsites(rule),
    safe_search: isOn(rule, SAFE_SEARCH) ? ["GOOGLE", "BING", "YOUTUBE"] : [], // not shown: an id of the gateway
    schedule,
  };
}

/** The store scope for one console and site. The same for both gateway plugins. */
export function gatewayScope(connectionIdentity: string, siteId: string): string {
  return `${connectionIdentity}:${siteId}`;
}

export type UnifiFilterClient = Pick<UnifiClient, "listContentFilters" | "createContentFilter" | "updateContentFilter" | "deleteContentFilter"> & UnifiFirewallClient;

/** The gateway's categories and apps, by name. */
export type UnifiCatalog = () => Promise<{ categories: DpiCatalogItem[]; applications: DpiCatalogItem[] }>;

export type GatewayPluginDeps = { client: UnifiFilterClient; siteId: string; store: PluginStore; site?: UnifiSite; catalog?: UnifiCatalog; explain?: (error: unknown) => Message | string; stillHeld?: () => void };

/** The same policy gives the same fingerprint, whether it was sent or read from the gateway. */
function fingerprint(body: ContentFilterWrite): string {
  const sorted = (list: string[]) => [...list].sort();
  const schedule = body.schedule.mode === "EVERY_WEEK" ? { ...body.schedule, repeat_on_days: sorted(body.schedule.repeat_on_days) } : body.schedule;
  const shape = {
    name: body.name,
    enabled: body.enabled,
    client_macs: sorted(body.client_macs),
    network_ids: sorted(body.network_ids),
    categories: sorted(body.categories),
    allow_list: sorted(body.allow_list),
    block_list: sorted(body.block_list),
    safe_search: sorted(body.safe_search),
    schedule,
  };
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex");
}

type Stored = { key: string; value: UnifiFilterObject; updatedAt: Date };

type Step =
  | { kind: "refused"; rule: Rule; problem: RulePolicyProblem; objects: Stored[] }
  | {
      kind: "new" | "same" | "changed";
      rule: Rule;
      key: string;
      object: UnifiFilterObject | null;
      id: string | null;
      body: ContentFilterWrite;
      /** The gateway's policy ids when the step was decided. */
      before: string[];
      fingerprint: string;
      /** The late record `object` came from, and the main record it takes the place of. */
      late?: { key: string; replaced: UnifiFilterObject | null };
    }
  | { kind: "removed"; key: string; object: UnifiFilterObject; policy: ContentFilterPolicy | undefined };

/** A gateway plugin: the engine, run with one plugin's spec. */
export class GatewayFilterPlugin implements FilterPlugin {
  readonly name: string;
  private readonly spec: GatewaySpec;
  private readonly client: UnifiFilterClient;
  private readonly siteId: string;
  private readonly store: PluginStore;
  private readonly site: UnifiSite | undefined;
  private readonly catalog: UnifiCatalog | undefined;
  private readonly explain: (error: unknown) => Message | string;
  private readonly stillHeld: () => void;

  constructor(spec: GatewaySpec, deps: GatewayPluginDeps) {
    this.spec = spec;
    this.name = spec.name;
    this.client = deps.client;
    this.siteId = deps.siteId;
    this.store = deps.store;
    this.site = deps.site;
    this.catalog = deps.catalog;
    // How a failed firewall write reads in a rule's outcome. The record keeps the gateway's own words.
    this.explain = deps.explain ?? errorText;
    this.stillHeld = deps.stillHeld ?? (() => {});
  }

  /** The fixed items, then every category and app the gateway knows. Only the fixed items when the gateway's list can't be read. */
  async offer(): Promise<FilterPluginOffer> {
    const offer = structuredClone(this.spec.offer);
    if (!this.catalog) return offer;
    try {
      const { categories, applications } = await this.catalog();
      const listed = new Set(offer.items.map((item) => item.id));
      for (const [id, name] of [
        // UniFi's Adult category reads, and is found by a search, as FamilyFi's own does; every other name is UniFi's.
        ...categories.map((item) => [dpiCategoryItem(item.id), item.name === ADULT_CATALOG_NAME ? say("rules.categoryAdult") : item.name] as const),
        ...applications.map((item) => [dpiAppItem(item.id), item.name] as const),
      ]) {
        if (listed.has(id)) continue;
        listed.add(id);
        offer.items.push(gatewayItem(this.spec, id, name)!);
      }
    } catch {
      // The fixed items still work without the gateway's list.
    }
    return offer;
  }

  check(rule: Rule): RulePolicyProblem[] {
    return gatewayFilterCheck(this.spec, rule);
  }

  async plan(rules: Rule[]): Promise<RulePolicyChange[]> {
    const changes: RulePolicyChange[] = [];
    for (const step of await this.steps(rules)) {
      if (step.kind === "new" || step.kind === "changed") {
        changes.push({ ruleId: step.rule.ruleId, name: step.body.name, change: step.kind, kind: say("errors.filterObjectWebsites"), impact: step.rule.impact });
      } else if (step.kind === "removed" && step.policy) {
        changes.push({ ruleId: step.object.ruleId, name: step.policy.name, change: "removed", kind: say("errors.filterObjectWebsites"), impact: { mode: "groups", groupIds: [] } });
      }
    }
    if (this.site) {
      const firewall = await keepFirewallPolicies({ ...this.firewallInput(rules, this.site), write: false });
      for (const change of firewall.changes) {
        const rule = rules.find((each) => each.ruleId === change.ruleId);
        changes.push({
          ruleId: change.ruleId,
          name: change.name,
          change: change.change,
          kind: say("errors.filterObjectFirewall"),
          impact: change.change === "removed" || !rule ? { mode: "groups", groupIds: [] } : rule.impact,
        });
      }
    }
    return changes;
  }

  /**
   * The rules the firewall half applies, and the rules whose earlier policies stay: refused ones,
   * and `held` ones, whose websites moved to a content filter that wasn't written. A held rule
   * keeps all its earlier policies until then, so a failed write never unblocks anything.
   */
  private firewallInput(rules: Rule[], site: UnifiSite, held: ReadonlySet<string> = new Set()) {
    const refused = rules.filter((rule) => this.problem(rule));
    return {
      client: this.client,
      siteId: this.siteId,
      store: this.store,
      site,
      explain: this.explain,
      stillHeld: this.stillHeld,
      rules: rules.filter((rule) => !refused.includes(rule) && hasFirewallPicks(rule)),
      refusedRuleIds: new Set([...refused.map((rule) => rule.ruleId), ...held]),
    };
  }

  private problem(rule: Rule): RulePolicyProblem | undefined {
    return [...checkAgainstOffer(offerFor(this.spec, rule), rule), ...this.check(rule)][0];
  }

  async sync(rules: Rule[]): Promise<RuleOutcome[]> {
    const errors = new Map<string, Message | string>();
    const fail = (rule: Rule, error: Message | string) => {
      if (!errors.has(rule.key)) errors.set(rule.key, error);
    };
    let removalError: unknown = null;
    // Websites whose content filter failed to write keep their earlier firewall policies until it succeeds.
    const held = new Set<string>();
    const hold = (rule: Rule) => {
      if (contentWebsites(rule).length > 0) held.add(rule.ruleId);
    };
    for (const step of await this.steps(rules)) {
      this.stillHeld();
      if ("late" in step && step.late) {
        const { key, replaced } = step.late;
        if (replaced?.before && !replaced.externalId) await this.keepLate(step.key, replaced);
        await this.store.set(step.key, { ruleId: step.rule.ruleId, externalId: step.id, fingerprint: step.object!.fingerprint, error: null });
        await this.store.remove(key);
      }
      if (step.kind === "refused") {
        fail(step.rule, step.problem.message);
        for (const object of step.objects) await this.store.set(object.key, { ...object.value, error: saveMessage(step.problem.message) });
      } else if (step.kind === "new") {
        const object: UnifiFilterObject = { ruleId: step.rule.ruleId, externalId: null, fingerprint: step.fingerprint, error: null };
        // Written first, so a create whose answer is lost can still be found, and only among
        // policies that were not there before it.
        // An earlier create still unanswered may yet make a policy: it keeps a record of its own.
        if (step.object?.before && !step.object.externalId) await this.keepLate(step.key, step.object);
        await this.store.set(step.key, { ...object, before: step.before });
        try {
          const created = await this.client.createContentFilter(this.siteId, step.body);
          await this.store.set(step.key, { ...object, externalId: created._id });
        } catch (error) {
          fail(step.rule, errorText(error));
          hold(step.rule);
          // A refusal made nothing, so nothing may be adopted for it later.
          const refused = error instanceof UnifiHttpError && error.status >= 400 && error.status < 500;
          await this.store.set(step.key, { ...object, error: saveMessage(errorText(error)), ...(refused ? {} : { before: step.before }) });
        }
      } else if (step.kind === "changed") {
        let object = step.object!;
        if (object.externalId !== step.id) {
          object = { ruleId: object.ruleId, externalId: step.id, fingerprint: object.fingerprint, error: object.error };
          await this.store.set(step.key, object);
        }
        try {
          await this.client.updateContentFilter(this.siteId, step.id!, step.body);
          await this.store.set(step.key, { ...object, fingerprint: step.fingerprint, error: null });
        } catch (error) {
          fail(step.rule, errorText(error));
          hold(step.rule);
          await this.store.set(step.key, { ...object, error: saveMessage(errorText(error)) });
        }
      } else if (step.kind === "same") {
        const object = step.object!;
        if (object.externalId !== step.id || object.error) {
          await this.store.set(step.key, { ruleId: object.ruleId, externalId: step.id, fingerprint: object.fingerprint, error: null });
        }
      } else if (step.kind === "removed") {
        let object = step.object;
        try {
          if (step.policy) {
            // A lost create found by what was sent is recorded first: the guarded client deletes only a policy on record.
            if (object.externalId !== step.policy._id) {
              object = { ruleId: object.ruleId, externalId: step.policy._id, fingerprint: object.fingerprint, error: object.error };
              await this.store.set(step.key, object);
            }
            await this.client.deleteContentFilter(this.siteId, step.policy._id).catch((error: unknown) => {
              if (!(error instanceof UnifiHttpError && error.status === 404)) throw error;
            });
          }
          await this.store.remove(step.key);
        } catch (error) {
          await this.store.set(step.key, { ...object, error: saveMessage(errorText(error)) });
          removalError ??= error;
        }
      }
    }
    if (this.site) {
      const firewall = await keepFirewallPolicies({ ...this.firewallInput(rules, this.site, held), write: true });
      const keys = new Map(rules.map((rule) => [rule.key, rule]));
      for (const failure of firewall.failures) {
        // A policy's key is "rule:" + rule id + ":" + the filter's window, then "|" and its zone.
        const windowKey = failure.key.slice(`rule:${failure.ruleId}:`.length).split("|")[0].split("+")[0];
        const rule = keys.get(`rule:${failure.ruleId}:${windowKey}`) ?? keys.get(windowKey) ?? rules.find((each) => each.ruleId === failure.ruleId);
        if (rule) fail(rule, failure.error);
        // A deleted rule has no outcome to carry its failure, so the pass itself fails.
        else removalError ??= new MessageError(failure.error);
      }
    } else {
      for (const rule of rules) if (hasFirewallPicks(rule) && !this.problem(rule)) fail(rule, say("errors.filterNoFirewall", { service: this.spec.offer.name }));
    }
    if (removalError) throw removalError;
    return rules.map((rule) => ({ key: rule.key, ruleId: rule.ruleId, error: errors.get(rule.key) ?? null }));
  }

  /** Keeps an unanswered create under a key of its own, so its policy is found if it turns up yet. */
  private keepLate(key: string, object: UnifiFilterObject) {
    return this.store.set(`${key}${LATE_SUFFIX}${randomToken(4)}`, { ...object, error: null });
  }

  /** Decides everything: `plan` reports it and `sync` carries it out. */
  private async steps(rules: Rule[]): Promise<Step[]> {
    const objects: Stored[] = (await this.store.list<UnifiFilterObject>("object:")).map((row) => ({ key: row.key, value: row.value, updatedAt: row.updatedAt }));
    const problems = new Map(rules.map((rule) => [rule, this.problem(rule)]));
    // Content filtering is read only when a rule asks for it or the plugin made a policy there.
    const asked = rules.some((rule) => hasContent(this.spec, rule) && !problems.get(rule));
    const policies = asked || objects.length > 0 ? await this.client.listContentFilters(this.siteId) : [];
    const recorded = new Set(objects.map((object) => object.value.externalId).filter((id): id is string => id !== null));
    const used = new Set<string>();
    const steps: Step[] = [];
    const before = policies.map((policy) => policy._id);
    const adopted = new Set<string>();
    // The policy an object stands for: the one it recorded, or the one its unanswered create
    // made. That one must match what was sent, be nobody else's, and not have been on the
    // gateway before the create, so an administrator's matching policy is never taken.
    const idOf = (object: UnifiFilterObject): string | null => {
      if (object.externalId) return object.externalId;
      const seen = object.before;
      if (!seen) return null;
      const found = policies.find(
        (policy) => !recorded.has(policy._id) && !adopted.has(policy._id) && !seen.includes(policy._id) && fingerprint(policy) === object.fingerprint,
      );
      if (found) adopted.add(found._id);
      return found?._id ?? null;
    };
    const refusedPrefixes: string[] = [];
    // A pass that stopped while taking a policy back leaves its id on the late record too: the other
    // record is the one that counts.
    const heldElsewhere = (object: Stored) =>
      object.key.includes(LATE_SUFFIX) && object.value.externalId !== null && objects.some((other) => other !== object && other.value.externalId === object.value.externalId);
    for (const rule of rules) {
      const prefix = `object:${rule.key}:`;
      const own = objects.filter((object) => object.key.startsWith(prefix) && !object.key.includes(LATE_SUFFIX));
      const refuse = (problem: RulePolicyProblem) => {
        for (const object of own) used.add(object.key);
        refusedPrefixes.push(prefix);
        steps.push({ kind: "refused", rule, problem, objects: own });
      };
      const problem = problems.get(rule);
      if (problem) {
        refuse(problem);
        continue;
      }
      // A rule with only firewall picks has no content filtering policy.
      if (!hasContent(this.spec, rule)) continue;
      const devices = await rule.devicesImpacted();
      // No devices left: the rule's policies go, as a firewall rule's do. They are made again
      // when a device comes back. Keeping them would go on filtering devices that left.
      if (devices.length === 0) continue;
      collapseSchedule(rule.schedule).forEach((_entry, index) => {
        const key = `${prefix}${index}`;
        used.add(key);
        let object = objects.find((candidate) => candidate.key === key)?.value ?? null;
        const body = gatewayFilterBody(this.spec, rule, index, devices);
        const print = fingerprint(body);
        let id = object ? idOf(object) : null;
        let policy = id ? policies.find((candidate) => candidate._id === id) : undefined;
        let late: { key: string; replaced: UnifiFilterObject | null } | undefined;
        if (!policy) {
          // An earlier create that another one replaced may have made its policy since: it is taken
          // back rather than deleted, since the gateway may refuse the create that would replace it.
          for (const candidate of objects.filter((each) => each.key.startsWith(`${key}${LATE_SUFFIX}`))) {
            const made = idOf(candidate.value);
            const found = made ? policies.find((each) => each._id === made) : undefined;
            if (!found || heldElsewhere(candidate)) continue;
            used.add(candidate.key);
            late = { key: candidate.key, replaced: object };
            [object, id, policy] = [candidate.value, found._id, found];
            break;
          }
        }
        const kind = !object || !id || !policy ? "new" : fingerprint(policy) === print ? "same" : "changed";
        steps.push({ kind, rule, key, object, id, body, fingerprint: print, before, late });
      });
    }
    for (const object of objects) {
      if (used.has(object.key)) continue;
      if (heldElsewhere(object)) {
        steps.push({ kind: "removed", key: object.key, object: object.value, policy: undefined });
        continue;
      }
      // An unanswered create is looked for here too, so its policy is deleted with its record.
      const id = idOf(object.value);
      const policy = id ? policies.find((candidate) => candidate._id === id) : undefined;
      // One still unanswered may yet turn up on the gateway, so its record stays for a while.
      if (!policy && !object.value.externalId && object.value.before && Date.now() - object.updatedAt.getTime() < LOST_CREATE_GRACE_MS) continue;
      // What a refused rule's late create made stays as its other policies do.
      if (policy && refusedPrefixes.some((prefix) => object.key.startsWith(prefix))) continue;
      steps.push({ kind: "removed", key: object.key, object: object.value, policy });
    }
    return steps;
  }
}
