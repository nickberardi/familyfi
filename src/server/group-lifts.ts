import { RuleKind, RuleLiftKind, RuleMode, RuleScope, type Rule } from "@prisma/client";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID } from "@/lib/rules";
import { extendSuspensionUntil } from "@/lib/schedule";
import { answerAsks, endEarlierUnblockYes, settleWaiting } from "./asks";
import { enqueueChange } from "./changes";
import { prisma, withTransaction } from "./db";
import { type EndedAlone, endDevicesOwn } from "./device-overrides";
import { BREAK_CLEARED, blockRuleOf, groupInclude, type GroupWithRules, lifted, pauseOf, publicGroup, sessionActor } from "./groups";
import { ApiError } from "./http";
import { loadHousehold } from "./household";
import type { LiftTarget } from "./lift-bodies";
import { futureUntil, GROUP_LIFT_CLEARED, lockGroup, pauseChanged } from "./rule-lifts";
import { activeWindowsEnd, presentRules, ruleInclude, ruleInternetWindows } from "./rules";
import { pauseRuleName } from "./unifi/names";
import { unblockTargets } from "./unblock-targets";

/*
 * A group's four verbs. `block` pauses all its internet, through the group's hidden always-on block
 * rule. `unblock` lifts whatever blocks it now, or with a rule's id that rule alone. `resume` ends
 * the block, the unblock or one rule's lift, and `extend` gives one of them more time. Each lift is
 * the group's own (`RuleGroup`), so the rule is unchanged for everyone else, and each verb ends what
 * the group's devices do on their own.
 */

/** The reserved rule id a device's own block is shown under (`Device.overrides`): all its internet. */
export const INTERNET_RULE_ID = "internet";

const BLOCK_CLEARED = { enabled: false, expiresAt: null, blockedByAccountId: null, blockedByName: null, ...BREAK_CLEARED };

/** Lock DNS and Block countries protect the group and never block it, so an unblock leaves them out. */
const PROTECTIONS = [LOCK_DNS_RULE_ID, COUNTRIES_RULE_ID];

type Session = Parameters<typeof sessionActor>[0];
/** `answering`: the ask this answers, already taken as yes (`answerAsk`), which the verb must not end as an earlier one. */
type Options = { answering?: string };

/** What a verb decides from, read under its locks. `seen` is the group as it was when the request arrived. */
type Held = { group: GroupWithRules; seen: GroupWithRules; ended: EndedAlone; now: Date; timezone: string };

/**
 * Writes `pause` to the group's hidden pause rule, made switched off when the group was never paused,
 * and returns its id. With no `pause` the rule stays as it is, but for its name.
 */
export async function savePauseRule(group: GroupWithRules, pause: Partial<Pick<Rule, keyof typeof BLOCK_CLEARED>> = {}): Promise<string> {
  const data = { ...pause, name: pauseRuleName(group) };
  const { id } = await prisma().rule.upsert({
    where: { systemGroupId: group.id },
    update: data,
    create: {
      enabled: false,
      ...data,
      kind: RuleKind.internet,
      scope: RuleScope.group,
      mode: RuleMode.always,
      systemGroupId: group.id,
      groups: { create: { groupId: group.id } },
    },
    select: { id: true },
  });
  return id;
}

/**
 * Runs one verb on a group, in one transaction with its change. Its devices' own go first, so an ask
 * about one is judged without them; a refusal rolls that back. `work` returns the ids of the rules it
 * lifted or put back for the group, which the answer carries.
 */
