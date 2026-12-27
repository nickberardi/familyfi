import {
  AccountKind,
  AssignmentState,
  AssistantMode,
  ConnectionTransport,
  ConnectionTrustMode,
  EdgeAuth,
  FamilyRole,
  GroupKind,
  RouteKind,
  RuleKind,
  RuleMode,
  RuleScope,
  UpstreamSource,
  type Prisma,
  AppleScreenTimeProfileMode,
  AppleScreenTimeWebFilter,
} from "@prisma/client";
import { z } from "zod";
import { readMessage, saveMessage, say, type Message } from "@/i18n/message";
import { RECOVERY_USERNAME } from "@/lib/constants";
import { isCountryCode } from "@/lib/countries";
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, QUARANTINE_RULE_ID } from "@/lib/rules";
import { MAX_PROFILE_WEBSITES } from "@/lib/screen-time-profiles";
import type { ImportSummary } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";
import { ArchiveError, readArchive, writeArchive } from "./archive";
import { assistantAddress, assistantData, assistantTeam, ownRouteHosts, type AssistantInput } from "./assistant-access";
import { AUD_TAG, assistantOrigin, cloudflareAccessTeamDomain } from "./edge-auth";
import { assertEndpoint, endAssistantLinks, ensureConnectionIdentity, removeAccountDevices, revokeDevice } from "./connection";
import { dumpDatabase } from "./database-dump";
import { blockButtonCandidate } from "./groups";
import { deleteRulesFilterValues, ruleFilterValues, saveRuleFilterValues } from "./plugin-values";
import { activeFilterPluginName, filterPluginName, FILTER_PLUGINS, FilterSwitchCollision, lockedFilterPluginName, switchFilterPlugin } from "./plugins/filter/active";
import { withReconcileLock } from "./reconciliation";
import { assertManagedNetworkIds, blockButtonValues, ensureCountriesRule, normalizeCountries, normalizeNetworkIds, RuleInputError, validateRuleShape } from "./rules";
import { normalizeResolverUrl, ResolverConfigError } from "./upstream/resolver-settings";
import { customSlugFor } from "./upstream-seed";
import { categoryBlocksWebsites, domainBlock } from "./upstream-categories";
import { prisma } from "./db";
import { lockedPairedDevices, restoreLockedPairedDevices } from "./paired-network";
import { enqueueChange } from "./changes";
import { ApiError } from "./http";
import { rescheduleAutoUpdate } from "./updater";
import { lookupPublisher } from "./lookup";
import { rescheduleUpstreamProbe } from "./upstream/schedule";
import { NO_EVIDENCE } from "./tunnel/route-check";
import { compareSemver, parseSemver } from "./update-check";
import { parseWeeklyCron, weeklyCron } from "./weekly-schedule";
import { currentHouseholdId } from "./household-context";
import { HouseAreaSchema, houseArea } from "@/lib/house-area";
import { MessageError, errorText } from "./message-error";

/**
 * A household export: the configuration an administrator built (groups, rules and their windows,
 * device assignments, administrator accounts, DNS categories, routes and settings) as JSON that import
 * applies, beside a `pg_dump` for an exact restore from the command line. Nothing secret is in the JSON:
 * no UniFi key, tunnel credential or Access token, no sessions, pairings or paired devices, no
 * history, and no record of the gateway's policies, which reconciliation rebuilds. Phone alerts are
 * left out too: the relay switch is chosen per deployment, the relay's install secret belongs to
 * this server, and push registrations to paired devices, which are not exported. Import keeps a
 * secret this install already holds, so it asks only for the ones it lacks.
 */
export const EXPORT_FORMAT = "familyfi-export";
export const EXPORT_FORMAT_VERSION = 1;
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024;
/** Tar headers and padding for the three files, beyond their contents. */
const ARCHIVE_OVERHEAD_BYTES = 64 * 1024;
const FILES = ["manifest.json", "config.json", "database.dump"] as const;

const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Days = z.array(z.number().int().min(0).max(6)).max(7);
const Id = z.string().min(1).max(100);
const PickCount = z.number().int().min(0);
/** An Apple Screen Time pick's value and its three counts, as the tables hold them. */
const ScreenTimePick = { selection: z.string(), appCount: PickCount, categoryCount: PickCount, websiteCount: PickCount };

const Manifest = z.object({
  format: z.literal(EXPORT_FORMAT),
  formatVersion: z.number().int().positive(),
  appVersion: z.string(),
  createdAt: z.iso.datetime(),
  instanceId: z.string().nullable(),
  gateway: z.object({ consoleId: z.string().nullable(), siteId: z.string().nullable() }),
  databaseDump: z.object({ included: z.boolean(), reason: z.string().nullable() }),
});
type Manifest = z.infer<typeof Manifest>;

