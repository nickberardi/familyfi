/** The UniFi client a sync pass uses. */
import type { Household } from "@prisma/client";
import type { UnifiClient } from "../unifi/client";
import { clientForHousehold, ownershipScope } from "../unifi/connection";
import { withPolicyOwnership } from "../unifi/policy-ownership";

let testClient: UnifiClient | undefined;

export function setReconcileClientForTests(client?: UnifiClient) {
  testClient = client;
}

/** The client a sync pass uses for this household: the test fixture when one is set, behind the same ownership guard. */
export function syncClient(household: Household): UnifiClient {
  return testClient ? withPolicyOwnership(testClient, ownershipScope(household)) : clientForHousehold(household);
}

/** The client, counting each policy write it is asked to make (create, update, delete), sent or not. */
export function countingWrites(client: UnifiClient, counted: () => void): UnifiClient {
  const writes = new Set<PropertyKey>(["createPolicy", "updatePolicy", "deletePolicy", "createContentFilter", "updateContentFilter", "deleteContentFilter"]);
  // A proxy rather than a copy, as withPolicyOwnership: a class client keeps its methods.
  return new Proxy(client, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      if (!writes.has(property)) return value.bind(target);
      return (...args: unknown[]) => {
        counted();
        return value.apply(target, args);
      };
    },
  });
}
