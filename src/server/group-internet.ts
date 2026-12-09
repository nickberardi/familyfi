import { RuleKind, RuleLiftKind, RuleMode, RuleScope } from "@prisma/client";
import { extendSuspensionUntil } from "@/lib/schedule";
import { answerAsks, blockedBeyondPause, claimAsk, endEarlierUnblockYes, followPause, releaseAsk, tellAnsweredAsks } from "./asks";
import { isFullApp, isHomeAssistant } from "./device-scope";
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { BREAK_CLEARED, blockRuleOf, groupInclude, internetLinks, lifted, pauseOf, publicGroup, sessionActor } from "./groups";
import { ApiError } from "./http";
import { liftItem } from "./item-lifts";
import { CLEARED, liftRule, type LiftAction, type LiftBody } from "./rule-lifts";
import { activeWindowsEnd, askableWindows, ruleInternetWindows } from "./rules";
import { pauseRuleName } from "./unifi/names";
import { currentHouseholdId } from "./household-context";

/** The reserved `ruleId` for a group's built-in rule: "this group has internet". */
export const INTERNET_RULE_ID = "internet";

const BLOCK_CLEARED = { enabled: false, expiresAt: null, blockedByAccountId: null, blockedByName: null, ...BREAK_CLEARED };

/**
 * The five verbs on a group's built-in `internet` rule. They do to it what they do to any
 * rule: pause, resume and extend act on a pause, allow and disallow on an allowance. Only
 * the rule's polarity differs. Pausing "has internet" blocks all internet, through the
 * group's hidden always-on block rule, enabled until `until` or until resumed. Allowing
 * overrides the group's own internet rules, one lift each. Pause and allow replace each
 * other. `body` is what `readLiftBody` read. Resume with `until`, only as a parent's yes to a
 * child's ask (`answering`), gives the pause a break: it stops blocking until then and blocks again
 * after, until its own end; at or past that end it simply ends.
 */
