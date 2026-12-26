import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { byDeviceName, deviceName } from "./device-assign";
import { ownBlock } from "./device-overrides";
import { cardState, formatClock, onlineLabel, windowFact } from "./display";
import { internetState, isWindowActive, nextWindowStart, windowEndsAt, windowTitle } from "./rule-windows";
import {
  activeWindowsEnd,
  groupLift,
  groupScopedRules,
  internetWindowsForGroup,
  ruleInternetWindows,
  ruleBlocks,
  rulePaused,
  type Rule,
  type RuleKind,
} from "./rules";
import type { Actor, Device, Group } from "./types";

/*
 * What a group card says and offers, as plain data: familyfi-mobile imports this module, its
 * Apple Watch ports it, and `tests/fixtures/display-vectors.json` pins it.
 *
 * A group as a whole is blocked and unblocked: Block blocks all its internet, and Unblock, shown
 * whenever anything blocks it now, lifts all of it, except an always-on category, app or website
 * rule, which is how the group is set up rather than a block on it. A single rule under a group is
 * unblocked and blocked again, for that group alone, from the card's dropdown or the group's page. Either
 * way the rule itself never changes, and a place shows one button for its state, never its
 * opposite beside it; the dropdown is where the other choices go (Block internet beside Unblock).
 *
 * A group can pick one of its own category, app or website rules as its Block button default
 * (`blockButtonRule`): its button, still Block and Unblock, then blocks and unblocks that rule for
 * it, even an always-on one, while all internet stays in the dropdown. The badge, and every Block
 * switch outside the card, then say whether that rule blocks the group (docs/group-states.md,
 * "What Blocked means").
 */

/**
 * The rule the group's Block button blocks and unblocks: its Block button default while that is
 * still one of its own category, app or website rules. Undefined: all internet.
 */
export function blockButtonRule(group: Pick<Group, "id" | "blockButtonRuleId">, rules: Rule[]): Rule | undefined {
  if (!group.blockButtonRuleId) return undefined;
  return groupScopedRules(rules, group.id).find((rule) => rule.id === group.blockButtonRuleId && blockButtonChoice(rule));
}

/**
 * The Block button rule's lift for the group, while the rule is on for everyone. A lift left on a
 * rule since switched off or paused for everyone puts nothing back, so the button blocks it now.
 */
function buttonRuleLift(rule: Rule, groupId: string, now: Date) {
  return rule.enabled && !rulePaused(rule, now) ? groupLift(rule, groupId, now) : undefined;
}

/** A rule a group's Block button can stand for: one that blocks only categories, only apps or only websites, not built in. */
export function blockButtonChoice(rule: Pick<Rule, "kind" | "builtIn" | "filterValues">): boolean {
  return !rule.builtIn && ["categories", "apps", "websites"].includes(ruleBlocks(rule));
}

/** What a tap on the group's header button, or More time in its dropdown, does. */
export type GroupRun =
  | "block"
  | "moreBlock"
  | "unblock"
  | "unblockNow"
  | "resume"
  | "moreUnblock"
  // The group's Block button rule (`ruleId`, called `name`): lift it for the group from a sheet,
  // put it back at once, or give its lift more time.
  | "pauseRule"
  | "resumeRule"
  | "moreRule";

export type GroupActionSpec = { label: string; run: GroupRun; ruleId?: string; name?: string };

/** Whether the header button unblocks, read from what it runs rather than the words on it. */
export function unblocks(action: GroupActionSpec): action is GroupActionSpec & { run: "unblock" | "unblockNow" | "pauseRule" } {
  return action.run === "unblock" || action.run === "unblockNow" || action.run === "pauseRule";
}

/**
 * A choice in the dropdown beside the card's button: block all internet (`blockInternet`, the Block
 * sheet), lift one rule for the card's group (`pause`, its sheet), put one back (`resume`, at once), or
 * unblock one device blocked on its own (`unblockDevice`, the device's own Unblock).
 */
export type GroupMenuItem =
  | { label: string; run: "blockInternet" | "pause" | "resume"; ruleIds: string[]; name: string }
  | { label: string; run: "unblockDevice"; ruleIds: string[]; name: string; deviceMac: string };

/** What a tap on a rule area's button, or its More time link, does for the card's group. */
export type GroupRuleRun = "pause" | "resume" | "extend";