const Config = z
  .object({
    household: z.object({
      timezone: z.string().min(1),
      displayName: z.string().trim().min(1).max(80),
      quarantineEnforced: z.boolean(),
      /** The content filtering service; exports before the choice leave it out, and the household keeps its own. */
      contentFilterPlugin: z.enum(FILTER_PLUGINS).optional(),
      /** Asking for more time; absent in exports made before it. */
      asks: z
        .object({
          timeoutMinutes: z.number().int().min(5).max(1440),
          waitMinutes: z.number().int().min(0).max(1440),
          // Exports before the heads-up setting leave it out; the household keeps its own.
          aheadMinutes: z.number().int().min(0).max(30).optional(),
        })
        .optional(),
      /** The house's area; absent in exports made before it, which leave the household's own. */
      area: HouseAreaSchema.nullable().optional(),
      unifi: z.object({
        mode: z.string().nullable(),
        baseUrl: z.string().nullable(),
        consoleId: z.string().nullable(),
        siteId: z.string().nullable(),
        tlsInsecure: z.boolean(),
        manageAllNetworks: z.boolean(),
        managedNetworkIds: z.array(z.string()),
      }),
      resolver: z.object({
        dohUrl: z.string().nullable(),
        probeEnabled: z.boolean(),
        probeTime: Hhmm,
        probeDays: Days,
        probeTimeoutMs: z.number().int().positive(),
      }),
      autoUpdate: z.object({ enabled: z.boolean(), days: Days, time: Hhmm }),
      /**
       * Remote access for AI assistants (Pair Agent). Exports before it leave it out, and may name an
       * assistant address on a route instead (below), which comes in as Cloudflare Access.
       */
      assistant: z
        .object({
          mode: z.enum(AssistantMode),
          url: z.string().nullable(),
          teamDomain: z.string().nullable(),
          aud: z.string().nullable(),
        })
        .optional(),
      /** The built-in Lock DNS rule: its switch, what it applies to and its Private Relay switch. An export from before it comes in off. */
      lockDns: z
        .object({
          enabled: z.boolean(),
          scope: z.enum(RuleScope).default(RuleScope.group),
          groupIds: z.array(Id),
          networkIds: z.array(z.string()).default([]),
          blockPrivateRelay: z.boolean().default(false),
        })
        .default({ enabled: false, scope: RuleScope.group, groupIds: [], networkIds: [], blockPrivateRelay: false }),
    }),
    groups: z.array(
      z.object({
        id: Id,
        kind: z.enum(GroupKind),
        name: z.string().min(1),
        monogram: z.string().nullable(),
        familyRole: z.enum(FamilyRole).nullable(),
        dohOverrideUrl: z.string().nullable(),
        /** Older exports have no Block button default: all internet. */
        blockButtonRuleId: Id.nullable().default(null),
        /** Older exports share no Things with children. */
        kidsCanAsk: z.boolean().default(false),
        /** A child's Apple Screen Time profiles and always-allowed apps; absent in exports made before them. */
        screenTime: z
          .object({
            profiles: z.array(
              z
                .object({
                  name: z.string().min(1),
                  mode: z.enum(AppleScreenTimeProfileMode),
                  ...ScreenTimePick,
                  selection: z.string().nullable(),
                  ruleIds: z.array(Id),
                  /** Older exports have no settings: all off. */
                  denyAppInstallation: z.boolean().default(false),
                  denyMultiplayerGaming: z.boolean().default(false),
                  denyAddingFriends: z.boolean().default(false),
                  denySiri: z.boolean().default(false),
                  webFilter: z.enum(AppleScreenTimeWebFilter).default(AppleScreenTimeWebFilter.off),
                  webDomains: z.array(z.string().min(1)).max(MAX_PROFILE_WEBSITES).default([]),
                })
                // The websites are there exactly while the filter is `only`, as every write keeps them.
                .refine((profile) => (profile.webFilter === AppleScreenTimeWebFilter.only) === (profile.webDomains.length > 0)),
            ),
            alwaysAllowed: z.object(ScreenTimePick).nullable(),
          })
          .optional(),
      }),
    ),
    accounts: z.array(
      z.object({
        username: z.string().regex(/^[a-z0-9._-]{2,}$/),
        displayName: z.string().min(1),
        passwordHash: z.string().nullable(),
        isAdmin: z.boolean(),
        groupId: Id.nullable(),
      }),
    ),
    devices: z.array(
      z.object({
        mac: z.string().regex(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/),
        hostname: z.string().nullable(),
        /** The name given in FamilyFi; left out when none, and by older exports. */
        name: z.string().min(1).max(64).optional(),
        groupId: Id.nullable(),
        assignment: z.enum(AssignmentState),
      }),
    ),
    rules: z.array(
      z.object({
        id: Id,
        name: z.string().min(1),
        useGeneratedName: z.boolean(),
        // An export from before 3.0 has a rule that blocks one kind of thing as that kind, with its `targetIds` or `domains`.
        kind: z.enum(["internet", "category", "app", "domain", "filter"]),
        scope: z.enum(RuleScope),
        networkIds: z.array(z.string()),
        targetIds: z.array(z.number().int()).default([]),
        domains: z.array(z.string()).default([]),
        // Only the built-in Block countries rule has countries; exports before it have none.
        countries: z.array(z.string()).default([]),
        enabled: z.boolean(),
        mode: z.enum(RuleMode),
        groupIds: z.array(Id),
        windows: z.array(
          z.object({ id: Id, position: z.number().int(), name: z.string(), days: Days, start: Hhmm, end: Hhmm }),
        ),
        // A filter rule's selections; exports before filter rules have none.
        filterValues: z
          .record(z.string().min(1).max(64), z.union([z.boolean(), z.array(z.string().min(1).max(253)).max(500)]))
          .refine((values) => Object.keys(values).length <= 200, saveMessage(say("errors.ruleTooManyFilterValues")))
          .default({}),
      }),
    ),
    categories: z.array(
      z.object({
        slug: z.string().min(1),
        label: z.string().min(1),
        monogram: z.string(),
        source: z.enum(UpstreamSource),
        enabled: z.boolean(),
        domains: z.array(
          z.object({
            domain: z.string().min(1),
            source: z.enum(UpstreamSource),
            removed: z.boolean(),
            /** Its Block switch, on a category a rule can block; absent from exports made before the switch. */
            blocked: z.boolean().optional(),
          }),
        ),
      }),
    ),
    endpoints: z.array(
      z.object({
        url: z.string().url(),
        kind: z.enum(RouteKind),
        transport: z.enum(ConnectionTransport),
        trustMode: z.enum(ConnectionTrustMode),
        spkiSha256: z.string().nullable(),
        priority: z.number().int(),
        enabled: z.boolean(),
        edgeAuth: z.enum(EdgeAuth),
        // Where assistants reached the MCP address through Cloudflare Access, in exports from API 2.2.0
        // before Pair Agent set it for the household (`household.assistant`); never written now.
        assistant: z.object({ url: z.string().url(), teamDomain: z.string().min(1), aud: z.string().min(1) }).nullable().optional(),
      }),
    ),
  })
  .superRefine((config, context) => {
    // Zod's issues hold text, so a message goes in as it is saved, and `parseJson` reads it back.
    const issue = (message: Message) => context.addIssue({ code: "custom", message: saveMessage(message) });
    const unique = (repeated: Message, values: string[]) => {
      if (new Set(values).size !== values.length) issue(repeated);
    };
    unique(say("errors.importSameGroups"), config.groups.map((group) => group.id));
    unique(say("errors.importSameAccounts"), config.accounts.map((account) => account.username));
    unique(say("errors.importSameDevices"), config.devices.map((device) => device.mac));
    unique(say("errors.importSameRules"), config.rules.map((rule) => rule.id));
    unique(say("errors.importSameWindows"), config.rules.flatMap((rule) => rule.windows.map((window) => window.id)));
    unique(say("errors.importSameCategories"), config.categories.map((category) => category.slug));
    unique(say("errors.importSameRoutes"), config.endpoints.map((endpoint) => endpoint.url));
    const groups = new Set(config.groups.map((group) => group.id));
    const known = (id: string | null) => id === null || groups.has(id);
    if (!config.accounts.every((account) => known(account.groupId))) issue(say("errors.importAccountGroup"));
    if (!config.devices.every((device) => known(device.groupId))) issue(say("errors.importDeviceGroup"));
    if (!config.rules.every((rule) => rule.groupIds.every((id) => groups.has(id)))) issue(say("errors.importRuleGroup"));
    if (config.rules.some((rule) => rule.id === QUARANTINE_RULE_ID)) issue(say("errors.importQuarantineRule"));
    if (config.rules.some((rule) => rule.id === LOCK_DNS_RULE_ID)) issue(say("errors.importLockDnsRule"));
    if (!config.household.lockDns.groupIds.every((id) => groups.has(id))) issue(say("errors.importLockDnsGroup"));
    if (config.rules.some((rule) => rule.countries.length > 0 && rule.id !== COUNTRIES_RULE_ID)) issue(say("errors.importCountriesRule"));
    if (config.rules.some((rule) => !rule.countries.every(isCountryCode))) issue(say("errors.importCountryUnknown"));
    if (config.accounts.some((account) => account.username === RECOVERY_USERNAME)) issue(say("errors.importRecoveryAccount"));
    if (config.endpoints.some((endpoint) => endpoint.edgeAuth === EdgeAuth.serviceToken && (endpoint.kind !== RouteKind.own || endpoint.transport !== ConnectionTransport.cloudflare))) {
      issue(say("errors.importAccessRoute"));
    }
    const assistant = importedAssistant(config);
    if (assistant) {
      try {
        assistantData(assistant, NO_ASSISTANT, ownHosts(config));
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        issue(say("errors.importAssistantInvalid", { reason: error.text }));
      }
    }
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: config.household.timezone });
    } catch {
      issue(say("errors.importTimezone"));
    }
  });