export async function liftGroupInternet(
  session: Parameters<typeof sessionActor>[0],
  action: LiftAction,
  groupId: string,
  body: LiftBody,
  answering?: string,
) {
  const existing = await prisma().group.findUnique({ where: { id: groupId }, include: groupInclude });
  if (!existing) throw new ApiError(404, "not_found", "Group not found.");
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  const now = new Date();
  const actor = sessionActor(session);
  const block = blockRuleOf(existing);
  const { set } = pauseOf(block, now);
  const lifts = { groupId, rule: { kind: RuleKind.internet, systemGroupId: null } };
  const clearAllowances = () =>
    prisma().ruleGroup.updateMany({ where: { ...lifts, pauseActive: true, pauseKind: RuleLiftKind.allow }, data: CLEARED });

  const until = (requested: string | null | undefined): Date | null => {
    const value = requested ? new Date(requested) : null;
    if (value && value.getTime() <= now.getTime()) throw new ApiError(400, "invalid_request", "until must be in the future.");
    return value;
  };

  if (action === "pause") {
    const end = until(body.until);
    // A new pause has no break.
    const fields = { enabled: true, expiresAt: end, blockedByAccountId: actor.accountId, blockedByName: actor.name, ...BREAK_CLEARED };
    await prisma().$transaction(async (tx) => {
      const data = { ...fields, name: pauseRuleName(existing) };
      // Upserted on the unique group id, so two first pauses at once do not collide.
      await tx.rule.upsert({
        where: { systemGroupId: groupId },
        update: data,
        create: {
          ...data,
          kind: RuleKind.internet,
          scope: RuleScope.group,
          mode: RuleMode.always,
          systemGroupId: groupId,
          groups: { create: { groupId } },
        },
      });
      await tx.ruleGroup.updateMany({ where: { ...lifts, pauseActive: true, pauseKind: RuleLiftKind.allow }, data: CLEARED });
    });
    await endEarlierUnblockYes(groupId);
    await followPause(groupId);
  } else if (action === "resume" && body.until) {
    // A break, never a parent's own resume: only a yes to a child's ask carries a time.
    if (!answering) throw new ApiError(400, "invalid_request", "until on resume answers an ask from FamilyFi Me, with its askId.");
    const end = until(body.until)!;
    if (!block || !set) throw new ApiError(409, "not_paused", "There is no pause to lift.");
    if (block.expiresAt && end.getTime() >= block.expiresAt.getTime()) {
      // The pause would end first: the yes ends it, as a resume does.
      await prisma().rule.update({ where: { id: block.id }, data: BLOCK_CLEARED });
    } else {
      await prisma().rule.update({
        where: { id: block.id },
        data: { pauseActive: true, pauseUntil: end, pausedByAccountId: actor.accountId, pausedByName: actor.name },
      });
    }
    await endEarlierUnblockYes(groupId, answering);
    await answerAsks(session, groupId, { pause: true });
  } else if (action === "resume") {
    const resumed = await prisma().rule.updateMany({ where: { systemGroupId: groupId, enabled: true }, data: BLOCK_CLEARED });
    if (resumed.count) {
      await endEarlierUnblockYes(groupId, answering);
      await answerAsks(session, groupId, { pause: true });
    }
  } else if (action === "extend") {
    if (!block || !set) throw new ApiError(409, "not_paused", "Extend requires an active pause.");
    if (!block.expiresAt) throw new ApiError(409, "indefinite", "An indefinite pause has no expiry to extend.");
    const extended = extendSuspensionUntil(block.expiresAt, now, body.minutes! * 60_000);
    await prisma().rule.update({ where: { id: block.id }, data: { expiresAt: extended } });
    await followPause(groupId);
  } else if (action === "allow") {
    const requested = until(body.until);
    // A rule already paused, or paused for this group, is not blocking it. One this group is
    // already allowed is included, so an allowance can be given a new time.
    const rules = internetLinks(existing).filter(
      ({ rule, link }) => rule.enabled && !lifted(rule, now) && !(lifted(link, now) && link.pauseKind !== RuleLiftKind.allow),
    );
    const ends = new Map(
      rules.map(({ rule }) => [rule.id, activeWindowsEnd(ruleInternetWindows(rule), now, household.timezone)] as const),
    );
    // By default each rule is lifted until its own active windows end; only those blocking now.
    const targets = rules.filter(({ rule }) => body.until !== undefined || ends.get(rule.id) !== undefined);
    if (targets.length === 0 && body.until === undefined) throw new ApiError(409, "not_in_window", "No internet rule is blocking this group now.");
    await prisma().$transaction(async (tx) => {
      for (const { rule } of targets) {
        await tx.ruleGroup.update({
          where: { ruleId_groupId: { ruleId: rule.id, groupId } },
          data: {
            pauseActive: true,
            pauseUntil: body.until === undefined ? (ends.get(rule.id) ?? null) : requested,
            pauseKind: RuleLiftKind.allow,
            pausedByAccountId: actor.accountId,
            pausedByName: actor.name,
          },
        });
      }
      // Read and cleared here, so a pause that lands meanwhile is replaced, not left beside the allow.
      await tx.rule.updateMany({ where: { systemGroupId: groupId, enabled: true }, data: BLOCK_CLEARED });
    });
    if (set) await endEarlierUnblockYes(groupId);
    await answerAsks(session, groupId, { pause: true, ruleIds: targets.map(({ rule }) => rule.id) });
  } else {
    await clearAllowances();
  }

  const fresh = await prisma().group.findUniqueOrThrow({ where: { id: groupId }, include: groupInclude });
  const change = await enqueueChange(action === "disallow" ? "allow" : action);
  return { group: publicGroup(fresh, household.timezone, now), change };
}

/**
 * A verb on one of a group's rules, for that group alone: on `internet`, the group's own pause or
 * allowance. With `askId` it answers a child's ask yes: `resume` on `internet` for an ask to be
 * unpaused, `allow` on the rule for an ask for minutes in its window.
 */
export async function liftGroupRule(
  session: AnsweringSession,
  action: LiftAction,
  target: { groupId: string; ruleId: string },
  body: LiftBody,
) {
  if (body.askId) return liftForAsk(session, action, target, body);
  if (body.item !== undefined) {
    if (action !== "allow" && action !== "disallow") throw new ApiError(400, "invalid_request", "item goes with allow or disallow.");
    if (action === "disallow" && body.until !== undefined) throw new ApiError(400, "invalid_request", "Ending a lift takes no time.");
    return liftItem(session, action, target, { item: body.item, until: body.until, overlaps: body.overlaps });
  }
  if (body.overlaps !== undefined) throw new ApiError(400, "invalid_request", "overlaps goes with item.");
  if (target.ruleId === INTERNET_RULE_ID) return liftGroupInternet(session, action, target.groupId, body);
  return liftRule(session, action, target, body);
}

