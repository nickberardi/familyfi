"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import Link from "next/link";
import type { GroupSheetTarget } from "@/lib/group-pause-sheet";
import { runGroupCardAction } from "@/lib/group-writes";
import { appSheet, cardMarks, categorySheet, categorySlotStates } from "@/lib/category-marks";
import { internetWindowsForGroup, type Rule } from "@/lib/rules";
import type { UpstreamCategoryRow } from "@/lib/upstream";
import type { Group } from "@/lib/types";
import { groupCardControls } from "@/ui/group-card-controls";
import { GroupCardMarks } from "@/ui/GroupCardMarks";
import { GroupSchedule, groupScheduleCopy } from "@/ui/GroupSchedule";
import { useAppData } from "./AppDataProvider";
import { useDeviceBlock } from "./DeviceBlockSheet";
import { FilterSheet, type FilterSheetState } from "./filters/FilterSheet";
import { GroupCardFrame } from "@/ui/GroupCardFrame";
import { GroupCardLinks } from "@/ui/ExpandingGroupCard";

/**
 * A person or group of things, as the Family and Things pages show it.
 *
 * Closed, the card is its state and one row of marks: the Internet mark (all internet on
 * every device), a divider, then its categories with FamilyFi's own rules first. Opening
 * it — the header, or any mark — puts the group's Block, Unblock or Resume in the header's
 * corner, and shows its schedule (every rule on one bar, and today's windows), its categories
 * and app rules. Pausing one rule for the group happens on its page, which the schedule links
 * to; the card's only button is the group's own, whose dropdown also unblocks a device blocked on its
 * own. Show less closes it.
 */
export function GroupCard({
  group,
  href,
  timezone,
  rules,
  catalogNames,
  upstreamCategories,
  onSheet,
}: {
  group: Group;
  href: string;
  timezone: string;
  rules: Rule[];
  catalogNames: Map<string, string>;
  upstreamCategories: UpstreamCategoryRow[];
  /** Opens the group's block or unblock sheet. */
  onSheet: (target: GroupSheetTarget) => void;
}) {
  const words = useWords();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState<FilterSheetState | null>(null);
  const { devices, store, busy } = useAppData();
  const device = useDeviceBlock(timezone);

  const now = new Date();
  const windows = internetWindowsForGroup(rules, group.id, now);

  const marks = cardMarks(categorySlotStates(group, rules, upstreamCategories, timezone, now, words), { open, more });
  const header = groupCardControls(group, rules, timezone, now, (tap) => runGroupCardAction(store.mutate, group, tap, onSheet, words), !busy, devices, device.unblock, words);

  return (
    <GroupCardFrame
      group={group}
      rules={rules}
      windows={windows}
      timezone={timezone}
      now={now}
      open={open}
      onToggle={() => setOpen(!open)}
      action={header.action}
      ask={header.ask}
      menu={header.menu}
      devices={devices}
    >

      {open ? (
        <div className="px-3 pb-3">
          <GroupSchedule
            group={group}
            rules={rules}
            timezone={timezone}
            now={now}
            variant="card"
            footer={
              <Link href={href} className="self-end text-[14px] font-semibold text-[var(--ff-accent)]" data-testid={`schedule-details-${group.id}`}>
                {groupScheduleCopy(words).details}
              </Link>
            }
          />
        </div>
      ) : null}

      <GroupCardMarks
        group={group}
        windows={windows}
        timezone={timezone}
        now={now}
        rules={rules}
        catalogNames={catalogNames}
        open={open}
        marks={marks}
        more={more}
        onOpen={() => setOpen(true)}
        onCategory={(item) => setSheet(categorySheet(item))}
        onToggleMore={() => setMore(!more)}
        onApp={(rule) => setSheet(appSheet(group, rule, catalogNames, timezone, now, words))}
      />

      {open ? (
        <GroupCardLinks group={group} detailsHref={href} onShowLess={() => setOpen(false)} />
      ) : null}

      {sheet ? (
        <FilterSheet group={group} state={sheet} onClose={() => setSheet(null)} />
      ) : null}
      {device.sheet}
    </GroupCardFrame>
  );
}

