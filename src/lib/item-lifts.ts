import { minutesText } from "./alert-copy";
import { formatClock } from "./display";
import { liftableItems, overlapWarnings, type FilterCatalogItem } from "./filter-rules";
import { askSheetCustomOption, type CustomPause, type PauseSheetPicker } from "./pause-sheet";
import { activeWindowsEnd, CURATED_CATEGORY_SLOTS, groupScopedRules, ruleInternetWindows, type Rule } from "./rules";
import type { Group } from "./types";

/*
 * One item of a filter rule lifted for one group (issue 598), as a parent sees it on every client:
 * the unblock sheet that lifts it ("Unblock Roblox for Sam?"), the line on the group's card while it
 * is lifted ("Roblox allowed · until 5:10 PM") with the countdown until the filter has it, and End
 * now. A lift is the group's `allow` with `item`, an end its `disallow` with `item`
 * (`liftGroupItem` and `endGroupItemLift` in `group-writes.ts`). Plain data, so each client draws it
 * with its own controls.
 */

/** A choice on the unblock sheet: lift until `until` (null: until blocked again), or open a picker. */
export type ItemUnblockOption = { label: string; note: string; until: string | null };
export type ItemUnblockChoice = ItemUnblockOption | PauseSheetPicker;

/** An item's name: the catalog's, a website's own name, else its key. */
export function itemName(item: string, names: ReadonlyMap<string, string>): string {
  if (item.startsWith("site:")) return item.slice(5);
  return names.get(item) ?? item;
}

/** Whether the item is lifted for the group now. */
export function itemLifted(rule: Pick<Rule, "itemLifts">, groupId: string, item: string, now: Date): boolean {
  return (rule.itemLifts ?? []).some((lift) => lift.groupId === groupId && lift.item === item && (lift.until === null || Date.parse(lift.until) > now.getTime()));
}

/**
 * The unblock sheet for one item: its title and body, then For 30 minutes, For an hour, Until the
 * rule's window ends (when one is on), For…, Until… and Until I block it again, each saying when it
 * blocks again.
 */
export function itemUnblockSheet(
  group: Pick<Group, "name">,
  rule: Pick<Rule, "name" | "mode" | "windows" | "kind">,
  name: string,
  timezone: string,
  now: Date,
): { title: string; body: string; choices: ItemUnblockChoice[] } {
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const timed = (label: string, until: Date): ItemUnblockOption => ({ label, note: `blocks again at ${formatClock(until, timezone)}`, until: until.toISOString() });
  const end = rule.mode === "scheduled" ? activeWindowsEnd(ruleInternetWindows(rule as Rule), now, timezone) : undefined;
  const choices: ItemUnblockChoice[] = [timed("For 30 minutes", at(30)), timed("For an hour", at(60))];
  if (end) choices.push(timed(`Until ${rule.name} ends`, end));
  choices.push(
    { label: "For…", note: "choose how long", picker: "for" },
    { label: "Until…", note: "choose a time", picker: "until" },
    { label: "Until I block it again", note: "no end time", until: null },
  );
  return {
    title: `Unblock ${name} for ${group.name}?`,
    body: `${name} stops being blocked for ${group.name}. Everything else in ${rule.name}, and the rule for everyone else, stays as it is.`,
    choices,
  };
}

/** A lift on the group's card: what is allowed, until when, and the countdown until the filter has it. */
export type GroupItemLift = { ruleId: string; item: string; title: string; until: string; note: string | null };

/**
 * Every item lifted for the group now, soonest end first, for its card: "Roblox allowed", "until
 * 5:10 PM", and until the filter has it (`appliesAt`), "UniFi Network has it in about 1 minute. Sam
 * may need to close Roblox and open it again."
 */
export function groupItemLifts(
  group: Pick<Group, "id" | "name">,
  rules: Pick<Rule, "id" | "itemLifts">[],
  names: ReadonlyMap<string, string>,
  timezone: string,
  now: Date,
  service = "Your filter",
): GroupItemLift[] {
  return rules
    .flatMap((rule) => (rule.itemLifts ?? []).filter((lift) => lift.groupId === group.id && (lift.until === null || Date.parse(lift.until) > now.getTime())).map((lift) => ({ rule, lift })))
    .sort((a, b) => (a.lift.until === null ? Infinity : Date.parse(a.lift.until)) - (b.lift.until === null ? Infinity : Date.parse(b.lift.until)))
    .map(({ rule, lift }) => {
      const name = itemName(lift.item, names);
      return {
        ruleId: rule.id,
        item: lift.item,
        title: `${name} allowed`,
        until: lift.until ? `until ${formatClock(new Date(lift.until), timezone)}` : "until you block it again",
        note: applyingNote(service, group.name, name, lift.appliesAt, now),
      };
    });
}

