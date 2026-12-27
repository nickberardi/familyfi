import { RuleKind, RuleScope, type Household, type Prisma } from "@prisma/client";
import { asMessage, messageText, say, saveMessage } from "@/i18n/message";
import { ENGLISH } from "@/i18n/english";
import {
  CHECK_KIND,
  CHECKUP_CHECKS,
  checkupMessage,
  dismissalHolds,
  dismissedSubjects,
  gatewayDriftFindings,
  knownCheck,
  openProblemCount,
  runChecks,
  updateFindings,
  type CheckupCheck,
  type CheckupDetails,
  type CheckupDrift,
  type CheckupDriftChange,
  type CheckupResult,
  type CheckupInputs,
  type CheckupState,
  type SavedCheckupPolicy,
  type CheckupWifi,
} from "@/lib/checkup";
import { QUARANTINE_RULE_ID } from "@/lib/rules";
import { consoleHouseArea } from "@/lib/house-area";
import { prisma } from "./db";
import { recordCheckupFindings, type AppearedFinding } from "./alerts/producers";
import { ApiError } from "./http";
import { errorText, savedText } from "./message-error";
import type { GatewayDriftChange } from "./unifi/drift";
import { normalizeMac } from "./mac";
import type { UnifiClient } from "./unifi/client";
import { checkupContentFilter, checkupPolicy, listContentFilters, recordedPurposes, unrecordedContentFilters, unrecordedPolicies } from "./leftover-policies";
import { clientForHousehold, connectionIdentity, ownershipScope } from "./unifi/connection";
import { loadNetworkClientIds, loadNetworkDetails } from "./unifi/networks";
import { networkInScope, type NetworkScope } from "./unifi/scope";
import { familyfiMac } from "./familyfi-computer";
import { mapClientsToZones } from "./unifi/mapping";
import type { ClientOverview, FirewallZone, NetworkDetails } from "./unifi/types";
import type { UpdateCheck } from "@/lib/types";
import { getUpdateCheckSnapshot } from "./update-check";
import { currentHouseholdId } from "./household-context";
import { connect } from "node:net";
import { demoModeEnabled } from "./env";
import type { Words } from "@/i18n/words";

/**
 * The network checkup (`src/lib/checkup.ts` holds the checks): it reads what sync already read, plus
 * the Wi-Fi networks and the firewall policies, and stores what it found as `CheckupFinding` rows. It
 * only reads; nothing it finds changes the gateway, and only an administrator removes a leftover
 * policy it lists (`src/server/leftover-policies.ts`). Sync runs it at most once an interval, and Check now runs it at once.
 */
export const CHECKUP_INTERVAL_MS = 60 * 60_000;

/** What a sync pass already read, so the checkup does not ask the gateway again. */
export type CheckupPreload = {
  zones: FirewallZone[];
  networks: NetworkDetails[];
  clients: ClientOverview[];
  networkClientIds: Map<string, Set<string>>;
};

let running: Promise<void> | null = null;

/** Run the checkup now; a run already going is joined rather than started again. */
export function runCheckup(household: Household, client: UnifiClient = clientForHousehold(household), preload?: CheckupPreload): Promise<void> {
  running ??= checkup(household, client, preload).finally(() => {
    running = null;
  });
  return running;
}

/** After a sync pass: run the checkup when the last run is older than the interval. Never fails the pass. */
export async function checkupAfterSync(household: Household, client: UnifiClient, preload: CheckupPreload, now = new Date()): Promise<void> {
  if (household.checkupRanAt && now.getTime() - household.checkupRanAt.getTime() < CHECKUP_INTERVAL_MS) return;
  try {
    await runCheckup(household, client, preload);
  } catch (error) {
    console.warn("Network checkup failed:", error);
  }
}

