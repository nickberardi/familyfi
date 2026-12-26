import { listText } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import { formatClock } from "./display";
import {
  blockButtonRule,
  groupBadge,
  groupStatusParts,
  internetRulePath,
  rulesBlockingGroup,
  rulesToUnblock,
} from "./group-actions";
import { groupLift, groupScopedRules, rulePaused, type Rule } from "./rules";
import type { Group } from "./types";

/**
 * A group's one-tap Block switch outside the app: a Quick Settings tile on Android, a Control Center
 * control on iPhone, Siri's Block and Home Assistant's Blocked switch. It is on exactly while the
 * card's badge reads Blocked: the group is paused, an internet rule blocks it, or its Block button
 * default blocks it (docs/group-states.md 3.2). Blocked means the group is as its Block button sets
 * it, never only "all internet is off". It has no timed choices: those stay in the app. Native code
 * cannot run this TypeScript, so each platform keeps a copy and replays
 * `tests/fixtures/display-vectors.json`.
 */

/** How many Quick Settings tiles an Android phone offers: Android has one tile per service, so the number is fixed. */
export const QUICK_SETTINGS_TILES = 3;

/** Whether the switch is on, and the word under the group's name: Blocked or Online. */
export function blockSwitch(
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words = ENGLISH,
): { on: boolean; state: string } {
  const on = groupStatusParts(group, rules, timezone, now).badge === "blocked";
  return { on, state: groupBadge(on ? "blocked" : "online", words).label };
}

/**
 * The write a tap sends, with an empty body. Turning the switch on makes the badge read Blocked
 * again: while the group's Block button default is lifted for it, it puts that rule back by the
 * lift's own undo (the rule's resume for the group, or the end of the group's unblock), as the card's
 * Block and Resume do; during a pause's break it ends the break, so the pause blocks again; otherwise
 * it pauses all internet until someone unblocks it. Turning it off is the group's unblock, which ends
 * its block and lifts each rule blocking it now, the default included, until that rule's window ends;
 * only that lifts a block, so only that needs the phone unlocked. `needsUnlock` is what the write
 * itself needs: a platform whose switch has one action for both ways (the iPhone's Control Center
 * control) asks for the unlock to block as well.
 */
export function blockSwitchWrite(
  group: Group,
  rules: Rule[],
  now: Date,
  turnOn: boolean,
): { path: string; needsUnlock: boolean } {
  if (!turnOn) return { path: `/api/v1/groups/${group.id}/unblock`, needsUnlock: true };
  const button = blockButtonRule(group, rules);
  const lift = button && button.enabled && !rulePaused(button, now) ? groupLift(button, group.id, now) : null;
  if (button && lift?.kind === "pause") return { path: `/api/v1/groups/${group.id}/rules/${button.id}/resume`, needsUnlock: false };
  const { resumesAt } = group.suspension;
  if (lift?.kind === "allow" || (resumesAt !== undefined && Date.parse(resumesAt) > now.getTime())) {
    return { path: `/api/v1/groups/${group.id}/unblock/end`, needsUnlock: false };
  }
  return { path: `${internetRulePath(group)}/pause`, needsUnlock: false };
}

/**
 * What Unblock outside the app does for a group now, and the words it answers with (what Siri says,
 * and Shortcuts shows). Unblock is the group's unblock (`blockSwitchWrite` off): it ends the group's
 * block and lifts each rule blocking it now until that rule's window ends, but never an always-on
 * category, app or website rule, which is how the group is set up (`standingRule`). So with the
 * internet on and only an always-on rule blocking, there is nothing for it to do: `send` is false,
 * and the answer says so and names the rule, instead of a bare "unblocked" the rule would contradict.
 * Rules go by their own names, as the card's dropdown names them ("Unblock No streaming"). A block
 * that has already ended counts as none.
 */
