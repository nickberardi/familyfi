import { listText } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import { groupDayOf } from "./child-day";
import { addCalendarDays, isSameDay, zonedParts, zonedWallTimeToUtc } from "./clock";
import { formatClock, relativeDayLabel } from "./display";
import { HEADS_UP_DAYS, headsUpBlocks, type HeadsUpBlock } from "./heads-up";
import type { Rule } from "./rules";
import type { Group } from "./types";

/**
 * What changes next across the family, for a parent's watch face, Smart Stack card and Wear Tile
 * (docs/design.md, "A parent's watch: what changes next"). Each group's blocks come from the same plan
 * FamilyFi Me's heads-up uses (`groupDayOf`, `headsUpBlocks`), so a parent's watch and a person's
 * phone agree on when Bedtime starts; this only gathers them across groups and words them for a
 * parent, naming whose it is. The watches port it (Swift and Kotlin) and replay its vectors.
 */

/** How far ahead a parent's watch plans; it plans again each time it reads FamilyFi. */
export const FAMILY_NEXT_HOURS = 24;

/**
 * How long before a group's block starts its screen on a parent's watch counts down to it, and the
 * circular complication's ring fills: an hour, long enough to act on before it starts.
 */
export const FAMILY_COUNTDOWN_MINUTES = 60;

/** A block under way, or the change coming next, with the groups it is for (in the order given). */
export type FamilyItem = {
  /** "Bedtime", the window's name; "Block" for a group's own block (its pause); an always-on rule's name. */
  name: string;
  /** Whether it is a group's own block, which the watches draw with the block sign rather than the window's. */
  pause: boolean;
  /** The groups' names, as FamilyFi lists names: "Abby", "Abby and Cassie", "Abby, Betsy and Cassie". */
  who: string;
  groupIds: string[];
  /** When it ends (for a block under way) or happens (for a change); null: no end time. */
  at: string | null;
};

/**
 * One entry on the watch's timeline, shown from `from` until the next entry's. `next` is the change
 * the complication counts down to; `now` is every block under way.
 */
export type FamilyEntry = {
  from: string;
  now: FamilyItem[];
  next: (FamilyItem & { kind: "start" | "end" }) | null;
  /** The big line: "Bedtime", "Block", or "Nothing planned"; with a block on that has no end and nothing after it, that block. */
  title: string;
  /** "Abby and Cassie", or "" with nothing next. */
  who: string;
  /** "Starts at 9:00 PM", "Ends tomorrow at 7:00 AM", "Starts Sat at 10:00 AM", "No end time", or "" with nothing at all. */
  line: string;
  /**
   * The inline complication's words before its relative time: "Bedtime for Abby in", "Bedtime ends
   * for Abby in", "Block ends for Abby in"; with a block on that has no end, "Block for Abby"; with nothing
   * at all, "Nothing planned".
   */
  short: string;
  /** The same without names, for the face while the wrist is down: "Bedtime in", "Bedtime ends in". */
  privateShort: string;
  /** The plan ran out while windows go on: the face can't say what is next, and must not look open. */
  unknown: boolean;
};

/** The words the watches draw around these lines, in one place so Apple Watch and Wear say the same. */
export function familyNextWords({ t }: Words = ENGLISH) {
  return {
    now: t("groups.nextNow"),
    next: t("groups.nextNext"),
    block: t("groups.nextBlock"),
    nothingPlanned: t("groups.nextNothing"),
    /** "Nothing planned" where a face has room for one short word (Wear's short text, a corner). */
    nothingShort: t("groups.nextNothingShort"),
    /** "Not up to date" where a face has room for one short word. */
    unknownShort: t("groups.nextUnknownShort"),
    unknownTitle: t("groups.nextUnknown"),
    unknownLine: t("groups.nextUnknownLine"),
  } as const;
}

type GroupBlock = { group: Pick<Group, "id" | "name">; block: HeadsUpBlock };