export type GroupRuleActionSpec = { label: string; run: GroupRuleRun };

/** One of the group's rules blocking it now: what it is called, and when its active windows end (null: never). */
export type BlockingRule = { ruleId: string; kind: RuleKind; name: string; until: string | null };

/** A lift the group has on its rules: until when (null: until ended), and who made it. */
export type GroupLiftState = { until: string | null; by: Actor };

/**
 * The group's rules blocking it now, of every kind, longest first. A rule that is off, paused for
 * everyone or lifted for this group is not blocking. An internet rule is named by its window.
 * Block countries is protection, not a block on the group: it never makes a group read as blocked.
 */
export function rulesBlockingGroup(group: Pick<Group, "id">, rules: Rule[], timezone: string, now: Date): BlockingRule[] {
  const lasts = (until: string | null) => (until === null ? Number.MAX_SAFE_INTEGER : Date.parse(until));
  return groupScopedRules(rules, group.id)
    .flatMap((rule) => {
      if (rule.builtIn || !rule.enabled || rulePaused(rule, now) || groupLift(rule, group.id, now)) return [];
      const ends = activeWindowsEnd(ruleInternetWindows(rule), now, timezone);
      if (ends === undefined) return [];
      return [{ ruleId: rule.id, kind: rule.kind, name: blockingName(rule, now, timezone), until: ends?.toISOString() ?? null }];
    })
    .sort((a, b) => lasts(b.until) - lasts(a.until));
}

/**
 * An always-on category, app or website rule: how the group is set up, not a block on it now. The
 * card's badge, line and button leave it out, and an unblock never lifts it; it is paused from the
 * card's dropdown or the group's page. An always-on internet rule blocks all internet, so it counts.
 */
export function standingRule(rule: Pick<Rule, "kind" | "mode">): boolean {
  return rule.kind !== "internet" && rule.mode === "always";
}

/**
 * The rules blocking the group now that its Unblock lifts: `rulesBlockingGroup` without its standing
 * rules, but with its Block button rule even when that is always on, since its Unblock is for it.
 */
export function rulesToUnblock(group: Pick<Group, "id" | "blockButtonRuleId">, rules: Rule[], timezone: string, now: Date): BlockingRule[] {
  const standing = new Set(rules.filter((rule) => standingRule(rule) && rule.id !== group.blockButtonRuleId).map((rule) => rule.id));
  return rulesBlockingGroup(group, rules, timezone, now).filter((rule) => !standing.has(rule.ruleId));
}

/**
 * What blocks the group, in words: an internet rule's window ("Dinner"), else the rule's own name
 * ("Streaming TV"), never the categories or apps inside it (docs/group-states.md).
 */
function blockingName(rule: Rule, now: Date, timezone: string): string {
  if (rule.kind === "internet") {
    const lasts = (end: Date | null) => end?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const active = ruleInternetWindows(rule)
      .filter((window) => isWindowActive(window, now, timezone))
      .sort((a, b) => lasts(windowEndsAt(b, now, timezone)) - lasts(windowEndsAt(a, now, timezone)));
    return active[0] ? windowTitle(active[0]) : rule.name;
  }
  return rule.name;
}

/** The latest of the lifts' ends, or null when one has none; null when there are no lifts. */
function liftState(lifts: { until: string | null; by: Actor }[]): GroupLiftState | null {
  if (lifts.length === 0) return null;
  const until = lifts.some((lift) => lift.until === null) ? null : new Date(Math.max(...lifts.map((lift) => Date.parse(lift.until!)))).toISOString();
  return { until, by: lifts.find((lift) => lift.by)?.by ?? null };
}

/** The group's unblock: its rules allowed for it alone, until the last of them ends. Null when it has none. */
export function groupUnblock(group: Pick<Group, "id">, rules: Rule[], now: Date): GroupLiftState | null {
  return liftState(
    groupScopedRules(rules, group.id)
      .filter((rule) => rule.enabled)
      .flatMap((rule) => {
        const lift = groupLift(rule, group.id, now);
        return lift?.kind === "allow" ? [lift] : [];
      }),
  );
}

/**
 * The pause a rule area has for the group: every one of its rules that applies paused for this
 * group alone. Null when one still applies, or when the rules are lifted another way (an unblock).
 */
