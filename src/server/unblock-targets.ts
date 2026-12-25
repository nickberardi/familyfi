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
  const lifts = rows.filter((row) => row !== ownBlock);
  return { ownBlock, lifts, liftedRuleIds: new Set(lifts.map((row) => row.ruleId)) };
}

/**
 * When a group's Block button rule stops blocking it on its own: null when never, undefined while it
 * doesn't block the group, or its rule is one of `leftOut`, those a device is lifted from alone.
 */
export function buttonBlockEnd({ buttonRuleId, candidates, ends }: ReturnType<typeof unblockTargets>, now: Date, leftOut?: ReadonlySet<string>): Date | null | undefined {
  const button = candidates.find(({ rule, ...link }) => rule.id === buttonRuleId && !lifted(link, now) && !leftOut?.has(rule.id));
  return button && ends.get(button.rule.id);
}

/**
 * The group with what one of its devices (`mac`) is lifted from alone read as lifted for the group: a
 * rule until the later of the two lifts, and the group's pause on a break, or over when it ends first.
 * The device's own block is not in it (`unblockAskEnd`, `deviceApart`).
 */
export function asDeviceHasIt(group: GroupWithRules, mac: string | null, now: Date): GroupWithRules {
  const { lifts } = deviceApart(group, mac, now);
  const later = <T extends { pauseActive: boolean; pauseUntil: Date | null }>(state: T, until: Date): T =>
    lifted(state, now) && (state.pauseUntil === null || state.pauseUntil >= until) ? state : { ...state, pauseActive: true, pauseUntil: until };
  return {
    ...group,
    rules: group.rules.map((link) => {
      const row = lifts.find((item) => item.ruleId === link.ruleId);
      if (!row) return link;
      if (link.rule.systemGroupId === null) return later(link, row.until);
      const over = link.rule.expiresAt !== null && link.rule.expiresAt <= row.until;
      return { ...link, rule: over ? { ...link.rule, enabled: false } : later(link.rule, row.until) };
    }),
  };
}

/**
 * When what an ask to unblock is about ends on its own: the latest of the group's pause, on a Thing
 * its Block button rule's window (a child's own phone shows only its pause, `groupDayOf`), and the
 * asking device's own block, leaving out what that device (`mac`) is unblocked from; null when one has
 * no end, undefined when none blocks it now.
 */
export function unblockAskEnd(group: GroupWithRules, now: Date, timezone: string, mac: string | null = null): Date | null | undefined {
  const targets = unblockTargets(group, now, timezone);
  const { block, blockedByPause } = targets;
  const { ownBlock, liftedRuleIds } = deviceApart(group, mac, now);
  const buttonEnd = group.kind === GroupKind.things ? buttonBlockEnd(targets, now, liftedRuleIds) : undefined;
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
