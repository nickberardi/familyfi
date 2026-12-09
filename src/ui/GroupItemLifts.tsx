"use client";

import { StyleSheet, Text, View } from "react-native";

import type { GroupItemLift, GroupFilterItem } from "@/lib/item-lifts";

import { CardButton, CardTextButton } from "./CardActions";
import { useUI } from "./UIContext";

/** The words of a group card's item rows, on every client. */
export const GROUP_ITEM_COPY = {
  endNow: "End now",
  unblock: "Unblock",
  heading: (rule: string) => `In ${rule}`,
} as const;

/**
 * The lines for items of a filter rule lifted for the group (`groupItemLifts`), in its schedule's
 * list: "Roblox allowed · until 5:10 PM", the countdown until the filter has it, and End now.
 */
export function GroupItemLiftRows({
  groupId,
  lifts,
  enabled,
  onEnd,
}: {
  groupId: string;
  lifts: GroupItemLift[];
  enabled: boolean;
  onEnd: (lift: GroupItemLift) => void;
}) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  return lifts.map((lift) => (
    <View
      key={`${lift.ruleId}-${lift.item}`}
      role="listitem"
      testID={`item-lift-${lift.item}-${groupId}`}
      style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.color("hairline") }]}
    >
      <View style={styles.grow}>
        <Text style={[text, { color: ui.color("ink") }]}>
          <Text style={{ fontWeight: "600" }}>{lift.title}</Text>
          <Text style={{ color: ui.color("ink-2") }}> · {lift.until}</Text>
        </Text>
        {lift.note ? <Text style={[text, { color: ui.color("ink-2") }]}>{lift.note}</Text> : null}
      </View>
      <CardButton
        action={{ label: GROUP_ITEM_COPY.endNow, disabled: !enabled, onPress: () => onEnd(lift), testID: `item-lift-end-${lift.item}-${groupId}` }}
      />
    </View>
  ));
}

/**
 * What each of the group's filter rules blocks for it (`groupFilterItems`), under the rule's name,
 * each item with Unblock, which opens its unblock sheet for this group alone.
 */
export function GroupFilterItems({
  groupId,
  rules,
  enabled,
  onUnblock,
}: {
  groupId: string;
  rules: { ruleId: string; ruleName: string; items: GroupFilterItem[] }[];
  enabled: boolean;
  onUnblock: (item: GroupFilterItem) => void;
}) {
  const ui = useUI();
  if (!rules.length) return null;
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  return (
    <View style={styles.box} testID={`filter-items-${groupId}`}>
      {rules.map((rule) => (
        <View key={rule.ruleId}>
          <Text role="heading" aria-level={3} style={[text, { fontWeight: "600", color: ui.color("ink") }]}>
            {GROUP_ITEM_COPY.heading(rule.ruleName)}
          </Text>
          <View role="list">
            {rule.items.map((item, index) => (
              <View
                key={item.item}
                role="listitem"
                style={[styles.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.color("hairline") }]}
              >
                <Text style={[text, styles.grow, { color: ui.color("ink") }]}>{item.name}</Text>
                <CardTextButton
                  action={{
                    label: GROUP_ITEM_COPY.unblock,
                    disabled: !enabled,
                    onPress: () => onUnblock(item),
                    testID: `item-unblock-${item.item}-${groupId}`,
                  }}
                />
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 12, paddingHorizontal: 12, paddingTop: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  grow: { flex: 1, minWidth: 0 },
});