async function checkup(household: Household, client: UnifiClient, preload?: CheckupPreload): Promise<void> {
  const siteId = household.unifiSiteId;
  if (!siteId) return;
  const now = new Date();
  let inputs: CheckupInputs<SavedCheckupPolicy>;
  try {
    inputs = await readInputs(household, client, siteId, preload);
  } catch (error) {
    // The findings and the time of the last run stay as they were: a failed read says nothing new
    // about the network, and the next sync pass tries again.
    const message = saveMessage(errorText(error));
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { checkupError: message } });
    return;
  }
  // Where the console's map puts the site, offered to fill the house's area in; kept as it was when
  // the console wouldn't say (best effort: the older API may not take FamilyFi's key).
  const location = await client.getSiteLocation(siteId).catch(() => null);
  const offered = location ? consoleHouseArea(location) : null;
  // The console's time zone, offered beside the household's in Settings; kept as it was when unread.
  const consoleTimezone = await client.getSiteTimezone(siteId).catch(() => null);
  const run = runChecks(inputs);
  const appeared = await prisma().$transaction(async (tx) => {
    const stored = await storedFindings(tx);
    const appeared = await upsertFindings(tx, run.findings, stored, now);
    // A finding no longer seen goes, except for a check that could not look this time. A newer
    // release is the update check's to record, not the run's. A dismissed one is kept, out of sight,
    // so its dismissal still holds if it comes back about the same thing.
    const unseen = { key: { notIn: run.findings.map((finding) => finding.key) }, check: { notIn: [...run.skipped, "update_available", "gateway_drift"] } };
    await tx.checkupFinding.deleteMany({ where: { ...unseen, dismissedAt: null } });
    // A drift note gone, dismissed or not: its subject is when it was seen, so it never comes back the same.
    await tx.checkupFinding.deleteMany({ where: { check: "gateway_drift", key: { notIn: run.findings.map((finding) => finding.key) } } });
    await tx.checkupFinding.updateMany({ where: { ...unseen, dismissedAt: { not: null }, goneAt: null }, data: { goneAt: now } });
    await tx.household.update({
      where: { id: currentHouseholdId() },
      // The Wi-Fi names phones match to tell which house they are at; kept as they were when UniFi would not list them.
      data: {
        checkupRanAt: now,
        checkupError: null,
        checkupSkipped: run.skipped,
        ...(inputs.wifis ? { wifiNames: wifiNames(inputs.wifis) } : {}),
        // The address ranges phones match to tell which house they are at.
        ...(inputs.subnets ? { networkSubnets: inputs.subnets } : {}),
        // Only for the console they were read from: a connection changed meanwhile has forgotten the old ones.
        ...((offered || consoleTimezone) && connectionIdentity(await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() } })) === connectionIdentity(household)
          ? {
              ...(offered ? { consoleLatitude: offered.latitude, consoleLongitude: offered.longitude, consoleRadiusMeters: offered.radiusMeters } : {}),
              ...(consoleTimezone ? { consoleTimezone } : {}),
            }
          : {}),
      },
    });
    return appeared;
  });
  // A household's first checkup finds everything at once: its problems are not news.
  await recordCheckupFindings(appeared, { firstRun: !household.checkupRanAt, now });
}

/** The names of the Wi-Fi networks the house broadcasts, each once, in order. */
export function wifiNames(wifis: { name: string; enabled: boolean }[]): string[] {
  return [...new Set(wifis.filter((wifi) => wifi.enabled && wifi.name.trim() !== "").map((wifi) => wifi.name))].sort();
}

/**
 * The IPv4 address ranges of the house's networks, each as its network address and prefix
 * ("192.168.1.0/24"), the way a phone reports the Wi-Fi it is on; each once, in order.
 */
export function networkSubnets(networks: Pick<NetworkDetails, "enabled" | "ipv4Configuration">[]): string[] {
  const subnets = networks.flatMap((network) => {
    const v4 = network.ipv4Configuration;
    if (!network.enabled || !v4) return [];
    return [`${v4.hostIpAddress}/${v4.prefixLength}`, ...(v4.additionalHostIpSubnets ?? [])];
  });
  return [...new Set(subnets.map(cidrNetwork).filter((subnet): subnet is string => subnet !== null))].sort();
}

function cidrNetwork(subnet: string): string | null {
  const [address, bits] = subnet.split("/");
  const parts = (address ?? "").split(".").map(Number);
  const prefix = Number(bits);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) return null;
  const ip = parts.reduce((value, part) => value * 256 + part, 0);
  const size = 2 ** (32 - prefix);
  const base = Math.floor(ip / size) * size;
  return `${[24, 16, 8, 0].map((shift) => Math.floor(base / 2 ** shift) % 256).join(".")}/${prefix}`;
}

