/**
 * An in-memory content filtering plugin for tests. It keeps one object per rule, counts its
 * writes, and works out what a device ends up with. Its levers let the conformance cases make
 * things happen that a real service would do on its own: a foreign object, an object deleted
 * outside FamilyFi, and a write that fails.
 */

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  checkAgainstOffer,
  type FilterItem,
  type FilterPlugin,
  type FilterPluginOffer,
  type FilterValue,
  type Rule,
  type RuleOutcome,
  type RulePolicyChange,
  type RulePolicyProblem,
} from "./plugin";

function item(id: string, name: string, section: FilterItem["section"], type: FilterItem["type"]): FilterItem {
  const empty: FilterValue = type === "enter" ? [] : false;
  return { id, name, section, type, defaultValue: empty, value: empty, pluginValue: null };
}

/** Everything the interface can express, so every conformance case runs against it. */
export const MOCK_FULL_OFFER: FilterPluginOffer = {
  name: "Mock Filter",
  items: [
    item("basic", "Basic filtering", "parental", "switch"),
    item("safe-search", "Safe Search", "parental", "switch"),
    item("gambling", "Gambling", "parental", "pick"),
    item("social", "Social media", "parental", "pick"),
    item("trackers", "Trackers", "privacy", "pick"),
    item("game-app", "Example Game", "apps", "pick"),
    item("block-websites", "Blocked websites", "more", "enter"),
    item("allow-websites", "Allowed websites", "more", "enter"),
  ],
  targets: { devices: false, groups: true, networks: true, household: false },
  schedules: ["daily", "weekly", "once", "custom"],
};

export type MockDevice = { mac: string; networkId?: string };

/** What the Mock keeps of a rule: its data, and the devices it had when it was synced. */
type Snapshot = Omit<Rule, "devicesImpacted"> & { devices: string[] };

type MockObject = { id: string; key: string | null; mine: boolean; rule: Snapshot | null };

type Step =
  | { kind: "refused"; rule: Rule; problem: RulePolicyProblem }
  | { kind: "new" | "same" | "changed"; rule: Rule; snapshot: Snapshot }
  | { kind: "removed"; object: MockObject };

type Options = { offer?: FilterPluginOffer; refuse?: (rule: Rule) => RulePolicyProblem[] };

export class MockFilterPlugin implements FilterPlugin {
  readonly name = "mock";
  private readonly options: Options;
  private objects: MockObject[] = [];
  private writeCount = 0;
  private failNext = false;

  constructor(options: Options = {}) {
    this.options = options;
  }

  private get currentOffer(): FilterPluginOffer {
    return this.options.offer ?? MOCK_FULL_OFFER;
  }

  async offer(): Promise<FilterPluginOffer> {
    return structuredClone(this.currentOffer);
  }

  check(rule: Rule): RulePolicyProblem[] {
    return this.options.refuse?.(rule) ?? [];
  }

  async plan(rules: Rule[]): Promise<RulePolicyChange[]> {
    const entries: RulePolicyChange[] = [];
    for (const step of await this.diff(rules)) {
      if (step.kind === "refused" || step.kind === "same") continue;
      const rule = step.kind === "removed" ? step.object.rule! : step.snapshot;
      entries.push({
        ruleId: rule.ruleId,
        name: `FamilyFi ${rule.name}`,
        change: step.kind,
        kind: "Filter",
        impact: structuredClone(rule.impact),
      });
    }
    return entries;
  }

  async sync(rules: Rule[]): Promise<RuleOutcome[]> {
    const outcomes: RuleOutcome[] = [];
    for (const step of await this.diff(rules)) {
      if (step.kind === "removed") {
        this.write();
        this.objects = this.objects.filter((object) => object !== step.object);
        continue;
      }
      const { rule } = step;
      if (step.kind === "refused") {
        outcomes.push({ key: rule.key, ruleId: rule.ruleId, error: step.problem.message });
        continue;
      }
      if (step.kind === "same") {
        outcomes.push({ key: rule.key, ruleId: rule.ruleId, error: null });
        continue;
      }
      try {
        this.write();
      } catch (error) {
        outcomes.push({ key: rule.key, ruleId: rule.ruleId, error: (error as Error).message });
        continue;
      }
      const existing = this.mineByKey(rule.key);
      if (existing) existing.rule = step.snapshot;
      else this.objects.push({ id: randomUUID(), key: rule.key, mine: true, rule: step.snapshot });
      outcomes.push({ key: rule.key, ruleId: rule.ruleId, error: null });
    }
    return outcomes;
  }

  /** How many creates, updates and deletes the plugin has made. */
  writes(): number {
    return this.writeCount;
  }

  /** Adds an object someone else made in the service. */
  addForeign(): { id: string; stillThere(): boolean } {
    const object: MockObject = { id: randomUUID(), key: null, mine: false, rule: null };
    this.objects.push(object);
    return { id: object.id, stillThere: () => this.objects.includes(object) };
  }

  /** Removes a rule's object, as if someone deleted it in the service. */
  deleteOutside(key: string): void {
    this.objects = this.objects.filter((object) => !(object.mine && object.key === key));
  }

  /** Makes the next write fail. */
  failNextWrite(): void {
    this.failNext = true;
  }

  /** What a device ends up with: each item that is on, and each list that isn't empty, sorted. */
  effective(device: MockDevice): Record<string, FilterValue> {
    const covering = this.objects
      .filter((object) => object.mine && object.rule?.enabled)
      .map((object) => object.rule!)
      .filter(
        (rule) =>
          rule.devices.includes(device.mac) ||
          (rule.impact.mode === "networks" &&
            device.networkId !== undefined &&
            rule.impact.networkIds.includes(device.networkId)),
      );
    const result: Record<string, FilterValue> = {};
    for (const rule of covering) {
      for (const [id, chosen] of Object.entries(rule.values)) {
        if (Array.isArray(chosen.value)) {
          const joined = new Set([...((result[id] as string[] | undefined) ?? []), ...chosen.value]);
          if (joined.size > 0) result[id] = [...joined].sort();
        } else if (chosen.value) {
          result[id] = true;
        }
      }
    }
    return result;
  }

  /** Decides what `plan` reports and `sync` does, so the two can't disagree. */
  private async diff(rules: Rule[]): Promise<Step[]> {
    const steps: Step[] = [];
    for (const rule of rules) {
      const problem = [...checkAgainstOffer(this.currentOffer, rule), ...this.check(rule)][0];
      if (problem) {
        steps.push({ kind: "refused", rule, problem });
        continue;
      }
      const { devicesImpacted: _devicesImpacted, ...data } = rule;
      const snapshot: Snapshot = { ...structuredClone(data), devices: [...(await rule.devicesImpacted())].sort() };
      const existing = this.mineByKey(rule.key);
      if (!existing) steps.push({ kind: "new", rule, snapshot });
      else if (isDeepStrictEqual(existing.rule, snapshot)) steps.push({ kind: "same", rule, snapshot });
      else steps.push({ kind: "changed", rule, snapshot });
    }
    const keys = new Set(rules.map((rule) => rule.key));
    for (const object of this.objects) {
      if (object.mine && object.key !== null && !keys.has(object.key)) steps.push({ kind: "removed", object });
    }
    return steps;
  }

  private mineByKey(key: string): MockObject | undefined {
    return this.objects.find((object) => object.mine && object.key === key);
  }

  private write(): void {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("The mock filter refused the write.");
    }
    this.writeCount += 1;
  }
}
