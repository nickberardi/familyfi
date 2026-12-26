"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { Words } from "@/i18n/words";
import type { ApiRequest } from "@/lib/api-client";
import {
  activeDomainList,
  blockedListAfter,
  categoryCheckLine,
  domainListAfter,
  domainVerdictStyle,
  effectiveCheck,
  enabledNoteText,
  sourceNoteText,
  verdictStyle,
  type UpstreamCategoryRow,
  type UpstreamDomainRow,
} from "@/lib/upstream";
import { upstreamCategoryIcon } from "@/lib/upstream-domains";
import {
  categoriesCopy,
  checkCategory,
  deleteCategory,
  deleteCategoryCopy,
  patchCategoryBlockedWebsites,
  patchCategoryDomains,
  setCategoryChecking,
} from "@/lib/upstream-writes";

import { MonoTile } from "./MonoTile";
import { NetworkCheckDetails } from "./NetworkCheckResults";
import { Button } from "./Button";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";
import { VerdictChip } from "./VerdictChip";

/** The Domains card's width below which a blockable category's rows stack: room for a domain beside the three cells. */
const STACKED_BELOW = 560;
const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * A category's page: its latest verdict and where it was measured, whether it is checked, and its
 * domains. On a category a rule can block, each domain also says whether those rules block it: the
 * gateway's own category has the seeded ones, and the rest have a Block switch. Every domain edit
 * sends the whole active list; the server decides whether leaving one out strikes it through
 * (seeded) or deletes it (added here), so no client has to know which.
 */