async function readInputs(household: Household, client: UnifiClient, siteId: string, preload?: CheckupPreload): Promise<CheckupInputs<SavedCheckupPolicy>> {
  const networks = preload?.networks ?? (await loadNetworkDetails(client, siteId));
  const [zones, clients, networkClientIds] = preload
    ? [preload.zones, preload.clients, preload.networkClientIds]
    : await Promise.all([client.listZones(siteId), client.listClients(siteId), loadNetworkClientIds(client, siteId, networks)]);
  const scope = { manageAllNetworks: household.unifiManageAllNetworks, managedNetworkIds: household.unifiManagedNetworkIds };
  // Which network each client is on, the way sync decides it.
  const onNetwork = new Map<string, number>();
  for (const mapping of mapClientsToZones({ clients, networks, zones, networkClientIds })) {
    if (mapping.networkId) onNetwork.set(mapping.networkId, (onNetwork.get(mapping.networkId) ?? 0) + 1);
  }
  const devices = await prisma().device.findMany({ include: { group: { select: { kind: true } } } });
  const fallbackNetwork = networks.find((network) => network.default)?.id ?? null;
  return {
    devices: devices.map((device) => ({
      mac: normalizeMac(device.mac),
      hostname: device.hostname,
      name: device.name,
      manufacturer: device.manufacturer,
      connectionType: device.connectionType,
      networkId: device.networkId,
      groupKind: device.assignment === "assigned" && device.group ? device.group.kind : null,
    })),
    networks: networks.map((network) => ({
      id: network.id,
      name: network.name,
      managed: networkInScope(scope, network.id),
      mdnsForwardingEnabled: network.mdnsForwardingEnabled ?? null,
      dnsServers: network.ipv4Configuration?.dhcpConfiguration?.dnsServerIpAddressesOverride ?? [],
      clientCount: onNetwork.get(network.id) ?? 0,
    })),
    wifis: await readWifis(client, siteId, fallbackNetwork),
    // Kept as they were while a network's own details could not be read, so a passing gateway error
    // never drops a range.
    subnets: networks.some((network) => network.enabled && network.detailsUnread) ? undefined : networkSubnets(networks),
    unrecordedPolicies: await readUnrecordedPolicies(household, client, siteId, zones),
    drift: await readDrift(),
    updateTag: process.env.FAMILYFI_UPDATE_TAG,
    ...(await readFamilyfiCoverage(devices, scope)),
    mePhones: await readMePhones(),
    homePort: await readHomePort(),
  };
}

/**
 * Whether the home port takes a connection at the home route's host, tried from FamilyFi itself. An
 * install that took updates from FamilyFi keeps the Compose file it started with, which may not
 * publish the port: Docker then refuses it on the host, as it does a phone's. Only a refusal counts as
 * closed; a timeout or a name FamilyFi can't look up says nothing.
 */
async function readHomePort(timeoutMs = 3000): Promise<CheckupInputs["homePort"]> {
  // Home Assistant publishes the app's ports itself, from its own settings, not a Compose file.
  if (demoModeEnabled() || process.env.FAMILYFI_HOME_ASSISTANT_APP === "1") return null;
  const { homeRoute } = await import("./tunnel/home-route");
  const route = await homeRoute();
  if (!route?.enabled) return null;
  let url: URL;
  try {
    url = new URL(route.url);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || 443);
  const open = await new Promise<boolean | null>((resolve) => {
    const socket = connect({ host, port, timeout: timeoutMs });
    const done = (value: boolean | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(null));
    socket.once("error", (error: NodeJS.ErrnoException) => done(error.code === "ECONNREFUSED" ? false : null)); // not shown: a code or name to match
  });
  return open === null ? null : { address: `${url.hostname}:${port}`, open };
}

