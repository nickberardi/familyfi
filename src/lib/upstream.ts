/** Client-safe types and presentation for upstream categories. */

import { weekdayName } from "@/i18n/format";
import type { PlainKey, Words } from "@/i18n/words";
import { formatHhmm, relativeDayLabel } from "@/lib/display";
import { isWindowActive, type RuleWindowSpec } from "@/lib/rule-windows";

export type UpstreamVerdictValue = "blocked" | "partial" | "open" | "unknown";

export type UpstreamDomainRow = {
  id: string;
  domain: string;
  source: "seed" | "user";
  removed: boolean;
  /**
   * Only on a category a rule can block. `gateway`: the gateway's own category already has it.
   * `on`: every rule blocking the category blocks it too. `off`: those rules leave it alone.
   */
  block?: "gateway" | "on" | "off";
};

export type UpstreamDomainResult = {
  domain: string;
  /** Null means this domain could not be resolved — unknown, never "not blocked". */
  blocked: boolean | null;
};

export type UpstreamCheckRow = {
  verdict: UpstreamVerdictValue;
  blockedCount: number;
  totalCount: number;
  checkedAt: string;
  error: string | null;
  /** The group this verdict was measured for. Null is the household aggregate. */
  groupId: string | null;
  /** One entry per domain probed in this sweep. Domains removed since are absent. */
  results: UpstreamDomainResult[];
  source?: "doh" | "dhcp" | "unknown";
  networks?: { id: string; name: string; verdict: UpstreamVerdictValue; error: string | null; servers: { address: string; verdict: UpstreamVerdictValue; error: string | null }[] }[];
};

/** What a card needs to know to resolve its own verdict. */
export type UpstreamGroupContext = {
  id: string;
  /** Null means this group inherits the household resolver selection. */
  dohOverrideUrl: string | null;
};

export type UpstreamCategoryRow = {
  id: string;
  slug: string;
  label: string;
  monogram: string;
  source: "seed" | "user";
  enabled: boolean;
  domains: UpstreamDomainRow[];
  activeDomainCount: number;
  costNote: string;
  /** Every measured verdict. Resolve with `effectiveCheck`, never by indexing. */
  checks: UpstreamCheckRow[];
};

export type UpstreamResolverSettings = {
  configured: boolean;
  /** The endpoint in full. Configuration, not a credential — see resolver-settings.ts. */
  url: string | null;
  probeEnabled: boolean;
  /** "HH:MM", household-local. */
  probeTime: string;
  /** 0 (Sunday) through 6 (Saturday). Empty means checking never runs. */
  probeDays: number[];
  timeoutMs: number;
  /** ISO instant of the most recent completed sweep, or null if none yet. */
  lastRunAt: string | null;
  /** ISO instant of the next scheduled sweep, or null when checking is off. */
  nextRunAt: string | null;
  source?: "doh" | "dhcp" | "unknown";
  networks?: { id: string; name: string; servers: string[]; reason: string | null }[];
  reason?: string | null;
};

type VerdictStyle = {
  label: string;
  ink: string;
  fill: string;
  line: string;
};

const VERDICT: Record<UpstreamVerdictValue, Omit<VerdictStyle, "label"> & { label: PlainKey }> = {
  blocked: {
    label: "settings.verdictBlocked",
    ink: "var(--ff-verdict-blocked-ink)",
    fill: "var(--ff-verdict-blocked-fill)",
    line: "var(--ff-verdict-blocked-line)",
  },
  partial: {
    label: "settings.verdictPartial",
    ink: "var(--ff-verdict-partial-ink)",
    fill: "var(--ff-verdict-partial-fill)",
    line: "var(--ff-verdict-partial-line)",
  },
  open: {
    label: "settings.verdictOpen",
    ink: "var(--ff-verdict-open-ink)",
    fill: "var(--ff-verdict-open-fill)",
    line: "var(--ff-verdict-open-line)",
  },
  unknown: {
    label: "settings.verdictUnknown",
    ink: "var(--ff-verdict-unknown-ink)",
    fill: "var(--ff-verdict-unknown-fill)",
    line: "var(--ff-verdict-unknown-line)",
  },
};

export function verdictStyle(check: Pick<UpstreamCheckRow, "verdict"> | null, words: Words): VerdictStyle {
  return styleOf(check?.verdict ?? "unknown", words);
}

