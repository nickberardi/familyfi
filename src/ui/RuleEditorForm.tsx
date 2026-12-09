"use client";

import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { ApiRequest } from "@/lib/api-client";
import { FAMILYFI_POLICY_PREFIX, MAX_POLICY_NAME } from "@/lib/policy-names";
import {
  KIND_NOTE,
  categoryWithWebsitesNote,
  RULE_EDITOR_COPY as COPY,
  editorKinds,
  addDomain,
  addSite,
  addWindow,
  canAddWindow,
  changeKind,
  changeMode,
  loadFilterOffer,
  draftRefusals,
  removeDomain,
  removeSite,
  removeWindow,
  ruleEditorState,
  togglePick,
  toggleWindowDay,
  undoRemoveWindow,
  updateWindow,
  windowTimeLabels,
  windowTitle,
  withRequirements,
  type EditorDraft,
  type FilterOffer,
} from "@/lib/rule-editor";
import {
  SCHEDULE_ONLINE_NOTE,
  SITES_ALLOW,
  SITES_DENY,
  appPick,
  catalogSections,
  categoryPick,
  focusedRuleNudge,
  overlapWarnings,
  pickAppId,
  pickCategoryId,
  requirementProblem,
  unmetRequirements,
  type FilterCatalogItem,
  protectionOnlyPick,
  protectionsCoverNote,
} from "@/lib/filter-rules";
import { PROTECTIONS_COPY } from "@/lib/protections";
import { CURATED_CATEGORY_SLOTS, CURATED_SLOT_ICONS, PROTECTIONS_RULE_ID } from "@/lib/rules";
import type { RuleWrite } from "@/lib/rule-writes";
import { MAX_RULE_NAME, MAX_WINDOW_NAME, type CategoryWebsites, type Rule } from "@/lib/rules";
import { loadCategoryWebsites } from "@/lib/upstream-writes";
import type { Group } from "@/lib/types";

import { Alert } from "./Alert";
import { CatalogPicker } from "./CatalogPicker";
import { Chip, ChipGroup } from "./Chips";
import { EditorSection } from "./EditorSection";
import { RuleAppliesTo } from "./RuleAppliesTo";
import { RuleBar } from "./RuleBar";
import { RuleNameField } from "./RuleNameField";
import { RuleWindowFrame } from "./RuleWindowFrame";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

type Edit = (next: (draft: EditorDraft) => EditorDraft) => void;

/**
 * The rule editor's form, shared by every client: its name and UniFi names, what it blocks, when,
 * for whom, and what saving writes. Each client wraps it in its own page or sheet with the save
 * and delete actions; `edit` applies an edit to the draft and clears the error.
 */