/** FamilyFi Me on each child's phone, the family member it is for, and the device on the network it runs on. */
async function readMePhones(): Promise<NonNullable<CheckupInputs["mePhones"]>> {
  const phones = await prisma().pairedDevice.findMany({
    where: { clientType: "me", revokedAt: null, group: { isNot: null } },
    select: { id: true, displayName: true, networkMac: true, group: { select: { id: true, name: true } } },
  });
  const macs = phones.flatMap((phone) => (phone.networkMac ? [phone.networkMac] : []));
  const devices = macs.length
    ? await prisma().device.findMany({ where: { mac: { in: macs } }, select: { mac: true, hostname: true, connectionType: true, group: { select: { id: true, name: true } } } })
    : [];
  const byMac = new Map(devices.map((device) => [device.mac, device]));
  return phones.flatMap((phone) => {
    if (!phone.group) return [];
    const device = phone.networkMac ? byMac.get(phone.networkMac) : undefined;
    return [
      {
        id: phone.id,
        name: phone.displayName,
        person: phone.group,
        device: device
          ? { mac: device.mac, name: device.hostname?.trim() || device.mac, group: device.group, wired: device.connectionType === "wired" }
          : null,
      },
    ];
  });
}

/** The computer FamilyFi runs on and the rules on whole networks, which are the only rules that can reach it. */
async function readFamilyfiCoverage(
  devices: { mac: string; hostname: string | null; networkId: string | null }[],
  scope: NetworkScope,
): Promise<Pick<CheckupInputs, "familyfiComputer" | "networkRules">> {
  // Read now: the sync pass this checkup follows may have just found it.
  const mac = await familyfiMac();
  const computer = mac ? devices.find((device) => device.mac === mac) : undefined;
  if (!computer?.networkId) return { familyfiComputer: null, networkRules: [] };
  // A rule on a whole network never blocks all internet (sync gives it no policy), so only the rest count.
  const rules = await prisma().rule.findMany({
    where: { scope: RuleScope.network, enabled: true, kind: { not: RuleKind.internet } },
    select: { id: true, name: true, networkIds: true },
  });
  return {
    familyfiComputer: { mac: computer.mac, name: computer.hostname?.trim() || computer.mac, networkId: computer.networkId },
    networkRules: rules.map((rule) => ({ id: rule.id, name: rule.name, networkIds: rule.networkIds.filter((id) => networkInScope(scope, id)) })),
  };
}

/** How long a changed-in-UniFi note stays after sync last found the change. */
export const DRIFT_NOTE_MS = 7 * 24 * 60 * 60_000;

/** FamilyFi's policies someone changed in the UniFi console lately, as sync recorded them. */
async function readDrift(now = new Date()): Promise<CheckupDrift[]> {
  const where = { driftSeenAt: { gte: new Date(now.getTime() - DRIFT_NOTE_MS) } };
  const [appPolicies, rulePolicies] = await Promise.all([
    // Quarantine's policies are the only ones FamilyFi plans as app policies.
    prisma().appPolicy.findMany({ where: { ...where, ownerScope: "quarantine" }, select: { gatewayDrift: true, driftSeenAt: true, lastError: true } }),
    prisma().rulePolicy.findMany({
      where,
      select: { gatewayDrift: true, driftSeenAt: true, lastError: true, rule: { select: { id: true, name: true, systemGroup: { select: { id: true, name: true, kind: true } } } } },
    }),
  ]);
  // A filter rule's policies are the filter plugin's, which records what changed on its own rows.
  const { householdFilterObjects } = await import("./policy-coverage");
  const since = now.getTime() - DRIFT_NOTE_MS;
  const objects = (await householdFilterObjects()).filter((object) => object.driftSeenAt !== null && new Date(object.driftSeenAt).getTime() >= since);
  const objectRules = new Map(
    (await prisma().rule.findMany({ where: { id: { in: objects.map((object) => object.ruleId) } }, select: { id: true, name: true } })).map((rule) => [rule.id, rule]),
  );
  if (!appPolicies.length && !rulePolicies.length && !objects.length) return [];
  const names = new Map((await prisma().device.findMany({ select: { mac: true, hostname: true, name: true } })).map((device) => [normalizeMac(device.mac), device.name?.trim() || device.hostname?.trim() || device.mac]));
  const named = (macs: string[]) => macs.map((mac) => names.get(normalizeMac(mac)) ?? mac).sort((a, b) => a.localeCompare(b));
  const drift = (row: { gatewayDrift: Prisma.JsonValue; driftSeenAt: Date | null; lastError: string | null }) => ({
    changes: (row.gatewayDrift as GatewayDriftChange[]).map((change): CheckupDriftChange =>
      change.field === "devices" ? { field: "devices", familyfi: named(change.familyfi), gateway: named(change.gateway) } : change,
    ),
    seenAt: row.driftSeenAt!.toISOString(),
    putBack: row.lastError === null,
  });
  return [
    ...appPolicies.map((row) => ({ rule: { id: QUARANTINE_RULE_ID, name: "Quarantine" }, ...drift(row) })), // not shown: clients name a built-in rule by its id
    ...rulePolicies.map((row) => ({
      rule: { id: row.rule.id, name: row.rule.name },
      ...(row.rule.systemGroup ? { group: row.rule.systemGroup } : {}),
      ...drift(row),
    })),
    ...objects.flatMap((object) => {
      const rule = objectRules.get(object.ruleId);
      return rule ? [{ rule, ...drift({ gatewayDrift: object.drift as Prisma.JsonValue, driftSeenAt: new Date(object.driftSeenAt!), lastError: object.error }) }] : [];
    }),
  ];
}

