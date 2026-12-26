import type { Words } from "@/i18n/words";
import { formatClock } from "@/lib/display";
import { groupAskLine, waitingAsk } from "@/lib/group-ask";
import { groupHeaderActions } from "@/lib/group-actions";
import type { GroupCardRun } from "@/lib/group-writes";
import { groupLift, type Rule } from "@/lib/rules";
import type { Device, Group } from "@/lib/types";

import type { AskAction, ZoneAction } from "./CardActions";

/**
 * A group's one button, as every client draws it: Block, Unblock or Resume (with a Block button
 * default, Block and Unblock act on that rule), and a dropdown (`menu`): More time first while a timed
 * block or unblock lasts, then, while a category, app or website rule blocks the group or is lifted
 * for it, Block internet, and unblock or block again one rule for the group. Each
 * tap goes to `onRun` (`runGroupCardAction`); `enabled` is false while the view is stale or a write
 * is in flight. The group's page lists each rule with its own Pause or Resume (`GroupSchedule`), so its
 * dropdown (`pageMenu`) holds only More time and Block internet. While an ask from FamilyFi Me waits,
 * its strip (`ask`: what was asked and when) has Answer, which opens the answer sheet. With the
 * household's `devices`, an ask about one of them names it, and with `onUnblockDevice` too the dropdown
 * ends with Unblock for each device of the group blocked on its own.
 */
export function groupCardControls(
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  onRun: (tap: GroupCardRun) => void,
  enabled = true,
  devices: Device[] | undefined,
  onUnblockDevice: ((mac: string) => void) | undefined,
  words: Words,
): { action: ZoneAction; menu: ZoneAction[]; pageMenu: ZoneAction[]; ask: AskAction | null } {
  const header = groupHeaderActions(group, rules, timezone, now, onUnblockDevice ? devices : undefined, words);
  const liftedUntil = (ruleIds: string[]) => {
    const rule = rules.find((candidate) => candidate.id === ruleIds[0]);
    return (rule && groupLift(rule, group.id, now)?.until) ?? null;
  };
  const asHeader = (spec: typeof header.action, strong: boolean): ZoneAction => ({
    label: spec.label,
    strong,
    disabled: !enabled,
    onPress: () =>
      // Putting the Block button rule back can be undone to when its lift ended.
      onRun({
        kind: "header",
        run: spec.run,
        ...(spec.ruleId ? { ruleId: spec.ruleId, name: spec.name ?? "" } : {}),
        ...(spec.run === "resumeRule" && spec.ruleId ? { liftedUntil: liftedUntil([spec.ruleId]) } : {}),
      }),
    testID: `group-action-${spec.run}-${group.id}`,
  });
  const menu = header.menu.map((item): ZoneAction => {
    if (item.run === "unblockDevice") {
      return { label: item.label, disabled: !enabled, onPress: () => onUnblockDevice?.(item.deviceMac), testID: `group-menu-unblock-device-${item.deviceMac}` };
    }
    const { run, ruleIds, name } = item;
    return {
      label: item.label,
      disabled: !enabled,
      onPress: () =>
        onRun(run === "blockInternet" ? { kind: "header", run: "block" } : { kind: "rule", run, ruleIds, name, wording: "unblock", ...(run === "resume" ? { liftedUntil: liftedUntil(ruleIds) } : {}) }),
      testID: run === "blockInternet" ? `group-menu-block-${group.id}` : `group-menu-${run}-${ruleIds.join("-")}-${group.id}`,
    };
  });
  const pageMenu = menu.filter((_, index) => header.menu[index]!.run === "blockInternet");
  // More time leads the dropdown, so the header keeps one control.
  const more = header.more ? asHeader(header.more, false) : null;
  const askLine = groupAskLine(group, now, devices, words);
  const asked = waitingAsk(group, now);
  const ask: AskAction | null =
    askLine && asked
      ? {
          label: askLine,
          at: formatClock(new Date(asked.at), timezone, words),
          disabled: !enabled,
          onPress: () => onRun({ kind: "ask" }),
          testID: `group-ask-${group.id}`,
          lineTestID: `group-ask-line-${group.id}`,
        }
      : null;
  return {
    action: asHeader(header.action, true),
    menu: more ? [more, ...menu] : menu,
    pageMenu: more ? [more, ...pageMenu] : pageMenu,
    ask,
  };
}
