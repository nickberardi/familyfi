import type { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { ALERT_FORMAT, type AlertKind, type AskAnsweredData, type AskData, type CheckupProblemData, type GatewayChangedData, type MePhoneData, type MeRoutineData, type NewDeviceData, type UpdateData } from "@/lib/alert-kinds";
import { asPhoneGroup } from "@/lib/device-overrides";
import { ME_QUIET_AFTER_MS } from "@/lib/me-protection";
import { routinePatternOf, type RoutinePattern } from "@/lib/routine-pattern";
import { needsPush, routinePushOf, type RoutinePush } from "@/lib/routine-push";
import type { Device } from "@/lib/types";
import { privateId, randomToken } from "../crypto";
import { askingDevice } from "../child-day";
import { prisma } from "../db";
import { listGroups } from "../groups";
import { listRules } from "../rules";
import { readScreenTime } from "../screen-time-profiles";
import { ALERT_KEY_BYTES, encryptAlert } from "./payload";
import { wakeAlertSender } from "./sender";
import { currentHouseholdId } from "../household-context";

/**
 * The code that sees a change writes its alerts here, as outbox rows the sender delivers. Alerts are
 * observation only: nothing here reads or writes UniFi. Each producer does nothing while the household's
 * relay switch is off, and never throws into the sync pass that calls it, the same contract as
 * `checkupAfterSync`.
 */

/** At most this many new-device alerts reach one phone an hour; the Unassigned list still shows the rest. */
export const NEW_DEVICE_ALERTS_PER_HOUR = 4;
/**
 * At most this many alerts of one kind about Checkup (a changed rule, a problem) reach one phone an
 * hour, so a console that keeps changing a rule back is not a stream of alerts; Checkup shows them all.
 */
export const CHECKUP_ALERTS_PER_HOUR = 4;
/** How long sync must have failed, with no pass reaching the gateway, before phones are told. */
export const SYNC_TROUBLE_AFTER_MS = 10 * 60_000;
const HOUR_MS = 60 * 60_000;

/**
 * A paired device still signed in: not revoked, with a session whose refresh has not ended. A
 * password change, sign-out or 90 idle days end its sessions without revoking it, and a device that
 * can no longer sign in is never told anything about the household.
 */
export function signedInDevice(now: Date) {
  return { revokedAt: null, sessions: { some: { revokedAt: null, refreshExpiresAt: { gt: now } } } } satisfies Prisma.PairedDeviceWhereInput;
}

/** The random part of an event's id, the envelope's `i`. */
const EVENT_ID_BYTES = 6;

/** The database, or a transaction on it. */
type Db = Prisma.TransactionClient;

/** The phones that take `kind` now: registered, still signed in, understanding it and not muting it. */
async function recipients(kind: AlertKind, now = new Date(), db: Db = prisma()): Promise<string[]> {
  const rows = await db.pushRegistration.findMany({
    where: { supportedKinds: { has: kind }, NOT: { mutedKinds: { has: kind } }, device: signedInDevice(now) },
    select: { deviceId: true },
  });
  return rows.map((row) => row.deviceId);
}

async function relayEnabled(db: Db = prisma()): Promise<boolean> {
  const household = await db.household.findUnique({ where: { id: currentHouseholdId() }, select: { alertsRelayEnabled: true } });
  return household?.alertsRelayEnabled === true;
}

/**
 * One event for each phone, sharing an id, so a phone that gets it twice shows it once. Inside a
 * transaction (`db`), the caller wakes the sender once it commits. With `once`, the id comes from it,
 * so two writers that both saw the same news tell each phone of it once; keyed, so the relay, which
 * sees the id, cannot tell it from a random one.
 */
async function writeEvents(kind: AlertKind, deviceIds: string[], detail: Prisma.InputJsonObject, now: Date, db?: Db, once?: string): Promise<number> {
  if (!deviceIds.length) return 0;
  const dedupeKey = once ? privateId("alert", `${kind}:${once}`) : randomToken(EVENT_ID_BYTES);
  const written = await (db ?? prisma()).alertEvent.createMany({
    data: deviceIds.map((deviceId) => ({ kind, deviceId, detail, dedupeKey, createdAt: now, nextAttemptAt: now })),
    skipDuplicates: true,
  });
  if (written.count && !db) wakeAlertSender();
  return written.count;
}

function warn(error: unknown) {
  console.warn("Phone alert could not be recorded:", error instanceof Error ? error.message : error);
}

/**
 * Devices a sync pass discovered on a managed network: one alert per phone for the whole pass, never
 * on the household's first pass (everything is new then), and at most `NEW_DEVICE_ALERTS_PER_HOUR`
 * an hour for each phone.
 */
export async function recordNewDevices(found: { hostname: string | null }[], options: { firstPass: boolean; now?: Date }): Promise<void> {
  if (!found.length || options.firstPass) return;
  const now = options.now ?? new Date();
  try {
    if (!(await relayEnabled())) return;
    const phones = await recipients("device.new", now);
    if (!phones.length) return;
    const hostname = found.length === 1 ? found[0].hostname?.trim() : undefined;
    const detail: NewDeviceData = hostname ? { n: 1, h: hostname } : { n: found.length };
    await writeEvents("device.new", await underHourlyCap("device.new", phones, NEW_DEVICE_ALERTS_PER_HOUR, now), detail, now);
  } catch (error) {
    warn(error);
  }
}

/**
 * The outcome of a sync pass: `ok` when it reached the gateway (a partial pass did). After
 * `SYNC_TROUBLE_AFTER_MS` with no pass reaching it, phones are told once; the next pass that does
 * tells the phones that got that alert once that sync is back.
 */
export async function recordSyncOutcome(ok: boolean, now = new Date()): Promise<void> {
  try {
    const household = await prisma().household.findUnique({
      where: { id: currentHouseholdId() },
      select: { alertsRelayEnabled: true, syncFailingSince: true, syncTroubleAlertedAt: true },
    });
    if (!household) return;
    if (ok) {
      if (!household.syncFailingSince && !household.syncTroubleAlertedAt) return;
      const alerted = household.syncTroubleAlertedAt;
      // The outage is cleared and its "back" alerts written together, so a failure leaves both as they were.
      const written = await prisma().$transaction(async (tx) => {
        // Cleared only by the pass that finds them set, so two passes cannot both say sync is back.
        const cleared = await tx.household.updateMany({
          where: { id: currentHouseholdId(), syncFailingSince: household.syncFailingSince, syncTroubleAlertedAt: alerted },
          data: { syncFailingSince: null, syncTroubleAlertedAt: null },
        });
        if (!cleared.count || !alerted || !(await relayEnabled(tx))) return 0;
        // A phone the trouble alert never reached (the gateway is often the router too, so the relay
        // was out of reach) hears neither: the unsent alert goes, and only phones that got it are told.
        await tx.alertEvent.deleteMany({ where: { kind: "sync.down", sentAt: null } });
        const told = await tx.alertEvent.findMany({
          where: { kind: "sync.down", createdAt: { gte: alerted }, sentAt: { not: null } },
          select: { deviceId: true },
          distinct: ["deviceId"],
        });
        const phones = new Set(await recipients("sync.up", now, tx));
        return writeEvents("sync.up", told.map((row) => row.deviceId).filter((phone) => phones.has(phone)), {}, now, tx);
      });
      if (written) wakeAlertSender();
      return;
    }
    if (!household.syncFailingSince) {
      await prisma().household.updateMany({ where: { id: currentHouseholdId(), syncFailingSince: null }, data: { syncFailingSince: now } });
      return;
    }
    if (household.syncTroubleAlertedAt || !household.alertsRelayEnabled) return;
    if (now.getTime() - household.syncFailingSince.getTime() < SYNC_TROUBLE_AFTER_MS) return;
    // Claimed with its alerts in one transaction: one outage is told once however many passes fail
    // at once, and a failure to record the alerts leaves it unclaimed for the next pass.
    const written = await prisma().$transaction(async (tx) => {
      const claimed = await tx.household.updateMany({
        where: { id: currentHouseholdId(), syncTroubleAlertedAt: null },
        data: { syncTroubleAlertedAt: now },
      });
      // Read again inside: a switch turned off since has already dropped what was waiting.
      if (!claimed.count || !(await relayEnabled(tx))) return 0;
      return writeEvents("sync.down", await recipients("sync.down", now, tx), {}, now, tx);
    });
    if (written) wakeAlertSender();
  } catch (error) {
    warn(error);
  }
}

/**
 * The relay took a phone's trouble alert while a pass that reached the gateway was clearing the
 * outage, and so deleting that alert as never sent: the phone heard sync was down, so it hears it is
 * back, unless a new outage has already been told.
 */
export async function recordSyncBackFor(deviceId: string, now = new Date()): Promise<void> {
  try {
    const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() }, select: { alertsRelayEnabled: true, syncTroubleAlertedAt: true } });
    if (!household?.alertsRelayEnabled || household.syncTroubleAlertedAt) return;
    if (!(await recipients("sync.up", now)).includes(deviceId)) return;
    await writeEvents("sync.up", [deviceId], {}, now);
  } catch (error) {
    warn(error);
  }
}