/**
 * After a sync pass, between full checkups: the changed-in-UniFi notes as the pass left them, so one
 * shows, or says FamilyFi put it back, without waiting for the next checkup. Never fails the pass.
 */
export async function recordDriftFindings(now = new Date()): Promise<void> {
  try {
    const findings = gatewayDriftFindings(await readDrift(now));
    const appeared = await prisma().$transaction(async (tx) => {
      const stored = await storedFindings(tx, { check: "gateway_drift" });
      const appeared = await upsertFindings(tx, findings, stored, now);
      // Gone, dismissed or not: a drift note's subject is when it was seen, so one coming back is always new.
      await tx.checkupFinding.deleteMany({ where: { check: "gateway_drift", key: { notIn: findings.map((finding) => finding.key) } } });
      return appeared;
    });
    await recordCheckupFindings(appeared, { now });
  } catch (error) {
    console.warn("Changed-in-UniFi notes could not be recorded:", error);
  }
}

/**
 * A newer FamilyFi release as a Checkup problem, as the update check last answered: GitHub is asked
 * hourly, apart from the checkup, so Checkup and its badge bring the row up to date when they are read.
 * Writes only when the answer changed. A check that could not answer leaves the row as it was,
 * unless FamilyFi has since been updated: a row recorded on another release is gone. Never inside
 * the Home Assistant app, whose updates Home Assistant offers.
 */
export async function recordUpdateFinding(update: UpdateCheck = getUpdateCheckSnapshot(), now = new Date()): Promise<void> {
  // Inside the Home Assistant app, Home Assistant offers each release once the app's own version
  // moves, which is after GitHub has it: a problem here would name an update nobody can install yet.
  const findings = process.env.FAMILYFI_HOME_ASSISTANT_APP === "1" ? [] : updateFindings(update);
  const stored = await prisma().checkupFinding.findUnique({ where: { key: "update_available" }, select: { ...STORED_SELECT, details: true } });
  if (!findings) {
    if (stored && (stored.details as CheckupDetails).currentVersion !== update.currentVersion) {
      await prisma().checkupFinding.deleteMany({ where: { key: "update_available" } });
    }
    return;
  }
  const [finding] = findings;
  if (!finding) {
    if (stored) await prisma().checkupFinding.deleteMany({ where: { key: "update_available" } });
    return;
  }
  // Field by field: jsonb does not keep the order of keys.
  if (stored && stored.subject === finding.subject && (stored.details as CheckupDetails).currentVersion === finding.details.currentVersion) return;
  const appeared = await prisma().$transaction((tx) => upsertFinding(tx, finding, new Map(stored ? [[finding.key, stored]] : []), now));
  if (appeared) await recordCheckupFindings([appeared], { now });
}

const STORED_SELECT = { key: true, check: true, subject: true, dismissedAt: true, dismissedSubject: true, goneAt: true } as const;
type StoredFinding = Pick<FindingRow, "key" | "check" | "subject" | "dismissedAt" | "dismissedSubject" | "goneAt">;

/** The findings on record, by key, as `upsertFinding` compares them. */
async function storedFindings(tx: Prisma.TransactionClient, where: Prisma.CheckupFindingWhereInput = {}): Promise<Map<string, StoredFinding>> {
  return new Map((await tx.checkupFinding.findMany({ where, select: STORED_SELECT })).map((row) => [row.key, row]));
}

