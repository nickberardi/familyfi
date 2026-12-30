/** What the gateway holds as a sync pass begins. */
import { say } from "@/i18n/message";
import { MessageError } from "../message-error";
import { recordQuarantineObservation } from "../quarantine";
import { LOST_CREATE_GRACE_MS, settleLostCreates, unrecordedCreates } from "../unifi/lost-creates";
import { mapClientsToZones, selectExternalZone } from "../unifi/mapping";
import { rememberSiteNetworks } from "../unifi/network-cache";
import { loadNetworkClientIds, loadNetworkDetails } from "../unifi/networks";
import { expireDeleteConfirmations } from "../unifi/policy-ownership";
import { publicUnifiNetwork } from "../unifi/scope";
import type { Pass } from "./pass";

export type GatewayState = Awaited<ReturnType<typeof readGateway>>;

/** Reads the gateway, and settles the creates whose answers were lost against what it holds. */
export async function readGateway({ client, household, identity, siteId, now }: Pass) {
  // Read alongside the rest; its failure only costs the access points' names.
  const siteDevicesRead = client.listSiteDevices(siteId).then(
    (devices) => ({ devices }),
    (error: unknown) => ({ error }),
  );
  const [zones, networks, clients, gatewayPolicies] = await Promise.all([
    client.listZones(siteId),
    loadNetworkDetails(client, siteId),
    client.listClients(siteId),
    client.listPolicies(siteId),
  ]);
  // Settings reads both from here rather than asking the console on every page refresh.
  rememberSiteNetworks(identity, networks.map(publicUnifiNetwork));
  await recordQuarantineObservation(gatewayPolicies);
  // What the gateway holds right now, kept current as this pass creates and deletes, so a
  // policy someone removed on the console is noticed even when nothing else changed.
  const onGateway = new Set(gatewayPolicies.map((policy) => policy.id));
  // Each policy as the gateway holds it, to notice one someone changed on the console.
  const gatewayCopies = new Map(gatewayPolicies.map((policy) => [policy.id, policy]));
  // No leftover removal runs while this pass holds the lock, so a confirmation one left behind
  // stands for nothing: this pass can never delete a policy on its strength.
  await expireDeleteConfirmations();
  // Before planning, so a policy a lost create made is claimed and the orphan sweep removes it.
  await settleLostCreates({ connectionIdentity: identity, siteId }, gatewayPolicies, {
    abandonBefore: new Date(now.getTime() - LOST_CREATE_GRACE_MS),
  });
  // Policies FamilyFi made and never recorded, by a lost create or a pass that stopped before it
  // could: one this pass would create again is taken back instead.
  const adopted = await unrecordedCreates({ connectionIdentity: identity, siteId }, gatewayPolicies);
  // Policies made or taken back by this pass. One whose record failed to save is still wanted, so
  // the orphan sweep leaves them all, and the next pass takes it back.
  const fresh = new Set<string>();
  const [siteDevices, networkClientIds] = await Promise.all([siteDevicesRead, loadNetworkClientIds(client, siteId, networks)]);
  let accessPoints: Map<string, string> | null = null;
  if ("devices" in siteDevices) accessPoints = new Map(siteDevices.devices.map((device) => [device.id, device.name]));
  // Presence remains useful if UniFi cannot name the access points on this pass.
  else console.warn("UniFi access point lookup failed:", siteDevices.error);
  const mappings = mapClientsToZones({ clients, networks, zones, networkClientIds });
  const mappingByMac = new Map(
    mappings.filter((item) => item.macAddress).map((item) => [item.macAddress, item]),
  );
  const external = selectExternalZone(zones);
  if (!external) throw new MessageError(say("errors.syncNoExternalZone"));
  const scope = {
    manageAllNetworks: household.unifiManageAllNetworks,
    managedNetworkIds: household.unifiManagedNetworkIds,
  };
  return { zones, networks, clients, networkClientIds, accessPoints, mappingByMac, external, scope, onGateway, gatewayCopies, adopted, fresh };
}