async function onGroup(session: Session, groupId: string, scope: string, { answering }: Options, work: (held: Held) => Promise<string[]>) {
  const read = () => prisma().group.findUnique({ where: { id: groupId }, include: groupInclude });
  const seen = await read();
  if (!seen) throw groupNotFound();
  return withTransaction(async () => {
    await lockGroup(groupId);
    const ended = await endDevicesOwn(groupId);
    // An earlier yes to unblock a device is over, before this can answer the ask that waits now.
    if (ended.blocked || ended.unblocked) await endEarlierUnblockYes(groupId, answering);
    const group = await read();
    if (!group) throw groupNotFound();
    const { timezone } = await loadHousehold();
    const now = new Date();
    const changed = await work({ group, seen, ended, now, timezone });
    await settleWaiting(session, groupId, ended);

    const fresh = await prisma().group.findUniqueOrThrow({ where: { id: groupId }, include: groupInclude });
    const rules = changed.length ? await prisma().rule.findMany({ where: { id: { in: changed } }, include: ruleInclude, orderBy: { createdAt: "asc" } }) : [];
    const change = await enqueueChange(scope);
    return { group: publicGroup(fresh, timezone, now), rules: await presentRules(rules), change };
  });
}

function groupNotFound(): ApiError {
  return new ApiError(404, "not_found", "Group not found.");
}

/** Lifts one rule for the group until `until`, or until resumed. */
async function liftLink(session: Session, groupId: string, ruleId: string, kind: RuleLiftKind, until: Date | null): Promise<void> {
  const actor = sessionActor(session);
  await prisma().ruleGroup.update({
    where: { ruleId_groupId: { ruleId, groupId } },
    data: { pauseActive: true, pauseUntil: until, pauseKind: kind, pausedByAccountId: actor.accountId, pausedByName: actor.name },
  });
}

type RuleLink = GroupWithRules["rules"][number];

/** One of the group's rules, by id; never its hidden pause rule. */
function ruleLinkOf(group: GroupWithRules, ruleId: string): RuleLink {
  const link = group.rules.find((item) => item.ruleId === ruleId && item.rule.systemGroupId === null);
  if (!link) throw new ApiError(404, "not_found", "That group does not have this rule.");
  return link;
}

/** Blocks all the group's internet, until `until` or until someone resumes it. Replaces a block it had, and an unblock of its internet rules. */
export async function blockGroup(session: Session, groupId: string, body: { until?: string | null }) {
  return onGroup(session, groupId, "block", {}, async ({ group, now }) => {
    const actor = sessionActor(session);
    // A new block has no break.
    await savePauseRule(group, { enabled: true, expiresAt: futureUntil(body.until, now), blockedByAccountId: actor.accountId, blockedByName: actor.name, ...BREAK_CLEARED });
    const allowed = group.rules.filter((link) => link.rule.kind === RuleKind.internet && link.rule.systemGroupId === null && link.pauseActive && link.pauseKind === RuleLiftKind.allow);
    const ruleIds = await clearLifts(groupId, allowed);
    await endEarlierUnblockYes(groupId);
    return ruleIds;
  });
}

async function clearLifts(groupId: string, links: RuleLink[]): Promise<string[]> {
  const ruleIds = links.map((link) => link.ruleId);
  if (ruleIds.length) await prisma().ruleGroup.updateMany({ where: { groupId, ruleId: { in: ruleIds } }, data: GROUP_LIFT_CLEARED });
  return ruleIds;
}

/**
 * Unblocks a group: whatever blocks it now stops, for this group alone, except an always-on category,
 * app or website rule (`standingRule`), which stays on unless it is its Block button default. Its own
 * block ends, and each rule blocking it now is lifted until its active windows end, or every rule it
 * has until `until`. With `ruleId`, only that rule is lifted, and nothing else changes.
 */