type StoredRule = z.infer<typeof Config>["rules"][number];
/** The configuration as this version holds it: `currentRule` has read an older export's rules. */
export type HouseholdConfig = Omit<z.infer<typeof Config>, "rules"> & { rules: (Omit<StoredRule, "kind" | "targetIds" | "domains"> & { kind: RuleKind })[] };

export class HouseholdImportError extends MessageError {
  constructor(
    readonly code: "invalid_export" | "export_too_new",
    text: Message | string,
  ) {
    super(text);
    this.name = "HouseholdImportError";
  }
}

/**
 * Export and import are for an administrator's browser on Settings, never a paired device: an export
 * carries every administrator's password hash, and an import replaces the household, so neither goes
 * to a phone or through the remote access tunnel.
 */
export function browserOnly(session: { deviceId?: string | null }): void {
  if (session.deviceId) throw new ApiError(403, "browser_session_required", say("errors.exportInBrowser"));
}

/** The household's configuration as export writes it. */
export async function householdConfig(): Promise<HouseholdConfig> {
  const db = prisma();
  const [household, groups, accounts, devices, rules, categories, endpoints, lockDns] = await Promise.all([
    db.household.findUniqueOrThrow({ where: { id: currentHouseholdId() } }),
    db.group.findMany({
      orderBy: { createdAt: "asc" },
      include: { appleScreenTimeProfiles: { include: { rules: { orderBy: { ruleId: "asc" } } }, orderBy: [{ name: "asc" }, { id: "asc" }] }, appleScreenTimeAlwaysAllowed: true },
    }),
    db.account.findMany({ where: { kind: AccountKind.personal }, orderBy: { username: "asc" } }),
    db.device.findMany({ orderBy: { mac: "asc" } }),
    db.rule.findMany({
      where: { systemGroupId: null, id: { notIn: [QUARANTINE_RULE_ID, LOCK_DNS_RULE_ID] } },
      include: { groups: true, windows: { orderBy: { position: "asc" } } },
      orderBy: { createdAt: "asc" },
    }),
    db.upstreamCategory.findMany({
      include: { domains: { orderBy: { domain: "asc" } } },
      orderBy: { slug: "asc" },
    }),
    db.connectionEndpoint.findMany({ orderBy: [{ priority: "asc" }, { url: "asc" }] }),
    db.rule.findUnique({ where: { id: LOCK_DNS_RULE_ID }, include: { groups: true } }),
  ]);
  const filterValues = await ruleFilterValues(await activeFilterPluginName(), rules.filter((rule) => rule.kind === RuleKind.filter).map((rule) => rule.id));
  return {
    household: {
      timezone: household.timezone,
      displayName: household.displayName,
      quarantineEnforced: household.quarantineEnforced,
      contentFilterPlugin: filterPluginName(household),
      asks: { timeoutMinutes: household.askTimeoutMinutes, waitMinutes: household.askWaitMinutes, aheadMinutes: household.askAheadMinutes },
      area: houseArea(household),
      unifi: {
        mode: household.unifiMode,
        baseUrl: household.unifiBaseUrl,
        consoleId: household.unifiConsoleId,
        siteId: household.unifiSiteId,
        tlsInsecure: household.unifiTlsInsecure,
        manageAllNetworks: household.unifiManageAllNetworks,
        managedNetworkIds: household.unifiManagedNetworkIds,
      },
      resolver: {
        dohUrl: household.dohUrl,
        probeEnabled: household.dohProbeEnabled,
        probeTime: household.dohProbeTime,
        probeDays: household.dohProbeDays,
        probeTimeoutMs: household.dohProbeTimeoutMs,
      },
      autoUpdate: { enabled: household.updateScheduleEnabled, ...parseWeeklyCron(household.updateSchedule) },
      assistant: { mode: household.assistantMode, url: household.assistantUrl, teamDomain: household.assistantTeamDomain, aud: household.assistantAud },
      lockDns: {
        enabled: lockDns?.enabled ?? false,
        scope: lockDns?.scope ?? RuleScope.group,
        groupIds: (lockDns?.groups ?? []).map((link) => link.groupId).sort(),
        networkIds: [...(lockDns?.networkIds ?? [])].sort(),
        blockPrivateRelay: lockDns?.blockPrivateRelay ?? false,
      },
    },
    groups: groups.map((group) => ({
      id: group.id,
      kind: group.kind,
      name: group.name,
      monogram: group.monogram,
      familyRole: group.familyRole,
      dohOverrideUrl: group.dohOverrideUrl,
      blockButtonRuleId: group.blockButtonRuleId,
      kidsCanAsk: group.kidsCanAsk,
      ...(group.appleScreenTimeProfiles.length || group.appleScreenTimeAlwaysAllowed
        ? {
            screenTime: {
              profiles: group.appleScreenTimeProfiles.map(({ rules: links, id: _id, groupId: _group, ...profile }) => ({ ...profile, ruleIds: links.map((link) => link.ruleId) })),
              alwaysAllowed: group.appleScreenTimeAlwaysAllowed ? (({ groupId: _group, ...pick }) => pick)(group.appleScreenTimeAlwaysAllowed) : null,
            },
          }
        : {}),
    })),
    accounts: accounts.map((account) => ({
      username: account.username,
      displayName: account.displayName,
      passwordHash: account.passwordHash,
      isAdmin: account.isAdmin,
      groupId: account.groupId,
    })),
    devices: devices.map((device) => ({ mac: device.mac, hostname: device.hostname, ...(device.name ? { name: device.name } : {}), groupId: device.groupId, assignment: device.assignment })),
    rules: rules.map((rule) => ({
      id: rule.id,
      filterValues: filterValues.get(rule.id) ?? {},
      name: rule.name,
      useGeneratedName: rule.useGeneratedName,
      kind: rule.kind,
      scope: rule.scope,
      networkIds: rule.networkIds,
      countries: rule.countries,
      enabled: rule.enabled,
      mode: rule.mode,
      groupIds: rule.groups.map((link) => link.groupId),
      windows: rule.windows.map((window) => ({
        id: window.id,
        position: window.position,
        name: window.name,
        days: window.days,
        start: window.start,
        end: window.end,
      })),
    })),
    categories: categories.map((category) => ({
      slug: category.slug,
      label: category.label,
      monogram: category.monogram,
      source: category.source,
      enabled: category.enabled,
      domains: category.domains.map((domain) => ({
        domain: domain.domain,
        source: domain.source,
        removed: domain.removedAt !== null,
        // Every switch goes, off included, so an import puts each back as it was.
        ...(categoryBlocksWebsites(category) && domainBlock(category, domain) !== "gateway" ? { blocked: domain.blocked } : {}),
      })),
    })),
    // The home route is this install's own, with this install's certificate: it never moves to another.
    endpoints: endpoints.filter((endpoint) => endpoint.id !== household.homeEndpointId).map((endpoint) => ({
      url: endpoint.url,
      kind: endpoint.kind,
      transport: endpoint.transport,
      trustMode: endpoint.trustMode,
      spkiSha256: endpoint.spkiSha256,
      priority: endpoint.priority,
      enabled: endpoint.enabled,
      edgeAuth: endpoint.edgeAuth,
    })),
  };
}