/**
 * Until the filter has a lift: "UniFi Network has it in about 1 minute. Sam may need to close Roblox
 * and open it again." After, null: a blocked answer a device kept may still need it reopened, which
 * the child is told on their own phone.
 */
export function applyingNote(service: string, who: string, name: string, appliesAt: string | undefined, now: Date): string | null {
  if (!appliesAt) return null;
  const left = Date.parse(appliesAt) - now.getTime();
  if (left <= 0) return null;
  const minutes = Math.max(1, Math.round(left / 60_000));
  return `${service} has it in about ${minutesText(minutes)}. ${who} may need to close ${name} and open it again.`;
}

/** The waiting ask's item and its name, when the ask is for one item of a filter rule (`Rule.itemAsks`). */
export function askedItem(askId: string, rules: Pick<Rule, "itemAsks">[], names: ReadonlyMap<string, string>): { item: string; name: string } | null {
  for (const rule of rules) {
    const found = rule.itemAsks?.find((ask) => ask.askId === askId);
    if (found) return { item: found.item, name: itemName(found.item, names) };
  }
  return null;
}

/**
 * What to tell the parent before lifting an item that shares sites with another item the rule still
 * blocks, so they choose to lift both or this one alone (the server refuses with `item_overlaps`
 * until they have). Null when nothing overlaps.
 */
export function itemOverlapPrompt(
  rule: Pick<Rule, "picks">,
  item: string,
  catalog: readonly FilterCatalogItem[] | null,
): { title: string; text: string; both: string; one: string } | null {
  if (!catalog) return null;
  const shared = overlapWarnings(rule.picks ?? [], catalog).filter((warning) => warning.a === item || warning.b === item);
  if (!shared.length) return null;
  return { title: "These share some websites", text: shared.map((warning) => warning.text).join(" "), both: "Lift both", one: "Just this one" };
}

/**
 * Every name an item can have, for `itemName`: a curated category's own ("Video"), the filter's
 * catalog's ("Gambling"), then the gateway's app and category names ("Roblox"), which win.
 */
export function itemNames(catalogNames: ReadonlyMap<string, string>, catalog: readonly FilterCatalogItem[] | null | undefined): Map<string, string> {
  const names = new Map<string, string>(CURATED_CATEGORY_SLOTS.map((slot) => [`slot:${slot.slot}`, slot.label]));
  for (const item of catalog ?? []) names.set(item.key, item.name);
  for (const [key, name] of catalogNames) names.set(key, name);
  for (const [key, name] of catalogNames) {
    const category = /^category:(\d+)$/.exec(key)?.[1];
    if (category && !names.has(`dpi:${category}`)) names.set(`dpi:${category}`, name);
  }
  return names;
}

/** One item of a filter rule on the group's card: Unblock opens its sheet; one lifted now shows as its lift line instead. */
export type GroupFilterItem = { ruleId: string; item: string; name: string };

/**
 * The items each of the group's filter rules blocks for it now, by rule, in the rule's order, for
 * the card's "Unblock one" rows: never one already lifted for the group, nor a rule that is off.
 */
export function groupFilterItems(
  group: Pick<Group, "id">,
  rules: Rule[],
  names: ReadonlyMap<string, string>,
  now: Date,
): { ruleId: string; ruleName: string; items: GroupFilterItem[] }[] {
  return groupScopedRules(rules, group.id)
    .filter((rule) => rule.kind === "filter" && rule.enabled)
    .map((rule) => ({
      ruleId: rule.id,
      ruleName: rule.name,
      items: liftableItems({ picks: rule.picks ?? [], sitesDeny: rule.sitesDeny ?? [] })
        .filter((item) => !itemLifted(rule, group.id, item, now))
        .map((item) => ({ ruleId: rule.id, item, name: itemName(item, names) })),
    }))
    .filter((rule) => rule.items.length > 0);
}

/**
 * For… or Until… on the unblock sheet as a choice: lifted until then, from the tap (`at`). Null
 * when the time can't be read.
 */
export function itemUnblockCustom(custom: CustomPause, timezone: string, at: Date): ItemUnblockOption | null {
  const own = askSheetCustomOption(custom, timezone, at);
  if (!own || (own.request.kind !== "pauseFor" && own.request.kind !== "pauseUntil")) return null;
  const until = own.request.kind === "pauseFor" ? new Date(at.getTime() + own.request.minutes * 60_000) : new Date(own.request.until!);
  return { label: own.label, note: `blocks again at ${formatClock(until, timezone)}`, until: until.toISOString() };
}