/**
 * A child asked for more time (FamilyFi Me): every phone that takes asks hears it, and the first
 * parent to answer in the app answers it. Made by the ask's request, not a sync pass, and like every
 * producer it reads and writes nothing on the gateway.
 */
export async function recordAsk(
  ask: { id: string; groupId: string; groupName: string; thingName?: string; about: "pause" | "rule"; ruleName?: string; minutes?: number; windowFrom?: Date; blockEnd?: Date },
  now = new Date(),
): Promise<void> {
  try {
    if (!(await relayEnabled())) return;
    const detail: AskData = {
      g: ask.groupId,
      n: ask.groupName,
      ...(ask.thingName ? { t: ask.thingName } : {}),
      a: ask.about,
      ...(ask.ruleName ? { r: ask.ruleName } : {}),
      ...(ask.minutes ? { m: ask.minutes } : {}),
      ...(ask.windowFrom ? { w: Math.floor(ask.windowFrom.getTime() / 1000) } : {}),
      ...(ask.blockEnd ? { e: Math.floor(ask.blockEnd.getTime() / 1000) } : {}),
      i: ask.id,
    };
    await writeEvents("ask.new", await recipients("ask.new", now), detail, now);
  } catch (error) {
    warn(error);
  }
}

/**
 * A child's phone said its Screen Time permission, on until now, is no longer: every phone that takes
 * `me.protection` hears it. Made by that phone's request; like every producer it reads and writes
 * nothing on the gateway.
 */