export function groupRulePause(group: Pick<Group, "id">, zoneRules: Rule[], now: Date): GroupLiftState | null {
  const applying = zoneRules.filter((rule) => rule.enabled && !rulePaused(rule, now));
  const lifts = applying.map((rule) => groupLift(rule, group.id, now));
  if (applying.length === 0 || lifts.some((lift) => lift?.kind !== "pause")) return null;
  return liftState(lifts as { until: string | null; by: Actor }[]);
}

export type GroupStatus = {
  /** Paused: the group's own block. Off: an internet rule blocks it. Rule: it is online but a category, app or website rule blocks part of it. */
  tone: "paused" | "off" | "rule" | "on";
  label: string;
};

/**
 * A card's status as its badge and the line under it. The badge says whether the group has the
 * internet, or, with a Block button default, what the button's rule is doing: Blocked while it
 * blocks, Unblocked while it is lifted for the group, Limited while another rule blocks part of
 * it, Online otherwise. The line says why, in grey while its rules do what they always do, in red when someone
 * blocked it, and in green when someone lifted a block (an unblock, or its internet rule paused).
 */
export type GroupStatusParts = {
  badge: "online" | "blocked" | "unblocked" | "limited";
  /** The line under the name, or empty when the badge says it all. */
  detail: string;
  /** Who changed what the rules normally do: nobody, a block, or a lift. */
  change: "none" | "blocked" | "unblocked";
};

/** What a card says without its words: what it is coloured, badged and changed by. */
export type GroupState = Pick<GroupStatus, "tone"> & Pick<GroupStatusParts, "badge" | "change">;

/** A state with what writes its words, so that working out the state writes none. */
type FullStatus = GroupState & { say: (words: Words) => Pick<GroupStatus, "label"> & Pick<GroupStatusParts, "detail"> };

/** The state `groupStatus` and `groupStatusParts` put into words, for code that only needs to know it. */
export function groupState(group: Group, rules: Rule[], timezone: string, now: Date): GroupState {
  const { tone, badge, change } = fullStatus(group, rules, timezone, now);
  return { tone, badge, change };
}

/**
 * What a card's status line says the group is doing now: blocked, which rule blocks it, an
 * unblock, its internet rule paused (for it, or for everyone), or (with nothing of the
 * kind) its internet schedule.
 */
export function groupStatus(group: Group, rules: Rule[], timezone: string, now: Date, words: Words): GroupStatus {
  const { tone, say } = fullStatus(group, rules, timezone, now);
  return { tone, label: say(words).label };
}

/** The same status as `groupStatus`, as the card's badge and the line under it. */
export function groupStatusParts(group: Group, rules: Rule[], timezone: string, now: Date, words: Words): GroupStatusParts {
  const { badge, change, say } = fullStatus(group, rules, timezone, now);
  return { badge, detail: say(words).detail, change };
}

