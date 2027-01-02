"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { ApiRequest } from "@/lib/api-client";
import { BLOCKED_WEBSITES, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { FAMILYFI_POLICY_PREFIX, MAX_POLICY_NAME } from "@/lib/policy-names";
import {
  categoryWithWebsitesNote,
  kindNote,
  ruleEditorCopy,
  ruleKinds,
  addDomain,
  addWindow,
  applyFilterNeeds,
  defaultFilterValues,
  draftWebsites,
  toggleFilterItem,
  filterWrites,
  canAddWindow,
  changeKind,
  changeMode,
  removeDomain,
  removeWindow,
  ruleEditorState,
  toggleWindowDay,
  undoRemoveWindow,
  updateWindow,
  windowTimeLabels,
  windowTitle,
  type EditorDraft,
} from "@/lib/rule-editor";
import { ruleWriteVerb, type RuleWrite } from "@/lib/rule-writes";
import { MAX_RULE_NAME, MAX_WINDOW_NAME, type CategoryWebsites, type FilterItem, type Rule, type RulePlan } from "@/lib/rules";
import { sharedRuleNotice, type SharedRule } from "@/lib/shared-rule";
import { loadCategoryWebsites } from "@/lib/upstream-writes";
import type { Group } from "@/lib/types";

import { namesList } from "@/lib/checkup";
import { Alert } from "./Alert";
import { Chip, ChipGroup } from "./Chips";
import { EditorSection } from "./EditorSection";
import { RuleAppliesTo } from "./RuleAppliesTo";
import { RuleBar } from "./RuleBar";
import { RuleNameField } from "./RuleNameField";
import { RuleWindowFrame } from "./RuleWindowFrame";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";
import { useRulePlan } from "./use-rule-editor";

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
  shared = null,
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
  /** The draft a link shared (`readSharedRule`), which a notice above the form says. */
  shared?: SharedRule | null;
  edit: Edit;
  onError: (message: string) => void;
}) {
  const words = useWords();
  const copy = ruleEditorCopy(words);
  const ui = useUI();
  const filter = draft.kind === "filter";
  const [search, setSearch] = useState("");
  const plan = useRulePlan(request, draft, saved?.id ?? null, search);
  const service = plan?.offer.name;
  const added = useFilterPlan(plan, draft, saved, edit);
  const categoryWebsites = useCategoryWebsites(request);
  const state = ruleEditorState(draft, saved, categoryWebsites ?? {}, words);
  // A category rule's websites entries come from Categories; when those can't be read, say so rather than show none.
  const websitesUnknown = categoryWebsites === null && state.ruleCategoryCount > 0;
  const text = (size: number, lineHeight: number) => ({ fontFamily: ui.font, fontSize: size, lineHeight });
  const note = [text(14, 20), { color: ui.color("ink-2") }];
  const notice = shared ? sharedRuleNotice(shared, draft, groups, words) : null;
  const set = (patch: Partial<EditorDraft>) => edit((current) => ({ ...current, ...patch }));

  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="rule-error">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone={notice.tone} title={notice.title} role="status" testID="rule-shared">
          {notice.body}
        </Alert>
      ) : null}

      <EditorSection title={copy.name.title} note={copy.name.note}>
        <RuleNameField label={copy.name.label}>
          <ui.TextField
            label={copy.name.label}
            value={draft.name}
            onChange={(name) => set({ name })}
            placeholder={copy.name.placeholder}
            maxLength={MAX_RULE_NAME}
            disabled={disabled}
            testID="rule-name"
          />
        </RuleNameField>
        <PolicyNames counted={!filter} names={state.policyNames} websiteDomains={state.websiteDomains} websiteCategories={state.websiteCategories} websitesUnknown={websitesUnknown} generated={draft.useGeneratedName} onToggle={() => set({ useGeneratedName: !draft.useGeneratedName })} disabled={disabled} />
      </EditorSection>

      <EditorSection title={copy.blocks.title} note={filter ? copy.filter.note(service) : state.websites ? categoryWithWebsitesNote(state.websiteDomains, state.ruleCategoryCount, state.websiteCategories, words) : kindNote(draft.kind, words)}>
        <ui.Segmented
          name={copy.blocks.title}
          value={draft.kind}
          segments={ruleKinds(words).map((item) => ({ ...item, disabled: Boolean(saved) && item.value !== draft.kind }))}
          onChange={(kind) => edit((current) => changeKind(current, kind as EditorDraft["kind"]))}
          disabled={disabled}
          testID="rule-kind"
        />
        {saved ? <Text style={note}>{copy.blocks.savedKind}</Text> : null}
        {filter && plan ? (
          <FilterItems plan={plan} draft={draft} added={added} edit={edit} onError={onError} search={search} onSearch={setSearch} disabled={disabled} />
        ) : null}
      </EditorSection>

      <EditorSection title={copy.when.title} note={filter ? copy.when.filterNote : state.websites ? copy.when.websitesNote(state.ruleCategoryCount === 1) : copy.when.note}>
        <ui.Segmented
          name={copy.when.title}
          value={draft.mode}
          segments={[
            { value: "always", label: copy.when.always },
            { value: "scheduled", label: copy.when.scheduled },
          ]}
          onChange={(mode) => edit((current) => changeMode(current, mode as EditorDraft["mode"]))}
          disabled={disabled}
          fit
          testID="rule-mode"
        />
        {filter && plan && plan.offer.schedules.length > 0 ? <Text style={note}>{copy.filter.schedules(plan.offer.name)}</Text> : null}
        {!state.scheduled ? (
          <Text style={note}>{filter ? copy.when.filterAlwaysNote : state.websites ? copy.when.alwaysWebsitesNote(state.ruleCategoryCount === 1) : copy.when.alwaysNote}</Text>
        ) : (
          <>
            <RuleBar rule={{ kind: draft.kind, mode: "scheduled", windows: state.windows }} />
            {draft.windows.map((window) => {
              const index = state.windows.indexOf(window);
              if (window.removed) {
                return (
                  <View key={window.key} style={[styles.removed, { backgroundColor: ui.color("field-soft") }]}>
                    <Text style={[text(14, 20), styles.grow, { color: ui.color("ink") }]}>
                      <Text style={styles.struck}>{window.name || words.t("rules.windowUnnamed")}</Text> · {copy.when.removed}
                    </Text>
                    <TextButton label={copy.when.undo} onPress={() => edit((current) => undoRemoveWindow(current, window.key))} disabled={disabled} />
                  </View>
                );
              }
              const times = windowTimeLabels(draft.kind, words);
              return (
                <RuleWindowFrame key={window.key} legend={windowTitle(window, index, words)} testID={`rule-window-${index}`}>
                  <View style={styles.windowHead}>
                    <View style={styles.grow}>
                      <ui.TextField
                        label={words.t("rules.windowName", { number: index + 1 })}
                        value={window.name}
                        onChange={(name) => edit((current) => updateWindow(current, window.key, { name }))}
                        placeholder={words.t("rules.windowName", { number: index + 1 })}
                        maxLength={MAX_WINDOW_NAME}
                        disabled={disabled}
                        testID={`rule-window-${index}-name`}
                      />
                    </View>
                    {saved && !window.id ? <Text style={[text(14, 20), { color: ui.color("on") }]}>{copy.when.newWindow}</Text> : null}
                    {state.windows.length > 1 ? (
                      <Pressable
                        role="button"
                        aria-label={window.name ? words.t("rules.remove", { name: window.name }) : words.t("rules.windowRemoveNumber", { number: index + 1 })}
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
                  {state.windows.length === 1 ? <Text style={note}>{copy.when.lastWindow}</Text> : null}
                </RuleWindowFrame>
              );
            })}
            {state.overlaps.length ? (
              <Alert tone="warning" role="status">
                {`${state.overlaps.join(" ")} ${copy.when.overlap}`}
              </Alert>
            ) : null}
            <View style={styles.addRow}>
              <TextButton label={copy.when.add} onPress={() => edit(addWindow)} disabled={disabled || !canAddWindow(draft)} testID="rule-add-window" />
              {filter ? null : <Text style={[text(14, 20), styles.addNote, { color: ui.color("ink-2") }]}>{state.websites ? copy.when.addWebsitesNote(state.ruleCategoryCount === 1) : copy.when.addNote}</Text>}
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
        {draft.kind === "internet" ? <Text style={note}>{copy.appliesTo.internetNote}</Text> : null}
        {outsideDns ? (
          <Text role="note" style={[text(14, 20), styles.note, { backgroundColor: ui.color("field-soft"), color: ui.color("ink-2") }]} testID="rule-outside-dns">
            {outsideDns}
          </Text>
        ) : null}
      </RuleAppliesTo>

      {!filter ? (
        <EditorSection title={copy.writes.title} note={copy.writes.note}>
          <RuleWritesList writes={state.writes} />
        </EditorSection>
      ) : (
        <EditorSection title={copy.filter.setUp.title} note={copy.filter.setUp.note(service)}>
          {plan && plan.entries.length > 0 ? (
            <RuleWritesList writes={filterWrites(plan, new Map(groups.map((group) => [group.id, group.name])), words)} />
          ) : plan && plan.problems.length === 0 ? (
            <Text style={note}>{copy.filter.setUp.none(plan.offer.name)}</Text>
          ) : plan === null ? (
            <Text style={note}>{copy.filter.setUp.unknown(service)}</Text>
          ) : null}
        </EditorSection>
      )}
    </View>
  );
}

type Added = ReturnType<typeof applyFilterNeeds>["added"];

/**
 * A filter draft's edits from its plan: a new rule with no values starts with the offer's defaults,
 * and an item a problem needs is turned on. Returns the item turned on last, to say why.
 */
function useFilterPlan(plan: RulePlan | null | undefined, draft: EditorDraft, saved: Rule | null, edit: Edit): Added {
  const [added, setAdded] = useState<Added>(null);
  const [seen, setSeen] = useState(plan);
  const started = useRef(false);
  // Which item a new plan turned on is worked out while rendering, as React advises for state that follows a prop.
  if (plan !== seen) {
    setSeen(plan);
    const next = plan && draft.kind === "filter" ? applyFilterNeeds(draft, plan.problems).added : null;
    if (next) setAdded(next);
  }
  useEffect(() => {
    if (!plan || draft.kind !== "filter") return;
    if (!started.current && !saved && Object.keys(draft.filterValues).length === 0) {
      started.current = true;
      const defaults = defaultFilterValues(plan.offer);
      if (Object.keys(defaults).length > 0) {
        edit((current) => ({ ...current, filterValues: defaults }));
        return;
      }
    }
    started.current = true;
    const next = applyFilterNeeds(draft, plan.problems);
    if (next.added) edit((current) => ({ ...current, filterValues: next.draft.filterValues }));
    // Only a new plan can need an edit; the draft it is checked against is the one it was asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);
  return added;
}

/**
 * What a filter rule can pick, from the plan's offer: the parental switches and categories, the
 * apps and other categories found by search, and the websites it always blocks. A section the
 * service offers nothing for isn't drawn.
 */
function FilterItems({
  plan,
  draft,
  added,
  edit,
  onError,
  search,
  onSearch,
  disabled,
}: {
  plan: RulePlan & { search: string };
  draft: EditorDraft;
  added: Added;
  edit: Edit;
  onError: (message: string) => void;
  search: string;
  onSearch: (search: string) => void;
  disabled: boolean;
}) {
  const words = useWords();
  const copy = ruleEditorCopy(words);
  const ui = useUI();
  const body = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") };
  const title = [body, styles.itemTitle, { color: ui.color("ink") }];
  const service = plan.offer.name;
  const { items } = plan.offer;
  const on = (id: string) => draft.filterValues[id] === true;
  const switches = items.filter((item) => item.section === "parental" && item.type === "switch");
  const categories = items.filter((item) => item.section === "parental" && item.type === "pick");
  const privacy = items.filter((item) => item.section === "privacy" && item.type === "switch");
  const more = items.filter((item) => (item.section === "apps" || item.section === "more") && item.type === "pick");
  const websites = items.some((item) => item.id === BLOCKED_WEBSITES);
  const websiteSwitches = items.filter((item) => item.id === WEBSITES_CONTENT_FILTER);
  // The field that needed it may be a switch or a list, such as the websites.
  const fieldOn = (id: string) => {
    const value = draft.filterValues[id];
    return value === true || (Array.isArray(value) && value.length > 0);
  };
  const reason = added && on(added.itemId) && fieldOn(added.field) ? items.find((item) => item.id === added.field) : undefined;
  const instead = added ? added.instead.flatMap((id) => items.find((item) => item.id === id)?.name ?? []) : [];
  const toggle = (id: string) => edit((current) => toggleFilterItem(current, id));
  const box = [styles.policyBox, styles.filterBox, { backgroundColor: ui.color("field-soft") }];
  const matches = more.filter((item) => !on(item.id));
  const kept = (plan.notOffered ?? []).filter((item) => fieldOn(item.id));
  return (
    <>
      {kept.length > 0 ? (
        <Alert
          tone="warning"
          title={copy.filter.notOffered.title(service)}
          testID="rule-filter-not-offered"
          action={
            disabled
              ? undefined
              : {
                  label: copy.filter.notOffered.remove(kept.length),
                  onPress: () =>
                    edit((current) => ({ ...current, filterValues: Object.fromEntries(Object.entries(current.filterValues).filter(([id]) => !kept.some((item) => item.id === id))) })),
                }
          }
        >
          {copy.filter.notOffered.note(namesList(kept.map((item) => item.name), kept.length, words), kept.length)}
        </Alert>
      ) : null}
      {switches.length + categories.length > 0 ? (
        <View style={box} testID="rule-filter-parental">
          <View>
            <Text style={title}>{copy.filter.parental.title}</Text>
            <Text style={body}>{copy.filter.parental.note}</Text>
          </View>
          {switches.map(switchRow)}
          {categories.length > 0 ? (
            <View style={styles.filterBox}>
              <View>
                <Text style={title}>{copy.filter.categories.title}</Text>
                <Text style={body}>{copy.filter.categories.note}</Text>
              </View>
              <ChipGroup label={copy.filter.categories.title}>
                {categories.map((item) => (
                  <Chip key={item.id} on={on(item.id)} onPress={() => toggle(item.id)} disabled={disabled} testID={`rule-filter-${item.id}`}>
                    {item.name}
                  </Chip>
                ))}
              </ChipGroup>
            </View>
          ) : null}
        </View>
      ) : null}
      {privacy.length > 0 ? (
        <View style={box} testID="rule-filter-privacy">
          <View>
            <Text style={title}>{copy.filter.privacy.title}</Text>
            <Text style={body}>{copy.filter.privacy.note}</Text>
          </View>
          {privacy.map(switchRow)}
        </View>
      ) : null}
      <View style={box} testID="rule-filter-more">
        <View>
          <Text style={title}>{copy.filter.more.title}</Text>
          <Text style={body}>{copy.filter.more.note(service)}</Text>
        </View>
        {more.some((item) => on(item.id)) ? (
          <ChipGroup label={copy.filter.more.title}>
            {more
              .filter((item) => on(item.id))
              .map((item) => (
                <Chip key={item.id} on onPress={() => toggle(item.id)} disabled={disabled} testID={`rule-filter-${item.id}`}>
                  {item.name}
                </Chip>
              ))}
          </ChipGroup>
        ) : null}
        <ui.TextField label={copy.filter.more.search} value={search} onChange={onSearch} placeholder={copy.filter.more.search} disabled={disabled} search testID="rule-filter-search" />
        {search.trim() && matches.length > 0 ? (
          <ChipGroup label={copy.filter.more.search}>
            {matches.map((item) => (
              <Chip key={item.id} on={false} onPress={() => toggle(item.id)} disabled={disabled} testID={`rule-filter-${item.id}`}>
                {item.name}
              </Chip>
            ))}
          </ChipGroup>
        ) : search.trim() && plan.search === search.trim() ? (
          <Text style={body}>{copy.filter.more.none(service)}</Text>
        ) : null}
      </View>
      {websites ? (
        <View style={box} testID="rule-filter-websites">
          <View>
            <Text style={title}>{copy.filter.websites.title}</Text>
            <Text style={body}>{copy.filter.websites.note}</Text>
          </View>
          <DomainPicker draft={draft} edit={edit} onError={onError} disabled={disabled} />
          {websiteSwitches.map(switchRow)}
        </View>
      ) : null}
    </>
  );

  /** A switch's row, and under it why it was turned on, when a pick needed it. */
  function switchRow(item: FilterItem) {
    return (
      <View key={item.id}>
        <View style={styles.toggleRow}>
          <View style={styles.grow}>
            <Text style={title}>{item.name}</Text>
            {item.description ? <Text style={body}>{item.description}</Text> : null}
          </View>
          <ui.Toggle label={item.name} on={on(item.id)} onToggle={() => toggle(item.id)} disabled={disabled} testID={`rule-filter-${item.id}`} />
        </View>
        {reason && added?.itemId === item.id ? (
          <>
            <Text style={[body, { fontWeight: "600", color: ui.color("accent") }]}>{copy.filter.turnedOnFor(reason.name)}</Text>
            <Text style={body}>
              {added.message}
              {instead.length > 0 ? " " + copy.filter.instead(instead) : ""}
            </Text>
          </>
        ) : null}
      </View>
    );
  }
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
  counted,
  generated,
  onToggle,
  disabled,
}: {
  names: string[];
  websiteDomains: string[];
  websiteCategories: string[];
  websitesUnknown: boolean;
  /** False for a Filter rule, whose entries the service decides: nothing here counts them. */
  counted: boolean;
  generated: boolean; onToggle: () => void; disabled: boolean }) {
  const copy = ruleEditorCopy(useWords());
  const ui = useUI();
  // The websites entries follow the window entries, one each, so they don't count as windows.
  const many = names.length > (websiteDomains.length > 0 ? 2 : 1);
  const heading = !counted ? (names.length > 1 ? copy.policyNames.filter : copy.policyNames.one) :
    websiteDomains.length > 0 ? (many ? copy.policyNames.websitesMany : copy.policyNames.websitesOne) : many ? copy.policyNames.many : copy.policyNames.one;
  const note = [...(counted ? [many ? copy.policyNames.manyNote : copy.policyNames.oneNote] : []), ...(websiteDomains.length > 0 ? [copy.policyNames.websitesNote(websiteCategories, websiteDomains)] : []), ...(websitesUnknown ? [copy.policyNames.websitesUnknown] : [])].join(" ");
  const mono = { fontFamily: MONO, fontSize: 14, lineHeight: 20 };
  // At large text sizes the length goes under the name, which would otherwise wrap a few letters a line.
  const stacked = useLargeText();
  return (
    <View style={[styles.policyBox, { backgroundColor: ui.color("field-soft") }]} testID="rule-policy-names">
      <View style={styles.policyHead}>
        <Text style={[styles.grow, styles.policyTitle, { fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600", color: ui.color("ink") }]}>
          {heading}
        </Text>
        <TextButton label={generated ? copy.policyNames.useRuleName : copy.policyNames.useGenerated} onPress={onToggle} disabled={disabled} />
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
      {note ? (
        <Text style={[styles.policyNote, { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") }]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/** The websites a filter rule always blocks: each one picked, and a field to add another. */
function DomainPicker({ draft, edit, onError, disabled }: { draft: EditorDraft; edit: Edit; onError: (message: string) => void; disabled: boolean }) {
  const words = useWords();
  const copy = ruleEditorCopy(words);
  const ui = useUI();
  const [domain, setDomain] = useState("");
  const mono = { fontFamily: MONO, fontSize: 14, lineHeight: 20 };
  function add() {
    const added = addDomain(draft, domain, words);
    if (added.error) {
      onError(added.error);
      return;
    }
    edit((current) => addDomain(current, domain, words).draft);
    setDomain("");
  }
  return (
    <View style={styles.domainPicker}>
      <View style={[styles.domainBox, { borderColor: ui.color("input-line"), backgroundColor: ui.color("card") }]}>
        {draftWebsites(draft).map((item) => (
          <View key={item} style={[styles.domain, { backgroundColor: ui.color("field") }]} testID={`rule-domain-${item}`}>
            <Text style={[mono, { color: ui.color("ink") }]}>{item}</Text>
            <Pressable
              role="button"
              aria-label={words.t("rules.remove", { name: item })}
              aria-disabled={disabled}
              disabled={disabled}
              onPress={() => edit((current) => removeDomain(current, item))}
            >
              <Text style={[mono, { color: ui.color("danger") }]}>×</Text>
            </Pressable>
          </View>
        ))}
        <View style={styles.domainField}>
          <ui.TextField label={copy.domains.label} value={domain} onChange={setDomain} onSubmit={add} placeholder={copy.domains.placeholder} mono disabled={disabled} testID="rule-domain-add" />
        </View>
      </View>
      <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") }}>{copy.domains.note}</Text>
    </View>
  );
}

const VERB_STYLE: Record<RuleWrite["verb"], { fill: string; ink: string }> = {
  NEW: { fill: "on-tint", ink: "on" },
  CHANGE: { fill: "accent-fill", ink: "accent" },
  DELETE: { fill: "danger-fill", ink: "danger" },
  KEEP: { fill: "field", ink: "ink-3" },
};

/** What saving writes to UniFi, policy by policy. */
export function RuleWritesList({ writes }: { writes: RuleWrite[] }) {
  const words = useWords();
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
            {ruleWriteVerb(write.verb, words)}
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
  // What stands beside a long button goes under it rather than into a column of a word or two a line.
  addRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4 },
  addNote: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  policyBox: { borderRadius: 9, padding: 12 },
  policyHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2 },
  policyTitle: { minWidth: 110 },
  policyList: { marginTop: 8, gap: 4 },
  policyRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  policyNote: { marginTop: 8 },
  filterBox: { gap: 12 },
  itemTitle: { fontWeight: "600", lineHeight: 20 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  domainPicker: { gap: 8 },
  domainBox: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderRadius: 9, borderWidth: 1, padding: 8 },
  domain: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  domainField: { minWidth: 180, flex: 1 },
  write: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8 },
  verb: { borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2, fontSize: 14, lineHeight: 20, fontWeight: "700", letterSpacing: 0.3, overflow: "hidden" },
});
