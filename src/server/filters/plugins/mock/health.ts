/**
 * The mock plugin's health (issue 618, step 2): a thin reader over the profile. It reports the
 * findings and the outage the profile or a test injects, and nothing else.
 */

import type { ServiceStatus } from "../../plugin";
import type { HealthFinding, HealthProvider } from "../../../plugins/interface";
import type { MockProfile } from "./profiles";

export class MockHealth implements HealthProvider {
  private findingsNow: HealthFinding[];
  private outage: boolean;

  constructor(profile: NonNullable<MockProfile["health"]>) {
    this.findingsNow = structuredClone(profile.findings);
    this.outage = profile.outage;
  }

  /** Tests inject findings, or an outage, mid-run. */
  inject(change: { findings?: HealthFinding[]; outage?: boolean }): void {
    if (change.findings) this.findingsNow = structuredClone(change.findings);
    if (change.outage !== undefined) this.outage = change.outage;
  }

  async status(): Promise<ServiceStatus> {
    return this.outage ? { kind: "unreachable", text: "The mock service is down, as its profile asks." } : { kind: "ok" };
  }

  async findings(): Promise<HealthFinding[]> {
    return structuredClone(this.findingsNow);
  }
}
