"use client";

import { Pressable, StyleSheet, Text, View } from "react-native";

import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import { initials } from "@/lib/display";
import { noMembersAttention, syncStatusCard } from "@/lib/sync-copy";
import type { Session, SyncStatus } from "@/lib/types";

import { PRESS_OPACITY, tokenOf, useUI } from "./UIContext";

/**
 * The cards beside the web's navigation, which the app shows at the top of More: whether the
 * gateway is in sync (with Sync now when it is not), groups that need a
 * device, and who is signed in.
 */

function useText() {
  const ui = useUI();
  return (size: number, lineHeight: number, token: string) => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
}

function Card({ tone, label, children, testID }: { tone?: "paused"; label?: string; children: React.ReactNode; testID?: string }) {
  const ui = useUI();
  return (
    <View
      role={label ? "region" : undefined}
      aria-label={label}
      style={[
        styles.card,
        tone === "paused"
          ? { backgroundColor: ui.color("paused-fill"), borderColor: ui.color("paused-line") }
          : { backgroundColor: ui.color("card"), borderColor: ui.color("line") },
      ]}
      testID={testID}
    >
      {children}
    </View>
  );
}

function CardButton({ label, fill, ink, onPress, disabled, testID }: { label: string; fill: string; ink: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const ui = useUI();
  const text = useText();
  return (
    <Pressable
      role="button"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.button, { backgroundColor: ui.color(fill) }, disabled && { opacity: 0.4 }, pressed && !disabled && { opacity: PRESS_OPACITY }]}
    >
      <Text style={[text(14, 20, ink), styles.buttonLabel]}>{label}</Text>
    </Pressable>
  );
}

/** Whether the gateway is in sync, why not, and Sync now (or Settings) when it is not. */
export function SyncStatusCard({
  sync,
  busy,
  error,
  notice,
  onReconcile,
  disabled,
}: {
  sync: SyncStatus | null;
  busy: boolean;
  error?: string | null;
  notice?: string | null;
  onReconcile: () => void;
  /** No reconcile while the household is stale. */
  disabled?: boolean;
}) {
  const ui = useUI();
  const text = useText();
  const status = syncStatusCard(sync, { busy, error, notice }, useWords());
  return (
    <Card testID="sync-status">
      <View style={styles.titleRow}>
        <View style={[styles.dot, { backgroundColor: ui.color(tokenOf(status.dot)) }]} />
        <Text style={[text(14, 20, "ink"), styles.bold]}>{status.title}</Text>
      </View>
      <Text style={[text(14, 20, "muted"), styles.body]}>{status.message}</Text>
      {status.showReconcile ? (
        <CardButton label={status.reconcile} fill="accent-fill" ink="accent" onPress={onReconcile} disabled={busy || disabled} testID="sync-reconcile" />
      ) : null}
      {status.settings ? (
        <ui.Link href={status.settings.href} testID="sync-open-settings">
          <View style={[styles.button, { backgroundColor: ui.color("accent-fill") }]}>
            <Text style={[text(14, 20, "accent"), styles.buttonLabel]}>{status.settings.label}</Text>
          </View>
        </ui.Link>
      ) : null}
    </Card>
  );
}

/** Groups whose rules wait for a device, with the way to assign one. Nothing when none wait. */
export function DeviceAttentionCard({ sync }: { sync: SyncStatus | null }) {
  const ui = useUI();
  const text = useText();
  const words = useWords();
  const attention = noMembersAttention(sync?.issues ?? [], words);
  if (!attention) return null;
  return (
    <Card tone="paused" testID="device-attention">
      <Text style={[text(14, 20, "paused"), styles.bold]}>{attention.title}</Text>
      <Text style={[text(14, 20, "muted"), styles.body]}>{attention.message}</Text>
      <ui.Link href={attention.href} testID="device-attention-link">
        <View style={[styles.button, { backgroundColor: ui.color("paused-fill-strong") }]}>
          <Text style={[text(14, 20, "paused"), styles.buttonLabel]}>{words.t("settings.statusAssign")}</Text>
        </View>
      </ui.Link>
    </Card>
  );
}

/**
 * Who is signed in, and Sign out. In the web's rail a longer "Sign out" leaves the name a few
 * letters, so outside English it goes under a name that doesn't fit beside it.
 */
export function AccountCard({ session, onSignOut, label }: { session: Pick<Session, "displayName" | "username"> | null; onSignOut: () => void; label?: string }) {
  const ui = useUI();
  const text = useText();
  const words = useWords();
  return (
    <View style={[styles.account, !isEnglish(words) && styles.accountWraps, { backgroundColor: ui.color("card-veil") }]} testID="account-card">
      <View style={[styles.avatar, { backgroundColor: ui.color("person-fill") }]}>
        <Text maxFontSizeMultiplier={1.2} style={[text(14, 20, "on"), styles.bold]}>
          {initials(session?.displayName ?? "A")}{/* not shown: one letter until the name loads, not a word */}
        </Text>
      </View>
      <View style={[styles.who, !isEnglish(words) && styles.whoWhole]}>
        <Text style={[text(14, 20, "ink"), styles.bold]} numberOfLines={1}>
          {session?.displayName ?? "…"}
        </Text>
        <Text style={text(14, 20, "muted")}>{session?.username}</Text>
      </View>
      <Pressable
        role="button"
        onPress={onSignOut}
        testID="account-sign-out"
        style={({ pressed }) => [styles.signOut, { borderColor: ui.color("line") }, pressed && { opacity: PRESS_OPACITY }]}
      >
        <Text style={[text(14, 20, "accent"), styles.bold]}>{label ?? words.t("settings.statusSignOut")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 9, borderWidth: 1, padding: 10 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bold: { fontWeight: "600" },
  body: { marginTop: 4 },
  button: { marginTop: 8, borderRadius: 6, paddingVertical: 6, alignItems: "center" },
  buttonLabel: { fontWeight: "600", textAlign: "center" },
  account: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, padding: 10 },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  who: { flex: 1, minWidth: 0 },
  accountWraps: { flexWrap: "wrap" },
  whoWhole: { flexBasis: "auto" },
  signOut: { flexShrink: 0, borderRadius: 7, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4 },
});