/**
 * The family's timeline from `now` for `hours`: one entry for now, then one at each start and each
 * end. When any group has scheduled windows, the last entry says the watch is not up to date rather
 * than "Nothing planned", since they go on past the plan.
 */
export function familyTimeline(read: Group[], rules: Rule[], timeZone: string, now: Date, hours: number = FAMILY_NEXT_HOURS, words: Words = ENGLISH): FamilyEntry[] {
  const groups = read.map((group) => afterBreak(group, now));
  const horizon = now.getTime() + hours * 3_600_000;
  const blocks: GroupBlock[] = groups.flatMap((group) =>
    // Planned at least two days past what it shows, and as far as FamilyFi Me's heads-up, so the last
    // entry still knows what comes after it and a weekly window is never read as nothing planned.
    headsUpBlocks(groupDayOf(group, rules, timeZone, now), now, Math.max(HEADS_UP_DAYS, (hours + 48) / 24)).map((block) => ({ group, block })),
  );
  const recurs = groups.some((group) => groupDayOf(group, rules, timeZone, now).windows.length > 0);
  const after = (times: (number | undefined)[]) => [...new Set(times)].filter((time): time is number => time !== undefined && time > now.getTime()).sort((a, b) => a - b);
  // A change is a block starting or ending; a block that ran into another also changes its name, which starts an entry but is no change.
  const changes = after(blocks.flatMap(({ block }) => [block.from.getTime(), block.to?.getTime()]));
  // Each household midnight with a change still to come starts an entry too, so "tomorrow" becomes "today".
  const midnights = householdMidnights(now, timeZone, hours).filter((midnight) => changes.some((change) => change > midnight));
  const shown = after([...changes, ...blocks.map(({ block }) => block.switchAt?.getTime()), ...midnights]).filter((time) => time < horizon);
  const entries = [now.getTime(), ...shown].map((at) => entryAt(blocks, at, changes.find((change) => change > at) ?? null, timeZone, words));
  if (recurs) entries.push(unknownEntry(horizon, blocks, words));
  return entries;
}

/**
 * A reading taken during a pause's break and planned after the break ran out (the watch kept it
 * while it could not read FamilyFi): the pause blocks again until its own end, as FamilyFi does.
 */
function afterBreak(group: Group, now: Date): Group {
  const { active, until, resumesAt } = group.suspension;
  if (active || !resumesAt || Date.parse(resumesAt) > now.getTime()) return group;
  if (until !== null && Date.parse(until) <= now.getTime()) return group;
  return { ...group, suspension: { active: true, until, by: group.suspension.by } };
}

/** The household's midnights after `now`, for `hours` and a day more. */
function householdMidnights(now: Date, timeZone: string, hours: number): number[] {
  const today = zonedParts(now, timeZone);
  return Array.from({ length: Math.ceil(hours / 24) + 1 }, (_, index) => {
    const day = addCalendarDays(today.year, today.month, today.day, index + 1);
    return zonedWallTimeToUtc(timeZone, day.year, day.month, day.day, 0, 0).getTime();
  });
}

