/**
 * The mock plugin's network blocking (issue 618, step 2): connection entries held in its own store,
 * in memory, with no UniFi shapes, so it teaches plugin authors nothing about UniFi's firewall. It
 * never goes through `MockUnifiClient`. Every write lands after the declared apply time on the
 * injectable clock, and `reachable()` answers for connection entries the way the conformance
 * harness's `ServiceProbe` asks.
 */

import { windowActive } from "../../../entries/schedule";
import type { FilterObject, PlannedPolicy, Reason, Refusal } from "../../plugin";
import type { ConnectionEntry, DnsEndpoint, NetworkBlockingDeclaration, NetworkBlockingProvider, Target } from "../../../plugins/interface";

const KIND = "mock.connection_block";
const OWNED = ["kind", "value", "target", "state", "schedule"] as const;

export type MockClock = { now(): Date };

/** A device as the probe asks about it: its MAC, its address, and the network it is on. */
export type ProbeDevice = { id?: string; mac?: string; ip?: string; networkId?: string };

type Held = { object: FilterObject; appliesAt: Date };

/** What a connection is to: `kind:value` (`address:198.51.100.7`, `country:XX`, `port:53`), or anything (`*`). */
export function connectionTarget(kind: ConnectionEntry["kind"], value?: string): string {
  return kind === "everything" ? "*" : `${kind}:${value}`;
}

export class MockNetworkBlocking implements NetworkBlockingProvider {
  private readonly held = new Map<string, Held>();
  private nextId = 1;
  /** DNS each target was pointed at by `steer`, by target key. */
  readonly steered = new Map<string, DnsEndpoint | null>();
  writes = 0;

  constructor(
    readonly declaration: NetworkBlockingDeclaration,
    private readonly clock: MockClock = { now: () => new Date() },
  ) {}

  plan(entries: ConnectionEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] } {
    const policies: PlannedPolicy[] = [];
    const refused: Refusal[] = [];
    for (const entry of entries) {
      if (!this.declaration.entryKinds.includes(entry.kind)) {
        refused.push({ entryKey: entry.key, code: "unsupported", text: `This network blocker can't block ${entry.kind === "everything" ? "all internet" : `by ${entry.kind}`}.` });
        continue;
      }
      if (!(this.declaration.targets as readonly string[]).includes(entry.target.kind)) {
        refused.push({ entryKey: entry.key, code: "unsupported", text: `This network blocker can't hold a rule for a ${entry.target.kind}.` });
        continue;
      }
      if (!this.declaration.schedules && entry.schedule.kind === "window") {
        // Core flips the entry at window edges instead.
        refused.push({ entryKey: entry.key, code: "unsupported", text: "This network blocker can't hold a schedule." });
        continue;
      }
      policies.push({
        key: entry.key,
        entryKeys: [entry.key],
        kind: KIND,
        name: entry.name,
        body: { kind: entry.kind, value: entry.value ?? null, target: entry.target, state: entry.state, schedule: entry.schedule },
        owned: OWNED,
        reason: entry.reason,
      });
    }
    return { policies, refused };
  }

  async list(): Promise<FilterObject[]> {
    return [...this.held.values()].map((held) => structuredClone(held.object));
  }

  private land(object: FilterObject): FilterObject {
    this.writes += 1;
    const appliesAt = new Date(this.clock.now().getTime() + this.declaration.typicalApplySeconds * 1000);
    const landed = { ...object, appliesAt: appliesAt.toISOString() };
    this.held.set(object.id, { object: landed, appliesAt });
    return structuredClone(landed);
  }

  async create(policy: PlannedPolicy): Promise<FilterObject> {
    return this.land({ id: `mock-block-${this.nextId++}`, kind: KIND, name: policy.name, body: structuredClone(policy.body) });
  }

  async update(id: string, policy: PlannedPolicy): Promise<FilterObject> {
    if (!this.held.has(id)) throw new Error(`The mock network blocker has no object ${id}.`);
    return this.land({ id, kind: KIND, name: policy.name, body: structuredClone(policy.body) });
  }

  async remove(id: string, _reason: Reason): Promise<void> {
    this.writes += 1;
    this.held.delete(id);
  }

  async deregister(_reason: Reason): Promise<void> {
    this.writes += this.held.size;
    this.held.clear();
  }

  async steer(target: Target, endpoint: DnsEndpoint | null, _reason: Reason): Promise<void> {
    if (this.declaration.dnsSteering !== "can_steer") throw new Error("This network blocker can't point devices at another DNS server.");
    if (target.kind === "group" && !this.declaration.perGroupDns) throw new Error("This network blocker can't point one group at another DNS server.");
    this.writes += 1;
    this.steered.set(targetKey(target), endpoint);
  }

  /** Whether `device` can reach `target` (see `connectionTarget`) at `at`, by what has landed by then. */
  async reachable(device: ProbeDevice, target: string, at: Date): Promise<boolean> {
    for (const { object, appliesAt } of this.held.values()) {
      if (appliesAt > at) continue;
      const body = object.body as { kind: ConnectionEntry["kind"]; value: string | null; target: Target; state: string; schedule: ConnectionEntry["schedule"] };
      if (body.state !== "on") continue;
      if (body.schedule.kind === "window" && !windowActive(body.schedule, at)) continue;
      if (!covers(body.target, device)) continue;
      if (body.kind === "everything" || target === connectionTarget(body.kind, body.value ?? undefined)) return false;
    }
    return true;
  }
}

function targetKey(target: Target): string {
  if (target.kind === "device") return `device:${target.device.id}`;
  if (target.kind === "group") return `group:${target.group.id}`;
  if (target.kind === "network") return `network:${target.networkId}`;
  return "household";
}

function covers(target: Target, device: ProbeDevice): boolean {
  if (target.kind === "household") return true;
  if (target.kind === "network") return device.networkId === target.networkId;
  if (target.kind === "device") {
    const { mac, ip } = target.device;
    return Boolean((mac && device.mac && mac.toLowerCase() === device.mac.toLowerCase()) || (ip && device.ip === ip));
  }
  return target.group.devices.some((member) => device.mac && member.mac.toLowerCase() === device.mac.toLowerCase()) || target.group.networkIds.includes(device.networkId ?? "");
}