export async function exportHousehold(now = new Date()): Promise<{ archive: Buffer; filename: string }> {
  const config = await householdConfig();
  // Which install wrote it, so an import elsewhere on the same gateway can warn about this one's policies.
  const household = await ensureConnectionIdentity();
  const configJson = Buffer.from(`${JSON.stringify(config, null, 2)}\n`);
  // Import reads at most IMPORT_MAX_BYTES of contents, so a dump that would push the export past it
  // is left out (named in the manifest) rather than making the file unimportable.
  const dumped = await dumpDatabase();
  // pg_dump's custom format is compressed already, so gzip barely shrinks it: leave the tar and gzip room.
  const room = IMPORT_MAX_BYTES - configJson.length - ARCHIVE_OVERHEAD_BYTES;
  const dump = dumped.data && dumped.data.length > room
    ? { data: null, reason: "The database dump would make the export too large to import; back up the database itself instead." } // not shown: written in the export's manifest
    : dumped;
  const manifest: Manifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    appVersion: APP_VERSION,
    createdAt: now.toISOString(),
    instanceId: household.instanceId,
    gateway: { consoleId: config.household.unifi.consoleId, siteId: config.household.unifi.siteId },
    databaseDump: dump.data ? { included: true, reason: null } : { included: false, reason: dump.reason },
  };
  const files = [
    { name: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
    { name: "config.json", data: configJson },
    ...(dump.data ? [{ name: "database.dump", data: dump.data }] : []),
  ];
  return { archive: writeArchive(files, now), filename: `familyfi-export-${now.toISOString().slice(0, 10)}.tar.gz` };
}

function parseJson<T>(schema: z.ZodType<T>, data: Buffer | undefined, name: string): T {
  if (!data) throw new HouseholdImportError("invalid_export", say("errors.importFileMissing", { file: name }));
  let value: unknown;
  try {
    value = JSON.parse(data.toString("utf8"));
  } catch {
    throw new HouseholdImportError("invalid_export", say("errors.importNotJson", { file: name }));
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const custom = parsed.error.issues.find((issue) => issue.code === "custom");
    throw new HouseholdImportError("invalid_export", readMessage(custom?.message ?? null) ?? say("errors.importNotFamilyFis", { file: name }));
  }
  return parsed.data;
}

/** Reads and checks an uploaded export without changing anything. */
export function readExport(upload: Buffer): { manifest: Manifest; config: HouseholdConfig; hasDump: boolean } {
  let files: Map<string, Buffer>;
  try {
    files = readArchive(upload, { allowed: FILES, maxFileBytes: IMPORT_MAX_BYTES, maxTotalBytes: IMPORT_MAX_BYTES + ARCHIVE_OVERHEAD_BYTES });
  } catch (error) {
    if (error instanceof ArchiveError) throw new HouseholdImportError("invalid_export", error.text);
    throw error;
  }
  const manifest = parseJson(Manifest, files.get("manifest.json"), "manifest.json");
  if (manifest.formatVersion > EXPORT_FORMAT_VERSION) {
    throw new HouseholdImportError("export_too_new", say("errors.importTooNew"));
  }
  const exported = parseSemver(manifest.appVersion);
  const running = parseSemver(APP_VERSION);
  if (!exported || !running) throw new HouseholdImportError("invalid_export", say("errors.importNoVersion"));
  if (compareSemver(exported, running) > 0) {
    throw new HouseholdImportError("export_too_new", say("errors.importTooNewVersion", { version: manifest.appVersion }));
  }
  return { manifest, config: checkWrites(parseJson(Config, files.get("config.json"), "config.json")), hasDump: files.has("database.dump") };
}

/** A rule as this version has it. An export from before 3.0 has a category, app or website rule as that kind, with its `targetIds` or `domains`. */
function currentRule({ kind, targetIds, domains, ...rule }: StoredRule): HouseholdConfig["rules"][number] {
  if (kind === "internet" || kind === "filter") return { ...rule, kind };
  if (rule.id === COUNTRIES_RULE_ID) return { ...rule, kind: RuleKind.domain };
  const item = kind === "category" ? dpiCategoryItem : dpiAppItem;
  return { ...rule, kind: RuleKind.filter, filterValues: kind === "domain" ? { [BLOCKED_WEBSITES]: domains } : Object.fromEntries(targetIds.map((id) => [item(id), true])) };
}

/**
 * The same checks the API makes on the way in, so an edited or damaged export cannot store a rule or
 * resolver the routes would refuse: rules through `validateRuleShape` (their groups are checked
 * against the export itself; network rules against the networks the import will keep, in
 * `assertNetworkRules`), routes through `assertEndpoint`, resolvers through `normalizeResolverUrl`.
 * Returns the configuration as those checks normalise it.
 */
