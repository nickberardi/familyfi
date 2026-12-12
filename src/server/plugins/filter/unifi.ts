/**
 * The UniFi Network content filtering plugin. It makes one content filtering policy per schedule
 * entry of each rule, through the private Network API, and keeps what it made in its
 * `PluginStore`. It changes and removes only the policies it recorded, never one found by name.
 */

import { createHash } from "node:crypto";
import { BLOCKED_WEBSITES, dpiCategoryItem, dpiAppItem, dpiItemId, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import type { UnifiClient } from "../../unifi/client";
import { CURATED_CATEGORY_CANDIDATES } from "../../unifi/curated-categories";
import { UnifiHttpError } from "../../unifi/errors";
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

export const UNIFI_PLUGIN = "unifi";

export const UNIFI_FILTER_OFFER: FilterPluginOffer = {
  name: "UniFi Network",
  items: [
    { id: "FAMILY", name: "Basic filtering", description: "Adult and other unsafe websites.", section: "parental", type: "switch", defaultValue: false, value: false, pluginValue: null },
    { id: "SAFE_SEARCH", name: "Safe Search", description: "Hides explicit results on Google, Bing and YouTube.", section: "parental", type: "switch", defaultValue: false, value: false, pluginValue: null },
    { id: "ADVERTISEMENT", name: "Block ads", description: "Ads on websites and in apps.", section: "privacy", type: "switch", defaultValue: false, value: false, pluginValue: null },
    ...CURATED_CATEGORY_CANDIDATES.map(
      (slot): FilterItem => ({ id: dpiCategoryItem(slot.categoryId), name: slot.label, section: "parental", type: "pick", defaultValue: false, value: false, pluginValue: null }),
    ),
    { id: BLOCKED_WEBSITES, name: "Websites", description: "Websites this rule always blocks.", section: "more", type: "enter", defaultValue: [], value: [], pluginValue: null },
    {
      id: WEBSITES_CONTENT_FILTER,
      name: "Use content filtering",
      description: "Blocks these websites with UniFi’s content filter instead of a firewall policy. Needs basic filtering or Block ads.",
      section: "more",
      type: "switch",
      defaultValue: false,
      value: false,
      pluginValue: null,
    },
  ],
  targets: { devices: false, groups: true, networks: true, household: false },
  // Only weekly is offered until the other modes have been tried on a console.
  schedules: ["weekly"],
};

/** One of the offer's items, or the item a gateway category or app id stands for. Null for any other id. */
export function unifiItem(id: string, name?: string): FilterItem | null {
  const fixed = UNIFI_FILTER_OFFER.items.find((item) => item.id === id);
  if (fixed) return fixed;
  const dpi = dpiItemId(id);
  if (!dpi) return null;
  const category = dpi.kind === "category";
  return { id, name: name ?? `${category ? "Category" : "App"} ${dpi.id}`, section: category ? "more" : "apps", type: "pick", defaultValue: false, value: false, pluginValue: null };
}

/** The offer a rule is checked against: the fixed items, and an item for each gateway id the rule names. */
function offerFor(rule: Rule): FilterPluginOffer {
  const more = Object.keys(rule.values).flatMap((id) => (UNIFI_FILTER_OFFER.items.some((item) => item.id === id) ? [] : (unifiItem(id) ?? [])));
  return { ...UNIFI_FILTER_OFFER, items: [...UNIFI_FILTER_OFFER.items, ...more] };
}

/** The problems the offer and UniFi have with a rule. */
export function unifiProblems(rule: Rule): RulePolicyProblem[] {
  return [...checkAgainstOffer(offerFor(rule), rule), ...unifiFilterCheck(rule)];
}

/** What the plugin keeps about one policy it made, under the key "object:" + rule.key + ":" + index. */
export type UnifiFilterObject = {
  ruleId: string;
  externalId: string | null;
  fingerprint: string;
  error: string | null;
  /** The gateway's policy ids before a create whose answer never came. Only a policy that is not
   *  among them can be the one that create made. Absent when no create is unanswered. */
  before?: string[];
};

const FAMILY = "FAMILY";
const ADVERTISEMENT = "ADVERTISEMENT";
const SAFE_SEARCH = "SAFE_SEARCH";
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function isOn(rule: Rule, id: string): boolean {
  return rule.values[id]?.value === true;
}

/** The rule's content filtering categories: basic filtering and ads, each when it is on. */
function categories(rule: Rule): string[] {
  return [FAMILY, ADVERTISEMENT].filter((id) => isOn(rule, id));
}

/** The websites the rule puts in the content filter: its websites, when its switch says so. */
function contentWebsites(rule: Rule): string[] {
  const websites = rule.values[BLOCKED_WEBSITES]?.value;
  return isOn(rule, WEBSITES_CONTENT_FILTER) && Array.isArray(websites) ? [...new Set(websites)].sort() : [];
}

/** Whether the rule asks for a content filtering policy. */
function hasContent(rule: Rule): boolean {
  return categories(rule).length > 0 || isOn(rule, SAFE_SEARCH) || contentWebsites(rule).length > 0;
}

/** UniFi's own objections to a rule. */
export function unifiFilterCheck(rule: Rule): RulePolicyProblem[] {
  const firewall = hasFirewallPicks(rule);
  // First, so a network rule is never given an item that can't work there either.
  if (hasContent(rule) && rule.impact.mode === "networks") {
    return [{ field: "impact", message: "UniFi Network can’t use basic filtering, Block ads or Safe Search on a whole network." }];
  }
  // UniFi takes Safe Search or websites only beside a category: basic filtering or ads.
  const categorized = categories(rule).length > 0;
  if (isOn(rule, SAFE_SEARCH) && !categorized) {
    return [{ field: SAFE_SEARCH, message: "UniFi Network needs basic filtering on to use Safe Search.", needs: [FAMILY, ADVERTISEMENT] }];
  }
  if (contentWebsites(rule).length > 0 && !categorized) {
    return [{ field: BLOCKED_WEBSITES, message: "UniFi Network needs basic filtering on to block websites.", needs: [FAMILY, ADVERTISEMENT] }];
  }
  if (!hasContent(rule) && !firewall) {
    return [{ field: FAMILY, message: "UniFi Network needs at least one pick in a filter.", needs: [FAMILY] }];
  }
  if (firewall && collapseSchedule(rule.schedule).length > 1) {
    return [{ field: "schedule", message: "UniFi Network takes one schedule for each firewall policy." }];
  }
  return [];
}

/** The policy UniFi gets for one schedule entry of a rule. `index` is the entry's place in `rule.schedule`. */
export function unifiFilterBody(rule: Rule, index: number, devices: string[]): ContentFilterWrite {
  const entries = collapseSchedule(rule.schedule);
  const entry = entries[index];
  const name = `FamilyFi ${rule.name}${entries.length > 1 ? ` – ${index + 1}` : ""}`.slice(0, 64);
  let schedule: ContentFilterWrite["schedule"] = { mode: "ALWAYS" };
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
    categories: categories(rule).sort(),
    allow_list: [],
    block_list: contentWebsites(rule),
    safe_search: isOn(rule, SAFE_SEARCH) ? ["GOOGLE", "BING", "YOUTUBE"] : [],
    schedule,
  };
}

