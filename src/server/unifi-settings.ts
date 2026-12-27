import { filterObjects, filterPolicyClaims, forgetFilterObjects } from "./plugins/filter/active";
import { z } from "zod";
import { say } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { encryptSecret } from "./crypto";
import { prisma } from "./db";
import { unifiMockEnabled } from "./env";
import { PreviousTargetError, UnifiConfigError, UnifiHttpError } from "./unifi/errors";
import { explainUnifiFailure, siteChoices, UNIFI_TEST_HELP, UnifiProbeError, type ProbeTarget } from "./unifi/explain";
import { consoleHostFromBaseUrl } from "@/lib/unifi-host";
import { clientForHousehold, connectionIdentity, probeClient } from "./unifi/connection";
import { enqueueChange } from "./changes";
import { ApiError } from "./http";
import { pruneNetworkScopedRulesForScope } from "./network-rules";
import { publicUnifiNetwork, resolveNetworkScope, type NetworkScope, type PublicUnifiNetwork } from "./unifi/scope";
import { loadNetworkDetails } from "./unifi/networks";
import { forgetDpiCatalogs } from "./unifi/dpi-catalog";
import { settleLostCreates } from "./unifi/lost-creates";
import { recentSiteNetworks, rememberSiteNetworks } from "./unifi/network-cache";
import { PolicyOperationIntent, Prisma, type Household } from "@prisma/client";
import { withReconcileLock } from "./reconciliation";
import { currentHouseholdId } from "./household-context";
import { errorText, savedText } from "./message-error";

/**
 * Reads what saving needs: the console's version, its sites, the chosen site's zones and networks, and
 * its firewall policies, which a console too old for FamilyFi doesn't have. A failure is explained in
 * a parent's words; with several sites and none chosen, the error lists them to choose from.
 */
async function probeWithClient(client: ReturnType<typeof probeClient>, target: ProbeTarget, siteId?: string) {
  let version: string | undefined;
  try {
    version = (await client.getInfo()).applicationVersion;
    const sites = await client.listSites();
    if (sites.length === 0) {
      throw new UnifiProbeError(say("errors.unifiNoSites"));
    }
    const site = siteId
      ? sites.find((item) => item.id === siteId)
      : sites.length === 1
        ? sites[0]
        : undefined;
    if (!site) {
      throw new UnifiProbeError(
        siteId ? say("errors.unifiSiteGone") : say("errors.unifiChooseSite"),
        siteChoices(sites),
      );
    }
    const [, networks] = await Promise.all([
      client.listZones(site.id),
      loadNetworkDetails(client, site.id),
      client.listPolicies(site.id),
    ]);
    return {
      applicationVersion: version,
      site: { id: site.id, name: site.name },
      siteCount: sites.length,
      // With several, the client offers them by name to switch sites.
      ...(sites.length > 1 ? { sites: siteChoices(sites) } : {}),
      networks: networks.map(publicUnifiNetwork),
    };
  } catch (error) {
    const explained = explainUnifiFailure(error, target, version);
    if (explained !== error) console.warn("UniFi connection test failed:", error);
    throw explained;
  }
}

function probeTarget(input: { baseUrl?: string | null; consoleId?: string | null }): ProbeTarget {
  return input.consoleId ? { cloud: true } : { host: consoleHostFromBaseUrl(input.baseUrl) || null };
}

export async function testUnifiConnection(input: {
  apiKey: string;
  baseUrl?: string;
  consoleId?: string;
  siteId?: string;
  tlsInsecure?: boolean;
}) {
  return probeWithClient(probeClient(input), probeTarget(input), input.siteId);
}