function checkWrites(config: z.infer<typeof Config>): HouseholdConfig {
  const rules = config.rules.map(currentRule).map((rule) => {
    try {
      // The built-in Block countries rule has only its switch, what it applies to and its countries to bring.
      if (rule.id === COUNTRIES_RULE_ID) {
        const fixed = { name: "Block countries", useGeneratedName: false, kind: RuleKind.domain, mode: RuleMode.always }; // not shown: the rule's saved name
        const network = rule.scope === RuleScope.network;
        return {
          ...rule,
          ...fixed,
          groupIds: network ? [] : rule.groupIds,
          networkIds: network ? normalizeNetworkIds(rule.networkIds) : [],
          windows: [],
          countries: normalizeCountries(rule.countries),
        };
      }
      const shaped = validateRuleShape({ ...rule, windows: rule.windows.map(({ id, name, days, start, end }) => ({ id, name, days, start, end })) });
      const positions = new Map(rule.windows.map((window) => [window.id, window.position]));
      return {
        ...rule,
        name: shaped.name,
        kind: shaped.kind,
        filterValues: shaped.filterValues,
        groupIds: shaped.groupIds,
        networkIds: shaped.networkIds,
        windows: shaped.windows.map((window, index) => ({
          id: window.id!,
          position: positions.get(window.id!) ?? index,
          name: window.name,
          days: window.days,
          start: window.start,
          end: window.end,
        })),
      };
    } catch (error) {
      if (error instanceof RuleInputError) throw new HouseholdImportError("invalid_export", say("errors.ruleNotImported", { name: rule.name, reason: error.text }));
      throw error;
    }
  });
  const resolver = (url: string | null, refused: (reason: Message | string) => Message) => {
    if (url === null) return null;
    try {
      return normalizeResolverUrl(url);
    } catch (error) {
      if (error instanceof ResolverConfigError) throw new HouseholdImportError("invalid_export", refused(error.text));
      throw error;
    }
  };
  const endpoints = config.endpoints.map((endpoint) => {
    try {
      return { ...endpoint, url: assertEndpoint(endpoint) };
    } catch (error) {
      throw new HouseholdImportError("invalid_export", say("errors.importRouteInvalid", { url: endpoint.url, reason: errorText(error) }));
    }
  });
  if (new Set(endpoints.map((endpoint) => endpoint.url)).size !== endpoints.length) {
    throw new HouseholdImportError("invalid_export", say("errors.importSameAddress"));
  }
  return {
    ...config,
    endpoints,
    household: { ...config.household, resolver: { ...config.household.resolver, dohUrl: resolver(config.household.resolver.dohUrl, (reason) => say("errors.importHouseholdResolverInvalid", { reason })) } },
    groups: config.groups.map((group) => ({ ...group, dohOverrideUrl: resolver(group.dohOverrideUrl, (reason) => say("errors.importResolverInvalid", { name: group.name, reason })) })),
    rules,
  };
}

type Current = Prisma.HouseholdGetPayload<object>;
type EndpointRow = { url: string; kind: RouteKind; edgeAuth: EdgeAuth; tunnelCredentialCiphertext: Uint8Array | null; edgeTokenCiphertext: Uint8Array | null };

/**
 * Only routes the household runs are imported. FamilyFi's own quick tunnel and its tunnel on the
 * household's domain stay with the install that made them.
 */
const imports = (endpoint: HouseholdConfig["endpoints"][number], existing?: EndpointRow) =>
  endpoint.kind === RouteKind.own && (!existing || existing.kind === RouteKind.own);

/** An `own` Cloudflare route behind Access needs its token; without one here it is imported switched off. */
function needsToken(endpoint: HouseholdConfig["endpoints"][number], existing: EndpointRow | undefined): boolean {
  return endpoint.edgeAuth === EdgeAuth.serviceToken && !existing?.edgeTokenCiphertext;
}

/**
 * The gateway connection comes from the export unless this install already holds a key for another
 * gateway. Changing the connection under a saved key would move this install's policies to a new
 * identity without the cleanup Settings does (`saveUnifiConnection`), so then the connection stays.
 */
function importsGateway(current: Current, config: HouseholdConfig): boolean {
  if (!current.unifiKeyLastFour) return true;
  const { unifi } = config.household;
  return (
    current.unifiMode === unifi.mode &&
    current.unifiBaseUrl === unifi.baseUrl &&
    current.unifiConsoleId === unifi.consoleId &&
    current.unifiSiteId === unifi.siteId
  );
}

const NO_ASSISTANT = { assistantMode: AssistantMode.devices, assistantUrl: null, assistantTeamDomain: null, assistantAud: null, assistantReachedAt: null };

/**
 * Remote access for AI assistants as the export has it: the household's own, or for an export from
 * before Pair Agent the first route that let assistants in through Cloudflare Access; null keeps the
 * household's.
 */
function importedAssistant(config: Pick<HouseholdConfig, "household" | "endpoints">): AssistantInput | null {
  const own = config.household.assistant;
  if (own) return { mode: own.mode, url: own.url ?? undefined, teamDomain: own.teamDomain ?? undefined, aud: own.aud ?? undefined };
  const route = [...config.endpoints].sort((a, b) => a.priority - b.priority).find((endpoint) => endpoint.assistant);
  return route?.assistant ? { mode: AssistantMode.cloudflare, ...route.assistant } : null;
}

/**
 * What an imported Off or Same as devices keeps for the next time an address is chosen: the export's
 * address and Access settings, where they are valid.
 */
function keptAssistant(input: AssistantInput) {
  const url = input.url ? assistantOrigin(input.url) : null;
  const teamDomain = input.teamDomain ? cloudflareAccessTeamDomain(input.teamDomain) : null;
  const aud = input.aud?.trim().toLowerCase() ?? "";
  return { ...NO_ASSISTANT, assistantUrl: url, assistantTeamDomain: teamDomain, assistantAud: AUD_TAG.test(aud) ? aud : null };
}

/** The hostnames of the routes the export runs itself, which an assistant address may not share. */
function ownHosts(config: Pick<HouseholdConfig, "endpoints">): string[] {
  return config.endpoints.filter((endpoint) => endpoint.kind === RouteKind.own).map((endpoint) => new URL(endpoint.url).host);
}

function summarize(current: Current, endpoints: EndpointRow[], manifest: Manifest, config: HouseholdConfig, hasDump: boolean): ImportSummary {
  const byUrl = new Map(endpoints.map((endpoint) => [endpoint.url, endpoint]));
  const gateway = importsGateway(current, config) ? "imported" : "kept";
  const sameSite =
    manifest.gateway.siteId !== null &&
    manifest.gateway.consoleId === (gateway === "imported" ? config.household.unifi.consoleId : current.unifiConsoleId) &&
    manifest.gateway.siteId === (gateway === "imported" ? config.household.unifi.siteId : current.unifiSiteId);
  return {
    exportedAt: manifest.createdAt,
    appVersion: manifest.appVersion,
    counts: {
      groups: config.groups.length,
      accounts: config.accounts.length,
      devices: config.devices.length,
      rules: config.rules.length,
      categories: config.categories.length,
      endpoints: config.endpoints.filter((endpoint) => imports(endpoint, byUrl.get(endpoint.url))).length,
    },
    gateway,
    unifiKey: current.unifiKeyLastFour ? "kept" : "missing",
    endpointsNeedingToken: config.endpoints
      .filter((endpoint) => imports(endpoint, byUrl.get(endpoint.url)) && needsToken(endpoint, byUrl.get(endpoint.url)))
      .map((endpoint) => endpoint.url),
    skippedEndpoints: config.endpoints.filter((endpoint) => !imports(endpoint, byUrl.get(endpoint.url))).map((endpoint) => endpoint.url),
    otherInstallPolicies: sameSite && manifest.instanceId !== current.instanceId,
    databaseDump: hasDump,
  };
}

