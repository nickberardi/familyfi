"use client";

import { useWords } from "@/i18n/WordsProvider";
import { StyleSheet, Text, View } from "react-native";

import { noRulesFor, rulesCopy, rulesScopeHref } from "@/lib/rule-list";
import type { Group } from "@/lib/types";

import { FilterChips } from "./FilterChips";
import { useUI } from "./UIContext";

/** The groups some rule covers, to narrow the list to one; "All" shows every rule. */
export function RuleScopeChips({ chips, scopedId }: { chips: Pick<Group, "id" | "name">[]; scopedId: string | null }) {
  const copy = rulesCopy(useWords());
  return (
    <FilterChips
      label={copy.scopeLabel}
      chips={[{ id: null, label: copy.all }, ...chips.map((chip) => ({ id: chip.id, label: chip.name }))]}
      selected={scopedId}
      hrefOf={rulesScopeHref}
      testID="rule-scope"
    />
  );
}

/** A group with no rules yet, and the way to make one. */
export function NoRulesCard({ group, newHref }: { group: Pick<Group, "name" | "kind">; newHref: string }) {
  const words = useWords();
  const ui = useUI();
  return (
    <View style={[styles.card, styles.noRules, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]}>
      <Text style={[styles.body, styles.grow, { fontFamily: ui.font, color: ui.color("ink") }]}>{noRulesFor(group, words)}</Text>
      <ui.Link href={newHref}>
        <Text style={[styles.body, styles.newRule, { fontFamily: ui.font, backgroundColor: ui.color("accent"), color: ui.color("ink-on-fill") }]}>
          {rulesCopy(words).newRule}
        </Text>
      </ui.Link>
    </View>
  );
}

/** The groups no rule covers: they stay online and unfiltered. */
export function UnruledNote({ names }: { names: string[] }) {
  const words = useWords();
  const ui = useUI();
  return (
    <View style={[styles.card, styles.unruled, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]}>
      <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink") }]}>{words.t("rules.unruled", { names: names.join(", "), count: names.length })}</Text>
      <ui.Link href="/rules/new">
        <Text style={[styles.body, { fontFamily: ui.font, fontWeight: "600", color: ui.color("accent") }]}>{rulesCopy(words).newRule}</Text>
      </ui.Link>
    </View>
  );
}

/** How rules reach the gateway. */
export function RulesFootnote() {
  const ui = useUI();
  return <Text style={[styles.body, styles.footnote, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{rulesCopy(useWords()).footnote}</Text>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, padding: 18 },
  noRules: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  unruled: { flexDirection: "row", flexWrap: "wrap", columnGap: 4 },
  grow: { flex: 1 },
  body: { fontSize: 14, lineHeight: 20 },
  newRule: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, fontWeight: "600", overflow: "hidden" },
  footnote: { maxWidth: 560, lineHeight: 20 },
});