export function unblockAnswer(
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words = ENGLISH,
): UnblockAnswer {
  const { t } = words;
  const { name } = group;
  const lifts = rulesToUnblock(group, rules, timezone, now);
  const liftIds = new Set(lifts.map((rule) => rule.ruleId));
  const standing = rulesBlockingGroup(group, rules, timezone, now)
    .filter((rule) => !liftIds.has(rule.ruleId))
    .flatMap(({ ruleId }) => rules.filter((rule) => rule.id === ruleId));
  const names = [...new Set(standing.map((rule) => rule.name))];
  // How many always-on rules there are, and their names: "Its “No streaming” rule is always on".
  const always = { count: names.length, rules: quotedList(names, words) };
  const kept = names.length ? [t("groups.sayStaysOn", always)] : [];
  const { active, until: pauseEnd } = group.suspension;
  const paused =
    active && (pauseEnd === null || Date.parse(pauseEnd) > now.getTime());
  if (!paused && lifts.length === 0) {
    const notBlocked = t("groups.sayNotBlocked", { name });
    if (!standing.length) return { send: false, say: notBlocked };
    const say = [notBlocked, ...kept, t("groups.sayChangeInApp")].join(" ");
    // Siri can ask instead: lift one always-on rule for the group a while, as the card's "Unblock <rule>" does.
    const choices = standing.map((rule) => ({
      ruleId: rule.id,
      name: rule.name,
    }));
    const question = [
      t("groups.offerNotBlocked", { name }),
      t("groups.offerAlwaysOn", always),
      choices.length === 1 ? t("groups.offerUnblockIt") : t("groups.offerWhich"),
    ].join(" ");
    const declined = t("groups.offerDeclined", { ...always, name });
    return {
      send: false,
      say,
      offer: { question, choices, howLong: t("groups.offerHowLong"), declined },
    };
  }
  // Each lifted rule comes back when its window ends; the group is online until the last of them.
  const open = lifts.some((rule) => rule.until === null);
  const last =
    open || lifts.length === 0
      ? null
      : new Date(Math.max(...lifts.map((rule) => Date.parse(rule.until!))));
  const unblocked = last
    ? t("groups.sayUnblockedUntil", { name, time: formatClock(last, timezone, words) })
    : t("groups.sayUnblocked", { name });
  return { send: true, say: [unblocked, ...kept].join(" ") };
}

/**
 * Unblock's answer. `offer`, when only always-on rules block the group, is the follow-up Siri asks
 * instead of stopping there: which rule to lift for the group (one: whether to), then for how long.
 * `declined` is the answer when the offer isn't taken (a no, or nobody to ask); `say` is for a client that
 * can't make the offer.
 * The rule is then paused for the group alone until that time (`/groups/{id}/rules/{ruleId}/pause`).
 */
export type UnblockAnswer = {
  send: boolean;
  say: string;
  offer?: {
    question: string;
    choices: UnblockChoice[];
    howLong: string;
    declined: string;
  };
};

/** An always-on rule Siri offers to lift, by its own name. */
export type UnblockChoice = { ruleId: string; name: string };

/** What Siri says once it lifted one always-on rule for the group: "“No streaming” is unblocked for TV until 3:15 PM." */
export function ruleUnblockAnswer(
  group: Pick<Group, "name">,
  choice: UnblockChoice,
  until: Date,
  timezone: string,
  words: Words = ENGLISH,
): string {
  return words.t("groups.sayRuleUnblocked", { rule: choice.name, name: group.name, time: formatClock(until, timezone, words) });
}

/**
 * What Resume outside the app does, and what it answers: it puts back what someone lifted, as the
 * card's Resume button and its "Block <rule> again" items do. For a group alone it ends the group's
 * unblock (`/unblock/end`) and puts back each rule paused for that group. For a group and a rule it
 * puts back that rule for that group alone: a pause is resumed, an unblock's allowance on it is ended
 * (`disallow`); a rule paused for everyone stays so, and the answer says how to resume it. For a rule
 * alone it is put back for everyone and for each group it was lifted for. A group's own block is not
 * a lift; built-in and switched-off rules are never touched, and the answer says why. `writes` are the API
 * paths to POST, with empty bodies, in order; none when nothing is lifted, and the answer says so.
 * The answer names the rules that block the group again now: an internet rule by its window.
 */
