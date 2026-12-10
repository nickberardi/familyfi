/**
 * Where sync reaches its providers (issue 618). `reconciliation.ts` imports nothing under
 * `src/server/unifi/` or `src/server/plugins/unifi/`; what it needs from the UniFi provider comes
 * through here, and `tests/unit/reconcile-import-fence.test.ts` keeps it that way. The mock-client
 * seams tests use live here too.
 */

import type { Household } from "@prisma/client";
import { unifiMockEnabled } from "@/server/env";
import type { UnifiClient } from "@/server/unifi/client";
import { clientForHousehold, ownershipScope } from "@/server/unifi/connection";
import { getSharedDevMockClient } from "@/server/unifi/dev-mock";
import { MockUnifiClient } from "@/server/unifi/mock";
import { withPolicyOwnership } from "./unifi/network-blocking";

export type { UnifiClient } from "@/server/unifi/client";
export type { ContentPolicy, FirewallPolicy, FirewallPolicyWrite } from "@/server/unifi/types";
export { connectionIdentity } from "@/server/unifi/connection";
export { UnifiDiscovery } from "./unifi/discovery";
export {
  expireDeleteConfirmations,
  internetWrite,
  lockDnsExemptionsOf,
  lockDnsOpenDns,
  mapClientsToZones,
  plannedKey,
  plannedRuleKey,
  policyFingerprint,
  policyNamesMac,
  selectExternalZone,
  toPolicyUpdate,
  UnifiNetworkBlocking,
  withPolicyOwnership,
} from "./unifi/network-blocking";
export { applyInternetPolicies, consoleDrift, deleteFromGateway, driftCleared } from "./unifi/internet-objects";
export { contentEntriesFromEntries, type EntryTopology } from "./unifi/plan-entries";
export { appPolicyRecords, countOperations, countRecords, operationRecords, recordedObjectIds, rulePolicyRecords } from "./unifi/records";
export { gatewayDrift, goneOnGateway, readGatewayTier, refusedByGateway, syncErrorText } from "./unifi/health";

let testClient: UnifiClient | undefined;

/** Tests stand a fixture gateway in for the household's. */
export function setReconcileClientForTests(client?: UnifiClient) {
  testClient = client;
}

/** The mock gateway this process runs against, unguarded, for the mock content filter; null with a real gateway. */
export function mockGateway(): MockUnifiClient | null {
  const raw = testClient ?? (unifiMockEnabled() ? getSharedDevMockClient() : undefined);
  return raw instanceof MockUnifiClient ? raw : null;
}

/** The client a sync pass uses for this household: the test fixture when one is set, behind the same ownership guard. */
export async function syncClient(household: Household): Promise<UnifiClient> {
  return testClient ? withPolicyOwnership(testClient, ownershipScope(household)) : clientForHousehold(household);
}
