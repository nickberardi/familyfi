"use client";

import { Platform, StyleSheet, Text, View } from "react-native";

import { WORKAROUNDS_PICK, type FilterCatalogItem } from "@/lib/filter-rules";
import { LOCK_DNS_COPY, lockDnsOpenLabel } from "@/lib/lock-dns";
import {
  fromProtectionsRule,
  PROTECTIONS_COPY as COPY,
  protectionsAppliesNote,
  protectionsExtras,
  protectionsOffer,
  protectionsWrites,
  toggleProtection,
  type ProtectionsDraft,
} from "@/lib/protections";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";

import { Alert } from "./Alert";
import { EditorSection } from "./EditorSection";
import { RuleAppliesTo } from "./RuleAppliesTo";
import { RuleWritesList } from "./RuleEditorForm";
import { useUI } from "./UIContext";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * The built-in Household protections page: each protection the filter offers with its switch,
 * what a protection turned on for it, what it applies to (everyone while no group is picked), the
 * DNS Block workarounds leaves open, and what saving writes. Each client puts it under its own
 * header and Save.
 */
export function ProtectionsForm({
  rule,
  groups,
  networks,
  catalog,
  filterName,
  draft,
  edit,
  error = "",
  disabled = false,
}: {
  rule: Pick<Rule, "scope" | "groupIds" | "networkIds" | "picks" | "blockPrivateRelay" | "openDns">;
  groups: Pick<Group, "id" | "name">[];
  /** The networks FamilyFi manages (`managedNetworks`), which it can cover whole. */
  networks: { id: string; name: string }[];
  /** The active filter's catalog; null when it can't be read, undefined while reading. */
  catalog: FilterCatalogItem[] | null | undefined;
  /** What the filter is called: "UniFi Network". */
  filterName: string;
  draft: ProtectionsDraft;
  edit: (next: (draft: ProtectionsDraft) => ProtectionsDraft) => void;
  /** Why the last save was refused (`validateProtectionsDraft`), or empty. */
  error?: string;
  disabled?: boolean;
}) {
  const ui = useUI();
  const body = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") };
  const strong = [body, styles.itemTitle, { color: ui.color("ink") }];
  const writes = protectionsWrites(fromProtectionsRule(rule), draft);
  const workarounds = draft.picks.includes(WORKAROUNDS_PICK);
  const extras = protectionsExtras(draft, catalog ?? null);
  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="protections-error">
          {error}
        </Alert>
      ) : null}
      {catalog === null ? (
        <Alert tone="warning" role="status" testID="protections-no-catalog">
          {COPY.picks.noCatalog}
        </Alert>
      ) : null}
      <EditorSection title={COPY.picks.title} note={COPY.picks.note(filterName)}>
        <View role="list" style={styles.items}>
          {protectionsOffer(catalog ?? null).map((item) => (
            <View key={item.key} role="listitem" style={styles.items}>
              <View style={styles.toggleRow}>
                <View style={styles.grow}>
                  <Text style={strong}>{item.name}</Text>
                  <Text style={body}>{item.detail}</Text>
                </View>
                <ui.Toggle
                  label={item.name}
                  on={draft.picks.includes(item.key)}
                  onToggle={() => edit((current) => toggleProtection(current, item.key, catalog ?? null))}
                  disabled={disabled}
                  testID={`protections-pick-${item.key}`}
                />
              </View>
              {item.key === WORKAROUNDS_PICK && workarounds ? (
                <>
                  <Alert tone="warning" testID="protections-caution">
                    {COPY.workarounds.caution}
                  </Alert>
                  <View style={styles.toggleRow}>
                    <View style={styles.grow}>
                      <Text style={strong}>{LOCK_DNS_COPY.privateRelay.label}</Text>
                      <Text style={body}>{`${LOCK_DNS_COPY.privateRelay.badge}. ${LOCK_DNS_COPY.privateRelay.body}`}</Text>
                    </View>
                    <ui.Toggle
                      label={LOCK_DNS_COPY.privateRelay.label}
                      on={draft.blockPrivateRelay}
                      onToggle={() => edit((current) => ({ ...current, blockPrivateRelay: !current.blockPrivateRelay }))}
                      disabled={disabled}
                      testID="protections-private-relay"
                    />
                  </View>
                </>
              ) : null}
            </View>
          ))}
          {extras.map((item) => (
            <View key={item.key} role="listitem" style={styles.grow} testID={`protections-extra-${item.key}`}>
              <Text style={strong}>{item.name}</Text>
              {draft.addedFor[item.key] ? <Text style={[body, { color: ui.color("on") }]}>{COPY.picks.turnedOnFor(draft.addedFor[item.key]!)}</Text> : null}
              {item.why ? <Text style={body}>{item.why}</Text> : null}
            </View>
          ))}
        </View>
      </EditorSection>

      <RuleAppliesTo draft={draft} groups={groups} networks={networks} edit={edit} note={protectionsAppliesNote(draft)} disabled={disabled} testID="protections">
        {draft.scope === "group" && workarounds ? <Text style={body}>{COPY.workarounds.things}</Text> : null}
      </RuleAppliesTo>
      <Text style={body} testID="protections-children">
        {COPY.appliesTo.children}
      </Text>

      {workarounds ? (
        <EditorSection title={LOCK_DNS_COPY.open.title} note={LOCK_DNS_COPY.open.note.replace("Lock DNS", "Block workarounds")}>
          {rule.openDns?.length ? (
            <View role="list" style={styles.items} testID="protections-open">
              {rule.openDns.map((entry, index) => (
                <View key={`${entry.source}-${entry.name}-${entry.host}-${index}`} role="listitem" style={styles.grow}>
                  <Text style={strong}>{lockDnsOpenLabel(entry)}</Text>
                  {entry.host ? <Text style={body}>{entry.host}</Text> : null}
                  {entry.addresses.length ? <Text style={[body, { fontFamily: MONO }]}>{entry.addresses.join(", ")}</Text> : <Text style={body}>{LOCK_DNS_COPY.open.notLookedUp}</Text>}
                </View>
              ))}
            </View>
          ) : (
            <Text style={body}>{LOCK_DNS_COPY.open.none}</Text>
          )}
        </EditorSection>
      ) : null}

      <EditorSection title={COPY.writes.title} note={COPY.writes.note}>
        {writes.length ? <RuleWritesList writes={writes} /> : <Text style={body}>{COPY.writes.none}</Text>}
      </EditorSection>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  items: { gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  itemTitle: { fontWeight: "600", lineHeight: 20 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
});