export function resumeAnswer(
  target: { group?: Group; ruleId?: string },
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words = ENGLISH,
): ResumeAnswer {
  const { t } = words;
  const { group } = target;
  const rule =
    target.ruleId === undefined
      ? undefined
      : rules.find((item) => item.id === target.ruleId);
  if (target.ruleId !== undefined && !rule)
    return { writes: [], say: t("groups.resumeNoRule") };
  if (rule?.builtIn)
    return { writes: [], say: t("groups.resumeBuiltIn", { rule: rule.name }) };
  if (rule && !rule.enabled)
    return { writes: [], say: t("groups.resumeRuleOff", { rule: rule.name }) };
  if (
    group &&
    rule &&
    !groupScopedRules(rules, group.id).some((item) => item.id === rule.id)
  ) {
    return {
      writes: [],
      say: t("groups.resumeNotForGroup", { rule: rule.name, name: group.name }),
    };
  }

  // Each lift to put back, and the write that does it.
  const writes: string[] = [];
  const restored = new Set<string>();
  const groupPath = (groupId: string, ruleId: string, verb: string) =>
    `/api/v1/groups/${groupId}/rules/${ruleId}/${verb}`;
  const everyone = (item: Rule) => {
    if (!rulePaused(item, now)) return;
    writes.push(
      `/api/v1/rules/${item.id}/${item.pause.kind === "allow" ? "disallow" : "resume"}`,
    );
    restored.add(item.id);
  };
  const forGroup = (item: Rule, groupId: string) => {
    const lift = groupLift(item, groupId, now);
    if (!lift) return;
    writes.push(
      groupPath(
        groupId,
        item.id,
        lift.kind === "allow" ? "disallow" : "resume",
      ),
    );
    restored.add(item.id);
  };

  if (group && !rule) {
    const scoped = groupScopedRules(rules, group.id).filter(
      (item) => !item.builtIn && item.enabled,
    );
    // The group's unblock is one write that ends every allowance it made; pauses go one by one.
    if (
      scoped.some((item) => groupLift(item, group.id, now)?.kind === "allow")
    ) {
      writes.push(`/api/v1/groups/${group.id}/unblock/end`);
      for (const item of scoped)
        if (groupLift(item, group.id, now)?.kind === "allow")
          restored.add(item.id);
    }
    for (const item of scoped)
      if (groupLift(item, group.id, now)?.kind === "pause")
        forGroup(item, group.id);
    if (!writes.length)
      return {
        writes,
        say: t("groups.resumeNothing", { name: group.name }),
      };
  } else if (group && rule) {
    // Only this group, as the card's "Block <rule> again": a pause for everyone stays for the rule's Resume.
    forGroup(rule, group.id);
    if (!writes.length)
      return {
        writes,
        say: rulePaused(rule, now)
          ? t("groups.resumePausedForAll", { rule: rule.name, name: group.name })
          : t("groups.resumeRuleNothing", { rule: rule.name, name: group.name }),
      };
  } else if (rule) {
    everyone(rule);
    for (const item of rule.groupPauses ?? []) forGroup(rule, item.groupId);
    if (!writes.length)
      return {
        writes,
        say: t("groups.resumeRuleNotLifted", { rule: rule.name }),
      };
    return { writes, say: t("groups.resumeRuleApplies", { rule: rule.name }) };
  } else {
    return { writes, say: t("groups.resumeWhich") };
  }

  // What blocks the group once its lifts are gone: the restored rules that are in force now.
  const after = rules.map((item) =>
    restored.has(item.id)
      ? {
          ...item,
          groupPauses: (item.groupPauses ?? []).filter(
            (lift) => lift.groupId !== group.id,
          ),
        }
      : item,
  );
  // An internet rule goes by its window, as the card's "Block Dinner again" does; others by their own names.
  const names = [
    ...new Set(
      rulesBlockingGroup(group, after, timezone, now)
        .filter((item) => restored.has(item.ruleId))
        .map((item) =>
          item.kind === "internet"
            ? item.name
            : (after.find((each) => each.id === item.ruleId)?.name ??
              item.name),
        ),
    ),
  ];
  if (names.length) {
    return {
      writes,
      say: t("groups.resumeBlocking", { count: names.length, rules: quotedList(names, words), name: group.name }),
    };
  }
  // A rule paused for everyone stays paused: Resume put back only the group's own lift on it.
  const still = [
    ...new Set(
      after
        .filter((item) => restored.has(item.id) && rulePaused(item, now))
        .map((item) => item.name),
    ),
  ];
  if (still.length) {
    return {
      writes,
      say: t("groups.resumeStillPaused", { count: still.length, rules: quotedList(still, words), name: group.name }),
    };
  }
  return {
    writes,
    say: rule
      ? t("groups.resumeRuleAppliesTo", { rule: rule.name, name: group.name })
      : /s$/i.test(group.name)
        ? t("groups.resumeRulesApplyEndingInS", { name: group.name })
        : t("groups.resumeRulesApply", { name: group.name }),
  };
}