export async function testStoredUnifiConnection() {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  if (!household.unifiKeyLastFour) {
    throw new UnifiConfigError(say("errors.unifiNoKey"));
  }
  const probed = await probeWithClient(clientForHousehold(household), probeTarget({ baseUrl: household.unifiBaseUrl, consoleId: household.unifiConsoleId }), household.unifiSiteId ?? undefined);
  // A household saved before FamilyFi kept the site's name, or one renamed in UniFi since, learns it here.
  if (household.unifiSiteName !== probed.site.name) {
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { unifiSiteName: probed.site.name } });
  }
  return probed;
}

/**
 * The site's networks, from the last few minutes' reconcile pass when there is one. `fresh`
 * asks the console, for a choice that must be checked against what is there now.
 */
export async function listSiteNetworks(household: Household, options: { fresh?: boolean } = {}): Promise<PublicUnifiNetwork[]> {
  if (!household.unifiKeyLastFour || !household.unifiSiteId) return [];
  const identity = connectionIdentity(household);
  const recent = options.fresh ? null : recentSiteNetworks(identity);
  if (recent) return recent;
  const client = clientForHousehold(household);
  const networks = (await loadNetworkDetails(client, household.unifiSiteId)).map(publicUnifiNetwork);
  rememberSiteNetworks(identity, networks);
  return networks;
}

/**
 * Deletes every policy FamilyFi owns on the console and site it is leaving: quarantine and rule
 * policies, the filter plugin's content filters, any it created that no record points at any more, and any a lost create made. Nothing sweeps that console
 * once the household points elsewhere, so whatever stays there keeps enforcing. One someone
 * already deleted there counts as removed. The records go only after the gateway deletes, since
 * they are what lets the guarded client delete at all.
 */
async function removePreviousTargetPolicies(household: Household, identity: string, stillHeld: () => void) {
  const siteId = household.unifiSiteId!;
  const scope = { connectionIdentity: identity, siteId };
  const applied = { ...scope, intent: PolicyOperationIntent.create, status: "applied" as const };
  const client = clientForHousehold(household);
  // A create there whose answer was lost may have made a policy too; nothing looks there later.
  const pending = await prisma().policyOperation.count({ where: { ...scope, intent: PolicyOperationIntent.create, status: "pending" } });
  if (pending > 0) await settleLostCreates(scope, await client.listPolicies(siteId), { abandonBefore: new Date(8.64e15) });
  const [appPolicies, rulePolicies, creations] = await Promise.all([
    prisma().appPolicy.findMany({ where: scope, select: { unifiPolicyId: true } }),
    prisma().rulePolicy.findMany({ where: scope, select: { unifiPolicyId: true } }),
    prisma().policyOperation.findMany({ where: applied, select: { unifiPolicyId: true } }),
  ]);
  const owned = new Set([...appPolicies, ...rulePolicies, ...creations].flatMap((row) => row.unifiPolicyId ?? []));
  // The filter plugin's firewall policies there go too.
  for (const id of (await filterPolicyClaims(identity, siteId)).ids) owned.add(id);
  for (const policyId of owned) {
    stillHeld();
    try {
      await client.deletePolicy(siteId, policyId);
    } catch (error) {
      if (!(error instanceof UnifiHttpError && error.status === 404)) throw error;
    }
  }
  // And its content filtering policies: Basic filtering, Block ads and Safe Search keep filtering otherwise.
  for (const object of await filterObjects(identity, siteId)) {
    if (object.firewall || !object.externalId) continue;
    stillHeld();
    try {
      await client.deleteContentFilter(siteId, object.externalId);
    } catch (error) {
      if (!(error instanceof UnifiHttpError && error.status === 404)) throw error;
    }
  }
  stillHeld();
  await forgetPreviousTarget(identity, siteId);
}

/**
 * Drops every record of the console and site the household is leaving. After a cleanup, nothing
 * is left there to record; when the operator forgets an unreachable one, whatever FamilyFi made
 * there stays, and FamilyFi no longer claims it.
 */
