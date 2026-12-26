import type { Words } from "@/i18n/words";
import { formatClock } from "./display";
import { rulePaused, type Rule } from "./rules";

/**
 * A rule card action as plain data, like a group's: `run` names what a tap does.
 * familyfi-mobile shows it through the shared rule card, and `tests/fixtures/display-vectors.json` pins it.
 */
export type RuleActionSpec = {
  label: string;
  strong?: boolean;
  run: "pause" | "resume" | "extend" | "allow" | "disallow";
};

/**
 * What an adult can do to a rule now, for every group it covers: Pause for everyone lifts it
 * until a time (its sheet offers until the windows active now end), Resume brings it back. A pause
 * means nothing while the rule is off. A group's own pause of the rule is on the group's card.
 */
export function ruleActionSpecs(rule: Rule, _timezone: string, now: Date, { t }: Words): RuleActionSpec[] {
  if (!rule.enabled) return [];
  if (!rulePaused(rule, now)) return [{ label: t("rules.pauseForAll"), run: "pause" }];
  // An allowance made before allow left the rule card ends the same way a pause does.
  if (rule.pause.kind === "allow") return [{ label: t("groups.actionResume"), strong: true, run: "disallow" }];
  return [{ label: t("groups.actionResume"), strong: true, run: "resume" }, ...(rule.pause.until ? [{ label: t("groups.actionMoreTime"), run: "extend" } as const] : [])];
}

/** The line a paused rule's card shows, "Paused until 1:30 AM by Nick"; null when it is not paused. */
export function ruleStateLine(rule: Pick<Rule, "pause">, timezone: string, now: Date, words: Words): string | null {
  if (!rulePaused(rule, now)) return null;
  const { t } = words;
  const time = rule.pause.until && formatClock(new Date(rule.pause.until), timezone, words);
  const name = rule.pause.by?.name;
  if (rule.pause.kind === "allow") {
    return time
      ? name === undefined ? t("rules.allowedUntil", { time }) : t("rules.allowedUntilBy", { time, name })
      : name === undefined ? t("rules.allowed") : t("rules.allowedBy", { name });
  }
  return time
    ? name === undefined ? t("rules.pausedUntil", { time }) : t("rules.pausedUntilBy", { time, name })
    : name === undefined ? t("rules.paused") : t("rules.pausedBy", { name });
}

/**
 * One line per group the rule is lifted for alone, "Paused for Emma until 8:00 PM" or "Unblocked
 * for Emma until 6:00 PM"; empty
 * when there are none. `groupNames` maps a group id to its name.
 */
export function ruleGroupStateLines(
  rule: Pick<Rule, "groupPauses"> & Partial<Pick<Rule, "builtIn">>,
  groupNames: Record<string, string>,
  timezone: string,
  now: Date,
  words: Words,
): string[] {
  const { t } = words;
  return (rule.groupPauses ?? [])
    .filter((item) => rulePaused({ pause: item.pause }, now))
    .map(({ groupId, pause }) => {
      const group = groupNames[groupId] ?? t("rules.aDeletedGroup");
      const time = pause.until && formatClock(new Date(pause.until), timezone, words);
      const name = pause.by?.name;
      if (pause.kind !== "allow") {
        return time
          ? name === undefined ? t("rules.pausedForUntil", { group, time }) : t("rules.pausedForUntilBy", { group, time, name })
          : name === undefined ? t("rules.pausedFor", { group }) : t("rules.pausedForBy", { group, name });
      }
      // A group's allowance on a rule is its unblock; Lock DNS never blocked the group, so it is allowed.
      if (rule.builtIn === "dns") {
        return time
          ? name === undefined ? t("rules.allowedForUntil", { group, time }) : t("rules.allowedForUntilBy", { group, time, name })
          : name === undefined ? t("rules.allowedFor", { group }) : t("rules.allowedForBy", { group, name });
      }
      return time
        ? name === undefined ? t("rules.unblockedForUntil", { group, time }) : t("rules.unblockedForUntilBy", { group, time, name })
        : name === undefined ? t("rules.unblockedFor", { group }) : t("rules.unblockedForBy", { group, name });
    });
}