export async function unblockGroup(session: Session, groupId: string, body: { ruleId?: string; until?: string | null }, options: Options = {}) {
  if (body.ruleId !== undefined) return liftGroupRule(session, { groupId, ruleId: body.ruleId, kind: RuleLiftKind.pause }, body, options);
  return onGroup(session, groupId, "unblock", options, async ({ group, ended, now, timezone }) => {
    const { blockedByPause, candidates, ends } = unblockTargets(group, now, timezone);
    const requested = futureUntil(body.until, now);
    // By default only the rules blocking now, each until its own windows end; given a time, every rule.
    const targets = candidates.filter(({ rule }) => body.until !== undefined || ends.get(rule.id) !== undefined);
    if (targets.length === 0 && !blockedByPause && !ended.blocked) throw new ApiError(409, "not_blocked", "Nothing is blocking this group now.");
    for (const { rule } of targets) {
      await liftLink(session, groupId, rule.id, RuleLiftKind.allow, body.until === undefined ? (ends.get(rule.id) ?? null) : requested);
    }
    await prisma().rule.updateMany({ where: { systemGroupId: groupId, enabled: true }, data: BLOCK_CLEARED });
    // A newer unblock: an earlier yes to unblock is over. What a child asked about that this lifted is
    // answered yes: an ask to unblock once nothing blocks the group, and one for time off a lifted rule.
    const ruleIds = targets.map(({ rule }) => rule.id);
    if (blockedByPause || (group.blockButtonRuleId && ruleIds.includes(group.blockButtonRuleId))) await endEarlierUnblockYes(groupId, options.answering);
    await answerAsks(session, groupId, { pause: true, ruleIds });
    return ruleIds;
  });
}

/**
 * Lifts one rule for the group alone. With no `until`, until the rule's active windows end, which an
 * always-on rule's never do; null, until resumed. `kind` is `pause` for a parent's own lift and
 * `allow` for a yes to a child's ask for time off the rule.
 */
export async function liftGroupRule(
  session: Session,
  target: { groupId: string; ruleId: string; kind: RuleLiftKind },
  body: { until?: string | null },
  options: Options = {},
) {
  const { groupId, ruleId, kind } = target;
  return onGroup(session, groupId, "unblock", options, async ({ group, now, timezone }) => {
    const { rule } = ruleLinkOf(group, ruleId);
    if (!rule.enabled) throw ruleOff();
    await liftLink(session, groupId, ruleId, kind, body.until === undefined ? ruleEnd(rule, now, timezone) : futureUntil(body.until, now));
    await buttonRuleChanged(group, ruleId, options);
    await answerAsks(session, groupId, { ruleIds: [ruleId] });
    return [ruleId];
  });
}

/** When the windows of a rule that blocks now end; null for an always-on rule. */
export function ruleEnd(rule: Parameters<typeof ruleInternetWindows>[0], now: Date, timezone: string): Date | null {
  const end = activeWindowsEnd(ruleInternetWindows(rule), now, timezone);
  if (end === undefined) throw new ApiError(409, "not_in_window", "This rule is not blocking now.");
  return end;
}

export function ruleOff(): ApiError {
  return new ApiError(409, "rule_off", "This rule is off.");
}

/** A Thing's Block button rule lifted or put back unblocks or blocks it anew: an earlier yes to unblock it is over. */
async function buttonRuleChanged(group: GroupWithRules, ruleId: string, { answering }: Options = {}): Promise<void> {
  if (group.kind === "things" && group.blockButtonRuleId === ruleId) await endEarlierUnblockYes(group.id, answering);
}

/**
 * Ends the group's block, its unblock, or one rule's lift, whichever kind of lift that is. Its unblock
 * is every rule it lifted and a break in its block, so the block applies again at once. With nothing to
 * end, nothing changes.
 */
export async function resumeGroup(session: Session, groupId: string, target: LiftTarget, options: Options = {}) {
  return onGroup(session, groupId, "resume", options, async ({ group }) => {
    if (target.ruleId !== undefined) {
      const link = ruleLinkOf(group, target.ruleId);
      if (!link.pauseActive) return [];
      await buttonRuleChanged(group, link.ruleId, options);
      return clearLifts(groupId, [link]);
    }
    if (target.of === "block") {
      const resumed = await prisma().rule.updateMany({ where: { systemGroupId: groupId, enabled: true }, data: BLOCK_CLEARED });
      if (resumed.count) {
        await endEarlierUnblockYes(groupId, options.answering);
        await answerAsks(session, groupId, { pause: true });
      }
      return [];
    }
    const ruleIds = await clearLifts(groupId, unblockLinks(group).filter((link) => link.pauseActive));
    const unbroken = await prisma().rule.updateMany({ where: { systemGroupId: groupId, enabled: true, pauseActive: true }, data: BREAK_CLEARED });
    if (ruleIds.length || unbroken.count) await endEarlierUnblockYes(groupId, options.answering);
    return ruleIds;
  });
}