async function forgetPreviousTarget(identity: string, siteId: string) {
  const creations = { connectionIdentity: identity, siteId, intent: PolicyOperationIntent.create };
  await prisma().$transaction([
    prisma().appPolicy.deleteMany({ where: { connectionIdentity: identity } }),
    prisma().rulePolicy.deleteMany({ where: { connectionIdentity: identity } }),
    prisma().policyOperation.updateMany({ where: { ...creations, status: "applied" }, data: { status: "removed" } }),
    prisma().policyOperation.updateMany({ where: { ...creations, status: "pending" }, data: { status: "failed", payload: Prisma.DbNull } }),
  ]);
  await forgetFilterObjects(identity);
}

export async function saveUnifiConnection(input: {
  apiKey: string;
  baseUrl?: string;
  consoleId?: string;
  siteId?: string;
  tlsInsecure?: boolean;
  manageAllNetworks?: boolean;
  managedNetworkIds?: string[];
  /** Switch even when the console being left can't be cleaned up, leaving its policies there. */
  forgetPrevious?: boolean;
}) {
  const probed = await testUnifiConnection(input);
  const nextIdentity = input.consoleId
    ? `cloud:${input.consoleId}:${probed.site.id}`
    : `local:${input.baseUrl}:${probed.site.id}`;
  // No pass may write to the console being left, or record a policy there, while it is cleaned up
  // and the household moves.
  const scope = await withReconcileLock((stillHeld) => switchUnifiTarget(input, probed, nextIdentity, stillHeld), {
    busy: () => new UnifiConfigError(say("errors.unifiSaveBusy")),
  });
  rememberSiteNetworks(nextIdentity, probed.networks);
  // A new key or gateway behind the same address may know other apps.
  forgetDpiCatalogs();
  await pruneNetworkScopedRulesForScope(scope);
  return enqueueChange("unifi");
}

async function switchUnifiTarget(
  input: Parameters<typeof saveUnifiConnection>[0],
  probed: Awaited<ReturnType<typeof testUnifiConnection>>,
  nextIdentity: string,
  stillHeld: () => void,
): Promise<NetworkScope> {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  const scopedInput =
    unifiMockEnabled() && input.manageAllNetworks === undefined && input.managedNetworkIds === undefined
      ? { ...input, manageAllNetworks: true }
      : input;
  // A choice the new site can't honour is refused before anything on the old one is touched.
  const known = new Set(probed.networks.map((network) => network.id));
  const scope = resolveAndValidateScope(scopedInput, household, known);
  const previous = household.unifiSiteId ? connectionIdentity(household) : null;
  if (previous && previous !== nextIdentity && household.unifiKeyCiphertext) {
    try {
      await removePreviousTargetPolicies(household, previous, stillHeld);
    } catch (error) {
      // A lost lock is not the old gateway's fault, and never a reason to forget it.
      stillHeld();
      console.warn("Could not remove FamilyFi policies from the previous UniFi target:", error);
      if (!input.forgetPrevious) throw new PreviousTargetError();
      await forgetPreviousTarget(previous, household.unifiSiteId!);
    }
  }
  // A cleanup slow enough to lose the lock stops here, before the household moves.
  stillHeld();
  const secret = encryptSecret(input.apiKey);
  await prisma().household.update({
    where: { id: currentHouseholdId() },
    data: {
      unifiMode: input.consoleId ? "cloud" : "local",
      unifiBaseUrl: input.baseUrl ?? null,
      unifiConsoleId: input.consoleId ?? null,
      unifiSiteId: probed.site.id,
      unifiSiteName: probed.site.name,
      unifiTlsInsecure: input.tlsInsecure ?? false,
      unifiManageAllNetworks: scope.manageAllNetworks,
      unifiManagedNetworkIds: scope.managedNetworkIds,
      unifiKeyCiphertext: Uint8Array.from(secret.ciphertext),
      unifiKeyIv: Uint8Array.from(secret.iv),
      unifiKeyAuthTag: Uint8Array.from(secret.authTag),
      unifiKeyLastFour: input.apiKey.slice(-4),
      connectionStatus: "connected",
      connectionError: null,
      // Another console or site: the old console's map location is another place, until the next checkup reads this one.
      ...(previous && previous !== nextIdentity ? { consoleLatitude: null, consoleLongitude: null, consoleRadiusMeters: null, consoleTimezone: null } : {}),
      // The gateway answered just now: trouble counted before it was changed starts over. Once phones
      // were told, the next pass that reaches it says sync is back.
      ...(household.syncTroubleAlertedAt ? {} : { syncFailingSince: null }),
    },
  });
  return scope;
}