export function RuleEditorForm({
  draft,
  saved,
  groups,
  networks,
  request,
  error,
  disabled = false,
  outsideDns = null,
  protections,
  edit,
  onError,
}: {
  draft: EditorDraft;
  saved: Rule | null;
  groups: Pick<Group, "id" | "name">[];
  /** The networks FamilyFi manages (`managedNetworks`), which a rule can cover whole. */
  networks: { id: string; name: string }[];
  request: ApiRequest;
  error: string;
  /** True while the household is stale, so nothing can be changed. */
  disabled?: boolean;
  /** `outsideDnsNote(...)`: the covered devices' network hands out its own DNS. */
  outsideDns?: string | null;
  /** The household's built-in Household protections rule, whose picks the editor says it already covers. */
  protections?: Rule;
  edit: Edit;
  onError: (message: string) => void;
}) {
  const ui = useUI();
  const categoryWebsites = useCategoryWebsites(request);
  const offer = useFilterOffer(request);
  const refusals = draftRefusals(draft, saved, offer);
  const state = ruleEditorState(draft, saved, categoryWebsites ?? {});
  // A category rule's websites entries come from Categories; when those can't be read, say so rather than show none.
  const websitesUnknown = categoryWebsites === null && draft.kind === "category";
  const text = (size: number, lineHeight: number) => ({ fontFamily: ui.font, fontSize: size, lineHeight });
  const note = [text(14, 20), { color: ui.color("ink-2") }];
  const set = (patch: Partial<EditorDraft>) => edit((current) => ({ ...current, ...patch }));

  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="rule-error">
          {error}
        </Alert>
      ) : null}
      {refusals.length ? (
        <Alert tone="warning" role="status" title={COPY.unenforceable} testID="rule-unenforceable">
          {refusals.map((refusal) => refusal.text).join(" ")}
        </Alert>
      ) : null}

      <EditorSection title={COPY.name.title} note={COPY.name.note}>
        <RuleNameField label={COPY.name.label}>
          <ui.TextField
            label={COPY.name.label}
            value={draft.name}
            onChange={(name) => set({ name })}
            placeholder={COPY.name.placeholder}
            maxLength={MAX_RULE_NAME}
            disabled={disabled}
            testID="rule-name"
          />
        </RuleNameField>
        <PolicyNames names={state.policyNames} websiteDomains={state.websiteDomains} websiteCategories={state.websiteCategories} websitesUnknown={websitesUnknown} generated={draft.useGeneratedName} onToggle={() => set({ useGeneratedName: !draft.useGeneratedName })} disabled={disabled} />
      </EditorSection>

      <EditorSection title={COPY.blocks.title} note={state.websites ? categoryWithWebsitesNote(state.websiteDomains, state.ruleCategoryCount, state.websiteCategories) : KIND_NOTE[draft.kind]}>
        <ui.Segmented
          name={COPY.blocks.title}
          value={draft.kind}
          segments={editorKinds(draft, saved).map((item) => ({ ...item, disabled: Boolean(saved) && item.value !== draft.kind }))}
          onChange={(kind) => edit((current) => changeKind(current, kind as EditorDraft["kind"]))}
          disabled={disabled}
          testID="rule-kind"
        />
        {saved ? <Text style={note}>{COPY.blocks.savedKind}</Text> : null}
        {draft.kind === "category" || draft.kind === "app" ? (
          <CatalogPicker key={draft.kind} kind={draft.kind} targetIds={draft.targetIds} onChange={(targetIds) => set({ targetIds })} request={request} disabled={disabled} />
        ) : null}
        {draft.kind === "domain" ? (
          <DomainPicker
            domains={draft.domains}
            onAdd={(raw) => {
              const added = addDomain(draft, raw);
              if (!added.error) edit((current) => ({ ...current, domains: added.draft.domains }));
              return added.error;
            }}
            onRemove={(item) => edit((current) => removeDomain(current, item))}
            onError={onError}
            disabled={disabled}
          />
        ) : null}
      </EditorSection>

      {draft.kind === "filter" ? <FilterSections draft={draft} offer={offer} protections={protections} edit={edit} request={request} onError={onError} disabled={disabled} /> : null}

      <EditorSection title={COPY.when.title} note={state.websites ? COPY.when.websitesNote(state.ruleCategoryCount === 1) : COPY.when.note}>
        <ui.Segmented
          name={COPY.when.title}
          value={draft.mode}
          segments={[
            { value: "always", label: COPY.when.always },
            { value: "scheduled", label: COPY.when.scheduled },
          ]}
          onChange={(mode) => edit((current) => changeMode(current, mode as EditorDraft["mode"]))}
          disabled={disabled}
          fit
          testID="rule-mode"
        />
        {state.scheduled && draft.kind === "filter" && offer && !offer.schedules ? (
          <Alert tone="warning" role="status" testID="rule-schedule-online">
            {SCHEDULE_ONLINE_NOTE}
          </Alert>
        ) : null}
        {!state.scheduled ? (
          <Text style={note}>{state.websites ? COPY.when.alwaysWebsitesNote(state.ruleCategoryCount === 1) : COPY.when.alwaysNote}</Text>
        ) : (
          <>
            <RuleBar rule={{ kind: draft.kind, mode: "scheduled", windows: state.windows }} />
            {draft.windows.map((window) => {
              const index = state.windows.indexOf(window);
              if (window.removed) {
                return (
                  <View key={window.key} style={[styles.removed, { backgroundColor: ui.color("field-soft") }]}>
                    <Text style={[text(14, 20), styles.grow, { color: ui.color("ink") }]}>
                      <Text style={styles.struck}>{window.name || "Window"}</Text> · {COPY.when.removed}
                    </Text>
                    <TextButton label={COPY.when.undo} onPress={() => edit((current) => undoRemoveWindow(current, window.key))} disabled={disabled} />
                  </View>
                );
              }
              const times = windowTimeLabels(draft.kind);
              return (
                <RuleWindowFrame key={window.key} legend={windowTitle(window, index)} testID={`rule-window-${index}`}>
                  <View style={styles.windowHead}>
                    <View style={styles.grow}>
                      <ui.TextField
                        label={`Window ${index + 1} name`}
                        value={window.name}
                        onChange={(name) => edit((current) => updateWindow(current, window.key, { name }))}
                        placeholder={`Window ${index + 1} name`}
                        maxLength={MAX_WINDOW_NAME}
                        disabled={disabled}
                        testID={`rule-window-${index}-name`}
                      />
                    </View>
                    {saved && !window.id ? <Text style={[text(14, 20), { color: ui.color("on") }]}>{COPY.when.newWindow}</Text> : null}
                    {state.windows.length > 1 ? (
                      <Pressable
                        role="button"
                        aria-label={`Remove ${window.name || `window ${index + 1}`}`}
                        aria-disabled={disabled}
                        disabled={disabled}
                        onPress={() => edit((current) => removeWindow(current, window.key))}
                        testID={`rule-window-${index}-remove`}
                        style={styles.remove}
                      >
                        <Text style={[text(17, 25.5), { color: ui.color("danger") }]}>×</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.windowControls}>
                    <ui.TimeField
                      label={times.start}
                      value={window.start}
                      onChange={(start) => edit((current) => updateWindow(current, window.key, { start }))}
                      disabled={disabled}
                      testID={`rule-window-${index}-start`}
                    />
                    <ui.TimeField
                      label={times.end}
                      value={window.end}
                      onChange={(end) => edit((current) => updateWindow(current, window.key, { end }))}
                      disabled={disabled}
                      testID={`rule-window-${index}-end`}
                    />
                    <ui.DayPicker
                      days={window.days}
                      onToggle={(day) => edit((current) => toggleWindowDay(current, window.key, day))}
                      disabled={disabled}
                      testID={`rule-window-${index}-day`}
                    />
                  </View>
                  {state.windows.length === 1 ? <Text style={note}>{COPY.when.lastWindow}</Text> : null}
                </RuleWindowFrame>
              );
            })}
            {state.overlaps.length ? (
              <Alert tone="warning" role="status">
                {`${state.overlaps.join(" ")} ${COPY.when.overlap}`}
              </Alert>
            ) : null}
            <View style={styles.addRow}>
              <TextButton label={COPY.when.add} onPress={() => edit(addWindow)} disabled={disabled || !canAddWindow(draft)} testID="rule-add-window" />
              <Text style={[text(14, 20), { color: ui.color("ink-2") }]}>{state.websites ? COPY.when.addWebsitesNote(state.ruleCategoryCount === 1) : COPY.when.addNote}</Text>
            </View>
          </>
        )}
      </EditorSection>

      <RuleAppliesTo
        draft={draft}
        groups={groups}
        networks={networks}
        edit={edit}
        locked={{ group: Boolean(saved) && draft.scope !== "group", network: draft.kind === "internet" || (Boolean(saved) && draft.scope !== "network") }}
        disabled={disabled}
        testID="rule"
      >
        {draft.kind === "internet" ? <Text style={note}>{COPY.appliesTo.internetNote}</Text> : null}
        {outsideDns ? (
          <Text role="note" style={[text(14, 20), styles.note, { backgroundColor: ui.color("field-soft"), color: ui.color("ink-2") }]} testID="rule-outside-dns">
            {outsideDns}
          </Text>
        ) : null}
      </RuleAppliesTo>

      <EditorSection title={COPY.writes.title} note={COPY.writes.note}>
        <RuleWritesList writes={state.writes} />
      </EditorSection>
    </View>
  );
}

