"use client";

import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { SETUP_COPY as COPY, SKIPPABLE_SETUP_STEPS, type SetupStepId, type SetupStepState, type SetupStepView } from "@/lib/setup-steps";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { CardHead, Fold, Row } from "./CheckupContent";
import { useUI } from "./UIContext";

export type SetupRow = { id: SetupStepId; state: SetupStepState; view: SetupStepView };

/**
 * The Setup page's card, on the web and in the app: each step still to do as a Checkup-style row
 * with its one action and, where it may be skipped, Skip; the steps done or skipped fold away under
 * one line, as Checkup's passed checks do.
 */
export function SetupCard({
  rows,
  disabled = false,
  saving = false,
  onSave,
  onSkip,
}: {
  rows: SetupRow[];
  disabled?: boolean;
  /** The time zone is being saved. */
  saving?: boolean;
  onSave: (body: { timezone: string }) => void;
  onSkip: (id: SetupStepId) => void;
}) {
  const ui = useUI();
  const [showDone, setShowDone] = useState(false);
  const open = rows.filter((row) => row.state === "todo");
  const finished = rows.filter((row) => row.state !== "todo");
  const body = [styles.body, { fontFamily: ui.font }];
  const action = [styles.action, { fontFamily: ui.font, color: ui.color("accent") }];
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]} testID="setup-steps">
      <CardHead
        title={COPY.card}
        sub={COPY.intro}
        trailing={<Text style={[body, { color: ui.color("ink-3") }]}>{COPY.count(finished.length, rows.length)}</Text>}
      />
      {open.map(({ id, view }) => (
        <Row key={id} icon={view.icon} testID={`setup-step-${id}`}>
          <View style={styles.grow}>
            <Text style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]}>{view.title}</Text>
            <Text style={[body, { color: ui.color("ink-2") }]}>{view.body}</Text>
            <View style={styles.actions}>
              {"save" in view.action ? (
                <Button
                  label={view.action.label}
                  size="md"
                  busy={saving}
                  disabled={disabled}
                  onPress={() => "save" in view.action && onSave(view.action.save)}
                  testID={`setup-action-${id}`}
                />
              ) : (
                <ui.Link href={view.action.href} testID={`setup-action-${id}`}>
                  <Text style={[action, styles.target]}>{view.action.label}</Text>
                </ui.Link>
              )}
              {SKIPPABLE_SETUP_STEPS.includes(id) ? (
                <Pressable role="button" aria-disabled={disabled} disabled={disabled} onPress={() => onSkip(id)} accessibilityLabel={`${COPY.skip}: ${view.title}`} testID={`setup-skip-${id}`}>
                  <Text style={[styles.action, styles.target, { fontFamily: ui.font, color: ui.color("ink-3") }]}>{COPY.skip}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Row>
      ))}
      {finished.length ? (
        <>
          <Fold icon="check-circle" label={COPY.doneCount(finished.length)} open={showDone} onPress={() => setShowDone(!showDone)} testID="setup-done" />
          {showDone ? (
            <View style={styles.doneList}>
              {finished.map(({ id, state, view }) => (
                <Text key={id} style={[body, { color: ui.color("ink-2") }]} testID={`setup-finished-${id}`}>
                  {state === "skipped" ? `${view.title} · ${COPY.skipped}` : `✓ ${view.done}`}
                </Text>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/** What Setup says once its last step is done while it is open: a success Alert, and the way to Family. */
export function SetupDone({ onOpenFamily }: { onOpenFamily: () => void }) {
  return (
    <Alert tone="success" title={COPY.allDone.title} action={{ label: COPY.allDone.action, onPress: onOpenFamily, testID: "setup-open-family" }} testID="setup-all-done">
      {COPY.allDone.body}
    </Alert>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 14, lineHeight: 20 },
  action: { fontSize: 14, lineHeight: 21, fontWeight: "600" },
  // A 44pt touch target on a phone without moving the text: the web's anchor is its own box.
  target: { paddingVertical: 4 },
  actions: { marginTop: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16, rowGap: 4 },
  doneList: { gap: 4, paddingHorizontal: 16, paddingBottom: 12 },
});
