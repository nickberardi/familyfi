import { GroupKind, Prisma, RuleLiftKind } from "@prisma/client";
import { z } from "zod";
import { mapLimited } from "@/lib/concurrency";
import { QUARANTINE_RULE_ID, type BuiltInRule } from "@/lib/rules";
import { extendSuspensionUntil, isSuspended } from "@/lib/schedule";
import { answerAsks, endEarlierUnblockYes } from "./asks";
import { enqueueChange } from "./changes";
import { deviceScopeRefusal } from "./auth";
import { prisma, withTransaction } from "./db";
import { demoLocked } from "./demo";
import { sessionActor } from "./groups";
import { loadHousehold } from "./household";
import { ApiError, ResponseRefusal } from "./http";
import {
  builtInRule,
  householdNetworkScope,
  isQuarantineRule,
  lockHousehold,
  presentRule,
  refusingRuleInput,
  ruleInclude,
  ruleNotFound,
  type RuleUpdateBody,
  type RuleWithWindows,
  saveBuiltInRule,
  saveRule,
  setQuarantineEnforced,
  validateRule,
} from "./rules";
import { clientForHousehold, connectionIdentity } from "./unifi/connection";
import { GATEWAY_CONCURRENCY } from "./unifi/networks";
import { currentHouseholdId } from "./household-context";

import { deleteRuleFilterValues } from "./plugin-values";

/**
 * What an extend answers when its pause or unblock changed after the extend read it, such as a
 * second parent's extend or a pause made indefinite: nothing was extended (docs/api.md).
 */
export function pauseChanged(): ApiError {
  return new ApiError(409, "pause_changed", "This changed while it was being extended. Check its time and try again.");
}

/** What ends a rule's pause for everyone. */
export const RULE_PAUSE_CLEARED = { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null };

/** What ends a rule's lift for one group. */
export const GROUP_LIFT_CLEARED = { ...RULE_PAUSE_CLEARED, pauseKind: RuleLiftKind.pause };

/** A verb's `until`: null for no end, and refused when it is already past. */
export function futureUntil(value: string | null | undefined, now: Date): Date | null {
  if (!value) return null;
  const until = new Date(value);
  if (until.getTime() <= now.getTime()) throw new ApiError(400, "invalid_request", "until must be in the future.");
  return until;
}

/**
 * Holds what a group's verb writes, in the order a device's verbs take it: household, group, its
 * devices by id, then each of its rules (`lockRules`), since a verb on one rule ends what its devices do on
 * their own on every rule. Its devices' own rows are written after.
 */
export async function lockGroup(groupId: string): Promise<void> {
  await lockHousehold(prisma());
  await prisma().$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE`;
  await prisma().$queryRaw`SELECT "id" FROM "Device" WHERE "groupId" = ${groupId} ORDER BY "id" FOR UPDATE`;
  await lockRules(groupId, {});
}

/**
 * Holds the group's rules `which` picks, in id order, each with its cover of the group, so none is
 * deleted or leaves the group meanwhile. One already gone is not in the reads that follow.
 */
export async function lockRules(groupId: string, which: Prisma.RuleWhereInput): Promise<void> {
  const links = await prisma().ruleGroup.findMany({ where: { groupId, rule: which }, select: { ruleId: true }, orderBy: { ruleId: "asc" } });
  for (const { ruleId } of links) {
    await prisma().$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${ruleId} FOR KEY SHARE`;
    await prisma().$queryRaw`SELECT "ruleId" FROM "RuleGroup" WHERE "ruleId" = ${ruleId} AND "groupId" = ${groupId} FOR NO KEY UPDATE`;
  }
}

type Session = Parameters<typeof sessionActor>[0];

/** Pauses a rule for everyone it covers, until `until` or until resumed. */
export async function pauseRule(session: Session, ruleId: string, body: { until?: string | null }) {
  return onRule(ruleId, "pause", async (rule) => {
    await requireOn(rule);
    const actor = sessionActor(session);
    const data = { pauseActive: true, pauseUntil: futureUntil(body.until, new Date()), pausedByAccountId: actor.accountId, pausedByName: actor.name };
    await prisma().rule.update({ where: { id: ruleId }, data });
    await buttonRuleChanged(rule);
    // A pause lifts the rule: a child's waiting ask about it is answered.
    await answerAsks(session, null, { ruleIds: [ruleId] });
  });
}

/** Ends a rule's pause for everyone. A lift one group has of its own stays. */
export async function resumeRule(ruleId: string) {
  return onRule(ruleId, "resume", async (rule) => {
    if (!rule.pauseActive) return;
    await prisma().rule.update({ where: { id: ruleId }, data: RULE_PAUSE_CLEARED });
    await buttonRuleChanged(rule);
  });
}