function entryAt(blocks: GroupBlock[], at: number, nextAt: number | null, timeZone: string, words: Words): FamilyEntry {
  const { t } = words;
  const under = blocks.filter(({ block }) => block.from.getTime() <= at && (block.to === null || block.to.getTime() > at));
  const now = gather(under.map(({ group, block }) => ({ group, ...nameAt(block, at, words), at: block.to })), words);
  const changes =
    nextAt === null
      ? []
      : [
          ...blocks.filter(({ block }) => block.to?.getTime() === nextAt).map(({ group, block }) => ({ group, kind: "end" as const, ...nameAt(block, nextAt - 1, words), at: block.to })),
          ...blocks.filter(({ block }) => block.from.getTime() === nextAt).map(({ group, block }) => ({ group, kind: "start" as const, ...nameAt(block, nextAt, words), at: block.from })),
        ];
  // A change at one instant can be several (Bedtime ends for one group as Homework starts for another): the first is told.
  const first = changes[0];
  const next = first ? { ...gather(changes.filter((change) => change.kind === first.kind && change.name === first.name && change.pause === first.pause), words)[0]!, kind: first.kind } : null;
  const base = { from: new Date(at).toISOString(), now, next, unknown: false };
  // A block with no end and nothing after it is told as itself: "Block for Abby", "No end time".
  const on = now[0];
  if (!next && on) {
    return { ...base, title: on.name, who: on.who, line: t("groups.nextNoEndTime"), short: t("groups.nextOnFor", { block: on.name, names: on.who }), privateShort: on.name };
  }
  if (!next) {
    const nothing = t("groups.nextNothing");
    return { ...base, title: nothing, who: "", line: "", short: nothing, privateShort: nothing };
  }
  // "Starts at 9:00 PM" today, "Ends tomorrow at 7:00 AM", "Starts Sat at 10:00 AM".
  const when = new Date(next.at!);
  const time = formatClock(when, timeZone, words);
  const day = isSameDay(when, new Date(at), timeZone) ? null : relativeDayLabel(when, timeZone, new Date(at), words);
  const block = next.name;
  const names = next.who;
  const told = { ...base, title: next.name, who: next.who };
  if (next.kind === "start") {
    return {
      ...told,
      line: day === null ? t("groups.nextStartsAt", { time }) : t("groups.nextStartsDayAt", { day, time }),
      short: t("groups.nextStartsForIn", { block, names }),
      privateShort: t("groups.nextStartsIn", { block }),
    };
  }
  return {
    ...told,
    line: day === null ? t("groups.nextEndsAt", { time }) : t("groups.nextEndsDayAt", { day, time }),
    short: t("groups.nextEndsForIn", { block, names }),
    privateShort: t("groups.nextEndsIn", { block }),
  };
}

function unknownEntry(horizon: number, blocks: GroupBlock[], words: Words): FamilyEntry {
  const { unknownTitle, unknownLine } = familyNextWords(words);
  const under = blocks.filter(({ block }) => block.from.getTime() <= horizon && (block.to === null || block.to.getTime() > horizon));
  return {
    from: new Date(horizon).toISOString(),
    now: gather(under.map(({ group, block }) => ({ group, ...nameAt(block, horizon, words), at: block.to })), words),
    next: null,
    title: unknownTitle,
    who: "",
    line: unknownLine,
    short: unknownTitle,
    privateShort: unknownTitle,
    unknown: true,
  };
}

/** A block's name at `at`: a block that ran into another is told as the first until it ends, then as the one that ends it. */
function nameAt(block: HeadsUpBlock, at: number, { t }: Words): { name: string; pause: boolean } {
  const switched = block.switchAt !== null && at >= block.switchAt.getTime();
  const pause = switched ? block.endPause : block.pause;
  return { name: pause ? t("groups.nextBlock") : switched ? block.endName : block.name, pause };
}

/** Blocks with the same name, kind of block and time, as one item naming every group. */
function gather(items: { group: Pick<Group, "id" | "name">; name: string; pause: boolean; at: Date | null }[], words: Words): FamilyItem[] {
  const out: (FamilyItem & { groups: string[] })[] = [];
  for (const item of items) {
    const at = item.at?.toISOString() ?? null;
    const same = out.find((entry) => entry.name === item.name && entry.pause === item.pause && entry.at === at);
    if (same) {
      if (!same.groupIds.includes(item.group.id)) {
        same.groupIds.push(item.group.id);
        same.groups.push(item.group.name);
      }
    } else out.push({ name: item.name, pause: item.pause, who: "", groupIds: [item.group.id], groups: [item.group.name], at });
  }
  return out.map(({ groups, ...entry }) => ({ ...entry, who: listText([...new Set(groups)], words) }));
}