/** The store scope for one console and site. */
export function unifiScope(connectionIdentity: string, siteId: string): string {
  return `${connectionIdentity}:${siteId}`;
}

export type UnifiFilterClient = Pick<UnifiClient, "listContentFilters" | "createContentFilter" | "updateContentFilter" | "deleteContentFilter"> & UnifiFirewallClient;

/** The gateway's categories and apps, by name. */
export type UnifiCatalog = () => Promise<{ categories: DpiCatalogItem[]; applications: DpiCatalogItem[] }>;

const NO_FIREWALL = "UniFi Network has no firewall to write to here.";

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

type Stored = { key: string; value: UnifiFilterObject };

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
    }
  | { kind: "removed"; key: string; object: UnifiFilterObject; policy: ContentFilterPolicy | undefined };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class UnifiFilterPlugin implements FilterPlugin {
  name = UNIFI_PLUGIN;
  private readonly client: UnifiFilterClient;
  private readonly siteId: string;
  private readonly store: PluginStore;
  private readonly site: UnifiSite | undefined;
  private readonly catalog: UnifiCatalog | undefined;
  private readonly explain: (error: unknown) => string;

  constructor(deps: { client: UnifiFilterClient; siteId: string; store: PluginStore; site?: UnifiSite; catalog?: UnifiCatalog; explain?: (error: unknown) => string }) {
    this.client = deps.client;
    this.siteId = deps.siteId;
    this.store = deps.store;
    this.site = deps.site;
    this.catalog = deps.catalog;
    // How a failed firewall write reads in a rule's outcome. The record keeps the gateway's own words.
    this.explain = deps.explain ?? errorText;
  }

  /** The fixed items, then every category and app the gateway knows. Only the fixed items when the gateway's list can't be read. */
  async offer(): Promise<FilterPluginOffer> {
    const offer = structuredClone(UNIFI_FILTER_OFFER);
    if (!this.catalog) return offer;
    try {
      const { categories, applications } = await this.catalog();
      const listed = new Set(offer.items.map((item) => item.id));
      for (const [id, name] of [
        ...categories.map((item) => [dpiCategoryItem(item.id), item.name]),
        ...applications.map((item) => [dpiAppItem(item.id), item.name]),
      ]) {
        if (listed.has(id)) continue;
        listed.add(id);
        offer.items.push(unifiItem(id, name)!);
      }
    } catch {
      // The fixed items still work without the gateway's list.
    }
    return offer;
  }

  check(rule: Rule): RulePolicyProblem[] {
    return unifiFilterCheck(rule);
  }

  async plan(rules: Rule[]): Promise<RulePolicyChange[]> {
    const changes: RulePolicyChange[] = [];
    for (const step of await this.steps(rules)) {
      if (step.kind === "new" || step.kind === "changed") {
        changes.push({ ruleId: step.rule.ruleId, name: step.body.name, change: step.kind, kind: "Website filter", impact: step.rule.impact });
      } else if (step.kind === "removed" && step.policy) {
        changes.push({ ruleId: step.object.ruleId, name: step.policy.name, change: "removed", kind: "Website filter", impact: { mode: "groups", groupIds: [] } });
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
          kind: "Firewall policy",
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
      rules: rules.filter((rule) => !refused.includes(rule) && hasFirewallPicks(rule)),
      refusedRuleIds: new Set([...refused.map((rule) => rule.ruleId), ...held]),
    };
  }

  private problem(rule: Rule): RulePolicyProblem | undefined {
    return [...checkAgainstOffer(offerFor(rule), rule), ...this.check(rule)][0];
  }

  async sync(rules: Rule[]): Promise<RuleOutcome[]> {
    const errors = new Map<string, string>();
    const fail = (rule: Rule, error: string) => {
      if (!errors.has(rule.key)) errors.set(rule.key, error);
    };
    let removalError: unknown = null;
    // Websites whose content filter failed to write keep their earlier firewall policies until it succeeds.
    const held = new Set<string>();
    const hold = (rule: Rule) => {
      if (contentWebsites(rule).length > 0) held.add(rule.ruleId);
    };
    for (const step of await this.steps(rules)) {
      if (step.kind === "refused") {
        fail(step.rule, step.problem.message);
        for (const object of step.objects) await this.store.set(object.key, { ...object.value, error: step.problem.message });
      } else if (step.kind === "new") {
        const object: UnifiFilterObject = { ruleId: step.rule.ruleId, externalId: null, fingerprint: step.fingerprint, error: null };
        // Written first, so a create whose answer is lost can still be found, and only among
        // policies that were not there before it.
        await this.store.set(step.key, { ...object, before: step.before });
        try {
          const created = await this.client.createContentFilter(this.siteId, step.body);
          await this.store.set(step.key, { ...object, externalId: created._id });
        } catch (error) {
          fail(step.rule, errorText(error));
          hold(step.rule);
          // A refusal made nothing, so nothing may be adopted for it later.
          const refused = error instanceof UnifiHttpError && error.status >= 400 && error.status < 500;
          await this.store.set(step.key, { ...object, error: errorText(error), ...(refused ? {} : { before: step.before }) });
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
          await this.store.set(step.key, { ...object, error: errorText(error) });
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
          await this.store.set(step.key, { ...object, error: errorText(error) });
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
        else removalError ??= new Error(failure.error);
      }
    } else {
      for (const rule of rules) if (hasFirewallPicks(rule) && !this.problem(rule)) fail(rule, NO_FIREWALL);
    }
    if (removalError) throw removalError;
    return rules.map((rule) => ({ key: rule.key, ruleId: rule.ruleId, error: errors.get(rule.key) ?? null }));
  }

  /** Decides everything: `plan` reports it and `sync` carries it out. */
  private async steps(rules: Rule[]): Promise<Step[]> {
    const objects: Stored[] = (await this.store.list<UnifiFilterObject>("object:")).map((row) => ({ key: row.key, value: row.value }));
    const problems = new Map(rules.map((rule) => [rule, this.problem(rule)]));
    // Content filtering is read only when a rule asks for it or the plugin made a policy there.
    const asked = rules.some((rule) => hasContent(rule) && !problems.get(rule));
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
    for (const rule of rules) {
      const prefix = `object:${rule.key}:`;
      const own = objects.filter((object) => object.key.startsWith(prefix));
      const refuse = (problem: RulePolicyProblem) => {
        for (const object of own) used.add(object.key);
        steps.push({ kind: "refused", rule, problem, objects: own });
      };
      const problem = problems.get(rule);
      if (problem) {
        refuse(problem);
        continue;
      }
      // A rule with only firewall picks has no content filtering policy.
      if (!hasContent(rule)) continue;
      const devices = await rule.devicesImpacted();
      // No devices left: the rule's policies go, as a firewall rule's do. They are made again
      // when a device comes back. Keeping them would go on filtering devices that left.
      if (devices.length === 0) continue;
      collapseSchedule(rule.schedule).forEach((_entry, index) => {
        const key = `${prefix}${index}`;
        used.add(key);
        const object = objects.find((candidate) => candidate.key === key)?.value ?? null;
        const body = unifiFilterBody(rule, index, devices);
        const print = fingerprint(body);
        const id = object ? idOf(object) : null;
        const policy = id ? policies.find((candidate) => candidate._id === id) : undefined;
        const kind = !object || !id || !policy ? "new" : fingerprint(policy) === print ? "same" : "changed";
        steps.push({ kind, rule, key, object, id, body, fingerprint: print, before });
      });
    }
    for (const object of objects) {
      if (used.has(object.key)) continue;
      // An unanswered create is looked for here too, so its policy is deleted with its record.
      const id = idOf(object.value);
      const policy = id ? policies.find((candidate) => candidate._id === id) : undefined;
      steps.push({ kind: "removed", key: object.key, object: object.value, policy });
    }
    return steps;
  }
}