export async function saveManagedNetworks(input: { manageAllNetworks?: boolean; managedNetworkIds?: string[] }) {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  if (!household.unifiKeyLastFour) {
    throw new UnifiConfigError(say("errors.unifiNoKeyForNetworks"));
  }
  const networks = await listSiteNetworks(household, { fresh: true });
  const scope = resolveAndValidateScope(input, household, new Set(networks.map((network) => network.id)));
  await prisma().household.update({
    where: { id: currentHouseholdId() },
    data: {
      unifiManageAllNetworks: scope.manageAllNetworks,
      unifiManagedNetworkIds: scope.managedNetworkIds,
    },
  });
  // D9/Phase 3: removing a managed network must not leave silent desired-state orphans.
  await pruneNetworkScopedRulesForScope(scope);
  return enqueueChange("unifi");
}

function resolveAndValidateScope(
  input: { manageAllNetworks?: boolean; managedNetworkIds?: string[] },
  household: Household,
  knownIds: Set<string>,
): NetworkScope {
  const scope = resolveNetworkScope({
    manageAllNetworks: input.manageAllNetworks,
    managedNetworkIds: input.managedNetworkIds,
    previous: {
      manageAllNetworks: household.unifiManageAllNetworks,
      managedNetworkIds: household.unifiManagedNetworkIds,
    },
  });
  if (!scope.manageAllNetworks) {
    const unknown = scope.managedNetworkIds.filter((id) => !knownIds.has(id));
    if (unknown.length) {
      throw new UnifiConfigError(say("errors.ruleNetworkUnknown", { ids: unknown.join(", ") }));
    }
  }
  return scope;
}

export function publicUnifiSettings(
  household: {
    unifiMode: string | null;
    unifiBaseUrl: string | null;
    unifiConsoleId: string | null;
    unifiSiteId: string | null;
    unifiSiteName?: string | null;
    unifiKeyLastFour: string | null;
    unifiTlsInsecure: boolean;
    unifiManageAllNetworks: boolean;
    unifiManagedNetworkIds: string[];
    connectionStatus: string;
    connectionError: string | null;
  },
  networks: PublicUnifiNetwork[],
  words: Words,
) {
  return {
    configured: Boolean(household.unifiKeyLastFour),
    mode: household.unifiMode,
    baseUrl: household.unifiBaseUrl,
    consoleId: household.unifiConsoleId,
    siteId: household.unifiSiteId,
    siteName: household.unifiSiteName ?? null,
    apiKeyMasked: household.unifiKeyLastFour ? `••••${household.unifiKeyLastFour}` : null,
    tlsInsecure: household.unifiTlsInsecure,
    manageAllNetworks: household.unifiManageAllNetworks,
    managedNetworkIds: household.unifiManagedNetworkIds,
    networks,
    connectionStatus: household.connectionStatus,
    connectionError: savedText(household.connectionError, words),
  };
}