function styleOf(verdict: UpstreamVerdictValue, { t }: Words): VerdictStyle {
  return { ...VERDICT[verdict], label: t(VERDICT[verdict].label) };
}

/**
 * One domain's own verdict, from the check that measured it — never "partial", since
 * that only describes a category's mix.
 *
 * A removed domain is `unknown` even if an older sweep, taken before it was removed,
 * still carries a `blocked` answer for it in `results`: a struck-through row must not
 * show a stale verdict. A domain absent from `results` — never swept, or added after
 * the last sweep — is `unknown` for the same reason `null` is: an absent measurement
 * must never read as a clean bill of health.
 */
export function domainVerdict(
  domain: Pick<UpstreamDomainRow, "domain" | "removed">,
  check: UpstreamCheckRow | null,
): UpstreamVerdictValue {
  if (domain.removed || !check) return "unknown";
  const result = check.results.find((entry) => entry.domain === domain.domain);
  if (!result || result.blocked === null) return "unknown";
  return result.blocked ? "blocked" : "open";
}

export function domainVerdictStyle(
  domain: Pick<UpstreamDomainRow, "domain" | "removed">,
  check: UpstreamCheckRow | null,
  words: Words,
): VerdictStyle {
  return styleOf(domainVerdict(domain, check), words);
}

/**
 * The verdict for a card, in that card's own resolver context.
 *
 * A DHCP-backed group reads the check for its assigned networks. A DoH override also
 * gets a group row. A group inheriting the household DoH URL reads the household row.
 * Passing no group asks the household question.
 *
 * This is the only place that rule lives. Read a row out of `checks` directly and a
 * card will sooner or later show someone else's answer.
 */
export function effectiveCheck(
  checks: UpstreamCheckRow[],
  group?: UpstreamGroupContext | null,
): UpstreamCheckRow | null {
  if (group?.dohOverrideUrl) {
    // Measured for this group. Absent only until the first sweep after the override.
    return checks.find((check) => check.groupId === group.id) ?? null;
  }
  if (group) {
    const own = checks.find((check) => check.groupId === group.id);
    if (own) return own;
    const household = checks.find((check) => check.groupId === null);
    return household?.source === "dhcp" || household?.source === "unknown" ? null : household ?? null;
  }
  return checks.find((check) => check.groupId === null) ?? null;
}

/** Whether a card is reporting its own DoH endpoint rather than an inherited resolver. */
export function usesOwnResolver(group?: UpstreamGroupContext | null): boolean {
  return Boolean(group?.dohOverrideUrl);
}

/**
 * The line under the chip. `unknown` says we could not look rather than implying
 * anything about what is filtered — the whole point of having a fourth state.
 */
export function verdictDetailText(check: UpstreamCheckRow | null, { t }: Words): string {
  if (!check) return t("settings.checkNever");
  if (check.verdict === "unknown") return t("settings.checkUnreliable");
  const measured = { blocked: check.blockedCount, count: check.totalCount };
  const servers = check.networks?.reduce((total, network) => total + network.servers.length, 0) ?? 0;
  return check.source === "dhcp" && servers > 1 ? t("settings.checkBlockedEvery", measured) : t("settings.checkBlocked", measured);
}

/** "Daily" / "Weekdays" / "Weekends" / a list of day names, for the check-schedule line. */
export function probeScheduleWhen(days: number[], words: Words): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 7) return words.t("time.daily");
  if (set.join(",") === "1,2,3,4,5") return words.t("time.weekdays");
  if (set.join(",") === "0,6") return words.t("time.weekends");
  return set.map((day) => weekdayName(day, "long", words)).join(", ");
}

export function sourceNoteText(source: "seed" | "user", { t }: Words): string {
  return source === "seed" ? t("settings.categorySourceSeed") : t("settings.categorySourceUser");
}

export function enabledNoteText(enabled: boolean, { t }: Words): string {
  return enabled ? t("settings.categoryChecked") : t("settings.categoryNotChecked");
}

