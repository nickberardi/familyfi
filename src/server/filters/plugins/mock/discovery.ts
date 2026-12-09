/**
 * The mock plugin's discovery (issue 618, step 2): a thin reader over the dev mock's devices and
 * networks, through its neutral view, so dev keeps one set of fake devices. A profile with discovery
 * by `ip` hands out addresses only as a device's identity; `Device.mac` stays required, so every
 * device still carries its MAC.
 */

import { devMockHousehold } from "../../../unifi/dev-mock";
import type { DiscoveredDevice, DiscoveredNetwork, DiscoveryProvider } from "../../../plugins/interface";

type Household = ReturnType<typeof devMockHousehold>;

export class MockDiscovery implements DiscoveryProvider {
  private changes = 0;

  constructor(private readonly read: () => Household = () => devMockHousehold()) {}

  async devices(): Promise<DiscoveredDevice[]> {
    return this.read().devices.map((device) => ({ ...device }));
  }

  async networks(): Promise<DiscoveredNetwork[]> {
    return this.read().networks.map((network) => ({ ...network }));
  }

  /** The mock keeps no change feed: every call answers with every device, and a new cursor. */
  async changesSince(): Promise<{ devices: DiscoveredDevice[]; cursor: string }> {
    this.changes += 1;
    return { devices: await this.devices(), cursor: String(this.changes) };
  }
}