async function currentState() {
  await ensureConnectionIdentity();
  const [household, endpoints] = await Promise.all([
    prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } }),
    prisma().connectionEndpoint.findMany({
      select: { url: true, kind: true, edgeAuth: true, tunnelCredentialCiphertext: true, edgeTokenCiphertext: true },
    }),
  ]);
  return { household, endpoints };
}

/** Network rules name networks of the gateway the import keeps: the export's, or this install's when it keeps its own. */
function assertNetworkRules(config: HouseholdConfig, current: Current, gateway: ImportSummary["gateway"]) {
  const scope =
    gateway === "imported"
      ? { manageAllNetworks: config.household.unifi.manageAllNetworks, managedNetworkIds: config.household.unifi.managedNetworkIds }
      : { manageAllNetworks: current.unifiManageAllNetworks, managedNetworkIds: current.unifiManagedNetworkIds };
  const lockDns = config.household.lockDns;
  const rules = lockDns.scope === RuleScope.network ? [...config.rules, { name: "Lock DNS", ...lockDns }] : config.rules; // not shown: the rule's saved name
  for (const rule of rules) {
    if (rule.scope !== RuleScope.network) continue;
    try {
      assertManagedNetworkIds(rule.networkIds, scope);
    } catch (error) {
      if (error instanceof RuleInputError) throw new HouseholdImportError("invalid_export", say("errors.ruleNotImported", { name: rule.name, reason: error.text }));
      throw error;
    }
  }
}

export async function previewImport(upload: Buffer): Promise<ImportSummary> {
  const { manifest, config, hasDump } = readExport(upload);
  const { household, endpoints } = await currentState();
  const summary = summarize(household, endpoints, manifest, config, hasDump);
  assertNetworkRules(config, household, summary.gateway);
  return summary;
}

/**
 * Replaces the household with the export's, in one transaction under the household row lock that
 * every upstream write takes. Rule and group rows go, and their policy ownership rows with them; the
 * applied creation records stay, so the next reconciliation removes this install's own old policies
 * and nothing else (`removeOrphanedPolicies`). The importing account is never removed or demoted, and
 * keeps its password and sessions.
 */
