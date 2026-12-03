"use client";

import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { ApiRequest } from "@/lib/api-client";
import {
  activeDomainList,
  categoryCheckLine,
  domainListAfter,
  domainVerdictStyle,
  effectiveCheck,
  enabledNoteText,
  sourceNoteText,
  verdictStyle,
  type UpstreamCategoryRow,
} from "@/lib/upstream";
import { upstreamCategoryIcon } from "@/lib/upstream-domains";
import {
  CATEGORIES_COPY,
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
import { VerdictChip } from "./VerdictChip";

const COPY = CATEGORIES_COPY.detail;
const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * A category's page: its latest verdict and where it was measured, whether it is checked, its
 * domains, and, on a category a rule can block, the websites those rules block too. Every domain edit sends the whole active list; the server decides whether leaving one out
 * strikes it through (seeded) or deletes it (added here), so no client has to know which.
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
  const [newDomain, setNewDomain] = useState("");
  const [newWebsite, setNewWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only an Also block save reaches the gateway, so only it says what happens next.
  const [websitesSaved, setWebsitesSaved] = useState(false);
  const off = busy || !enabled;
  const check = effectiveCheck(category.checks);
  const active = activeDomainList(category.domains);
  const blocked = category.blockedWebsites ? activeDomainList(category.blockedWebsites) : [];
  const small = (size: number, lineHeight: number, token = "ink-3") => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
  const card = { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") };

  async function run(work: () => Promise<unknown>, failure: string, gateway = false) {
    setBusy(true);
    setError("");
    setWebsitesSaved(false);
    try {
      await work();
      await onChanged();
      setWebsitesSaved(gateway);
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setBusy(false);
    }
  }

  function add() {
    const value = newDomain.trim();
    if (!value || off) return;
    void run(() => patchCategoryDomains(request, category, [...active, value]), COPY.addFailed).then(() => setNewDomain(""));
  }

  function addWebsite() {
    const value = newWebsite.trim();
    if (!value || off) return;
    void run(() => patchCategoryBlockedWebsites(request, category, [...blocked, value]), COPY.addWebsiteFailed, true).then(() => setNewWebsite(""));
  }

  async function remove() {
    if (!(await ui.confirm({ ...confirmCopy(category), destructive: true }))) return;
    void run(async () => {
      await deleteCategory(request, category);
      onDeleted();
    }, COPY.deleteFailed);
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
                <Text style={[small(14, 20), styles.sourceNote]}>{sourceNoteText(category.source)}</Text>
              </>
            ) : null}
          </View>
          <VerdictChip style={verdictStyle(check)} size="detail" testID="category-verdict" />
          {outline(COPY.checkNow, () => void run(() => checkCategory(request, category), COPY.checkFailed), "category-check-now")}
        </View>
        <Text style={[small(14, 20), styles.checkLine]}>{categoryCheckLine(check)}</Text>
        <NetworkCheckDetails check={check} />
        <View style={[styles.checking, { borderTopColor: ui.color("hairline") }]}>
          <ui.Toggle
            label={CATEGORIES_COPY.checkingLabel(category.label)}
            on={category.enabled}
            onToggle={() => void run(() => setCategoryChecking(request, category, !category.enabled), CATEGORIES_COPY.toggleFailed)}
            onLabel={COPY.checkingOn}
            offLabel={COPY.checkingOff}
            disabled={off}
            testID="category-checking"
          />
          <Text style={small(14, 20)}>{enabledNoteText(category.enabled)}</Text>
          <View style={styles.grow} />
          {category.source === "user" ? textButton(COPY.deleteCategory, "danger", () => void remove(), "category-delete") : null}
        </View>
      </View>

      <View style={[styles.card, styles.domains, card]}>
        <Text role="heading" aria-level={2} style={[styles.domainsTitle, { fontFamily: ui.font, color: ui.color("ink"), borderBottomColor: ui.color("hairline-card") }]}>
          {COPY.domains}
        </Text>
        {category.domains.map((domain) => (
          <View key={domain.id} style={[styles.domainRow, { borderTopColor: ui.color("hairline") }]} testID={`category-domain-${domain.domain}`}>
            <Text
              style={[
                styles.domainName,
                { fontFamily: MONO, color: ui.color(domain.removed ? "ink-struck" : "ink") },
                domain.removed && styles.struck,
              ]}
            >
              {domain.domain}
            </Text>
            <VerdictChip style={domainVerdictStyle(domain, check)} />
            {textButton(
              domain.removed ? COPY.restore : COPY.remove,
              "accent",
              () => void run(() => patchCategoryDomains(request, category, domainListAfter(active, domain)), domain.removed ? COPY.restoreFailed : COPY.removeFailed),
              `category-domain-${domain.removed ? "restore" : "remove"}-${domain.domain}`,
            )}
          </View>
        ))}
        <View style={[styles.addRow, { borderTopColor: ui.color("hairline") }]}>
          <View style={styles.grow}>
            <ui.TextField label={COPY.addLabel} value={newDomain} onChange={setNewDomain} placeholder={COPY.addPlaceholder} mono onSubmit={add} disabled={!enabled} testID="category-domain-add" />
          </View>
          <Pressable
            role="button"
            aria-disabled={off || !newDomain.trim()}
            disabled={off || !newDomain.trim()}
            onPress={add}
            testID="category-domain-add-button"
            style={({ pressed }) => [styles.add, { backgroundColor: ui.color("accent") }, (off || !newDomain.trim()) && { opacity: 0.6 }, pressed && { opacity: PRESS_OPACITY }]}
          >
            <Text style={[small(14, 20, "ink-on-fill"), styles.bold]}>{COPY.add}</Text>
          </Pressable>
        </View>
        {/* Lists are uncapped by decision; this is how growth is priced. */}
        <Text style={[small(14, 20, "ink-4"), styles.cost]}>{category.costNote}</Text>
      </View>

      {category.blockedWebsites ? (
        <View style={[styles.card, styles.domains, card]} testID="category-also-block">
          <View style={[styles.sectionHead, { borderBottomColor: ui.color("hairline-card") }]}>
            <Text role="heading" aria-level={2} style={[styles.sectionTitle, { fontFamily: ui.font, color: ui.color("ink") }]}>
              {COPY.alsoBlock}
            </Text>
            <Text style={small(14, 20, "ink-2")}>{COPY.alsoBlockNote(category.label)}</Text>
          </View>
          {category.blockedWebsites.length === 0 ? <Text style={[small(14, 20), styles.empty]}>{COPY.alsoBlockEmpty}</Text> : null}
          {category.blockedWebsites.map((website) => (
            <View key={website.id} style={[styles.domainRow, { borderTopColor: ui.color("hairline") }]} testID={`category-website-${website.domain}`}>
              <Text
                style={[
                  styles.domainName,
                  { fontFamily: MONO, color: ui.color(website.removed ? "ink-struck" : "ink") },
                  website.removed && styles.struck,
                ]}
              >
                {website.domain}
              </Text>
              {textButton(
                website.removed ? COPY.restore : COPY.remove,
                "accent",
                () =>
                  void run(
                    () => patchCategoryBlockedWebsites(request, category, domainListAfter(blocked, website)),
                    website.removed ? COPY.restoreWebsiteFailed : COPY.removeWebsiteFailed,
                    true,
                  ),
                `category-website-${website.removed ? "restore" : "remove"}-${website.domain}`,
                `${website.removed ? COPY.restore : COPY.remove} ${website.domain}`,
              )}
            </View>
          ))}
          <View style={[styles.addRow, { borderTopColor: ui.color("hairline") }]}>
            <View style={styles.grow}>
              <ui.TextField
                label={COPY.addWebsiteLabel}
                value={newWebsite}
                onChange={setNewWebsite}
                placeholder={COPY.addWebsitePlaceholder}
                mono
                onSubmit={addWebsite}
                disabled={!enabled}
                testID="category-website-add"
              />
            </View>
            <Pressable
              role="button"
              aria-disabled={off || !newWebsite.trim()}
              disabled={off || !newWebsite.trim()}
              onPress={addWebsite}
              testID="category-website-add-button"
              style={({ pressed }) => [styles.add, { backgroundColor: ui.color("accent") }, (off || !newWebsite.trim()) && { opacity: 0.6 }, pressed && { opacity: PRESS_OPACITY }]}
            >
              <Text style={[small(14, 20, "ink-on-fill"), styles.bold]}>{COPY.add}</Text>
            </Pressable>
          </View>
          {websitesSaved ? (
            <Text role="status" style={[small(14, 20, "ink-2"), styles.cost]} testID="category-websites-saved">
              {COPY.websitesSaved(category.label)}
            </Text>
          ) : null}
        </View>
      ) : null}

      {error ? <Text style={small(14, 20, "danger")}>{error}</Text> : null}
    </View>
  );
}

function confirmCopy(category: Pick<UpstreamCategoryRow, "label">) {
  const copy = deleteCategoryCopy(category);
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
  domainsTitle: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, fontSize: 14, lineHeight: 21, fontWeight: "600" },
  domainRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: 1 },
  domainName: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20 },
  struck: { textDecorationLine: "line-through" },
  addRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 13, borderTopWidth: 1 },
  add: { flexShrink: 0, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  sectionHead: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, gap: 2 },
  sectionTitle: { fontSize: 14, lineHeight: 21, fontWeight: "600" },
  empty: { paddingHorizontal: 18, paddingVertical: 12 },
  cost: { paddingHorizontal: 18, paddingBottom: 14, paddingTop: 2 },
});
