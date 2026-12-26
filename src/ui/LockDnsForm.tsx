"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Platform, StyleSheet, Text, View } from "react-native";

import { fromLockDnsRule, lockDnsCopy, lockDnsOpenLabel, lockDnsWrites, type LockDnsDraft } from "@/lib/lock-dns";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";

import { Alert } from "./Alert";
import { EditorSection } from "./EditorSection";
import { RuleAppliesTo } from "./RuleAppliesTo";
import { RuleWritesList } from "./RuleEditorForm";
import { useUI } from "./UIContext";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * The built-in Lock DNS rule's page: what it blocks, what it applies to, its experimental iCloud
 * Private Relay switch (all that can change), the DNS it leaves open, and what saving writes. Each client puts it under its own header and Save.
 */
export function LockDnsForm({
  rule,
  groups,
  networks,
  draft,
  edit,
  error = "",
  disabled = false,
}: {
  rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "blockPrivateRelay" | "openDns">;
  groups: Pick<Group, "id" | "name">[];
  /** The networks FamilyFi manages (`managedNetworks`), which it can cover whole. */
  networks: { id: string; name: string }[];
  /** What it applies to and its Private Relay switch now, saved or not. */
  draft: LockDnsDraft;
  edit: (next: (draft: LockDnsDraft) => LockDnsDraft) => void;
  /** Why the last save was refused (`validateLockDnsDraft`), or empty. */
  error?: string;
  disabled?: boolean;
}) {
  const words = useWords();
  const copy = lockDnsCopy(words);
  const ui = useUI();
  const body = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") };
  const writes = lockDnsWrites(fromLockDnsRule(rule), draft, words);
  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="lock-dns-error">
          {error}
        </Alert>
      ) : null}
      <EditorSection title={copy.status.title} note={copy.status.note}>
        <View style={styles.toggleRow}>
          <Text style={[body, styles.grow, styles.itemTitle, { color: ui.color("ink") }]}>{copy.status.label}</Text>
          <ui.Toggle label={copy.status.label} on={draft.enabled} onToggle={() => edit((current) => ({ ...current, enabled: !current.enabled }))} disabled={disabled} testID="lock-dns-enabled" />
        </View>
      </EditorSection>

      <EditorSection title={copy.blocks.title} note={copy.blocks.note}>
        <View role="list" style={styles.items}>
          {copy.blocks.items.map((item) => (
            <View key={item.title} role="listitem" style={styles.item}>
              <View style={styles.icon}>
                <ui.Icon name="shield-check" size={18} color={ui.color("accent")} />
              </View>
              <View style={styles.grow}>
                <Text style={[body, styles.itemTitle, { color: ui.color("ink") }]}>{item.title}</Text>
                <Text style={body}>{item.body}</Text>
              </View>
            </View>
          ))}
        </View>
        <Alert tone="warning" testID="lock-dns-caution">
          {copy.blocks.caution}
        </Alert>
      </EditorSection>

      <RuleAppliesTo draft={draft} groups={groups} networks={networks} edit={edit} note={copy.appliesTo.note} disabled={disabled} testID="lock-dns">
        {draft.scope === "group" ? <Text style={body}>{copy.appliesTo.things}</Text> : null}
      </RuleAppliesTo>

      <EditorSection title={copy.privateRelay.title} badge={copy.privateRelay.badge} note={copy.privateRelay.note}>
        <View style={styles.toggleRow}>
          <View style={styles.grow}>
            <Text style={[body, styles.itemTitle, { color: ui.color("ink") }]}>{copy.privateRelay.label}</Text>
            <Text style={body}>{copy.privateRelay.body}</Text>
          </View>
          <ui.Toggle
            label={copy.privateRelay.label}
            on={draft.blockPrivateRelay}
            onToggle={() => edit((current) => ({ ...current, blockPrivateRelay: !current.blockPrivateRelay }))}
            disabled={disabled}
            testID="lock-dns-private-relay"
          />
        </View>
      </EditorSection>

      <EditorSection title={copy.open.title} note={copy.open.note}>
        {rule.openDns?.length ? (
          <View role="list" style={styles.items} testID="lock-dns-open">
            {rule.openDns.map((entry, index) => (
              <View key={`${entry.source}-${entry.name}-${entry.host}-${index}`} role="listitem" style={styles.item}>
                <View style={styles.icon}>
                  <ui.Icon name="check-circle" size={18} color={ui.color("ink-2")} />
                </View>
                <View style={styles.grow}>
                  <Text style={[body, styles.itemTitle, { color: ui.color("ink") }]}>{lockDnsOpenLabel(entry, words)}</Text>
                  {entry.host ? <Text style={body}>{entry.host}</Text> : null}
                  {entry.addresses.length ? <Text style={[body, { fontFamily: MONO }]}>{entry.addresses.join(", ")}</Text> : <Text style={body}>{copy.open.notLookedUp}</Text>}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text style={body}>{copy.open.none}</Text>
        )}
      </EditorSection>

      <EditorSection title={copy.writes.title} note={copy.writes.note}>
        {writes.length ? <RuleWritesList writes={writes} /> : <Text style={body}>{copy.writes.none}</Text>}
      </EditorSection>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  items: { gap: 12 },
  item: { flexDirection: "row", gap: 12 },
  icon: { paddingTop: 2 },
  grow: { flex: 1, minWidth: 0 },
  itemTitle: { fontWeight: "600", lineHeight: 20 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
});