export async function recordMeProtectionLost(phone: { phone: string; group: { id: string; name: string } | null }, now = new Date()): Promise<void> {
  try {
    if (!(await relayEnabled())) return;
    const detail: MePhoneData = { p: phone.phone, ...(phone.group ? { g: phone.group.id, n: phone.group.name } : {}) };
    await writeEvents("me.protection", await recipients("me.protection", now), detail, now);
  } catch (error) {
    warn(error);
  }
}

/**
 * A child's phone reported rules Screen Time refused that its last report did not (`ruleIds`): every
 * phone that takes `me.routine` hears it, once for that report, even if the phone sends it twice.
 * One alert a report, however many rules it refused: the once-key covers the whole set, the alert
 * names one, `ruleName` (the first the child's Screen Time card lists, which the caller resolves on
 * the server; never what the phone says), and the card lists them all. Rule names are at most
 * `MAX_RULE_NAME` characters, so the sealed alert stays small. Made by that phone's request.
 */
export async function recordMeRoutineRefused(
  phone: { id: string; phone: string; group: { id: string; name: string } | null },
  report: { appliedAt: string; ruleIds: string[]; ruleName?: string },
  now = new Date(),
): Promise<void> {
  try {
    if (!report.ruleIds.length || !(await relayEnabled())) return;
    const detail: MeRoutineData = { p: phone.phone, ...(phone.group ? { g: phone.group.id, n: phone.group.name } : {}), ...(report.ruleName ? { r: report.ruleName } : {}) };
    const once = `${phone.id}:${report.appliedAt}:${[...report.ruleIds].sort().join(",")}`;
    await writeEvents("me.routine", await recipients("me.routine", now), detail, now, undefined, once);
  } catch (error) {
    warn(error);
  }
}

