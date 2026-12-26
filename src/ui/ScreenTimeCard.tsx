"use client";

import { Pressable, StyleSheet, Text, View } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import type { RoutineCardView } from "@/lib/routine-status";
import type { Rule } from "@/lib/rules";
import { picked, profileSummary, profileWhen, screenTimeCopy, type ScreenTime, type ScreenTimeDevice, type ScreenTimeProfile } from "@/lib/screen-time-profiles";
import type { Group } from "@/lib/types";

import { Alert } from "./Alert";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";

/**
 * A child's Screen Time on their page, as every client shows it: the apps that always stay on, then
 * their profiles, each with what it does and the rules that turn it on. Until the child has FamilyFi
 * Me on an iPhone or iPad the card only says so; with Screen Time off on it, the profiles stay
 * listed under a warning that they do nothing yet. `routine` is what reached the child's phones
 * (`routineCardView`): warnings for what failed, a muted line for what worked, is on its way or
 * can't be known (a phone FamilyFi can't tell of a change), and a warning on a profile whose pick
 * matches none of the phone's apps.
 */
export function ScreenTimeCard({
  group,
  screenTime,
  status,
  device,
  rules,
  onNew,
  onOpenProfile,
  onOpenAlwaysAllowed,
  onRetry,
  disabled,
  routine,
}: {
  group: Pick<Group, "name">;
  screenTime: ScreenTime | null;
  status: "loading" | "failed" | "ready";
  device: ScreenTimeDevice;
  /** The household's rules, for the names of the ones a profile follows. */
  rules: Pick<Rule, "id" | "name">[];
  onNew: () => void;
  onOpenProfile: (profile: ScreenTimeProfile) => void;
  onOpenAlwaysAllowed: () => void;
  onRetry: () => void;
  disabled?: boolean;
  routine?: RoutineCardView | null;
}) {
  const words = useWords();
  const copy = screenTimeCopy(words);
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const large = useLargeText();
  const paired = device !== "none";
  const off = disabled || status !== "ready";
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]} testID="screen-time">
      <View style={[styles.head, large && styles.headStacked]}>
        <Text role="heading" aria-level={2} style={[text, styles.title, !large && styles.titleBeside, { color: ui.color("ink") }]}>
          {copy.title}
        </Text>
        {paired ? (
          <Pressable
            role="button"
            aria-disabled={off}
            disabled={off}
            onPress={onNew}
            testID="screen-time-new"
            style={({ pressed }) => [styles.touch, off && { opacity: 0.4 }, pressed && !off && { opacity: PRESS_OPACITY }]}
          >
            <Text style={[text, styles.title, { color: ui.color("accent") }]}>{copy.newProfile}</Text>
          </Pressable>
        ) : (
          <View style={styles.touch} />
        )}
      </View>
      <Text style={[text, styles.line, { color: ui.color("muted") }]}>{paired ? copy.line(group.name) : copy.notPaired(group.name)}</Text>
      {!paired ? null : status === "failed" ? (
        <View style={styles.block}>
          <Alert tone="danger" action={{ label: copy.tryAgain, onPress: onRetry, testID: "screen-time-retry" }}>
            {copy.loadFailed}
          </Alert>
        </View>
      ) : !screenTime ? (
        <Text style={[text, styles.block, { color: ui.color("muted") }]}>{copy.loading}</Text>
      ) : (
        <>
          {device === "off" ? (
            <View style={styles.block}>
              <Alert tone="warning" title={copy.offTitle(group.name)} role="status" testID="screen-time-off">
                {copy.offBody}
              </Alert>
            </View>
          ) : null}
          {device === "on" && routine
            ? routine.alerts.map((alert) => (
                <View key={alert.testID} style={styles.block}>
                  <Alert tone="warning" title={alert.title} role="status" testID={alert.testID}>
                    {alert.body}
                  </Alert>
                </View>
              ))
            : null}
          {device === "on" && routine
            ? routine.lines.map((line) => (
                <Text key={line.testID} testID={line.testID} style={[text, styles.line, { color: ui.color("muted") }]}>
                  {line.text}
                </Text>
              ))
            : null}
          <Row
            icon="check-circle"
            title={copy.alwaysAllowed.title}
            lines={[{ text: copy.alwaysAllowed.summary(screenTime.alwaysAllowed?.counts ?? null) }]}
            onPress={onOpenAlwaysAllowed}
            disabled={disabled}
            testID="screen-time-always-allowed"
          />
          <Text role="heading" aria-level={3} style={[text, styles.label, { color: ui.color("ink-2"), borderTopColor: ui.color("hairline") }]}>
            {copy.profiles}
          </Text>
          {screenTime.profiles.length === 0 ? <Text style={[text, styles.empty, { color: ui.color("muted") }]}>{copy.empty}</Text> : null}
          {screenTime.profiles.map((profile) => (
            <Row
              key={profile.id}
              icon="app-window"
              title={profile.name}
              lines={[
                { text: profileSummary(profile, words), warning: !picked(profile.counts) },
                { text: profileWhen(profile, rules, words) },
                ...(device === "on" && routine?.unmatched.includes(profile.id) ? [{ text: copy.routine.unmatched(group.name), warning: true }] : []),
              ]}
              onPress={() => onOpenProfile(profile)}
              disabled={disabled}
              testID={`screen-time-profile-${profile.id}`}
            />
          ))}
        </>
      )}
    </View>
  );
}

function Row({
  icon,
  title,
  lines,
  onPress,
  disabled,
  testID,
}: {
  icon: "check-circle" | "app-window";
  title: string;
  lines: { text: string; warning?: boolean }[];
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  return (
    <Pressable
      role="button"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.row, { borderTopColor: ui.color("hairline") }, pressed && { opacity: PRESS_OPACITY }]}
    >
      <View aria-hidden style={[styles.glyph, { backgroundColor: ui.color("field") }]}>
        <ui.Icon name={icon} size={17} color={ui.color("ink-2")} />
      </View>
      <View style={styles.words}>
        <Text style={[text, styles.title, { color: ui.color("ink") }]}>{title}</Text>
        {lines.map((line) =>
          line.warning ? (
            <View key={line.text} style={styles.warning}>
              <ui.Icon name="warning" size={14} color={ui.color("paused")} />
              <Text style={[text, styles.warningText, { color: ui.color("paused") }]}>{line.text}</Text>
            </View>
          ) : (
            <Text key={line.text} style={[text, { color: ui.color("ink-2") }]}>
              {line.text}
            </Text>
          ),
        )}
      </View>
      <ui.Icon name="caret-right" size={16} color={ui.color("chevron")} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingTop: 4 },
  headStacked: { flexDirection: "column", alignItems: "flex-start", gap: 0, paddingTop: 12 },
  title: { fontWeight: "600" },
  titleBeside: { flex: 1 },
  touch: { minHeight: 44, justifyContent: "center" },
  line: { paddingHorizontal: 18, paddingBottom: 14 },
  block: { paddingHorizontal: 18, paddingBottom: 14 },
  label: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 8, fontWeight: "600", borderTopWidth: StyleSheet.hairlineWidth },
  empty: { paddingHorizontal: 18, paddingBottom: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  glyph: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  warning: { flexDirection: "row", alignItems: "center", gap: 6 },
  warningText: { fontWeight: "500" },
});