function fullStatus(group: Group, rules: Rule[], timezone: string, now: Date): FullStatus {
  const clock = (at: string, words: Words) => formatClock(new Date(at), timezone, words);
  const online = (
    tone: GroupStatus["tone"],
    fact: (words: Words) => string,
    change: GroupStatusParts["change"] = "none",
    badge: GroupStatusParts["badge"] = "online",
  ): FullStatus => ({
    tone,
    badge,
    change,
    say: (words) => {
      const said = fact(words);
      return { label: onlineLabel(said, words), detail: sentence(said) };
    },
  });
  const blocked = (tone: GroupStatus["tone"], say: (words: Words) => [label: string, detail: string], change: GroupStatusParts["change"] = "none"): FullStatus => ({
    tone,
    badge: "blocked",
    change,
    say: (words) => {
      const [label, detail] = say(words);
      return { label, detail: sentence(detail) };
    },
  });
  if (group.suspension.active) {
    const { until: end, by: who } = group.suspension;
    const say = (words: Words): [string, string] => {
      const { t } = words;
      if (end) {
        const time = clock(end, words);
        return who
          ? [t("groups.statusBlockedUntilBy", { time, name: who.name }), t("groups.lineBlockedUntilBy", { time, name: who.name })]
          : [t("groups.statusBlockedUntil", { time }), t("groups.lineBlockedUntil", { time })];
      }
      return who
        ? [t("groups.statusBlockedBy", { name: who.name }), t("groups.lineBlockedBy", { name: who.name })]
        : [t("groups.statusBlocked"), t("groups.lineBlocked")];
    };
    return blocked("paused", say, "blocked");
  }
  const blocking = rulesToUnblock(group, rules, timezone, now);
  const internet = blocking.find((rule) => rule.kind === "internet");
  // A pause's break, from a yes to a child's ask for a length: unblocked until then, then the pause
  // again; any rule blocking meanwhile is told first, as the button's Unblock is for it.
  if (onBreak(group, now) && !blocking.length) {
    const { by } = group.allowance;
    const fact = (words: Words) => {
      const time = clock(group.suspension.resumesAt!, words);
      return by ? words.t("groups.factBreakBy", { time, name: by.name }) : words.t("groups.factBreak", { time });
    };
    return online("on", fact, "unblocked", "unblocked");
  }
  if (internet) {
    return blocked("off", (words) => {
      const fact = windowFact(internet.name, internet.until, timezone, words);
      return [`${words.t("groups.badgeBlocked")} · ${fact}`, fact];
    });
  }
  // With a Block button default the badge follows that rule, as the button does: Blocked while it
  // blocks, Unblocked while it is lifted for the group, Online otherwise.
  const button = blockButtonRule(group, rules);
  const buttonLift = button && buttonRuleLift(button, group.id, now);
  const badge: GroupStatusParts["badge"] = blocking.some((rule) => rule.ruleId === button?.id) ? "blocked" : buttonLift ? "unblocked" : "online";
  if (blocking.length) {
    const last = blocking[0]!.until;
    // The Block button default goes by its own name, as its sheets and the dropdown say it.
    const names = [...new Set(blocking.map((rule) => (rule.ruleId === button?.id ? button.name : rule.name)))];
    const fact = (words: Words) => {
      const listed = { count: names.length, rules: listText(names, words) };
      return last ? words.t("groups.factRulesBlockedUntil", { ...listed, time: clock(last, words) }) : words.t("groups.factRulesBlocked", listed);
    };
    // A rule other than the default blocking part of the group reads Limited: it still has the
    // internet, and is not Blocked (only the Block button's state is).
    return online("rule", fact, "none", badge === "online" ? "limited" : badge);
  }
  // An unblock comes first, as on the button: its Resume is the one way to end it from the card.
  const unblock = groupUnblock(group, rules, now);
  if (unblock) return online("on", (words) => unblockFact(unblock, clock, words), "unblocked", badge);
  if (button && buttonLift?.kind === "pause") return online("on", (words) => ruleUnblockFact(button.name, buttonLift, clock, words), "unblocked", badge);
  const internetRules = groupScopedRules(rules, group.id).filter((rule) => rule.kind === "internet");
  const paused = groupRulePause(group, internetRules, now);
  if (paused) {
    const { until } = paused;
    return online("on", (words) => (until ? words.t("groups.factRulePausedUntil", { time: clock(until, words) }) : words.t("groups.factRulePaused")), "unblocked");
  }
  const windows = internetWindowsForGroup(rules, group.id, now);
  const pausedForEveryone = internetRules.find((rule) => rule.enabled && rulePaused(rule, now));
  if (pausedForEveryone && windows.length === 0) {
    const { until } = pausedForEveryone.pause;
    return online("on", (words) => (until ? words.t("groups.factPausedForAllUntil", { time: clock(until, words) }) : words.t("groups.factPausedForAll")), "unblocked");
  }
  // Nothing blocks or lifts a rule for the group: its internet schedule, as cardStateLabel names it.
  const { state } = internetState(group, windows, now, timezone);
  const card = (words: Words) => cardState(group, windows, timezone, now, words);
  if (state === "blocked") return blocked("on", (words) => [card(words).label, card(words).fact]);
  // With nothing limiting its internet, a Block button rule says when it blocks next instead.
  if (state === "no_rule" && button && group.internetRuleIds.length === 0) {
    return {
      ...online("on", () => ""),
      say: (words) => ({ label: card(words).label, detail: sentence(blockButtonNext(button.name, button, timezone, now, words)) }),
    };
  }
  return online("on", (words) => card(words).fact, state === "allowed" ? "unblocked" : "none");
}