/** Adds `minutes` to a rule's timed pause. */
export async function extendRule(ruleId: string, minutes: number) {
  return onRule(ruleId, "extend", async (rule) => {
    await requireOn(rule);
    const now = new Date();
    // A pause that has ended is over, whether or not sync has cleared it yet.
    if (!isSuspended({ active: rule.pauseActive, until: rule.pauseUntil }, now)) throw new ApiError(409, "not_paused", "Extend requires an active pause.");
    if (!rule.pauseUntil) throw new ApiError(409, "indefinite", "A pause with no end time has nothing to extend.");
    // Only over the pause it read: another write that landed meanwhile refuses this one.
    const written = await prisma().rule.updateMany({
      where: { id: ruleId, pauseActive: true, pauseUntil: rule.pauseUntil },
      data: { pauseUntil: extendSuspensionUntil(rule.pauseUntil, now, minutes * 60_000) },
    });
    if (written.count === 0) throw pauseChanged();
  });
}

async function onRule(ruleId: string, scope: string, work: (rule: RuleWithWindows) => Promise<void>) {
  const rule = await prisma().rule.findUnique({ where: { id: ruleId }, include: ruleInclude });
  if (!rule || rule.systemGroupId) throw ruleNotFound();
  await work(rule);
  const fresh = await prisma().rule.findUniqueOrThrow({ where: { id: ruleId }, include: ruleInclude });
  const change = await enqueueChange(scope);
  return { rule: await presentRule(fresh), change };
}

async function requireOn(rule: RuleWithWindows): Promise<void> {
  const enabled = isQuarantineRule(rule) ? (await loadHousehold()).quarantineEnforced : rule.enabled;
  if (!enabled) throw new ApiError(409, "rule_off", "This rule is off.");
}

/** A Thing's Block button rule paused or resumed unblocks or blocks it anew: an earlier yes to unblock it is over. */
async function buttonRuleChanged(rule: RuleWithWindows): Promise<void> {
  const groupIds = rule.groups.map((item) => item.groupId);
  const things = await prisma().group.findMany({ where: { id: { in: groupIds }, kind: GroupKind.things, blockButtonRuleId: rule.id }, select: { id: true } });
  await endEarlierUnblockYes(things.map((group) => group.id));
}

/** What editing or deleting a built-in rule answers, beyond what that rule lets change. */
function builtInError(which: BuiltInRule = "quarantine"): ApiError {
  return new ApiError(
    409,
    "rule_built_in",
    which === "dns"
      ? "Lock DNS is built in: it can be switched, paused and resumed, and what it applies to changed, but nothing else edited, and it cannot be deleted."
      : which === "countries"
        ? "Block countries is built in: its countries and what it applies to can change, and it can be switched, paused and resumed, but it can't be renamed, rescheduled or deleted."
        : "Quarantine is built in: it can be paused, extended and resumed, but not edited or deleted.",
  );
}

/**
 * Switches the built-in quarantine rule, which is the household's quarantine setting: the same
 * write as `PUT /settings/household` with `quarantineEnforced`, so demo mode refuses it too.
 * The guard checked the device's scope against the path as sent, where the id may be
 * percent-encoded; the scope is checked again here against the rule it names. `method` is the
 * request's: POST from `enable`, PATCH from an update.
 */
async function switchQuarantineRule(
  session: Parameters<typeof sessionActor>[0] & { device: { id: string; clientType: string; scope: string } | null },
  enabled: boolean,
  method: "POST" | "PATCH",
) {
  if (session.device) {
    const verb = method === "POST" ? "/enable" : "";
    const refused = deviceScopeRefusal(session.device, method, `/api/v1/rules/${QUARANTINE_RULE_ID}${verb}`);
    if (refused) throw new ResponseRefusal(refused);
  }
  const locked = demoLocked();
  if (locked) throw new ResponseRefusal(locked);
  await setQuarantineEnforced(enabled);
  const change = await enqueueChange("quarantine");
  const rule = await prisma().rule.findUniqueOrThrow({ where: { id: QUARANTINE_RULE_ID }, include: ruleInclude });
  return { rule: await presentRule(rule), change };
}

type SwitchSession = Parameters<typeof switchQuarantineRule>[0];

/** Turns a rule on or off. Off leaves its policies in place, disabled, and ends any pause on it; a group's pause is untouched. */
export async function switchRule(session: SwitchSession, id: string, enabled: boolean) {
  const existing = await prisma().rule.findUnique({ where: { id } });
  if (!existing || existing.systemGroupId) throw ruleNotFound();
  if (isQuarantineRule(existing)) return switchQuarantineRule(session, enabled, "POST");
  let rule;
  if (enabled) {
    // Lock DNS switched on with nothing picked covers every person, Block countries every group.
    const builtIn = builtInRule(existing);
    rule =
      builtIn === "dns" || builtIn === "countries"
        ? await saveBuiltInRule(builtIn, { enabled: true })
        : await prisma().rule.update({ where: { id }, data: { enabled: true }, include: ruleInclude });
  } else {
    rule = await prisma().rule.update({ where: { id }, data: { enabled: false, ...RULE_PAUSE_CLEARED }, include: ruleInclude });
  }
  const change = await enqueueChange("rule");
  return { rule: await presentRule(rule), change };
}

/**
 * Changes any field but the kind and scope. `windows` replaces the whole list: a window
 * sent with its `id` keeps its UniFi policy, one without an id is new, and a stored window
 * left out is removed with its policy.
 */