/** What `PUT /settings/unifi` may carry. */
export const UnifiSettingsBody = z
  .object({
    apiKey: z.string().min(8).optional(),
    baseUrl: z.string().optional(),
    consoleId: z.string().optional(),
    siteId: z.string().optional(),
    tlsInsecure: z.boolean().optional(),
    manageAllNetworks: z.boolean().optional(),
    managedNetworkIds: z.array(z.string().min(1)).optional(),
    forgetPrevious: z.boolean().optional(),
  })
  .refine((value) => !value.baseUrl || !value.consoleId, {
    message: "Provide baseUrl or consoleId, not both.", // not shown: readBody answers with its own
  })
  .refine((value) => Boolean(value.apiKey) || value.manageAllNetworks !== undefined || value.managedNetworkIds !== undefined, {
    message: "Provide an API key or a network selection.", // not shown: readBody answers with its own
  })
  .refine((value) => !value.apiKey || Boolean(value.baseUrl) !== Boolean(value.consoleId), {
    message: "Provide baseUrl or consoleId, not both.", // not shown: readBody answers with its own
  });

/** What `POST /settings/unifi/test` may carry. */
export const UnifiTestBody = z
  .object({
    apiKey: z.string().min(8).optional(),
    baseUrl: z.string().optional(),
    consoleId: z.string().optional(),
    siteId: z.string().optional(),
    tlsInsecure: z.boolean().optional(),
  })
  .refine((value) => !value.baseUrl || !value.consoleId, {
    message: "Provide baseUrl or consoleId, not both.", // not shown: readBody answers with its own
  })
  .refine((value) => !value.apiKey || Boolean(value.baseUrl) !== Boolean(value.consoleId), {
    message: "Provide baseUrl or consoleId with a new API key.", // not shown: readBody answers with its own
  });

/** The saved household row with its site's networks; a console that cannot be reached lists none. */
async function settingsWithNetworks(always: boolean, words: Words) {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  let networks: PublicUnifiNetwork[] = [];
  if (always || household.unifiKeyLastFour) {
    try {
      networks = await listSiteNetworks(household);
    } catch {
      networks = [];
    }
  }
  return publicUnifiSettings(household, networks, words);
}

function unifiInvalid(error: unknown) {
  const message = errorText(error);
  if (error instanceof UnifiProbeError) {
    return new ApiError(400, "unifi_invalid", message, error.sites ? { sites: error.sites } : { link: UNIFI_TEST_HELP });
  }
  return new ApiError(400, "unifi_invalid", message);
}

export async function getUnifiSettings(words: Words) {
  return settingsWithNetworks(false, words);
}

/** Saves a new connection when an API key is sent, otherwise the managed network selection. Whatever fails is the caller's 400. */
export async function updateUnifiSettings(
  input: Partial<Parameters<typeof saveUnifiConnection>[0]> & Parameters<typeof saveManagedNetworks>[0],
  words: Words,
) {
  try {
    const change = input.apiKey
      ? await saveUnifiConnection({
          apiKey: input.apiKey,
          baseUrl: input.baseUrl,
          consoleId: input.consoleId,
          siteId: input.siteId,
          tlsInsecure: input.tlsInsecure,
          manageAllNetworks: input.manageAllNetworks,
          managedNetworkIds: input.managedNetworkIds,
          forgetPrevious: input.forgetPrevious,
        })
      : await saveManagedNetworks({ manageAllNetworks: input.manageAllNetworks, managedNetworkIds: input.managedNetworkIds });
    return { unifi: await settingsWithNetworks(true, words), change };
  } catch (error) {
    if (error instanceof PreviousTargetError) throw new ApiError(409, "previous_gateway_unreachable", error.text);
    throw unifiInvalid(error);
  }
}

/** Tests the connection sent, or with no API key the saved one. Whatever fails is the caller's 400. */
export async function tryUnifiConnection(input: Partial<Parameters<typeof testUnifiConnection>[0]>) {
  try {
    return input.apiKey
      ? await testUnifiConnection({ apiKey: input.apiKey, baseUrl: input.baseUrl, consoleId: input.consoleId, siteId: input.siteId, tlsInsecure: input.tlsInsecure })
      : await testStoredUnifiConnection();
  } catch (error) {
    throw unifiInvalid(error);
  }
}