export function CategoryDetailContent({
  category,
  request,
  enabled = true,
  onChanged,
  onDeleted,
  named = true,
}: {
  category: UpstreamCategoryRow;
  /** Draws the category's name and kind in its card; false where the page header already does. */
  named?: boolean;
  request: ApiRequest;
  /** False while the household is stale, so nothing is sent. */
  enabled?: boolean;
  /** Reload the category after a change. */
  onChanged: () => Promise<unknown> | void;
  onDeleted: () => void;
}) {
  const ui = useUI();
  const words = useWords();
  const page = categoriesCopy(words);
  const copy = page.detail;
  const [newDomain, setNewDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only a Block switch reaches the gateway, so only it says what happens next.
  const [blockSaved, setBlockSaved] = useState(false);
  const off = busy || !enabled;
  const check = effectiveCheck(category.checks);
  const active = activeDomainList(category.domains);
  // Only a category a rule can block carries a Block setting on its domains.
  const blockable = category.domains.some((domain) => domain.block !== undefined);
  // Its columns need room: on a phone, or at large text, each row stacks instead.
  const [width, setWidth] = useState(0);
  const largeText = useLargeText();
  const stacked = blockable && ((width > 0 && width < STACKED_BELOW) || largeText);
  const small = (size: number, lineHeight: number, token = "ink-3") => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
  const card = { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") };
  const columnTitle = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600" as const, color: ui.color("ink-2") };

  async function run(work: () => Promise<unknown>, failure: string, gateway = false) {
    setBusy(true);
    setError("");
    setBlockSaved(false);
    try {
      await work();
      await onChanged();
      setBlockSaved(gateway);
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setBusy(false);
    }
  }

  function add() {
    const value = newDomain.trim();
    if (!value || off) return;
    void run(() => patchCategoryDomains(request, category, [...active, value]), copy.addFailed).then(() => setNewDomain(""));
  }

  async function removeDomain(domain: UpstreamDomainRow) {
    const confirmed = await ui.confirm({
      title: copy.removeTitle(domain.domain),
      message: copy.removeMessage(domain, category.label),
      confirmLabel: copy.removeConfirm,
      destructive: true,
    });
    if (!confirmed) return;
    void run(() => patchCategoryDomains(request, category, domainListAfter(active, domain)), copy.removeFailed, domain.block === "on");
  }

  function blockCell(domain: UpstreamDomainRow) {
    if (domain.block === undefined) return null;
    if (domain.block === "gateway" || domain.removed) {
      return (
        <View style={stacked ? undefined : styles.blockCell}>
          {domain.block === "gateway" ? (
            Platform.OS === "web" ? (
              // A screen reader ignores aria-label on the web's text, so the full words go beside it, hidden.
              <View>
                <Text aria-hidden style={small(14, 20, "ink-3")}>
                  {copy.gateway}
                </Text>
                <Text style={styles.visuallyHidden}>{copy.gatewayLabel(domain.domain, category.label)}</Text>
              </View>
            ) : (
              <Text accessibilityLabel={copy.gatewayLabel(domain.domain, category.label)} style={small(14, 20, "ink-3")}>
                {copy.gateway}
              </Text>
            )
          ) : null}
        </View>
      );
    }
    const on = domain.block === "on";
    return (
      <View style={stacked ? undefined : styles.blockCell}>
        <ui.Toggle
          label={copy.blockLabel(domain.domain)}
          on={on}
          onToggle={() => void run(() => patchCategoryBlockedWebsites(request, category, blockedListAfter(category.domains, domain, !on)), copy.blockFailed, true)}
          disabled={off}
          testID={`category-domain-block-${domain.domain}`}
        />
      </View>
    );
  }

  async function remove() {
    if (!(await ui.confirm({ ...confirmCopy(category, words), destructive: true }))) return;
    void run(async () => {
      await deleteCategory(request, category);
      onDeleted();
    }, copy.deleteFailed);
  }

  const outline = (label: string, onPress: () => void, testID: string) => <Button kind="secondary" size="md" label={label} onPress={onPress} disabled={off} testID={testID} />;
  const textButton = (label: string, token: string, onPress: () => void, testID: string, accessibleLabel?: string) => (
    <Pressable
      role="button"
      aria-label={accessibleLabel}
      aria-disabled={off}
      disabled={off}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [off && { opacity: 0.4 }, pressed && !off && { opacity: PRESS_OPACITY }]}
    >
      <Text style={[small(14, 20, token), styles.bold]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={styles.stack} testID="category-detail">
      <View style={[styles.card, styles.summary, card]}>
        <View style={styles.headRow}>
          <MonoTile monogram={category.monogram} source={category.source} icon={upstreamCategoryIcon(category.slug, category.source)} size="detail" />
          <View style={styles.headWords}>
            {named ? (
              <>
                <Text role="heading" aria-level={1} style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]}>
                  {category.label}
                </Text>
                <Text style={[small(14, 20), styles.sourceNote]}>{sourceNoteText(category.source, words)}</Text>
              </>
            ) : null}
          </View>
          <VerdictChip style={verdictStyle(check, words)} size="detail" testID="category-verdict" />
          {outline(copy.checkNow, () => void run(() => checkCategory(request, category), copy.checkFailed), "category-check-now")}
        </View>
        <Text style={[small(14, 20), styles.checkLine]}>{categoryCheckLine(check, undefined, words)}</Text>
        <NetworkCheckDetails check={check} />
        <View style={[styles.checking, { borderTopColor: ui.color("hairline") }]}>
          <ui.Toggle
            label={page.checkingLabel(category.label)}
            on={category.enabled}
            onToggle={() => void run(() => setCategoryChecking(request, category, !category.enabled), page.toggleFailed)}
            onLabel={copy.checkingOn}
            offLabel={copy.checkingOff}
            disabled={off}
            testID="category-checking"
          />
          <Text style={small(14, 20)}>{enabledNoteText(category.enabled, words)}</Text>
          <View style={styles.grow} />
          {category.source === "user" ? textButton(copy.deleteCategory, "danger", () => void remove(), "category-delete") : null}
        </View>
      </View>

      <View style={[styles.card, styles.domains, card]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        <View style={[styles.sectionHead, { borderBottomColor: ui.color("hairline-card") }]}>
          <Text role="heading" aria-level={2} style={[styles.sectionTitle, { fontFamily: ui.font, color: ui.color("ink") }]}>
            {copy.domains}
          </Text>
          {blockable ? <Text style={small(14, 20, "ink-2")}>{copy.blockNote(category.label)}</Text> : null}
        </View>
        {blockable && !stacked ? (
          // Devices' table header: 14px semibold ink-2 on the field-soft band. Each cell names itself.
          <View style={[styles.columns, { backgroundColor: ui.color("field-soft") }]} aria-hidden>
            <Text style={[columnTitle, styles.grow]}>{copy.domainColumn}</Text>
            <Text style={[columnTitle, styles.chipCell, styles.center]}>{copy.checkupColumn}</Text>
            <Text style={[columnTitle, styles.blockCell, styles.center]}>{copy.blockColumn}</Text>
            <View style={styles.removeCell} />
          </View>
        ) : null}
        {category.domains.map((domain) => {
          const name = (
            <Text
              style={[
                styles.domainName,
                { fontFamily: MONO, color: ui.color(domain.removed ? "ink-struck" : "ink") },
                domain.removed && styles.struck,
              ]}
            >
              {domain.domain}
            </Text>
          );
          const chip = (
            <View style={blockable && !stacked ? [styles.chipCell, styles.middle] : undefined}>
              <VerdictChip style={domainVerdictStyle(domain, check, words)} />
            </View>
          );
          const action = domain.removed ? (
            textButton(
              copy.restore,
              "accent",
              () => void run(() => patchCategoryDomains(request, category, domainListAfter(active, domain)), copy.restoreFailed, domain.block === "on"),
              `category-domain-restore-${domain.domain}`,
              `${copy.restore} ${domain.domain}`,
            )
          ) : (
            // The same row remove as a device's on Devices: a red ×, asked first.
            <Pressable
              role="button"
              aria-label={copy.removeLabel(domain.domain)}
              aria-disabled={off}
              disabled={off}
              onPress={() => void removeDomain(domain)}
              testID={`category-domain-remove-${domain.domain}`}
              style={({ pressed }) => [styles.removeCell, off && { opacity: 0.4 }, pressed && !off && { opacity: PRESS_OPACITY }]}
            >
              <Text style={[styles.remove, { fontFamily: ui.font, color: ui.color("danger") }]}>×</Text>
            </Pressable>
          );
          // Too narrow for the columns (a phone, or large text): the name and its remove, then the chip and Block under them.
          return stacked ? (
            <View key={domain.id} style={[styles.stackedRow, { borderTopColor: ui.color("hairline") }]} testID={`category-domain-${domain.domain}`}>
              <View style={styles.stackedLine}>
                {name}
                {action}
              </View>
              <View style={styles.stackedCells}>
                {chip}
                {/* Without the column titles, Block names its own cell. */}
                {domain.block !== undefined && !(domain.removed && domain.block !== "gateway") ? (
                  <Text aria-hidden style={small(14, 20, "ink-2")}>
                    {copy.blockColumn}
                  </Text>
                ) : null}
                {blockCell(domain)}
              </View>
            </View>
          ) : (
            <View key={domain.id} style={[styles.domainRow, { borderTopColor: ui.color("hairline") }]} testID={`category-domain-${domain.domain}`}>
              {name}
              {chip}
              {blockCell(domain)}
              {action}
            </View>
          );
        })}
        <View style={[styles.addRow, { borderTopColor: ui.color("hairline") }]}>
          <View style={styles.grow}>
            <ui.TextField label={copy.addLabel} value={newDomain} onChange={setNewDomain} placeholder={copy.addPlaceholder} mono onSubmit={add} disabled={!enabled} testID="category-domain-add" />
          </View>
          <Pressable
            role="button"
            aria-disabled={off || !newDomain.trim()}
            disabled={off || !newDomain.trim()}
            onPress={add}
            testID="category-domain-add-button"
            style={({ pressed }) => [styles.add, { backgroundColor: ui.color("accent") }, (off || !newDomain.trim()) && { opacity: 0.6 }, pressed && { opacity: PRESS_OPACITY }]}
          >
            <Text style={[small(14, 20, "ink-on-fill"), styles.bold]}>{copy.add}</Text>
          </Pressable>
        </View>
        {/* Lists are uncapped by decision; this is how growth is priced. */}
        <Text style={[small(14, 20, "ink-4"), styles.cost]}>{category.costNote}</Text>
        {blockSaved ? (
          <Text role="status" style={[small(14, 20, "ink-2"), styles.cost]} testID="category-block-saved">
            {copy.blockSaved(category.label)}
          </Text>
        ) : null}
      </View>

      {error ? <Text style={small(14, 20, "danger")}>{error}</Text> : null}
    </View>
  );
}

function confirmCopy(category: Pick<UpstreamCategoryRow, "label">, words: Words) {
  const copy = deleteCategoryCopy(category, words);
  return { title: copy.title, message: copy.message, confirmLabel: copy.confirm };
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  card: { borderRadius: 12, borderWidth: 1 },
  summary: { padding: 18 },
  headRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14 },
  headWords: { flex: 1, minWidth: 200 },
  title: { margin: 0, fontSize: 18, lineHeight: 27, fontWeight: "700", letterSpacing: -0.45 },
  sourceNote: { marginTop: 2 },
  checkLine: { marginTop: 8 },
  checking: { marginTop: 14, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingTop: 14, borderTopWidth: 1 },
  grow: { flex: 1, minWidth: 0 },
  bold: { fontWeight: "600" },
  domains: { overflow: "hidden" },
  domainRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: 1 },
  domainName: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20 },
  struck: { textDecorationLine: "line-through" },
  addRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 13, borderTopWidth: 1 },
  add: { flexShrink: 0, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  sectionHead: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, gap: 2 },
  sectionTitle: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  columns: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 8 },
  chipCell: { width: 116 },
  middle: { alignItems: "center" },
  blockCell: { width: 76, alignItems: "center" },
  center: { textAlign: "center" },
  // The Devices page's row remove, with a target a finger or pointer can hit: 32px on the web, 44pt in the app.
  removeCell: { width: Platform.OS === "web" ? 32 : 44, minHeight: Platform.OS === "web" ? 32 : 44, alignItems: "center", justifyContent: "center" },
  remove: { fontSize: 14, lineHeight: 20 },
  stackedRow: { gap: 6, paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: 1 },
  stackedLine: { flexDirection: "row", alignItems: "center", gap: 12 },
  stackedCells: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  visuallyHidden: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  cost: { paddingHorizontal: 18, paddingBottom: 14, paddingTop: 2 },
});
