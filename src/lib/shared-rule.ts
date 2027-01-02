/**
 * A rule drafted somewhere else, for a parent to check and save: an AI assistant's or agent's
 * (`draft_rule` in `mcp/familyfi-mcp.mjs`, which makes the links). The whole draft travels in the
 * editor link's `draft` value, as base64url JSON. Anyone can write a link, so nothing in it is
 * trusted: a draft that isn't whole and well formed is no draft, and only a parent's save makes a rule.
 */
import type { PlainKey, Words } from "@/i18n/words";
import { base64UrlDecode, utf8Decode } from "./base64url";
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "./filter-items";
import { blankDraft, keyed, type EditorDraft, type EditorKind } from "./rule-editor";
import { MAX_FILTER_PICKS, MAX_RULE_DOMAINS, MAX_RULE_NAME, MAX_RULE_WINDOWS, MAX_WINDOW_NAME, normalizeDomain, type RuleWindow } from "./rules";
import { assertSchedule } from "./schedule";

/** Who can share a draft: an AI assistant (in its maker's cloud) or an AI agent (on a computer at home). Any other source goes unnamed. */
export type DraftSource = "assistant" | "agent";

export type SharedRule = {
  from: DraftSource | null;
  name: string;
  kind: EditorKind;
  groups: string[];
  categories: number[];
  apps: number[];
  websites: string[];
  /** None for a rule that is always on. */
  windows: RuleWindow[];
};

/** The most groups a draft names: far more than a household has. */
const MAX_GROUPS = 100;

/** A list whose every entry `read` accepts, without repeats, or null. A list left out is empty. */
function list<T>(value: unknown, max: number, read: (item: unknown) => T | null): T[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  const items = value.map(read);
  return items.some((item) => item === null) ? null : [...new Set(items as T[])];
}

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim().length <= max ? value.trim() : null);
const dpiId = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);

function readWindow(value: unknown): RuleWindow | null {
  const { name = "", days, start, end } = (value ?? {}) as Record<string, unknown>;
  const label = text(name, MAX_WINDOW_NAME);
  const picked = list(days, 7, (day) => (Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6 ? (day as number) : null));
  if (label === null || !picked || typeof start !== "string" || typeof end !== "string") return null;
  const window = { name: label, days: picked.sort(), start, end };
  try {
    assertSchedule({ enabled: true, ...window });
  } catch {
    return null;
  }
  return window;
}

/** The draft in a link's `draft` value, or null when there is none or any part of it is wrong. */
export function readSharedRule(value: string | string[] | undefined): SharedRule | null {
  const bytes = typeof value === "string" ? base64UrlDecode(value) : null;
  let body: Record<string, unknown>;
  try {
    body = JSON.parse((bytes && utf8Decode(bytes)) ?? "null");
  } catch {
    return null;
  }
  if (!body || body.version !== 1) return null;
  const name = text(body.name, MAX_RULE_NAME);
  const groups = list(body.groups, MAX_GROUPS, (id) => text(id, 64) || null);
  const categories = list(body.categories, MAX_FILTER_PICKS, dpiId);
  const apps = list(body.apps, MAX_FILTER_PICKS, dpiId);
  const websites = list(body.websites, MAX_RULE_DOMAINS, (site) => (typeof site === "string" ? normalizeDomain(site) : null));
  const windows = list(body.windows, MAX_RULE_WINDOWS, readWindow);
  if (!name || !groups?.length || !categories || !apps || !websites || !windows) return null;
  const picks = categories.length + apps.length + websites.length;
  // All internet blocks everything, so it picks nothing; a filter rule has to pick something.
  const kind: EditorKind | null = body.kind === "internet" || body.kind === "filter" ? body.kind : null;
  if (kind === null || (kind === "internet") !== (picks === 0)) return null;
  const from = body.from === "assistant" || body.from === "agent" ? body.from : null;
  return { from, name, kind, groups, categories, apps, websites, windows };
}

/** The groups a draft names that this household doesn't have: another house's, or one since deleted. */
function unknownGroup(shared: SharedRule, groups: { id: string }[]): boolean {
  return shared.groups.some((id) => !groups.some((group) => group.id === id));
}

/**
 * The editor's starting point from a shared draft. When it names a group this household doesn't
 * have, no group is picked, so it can't be saved for only some of those it was meant for.
 */
export function sharedRuleDraft(shared: SharedRule, groups: { id: string }[]): EditorDraft {
  return {
    ...blankDraft({ kind: shared.kind, name: shared.name }),
    groupIds: unknownGroup(shared, groups) ? [] : shared.groups,
    mode: shared.windows.length > 0 ? "scheduled" : "always",
    windows: shared.windows.map(keyed),
    filterValues: {
      ...Object.fromEntries(shared.categories.map((id) => [dpiCategoryItem(id), true])),
      ...Object.fromEntries(shared.apps.map((id) => [dpiAppItem(id), true])),
      ...(shared.websites.length > 0 ? { [BLOCKED_WEBSITES]: shared.websites } : {}),
    },
  };
}

const SHARED_NOTE: Record<DraftSource, PlainKey> = { assistant: "rules.sharedByAssistant", agent: "rules.sharedByAgent" };
const WHO_NOTE: Record<DraftSource, PlainKey> = { assistant: "rules.sharedWhoByAssistant", agent: "rules.sharedWhoByAgent" };

/** What the editor says above a shared draft: where it came from, and, until a group is picked, that it named one this household doesn't have. */
export function sharedRuleNotice(shared: SharedRule, draft: Pick<EditorDraft, "scope" | "groupIds">, groups: { id: string }[], { t }: Words): { tone: "info" | "warning"; title: string; body: string } {
  if (unknownGroup(shared, groups) && draft.scope === "group" && draft.groupIds.length === 0) {
    return { tone: "warning", title: t("rules.sharedWhoTitle"), body: t(shared.from ? WHO_NOTE[shared.from] : "rules.sharedWho") };
  }
  return { tone: "info", title: t("rules.sharedTitle"), body: t(shared.from ? SHARED_NOTE[shared.from] : "rules.shared") };
}