/** The group's unblock: "unblocked until 9:00 PM by Sam". */
function unblockFact({ until, by }: GroupLiftState, clock: (at: string, words: Words) => string, words: Words): string {
  const { t } = words;
  if (until) {
    const time = clock(until, words);
    return by ? t("groups.factUnblockedUntilBy", { time, name: by.name }) : t("groups.factUnblockedUntil", { time });
  }
  return by ? t("groups.factUnblockedBy", { name: by.name }) : t("groups.factUnblocked");
}

/** The Block button rule lifted for the group: "Video unblocked until 9:00 PM by Sam". */
function ruleUnblockFact(rule: string, { until, by }: GroupLiftState, clock: (at: string, words: Words) => string, words: Words): string {
  const { t } = words;
  if (until) {
    const time = clock(until, words);
    return by ? t("groups.factRuleUnblockedUntilBy", { rule, time, name: by.name }) : t("groups.factRuleUnblockedUntil", { rule, time });
  }
  return by ? t("groups.factRuleUnblockedBy", { rule, name: by.name }) : t("groups.factRuleUnblocked", { rule });
}

/** A Block button rule that blocks nothing now: when it next does today or tomorrow ("Video at 9:00 PM"), or that it doesn't. */
function blockButtonNext(name: string, rule: Rule, timezone: string, now: Date, words: Words): string {
  const day = 24 * 60 * 60_000;
  const next = rule.enabled && !rulePaused(rule, now)
    ? ruleInternetWindows(rule)
        .map((window) => nextWindowStart(window, now, timezone))
        .filter((start): start is Date => start !== null && start.getTime() - now.getTime() < day)
        .sort((a, b) => a.getTime() - b.getTime())[0]
    : undefined;
  return next ? words.t("groups.factNextAt", { window: name, time: formatClock(next, timezone, words) }) : words.t("groups.factRuleNotBlocked", { rule: name });
}

/** The line under a card's name starts like a sentence. */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The `--ff-*` colour a status line is drawn in. */
export function groupStatusColor(tone: GroupStatus["tone"]): string {
  if (tone === "paused") return "var(--ff-paused)";
  if (tone === "off") return "var(--ff-accent)";
  if (tone === "rule") return "var(--ff-verdict-rule-ink)";
  return "var(--ff-on)";
}

/** The ids of the groups whose card reads Limited now, for the Family page's heading. */
export function limitedGroupIds(groups: Group[], rules: Rule[], timezone: string, now: Date): Set<string> {
  return new Set(groups.filter((group) => groupState(group, rules, timezone, now).badge === "limited").map((group) => group.id));
}

/** The badge beside a card's name: its word, and the `--ff-*` ink and fill it is drawn in. */
export function groupBadge(badge: GroupStatusParts["badge"], { t }: Words): { label: string; ink: string; fill: string } {
  if (badge === "blocked") return { label: t("groups.badgeBlocked"), ink: "var(--ff-status-blocked-ink)", fill: "var(--ff-status-blocked-fill)" };
  if (badge === "limited") return { label: t("groups.badgeLimited"), ink: "var(--ff-status-limited-ink)", fill: "var(--ff-status-limited-fill)" };
  if (badge === "unblocked") return { label: t("groups.badgeUnblocked"), ink: "var(--ff-status-online-ink)", fill: "var(--ff-status-online-fill)" };
  return { label: t("groups.badgeOnline"), ink: "var(--ff-status-online-ink)", fill: "var(--ff-status-online-fill)" };
}

/** The `--ff-*` colour of the line under a card's name: grey, or the colour of the change someone made. */
export function groupDetailColor(change: GroupStatusParts["change"]): string {
  if (change === "blocked") return "var(--ff-status-blocked-ink)";
  if (change === "unblocked") return "var(--ff-status-online-ink)";
  return "var(--ff-ink-2)";
}

/** Whether the group's pause is on a break now (a yes to a child's ask for a length). */
function onBreak(group: Pick<Group, "suspension">, now: Date): boolean {
  const { resumesAt } = group.suspension;
  return resumesAt !== undefined && Date.parse(resumesAt) > now.getTime();
}