function TextButton({ label, onPress, disabled = false, testID }: { label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const ui = useUI();
  return (
    <Pressable
      role="button"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [disabled && { opacity: 0.4 }, pressed && !disabled && { opacity: PRESS_OPACITY }]}
    >
      <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600", color: ui.color("accent") }}>{label}</Text>
    </Pressable>
  );
}

/**
 * The websites each category blocks too (the domains switched on to Block on Categories), read once when the editor
 * opens: undefined while reading, null when they couldn't be read.
 */
function useCategoryWebsites(request: ApiRequest): CategoryWebsites | null | undefined {
  const [websites, setWebsites] = useState<CategoryWebsites | null | undefined>(undefined);
  // The first request is enough: the lists change on another page, never while this one is open.
  const first = useRef(request);
  useEffect(() => {
    let live = true;
    void loadCategoryWebsites(first.current).then((next) => {
      if (live) setWebsites(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return websites;
}

/** The names UniFi will show, one per window, with the FamilyFi prefix set apart and each name's length. */
function PolicyNames({
  names,
  websiteDomains,
  websiteCategories,
  websitesUnknown,
  generated,
  onToggle,
  disabled,
}: {
  names: string[];
  websiteDomains: string[];
  websiteCategories: string[];
  websitesUnknown: boolean;
  generated: boolean; onToggle: () => void; disabled: boolean }) {
  const ui = useUI();
  // The websites entries follow the window entries, one each, so they don't count as windows.
  const many = names.length > (websiteDomains.length > 0 ? 2 : 1);
  const heading =
    websiteDomains.length > 0 ? (many ? COPY.policyNames.websitesMany : COPY.policyNames.websitesOne) : many ? COPY.policyNames.many : COPY.policyNames.one;
  const note = [many ? COPY.policyNames.manyNote : COPY.policyNames.oneNote, ...(websiteDomains.length > 0 ? [COPY.policyNames.websitesNote(websiteCategories, websiteDomains)] : []), ...(websitesUnknown ? [COPY.policyNames.websitesUnknown] : [])].join(" ");
  const mono = { fontFamily: MONO, fontSize: 14, lineHeight: 20 };
  // At large text sizes the length goes under the name, which would otherwise wrap a few letters a line.
  const stacked = useLargeText();
  return (
    <View style={[styles.policyBox, { backgroundColor: ui.color("field-soft") }]} testID="rule-policy-names">
      <View style={styles.policyHead}>
        <Text style={[styles.grow, { fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600", color: ui.color("ink") }]}>
          {heading}
        </Text>
        <TextButton label={generated ? COPY.policyNames.useRuleName : COPY.policyNames.useGenerated} onPress={onToggle} disabled={disabled} />
      </View>
      <View role="list" style={styles.policyList}>
        {names.map((name, index) => (
          <View key={index} role="listitem" style={stacked ? null : styles.policyRow}>
            <Text style={[mono, !stacked && styles.grow, { color: ui.color("ink") }]}>
              <Text style={{ color: ui.color("ink-3") }}>{FAMILYFI_POLICY_PREFIX}</Text>
              {name.slice(FAMILYFI_POLICY_PREFIX.length)}
            </Text>
            <Text style={[mono, { color: ui.color("ink-3") }]}>
              {name.length} / {MAX_POLICY_NAME}
            </Text>
          </View>
        ))}
      </View>
      <Text style={[styles.policyNote, { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") }]}>
        {note}
      </Text>
    </View>
  );
}

/** A list of websites: each one picked, and a field to add another. */
function DomainPicker({
  domains,
  onAdd,
  onRemove,
  onError,
  disabled,
  label = COPY.domains.label,
  note,
  testID = "rule-domain",
}: {
  domains: string[];
  /** Adds a typed website; returns why it isn't one. */
  onAdd: (raw: string) => string | undefined;
  onRemove: (domain: string) => void;
  onError: (message: string) => void;
  disabled: boolean;
  label?: string;
  /** The line under the field: the DNS note by default, null for none (a second list shares the first's). */
  note?: string | null;
  testID?: string;
}) {
  const ui = useUI();
  const [domain, setDomain] = useState("");
  const mono = { fontFamily: MONO, fontSize: 14, lineHeight: 20 };
  function add() {
    const error = onAdd(domain);
    if (error) {
      onError(error);
      return;
    }
    setDomain("");
  }
  return (
    <View style={styles.domainPicker}>
      <View style={[styles.domainBox, { borderColor: ui.color("input-line"), backgroundColor: ui.color("card") }]}>
        {domains.map((item) => (
          <View key={item} style={[styles.domain, { backgroundColor: ui.color("field") }]} testID={`${testID}-${item}`}>
            <Text style={[mono, { color: ui.color("ink") }]}>{item}</Text>
            <Pressable role="button" aria-label={`Remove ${item}`} aria-disabled={disabled} disabled={disabled} onPress={() => onRemove(item)}>
              <Text style={[mono, { color: ui.color("danger") }]}>×</Text>
            </Pressable>
          </View>
        ))}
        <View style={styles.domainField}>
          <ui.TextField label={label} value={domain} onChange={setDomain} onSubmit={add} placeholder={COPY.domains.placeholder} mono disabled={disabled} testID={`${testID}-add`} />
        </View>
      </View>
      {note === null ? null : <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") }}>{note ?? COPY.domains.note}</Text>}
    </View>
  );
}

/** What the active filter offers, read once when the editor opens: undefined while reading, null when it can't be read. */
export function useFilterOffer(request: ApiRequest): FilterOffer | undefined {
  const [offer, setOffer] = useState<FilterOffer | undefined>(undefined);
  const first = useRef(request);
  useEffect(() => {
    let live = true;
    void loadFilterOffer(first.current).then((next) => {
      if (live) setOffer(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return offer;
}

/**
 * A filter rule's sections, from the active filter's catalog: Parental controls, Privacy, Security,
 * Apps and more categories, and Websites. Only what the catalog offers is shown. A pick the editor
 * turned on because another needs it is marked so; a requirement left unmet is a named problem with
 * the action that meets it.
 */
function FilterSections({
  draft,
  offer,
  protections,
  edit,
  request,
  onError,
  disabled,
}: {
  draft: EditorDraft;
  offer: FilterOffer | undefined;
  protections: Rule | undefined;
  edit: Edit;
  request: ApiRequest;
  onError: (message: string) => void;
  disabled: boolean;
}) {
  const ui = useUI();
  // Block workarounds is Household protections' alone, so an ordinary rule never offers it.
  const catalog: FilterCatalogItem[] = (offer?.catalog ?? []).filter((item) => !protectionOnlyPick(item.key));
  const covered = protectionsCoverNote(protections, draft.scope === "group" ? draft.groupIds : [], catalog);
  const note = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") };
  const unmet = unmetRequirements(draft, catalog);
  const overlaps = overlapWarnings(draft.picks, catalog);
  const nudge = focusedRuleNudge(draft);
  const toggle = (key: string) => edit((current) => togglePick(current, key, catalog));
  const offered = new Set(catalog.map((item) => item.key));
  const categoryIds = draft.picks.map(pickCategoryId).filter((id): id is number => id !== null);
  const appIds = draft.picks.map(pickAppId).filter((id): id is number => id !== null);
  const setTargets = (kind: "category" | "app", ids: number[]) =>
    edit((current) => {
      const keep = current.picks.filter((pick) => (kind === "category" ? pickCategoryId(pick) === null : pickAppId(pick) === null));
      return { ...current, picks: [...keep, ...ids.map(kind === "category" ? categoryPick : appPick)] };
    });
  const chip = (item: FilterCatalogItem) => {
    const on = draft.picks.includes(item.key);
    const slot = CURATED_CATEGORY_SLOTS.find((entry) => `slot:${entry.slot}` === item.key);
    const reason = draft.addedFor[item.key];
    return (
      <View key={item.key} style={styles.pick}>
        <Chip on={on} tone="rule" onPress={() => toggle(item.key)} disabled={disabled} testID={`rule-pick-${item.key}`}>
          {slot ? <ui.Icon name={CURATED_SLOT_ICONS[slot.slot]} size={14} color={ui.color(on ? "ink" : "ink-2")} /> : null}
          <Text style={[note, styles.chipLabel, { color: ui.color(on ? "ink" : "ink-2") }]}>{item.name}</Text>
        </Chip>
        {on && reason ? <Text style={[note, { color: ui.color("on") }]} testID={`rule-pick-${item.key}-added`}>{COPY.filter.turnedOnFor(reason)}</Text> : null}
      </View>
    );
  };
  // Picks the catalog no longer offers stay visible, so they can be removed.
  const unknown = draft.picks.filter((pick) => !offered.has(pick) && pickCategoryId(pick) === null && pickAppId(pick) === null);
  return (
    <>
      {offer === null ? (
        <Alert tone="warning" role="status" testID="rule-no-catalog">
          {COPY.filter.noCatalog}
        </Alert>
      ) : null}
      {unmet.map((item) => {
        const problem = requirementProblem(item);
        return (
          <Alert
            key={item.default}
            tone="warning"
            role="status"
            title={problem.title}
            action={{ label: problem.action, onPress: () => edit((current) => withRequirements(current, catalog)), testID: `rule-requires-${item.default}` }}
            testID="rule-requires"
          >
            {problem.text}
          </Alert>
        );
      })}
      {nudge ? (
        <Text role="note" style={note} testID="rule-nudge">
          {nudge}
        </Text>
      ) : null}
      {covered ? (
        <Text role="note" style={note} testID="rule-protections-cover">
          {`${covered} `}
          <ui.Link href={`/rules/${PROTECTIONS_RULE_ID}`} testID="rule-protections-link">
            <Text style={[note, { color: ui.color("accent") }]}>{PROTECTIONS_COPY.title}</Text>
          </ui.Link>
          .
        </Text>
      ) : null}
      {catalogSections(catalog).map((section) => {
        if (section.area === "websites") {
          const allow = offered.has(SITES_ALLOW);
          const count = draft.sitesDeny.length + draft.sitesAllow.length;
          return (
            <EditorSection key={section.area} title={section.title} note={section.detail} badge={count ? COPY.filter.added(count) : undefined}>
              {offered.has(SITES_DENY) ? (
                <>
                  <Text role="heading" aria-level={3} style={[note, styles.chipLabel, { color: ui.color("ink") }]}>{COPY.filter.deny.title}</Text>
                  <Text style={note}>{COPY.filter.deny.note}</Text>
                  <DomainPicker
                    domains={draft.sitesDeny}
                    onAdd={(raw) => applySite(edit, draft, "deny", raw, catalog)}
                    onRemove={(item) => edit((current) => removeSite(current, "deny", item))}
                    onError={onError}
                    disabled={disabled}
                    label={COPY.filter.deny.label}
                    note={allow ? null : undefined}
                    testID="rule-deny"
                  />
                </>
              ) : null}
              {allow ? (
                <>
                  <Text role="heading" aria-level={3} style={[note, styles.chipLabel, { color: ui.color("ink") }]}>{COPY.filter.allow.title}</Text>
                  <Text style={note}>{COPY.filter.allow.note}</Text>
                  <DomainPicker
                    domains={draft.sitesAllow}
                    onAdd={(raw) => applySite(edit, draft, "allow", raw, catalog)}
                    onRemove={(item) => edit((current) => removeSite(current, "allow", item))}
                    onError={onError}
                    disabled={disabled}
                    label={COPY.filter.allow.label}
                    testID="rule-allow"
                  />
                </>
              ) : null}
            </EditorSection>
          );
        }
        const picked = section.items.filter((item) => draft.picks.includes(item.key)).length;
        const more = section.area === "more";
        const count = more ? picked + categoryIds.filter((id) => !CURATED_CATEGORY_SLOTS.some((slot) => slot.categoryId === id)).length + appIds.length : picked;
        return (
          <EditorSection key={section.area} title={section.title} note={section.detail} badge={count ? COPY.filter.picked(count) : undefined}>
            <ChipGroup label={section.title}>{section.items.map(chip)}</ChipGroup>
            {overlaps
              .filter((item) => section.items.some((entry) => entry.key === item.a))
              .map((item) => (
                <Text key={`${item.a}:${item.b}`} role="note" style={note} testID="rule-overlap">
                  {item.text}
                </Text>
              ))}
            {more ? (
              <>
                <Text role="heading" aria-level={3} style={[note, styles.chipLabel, { color: ui.color("ink") }]}>{COPY.filter.apps}</Text>
                <CatalogPicker kind="app" targetIds={appIds} onChange={(ids) => setTargets("app", ids)} request={request} disabled={disabled} />
                <Text role="heading" aria-level={3} style={[note, styles.chipLabel, { color: ui.color("ink") }]}>{COPY.filter.moreCategories}</Text>
                <CatalogPicker
                  kind="category"
                  targetIds={categoryIds.filter((id) => !CURATED_CATEGORY_SLOTS.some((slot) => slot.categoryId === id))}
                  onChange={(ids) => setTargets("category", [...categoryIds.filter((id) => CURATED_CATEGORY_SLOTS.some((slot) => slot.categoryId === id)), ...ids])}
                  request={request}
                  disabled={disabled}
                />
                <Text style={note}>{COPY.filter.moreNote}</Text>
              </>
            ) : null}
          </EditorSection>
        );
      })}
      {unknown.length ? (
        <EditorSection title={COPY.filter.unknown.title} note={COPY.filter.unknown.note}>
        <ChipGroup label={COPY.filter.unknown.title}>
          {unknown.map((key) => (
            <Chip key={key} on tone="rule" onPress={() => toggle(key)} disabled={disabled} testID={`rule-pick-${key}`}>
              <Text style={[note, styles.chipLabel, { fontFamily: MONO, color: ui.color("ink") }]}>{key}</Text>
            </Chip>
          ))}
        </ChipGroup>
        </EditorSection>
      ) : null}
    </>
  );
}

function applySite(edit: Edit, draft: EditorDraft, list: "deny" | "allow", raw: string, catalog: FilterCatalogItem[]): string | undefined {
  const added = addSite(draft, list, raw, catalog);
  if (!added.error) edit(() => added.draft);
  return added.error;
}

const VERB_STYLE: Record<RuleWrite["verb"], { fill: string; ink: string }> = {
  NEW: { fill: "on-tint", ink: "on" },
  CHANGE: { fill: "accent-fill", ink: "accent" },
  DELETE: { fill: "danger-fill", ink: "danger" },
  KEEP: { fill: "field", ink: "ink-3" },
};

/** What saving writes to UniFi, policy by policy. */
export function RuleWritesList({ writes }: { writes: RuleWrite[] }) {
  const ui = useUI();
  return (
    <View role="list" testID="rule-writes">
      {writes.map((write, index) => (
        <View
          key={`${write.verb}:${write.name}:${index}`}
          role="listitem"
          style={[styles.write, index > 0 && { borderTopWidth: 1, borderTopColor: ui.color("hairline") }]}
        >
          <Text style={[styles.verb, { fontFamily: ui.font, backgroundColor: ui.color(VERB_STYLE[write.verb].fill), color: ui.color(VERB_STYLE[write.verb].ink) }]}>
            {write.verb}
          </Text>
          <View style={styles.grow}>
            <Text
              style={[
                { fontFamily: MONO, fontSize: 14, lineHeight: 20, color: ui.color("ink") },
                write.verb === "DELETE" && styles.struck,
              ]}
            >
              {write.name}
            </Text>
            <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") }}>{write.detail}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  note: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8, overflow: "hidden" },
  grow: { flex: 1, minWidth: 0 },
  struck: { textDecorationLine: "line-through" },
  removed: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8 },
  windowHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  remove: { width: 28, height: 28, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  windowControls: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  addRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  policyBox: { borderRadius: 9, padding: 12 },
  policyHead: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  policyList: { marginTop: 8, gap: 4 },
  policyRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  policyNote: { marginTop: 8 },
  domainPicker: { gap: 8 },
  domainBox: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderRadius: 9, borderWidth: 1, padding: 8 },
  domain: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  domainField: { minWidth: 180, flex: 1 },
  pick: { gap: 2 },
  chipLabel: { fontWeight: "600" },
  write: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8 },
  verb: { borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2, fontSize: 14, lineHeight: 20, fontWeight: "700", letterSpacing: 0.3, overflow: "hidden" },
});