/** Resume's writes (API paths, POSTed with empty bodies, in order) and what it answers. */
export type ResumeAnswer = { writes: string[]; say: string };

/** "“Video”", "“Video” and “Gaming”", "“Video”, “Gaming” and “Social”". */
function quotedList(names: string[], words: Words): string {
  return listText(names.map((name) => words.t("groups.quoted", { name })), words);
}

/** A Quick Settings tile's own words: its names in Android's tile editor, and the line under a tile. */
export function quickSettingsTileCopy({ t }: Words = ENGLISH) {
  return {
    /** Each tile's name before the app gives it its group's name, in order. */
    names: Array.from({ length: QUICK_SETTINGS_TILES }, (_, index) =>
      index === 0 ? t("groups.tileName") : t("groups.tileNameNumber", { number: index + 1 }),
    ),
    /** No sign-in or no group yet: a tap opens the app. */
    setUp: t("groups.tileSetUp"),
    applying: t("groups.tileApplying"),
    failed: t("groups.tileFailed"),
    /** An unblock asked for on the lock screen, when the phone was still locked after the PIN prompt. */
    stillLocked: t("groups.tileStillLocked"),
  };
}

/** The app's Quick Settings screen, where each tile gets its group. */
export function quickSettingsCopy(words: Words = ENGLISH) {
  const { t } = words;
  return {
    title: t("groups.tilesTitle"),
    section: t("groups.tilesSection"),
    intro: t("groups.tilesIntro"),
    tiles: t("groups.tilesTiles"),
    tile: (number: number) => t("groups.tilesTile", { number }),
    noGroup: t("groups.tilesNoGroup"),
    choose: t("groups.tilesChoose"),
    change: t("groups.tilesChange"),
    clear: t("groups.tilesClear"),
    add: t("groups.tilesAdd"),
    /** What a screen reader says for each row's button, which shows only its verb. */
    chooseFor: (number: number) => t("groups.tilesChooseFor", { number }),
    changeFor: (number: number) => t("groups.tilesChangeFor", { number }),
    clearFor: (number: number) => t("groups.tilesClearFor", { number }),
    addFor: (number: number) => t("groups.tilesAddFor", { number }),
    added: t("groups.tilesAdded"),
    alreadyAdded: t("groups.tilesAlreadyAdded"),
    /** Android could not offer to add the tile: the person adds it from Quick Settings' own edit view, where it carries its slot's name. */
    addYourself: (number: number) => t("groups.tilesAddYourself", { tile: `${quickSettingsTileCopy(words).names[number - 1]}` }),
    /** The household has no groups to choose from. */
    noGroups: t("groups.tilesNoGroups"),
    /** The server is older than the first contract with a sign-in for tiles. */
    needsUpdate: t("groups.tilesNeedsUpdate"),
    /** The tiles are not signed in yet: the app does that once it has read the household. */
    settingUp: t("groups.tilesSettingUp"),
  } as const;
}

/**
 * The iPhone's Block control's own words, in the controls gallery and its settings. A control has one
 * action, which asks for the device to be unlocked both ways, so they promise no single tap. Its name
 * is Block, never "Block internet": like the card's button, it blocks a group with a Block button
 * default by that rule.
 */
export function blockControlCopy({ t }: Words = ENGLISH) {
  return {
    /** Its name in the gallery, and its title before a group is chosen. */
    name: t("groups.controlName"),
    description: t("groups.controlDescription"),
    /** What the system asks when the control is added. */
    configure: t("groups.controlConfigure"),
  } as const;
}
