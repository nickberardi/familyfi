import { RuleLiftKind, type Ask } from "@prisma/client";
import { claimAsk, declineAsk, tellAnsweredAsks } from "./asks";
import { afterCommit, prisma, withTransaction } from "./db";
import { resumeDevice } from "./device-lifts";
import { breakGroupBlock, liftGroupRule, resumeGroup, unblockGroup } from "./group-lifts";
import { groupInclude, type GroupWithRules, lifted, publicGroup, type sessionActor } from "./groups";
import { loadHousehold } from "./household";
import { ApiError } from "./http";
import { futureUntil, lockGroup } from "./rule-lifts";
import { askableWindows, ruleInternetWindows } from "./rules";
import { askedDeviceMac, unblockTargets } from "./unblock-targets";

/*
 * A parent's answer to a child's ask, by its id (`POST /groups/{id}/asks/{askId}/answer`). No closes it.
 * Yes gives what was asked: time off the rule it names, or the group (or the one device it is about)
 * unblocked. What a yes to unblock lifts depends on what blocks the group now, as the group card's own
 * Unblock button does.
 */

type Session = Parameters<typeof sessionActor>[0];
type Answer = { answer: "yes"; until?: string | null } | { answer: "no" };

export async function answerAsk(session: Session, groupId: string, askId: string, body: Answer) {
  return body.answer === "no" ? declineAsk(session, groupId, askId) : allowAsk(session, groupId, askId, body.until);
}

/**
 * Yes. The ask is taken first, so a second parent answering it gets 409 `ask_closed`. The taking, the
 * lift and its change record are one transaction: if any of it fails, none of it stays, and the ask
 * waits again.
 */
async function allowAsk(session: Session, groupId: string, askId: string, until: string | null | undefined) {
  return withTransaction(async () => {
    // All its lift will hold, before the ask is taken: deleting the group holds the group, then its asks.
    await lockGroup(groupId);
    // Read before the ask is taken: only a waiting ask says which device it is about.
    const group = await prisma().group.findUnique({ where: { id: groupId }, include: groupInclude });
    if (!group) throw new ApiError(404, "not_found", "Group not found.");
    const ask = await claimAsk(session, askId, groupId);
    const answer = ask.about === "rule" ? await allowRule(session, group, ask, until) : await allowUnblock(session, group, ask, until);
    await afterCommit(() => tellAnsweredAsks(ask.id));
    return answer;
  });
}

/**
 * Time off a rule: the window that is on, or the one starting within the heads-up's few minutes, for
 * the minutes asked for (from its start when it has not started yet) or until the parent's own time,
 * and never past its end. Null: the rest of the window.
 */
async function allowRule(session: Session, group: GroupWithRules, ask: Ask, requested: string | null | undefined) {
  const rule = group.rules.find((link) => link.ruleId === ask.ruleId)?.rule;
  if (!rule) throw new ApiError(404, "not_found", "That group does not have this rule.");
  const now = new Date();
  const household = await loadHousehold();
  const window = askableWindows(ruleInternetWindows(rule), now, household.timezone, household.askAheadMinutes);
  if (!window?.end) throw new ApiError(409, "not_in_window", "This rule is not blocking now.");
  const wanted = requested === undefined ? new Date(window.from.getTime() + (ask.minutes ?? 0) * 60_000) : futureUntil(requested, now);
  const until = !wanted || window.end < wanted ? window.end : wanted;
  return liftGroupRule(session, { groupId: group.id, ruleId: rule.id, kind: RuleLiftKind.allow }, { until: until.toISOString() }, { answering: ask.id });
}

/**
 * An ask to unblock, for the minutes asked for, until the parent's own time, or with null until
 * resumed. Only the group's block: it gets a break and blocks again after, or ends. Only its Block
 * button default: that rule is lifted. More than one thing: the group's unblock. About one device
 * blocked on its own: that block ends, which takes no time.
 */
async function allowUnblock(session: Session, group: GroupWithRules, ask: Ask, requested: string | null | undefined) {
  const now = new Date();
  const { timezone } = await loadHousehold();
  const options = { answering: ask.id };

  const mac = group.asks[0]?.id === ask.id ? askedDeviceMac(group, now, timezone) : undefined;
  if (mac) {
    if (requested) throw new ApiError(400, "invalid_request", "This ask is about one device, whose block ends for good. Leave out until.");
    const { device, change } = await resumeDevice(session, mac, { of: "block" }, ask.id);
    const fresh = await prisma().group.findUniqueOrThrow({ where: { id: group.id }, include: groupInclude });
    return { group: publicGroup(fresh, timezone, new Date()), device, change };
  }

  if (requested === undefined && ask.minutes === null) throw new ApiError(400, "invalid_request", "This ask named no length. Send until, a time, or null for no end.");
  const until = requested === undefined ? new Date(now.getTime() + ask.minutes! * 60_000) : futureUntil(requested, now);
  const body = { until: until?.toISOString() ?? null };

  const { blockedByPause, buttonRuleId, candidates, ends } = unblockTargets(group, now, timezone);
  const blocking = candidates.filter(({ rule, ...link }) => ends.get(rule.id) !== undefined && !lifted(link, now)).map(({ rule }) => rule.id);
  // What it asked about is over, such as a rule since switched off: a yes must not lift rules still to come.
  if (!blockedByPause && blocking.length === 0) throw new ApiError(409, "not_blocked", "Nothing is blocking this group now.");
  if (blockedByPause && blocking.length === 0) {
    return until ? breakGroupBlock(session, group.id, until, options) : resumeGroup(session, group.id, { of: "block" }, options);
  }
  if (!blockedByPause && buttonRuleId && blocking.length === 1 && blocking[0] === buttonRuleId) {
    return liftGroupRule(session, { groupId: group.id, ruleId: buttonRuleId, kind: RuleLiftKind.pause }, body, options);
  }
  return unblockGroup(session, group.id, body, options);
}