/**
 * Writes one finding. Returns it as an alert would tell it when it is new (or back after a checkup
 * did not find it), or now about something else than when last seen, else null; never while it is
 * dismissed. A dismissal is kept: it holds whenever the finding is about what was dismissed.
 */
async function upsertFinding(tx: Prisma.TransactionClient, finding: CheckupResult<SavedCheckupPolicy>, stored: Map<string, StoredFinding>, now: Date): Promise<AppearedFinding | null> {
  const details = finding.details as Prisma.InputJsonValue;
  const row = stored.get(finding.key);
  const isNew = !row || row.goneAt !== null;
  const changed = !isNew && row.subject !== finding.subject;
  await tx.checkupFinding.upsert({
    where: { key: finding.key },
    create: { key: finding.key, check: finding.check, details, subject: finding.subject, firstSeenAt: now, lastSeenAt: now },
    update: { details, subject: finding.subject, lastSeenAt: now, goneAt: null, ...(row?.goneAt ? { firstSeenAt: now } : {}) },
  });
  if (!(changed || isNew) || dismissed({ check: finding.check, subject: finding.subject, dismissedAt: row?.dismissedAt ?? null, dismissedSubject: row?.dismissedSubject ?? null })) return null;
  return { check: finding.check, problem: CHECK_KIND[finding.check] === "problem", isNew, details: finding.details };
}

/** The findings `upsertFinding` says appeared. */
async function upsertFindings(tx: Prisma.TransactionClient, findings: CheckupResult<SavedCheckupPolicy>[], stored: Map<string, StoredFinding>, now: Date): Promise<AppearedFinding[]> {
  const appeared: AppearedFinding[] = [];
  for (const finding of findings) {
    const row = await upsertFinding(tx, finding, stored, now);
    if (row) appeared.push(row);
  }
  return appeared;
}

/**
 * The gateway's policies no FamilyFi record claims, read now rather than from the sync pass, whose
 * list is from before it created and removed its own. Null when UniFi would not list them.
 */
async function readUnrecordedPolicies(household: Household, client: UnifiClient, siteId: string, zones: FirewallZone[]): Promise<SavedCheckupPolicy[] | null> {
  try {
    const scope = { connectionIdentity: ownershipScope(household).connectionIdentity, siteId };
    const [policies, filters] = await Promise.all([client.listPolicies(siteId), listContentFilters(client, siteId)]);
    const purposes = await recordedPurposes(scope, policies, filters);
    return [
      ...(await unrecordedPolicies(scope, policies)).map((policy) => checkupPolicy(policy, zones, purposes.get(policy.name))),
      ...(await unrecordedContentFilters(scope, filters)).map((filter) => checkupContentFilter(filter, purposes.get(filter.name))),
    ];
  } catch (error) {
    console.warn("Firewall policies could not be read for the checkup:", error);
    return null;
  }
}

/** The Wi-Fi networks with their details, or null when UniFi would not list them (an older console). */
async function readWifis(client: UnifiClient, siteId: string, defaultNetworkId: string | null): Promise<CheckupWifi[] | null> {
  try {
    const listed = await client.listWifiBroadcasts(siteId);
    const wifis: CheckupWifi[] = [];
    for (const overview of listed) {
      const wifi = await client.getWifiBroadcast(siteId, overview.id);
      const network = wifi.network ?? overview.network;
      wifis.push({
        id: wifi.id,
        name: wifi.name,
        enabled: wifi.enabled,
        networkId: network?.type === "SPECIFIC" && "networkId" in network ? (network.networkId ?? null) : defaultNetworkId, // not shown: a code or name to match
        frequenciesGHz: wifi.broadcastingFrequenciesGHz ?? null,
        security: wifi.securityConfiguration?.type ?? "",
        multicastToUnicastConversionEnabled: wifi.multicastToUnicastConversionEnabled === true,
        clientIsolationEnabled: wifi.clientIsolationEnabled === true,
      });
    }
    return wifis;
  } catch (error) {
    console.warn("Wi-Fi networks could not be read for the checkup:", error);
    return null;
  }
}

type FindingRow = {
  key: string;
  check: string;
  details: Prisma.JsonValue;
  subject: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  dismissedAt: Date | null;
  dismissedSubject: string | null;
  goneAt: Date | null;
};

