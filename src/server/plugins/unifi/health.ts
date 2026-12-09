/**
 * UniFi health (issue 618): what a sync pass learns about the gateway itself, as the gateway's own
 * provider words it: the content-filter tier it reads, the console changes it notices on a policy,
 * and how a gateway failure reads to the household. Checkup's wording is unchanged (issue 618,
 * decision 8); this module only moves where sync reaches it from.
 */

import { readGatewayTier } from "@/server/unifi/content-filter-tier";
import { gatewayDrift } from "@/server/unifi/drift";
import { UnifiHttpError } from "@/server/unifi/errors";
import { syncErrorText } from "@/server/unifi/explain";

export { gatewayDrift, readGatewayTier, syncErrorText };

/** The gateway answered that the object is not there. */
export function goneOnGateway(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status === 404;
}

/** The gateway refused the request, so it is known to have changed nothing. */
export function refusedByGateway(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status >= 400 && error.status < 500;
}