/**
 * The sync pass's sweep: a child's phone, still paired, not heard from for `ME_QUIET_AFTER_MS` has gone
 * quiet, and parents' phones hear it once (`me.quiet`). Its next request clears the mark (src/server/auth.ts),
 * so a phone that goes quiet again is told again. The mark is set even while the relay is off, so
 * turning the relay on never tells of an old quiet spell.
 */
export async function recordQuietMePhones(now = new Date()): Promise<void> {
  try {
    const cutoff = new Date(now.getTime() - ME_QUIET_AFTER_MS);
    const quiet = await prisma().pairedDevice.findMany({
      where: { clientType: "me", revokedAt: null, quietAlertedAt: null, lastSeenAt: { lt: cutoff } },
      select: { id: true, displayName: true, group: { select: { id: true, name: true } } },
    });
    if (!quiet.length) return;
    const relay = await relayEnabled();
    const phones = relay ? await recipients("me.quiet", now) : [];
    let written = 0;
    for (const device of quiet) {
      const detail: MePhoneData = { p: device.displayName, ...(device.group ? { g: device.group.id, n: device.group.name } : {}) };
      // Marked with its alerts in one transaction, and only if no one else marked it and it is still
      // quiet: two passes never tell it twice, a phone heard from meanwhile is not told as quiet, and
      // alerts that fail to record leave it unmarked for the next pass.
      written += await prisma().$transaction(async (tx) => {
        const marked = await tx.pairedDevice.updateMany({ where: { id: device.id, quietAlertedAt: null, lastSeenAt: { lt: cutoff } }, data: { quietAlertedAt: now } });
        return marked.count ? writeEvents("me.quiet", phones, detail, now, tx) : 0;
      });
    }
    if (written) wakeAlertSender();
  } catch (error) {
    warn(error);
  }
}

