"use client";

import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { Button, type ButtonKind } from "./Button";
import { useUI } from "./UIContext";

/**
 * The header and footer a shared dialog's content draws, so the web's dialog and the phone's
 * sheet put the same title, consequence and actions in the same places.
 */
export function DialogHeader({ title, body, titleId }: { title: string; body?: string; titleId?: string }) {
  const ui = useUI();
  return (
    <View style={styles.header}>
      <Text role="heading" aria-level={2} id={titleId} style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]}>
        {title}
      </Text>
      {body ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{body}</Text> : null}
    </View>
  );
}

export type DialogAction = {
  label: string;
  onPress: () => void;
  kind?: Extract<ButtonKind, "primary" | "secondary" | "destructive">;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
};

/**
 * Cancel on the left of the actions, right-aligned, the main action right-most. With more than
 * one action the footer stacks full-width buttons, the main action on top and Cancel last.
 * `leading` sits on the far left, or above a stacked footer: an Edit sheet's "Delete…", or the
 * category sheet's "On a schedule…" (`DialogTextAction`). In a row, Cancel and the action stay
 * together at the right and wrap under `leading` when the row is too narrow. `main` draws a main
 * action the content renders itself, such as a link drawn as the primary button, in place of
 * `actions`.
 */
export function DialogFooter({
  cancelLabel = "Cancel",
  onCancel,
  cancelTestID,
  cancelDisabled,
  actions = [],
  main,
  leading,
}: {
  cancelLabel?: string;
  onCancel: () => void;
  cancelTestID?: string;
  /** Locks Cancel while a save runs. */
  cancelDisabled?: boolean;
  /** Main action last. */
  actions?: readonly DialogAction[];
  main?: ReactNode;
  leading?: ReactNode;
}) {
  const cancel = <Button kind="cancel" size="md" label={cancelLabel} onPress={onCancel} disabled={cancelDisabled} testID={cancelTestID} grow={actions.length > 1} />;
  if (actions.length > 1) {
    return (
      <View style={[styles.footer, styles.stacked]}>
        {leading ? <View style={styles.stackedLeading}>{leading}</View> : null}
        {[...actions].reverse().map((action) => (
          <Button key={action.label} size="md" grow kind={action.kind ?? "primary"} label={action.label} onPress={action.onPress} disabled={action.disabled} busy={action.busy} testID={action.testID} />
        ))}
        {cancel}
      </View>
    );
  }
  return (
    <View style={[styles.footer, styles.row]}>
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <View style={styles.pair}>
        {cancel}
        {main ? <View style={styles.shrink}>{main}</View> : null}
        {actions.map((action) => (
          <Button
            key={action.label}
            size="md"
            kind={action.kind ?? "primary"}
            label={action.label}
            onPress={action.onPress}
            disabled={action.disabled}
            busy={action.busy}
            testID={action.testID}
            style={styles.shrink}
            labelStyle={styles.shrink}
          />
        ))}
      </View>
    </View>
  );
}

/** A footer's text action on the far left (`leading`): 14px semibold with no fill or border. */
export function DialogTextAction({ label, tone = "accent" }: { label: string; tone?: "accent" | "danger" }) {
  const ui = useUI();
  return (
    <View style={styles.textAction}>
      <Text style={[styles.textActionLabel, { fontFamily: ui.font, color: ui.color(tone) }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: 6, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 4 },
  title: { fontSize: 17, lineHeight: 24, fontWeight: "600", letterSpacing: -0.2 },
  body: { fontSize: 14, lineHeight: 20 },
  footer: { paddingHorizontal: 18, paddingTop: 4, paddingBottom: 18, gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center" },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  leading: { marginRight: "auto", flexShrink: 1 },
  pair: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 8, marginLeft: "auto", flexShrink: 1 },
  shrink: { flexShrink: 1 },
  textAction: { minHeight: Platform.OS === "web" ? 36 : 44, justifyContent: "center" },
  textActionLabel: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  stackedLeading: { alignSelf: "flex-start" },
});