/** Coarse relative age, enough to judge whether a verdict is worth trusting. */
export function checkedAgo(checkedAt: string, now = Date.now(), { t }: Words): string {
  const elapsed = now - new Date(checkedAt).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return t("time.justNow");
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return t("time.justNow");
  if (minutes < 60) return t("time.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { count: hours });
  return t("time.daysAgo", { count: Math.floor(hours / 24) });
}

/** The check schedule in a line: paused, never, or when it runs and when it runs next. */
export function resolverScheduleLine(resolver: Pick<UpstreamResolverSettings, "probeEnabled" | "probeDays" | "probeTime" | "nextRunAt">, timezone: string, now: Date, words: Words): string {
  const { t } = words;
  if (!resolver.probeEnabled) return t("settings.resolverPaused");
  if (resolver.probeDays.length === 0) return t("settings.resolverNoDays");
  const when = t("settings.updateScheduleAt", { days: probeScheduleWhen(resolver.probeDays, words), time: formatHhmm(resolver.probeTime, words) });
  if (!resolver.nextRunAt) return when;
  return `${when} · ${t("settings.updateScheduleNext", { day: relativeDayLabel(new Date(resolver.nextRunAt), timezone, now, words) })}`;
}

/** The check days with one turned on or off, in order. */
export function toggleProbeDay(days: number[], day: number): number[] {
  return days.includes(day) ? days.filter((item) => item !== day) : [...days, day].sort((a, b) => a - b);
}

/** A category's last check in a line: where it was measured, what it found, and how long ago. */
export function categoryCheckLine(check: UpstreamCheckRow | null, now: number | undefined, words: Words): string {
  const { t } = words;
  const via = check?.source === "doh" ? [t("settings.checkViaDoh")] : check?.source === "dhcp" ? [t("settings.checkViaDhcp")] : [];
  const when = check ? [t("settings.checkupChecked", { ago: checkedAgo(check.checkedAt, now, words) })] : [];
  return [...via, verdictDetailText(check, words), ...when].join(" · ");
}

/**
 * The list a domain's Restore or Remove sends. Every domain edit PATCHes the whole active list;
 * the server decides whether leaving one out strikes it through (seeded) or deletes it (added).
 */
export function domainListAfter(active: string[], domain: Pick<UpstreamDomainRow, "domain" | "removed">): string[] {
  return domain.removed ? [...active, domain.domain] : active.filter((name) => name !== domain.domain);
}

/** The domains whose Block switch is on, as `blockedWebsites` replaces them, after turning one on or off. */
export function blockedListAfter(domains: readonly UpstreamDomainRow[], toggled: Pick<UpstreamDomainRow, "domain">, on: boolean): string[] {
  const blocked = domains.filter((row) => !row.removed && row.block === "on" && row.domain !== toggled.domain).map((row) => row.domain);
  return on ? [...blocked, toggled.domain] : blocked;
}

/** The active domain list a PATCH replaces, derived from what the UI is showing. */
export function activeDomainList(domains: UpstreamDomainRow[]): string[] {
  return domains.filter((domain) => !domain.removed).map((domain) => domain.domain);
}

export function suggestedMonogramFor(label: string): string {
  const letters = label.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase();
  return letters || "NEW"; // not shown: a code, the monogram the server gives a name without letters
}

/**
 * What a category mark on a group card shows.
 *
 * - `on` — a FamilyFi rule is blocking it right now. Ours, and it wins.
 * - `blocked` — nothing of ours, but this group's resolver filters every domain.
 * - `partial` — the resolver filters some of the category's domains.
 * - `open` — we looked, and nothing is blocking it.
 * - `unknown` — we could not look, or have not yet.
 *
 * `open` and `unknown` are separate states even though neither is blocking, because
 * the styling now makes "not blocked" a green, positive claim. Collapsing them would
 * paint a category we never measured — or one whose resolver timed out — as verified
 * fine, which is the exact false assurance this whole feature exists to avoid.
 */
export type CategoryMarkState = "rule" | "blocked" | "partial" | "open" | "unknown";

/**
 * Is this rule blocking the category *right now*?
 *
 * Not the same as enabled. A scheduled rule outside its window is switched on and
 * blocking nothing, so it must not be reported as the thing keeping a category shut —
 * and it must not hide a resolver that genuinely is.
 *
 * A malformed schedule evaluates to "not blocking" rather than throwing: a render must
 * not crash over bad stored times, and claiming a block we cannot verify is the worse
 * of the two failures.
 */
export function ruleActivelyBlocking(
  rule: { enabled: boolean; mode: "always" | "scheduled"; windows?: RuleWindowSpec[] } | undefined,
  timezone: string,
  now = new Date(),
): boolean {
  if (!rule?.enabled) return false;
  if (rule.mode === "always") return true;
  try {
    return (rule.windows ?? []).some((window) => isWindowActive(window, now, timezone));
  } catch {
    return false;
  }
}

/**
 * The precedence rule: a FamilyFi rule that is *actively blocking* is the state shown.
 * Otherwise the mark falls back to the DNS-derived verdict — the downstream status.
 *
 * So a rule that is off, or on but outside its schedule, does not win. It is blocking
 * nothing at this moment, and reporting it as the blocker would both overstate what
 * FamilyFi is doing and hide what the resolver is actually doing.
 *
 * `check` must already be resolved for this card's group with `effectiveCheck`, which
 * is what makes a mark on a kid with their own resolver report that resolver rather
 * than the household's.
 *
 * A verdict of `unknown`, and never having checked at all, both land on `unknown`: in
 * both cases the resolver's answer is missing, and the mark must not imply one.
 */
export function categoryMarkState(
  activelyBlocking: boolean,
  check: UpstreamCheckRow | null,
): CategoryMarkState {
  if (activelyBlocking) return "rule";
  if (check?.verdict === "blocked") return "blocked";
  if (check?.verdict === "partial") return "partial";
  if (check?.verdict === "open") return "open";
  return "unknown";
}

/**
 * An app mark has no DNS side — an app rule is the only thing FamilyFi knows about —
 * so it reports `rule` or `unknown`, never the green `open`. Nobody measured the app.
 */
export function appMarkState(activelyBlocking: boolean): CategoryMarkState {
  return activelyBlocking ? "rule" : "unknown";
}

/**
 * The word under a mark: the word says *what* is true of the thing and the colour
 * says *who* made it so. A FamilyFi rule blocking now (`rule`) and the resolver blocking
 * it (`blocked`) both read Blocked, told apart by colour and by the screen reader's
 * label. `unknown` alone is wordless — we did not look, and a word for that would be
 * louder than the fact deserves.
 */
export function categoryMarkWord(state: CategoryMarkState, { t }: Words): string {
  switch (state) {
    case "rule":
    case "blocked":
      return t("rules.markBlocked");
    case "partial":
      return t("rules.markPartial");
    case "open":
      return t("rules.markOpen");
    default:
      return "";
  }
}

type MarkStyle = { fill: string; ink: string };

/**
 * Mark colours: the verdict tokens, never a local restyle.
 *
 * Red is FamilyFi's own block, matching the Turn off control in the sheet. Purple is
 * the resolver's — solid when it blocks the whole list, a tint when it blocks part of
 * it. Green is a measured all-clear. Neutral is "we do not know", and it is
 * deliberately not green: unmeasured must never read as verified.
 *
 * Every pair resolves to the same `--ff-verdict-*` tokens the chips on Categories
 * take, so a colour cannot come to mean one thing on a card and another in a list.
 */
const MARK: Record<CategoryMarkState, MarkStyle> = {
  rule: { fill: "var(--ff-verdict-rule-fill)", ink: "var(--ff-verdict-rule-ink)" },
  blocked: { fill: "var(--ff-verdict-blocked-fill)", ink: "var(--ff-verdict-blocked-ink)" },
  partial: { fill: "var(--ff-verdict-partial-fill)", ink: "var(--ff-verdict-partial-ink)" },
  open: { fill: "var(--ff-verdict-open-fill)", ink: "var(--ff-verdict-open-ink)" },
  unknown: { fill: "var(--ff-verdict-unknown-fill)", ink: "var(--ff-verdict-unknown-ink)" },
};

export function categoryMarkStyle(state: CategoryMarkState): MarkStyle {
  return MARK[state];
}

/**
 * The accessible name, which has room to say what the word cannot.
 *
 * `open` and `unknown` differ in the mark's colour but read close in words, because
 * the claim we can make about FamilyFi is the same either way. `unknown` says so
 * explicitly rather than asserting the category is clear.
 */
export function categoryMarkLabel(name: string, state: CategoryMarkState, { t }: Words): string {
  switch (state) {
    case "rule":
      return t("rules.markRuleLabel", { name });
    case "blocked":
      return t("rules.markBlockedLabel", { name });
    case "partial":
      return t("rules.markPartialLabel", { name });
    case "open":
      return t("rules.markOpenLabel", { name });
    default:
      return t("rules.markUnknownLabel", { name });
  }
}

/** Finds the upstream category that corresponds to a curated DPI slot, by slug. */
export function upstreamCategoryForSlot(
  categories: UpstreamCategoryRow[],
  slot: string,
): UpstreamCategoryRow | undefined {
  return categories.find((category) => category.slug === slot);
}