export async function applyImport(upload: Buffer, importer: { accountId: string | null }, now = new Date()): Promise<ImportSummary> {
  const { manifest, config, hasDump } = readExport(upload);
  await ensureConnectionIdentity();
  return prisma().$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Household" WHERE "id" = ${currentHouseholdId()} FOR UPDATE`; // not shown: a database query
      const household = await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
      const endpoints = await tx.connectionEndpoint.findMany({
        select: { url: true, kind: true, edgeAuth: true, tunnelCredentialCiphertext: true, edgeTokenCiphertext: true },
      });
      const summary = summarize(household, endpoints, manifest, config, hasDump);
      assertNetworkRules(config, household, summary.gateway);
      const { unifi, resolver, autoUpdate } = config.household;

      await tx.household.update({
        where: { id: currentHouseholdId() },
        data: {
          timezone: config.household.timezone,
          displayName: config.household.displayName,
          quarantineEnforced: config.household.quarantineEnforced,
          ...(config.household.asks
            ? {
                askTimeoutMinutes: config.household.asks.timeoutMinutes,
                askWaitMinutes: config.household.asks.waitMinutes,
                ...(config.household.asks.aheadMinutes !== undefined ? { askAheadMinutes: config.household.asks.aheadMinutes } : {}),
              }
            : {}),
          ...(config.household.area !== undefined
            ? {
                houseLatitude: config.household.area?.latitude ?? null,
                houseLongitude: config.household.area?.longitude ?? null,
                houseRadiusMeters: config.household.area?.radiusMeters ?? null,
              }
            : {}),
          ...(summary.gateway === "imported"
            ? {
                unifiMode: unifi.mode,
                unifiBaseUrl: unifi.baseUrl,
                unifiConsoleId: unifi.consoleId,
                unifiSiteId: unifi.siteId,
                unifiTlsInsecure: unifi.tlsInsecure,
                unifiManageAllNetworks: unifi.manageAllNetworks,
                unifiManagedNetworkIds: unifi.managedNetworkIds,
              }
            : {}),
          dohUrl: resolver.dohUrl,
          dohProbeEnabled: resolver.probeEnabled,
          dohProbeTime: resolver.probeTime,
          dohProbeDays: resolver.probeDays,
          dohProbeTimeoutMs: resolver.probeTimeoutMs,
          // Cron needs a day: a schedule exported with none comes in off, on Sunday.
          updateScheduleEnabled: autoUpdate.enabled && autoUpdate.days.length > 0,
          updateSchedule: weeklyCron({ time: autoUpdate.time, days: autoUpdate.days.length > 0 ? autoUpdate.days : [0] }),
        },
      });
      // Pauses are moments, not configuration: the quarantine rule starts the import unpaused.
      await tx.rule.update({
        where: { id: QUARANTINE_RULE_ID },
        data: { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
      });

      // Rules (system rules go with their groups), then groups; devices and accounts let go of them.
      // The built-in rules stay: Lock DNS loses its groups with them and takes the export's below.
      const replaced = { systemGroupId: null, id: { notIn: [QUARANTINE_RULE_ID, LOCK_DNS_RULE_ID] } };
      // A filter rule's selections go with it.
      await deleteRulesFilterValues(tx, (await tx.rule.findMany({ where: replaced, select: { id: true } })).map((rule) => rule.id));
      await tx.rule.deleteMany({ where: replaced });
      // The export's filtering service takes over the gateway's records, as a switch in Settings does.
      if (config.household.contentFilterPlugin) {
        try {
          await switchFilterPlugin(tx, config.household.contentFilterPlugin);
        } catch (error) {
          if (error instanceof FilterSwitchCollision) throw new ApiError(409, "plugin_conflict", error.text);
          throw error;
        }
      }
      // A child's phone signs in for its group, and a TV for its Things group: read which before the
      // groups go, and after they are made again keep it where its group came back with the same id and
      // kind, and sign it out where it did not.
      const childPhones = await tx.pairedDevice.findMany({ where: { clientType: { in: ["me", "me-watch", "me-tv"] }, revokedAt: null, groupId: { not: null } }, select: { id: true, groupId: true, clientType: true } });
      const childInvites = await tx.pairing.findMany({ where: { clientType: { in: ["me", "me-tv"] }, claimedAt: null, expiresAt: { gt: now }, groupId: { not: null } }, select: { id: true, groupId: true, clientType: true } });
      // Devices locked to their person by a paired app go back after, whatever the export says.
      const locked = await lockedPairedDevices(tx);
      await tx.group.deleteMany({});
      // A group's Block button default names one of its rules, made below: it is set once they are.
      for (const { blockButtonRuleId: _rule, screenTime: _screenTime, ...group } of config.groups) await tx.group.create({ data: group });
      const family = new Set(config.groups.filter((group) => group.kind === GroupKind.family).map((group) => group.id));
      const things = new Set(config.groups.filter((group) => group.kind === GroupKind.things).map((group) => group.id));
      const cameBack = (device: { clientType: string; groupId: string | null }) => (device.clientType === "me-tv" ? things : family).has(device.groupId!);
      for (const phone of childPhones) {
        if (cameBack(phone)) await tx.pairedDevice.update({ where: { id: phone.id }, data: { groupId: phone.groupId } });
        else await revokeDevice(phone.id, tx as never);
      }
      // An invite still waiting keeps its group where it came back; otherwise it can never be claimed.
      for (const invite of childInvites) {
        if (cameBack(invite)) await tx.pairing.update({ where: { id: invite.id }, data: { groupId: invite.groupId } });
      }

      // A login links only to an adult in the family. A group's role can change after its login was
      // linked, so a link that no longer fits is dropped, as the accounts API would refuse to make it.
      const adults = new Set(config.groups.filter((group) => group.kind === GroupKind.family && group.familyRole === FamilyRole.adult).map((group) => group.id));
      const existingAccounts = await tx.account.findMany({ where: { kind: AccountKind.personal } });
      const byUsername = new Map(existingAccounts.map((account) => [account.username, account]));
      for (const account of config.accounts) {
        const existing = byUsername.get(account.username);
        // The administrator importing keeps their password, their sign-in and their access.
        const isImporter = existing !== undefined && existing.id === importer.accountId;
        const data = {
          displayName: account.displayName,
          passwordHash: isImporter ? existing.passwordHash : account.passwordHash,
          isAdmin: isImporter ? true : account.isAdmin,
          groupId: account.groupId !== null && adults.has(account.groupId) ? account.groupId : null,
        };
        if (!existing) {
          await tx.account.create({ data: { ...data, username: account.username, kind: AccountKind.personal } });
          continue;
        }
        await tx.account.update({ where: { id: existing.id }, data });
        if (existing.passwordHash !== data.passwordHash) {
          await tx.session.updateMany({ where: { accountId: existing.id, revokedAt: null }, data: { revokedAt: now } });
        }
        if (existing.isAdmin && !data.isAdmin) {
          await removeAccountDevices(existing.id, tx as never, now);
          await tx.session.updateMany({ where: { accountId: existing.id, revokedAt: null }, data: { revokedAt: now } });
        }
      }
      const keep = new Set(config.accounts.map((account) => account.username));
      for (const account of existingAccounts) {
        if (keep.has(account.username) || account.id === importer.accountId) continue;
        await removeAccountDevices(account.id, tx as never, now);
        await tx.session.updateMany({ where: { accountId: account.id, revokedAt: null }, data: { revokedAt: now } });
        await tx.account.delete({ where: { id: account.id } });
      }

      await tx.device.updateMany({ data: { groupId: null, assignment: AssignmentState.quarantined } });
      // The computer FamilyFi runs on stays out of groups, whatever the export says.
      const { familyfiMac } = await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: { familyfiMac: true } });
      let anyAssigned = false;
      for (const device of config.devices) {
        const assigned = device.groupId !== null && device.assignment === AssignmentState.assigned && device.mac !== familyfiMac;
        anyAssigned ||= assigned;
        const data = { name: device.name ?? null, groupId: assigned ? device.groupId : null, assignment: assigned ? AssignmentState.assigned : AssignmentState.quarantined };
        await tx.device.upsert({
          where: { mac: device.mac },
          update: data,
          create: { mac: device.mac, hostname: device.hostname, ...data },
        });
      }
      await restoreLockedPairedDevices(tx, locked, familyfiMac);

      const filterPlugin = await lockedFilterPluginName(tx);
      for (const rule of config.rules) {
        const { groupIds, windows, filterValues, ...fields } = rule;
        await tx.rule.create({
          data: {
            ...fields,
            groups: { create: groupIds.map((groupId) => ({ groupId })) },
            windows: { create: windows },
          },
        });
        if (rule.kind === RuleKind.filter) await saveRuleFilterValues(tx, filterPlugin, rule.id, filterValues);
      }
      for (const group of config.groups) {
        if (!group.screenTime || group.kind !== GroupKind.family) continue;
        if (group.screenTime.alwaysAllowed) await tx.appleScreenTimeAlwaysAllowed.create({ data: { groupId: group.id, ...group.screenTime.alwaysAllowed } });
        // A rule follows one profile for a child, and only while it covers them.
        const taken = new Set<string>();
        for (const { ruleIds, ...profile } of group.screenTime.profiles) {
          const follows = ruleIds.filter((ruleId) => !taken.has(ruleId) && config.rules.some((rule) => rule.id === ruleId && rule.groupIds.includes(group.id)));
          follows.forEach((ruleId) => taken.add(ruleId));
          const created = await tx.appleScreenTimeProfile.create({ data: { groupId: group.id, ...profile }, select: { id: true } });
          await tx.appleScreenTimeProfileRule.createMany({ data: follows.map((ruleId) => ({ groupId: group.id, ruleId, profileId: created.id })) });
        }
      }
      for (const group of config.groups) {
        const rule = group.blockButtonRuleId && config.rules.find((item) => item.id === group.blockButtonRuleId);
        // Only one of the group's own category, app or website rules, as the groups API allows.
        if (rule && blockButtonCandidate({ id: rule.id, kind: rule.kind, systemGroupId: null }) && blockButtonValues(rule.filterValues) && rule.groupIds.includes(group.id)) {
          await tx.group.update({ where: { id: group.id }, data: { blockButtonRuleId: rule.id } });
        }
      }
      const lockDns = config.household.lockDns;
      await tx.rule.upsert({
        where: { id: LOCK_DNS_RULE_ID },
        update: {
          enabled: lockDns.enabled,
          scope: lockDns.scope,
          networkIds: lockDns.networkIds,
          blockPrivateRelay: lockDns.blockPrivateRelay,
          // What it leaves open is the imported household's, worked out at the next sync.
          openDns: [],
          pauseActive: false,
          pauseUntil: null,
          pausedByAccountId: null,
          pausedByName: null,
        },
        create: {
          id: LOCK_DNS_RULE_ID,
          name: "Lock DNS", // not shown: the rule's saved name
          kind: RuleKind.domain,
          mode: RuleMode.always,
          enabled: lockDns.enabled,
          scope: lockDns.scope,
          networkIds: lockDns.networkIds,
          blockPrivateRelay: lockDns.blockPrivateRelay,
        },
      });
      const lockDnsGroups = lockDns.scope === RuleScope.group ? lockDns.groupIds : [];
      await tx.ruleGroup.createMany({ data: lockDnsGroups.map((groupId) => ({ ruleId: LOCK_DNS_RULE_ID, groupId })) });

      // An export from before Block countries brings none: the household gets it back, off.
      await ensureCountriesRule(tx);
      // The checkup was about the household this replaces; the next sync checks the imported one, and
      // Setup reads its steps again (docs/api.md, Setup). A household that brings devices in groups has
      // put them there, so the guests' left Unassigned don't hold Setup's devices step, which can't be skipped.
      await tx.checkupFinding.deleteMany();
      await tx.household.update({ where: { id: currentHouseholdId() }, data: { checkupRanAt: null, checkupError: null, checkupSkipped: [], setupSteps: anyAssigned ? { devices: "done" } : {} } });

      await importCategories(tx, config.categories, now);

      const byUrl = new Map(endpoints.map((endpoint) => [endpoint.url, endpoint]));
      // The home route's address stays this install's home route (src/server/tunnel/home-route.ts).
      const home = household.homeEndpointId ? await tx.connectionEndpoint.findUnique({ where: { id: household.homeEndpointId }, select: { url: true } }) : null;
      // An address FamilyFi's own tunnel uses here stays that tunnel's; the export's route is left out.
      for (const endpoint of config.endpoints.filter((candidate) => candidate.url !== home?.url && imports(candidate, byUrl.get(candidate.url)))) {
        const existing = byUrl.get(endpoint.url);
        const missingToken = needsToken(endpoint, existing);
        const { assistant: _assistant, ...route } = endpoint;
        const data = {
          ...route,
          enabled: endpoint.enabled && !missingToken,
          // A route the export no longer puts behind Access drops the token this install held for it.
          ...(endpoint.edgeAuth === EdgeAuth.none ? { edgeTokenCiphertext: null, edgeTokenIv: null, edgeTokenAuthTag: null } : {}),
        };
        // Whatever showed the route worked before says nothing about it as imported.
        await tx.connectionEndpoint.upsert({ where: { url: endpoint.url }, update: { ...data, ...NO_EVIDENCE }, create: data });
      }
      // Remote access for AI assistants, checked when the export was read, so this only normalises it.
      // Agents linked through a team the household no longer signs assistants in with can never be reached.
      const assistant = importedAssistant(config);
      if (assistant) {
        // Against every route the household now runs, the ones the import kept included.
        let data: ReturnType<typeof assistantData>;
        try {
          data = assistantData(assistant, keptAssistant(assistant), await ownRouteHosts(tx));
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          throw new HouseholdImportError("invalid_export", say("errors.importAssistantInvalid", { reason: error.text }));
        }
        const saved = await tx.household.update({ where: { id: currentHouseholdId() }, data: { ...data, assistantReachedAt: null } });
        const team = assistantTeam(household);
        if (team && team !== assistantTeam(saved)) await endAssistantLinks(team, tx as never);
      } else {
        // The household keeps its own: an imported route may not take its hostname.
        const kept = assistantAddress(household);
        if (kept && (await ownRouteHosts(tx)).includes(kept.host)) {
          throw new HouseholdImportError("invalid_export", say("errors.importAssistantAddressTaken", { host: kept.host }));
        }
      }
      return summary;
    },
    { timeout: 60_000 },
  );
}