/** `phones` less those already told `kind` `perHour` times in the last hour. */
async function underHourlyCap(kind: AlertKind, phones: string[], perHour: number, now: Date): Promise<string[]> {
  if (!phones.length) return phones;
  const recent = await prisma().alertEvent.groupBy({
    by: ["deviceId"],
    where: { kind, deviceId: { in: phones }, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
    _count: { _all: true },
  });
  const capped = new Set(recent.filter((row) => row._count._all >= perHour).map((row) => row.deviceId));
  return phones.filter((phone) => !capped.has(phone));
}

/**
 * A Checkup finding that just appeared (`isNew`), or changed what it is about, as `upsertFinding`
 * wrote it.
 */
export type AppearedFinding = { check: string; problem: boolean; isNew: boolean; details: unknown };

/**
 * Checkup findings that appeared or changed since they were last seen: a changed rule
 * (`gateway.changed`, one alert per rule, each time UniFi changes it), a newer FamilyFi
 * (`update.ready`, each newer one), and the other problems (`checkup.problem`, one alert for all of
 * a run's), only those that were not found before: a problem that changes, as a device with a private
 * address joining or leaving, or a leftover policy removed, is not news. Notes are never told. `firstRun` is the
 * household's first checkup, whose findings are all new: its problems are not told, as a household's
 * first sync tells of no new devices. Never throws into the checkup that calls it.
 */
export async function recordCheckupFindings(appeared: AppearedFinding[], options: { firstRun?: boolean; now?: Date } = {}): Promise<void> {
  if (!appeared.length) return;
  const now = options.now ?? new Date();
  try {
    if (!(await relayEnabled())) return;
    for (const finding of appeared.filter((row) => row.check === "gateway_drift")) {
      const drift = (finding.details as { drift?: { rule?: { name?: unknown } } } | null)?.drift;
      const name = typeof drift?.rule?.name === "string" ? drift.rule.name.trim() : "";
      const detail: GatewayChangedData = name ? { r: name } : {};
      await writeEvents("gateway.changed", await underHourlyCap("gateway.changed", await recipients("gateway.changed", now), CHECKUP_ALERTS_PER_HOUR, now), detail, now);
    }
    const update = appeared.find((row) => row.check === "update_available");
    if (update) {
      const version = (update.details as { latestVersion?: unknown } | null)?.latestVersion;
      const detail: UpdateData = typeof version === "string" && version ? { v: version } : {};
      // Once a release: Checkup, its nav badge and the sync pass may each read the check at once.
      await writeEvents("update.ready", await recipients("update.ready", now), detail, now, undefined, detail.v ?? "unknown");
    }
    const problems = appeared.filter((row) => row.problem && row.isNew && row.check !== "update_available" && row.check !== "gateway_drift");
    if (problems.length && !options.firstRun) {
      const detail: CheckupProblemData = { n: problems.length };
      await writeEvents("checkup.problem", await underHourlyCap("checkup.problem", await recipients("checkup.problem", now), CHECKUP_ALERTS_PER_HOUR, now), detail, now);
    }
  } catch (error) {
    warn(error);
  }
}

/** FamilyFi installed the update an administrator or the schedule asked for, and now runs `version`. */
export async function recordUpdateInstalled(version: string, now = new Date()): Promise<void> {
  try {
    if (!(await relayEnabled())) return;
    const detail: UpdateData = version ? { v: version } : {};
    await writeEvents("update.installed", await recipients("update.installed", now), detail, now);
  } catch (error) {
    warn(error);
  }
}

/**
 * A parent answered a child's ask: the phone that asked hears it (`ask.answered`), if it registered
 * for it and is still signed in. Made by the parent's own write; reads and writes nothing on the gateway.
 * Names too long to send leave only the answer and who gave it.
 */
export async function recordAskAnswered(
  deviceId: string,
  detail: AskAnsweredData,
  now = new Date(),
  claim?: (tx: Db) => Promise<boolean>,
): Promise<boolean> {
  const data: AskAnsweredData = pushFits("ask.answered", detail, now) ? detail : { a: detail.a, ...(detail.b ? { b: detail.b } : {}) };
  try {
    // The answer is marked told with its alert in one transaction, so a failure to record the alert
    // leaves it to be told by the next sweep.
    const written = await prisma().$transaction(async (tx) => {
      if (claim && !(await claim(tx))) return 0;
      if (!(await relayEnabled(tx))) return 0;
      const takes = await recipients("ask.answered", now, tx);
      return takes.includes(deviceId) ? writeEvents("ask.answered", [deviceId], data, now, tx) : 0;
    });
    if (written) wakeAlertSender();
    return true;
  } catch (error) {
    warn(error);
    return false;
  }
}

/**
 * Whether a push of this kind with this data, sealed as the sender seals it, is short enough to
 * send: the same envelope with an id and time as long as a real one's, under a throwaway key.
 */
function pushFits(kind: AlertKind, data: Record<string, unknown>, now: Date): boolean {
  try {
    encryptAlert(randomBytes(ALERT_KEY_BYTES), {
      v: ALERT_FORMAT,
      i: randomToken(EVENT_ID_BYTES),
      t: Math.floor(now.getTime() / 1000),
      k: kind,
      d: data,
    });
    return true;
  } catch {
    return false;
  }
}

const routineLists = async () => {
  const [groups, rules] = await Promise.all([listGroups(), listRules()]);
  return { groups, rules };
};

/**
 * A child's routine pattern now, as their phone is sent it; null for a group that isn't a family
 * member's. `lists`, the household's groups and rules, when the caller has read them already. `device`
 * is the one the phone runs on: what it does apart from its group (`Device.overrides`) is in its
 * pattern, as it is in what the phone reads (child-day.ts).
 */
export async function routinePatternFor(
  groupId: string,
  now: Date,
  lists?: Awaited<ReturnType<typeof routineLists>>,
  device: Pick<Device, "overrides"> | null = null,
): Promise<RoutinePattern | null> {
  const { groups, rules } = lists ?? (await routineLists());
  const group = groups.find((item) => item.id === groupId && item.kind === "family");
  if (!group) return null;
  const own = device?.overrides ? asPhoneGroup(device, group, rules, now) : { group, rules };
  return routinePatternOf({ ...own, screenTime: await readScreenTime(groupId, true), now });
}

/**
 * The sync pass's sweep for children's routines: each FamilyFi Me phone that takes `routine.changed`
 * (it registers for it only with its main house) gets one push when its child's routine pattern is
 * not what it was last sent, less overrides that have since ended. The pattern sent is kept as
 * `routineSent`, and when, in whole seconds, as `routineSentAt` (the alert's `createdAt`), with the alert in one transaction and only if no other
 * sweep sent one meanwhile. Nothing is marked sent while the relay is off, so turning it on sends
 * the routine as it is then. A push too large even without its routines is not written; the phone
 * reads its routine when it next opens. Reads and writes nothing on the gateway.
 */
export async function recordRoutineChanges(now = new Date()): Promise<void> {
  try {
    if (!(await relayEnabled())) return;
    const takes = await recipients("routine.changed", now);
    if (!takes.length) return;
    const phones = await prisma().pairedDevice.findMany({
      where: { id: { in: takes }, clientType: "me", groupId: { not: null } },
      select: { id: true, groupId: true, routineSent: true, routineSentAt: true },
    });
    if (!phones.length) return;
    const lists = await routineLists();
    const patterns = new Map<string, RoutinePattern | null>();
    const patternOf = async (phoneId: string, groupId: string): Promise<RoutinePattern | null> => {
      const device = await askingDevice(phoneId, groupId);
      if (device?.overrides) return routinePatternFor(groupId, now, lists, device);
      if (!patterns.has(groupId)) patterns.set(groupId, await routinePatternFor(groupId, now, lists));
      return patterns.get(groupId)!;
    };
    // Whole seconds, as the envelope's `t` and the phone's `appliedAt` are, so the two compare exactly.
    const sentAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
    let written = 0;
    for (const phone of phones) {
      // One phone's failure leaves the others to be sent.
      try {
        const pattern = await patternOf(phone.id, phone.groupId!);
        if (!pattern || !needsPush((phone.routineSent as RoutinePattern | null) ?? null, pattern, now)) continue;
        const push = routinePushOf(pattern, (candidate) => pushFits("routine.changed", candidate, sentAt));
        if (!push.routines && !pushFits("routine.changed", push, sentAt)) {
          console.warn("Phone alerts: a routine change is too large to send; the phone reads it when it opens.");
          continue;
        }
        written += await prisma().$transaction(async (tx) => {
          const marked = await tx.pairedDevice.updateMany({
            where: { id: phone.id, routineSentAt: phone.routineSentAt },
            data: { routineSent: pattern as unknown as Prisma.InputJsonObject, routineSentAt: sentAt },
          });
          return marked.count ? writeEvents("routine.changed", [phone.id], push as unknown as Prisma.InputJsonObject, sentAt, tx) : 0;
        });
      } catch (error) {
        warn(error);
      }
    }
    if (written) wakeAlertSender();
  } catch (error) {
    warn(error);
  }
}