/** Who is lifting, with what decides whether they may answer an ask by its id. */
type AnsweringSession = Parameters<typeof liftRule>[0] & {
  account?: { displayName: string; kind?: string; isAdmin?: boolean } | null;
  device?: { clientType: string; scope: string } | null;
};

/**
 * A parent's yes to a child's ask, given with its id. The ask is taken first, so a second parent
 * answering it gets 409 `ask_closed`, and put back if the lift fails. A window's yes lasts the
 * minutes asked for from now (from the window's start when it has not started yet), or the parent's own `until`, and never past the window's end.
 */
async function liftForAsk(session: AnsweringSession, action: LiftAction, target: { groupId: string; ruleId: string }, body: LiftBody) {
  const internet = target.ruleId === INTERNET_RULE_ID;
  const about = action === "resume" && internet ? "pause" : action === "allow" && !internet ? "rule" : null;
  if (!about) throw new ApiError(400, "invalid_request", "askId answers an ask with the group's resume on internet, or allow on the rule it asks about.");
  // A parent answers by the ask's id, as only a parent says no: in a browser, in their app, or through
  // Home Assistant acting for them; never a Watch, the app's controls or an agent.
  const device = session.device;
  const administrator = (!device || isFullApp(device) || isHomeAssistant(device)) && (session.account?.kind === "recovery" || session.account?.isAdmin === true);
  if (!administrator) throw new ApiError(403, "administrator_required", "A FamilyFi administrator answers an ask for more time.");
  if (about === "pause") {
    // Resume ends the pause alone: while a Thing's Block button rule blocks it too, the yes is its Unblock.
    const group = await prisma().group.findUnique({ where: { id: target.groupId }, include: groupInclude });
    const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
    if (group && blockedBeyondPause(group, new Date(), household.timezone)) {
      throw new ApiError(409, "still_blocked", "Resume ends only the pause, and another rule blocks this group too. Answer with its Unblock.");
    }
  }
  const ask = await claimAsk(session, body.askId!, { groupId: target.groupId, about, ruleId: target.ruleId });
  let answer;
  try {
    const rest: LiftBody = { ...body, askId: undefined };
    if (about === "pause") answer = await liftGroupInternet(session, action, target.groupId, rest, ask.id);
    else if (ask.itemKey) answer = await liftItemForAsk(ask.itemKey, ask.minutes);
    else answer = await liftRuleForAsk();
  } catch (error) {
    await releaseAsk(ask.id);
    throw error;
  }
  await tellAnsweredAsks(ask.id);
  return answer;

  /**
   * A yes to an ask for one item lifts it for the minutes asked, or the parent's own `until`; the
   * parent may give a different item of the same rule instead.
   */
  async function liftItemForAsk(asked: string, minutes: number | null) {
    const until = body.until !== undefined ? body.until : new Date(Date.now() + (minutes ?? 0) * 60_000).toISOString();
    return await liftItem(session, "allow", target, { item: body.item ?? asked, until, overlaps: body.overlaps });
  }

  async function liftRuleForAsk() {
    if (body.item !== undefined) throw new ApiError(400, "invalid_request", "This ask is for the whole rule.");
    const rest: LiftBody = { ...body, askId: undefined };
    const rule = await prisma().rule.findUnique({ where: { id: target.ruleId }, include: { windows: true } });
    if (!rule) throw new ApiError(404, "not_found", "Rule not found.");
    const now = new Date();
    const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
    // A yes lifts the window that is on, or the one starting within the heads-up's five minutes, from
    // its start, and never past its end.
    const window = askableWindows(ruleInternetWindows(rule), now, household.timezone, household.askAheadMinutes);
    const windowEnd = window?.end;
    if (!window || !windowEnd) throw new ApiError(409, "not_in_window", "This rule is not blocking now.");
    const wanted = body.until === undefined ? new Date(window.from.getTime() + (ask.minutes ?? 0) * 60_000) : body.until ? new Date(body.until) : null;
    const until = windowEnd && (!wanted || windowEnd < wanted) ? windowEnd : wanted;
    return await liftRule(session, action, target, { ...rest, until: until?.toISOString() ?? null });
  }
}