/** The group's rules its unblock lifted. */
function unblockLinks(group: GroupWithRules): RuleLink[] {
  return group.rules.filter((link) => link.rule.systemGroupId === null && !PROTECTIONS.includes(link.ruleId) && link.pauseKind === RuleLiftKind.allow);
}

/**
 * Adds `minutes` to the group's block, its unblock, or one rule's lift. An unblock's timed lifts all
 * get one new end, the latest plus `minutes`, so the group blocks again all at once. Only over what the
 * request saw: a second parent's More time that waited for the first is refused, not added on top.
 */
export async function extendGroup(session: Session, groupId: string, body: LiftTarget & { minutes: number }) {
  return onGroup(session, groupId, "extend", {}, async ({ group, seen, now }) => {
    const add = body.minutes * 60_000;
    if (body.of === "block") {
      const block = blockRuleOf(seen);
      if (!block || !pauseOf(block, now).set) throw new ApiError(409, "not_paused", "Extend requires an active block.");
      if (!block.expiresAt) throw new ApiError(409, "indefinite", "A block with no end time has nothing to extend.");
      const written = await prisma().rule.updateMany({
        where: { id: block.id, enabled: true, expiresAt: block.expiresAt },
        data: { expiresAt: extendSuspensionUntil(block.expiresAt, now, add) },
      });
      if (written.count === 0) throw pauseChanged();
      return [];
    }

    const { ruleId } = body;
    if (ruleId !== undefined && !ruleLinkOf(group, ruleId).rule.enabled) throw ruleOff();
    const liftsOf = (from: GroupWithRules) => (ruleId === undefined ? unblockLinks(from) : from.rules.filter((link) => link.ruleId === ruleId)).filter((link) => lifted(link, now));
    const before = liftsOf(seen);
    if (before.length === 0) throw new ApiError(409, "not_unblocked", "Extend requires an active unblock.");
    const timed = before.filter((link) => link.pauseUntil !== null);
    if (timed.length === 0) throw new ApiError(409, "indefinite", "An unblock with no end time has nothing to extend.");
    const key = (links: RuleLink[]) => links.map((link) => `${link.ruleId}@${link.pauseKind}@${link.pauseUntil?.getTime() ?? ""}`).sort().join(",");
    if (key(liftsOf(group)) !== key(before)) throw pauseChanged();
    const latest = new Date(Math.max(...timed.map((link) => link.pauseUntil!.getTime())));
    const ruleIds = timed.map((link) => link.ruleId);
    await prisma().ruleGroup.updateMany({ where: { groupId, ruleId: { in: ruleIds } }, data: { pauseUntil: extendSuspensionUntil(latest, now, add) } });
    return ruleIds;
  });
}

/**
 * Gives the group's block a break, a parent's yes to a child's ask for that long: it stops blocking
 * until `until` and blocks again after, until its own end. At or past that end it simply ends.
 */
export async function breakGroupBlock(session: Session, groupId: string, until: Date, options: Options) {
  return onGroup(session, groupId, "unblock", options, async ({ group, now }) => {
    const block = blockRuleOf(group);
    if (!block || !pauseOf(block, now).set) throw new ApiError(409, "not_blocked", "Nothing is blocking this group now.");
    const actor = sessionActor(session);
    const over = block.expiresAt !== null && until >= block.expiresAt;
    await prisma().rule.update({
      where: { id: block.id },
      data: over ? BLOCK_CLEARED : { pauseActive: true, pauseUntil: until, pausedByAccountId: actor.accountId, pausedByName: actor.name },
    });
    await endEarlierUnblockYes(groupId, options.answering);
    await answerAsks(session, groupId, { pause: true });
    return [];
  });
}
