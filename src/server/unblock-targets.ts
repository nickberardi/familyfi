import { AskState, GroupKind, RuleLiftKind } from "@prisma/client";
import { standingRule } from "@/lib/group-actions";
import { COUNTRIES_RULE_ID } from "@/lib/rules";
import { liveOverride } from "./device-overrides";
import { blockButtonRuleOf, blockRuleOf, type GroupWithRules, lifted, pauseOf } from "./groups";
import { activeWindowsEnd, isLockDnsRule, ruleInternetWindows } from "./rules";

/**
 * What a group's Unblock lifts now: its pause (`blockedByPause`, with the block rule's end), and
 * each of its rules that may be lifted (`candidates`), with when its active windows end (`ends`:
 * undefined while it is not blocking, null when it has no end). Lock DNS and Block countries are
 * never a block on the group, and an always-on category, app or website rule is how the group is
 * set up, so it stays on, unless it is the group's Block button rule (`buttonRuleId`), which its
 * Unblock is for. A child's ask to unblock is the same Unblock (`fileAsk`).
 */
export function unblockTargets(group: GroupWithRules, now: Date, timezone: string) {
  const block = blockRuleOf(group);
  // A pause on a break blocks nothing until the break ends.
  const blockedByPause = pauseOf(block, now).blocking;
  const links = group.rules.filter(({ rule }) => rule.systemGroupId === null && !isLockDnsRule(rule) && rule.id !== COUNTRIES_RULE_ID);
  const buttonRuleId = blockButtonRuleOf(group)?.id;
  // A rule paused for everyone, or paused for this group, is not blocking it. One this group is
  // already allowed is included, so an unblock can be given a new time.
  const candidates = links.filter(
    ({ rule, ...link }) =>
      rule.enabled && (!standingRule(rule) || rule.id === buttonRuleId) && !lifted(rule, now) && !(lifted(link, now) && link.pauseKind !== RuleLiftKind.allow),
  );
  const ends = new Map(candidates.map(({ rule }) => [rule.id, activeWindowsEnd(ruleInternetWindows(rule), now, timezone)] as const));
  return { links, block, blockedByPause, buttonRuleId, candidates, ends };
}

/**
 * The device on the network a FamilyFi Me sign-in runs on, by MAC address, for asking about its own
 * group; its Watch's is its phone's. Null when it is matched to none, or `groupId` is not its own group.
 */
export function askingMac(
  app: { clientType: string; groupId: string | null; networkMac: string | null; parentDevice: { networkMac: string | null } | null } | null,
  groupId: string,
): string | null {
  if (app?.groupId !== groupId) return null;
  return app.clientType === "me-watch" ? (app.parentDevice?.networkMac ?? null) : app.networkMac;
}

/** What one device of the group does apart from it now: its own block, and the rules it is left out of. */
export function deviceApart(group: GroupWithRules, mac: string | null, now: Date) {
  const pauseRuleId = blockRuleOf(group)?.id;
  const rows = group.devices.find((device) => device.mac === mac)?.rules.filter((row) => liveOverride(row, now)) ?? [];
  const ownBlock = rows.find((row) => row.ruleId === pauseRuleId && row.kind === RuleLiftKind.pause);
  return { ownBlock, liftedRuleIds: new Set(rows.filter((row) => row !== ownBlock).map((row) => row.ruleId)) };
}

/**
 * When what an ask to unblock is about ends on its own: the latest of the group's pause, on a Thing
 * its Block button rule's window (a child's own phone shows only its pause, `groupDayOf`), and the
 * asking device's own block, leaving out what that device (`mac`) is unblocked from; null when one has
 * no end, undefined when none blocks it now.
 */
export function unblockAskEnd(group: GroupWithRules, now: Date, timezone: string, mac: string | null = null): Date | null | undefined {
  const { block, blockedByPause, buttonRuleId, candidates, ends } = unblockTargets(group, now, timezone);
  const { ownBlock, liftedRuleIds } = deviceApart(group, mac, now);
  const button =
    group.kind === GroupKind.things
      ? candidates.find(({ rule, ...link }) => rule.id === buttonRuleId && !lifted(link, now) && !liftedRuleIds.has(rule.id))
      : undefined;
  const buttonEnd = button ? ends.get(button.rule.id) : undefined;
  const lasts = [
    ...(blockedByPause && !liftedRuleIds.has(block!.id) ? [block!.expiresAt] : []),
    ...(buttonEnd !== undefined ? [buttonEnd] : []),
    ...(ownBlock ? [ownBlock.until] : []),
  ];
  if (!lasts.length) return undefined;
  return lasts.some((end) => end === null) ? null : new Date(Math.max(...lasts.map((end) => end!.getTime())));
}

/**
 * The one device the group's waiting ask to unblock is about, by MAC address: the asking device, while
 * it has a block of its own and nothing the ask could be about blocks the group.
 */
export function askedDeviceMac(group: GroupWithRules, now: Date, timezone: string): string | undefined {
  const ask = group.asks[0];
  if (!ask || ask.about !== "pause" || ask.state !== AskState.waiting || ask.expiresAt <= now) return undefined;
  const mac = askingMac(ask.device, group.id);
  if (!mac || !deviceApart(group, mac, now).ownBlock || unblockAskEnd(group, now, timezone) !== undefined) return undefined;
  return mac;
}