/**
 * Seeded categories are matched by slug and keep their seed; only whether they are checked and which
 * seeded domains were struck through come from the export. The household's own categories, and its
 * own domains in seeded ones, are replaced.
 */
async function importCategories(tx: Prisma.TransactionClient, categories: HouseholdConfig["categories"], now: Date) {
  // The household's own categories are replaced: remove them first, so a slug they held is free.
  await tx.upstreamCategory.deleteMany({ where: { source: UpstreamSource.user } });
  const seeds = new Set((await tx.upstreamCategory.findMany({ select: { slug: true } })).map((category) => category.slug));
  // A household category whose slug is a seed of this release stays its own category, under the
  // slug the boot seed would give it (`customSlugFor`), never merged into the seed's.
  const placed: { category: HouseholdConfig["categories"][number]; slug: string }[] = [];
  const taken = new Set(categories.map((category) => category.slug));
  for (const category of categories) {
    if (category.source === UpstreamSource.seed) {
      // A seed this release no longer ships is not brought back.
      if (seeds.has(category.slug)) placed.push({ category, slug: category.slug });
      continue;
    }
    if (!seeds.has(category.slug)) {
      placed.push({ category, slug: category.slug });
      continue;
    }
    const slug = await customSlugFor(tx, category.slug, taken);
    taken.add(slug);
    placed.push({ category, slug });
  }
  for (const { category, slug } of placed) {
    const row =
      category.source === UpstreamSource.seed
      ? await tx.upstreamCategory.update({
          where: { slug },
          data: { enabled: category.enabled, disabledAt: category.enabled ? null : now },
        })
      : await tx.upstreamCategory.upsert({
          where: { slug },
          update: { label: category.label, monogram: category.monogram, enabled: category.enabled, disabledAt: category.enabled ? null : now },
          create: {
            slug,
            label: category.label,
            monogram: category.monogram,
            source: UpstreamSource.user,
            enabled: category.enabled,
            disabledAt: category.enabled ? null : now,
          },
        });
    await tx.upstreamDomain.deleteMany({ where: { categoryId: row.id, source: UpstreamSource.user } });
    for (const domain of category.domains) {
      if (domain.source === UpstreamSource.seed) {
        // A seeded domain this release no longer ships is not brought back.
        await tx.upstreamDomain.updateMany({
          where: { categoryId: row.id, domain: domain.domain, source: UpstreamSource.seed },
          // An export from before the Block switch leaves a seeded domain's as it is.
          data: { removedAt: domain.removed ? now : null, ...(domain.blocked !== undefined ? { blocked: domain.blocked } : {}) },
        });
      } else if (!domain.removed) {
        await tx.upstreamDomain.upsert({
          where: { categoryId_domain: { categoryId: row.id, domain: domain.domain } },
          update: { removedAt: null, blocked: domain.blocked ?? false },
          create: { categoryId: row.id, domain: domain.domain, source: UpstreamSource.user, blocked: domain.blocked ?? false },
        });
      }
    }
  }
}

/**
 * Previews an uploaded export, or applies it: the household then syncs, and the checks and updates
 * are rescheduled, since the import may have changed the time zone and both schedules.
 */
export async function importHousehold(mode: "preview" | "apply", upload: Buffer, importer: { accountId: string | null }) {
  try {
    if (mode === "preview") return { summary: await previewImport(upload), change: null };
    // It waits for a running sync, so no pass writes records under a filtering service it replaces.
    const summary = await withReconcileLock(() => applyImport(upload, importer), {
      busy: () => new ApiError(409, "sync_running", say("errors.importBusy")),
    });
    const change = await enqueueChange("import");
    rescheduleUpstreamProbe();
    rescheduleAutoUpdate();
    // The import may have brought routes the lookup service's copy should carry (src/server/lookup.ts).
    lookupPublisher().wake();
    return { summary, change };
  } catch (error) {
    if (error instanceof HouseholdImportError) throw new ApiError(error.code === "export_too_new" ? 409 : 400, error.code, error.text);
    throw error;
  }
}