/**
 * The group's one header button, its More time while a timed block or unblock lasts (the clients' dropdown leads with it), and its
 * dropdown (`groupMenu`). Unblock shows whenever anything blocks the group now but its standing
 * rules: its own block, an internet rule, or a scheduled category, app or website rule even while
 * it has the internet. It lifts all of them (at once when only its own block does, otherwise from
 * a sheet). Resume ends an unblock; otherwise Block blocks all internet.
 *
 * A Block button rule (Video) counts like a scheduled rule even when it is always on, so Unblock
 * shows while it blocks and the group's Unblock lifts it with the rest. While nothing else blocks the
 * group, the button acts on that rule alone, still reading Block and Unblock: Unblock while it
 * blocks (lifting it for the group from a sheet), and Block with More time while it is lifted for
 * the group (putting it back at once). Otherwise the button is as without one: Resume for an
 * unblock, and Block for all internet. During a pause's break, given by a yes to a child's ask for a
 * length, the button is Resume, which ends the break (`resume`).
 *
 * With the household's `devices`, the dropdown ends with "Unblock <device>" for each of the group's
 * devices blocked on its own. They never change the button.
 */
export function groupHeaderActions(
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  devices: Device[] | undefined,
  words: Words,
): { action: GroupActionSpec; more: GroupActionSpec | null; menu: GroupMenuItem[] } {
  const { t } = words;
  const blocking = rulesToUnblock(group, rules, timezone, now);
  const header = (action: GroupActionSpec, more: GroupActionSpec | null) => ({
    action,
    more,
    menu: [...groupMenu(group, rules, action, timezone, now, words), ...blockedDevices(group, devices ?? [], now, words)],
  });
  if (group.suspension.active) {
    return header({ label: t("groups.actionUnblock"), run: blocking.length ? "unblock" : "unblockNow" }, group.suspension.until ? { label: t("groups.actionMoreTime"), run: "moreBlock" } : null);
  }
  // A pause on a break (a yes to a child's ask): Resume ends the break, and the pause blocks again.
  // While a window blocks the group too, its Unblock comes first, as for any rule blocking it.
  if (onBreak(group, now) && !rulesToUnblock(group, rules, timezone, now).length) return header({ label: t("groups.actionResume"), run: "resume" }, null);
  const button = blockButtonRule(group, rules);
  // The button acts on the Block button rule alone only while nothing else (an internet rule or a
  // scheduled rule) blocks the group: then Unblock lifts all of them, the default's rule included.
  if (button && blocking.every((rule) => rule.ruleId === button.id)) {
    const name = button.name;
    const spec = (label: string, run: GroupRun): GroupActionSpec => ({ label, run, ruleId: button.id, name });
    if (blocking.some((rule) => rule.ruleId === button.id)) return header(spec(t("groups.actionUnblock"), "pauseRule"), null);
    // While an unblock runs, the button is its Resume, and the dropdown puts the default back.
    const lift = buttonRuleLift(button, group.id, now);
    if (lift?.kind === "pause" && !groupUnblock(group, rules, now)) return header(spec(t("groups.actionBlock"), "resumeRule"), lift.until ? spec(t("groups.actionMoreTime"), "moreRule") : null);
  }
  if (blocking.length) return header({ label: t("groups.actionUnblock"), run: "unblock" }, null);
  const unblock = groupUnblock(group, rules, now);
  if (unblock) return header({ label: t("groups.actionResume"), run: "resume" }, unblock.until ? { label: t("groups.actionMoreTime"), run: "moreUnblock" } : null);
  return header({ label: t("groups.actionBlock"), run: "block" }, null);
}

/** "Unblock Nintendo Switch" for each of the group's devices blocked on its own, by name. */
function blockedDevices(group: Group, devices: Device[], now: Date, words: Words): GroupMenuItem[] {
  return devices
    .filter((device) => device.groupId === group.id && ownBlock(device, now))
    .sort((a, b) => byDeviceName(a, b, words))
    .map((device) => ({ label: words.t("groups.menuUnblockRule", { rule: deviceName(device, words) }), run: "unblockDevice", ruleIds: [], name: deviceName(device, words), deviceMac: device.mac }));
}

