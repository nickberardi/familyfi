/**
 * An in-memory content filtering plugin for tests. It keeps one object per filter, counts its
 * writes, and works out what a device ends up with. Its levers let the conformance cases make
 * things happen that a real service would do on its own: a foreign object, an object deleted
 * outside FamilyFi, and a write that fails.
 */

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  checkAgainstOffer,
  type ContentFilterOffer,
  type ContentFilterPlugin,
  type DesiredFilter,
  type FilterOutcome,
  type FilterProblem,
  type PlannedEntry,
} from "./plugin";

/** Everything the interface can express, so every conformance case runs against it. */
export const MOCK_FULL_OFFER: ContentFilterOffer = {
  name: "Mock filter",
  blockDomains: true,
  allowDomains: true,
  items: [
    { id: "basic", name: "Basic filtering", section: "parental", show: "switch" },
    { id: "adult", name: "Adult", section: "parental", show: "pick" },
    { id: "ads", name: "Block ads", section: "privacy", show: "switch" },
    { id: "malware", name: "Malware", section: "security", show: "switch" },
    { id: "example-game", name: "Example Game", section: "apps", show: "pick" },
    { id: "weapons", name: "Weapons", section: "more", show: "pick" },
    { id: "workarounds", name: "Block workarounds", section: "parental", show: "switch" },
  ],
  safeSearch: { engines: ["Google", "Bing"] },
  youtubeRestricted: true,
  targets: { devices: true, networks: true },
  schedules: true,
};

export type MockDevice = { mac: string; networkId?: string };

/** What a device ends up with from every filter that covers it. Each list is sorted. */
export type MockEffective = {
  blockItems: string[];
  blockDomains: string[];
  allowDomains: string[];
  safeSearch: boolean;
  youtubeRestricted: boolean;
};

type MockObject = { id: string; key: string | null; mine: boolean; filter: DesiredFilter | null };

type Step =
  | { kind: "refused"; filter: DesiredFilter; problem: FilterProblem }
  | { kind: "new" | "same" | "changed"; filter: DesiredFilter }
  | { kind: "removed"; object: MockObject };

export class MockContentFilterPlugin implements ContentFilterPlugin {
  private readonly options: { offer?: ContentFilterOffer; refuse?: (filter: DesiredFilter) => FilterProblem[] };
  private objects: MockObject[] = [];
  private writeCount = 0;
  private failNext = false;

  constructor(options: { offer?: ContentFilterOffer; refuse?: (filter: DesiredFilter) => FilterProblem[] } = {}) {
    this.options = options;
  }

  private get currentOffer(): ContentFilterOffer {
    return this.options.offer ?? MOCK_FULL_OFFER;
  }

  async offer(): Promise<ContentFilterOffer> {
    return structuredClone(this.currentOffer);
  }

  check(filter: DesiredFilter): FilterProblem[] {
    return this.options.refuse?.(filter) ?? [];
  }

  async plan(filters: DesiredFilter[]): Promise<PlannedEntry[]> {
    const entries: PlannedEntry[] = [];
    for (const step of this.diff(filters)) {
      if (step.kind === "refused" || step.kind === "same") continue;
      const filter = step.kind === "removed" ? step.object.filter! : step.filter;
      entries.push({
        ruleId: filter.ruleId,
        name: `FamilyFi ${filter.name}`,
        change: step.kind,
        kind: "Filter",
        devices: [...filter.devices],
        networkIds: [...filter.networkIds],
        blockItems: [...filter.blockItems],
        blockDomains: [...filter.blockDomains],
        allowDomains: [...filter.allowDomains],
        safeSearch: filter.safeSearch,
        youtubeRestricted: filter.youtubeRestricted,
      });
    }
    return entries;
  }

  async sync(filters: DesiredFilter[]): Promise<FilterOutcome[]> {
    const outcomes: FilterOutcome[] = [];
    for (const step of this.diff(filters)) {
      if (step.kind === "removed") {
        this.write();
        this.objects = this.objects.filter((object) => object !== step.object);
        continue;
      }
      const { filter } = step;
      if (step.kind === "refused") {
        outcomes.push({ key: filter.key, ruleId: filter.ruleId, error: step.problem.message });
        continue;
      }
      if (step.kind === "same") {
        outcomes.push({ key: filter.key, ruleId: filter.ruleId, error: null });
        continue;
      }
      try {
        this.write();
      } catch (error) {
        outcomes.push({ key: filter.key, ruleId: filter.ruleId, error: (error as Error).message });
        continue;
      }
      const stored = structuredClone(filter);
      const existing = this.mineByKey(filter.key);
      if (existing) existing.filter = stored;
      else this.objects.push({ id: randomUUID(), key: filter.key, mine: true, filter: stored });
      outcomes.push({ key: filter.key, ruleId: filter.ruleId, error: null });
    }
    return outcomes;
  }

  /** How many creates, updates and deletes the plugin has made. */
  writes(): number {
    return this.writeCount;
  }

  /** Adds an object someone else made in the service. */
  addForeign(): { id: string; stillThere(): boolean } {
    const object: MockObject = { id: randomUUID(), key: null, mine: false, filter: null };
    this.objects.push(object);
    return { id: object.id, stillThere: () => this.objects.includes(object) };
  }

  /** Removes a filter's object, as if someone deleted it in the service. */
  deleteOutside(key: string): void {
    this.objects = this.objects.filter((object) => !(object.mine && object.key === key));
  }

  /** Makes the next write fail. */
  failNextWrite(): void {
    this.failNext = true;
  }

  effective(device: MockDevice): MockEffective {
    const offer = this.currentOffer;
    const wholeHousehold = !offer.targets.devices && !offer.targets.networks;
    const covering = this.objects
      .filter((object) => object.mine && object.filter?.enabled)
      .map((object) => object.filter!)
      .filter(
        (filter) =>
          wholeHousehold ||
          filter.devices.includes(device.mac) ||
          (device.networkId !== undefined && filter.networkIds.includes(device.networkId)),
      )
      .sort((a, b) => a.key.localeCompare(b.key));
    const blockItems = new Set(covering.flatMap((filter) => filter.blockItems));
    const blockDomains = new Set(covering.flatMap((filter) => filter.blockDomains));
    const allowDomains = new Set(covering.flatMap((filter) => filter.allowDomains).filter((domain) => !blockDomains.has(domain)));
    return {
      blockItems: [...blockItems].sort(),
      blockDomains: [...blockDomains].sort(),
      allowDomains: [...allowDomains].sort(),
      safeSearch: covering.some((filter) => filter.safeSearch),
      youtubeRestricted: covering.some((filter) => filter.youtubeRestricted),
    };
  }

  /** Decides what `plan` reports and `sync` does, so the two can't disagree. */
  private diff(filters: DesiredFilter[]): Step[] {
    const steps: Step[] = [];
    for (const filter of filters) {
      const problem = [...checkAgainstOffer(this.currentOffer, filter), ...this.check(filter)][0];
      if (problem) {
        steps.push({ kind: "refused", filter, problem });
        continue;
      }
      const existing = this.mineByKey(filter.key);
      if (!existing) steps.push({ kind: "new", filter });
      else if (isDeepStrictEqual(existing.filter, filter)) steps.push({ kind: "same", filter });
      else steps.push({ kind: "changed", filter });
    }
    const keys = new Set(filters.map((filter) => filter.key));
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
