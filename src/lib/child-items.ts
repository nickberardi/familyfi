import { minutesText } from "./alert-copy";
import { lengthText, type AskLength, type GroupDay } from "./child-day";
import { formatClock } from "./display";
import type { Rule } from "./rules";

/*
 * Asking for one item of a filter rule on a child's phone (issue 598): an app, a category or a
 * website the parent lets the child ask about. From API 2.4 a filter rule's `items` reach the child's
 * day (`GroupDay.filters`): the askable ones by key and name, the rest under neutral names with no
 * key. A server without them, or a rule that isn't a filter rule, keeps the whole-rule ask. Plain
 * data and words, so FamilyFi Me draws them with its own controls. The parent's side is `item-lifts.ts`.
 */

/** What a filter rule offers to ask for: its askable items blocked now, and what can't be asked for. */
export type ChildItemChoices = {
  ruleId: string;
  ruleName: string;
  /** Items the child may ask for that are blocked now, by key. */
  items: { item: string; name: string }[];
  /** Items the child can't ask for, under their neutral names ("Adult content", "Safety"), once each. */
  closed: string[];
};

/**
 * The choices for an ask about `ruleId`, or undefined when that ask stays a whole-rule ask: a server
 * before API 2.4 (no `filters`), a rule that isn't a filter rule, or one with nothing to ask for alone.
 */
export function childItemChoices(me: Pick<GroupDay, "filters">, ruleId: string | undefined): ChildItemChoices | undefined {
  const filter = ruleId ? me.filters?.find((candidate) => candidate.ruleId === ruleId) : undefined;
  if (!filter) return undefined;
  const items = filter.items.flatMap((entry) => (entry.askable && entry.item && !entry.allowed ? [{ item: entry.item, name: entry.name }] : []));
  if (!items.length) return undefined;
  const closed = [...new Set(filter.items.filter((entry) => !entry.askable || !entry.item).map((entry) => entry.name))];
  return { ruleId: filter.ruleId, ruleName: filter.name, items, closed };
}

/**
 * Always-on filter rules the child can ask about one item of: the day has no Now block for them, so
 * each gets its own row ("All day") with its ask, "Always. Snapchat and Discord are off."
 */
export function childAlwaysItems(me: Pick<GroupDay, "filters">): (ChildItemChoices & { detail: string })[] {
  return (me.filters ?? [])
    .filter((filter) => filter.mode === "always")
    .flatMap((filter) => {
      const choices = childItemChoices(me, filter.ruleId);
      return choices ? [{ ...choices, detail: `Always. ${offSentence(choices.items.map((item) => item.name))}` }] : [];
    });
}

/** The always-on row's time and its ask button. */
export const ALL_DAY = "All day";
export const ASK_FOR_TIME = "Ask for time";

/** "Roblox is off.", "Snapchat and Discord are off.", "Social, TikTok and Roblox are off." */
export function offSentence(names: string[]): string {
  if (!names.length) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${list} ${names.length === 1 ? "is" : "are"} off.`;
}

/** "What do you need 30 minutes of?"; for Other… (`null`), "What do you need more time of?". */
export function whatTitle(minutes: AskLength | null): string {
  return `What do you need ${minutes === null ? "more time" : minutesText(minutes)} of?`;
}

/** The note under the choices. */
export function whatNote(minutes: AskLength | null): string {
  return minutes === null ? "Next, you’ll pick how long." : "Tap ✓ to ask. For a different length, pick 1h or Other… on your day.";
}

/** The whole rule's choice, as an ask before API 2.4: "Everything in School nights". */
export function everythingIn(ruleName: string): string {
  return `Everything in ${ruleName}`;
}

/** A choice the child can't ask for, under its neutral name: "Adult content · Always on". */
export function closedChoice(name: string): string {
  return name === "Always on" ? name : `${name} · Always on`;
}

/** The length step's title once an item is chosen: "How long for Roblox?". */
export function howLongFor(name: string): string {
  return `How long for ${name}?`;
}

/** What the length step says the ask is about: "Off for School nights until 9 PM", or "Off for Group chats". */
export function offFor(ruleName: string, until: string | undefined): string {
  return until ? `Off for ${ruleName} until ${until}` : `Off for ${ruleName}`;
}

/** The length step's line under its pickers: "30 more minutes of Roblox". */
export function lengthOf(minutes: AskLength, name: string): string {
  return `${lengthText(minutes)} of ${name}`;
}

/** An item a parent lifted for the child's group, with its line. */
export type ChildItemOpen = { ruleId: string; item: string; name: string; text: string };

/**
 * Items lifted for the group now (`Rule.itemLifts`), each with its line: until the filter is expected
 * to have it (`appliesAt`) a countdown, "Roblox is allowed until 5:10 PM. Ready in 0:48. If it still
 * doesn’t open, close it and open it again."; after it, the same without the countdown.
 */
export function childItemOpens(
  rules: Pick<Rule, "id" | "itemLifts">[],
  me: Pick<GroupDay, "group" | "filters">,
  timezone: string,
  now: Date,
): ChildItemOpen[] {
  return rules.flatMap((rule) =>
    (rule.itemLifts ?? [])
      .filter((lift) => lift.groupId === me.group.id && (lift.until === null || Date.parse(lift.until) > now.getTime()))
      .flatMap((lift) => {
        const name = me.filters?.find((filter) => filter.ruleId === rule.id)?.items.find((entry) => entry.item === lift.item)?.name;
        return name ? [{ ruleId: rule.id, item: lift.item, name, text: childItemOpenText(name, lift.until, lift.appliesAt, timezone, now) }] : [];
      }),
  );
}

/** One lifted item's line, worded for `now`. */
export function childItemOpenText(name: string, until: string | null, appliesAt: string, timezone: string, now: Date): string {
  const allowed = until ? `${name} is allowed until ${formatClock(new Date(until), timezone)}.` : `${name} is allowed.`;
  const left = Math.ceil((Date.parse(appliesAt) - now.getTime()) / 1000);
  const reopen = "If it still doesn’t open, close it and open it again.";
  if (left > 0) return `${allowed} Ready in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}. ${reopen}`;
  return `${allowed} ${reopen}`;
}

/** Whether a lifted item still counts down for the group, so the day redraws each second until none does. */
export function childItemCountingDown(rules: Pick<Rule, "itemLifts">[], groupId: string, now: Date): boolean {
  return rules.some((rule) => (rule.itemLifts ?? []).some(
      (lift) => lift.groupId === groupId && Date.parse(lift.appliesAt) > now.getTime() && (lift.until === null || Date.parse(lift.until) > now.getTime()),
    ));
}