/**
 * The dropdown beside the group's button, the same under Block, Unblock and Resume. It shows only
 * while a category, app or website rule blocks the group now or is lifted for it alone, and lists:
 * Block internet while the group has the internet and the button is not Block; "Unblock <rule>"
 * for each rule blocking it now (its internet window first, then scheduled rules, then always-on
 * ones), leaving out the button's own rule and the one rule its Unblock lifts when it lifts exactly one; and "Block <rule> again" for each
 * rule paused for this group alone.
 */
function groupMenu(group: Group, rules: Rule[], action: GroupActionSpec, timezone: string, now: Date, { t }: Words): GroupMenuItem[] {
  const { run } = action;
  // The button already blocks and unblocks the group's Block button rule: the dropdown leaves it out.
  const buttonRule = action.ruleId ?? null;
  const scoped = groupScopedRules(rules, group.id).filter((rule) => !rule.builtIn && rule.enabled && !rulePaused(rule, now));
  const blocking = rulesBlockingGroup(group, rules, timezone, now).filter((rule) => rule.ruleId !== buttonRule);
  const blockingIds = new Set(blocking.map((rule) => rule.ruleId));
  // With a Block button rule on the button, all internet is always one choice away.
  if (!buttonRule && !scoped.some((rule) => rule.kind !== "internet" && (blockingIds.has(rule.id) || groupLift(rule, group.id, now)))) return [];

  const internetBlocked = group.suspension.active || blocking.some((rule) => rule.kind === "internet");
  const items: GroupMenuItem[] = [];
  if (!internetBlocked && run !== "block") items.push({ label: t("groups.menuBlockInternet"), run: "blockInternet", ruleIds: [], name: "" });

  const standing = new Set(rules.filter(standingRule).map((rule) => rule.id));
  const scheduled = blocking.filter((rule) => !standing.has(rule.ruleId));
  const ordered = [
    ...scheduled.filter((rule) => rule.kind === "internet"),
    ...scheduled.filter((rule) => rule.kind !== "internet"),
    ...blocking.filter((rule) => standing.has(rule.ruleId)),
  ];
  // When the button's Unblock lifts exactly one rule, the dropdown doesn't offer it again.
  const unblocks = buttonRule ? [] : rulesToUnblock(group, rules, timezone, now);
  const sameAsButton = !group.suspension.active && unblocks.length === 1 ? unblocks[0]!.ruleId : null;
  for (const item of ordered) {
    if (item.ruleId === sameAsButton) continue;
    const name = item.kind === "internet" ? item.name : (rules.find((rule) => rule.id === item.ruleId)?.name ?? item.name);
    items.push({ label: t("groups.menuUnblockRule", { rule: name }), run: "pause", ruleIds: [item.ruleId], name });
  }
  for (const rule of scoped) {
    if (rule.id === buttonRule || groupLift(rule, group.id, now)?.kind !== "pause") continue;
    // An internet rule goes by its window, as its Unblock did ("Block Dinner again").
    const name = rule.kind === "internet" ? blockingName(rule, now, timezone) : rule.name;
    items.push({ label: t("groups.menuBlockRuleAgain", { rule: name }), run: "resume", ruleIds: [rule.id], name });
  }
  return items;
}

/**
 * A rule area's button for the card's group (its internet rules, or the focused category's rule),
 * and its More time link while a timed pause lasts. Nothing while the group is blocked, while
 * its unblock lifts the rules, or when none of them applies.
 */
export function groupRuleActions(
  group: Group,
  zoneRules: Rule[],
  now: Date,
  { t }: Words,
): { action: GroupRuleActionSpec | null; more: GroupRuleActionSpec | null } {
  const none = { action: null, more: null };
  if (group.suspension.active) return none;
  const applying = zoneRules.filter((rule) => rule.enabled && !rulePaused(rule, now));
  if (applying.length === 0) return none;
  const paused = groupRulePause(group, zoneRules, now);
  if (paused) return { action: { label: t("groups.actionResume"), run: "resume" }, more: paused.until ? { label: t("groups.actionMoreTime"), run: "extend" } : null };
  if (applying.some((rule) => groupLift(rule, group.id, now)?.kind === "allow")) return none;
  return { action: { label: t("groups.actionPause"), run: "pause" }, more: null };
}

/** A group's own address, the start of every write about it. */
export function groupPath(group: Pick<Group, "id">): string {
  return `/api/v1/groups/${group.id}`;
}
