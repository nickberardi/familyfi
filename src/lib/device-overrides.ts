import type { GroupLiftState } from "./group-actions";
import { groupLift, type Rule } from "./rules";
import type { Device, DeviceOverride, Group } from "./types";

/*
 * One device as a group of one: what it does apart from its group (`Device.overrides`) laid over
 * the group's pause and each rule's lift, so the group's own status and button functions answer for
 * the device too. An expired row changes nothing, and with no live row the device is its group.
 */

/** The group's hidden pause rule, as a device's rows name it: the group's pause, and the device's own block. */
const INTERNET = "internet";

type Overridden = Pick<Device, "overrides">;

/** The device's rows that still apply. */
function liveRows(device: Overridden, now: Date): DeviceOverride[] {
  return (device.overrides ?? []).filter((row) => Date.parse(row.until) > now.getTime());
}

/** Whether `a` ends after `b`; one with no end outlasts them all. */
function outlasts(a: string | null, b: string | null): boolean {
  return b !== null && (a === null || Date.parse(a) > Date.parse(b));
}

/** Whether what the group has until `groups` stands over a device's row until `own`: it ends later, or never. */
function groupStands(groups: string | null, own: string): boolean {
  return groups === null || outlasts(groups, own);
}

/** The device's own block, or null when it has none. */
export function ownBlock(device: Overridden, now: Date): DeviceOverride | null {
  return liveRows(device, now).find((row) => row.ruleId === INTERNET && row.kind === "block") ?? null;
}

/**
 * The device's own block while that is what it shows: not while its group's pause blocks it for longer.
 * A pause on a break blocks nothing.
 */
export function shownBlock(device: Overridden, group: Group, now: Date): DeviceOverride | null {
  const block = ownBlock(device, now);
  const { active, until } = group.suspension;
  return block && !(active && groupStands(until, block.until)) ? block : null;
}

/** The device's own unblock from its group's pause, or null when it has none. */
export function ownPauseLift(device: Overridden, now: Date): DeviceOverride | null {
  return liveRows(device, now).find((row) => row.ruleId === INTERNET && row.kind === "allow") ?? null;
}

/** The device's own lift of one rule, or null when it has none. */
export function ownLift(device: Overridden, ruleId: string | undefined, now: Date): DeviceOverride | null {
  return liveRows(device, now).find((row) => row.ruleId === ruleId && row.kind === "pause") ?? null;
}

/** The device's own unblock, until the last of its rules is back. Null when it has none. */
export function ownUnblock(device: Overridden, now: Date): GroupLiftState | null {
  const latest = liveRows(device, now)
    .filter((row) => row.kind === "allow")
    .reduce<DeviceOverride | null>((last, row) => (!last || outlasts(row.until, last.until) ? row : last), null);
  return latest && { until: latest.until, by: latest.by };
}

/** The device's lift of its group's pause, unless the pause's own break lasts longer. */
function pauseLift(device: Overridden, group: Group, now: Date): DeviceOverride | null {
  const row = ownPauseLift(device, now);
  const { resumesAt } = group.suspension;
  return row && !(resumesAt && outlasts(resumesAt, row.until)) ? row : null;
}

/** A device's row as the lift a rule has for its one group. */
function asLift(row: DeviceOverride, group: Group): NonNullable<Rule["groupPauses"]>[number] {
  return { groupId: group.id, pause: { active: true, until: row.until, kind: row.kind === "allow" ? "allow" : "pause", by: row.by } };
}

/**
 * The device as a group of one: its rows laid over its group's pause and each rule's lift. A pause or
 * lift the group has that ends later than the device's, or never, stays the group's.
 */
export function asOwnGroup(device: Overridden, group: Group, rules: Rule[], now: Date): { group: Group; rules: Rule[] } {
  const none = { active: false, until: null, by: null };
  const block = shownBlock(device, group, now);
  let own = group;
  if (block) own = { ...group, suspension: { active: true, until: block.until, by: block.by }, allowance: none };
  else if (pauseLift(device, group, now)) {
    // During a pause's break the allowance is the break's, which this unblock replaces.
    own = { ...group, suspension: none, ...(group.suspension.resumesAt ? { allowance: none } : {}) };
  }
  const rows = new Map(liveRows(device, now).filter((row) => row.ruleId !== INTERNET).map((row) => [row.ruleId, row]));
  return {
    group: own,
    rules: rules.map((rule) => {
      const row = rows.get(rule.id);
      const lift = groupLift(rule, group.id, now);
      if (!row || (lift && groupStands(lift.until, row.until))) return rule;
      return { ...rule, groupPauses: [...(rule.groupPauses ?? []).filter((item) => item.groupId !== group.id), asLift(row, group)] };
    }),
  };
}

/**
 * `asOwnGroup` for the phone that runs on the device, and what is sent to it. While it is unblocked from
 * its group's pause it reads as on a break from that pause, as a group does: when the pause is back, so
 * the phone turns its apps off by itself then, and allowed until that time. A block of its own that lasts
 * until the group's pause is back from its break ends when that pause does.
 */
export function asPhoneGroup(device: Overridden, group: Group, rules: Rule[], now: Date): { group: Group; rules: Rule[] } {
  const own = asOwnGroup(device, group, rules, now);
  const lift = ownBlock(device, now) ? null : pauseLift(device, group, now);
  const { active, until, by, resumesAt } = group.suspension;
  const block = shownBlock(device, group, now);
  if (block && resumesAt && !outlasts(resumesAt, block.until) && groupStands(until, block.until)) {
    return { ...own, group: { ...own.group, suspension: { ...own.group.suspension, until } } };
  }
  if (!lift || !(active || resumesAt) || !groupStands(until, lift.until)) return own;
  return {
    ...own,
    group: { ...own.group, suspension: { active: false, until, by, resumesAt: lift.until }, allowance: { active: true, until: lift.until, by: lift.by } },
  };
}

/**
 * `asOwnGroup` for what a client shows. No rule in the list carries the group's pause, so a device
 * unblocked from it would read as never blocked; here the hidden pause rule is listed too, lifted for
 * the device, and `groupUnblock` finds its end and who made it. Never send these rules to a client.
 */
export function asShownGroup(device: Overridden, group: Group, rules: Rule[], now: Date): { group: Group; rules: Rule[] } {
  const own = asOwnGroup(device, group, rules, now);
  const lift = ownBlock(device, now) ? null : pauseLift(device, group, now);
  if (!lift) return own;
  const hidden: Rule = {
    id: INTERNET,
    name: "",
    kind: "internet",
    scope: "group",
    groupIds: [group.id],
    enabled: true,
    pause: { active: false, until: null, kind: "pause", by: null },
    groupPauses: [asLift(lift, group)],
    mode: "always",
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
  };
  return { ...own, rules: [...own.rules, hidden] };
}