/** A dismissal holds while the finding is about what was dismissed, however often it changed between. */
const dismissed = (row: Pick<FindingRow, "check" | "dismissedAt" | "dismissedSubject" | "subject">) =>
  row.dismissedAt !== null && row.dismissedSubject !== null && dismissalHolds(row.check, row.dismissedSubject, row.subject);

/**
 * A finding's details in the reader's language. Only an object is FamilyFi's own words: text is a name
 * the family typed, or what an earlier version saved. A message this version doesn't know is left out.
 */
function readDetails(saved: Prisma.JsonValue, words: Words): CheckupDetails {
  const { policies, ...details } = saved as CheckupDetails<SavedCheckupPolicy>;
  if (!policies) return details;
  return {
    ...details,
    policies: policies.map((policy) => {
      const { copyOf, ...rest } = policy;
      const name = typeof copyOf === "string" ? copyOf : asMessage(copyOf);
      return name ? { ...policy, copyOf: messageText(name, words) } : rest;
    }),
  };
}

/** The checkup as `GET /checkup` returns it. */
export async function checkupState(words: Words, update: UpdateCheck = getUpdateCheckSnapshot()): Promise<CheckupState> {
  await recordUpdateFinding(update);
  const [household, rows] = await Promise.all([
    prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } }),
    prisma().checkupFinding.findMany({ where: { goneAt: null }, orderBy: { key: "asc" } }),
  ]);
  const findings = rows
    .filter((row) => knownCheck(row.check))
    .map((row) => ({ ...row, details: readDetails(row.details, words) }))
    .map((row) => ({
      id: row.key,
      check: row.check as CheckupCheck,
      kind: CHECK_KIND[row.check as CheckupCheck],
      details: row.details,
      message: checkupMessage({ check: row.check as CheckupCheck, details: row.details }, words),
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      dismissed: dismissed(row),
    }))
    // Problems first, in the order the checks are listed.
    .sort((a, b) => Number(a.kind === "note") - Number(b.kind === "note") || CHECKUP_CHECKS.indexOf(a.check) - CHECKUP_CHECKS.indexOf(b.check) || a.id.localeCompare(b.id));
  const found = new Set(findings.map((finding) => finding.check));
  // A run that could not read the network passed nothing. FamilyFi is up to date only when the update check says so.
  const upToDate = updateFindings(update)?.length === 0;
  const ran = household.checkupRanAt && !household.checkupError;
  const passed = CHECKUP_CHECKS.filter((check) =>
    check === "update_available" ? upToDate && !found.has(check) : ran && !found.has(check) && !household.checkupSkipped.includes(check),
  );
  return { ranAt: household.checkupRanAt?.toISOString() ?? null, error: savedText(household.checkupError, words), findings, passed };
}

/** The open problems, for the nav badge on `GET /sync`. */
export async function checkupProblemCount(update: UpdateCheck = getUpdateCheckSnapshot()): Promise<number> {
  await recordUpdateFinding(update);
  const rows = await prisma().checkupFinding.findMany({ where: { goneAt: null }, select: { check: true, subject: true, dismissedAt: true, dismissedSubject: true } });
  return openProblemCount(rows.filter((row) => knownCheck(row.check)).map((row) => ({ kind: CHECK_KIND[row.check as CheckupCheck], dismissed: dismissed(row) })));
}

/** Dismiss a finding, or show it again. Returns false when there is no such finding. */
export async function setFindingDismissed(key: string, value: boolean): Promise<boolean> {
  const row = await prisma().checkupFinding.findUnique({ where: { key } });
  if (!row || row.goneAt) return false;
  await prisma().checkupFinding.update({
    where: { key },
    data: value
      ? { dismissedAt: new Date(), dismissedSubject: dismissedSubjects(row.check, row.dismissedAt ? row.dismissedSubject : null, row.subject) }
      : { dismissedAt: null, dismissedSubject: null },
  });
  return true;
}

/** Dismiss a finding ("Dismiss", or "This is intended" for a note), or show it again, and answer with the checkup as it now stands. */
export async function dismissFinding(id: string, dismissed: boolean, words: Words) {
  if (!(await setFindingDismissed(id, dismissed))) throw new ApiError(404, "not_found", say("errors.checkupFindingNotFound"));
  return checkupState(words);
}