export async function updateRule(session: SwitchSession, id: string, patch: z.infer<typeof RuleUpdateBody>) {
  const existing = await prisma().rule.findUnique({ where: { id }, include: ruleInclude });
  if (!existing || existing.systemGroupId) throw ruleNotFound();
  const keys = Object.keys(patch).filter((key) => patch[key as keyof typeof patch] !== undefined);
  if (isQuarantineRule(existing)) {
    // Its switch is all that changes: anything else in the patch is an edit.
    if (keys.length !== 1 || patch.enabled === undefined) throw builtInError();
    return switchQuarantineRule(session, patch.enabled, "PATCH");
  }
  const builtIn = builtInRule(existing);
  if (builtIn === "dns" || builtIn === "countries") {
    // Its switch and what it applies to change, Block countries' countries and Lock DNS's Private Relay switch;
    // its name, kind and schedule are FamilyFi's.
    const allowed = ["enabled", "scope", "groupIds", "networkIds", ...(builtIn === "countries" ? ["countries"] : ["blockPrivateRelay"])];
    if (keys.length === 0 || keys.some((key) => !allowed.includes(key))) throw builtInError(builtIn);
    return refusingRuleInput(async () => {
      const rule = await saveBuiltInRule(builtIn, patch);
      const change = await enqueueChange("rule");
      return { rule: await presentRule(rule), change };
    });
  }
  if (patch.countries !== undefined) throw new ApiError(400, "invalid_request", "Only Block countries has countries.");
  if (patch.blockPrivateRelay !== undefined) throw new ApiError(400, "invalid_request", "Only Lock DNS turns off iCloud Private Relay.");
  if (patch.scope !== undefined && patch.scope !== existing.scope) {
    throw new ApiError(400, "invalid_request", "A rule's scope can't change. Make a new rule to cover something else.");
  }
  const current = await presentRule(existing);
  return refusingRuleInput(async () => {
    const input = await validateRule(
      {
        name: patch.name ?? current.name,
        kind: existing.kind,
        scope: existing.scope,
        groupIds: patch.groupIds ?? current.groupIds ?? [],
        networkIds: patch.networkIds ?? current.networkIds ?? [],
        enabled: patch.enabled ?? current.enabled,
        mode: patch.mode ?? current.mode,
        windows: (patch.windows ?? current.windows ?? []).map((window) => ({ ...window, name: window.name ?? "" })),
        useGeneratedName: patch.useGeneratedName ?? current.useGeneratedName,
        filterValues: patch.filterValues ?? current.filterValues ?? {},
      },
      // Unchanged networks were valid when saved; only a new list is checked against the site.
      patch.networkIds ? householdNetworkScope : async () => ({ scope: { manageAllNetworks: true, managedNetworkIds: [] } }),
    );
    const rule = await saveRule(input, id);
    const change = await enqueueChange("rule");
    return { rule: await presentRule(rule), change };
  });
}

/** Deletes a rule and its gateway policies, here rather than at the next sync pass. A built-in rule is never deleted. */
export async function deleteRule(id: string) {
  const existing = await prisma().rule.findUnique({
    where: { id },
    include: { policies: true },
  });
  if (!existing || existing.systemGroupId) throw ruleNotFound();
  const builtIn = builtInRule(existing);
  if (builtIn) throw builtInError(builtIn);
  // Delete recorded UniFi policies only (D3). Never touch a group's pause AppPolicy rows.
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  if (household && household.connectionStatus !== "unconfigured" && household.unifiSiteId) {
    try {
      const client = clientForHousehold(household);
      const identity = connectionIdentity(household);
      const siteId = household.unifiSiteId;
      const ids = existing.policies
        .filter((policy) => policy.connectionIdentity === identity && policy.siteId === siteId && policy.unifiPolicyId)
        .map((policy) => policy.unifiPolicyId!);
      // A few at a time, so a rule of many windows does not hold the request for each in turn.
      await mapLimited(ids, GATEWAY_CONCURRENCY, async (unifiPolicyId) => {
        try {
          await client.deletePolicy(siteId, unifiPolicyId);
        } catch {
          // Its applied creation record outlives the rule, so the next pass's orphan sweep deletes it.
        }
      });
    } catch {
      // Desired-state delete still proceeds; Sync will surface connection errors.
    }
  }
  await withTransaction(async () => {
    // Held short of the delete's own lock, so a device's verb that has its group can still take the rule
    // and finish: the groups are written before the rule and its cover go.
    await prisma().$queryRaw`SELECT "id" FROM "Rule" WHERE "id" = ${id} FOR NO KEY UPDATE`;
    // A group whose Block button stood for it goes back to all internet.
    await prisma().group.updateMany({ where: { blockButtonRuleId: id }, data: { blockButtonRuleId: null } });
    await prisma().rulePolicy.deleteMany({ where: { ruleId: id } });
    await prisma().rule.delete({ where: { id } });
    await deleteRuleFilterValues(prisma(), id);
  });
  return { change: await enqueueChange("rule") };
}
